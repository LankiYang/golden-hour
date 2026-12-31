import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCordonTrainingHud } from './modes/cordon-training-hud.js';

// The mode writes only text, styles and attributes in the supplied HUD.
// No game, browser globals or wall clock are needed to exercise it.
class Element extends EventTarget {
  children = [];
  dataset = {};
  attrs = new Map();
  style = {
    setProperty: (key, value) => { this.style[key] = value; },
    getPropertyValue: key => this.style[key] || '',
  };
  classList = { toggle: (key, on) => { this.classList[key] = on; } };
  setAttribute(key, value) { this.attrs.set(key, value); }
  getAttribute(key) { return this.attrs.get(key); }
  append(node) { node.parentElement = this; this.children.push(node); }
  remove() { this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); }
}

function fixture() {
  const root = new Element(), score = new Element(), toggle = new Element();
  root.ownerDocument = { createElement: () => new Element() };
  root.querySelector = selector => selector === '#score-toggle' && toggle;
  root.append(score);
  score.append(toggle);
  const match = {
    me: { alive: true }, phase: 'live', scores: [35, 0], coopAge: 0,
    room: { modeId: 'cordon', round: 2, modeState: { wave: 1, status: '整备' } },
    coop: { round: 2, wave: 3, killed: 9, alive: 5, pending: 16, status: '抵御尸潮',
      self: { scanProgress: 6, interaction: '', chain: 4 } },
  };
  let taps = 0;
  const hud = createCordonTrainingHud({ root, interact: () => taps++, interactLabel: () => 'LB' });
  const strip = score.children[1], button = root.children[1];
  const [team, center, left, objective, prompt] = strip.children;
  const update = (delta = .2) => hud.update(delta, match);
  const click = () => { button.dispatchEvent(new Event('click')); return taps; };
  return { root, score, toggle, strip, team, center, left, objective, prompt, button, hud, match, click, update };
}
const text = el => el.children.filter(child => !child.hidden).map(child => child.textContent).join(' ');

test('endless shows cumulative squad kills, the wave total including pending enemies, cues and intermissions', () => {
  const { match, update, team, center, left, objective, prompt } = fixture();
  update();
  assert.equal(text(team), '35 小队击杀');
  assert.equal(text(center), '第 3 波 本波 9');
  assert.equal(text(left), '21 剩余');
  assert.equal(team.style['--progress'], '30%');
  assert.equal(left.style['--progress'], '70%');
  assert.ok(objective.hidden);
  assert.equal(prompt.textContent, '4 连杀 · +75');
  match.cue = { direction: '西北侧' };
  update(.001);
  assert.equal(prompt.textContent, '西北侧发现感染者');
  match.cue = null;
  match.coop = { ...match.coop, self: { chain: 20 } };
  update(.001);
  assert.equal(prompt.textContent, '20 连杀 · +250');
  match.coop = { ...match.coop, status: '整备', wave: 4, remaining: 4.2, alive: 0, pending: 0 };
  match.coopAge = .4;
  update();
  assert.equal(text(center), '第 4 波 整备 4s');
  assert.equal(prompt.textContent, '第 3 波清场');
});

test('relay countdown advances on play time while blocked uploads retain only confirmed progress', () => {
  const { match, update, team, center, objective, button, root } = fixture();
  const relay = { index: 1, status: '清除圈内感染者', seconds: 6.5, required: 16 };
  Object.assign(match.room, { modeId: 'cordon-relay', modeState: { relay, wave: 3 }, timeLimit: 180 });
  match.phase = 'countdown';
  match.coop = { ...match.coop, relay, remaining: 31.2, self: { scan: 8.4 } };
  update();
  assert.equal(text(center), '3:00 第 3 波');
  assert.ok(button.hidden);
  match.phase = 'live';
  update();
  assert.equal(text(center), '0:32 第 3 波');
  assert.equal(center.classList.urgent, false);
  match.coopAge = 1.7;
  update();
  assert.equal(text(center), '0:30 第 3 波');
  assert.ok(center.classList.urgent);
  assert.equal(text(team), '40% 信标 B');
  assert.equal(team.style['--progress'], '40.6%');
  assert.ok(objective.classList.blocked);
  assert.equal(objective.textContent, '清除圈内感染者 · 6/16 秒');
  assert.equal(text(button), '扫描 7s');
  match.paused = true;
  update(99);
  assert.equal(root.dataset.cordon, undefined);
  match.paused = false;
  update();
  assert.equal(text(center), '0:30 第 3 波');
  match.coop = { ...match.coop, relay: { index: 2, status: '前往信标', seconds: 0, required: 20 } };
  update(.001);
  assert.equal(text(team), '0% 信标 C');
  assert.equal(objective.classList.blocked, false);
});

