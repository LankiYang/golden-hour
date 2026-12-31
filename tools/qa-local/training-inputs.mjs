// Browser input regression for training.html. Simulate only the devices and
// saved preferences. Observe the actual solo worker, HUD and shot receipts.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  base: { type: 'string', default: 'http://127.0.0.1:18095/' },
  out: { type: 'string', default: '.local/integration/training-inputs' },
  software: { type: 'boolean' },
} });
const out = resolve(values.out), url = new URL('training.html', values.base);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol),
  'Use a loopback HTTP server');
url.search = new URLSearchParams({ map: 'favela', difficulty: 'recruit', quality: 'low', dpr: values.software ? '.5' : '1' });
await mkdir(out, { recursive: true });
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.GH_CHROME_PATH || undefined,
  args: values.software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [],
});
const report = { url: url.href, errors: [], desktop: {}, touch: {} };

function installDevices(touch) {
  const saved = {
    'gh-input-devices-v1': { mode: touch ? 'touch' : 'auto',
      aim: { keyboard: { mode: 'toggle' }, gamepad: { mode: 'toggle' }, touch: { mode: 'toggle' } } },
    'gh-key-bindings-v1': { version: 1, bindings: { ads: ['KeyL'], fire: ['KeyQ'] } },
    'gh-gyro-aim-v1': { enabled: true, mode: 'ads', sensitivity: 1 },
    'gh-touch-layout-v1': { version: 1, sensitivity: 1.3, fireLook: false },
    'golden-hour-profile-v1': { level: 20, xp: 12345678 },
    'golden-hour-builds-v1': { ar: { optic: 'reflex' } },
    'golden-hour-settings-v1': { quality: 'ultra', primary: 'vector' },
  };
  for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, JSON.stringify(value));
  const probe = window.inputProbe = { saved: { ...localStorage }, writes: [], shots: [] };
  // Catch a write even when the original value is restored before teardown.
  for (const method of ['setItem', 'removeItem', 'clear']) {
    const original = Storage.prototype[method];
    Storage.prototype[method] = function (...args) {
      if (this === localStorage) probe.writes.push([method, args[0]]);
      return original.apply(this, args);
    };
  }
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message, ...args) {
    if (message?.kind === 'command' && message.value.type === 'shot') probe.shots.push(message.value.shotSeq);
    return post.call(this, message, ...args);
  };
  const pad = { id: 'QA gamepad', index: 0, mapping: 'standard', axes: [0, 0, 0, 0] };
  probe.pad = (buttons, vertical = 0) => {
    pad.connected = buttons !== null;
    pad.axes[3] = vertical;
    pad.buttons = Array.from({ length: 17 }, (_, i) => {
      const pressed = !!buttons?.includes(i);
      return { pressed, value: Number(pressed) };
    });
  };
  probe.pad([7]); // Already squeezing RT before the first poll.
  Object.defineProperty(navigator, 'getGamepads', { value: () => pad.connected ? [pad] : [] });
}

