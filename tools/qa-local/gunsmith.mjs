// Drive the actual training menu and solo simulation on a local QA or package server.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES } from '../../client/weapon-catalog.js';
import { scopedFov } from '../../client/m200-profile.js';
import { standalonePreset } from '../../client/weapon-presets.js';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  out: { type: 'string', default: '.local/integration/gunsmith' },
  touch: { type: 'boolean' }, software: { type: 'boolean' },
} });
const touch = !!values.touch, out = resolve(values.out);
const url = new URL('training.html', values.base);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol),
  'Use a loopback HTTP server');
url.search = new URLSearchParams({ map: 'killhouse', difficulty: 'recruit', quality: 'low', dpr: values.software ? '.5' : '1' });
await mkdir(out, { recursive: true });
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: values.software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [],
});
const viewport = touch ? { width: 844, height: 390 } : { width: 1366, height: 768 };
const context = await browser.newContext({ viewport, isMobile: touch, hasTouch: touch, serviceWorkers: 'block' });
const page = await context.newPage();
const finger = touch && await context.newCDPSession(page);
const report = { touch, viewport, errors: [], weapons: [], shots: [] };
page.on('pageerror', e => report.errors.push(e.message));
page.on('console', m => {
  if (m.type() === 'error' || /WebGL: INVALID_|does not belong to this context/.test(m.text()))
    report.errors.push(m.text());
});
await context.route(u => /^https?:$/.test(u.protocol) && (u.origin !== url.origin || /^\/api(?:\/|$)/.test(u.pathname)), route => {
  report.errors.push(route.request().url());
  return route.abort();
});
await context.routeWebSocket('**/*', socket => {
  report.errors.push(socket.url());
  return socket.close();
});

const action = selector => touch ? page.tap(selector) : page.click(selector);
const stats = () => page.evaluate(() => trainingGame.stats());
const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 40000, polling: 50 });
const ready = () => wait(() => {
  if (document.querySelector('#start span')?.textContent === '重试') throw Error(document.querySelector('output').textContent);
  return window.trainingGame?.stats().stage === 'ready' && !document.querySelector('#loadouts').disabled;
});
const shot = name => page.screenshot({ path: resolve(out, name + '.jpg'), quality: 90 });
const contact = (type, point) => finger.send('Input.dispatchTouchEvent', {
  type, touchPoints: point ? [{ id: 1, ...point }] : [],
});
async function center(selector) {
  const { x, y, width, height } = await page.locator(selector).boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
}

async function checkRotation() {
  const { x, y } = await center('#turntable');
  const capture = async name => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const image = await page.locator('#turntable').screenshot({ path: resolve(out, name + '.png') });
    return image.toString('base64');
  };
  const original = await capture('original');
  if (touch) {
    await contact('touchStart', { x: x - 60, y: y - 15 });
    for (let i = 1; i <= 8; i++) await contact('touchMove', { x: x - 60 + 12 * i, y: y - 15 + 4 * i });
    await contact('touchEnd');
  } else {
    await page.mouse.move(x - 60, y - 15);
    await page.mouse.down();
    await page.mouse.move(x + 36, y + 17, { steps: 8 });
    await page.mouse.up();
  }
  const rotated = await capture('rotated');
  if (touch) {
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
  } else await page.mouse.dblclick(x, y);
  const reset = await capture('reset');

  const worker = page.workers()[0];
  const ext = await page.evaluateHandle(() => document.querySelector('canvas')
    .getContext('webgl2').getExtension('WEBGL_lose_context'));
  await ext.evaluate(gl => gl.loseContext());
  await wait(() => trainingGame.stats().lost && document.querySelector('#start').disabled);
  await ext.evaluate(gl => gl.restoreContext());
  await ext.dispose();
  await ready();
  assert.equal(page.workers()[0], worker);
  const recovered = await capture('recovered');

  // Compare the rendered views. Tolerate subpixel rounding and GPU dithering.
  report.rotation = await page.evaluate(async images => {
    const [before, turned, after, restored] = await Promise.all(images.map(async encoded => {
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
      ctx.drawImage(image, 0, 0);
      image.close();
      return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
    }));
    function difference(other) {
      let changed = 0;
      for (let i = 0; i < before.length; i++) if (Math.abs(before[i] - other[i]) > 8) changed++;
      return changed / before.length;
    }
    return { drag: difference(turned), reset: difference(after), recover: difference(restored) };
  }, [original, rotated, reset, recovered]);
  assert.ok(report.rotation.recover < .001, 'WebGL recovery changed the weapon preview');
  assert.ok(report.rotation.drag > .01, 'Dragging did not rotate the weapon');
  assert.ok(report.rotation.reset < .001, 'Double click/tap did not restore the preview');
}

