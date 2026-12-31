// Exercise normal DOM controls, real offline simulation, local and remote guns.
// Run on the loopback QA host or the unpacked Toy candidate served locally.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { trainingLoadouts } from '../../client/training-loadouts.js';

const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  'm200-only': { type: 'boolean' }, 'compact-only': { type: 'boolean' }, touch: { type: 'boolean' }, software: { type: 'boolean' },
  out: { type: 'string', default: '.local/integration/loadouts' },
} });
const out = resolve(values.out), touch = !!values.touch;
const url = new URL('training.html', values.base);
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
url.search = new URLSearchParams({ map: 'favela', difficulty: 'recruit',
  quality: values.software ? 'low' : 'high', dpr: values.software ? '.5' : '1' });
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: values.software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [],
});
const viewport = touch ? { width: 844, height: 390 } : { width: 1440, height: 810 };
const context = await browser.newContext({ viewport, isMobile: touch, hasTouch: touch });
const page = await context.newPage();
const report = { touch, viewport, errors: [], requests: [], rounds: [] };
const shot = name => page.screenshot({ path: resolve(out, name + '.jpg'), quality: 91 });
const stats = () => page.evaluate(() => trainingGame.stats());
const action = selector => touch ? page.tap(selector) : page.click(selector);
const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 40000, polling: 65 });
const ready = () => wait(() => {
  if (document.querySelector('#start span')?.textContent === '重试') throw Error(document.querySelector('output').textContent);
  return window.trainingGame?.stats().stage === 'ready';
});
const fire = async (held = false) => {
  const { shotAck, ammo } = (await stats()).me;
  if (touch) await action('[data-key=fire]');
  else if (held) {
    await page.mouse.down();
    await page.waitForTimeout(380);
    await page.mouse.up();
  } else await page.mouse.click(viewport.width / 2, viewport.height / 2);
  await wait(({ shotAck, ammo }) => {
    const s = trainingGame.stats().me;
    return s.shotAck > shotAck && s.ammo < ammo && Number(document.querySelector('#ammo').textContent) === s.ammo;
  }, { shotAck, ammo });
  return (await stats()).me.ammo;
};
const worker = () => {
  const list = page.workers().filter(w => w.url().includes('solo-worker.js'));
  assert.equal(list.length, 1);
  return list[0];
};
page.on('pageerror', e => report.errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') report.errors.push(m.text()); });
context.on('request', req => {
  const u = new URL(req.url());
  if (/^https?:$/.test(u.protocol)) report.requests.push(u.pathname);
});
await context.route(u => /^https?:$/.test(u.protocol) && (u.origin !== url.origin || u.pathname.startsWith('/api/')), route => {
  report.errors.push(route.request().url());
  return route.abort();
});
try {
  await page.goto(url.href);
  await ready();
  if (touch) {
    await action('#controls-open');
    await page.selectOption('#input-profile', 'touch');
    await page.selectOption('#aim-mode', 'hold');
    await action('#control-options [value="done"]');
  }
  report.renderer = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
  });
  await shot('menu');
  const compact = ['smg', 'shotgun', 'pistol'];
  const choices = values['compact-only'] ? trainingLoadouts.filter(p => compact.includes(p.weapon))
    : values['m200-only'] ? trainingLoadouts.filter(p => p.boltAction)
    : [...trainingLoadouts.slice(1), trainingLoadouts[0]];
  const extra = [...new Set(choices.map(p => p.weapon))].filter(id => !['ar', 'rpk', ...compact].includes(id));
  const fileCount = name => report.requests.filter(p => p.includes('/' + name)).length;
  for (const id of extra) assert.equal(fileCount(id + '.'), 0, 'unselected ' + id);
  const loadedWeapons = new Set(['ar', 'rpk', ...compact]);
  for (const choice of choices) {
    const { weapon, build: { magazine, optic }, capacity, boltAction } = choice;
    const name = (boltAction ? optic : weapon) + '-' + magazine;
    const original = worker();
    const selector = '#weapons [data-weapon="' + weapon + '"]';
    const button = '#magazines [data-owner="' + weapon + '"][data-magazine="' + magazine + '"]';
    const cold = !loadedWeapons.has(weapon);
    if (!cold) await context.setOffline(true);
    const selecting = report.requests.length;
    await action(selector);
    await ready();
    assert.equal(await page.getAttribute(selector, 'aria-pressed'), 'true');
    if (cold) {
      const requests = report.requests.slice(selecting);
      assert.equal(requests.length, 1);
      assert.ok(requests[0].includes('/' + weapon + '.'));
      loadedWeapons.add(weapon);
      await context.setOffline(true);
    } else assert.deepEqual(report.requests.slice(selecting), []);
    const before = report.requests.length;
    if (choice.opticLabel) {
      const glass = '#optics [data-optic="' + optic + '"]';
      await action(glass);
      await ready();
      assert.equal(await page.getAttribute(glass, 'aria-pressed'), 'true');
      assert.equal(new URL(page.url()).searchParams.get('optic'), optic);
    }
    await action(button);
    await ready();
    assert.equal(await page.getAttribute(button, 'aria-pressed'), 'true');
    assert.equal(await page.textContent('#fire-mode'), (boltAction ? '栓动' : choice.pump ? '泵动' : choice.auto ? '全自动' : '半自动') + ' · ' + choice.rpm + ' RPM');
    if (magazine === 'vec40') await shot('vector-menu');
    assert.equal(worker(), original);
    assert.equal((await stats()).magazineModel, magazine);
    assert.equal((await stats()).opticModel, optic);
    assert.equal(new URL(page.url()).searchParams.get('magazine'), magazine);
    await action('#start');
    await wait(() => {
      const s = trainingGame.stats();
      return s.stage === 'playing' && s.phase === 'live' && s.me.alive && s.actors === 9;
    });
    const live = await stats();
    assert.equal(live.me.weapon, weapon);
    assert.equal(live.weaponModel, weapon);
    assert.equal(live.me.ammo, capacity);
    assert.equal(await page.textContent('#weapon'), choice.label);
    const remote = Object.entries(live.snapshotWeapons).filter(([, id]) => id === 'rpk');
    assert.ok(remote.length);
    for (const [id, equipped] of Object.entries(live.snapshotWeapons))
      assert.equal(live.actorWeapons[id], equipped, 'actor ' + id + ' has the wrong gun');
    const result = { optic, magazine, capacity, live };
    report.rounds.push(result);
    await shot(name + '-hip');
    let finger, aimPoint;
    if (touch) {
      const { x, y, width, height } = await page.locator('[data-key=ads]').boundingBox();
      finger = await context.newCDPSession(page);
      aimPoint = { id: 1, x: x + width / 2, y: y + height / 2 };
      await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [aimPoint] });
    } else await page.mouse.down({ button: 'right' });
    await wait(() => document.querySelector('#reticle').classList.contains('ads'));
    assert.equal(await page.isHidden('#reticle'), boltAction || optic === 'irons');
    assert.equal(await page.isVisible('#m200-scope'), boltAction);
    if (boltAction) {
      await wait(zoom => Math.abs(trainingGame.stats().zoom - zoom) < 1e-5, choice.zoom);
      const aiming = await stats();
      assert.equal(await page.getAttribute('#m200-scope', 'data-optic'), optic);
      result.zoom = Math.tan(70 * Math.PI / 360) / Math.tan(aiming.fov * Math.PI / 360);
      assert.ok(Math.abs(result.zoom - choice.zoom) < .001);
    }
    await shot(name + '-ads');
    if (boltAction) {
      if (touch) {
        const { x, y, width, height } = await page.locator('[data-key=fire]').boundingBox();
        const right = { id: 2, x: x + width / 2, y: y + height / 2 };
        await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [aimPoint, right] });
      } else await page.mouse.down();
      await wait(() => {
        const s = trainingGame.stats();
        return s.me.shotAck > 0 && s.shotAge > .46 && s.zoom < 1.05 && document.querySelector('#m200-scope').hidden;
      });
      result.first = (await stats()).me.ammo;
      assert.equal(result.first, capacity - 1);
      await shot(name + '-bolt');
      if (magazine === 'std') {
        await wait(() => trainingGame.stats().shotAge > 1.65 && !document.querySelector('#m200-scope').hidden);
        assert.equal((await stats()).me.ammo, capacity - 1);
      }
      if (!touch) await page.mouse.up();
    }
    if (touch) {
      await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await finger.detach();
    } else await page.mouse.up({ button: 'right' });
    await wait(() => !document.querySelector('#reticle').classList.contains('ads'));
    const held = !touch && !values.software && (!choice.auto || weapon === 'vector');
    if (!boltAction) result.first = await fire(held);
    if (held && !choice.auto) assert.equal(result.first, capacity - 1);
    if (held && choice.auto) assert.ok(result.first <= capacity - 4);
    // M12 can insert a single shell sooner than the fire interval.
    if (choice.pump) await page.waitForTimeout(820);
    if (touch) await action('[data-key=reload]');
    else await page.keyboard.press('r');
    if (boltAction && magazine !== 'std' && !values.software)
      await wait(() => trainingGame.stats().reloadQueued || trainingGame.stats().me.reloading);
    await wait(() => trainingGame.stats().me.reloadProgress >= .27 && trainingGame.stats().me.reloading);
    await shot(name + '-reload');
    await wait(ammo => {
      const me = trainingGame.stats().me;
      return !me.reloading && me.ammo === ammo && Number(document.querySelector('#ammo').textContent) === ammo;
    }, capacity);
    const loaded = (await stats()).me;
    assert.equal(loaded.life, live.me.life);
    assert.equal(loaded.reserve, live.me.reserve - (capacity - result.first));
    result.reloaded = loaded.ammo;
    result.second = await fire();
    if (compact.includes(weapon)) {
      const switchOnce = async expected => {
        if (touch) await action('[data-key=swap]');
        else await page.keyboard.press('q');
        await wait(id => {
          const s = trainingGame.stats();
          return s.me.weapon === id && s.weaponModel === id && !s.draw;
        }, expected);
        const s = await stats();
        assert.equal(Number(await page.textContent('#ammo')), s.me.ammo);
        assert.equal(s.me.life, live.me.life);
        return s;
      };
      const other = new URL(page.url()).searchParams.get('other-weapon');
      result.partner = (await switchOnce(other)).weaponModel;
      const again = await switchOnce(weapon);
      assert.equal(again.me.ammo, result.second);
      assert.equal(again.magazineModel, magazine);
      assert.equal(worker(), original);
    }
    assert.deepEqual(report.requests.slice(before), []);
    await context.setOffline(false);
    if (touch) await action('#pause');
    else await page.keyboard.press('p');
    await wait(() => trainingGame.stats().stage === 'paused');
    // Playwright Workers expose the close event, but not Page.waitForEvent.
    // Subscribe before Exit so an immediate termination cannot be missed.
    await Promise.all([
      once(original, 'close', { signal: AbortSignal.timeout(15000) }),
      action('#exit'),
    ]);
    await ready();
    assert.notEqual(original, worker());
    assert.equal((await stats()).actors, 0);
    console.log(name, capacity, result.first, result.reloaded, result.second, 'RPK bots:', remote.length);
  }
  // Return to each downloaded weapon after other rigs have been released.
  // Both the cached bytes and per-weapon magazine choices should survive.
  await context.setOffline(true);
  const before = report.requests.length;
  const original = worker();
  for (const id of extra) {
    await action('#weapons [data-weapon="' + id + '"]');
    await ready();
    const selected = trainingLoadouts.findLast(choice => choice.weapon === id);
    assert.equal((await stats()).magazineModel, selected.build.magazine);
    assert.equal((await stats()).opticModel, selected.build.optic);
    assert.equal(worker(), original);
  }
  assert.deepEqual(report.requests.slice(before), []);
  for (const file of ['startup-pack.bin', 'grips.json', 'rpk.', 'hotel-carbine.', 'hotel-operator.', ...extra.map(id => id + '.')])
    assert.equal(fileCount(file), 1, file);
  assert.ok(!report.requests.some(p => p.endsWith('/dist/game.js')));
  assert.deepEqual(report.errors, []);
  report.ok = true;
} catch (error) {
  report.failure = String(error);
  console.error(report.errors);
  await shot('failure').catch(() => {});
  throw error;
} finally {
  report.last = await stats().catch(() => null);
  await writeFile(resolve(out, 'result.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
