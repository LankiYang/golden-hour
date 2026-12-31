import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrainingHud } from './training-hud.js';
import { createTrainingSession } from './training-session.js';

// Count calls to DOM setters, including assignments of the previous value.
function fixture() {
  let writes = 0;
  const track = target => new Proxy(target, {
    set(object, key, value) { writes++; object[key] = value; return true; },
  });
  const node = id => track({
    id, hidden: false, dataset: track({}), textContent: '',
    style: track({ setProperty(key, value) { this[key] = value; } }),
    classList: { toggle(key, on) { if (!!this[key] !== on) { writes++; this[key] = on; } } },
    toggleAttribute(key, on) { if (this[key] !== on) this[key] = on; },
    replaceChildren() {},
  });
  const ids = 'our their time goal health ammo reserve weapon frags hit notice respawn deploy-label deploy-count ' +
    'reload reload-label wound incoming reticle m200-scope feed chain elimination target-name';
  const el = Object.fromEntries(ids.split(' ').map(id => [id, node(id)]));
  const life = node(), bar = node(), grenade = node();
  el.frags.parentElement = node();
  el.notice.firstElementChild = node();
  el.incoming.children = [node(), node(), node()];
  el.reload.querySelector = () => bar;
  el.feed = {
    id: 'feed', children: [],
    get lastChild() { return this.children.at(-1); },
    get childElementCount() { return this.children.length; },
    insertBefore(line, before) {
      writes++;
      const index = before ? this.children.indexOf(before) : this.children.length;
      assert.ok(index >= 0);
      this.children.splice(index, 0, line);
    },
    replaceChildren() { this.children.length = 0; },
  };
  const doc = {
    createElement: tag => ({
      tag, children: [], dataset: {},
      set innerHTML(_) { assert.fail('feed content must be plain text'); },
      append(...items) { this.children.push(...items); },
      remove() { writes++; el.feed.children.splice(el.feed.children.indexOf(this), 1); },
    }),
  };
  const hud = createTrainingHud({ querySelector: () => ({
    ownerDocument: doc,
    querySelectorAll: () => Object.values(el),
    querySelector: selector => selector === '.health i' ? life : grenade,
  }) });
  const me = { id: 1, life: 1, alive: true, hp: 100, team: 0, yaw: 0, weapon: 'ar', ammo: 5, reserve: 25, grenades: 1 };
  const state = { me, scores: [3, 4], scoreLimit: 50, timeLeft: 60, phase: 'live' };
  const frame = (aim = 0, optic = 'irons', reticle) => hud.update(1 / 60, state, aim, 0, optic, reticle);
  return { el, life, bar, me, state, frame, hud, writes: () => writes };
}

const camo = { w: 'ar', camo: { id: 'dune', name: 'DUNE' } };
const attachment = { w: 'rpk', attachment: { id: 'rpk75', slot: 'magazine', name: '75 发弹鼓' } };
const weapon = { w: 'acr', weaponUnlock: true };
const lineText = line => line.children.map(child => child.textContent);

test('K9 hits and equipment destruction never count as kills, takedowns and dives have distinct labels', () => {
  const { el, hud, state, me, frame } = fixture();
  hud.event({ type: 'k9', action: 'hit', killer: me.id }, me, state);
  frame();
  assert.equal(el.hit.dataset.marker, 'hit');
  hud.event({ type: 'k9', action: 'destroyed', killer: me.id }, me, state);
  frame();
  assert.equal(el.hit.dataset.marker, 'kill');
  assert.ok(el.notice.hidden);
  assert.equal(el.feed.children.length, 0);
  const kill = { type: 'kill', killer: me.id, victim: 2, kills: 1, weapon: 'k9' };
  hud.event(kill, me, state);
  frame();
  assert.equal(el.elimination.textContent, 'K9 击倒');
  assert.equal(lineText(el.feed.children[0])[1], 'K9');
  hud.event({ ...kill, weapon: 'ar', kills: 2, dive: true }, me, state);
  frame();
  assert.equal(el.elimination.textContent, '扑杀');
});