async function openBench(weapon) {
  await action('[data-weapon="' + weapon + '"]');
  await ready();
  await action('#smith-open');
  await wait(() => trainingGame.stats().inspecting);
  assert.equal((await stats()).weaponModel, weapon);
}
async function leaveBench() {
  if (touch) await action('#smith-back');
  else await page.keyboard.press('Escape');
  await wait(() => !trainingGame.stats().inspecting);
}
async function selectPart(id) {
  const selector = '[data-part="' + id + '"]';
  await action(selector);
  await ready();
  assert.equal(await page.getAttribute(selector, 'aria-pressed'), 'true', id);
}

async function checkCatalog() {
  const ids = Object.keys(WEAPON_ATTACHMENT_CHOICES).sort();
  assert.equal(ids.length, 10);
  const buttons = await page.locator('[data-weapon]').evaluateAll(els => els.map(e => e.dataset.weapon));
  assert.deepEqual(buttons.sort(), ids);
  for (const weapon of ids) {
    await openBench(weapon);
    const factory = standalonePreset(weapon);
    let expected = factory, slots = 0, options = 0;
    for (const slot of ATTACHMENT_SLOTS) {
      const choices = WEAPON_ATTACHMENT_CHOICES[weapon][slot];
      const button = '[data-slot="' + slot + '"]';
      assert.equal(await page.isVisible(button), !!choices.length, weapon + ' ' + slot);
      if (!choices.length) continue;
      slots++;
      await action(button);
      assert.deepEqual(await page.locator('[data-part]').evaluateAll(els => els.map(e => e.dataset.part)), choices);
      for (const id of choices) {
        await selectPart(id);
        expected = standalonePreset(weapon, { ...expected.build, [slot]: id });
        assert.deepEqual((await stats()).build, expected.build, weapon + ' ' + id);
        assert.equal(await page.locator('#performance dd').first().textContent(), expected.capacity + ' 发');
        options++;
      }
    }
    assert.equal(await page.textContent('#slot-count'), '改装 ' + slots + ' / ' + slots);
    await shot(weapon);
    await action('#smith-reset');
    await ready();
    assert.deepEqual((await stats()).build, factory.build);
    assert.equal(await page.textContent('#slot-count'), '改装 0 / ' + slots);
    assert.ok(await page.isDisabled('#smith-reset'));
    await leaveBench();
    report.weapons.push({ weapon, slots, options });
    console.log(weapon, slots, 'slots,', options, 'choices');
  }
}

async function equip(choice) {
  await openBench(choice.weapon);
  for (const slot of ATTACHMENT_SLOTS) {
    if (!choice.build[slot]) continue;
    await action('[data-slot="' + slot + '"]');
    await selectPart(choice.build[slot]);
  }
  assert.deepEqual((await stats()).build, choice.build);
  await leaveBench();
}

async function checkGun(choice, ammo) {
  const s = await stats();
  assert.equal(s.inspecting, false);
  assert.equal(s.weaponModel, choice.weapon);
  assert.deepEqual(s.build, choice.build);
  assert.equal(s.me.weapon, choice.weapon);
  assert.equal(s.me.ammo, ammo);
  assert.equal(await page.textContent('#ammo'), String(ammo));
  return s.me;
}