test('scan charge, launch, patrol, return and automatic supply drops share one interaction control', () => {
  const { match, button, update, click, prompt, toggle } = fixture();
  update();
  assert.equal(text(button), '扫描 6/8');
  assert.equal(click(), 0);
  match.coop = { ...match.coop, self: { interaction: '无人机扫描', drones: 1, roof: true } };
  update();
  assert.equal(prompt.textContent, '上方遮挡 · 请移至开阔处');
  assert.equal(text(button), '扫描 ×1 LB');
  assert.equal(click(), 1);
  toggle.setAttribute('aria-expanded', 'true');
  assert.equal(click(), 1);
  toggle.setAttribute('aria-expanded', 'false');
  for (const [flight, scan, expected] of [
    [{ job: 'scan', phase: 'launch' }, 0, '扫描 升空'],
    [{ job: 'scan', phase: 'patrol' }, 24.5, '扫描 25s'],
    [{ job: 'scan', phase: 'return' }, 0, '扫描 返航'],
    [{ job: 'med', age: 1 }, 0, '医疗 空投'],
    [{ job: 'ammo', age: 4.1 }, 0, '弹药 已送达'],
  ]) {
    match.coop = { ...match.coop, flight, self: { scan } };
    update(.001);
    assert.equal(text(button), expected);
    assert.equal(click(), 1);
  }
});

test('self-rescue replaces stale standing actions and closes on expiry, round changes and disposal', () => {
  const { match, root, score, toggle, strip, button, update, click, prompt, hud } = fixture();
  match.coop.self = { interaction: '无人机扫描', drones: 2 };
  update();
  match.me.alive = false;
  update(.001);
  assert.ok(button.hidden);
  assert.equal(click(), 0);
  match.coop = { ...match.coop, self: { down: 8, interaction: '自救' } };
  match.coopAge = 1.2;
  update();
  assert.equal(prompt.textContent, '倒地 · 7 秒');
  assert.equal(click(), 1);
  match.coop = { ...match.coop, self: { down: 6, acting: '自救', interaction: '自救', actionRemaining: 2.5 } };
  update();
  assert.ok(button.disabled);
  assert.equal(text(button), '自救 1.3s');
  assert.equal(click(), 1);
  match.coopAge = 6;
  update();
  assert.ok(button.hidden);
  assert.equal(prompt.textContent, '等待下一波复活');
  match.room.round = 3;
  match.coopAge = 0;
  update();
  assert.ok(button.hidden && prompt.hidden);
  hud.reset();
  assert.ok(strip.hidden && button.hidden);
  match.phase = 'over';
  update();
  assert.equal(root.dataset.cordon, undefined);
  match.phase = 'live';
  match.room.modeId = 'tdm';
  update();
  assert.ok(strip.hidden);
  hud.dispose();
  hud.dispose();
  update();
  assert.equal(click(), 1);
  assert.deepEqual(score.children, [toggle]);
  assert.deepEqual(root.children, [score]);
});

test('teammate directions never grant interaction or replace the local rescue window', () => {
  const { hud, match, prompt, button, click } = fixture();
  const hint = '队友倒地 · 右后 12m';
  hud.update(.01, match, hint);
  assert.equal(prompt.textContent, hint);
  assert.ok(button.disabled);
  assert.equal(click(), 0);
  match.coop = { ...match.coop, self: { interaction: '救援队友' } };
  hud.update(.01, match, hint);
  assert.equal(button.getAttribute('aria-label'), 'LB · 救援队友');
  assert.equal(click(), 1);
  hud.update(.01, match);
  assert.ok(prompt.hidden);
  match.me.alive = false;
  match.coop = { ...match.coop, self: { down: 5, interaction: '自救' } };
  hud.update(.01, match, hint);
  assert.equal(prompt.textContent, '倒地 · 5 秒');
  assert.equal(button.getAttribute('aria-label'), 'LB · 自救');
  hud.dispose();
});