test('confirmed rewards use the existing feed once without changing the reticle or announcing a kill', () => {
  const { el, hud, frame } = fixture();
  frame();
  for (const item of [null, {}, { w: 'ar', camo: { id: 'unknown' } }, { w: 'constructor', weaponUnlock: true }])
    hud.unlock(item);
  assert.equal(el.feed.childElementCount, 0);
  for (const item of [camo, weapon, attachment]) {
    hud.unlock(item);
    hud.unlock(structuredClone(item));
  }
  assert.deepEqual(el.feed.children.map(lineText), [
    ['配件已解锁', 'RPK · 75 发弹鼓'], ['武器成长达标', 'ACR 6.8'], ['迷彩已解锁', 'KR-7 · 沙丘'],
  ]);
  for (const line of el.feed.children) {
    assert.deepEqual(line.children.map(child => child.tag), ['small', 'span']);
    assert.equal(line.children[0].className, 'self');
  }
  frame();
  assert.ok(el.notice.hidden && el.hit.hidden && !el.reticle.hidden);
});

test('switching accounts removes only unlocks, preserving an interleaved kill and its original expiry', () => {
  const { el, me, hud, state } = fixture();
  hud.unlock(camo);
  hud.event({ type: 'kill', killer: me.id, victim: 2, weapon: 'ar', head: true }, me, state);
  const kill = el.feed.children[0];
  hud.update(1, state, 0, 0);
  hud.unlock(attachment);
  hud.clearUnlocks();
  hud.clearUnlocks();
  assert.deepEqual(el.feed.children, [kill]);
  assert.deepEqual(lineText(kill), ['你', 'KR-7 · 爆头', '干员 2']);
  hud.unlock(camo);
  assert.equal(el.feed.childElementCount, 2);
  hud.update(3.1, state, 0, 0);
  assert.deepEqual(el.feed.children.map(lineText), [['迷彩已解锁', 'KR-7 · 沙丘']]);
  hud.update(1, state, 0, 0);
  assert.equal(el.feed.childElementCount, 0);
});

test('feed capacity stays at four and expiry cannot replay a reward until reset', () => {
  const { el, state, hud } = fixture();
  for (const w of ['ar', 'smg', 'shotgun', 'm200', 'rpk']) hud.unlock({ ...camo, w });
  assert.equal(el.feed.childElementCount, 4);
  assert.deepEqual(lineText(el.feed.lastChild), ['迷彩已解锁', 'VESPER 9 · 沙丘']);
  hud.update(4.1, state, 0, 0);
  hud.unlock(camo);
  assert.equal(el.feed.childElementCount, 0);
  hud.unlock(weapon);
  hud.reset();
  assert.equal(el.feed.childElementCount, 0);
  hud.unlock(camo);
  assert.equal(el.feed.childElementCount, 1);
});

test('the scoreboard defers new unlocks and pauses visible ones without extending kills', () => {
  const { el, me, hud, state } = fixture();
  const tick = (dt, board) => hud.update(dt, state, 0, 0, 'irons', null, board);
  hud.unlock(camo);
  tick(1, false);
  tick(.1, true);
  hud.unlock(attachment);
  hud.unlock(structuredClone(attachment));
  hud.event({ type: 'kill', killer: me.id, victim: 2, weapon: 'ar' }, me, state);
  assert.equal(el.feed.childElementCount, 1);
  assert.equal(el.feed.lastChild.dataset.unlock, undefined);
  tick(5, true);
  assert.equal(el.feed.childElementCount, 0);
  tick(.1, false);
  assert.deepEqual(el.feed.children.map(line => line.dataset.unlock), ['rpk:attachment:rpk75', 'ar:camo:dune']);
  tick(3.1, false);
  assert.deepEqual(el.feed.children.map(line => line.dataset.unlock), ['rpk:attachment:rpk75']);
  tick(1, false);
  assert.equal(el.feed.childElementCount, 0);
});