async function run(touch) {
  const name = touch ? 'touch' : 'desktop', results = report[name];
  const context = await browser.newContext({
    viewport: { width: 920, height: 520 }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block',
  });
  await context.route(u => /^https?:$/.test(u.protocol) &&
    (u.origin !== url.origin || /\/api(?:\/|$)/i.test(u.pathname)), route => {
    report.errors.push(route.request().url());
    return route.abort();
  });
  await context.routeWebSocket('**/*', socket => {
    report.errors.push(socket.url());
    return socket.close();
  });
  const page = await context.newPage();
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') report.errors.push(m.text()); });
  await page.addInitScript(installDevices, touch);
  const action = selector => touch ? page.tap(selector) : page.click(selector);
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 40000 });
  // Polling is frame driven, including Start while paused. Let at least one
  // complete frame observe each edge, even on a software renderer.
  const frames = (n = 2) => page.evaluate(n => new Promise(done => {
    function next() { if (--n) requestAnimationFrame(next); else done(); }
    requestAnimationFrame(next);
  }), n);
  const state = () => page.evaluate(() => {
    const { stage, device, tick, ads, me } = trainingGame.stats();
    return { stage, device, tick, ads, shots: inputProbe.shots.length, ack: me?.shotAck,
      ammo: me?.ammo, alive: me?.alive, yaw: me?.yaw, pitch: me?.pitch };
  });

  async function play() {
    await action('#start');
    await wait(() => {
      const s = trainingGame.stats();
      return s.stage === 'playing' && s.phase === 'live' && s.me.alive && !s.draw && s.actors === 9;
    });
    await frames();
  }
  async function board(open) {
    await frames();
    assert.equal(await page.isVisible('#standings'), open, 'Live standings visibility');
    assert.equal(await page.getAttribute('#score-toggle', 'aria-expanded'), String(open));
    if (open) {
      assert.equal(await page.locator('#standings tbody tr').count(), 10);
      assert.equal(await page.locator('#standings tbody tr.self').count(), 1);
    }
  }
  async function pad(buttons, vertical) {
    await page.evaluate(args => inputProbe.pad(...args), [buttons, vertical]);
    await frames();
  }
  async function rebindGrenade() {
    const slot = id => page.locator('#key-options [data-key-action="' + id + '"] [data-key-slot="0"]');
    await action('#controls-open');
    await action('#edit-keys');
    await slot('grenade').click();
    await page.keyboard.press('q');
    assert.ok(await page.isVisible('#key-options [data-key-replace]'), 'Expected a Q conflict');
    await action('#key-options [data-key-cancel]');
    assert.equal(await slot('fire').textContent(), 'Q');
    assert.equal(await slot('grenade').textContent(), 'G');
    await slot('grenade').click();
    await page.keyboard.press('j');
    assert.equal(await slot('grenade').textContent(), 'J');
    await action('#key-options [data-key-done]');
    await action('#control-options button[value="done"]');
    assert.equal(await page.textContent('.ammo kbd'), 'J');
  }
  async function desktopInputs() {
    const { keyboard, mouse } = page;
    assert.equal(results.initial.device, 'keyboard');
    await keyboard.press('l');
    await frames();
    assert.ok((await state()).ads, 'Saved L binding should toggle ADS after release');
    await keyboard.press('l');
    await frames();
    assert.equal((await state()).ads, false);
    await keyboard.down('Tab');
    await board(true);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'CANVAS');
    await keyboard.up('Tab');
    await board(false);
    await mouse.click(440, 260);
    await frames();
    assert.equal((await state()).shots, 0, 'Old fire binding still active');
    await keyboard.press('q');
    await wait(ack => trainingGame.stats().me.shotAck > ack, results.initial.ack);
    results.remapped = await state();
    assert.equal(results.remapped.shots, 1, 'Custom Q must fire exactly once');
    assert.equal(results.remapped.ack, results.initial.ack + 1);
    assert.equal(results.remapped.ammo, results.initial.ammo - 1);
    await keyboard.press('l');
    await frames();
    await keyboard.press('p');
    assert.equal((await state()).stage, 'paused');
    await play();
    assert.equal((await state()).ads, false, 'Pause must clear toggle ADS');

    await pad([]);
    await pad([6]);
    await pad([]);
    results.lt = await state();
    assert.equal(results.lt.device, 'gamepad');
    assert.ok(results.lt.ads, 'LT must keep toggle ADS on release');
    await pad([8]);
    await board(true);
    await pad([]);
    await board(false);
    await pad([9, 7]);
    assert.equal((await state()).stage, 'paused');
    await pad([7]);
    await action('#controls-open');
    await page.waitForSelector('#control-options[open]');
    await pad([9, 7]);
    assert.equal((await state()).stage, 'paused', 'Start resumed under the dialog');
    await page.selectOption('#input-profile', 'gamepad');
    await page.check('#pad-invert');
    await page.check('#aim-auto');
    await action('#control-options button[value="done"]');
    await frames();
    assert.equal((await state()).stage, 'paused', 'Held Start resumed after closing the dialog');
    await pad([7]);
    await pad([9, 7]);
    await pad([7]);
    results.resumed = await state();
    assert.equal(results.resumed.stage, 'playing');
    assert.equal(results.resumed.ads, false);
    assert.equal(results.resumed.shots, 1, 'RT fired before returning to neutral');
    await pad([]);
    await pad([], .8);
    await pad([]);
    assert.ok((await state()).pitch > results.resumed.pitch, 'Inverted right stick');
    await pad([7]);
    assert.ok((await state()).ads, 'Auto ADS on RT');
    await pad(null);
    await frames(4);
    results.unplugged = await state();
    assert.equal(results.unplugged.stage, 'paused');
    assert.ok(results.unplugged.shots > 1, 'Neutral then RT should fire');
    await frames(5);
    assert.equal((await state()).tick, results.unplugged.tick, 'Disconnected gamepad must pause simulation');
    await pad([7]);
    await play();
    assert.equal((await state()).shots, results.unplugged.shots, 'Held RT fired on reconnect');
    const grenades = await page.evaluate(() => trainingGame.stats().me.grenades);
    await keyboard.press('g');
    await frames(4);
    assert.equal(await page.evaluate(() => trainingGame.stats().me.grenades), grenades);
    await keyboard.press('j');
    await wait(n => trainingGame.stats().me.grenades === n - 1, grenades);
    results.grenades = { before: grenades, after: await page.evaluate(() => trainingGame.stats().me.grenades) };
    assert.equal((await state()).shots, results.unplugged.shots, 'Rebinding fired the weapon');
  }

  async function motion(label, expected) {
    const before = await state();
    await page.evaluate(() => {
      const start = performance.now();
      for (let i = 0; i < 5; i++) {
        const event = new DeviceMotionEvent('devicemotion', { rotationRate: { alpha: 0, beta: 151, gamma: 0 } });
        Object.defineProperty(event, 'timeStamp', { value: start + i * 20 });
        window.dispatchEvent(event);
      }
    });
    await frames();
    const after = await state();
    // Landscape and portrait devices can rotate different axes.
    const delta = Math.hypot(after.yaw - before.yaw, after.pitch - before.pitch);
    results.motion[label] = delta;
    assert.ok(expected ? delta > .05 : delta < .005, label + ' gyro delta ' + delta);
  }
  async function touchInputs() {
    results.motion = {};
    assert.equal(results.initial.device, 'touch');
    await motion('hip', false);
    await action('[data-key=ads]');
    await frames();
    assert.ok((await state()).ads, 'Touch toggle ADS');
    await motion('aimed', true);
    await page.keyboard.down('Tab');
    await board(true);
    await motion('tab', false);
    await page.keyboard.up('Tab');
    await board(false);
    await action('#score-toggle');
    await board(true);
    await motion('tappedBoard', false);
    await action('#score-toggle');
    await board(false);
    assert.equal((await state()).ads, false, 'Touch board must clear old gestures');
    await action('[data-key=ads]');
    await frames();
    await motion('reaimed', true);
    await action('#pause');
    assert.equal((await state()).stage, 'paused');
    await motion('paused', false);
    await play();
    assert.equal((await state()).ads, false);
    await motion('resumed', false);
    for (const mode of ['always', 'off']) {
      await action('#pause');
      await action('#controls-open');
      await page.selectOption('#gyro-mode', mode);
      await action('#control-options button[value="done"]');
      await play();
      await motion(mode, mode === 'always');
      if (mode === 'always') {
        // This also checks gyro suppression independently of the ADS reset.
        await action('#score-toggle');
        await board(true);
        await motion('alwaysBoard', false);
        await action('#score-toggle');
        await board(false);
        await motion('closedBoard', true);
      }
    }
    assert.equal((await state()).shots, 0, 'Touch menus or scoreboard fired the weapon');
  }

  try {
    await page.goto(url.href);
    await wait(() => {
      if (document.querySelector('#start span')?.textContent === '重试') throw Error(document.querySelector('output').textContent);
      return window.trainingGame?.stats().stage === 'ready';
    });
    if (!touch) await rebindGrenade();
    await context.setOffline(true);
    await play();
    results.initial = await state();
    assert.equal(results.initial.shots, 0, 'RT fired on initial connection');
    if (touch) await touchInputs();
    else await desktopInputs();
    if (touch) await action('#pause');
    else await page.keyboard.press('p');
    await context.setOffline(false);
    await action('#exit');
    await wait(() => trainingGame.stats().stage === 'ready');
    const storage = await page.evaluate(() => ({ saved: inputProbe.saved, current: { ...localStorage }, writes: inputProbe.writes }));
    results.writes = storage.writes;
    assert.deepEqual(storage.writes, [], 'Unexpected localStorage writes');
    assert.deepEqual(storage.current, storage.saved, 'Stored values changed');
    assert.deepEqual(report.errors, []);
    console.log(name, 'passed');
  } catch (error) {
    results.failure = String(error);
    results.last = await state().catch(() => null);
    await page.screenshot({ path: resolve(out, name + '-failure.jpg'), timeout: 5000 }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

try {
  await run(false);
  await run(true);
  report.ok = true;
} finally {
  await browser.close();
  await writeFile(resolve(out, 'result.json'), JSON.stringify(report, null, 2));
}