async function aimAndFire(choice) {
  const before = await checkGun(choice, choice.capacity);
  if (touch) await contact('touchStart', await center('[data-key=ads]'));
  else await page.mouse.down({ button: 'right' });
  const target = choice.boltAction ? scopedFov(70, choice.zoom) : scopedFov(46, choice.magnification);
  await wait(target => {
    const s = trainingGame.stats();
    return s.ads && Math.abs(s.fov - target) < .5 && document.querySelector('#reticle').classList.contains('ads');
  }, target);
  const { fov, reticle } = await stats();
  assert.equal(reticle, choice.reticle);
  assert.equal(await page.isVisible('#m200-scope'), choice.boltAction);
  await shot(choice.weapon + '-ads');
  if (touch) await contact('touchEnd');
  else await page.mouse.up({ button: 'right' });
  await wait(() => !trainingGame.stats().ads);
  if (touch) await action('[data-key=fire]');
  else await page.mouse.click(viewport.width / 2, viewport.height / 2);
  await wait(ack => trainingGame.stats().me.shotAck > ack, before.shotAck);
  const after = await checkGun(choice, choice.capacity - 1);
  assert.equal(after.shotAck, before.shotAck + 1);
  report.shots.push({ weapon: choice.weapon, fov, ammo: after.ammo, ack: after.shotAck });
}
async function swap(choice) {
  if (touch) await action('[data-key=swap]');
  else await page.keyboard.press('q');
  await wait(id => {
    const s = trainingGame.stats();
    return s.me.weapon === id && s.weaponModel === id && !s.draw;
  }, choice.weapon);
}

async function checkPair() {
  const primary = touch ? standalonePreset('m200', {
    optic: 'm200long', muzzle: 'm200quiet', underbarrel: 'm200fold', magazine: 'm200ext', stock: 'm200padded',
  }) : standalonePreset('scar', {
    optic: 'scarscope', muzzle: 'scarquiet', underbarrel: 'scarbipod', magazine: 'scar30', stock: 'scarlight',
  });
  const pistol = standalonePreset('pistol', { optic: 'reflex', muzzle: 'comp', underbarrel: 'laser', magazine: 'ext' });
  const [first, second] = touch ? [pistol, primary] : [primary, pistol];
  await equip(second);
  await equip(first);
  report.pair = page.url();
  await page.reload();
  await ready();
  if (touch) {
    await action('#controls-open');
    await page.selectOption('#input-profile', 'touch');
    await page.selectOption('#aim-mode', 'hold');
    await action('#control-options [value="done"]');
  }
  assert.equal(page.url(), report.pair);
  assert.deepEqual((await stats()).build, first.build);
  await context.setOffline(true);
  await action('#smith-open');
  await wait(() => trainingGame.stats().inspecting);
  await action('#start');
  await wait(() => {
    const s = trainingGame.stats();
    return s.stage === 'playing' && s.phase === 'live' && s.me.alive && !s.draw && s.actors === 9;
  });
  await aimAndFire(first);
  await swap(second);
  await aimAndFire(second);
  if (second.boltAction) await wait(() => trainingGame.stats().shotAge > 1);
  await swap(first);
  await checkGun(first, first.capacity - 1);
}

try {
  await page.goto(url.href);
  await ready();
  await openBench('ar');
  await checkRotation();
  await leaveBench();
  if (touch) await page.setViewportSize({ width: 568, height: 320 });
  await checkCatalog();
  if (touch) await page.setViewportSize(viewport);
  await checkPair();
  assert.deepEqual(report.errors, []);
  report.ok = true;
  console.log('Preview', report.rotation, 'round', report.shots);
} catch (error) {
  report.failure = String(error);
  console.error(report.errors);
  await shot('failure').catch(() => {});
  throw error;
} finally {
  report.last = await stats().catch(() => null);
  await browser.close();
  await writeFile(resolve(out, 'result.json'), JSON.stringify(report, null, 2));
}