test('a compact feed rotates each unlock above a burst of kills through death and respawn', () => {
  const { el, me, hud, state, writes } = fixture();
  const tick = (dt, board = false) => hud.update(dt, state, 0, 0, 'irons', null, board, true);
  const first = () => el.feed.children[0]?.dataset.unlock;
  tick(.01);
  hud.unlock(camo);
  hud.unlock({ w: 'ar', camo: { id: 'tigerstripe' } });
  hud.unlock(attachment);
  for (let victim = 2; victim <= 8; victim++)
    hud.event({ type: 'kill', killer: me.id, victim, weapon: 'ar' }, me, state);
  assert.equal(el.feed.childElementCount, 4);
  assert.equal(first(), 'ar:camo:dune');
  me.alive = false;
  me.respawn = 1500;
  tick(1);
  assert.equal(first(), 'ar:camo:dune');
  tick(5, true);
  me.life++;
  me.alive = true;
  tick(.01);
  assert.equal(first(), 'ar:camo:dune');
  const start = writes();
  for (let i = 0; i < 60; i++) tick(1 / 60);
  assert.equal(writes(), start);
  tick(2.1);
  assert.equal(first(), 'ar:camo:tigerstripe');
  tick(4.1);
  assert.equal(first(), 'rpk:attachment:rpk75');
  tick(4.1);
  hud.unlock(camo);
  assert.equal(el.feed.childElementCount, 0);
});

test('resizing queues existing rewards and account or round changes discard all deferred items', () => {
  const { el, hud, state } = fixture();
  const tick = (small, board = false) => hud.update(.1, state, 0, 0, 'irons', null, board, small);
  hud.unlock(camo);
  hud.unlock(attachment);
  tick(true);
  assert.deepEqual(el.feed.children.map(line => line.dataset.unlock), ['ar:camo:dune']);
  hud.clearUnlocks();
  tick(false);
  assert.equal(el.feed.childElementCount, 0);
  tick(true, true);
  hud.unlock(attachment);
  hud.unlock(weapon);
  hud.reset();
  tick(true);
  assert.equal(el.feed.childElementCount, 0);
  hud.unlock(attachment);
  assert.equal(el.feed.lastChild.dataset.unlock, 'rpk:attachment:rpk75');
});

test('growing the viewport does not evict a queued reward before its first frame', () => {
  const { el, hud, state } = fixture();
  hud.update(.01, state, 0, 0, 'irons', null, true, true);
  for (const w of ['ar', 'smg', 'shotgun', 'm200', 'rpk']) hud.unlock({ ...camo, w });
  hud.update(.01, state, 0, 0, 'irons', null, false, true);
  assert.equal(el.feed.childElementCount, 1);
  hud.update(.01, state, 0, 0);
  assert.equal(el.feed.childElementCount, 4);
  assert.equal(el.feed.lastChild.dataset.unlock, 'ar:camo:dune');
  hud.update(4.1, state, 0, 0);
  assert.deepEqual(el.feed.children.map(line => line.dataset.unlock), ['rpk:camo:dune']);
});

test('steady hip fire, scopes and red dots skip redundant writes while the clock still ticks', () => {
  for (const view of [[0, 'irons'], [1, 'm200scope'], [1, 'dot', 'red']]) {
    const { el, frame, state, writes } = fixture();
    frame(...view);
    const start = writes();
    for (let i = 1; i <= 60; i++) {
      state.timeLeft = 60 - i / 60;
      frame(...view);
    }
    assert.equal(el.time.textContent, '00:59');
    assert.equal(writes() - start, 1);
  }
});

test('the first resumed frame applies health thresholds and ammo rules to a new player snapshot', async () => {
  const { el, life, state, hud, writes } = fixture();
  let draw;
  const session = createTrainingSession({
    openMatch: async () => ({ state, start() {}, setPaused() {}, dispose() {}, update: () => state }),
    scene: { reset() {}, load() {}, models() {}, prepare() {}, update: () => ({ aim: 0, speed: 0 }) },
    controls: { enable() {}, disable() {}, read: () => ({}) },
    clock: { request(fn) { draw = fn; return 1; }, cancel() { draw = null; }, now: () => 0 },
    hud, onScreen() {}, onError(error) { throw error; },
  });
  await session.prepare({ map: {} });
  await session.play();
  draw(16);
  assert.equal(el.ammo.style.color, 'var(--red)');
  const before = writes();
  session.pause();
  assert.equal(draw, null);
  state.me = { ...state.me, hp: 30, individualReload: true, weapon: 'shotgun' };
  await session.play();
  assert.equal(writes(), before);
  draw(16);
  assert.equal(el.ammo.style.color, '');
  assert.equal(life.style.backgroundColor, 'var(--red)');
  assert.equal(el.wound.style.opacity, '0.00');
  state.me.hp = 29;
  draw(32);
  assert.equal(el.wound.style.opacity, '0.46');
  session.dispose();
  assert.equal(draw, null);
});

test('firing, hit confirmation, damage and respawn are reflected on their first frame', () => {
  const { el, life, frame, me, state, hud } = fixture();
  frame();
  hud.event({ type: 'shot', local: true }, me);
  hud.event({ type: 'damage', id: 2, attacker: 1, head: true }, me);
  hud.event({ type: 'damage', id: 1, attacker: 2, dir: [1, 0, 0] }, me);
  me.hp = 24;
  me.ammo--;
  frame();
  assert.equal(el.ammo.textContent, '4');
  assert.equal(el.reticle.style['--gap'], '14px');
  assert.ok(!el.hit.hidden && el.hit.classList.headshot);
  assert.equal(life.style.transform, 'scaleX(0.24)');
  assert.equal(life.style.backgroundColor, 'var(--red)');
  assert.equal(el.wound.style.opacity, '1.00');
  assert.equal(el.incoming.children[0].hidden, false);
  me.alive = false;
  me.respawn = 1300;
  frame();
  assert.ok(el.reticle.hidden && !el.respawn.hidden);
  assert.equal(el['deploy-count'].textContent, '2');
  state.me = { ...me, alive: true, life: 2, hp: 100, team: 1 };
  frame();
  assert.ok(!el.reticle.hidden && el.hit.hidden && el.respawn.hidden && el.incoming.children[0].hidden);
  assert.equal(el.our.textContent, '4');
  assert.equal(life.style.backgroundColor, 'var(--cyan)');
  assert.equal(el.wound.style.opacity, '0.00');
});

test('switching optics, reloading and restarting restore the view even at the same ammo and health', () => {
  const { el, bar, me, frame, hud } = fixture();
  const scope = el['m200-scope'];
  me.hp = 20;
  frame(1, 'dot', 'red');
  assert.equal(el.ammo.style.color, 'var(--red)');
  assert.equal(el.reticle.dataset.kind, 'red');
  me.weapon = 'm200';
  frame(.8, 'm200scope');
  assert.equal(el.ammo.style.color, '');
  assert.equal(el.reticle.dataset.kind, undefined);
  assert.ok(!scope.hidden && el.reticle.hidden && Number(scope.style.opacity) < 1);
  frame(1, 'm200scope');
  assert.equal(scope.style.opacity, '1.000');
  frame(1, 'm200long');
  assert.equal(scope.dataset.optic, 'm200long');
  me.reloading = true;
  me.reloadProgress = .3;
  frame();
  assert.ok(scope.hidden && !el.reload.hidden);
  assert.equal(bar.style.transform, 'scaleX(0.3)');
  me.reloadProgress = .4;
  frame();
  assert.equal(bar.style.transform, 'scaleX(0.4)');
  me.reloading = false;
  frame(1, 'm200long');
  hud.reset();
  assert.ok(scope.hidden);
  frame(1, 'm200long');
  assert.ok(!scope.hidden && el.reload.hidden);
  assert.equal(el.wound.style.opacity, '0.46');
});
