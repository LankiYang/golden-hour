import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Engine } from './engine.js';
import { mountNativeRoom } from './native-room.js';
import { installM200Handling } from './m200-handling.js';
import { balance } from './weapon-balance.js';

function fixture(primary = 'ar') {
  const sent = [];
  const net = { id: 1, writer: {}, async send(command) {
    sent.push(command);
    if (command.type === 'equip') throw Error('transport interrupted');
  } };
  const player = { alive: true, deaths: 0, e: {}, reset() { this.alive = true; } };
  const vm = { show(id, build) { this.id = id; this.build = build; }, release() {} };
  const arsenal = {
    get slot() { return this.slots[this.cur]; },
    get def() { return this.slot.def; },
    reset(id) {
      this.slots = [id, 'pistol'].map(id => ({
        def: { ...balance[id].stats, build: { camo: 'dune' } },
        ammo: balance[id].stats.mag, reserve: balance[id].stats.reserve,
      }));
      this.cur = 0;
      this.next = -1;
      this.state = 'ready';
      this.sinceFire = 9;
      vm.show(this.def.id, this.def.build);
    },
    swap(index) { this.next = index; this.state = 'holster'; },
    finishHolster() {
      if (this.state !== 'holster') return;
      this.cur = this.next;
      vm.show(this.def.id, this.def.build);
      this.state = 'ready';
    },
    startReload() {
      if (this.state === 'ready' && this.slot.ammo < this.def.mag && this.slot.reserve > 0)
        this.state = 'reload';
    },
  };
  const ctx = { player, vm, arsenal, settings: { primary }, combat: {},
    match: { bots: [], k9: { clear() {} } }, hud: { e: { hpname: {} }, show() {}, respawnIn() {}, menus: { go() {} } } };
  if (primary === 'm200') installM200Handling({ arsenal, ctx });
  const runtime = { player, ctx, game: {}, input: { el: new EventTarget(), unlock() {} },
    weaponBuild() {}, releaseWeaponPose() {} };
  const engine = new Engine(net, { runtime, now: () => 100 });
  engine.active = true;
  engine.phase = 'live';
  engine.predicted = { x: 0, y: 0, z: 0 };
  engine.previousPosition = { ...engine.predicted };
  engine.nativeRoom = mountNativeRoom(engine, primary, 'online');
  engine.shotFeedback = () => {};
  const sample = fields => engine.syncLocalPlayer({
    id: 1, alive: true, team: 0, hp: 100, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ground: true,
    weapon: primary, ammo: 8, reserve: 90, shotAck: 0, ack: 0, reload: 0, cooldown: 0, deaths: player.deaths, ...fields,
  }, true);
  function resume(fields, paused = false) {
    engine.game.state = 'paused';
    engine.applyEvent({ type: 'welcome', weapons: Object.values(balance).map(({ stats, reload }) =>
      ({ ...stats, interval: 60 / stats.rpm, reload })) });
    sample(fields);
    if (!paused) engine.game.state = 'playing';
  }
  function trigger() {
    // Native _fire spends the round before combat.fire forwards the command.
    if (engine.game.state !== 'playing' || arsenal.state !== 'ready' || arsenal.cool > 0 || !arsenal.slot.ammo) return;
    arsenal.slot.ammo--;
    ctx.combat.fire(player, new Vector3(), new Vector3(0, 0, -1), arsenal.def);
  }
  return { arsenal, vm, sent, engine, resume, sample, trigger };
}

function spendStock(engine) {
  engine.ctx.audio = { foley() {} };
  engine.equipment.configure({ equipment: [{ id: 'frag', perLife: 2 }] });
  engine.resetArsenal('ar', true);
  engine.applyEvent({ type: 'grenade-stock', equipment: 'frag', remaining: 1 });
  engine.ctx.arsenal.slots[1].ammo = 4;
}

for (const state of ['melee', 'throw']) {
  test('recovery cancels a pending ' + state + ' before its contact or release frame', () => {
    const { arsenal, engine, resume, sent, sample } = fixture();
    spendStock(engine);
    Object.assign(arsenal, { state, did: false, clip: {}, clipT: .1 });
    resume({ cooldown: 310 });
    assert.equal(arsenal.state, 'ready');
    assert.equal(arsenal.clip, null);
    assert.equal(arsenal.cool, .31);
    assert.equal(arsenal.grenades, 1);
    assert.equal(arsenal.slots[1].ammo, 4);
    assert.deepEqual(sent, []);
    arsenal.state = state;
    sample({ reload: 100, cooldown: 100 });
    assert.equal(arsenal.state, state, 'a later snapshot must leave a new action alone');
  });

  test('a completed ' + state + ' cannot bypass a substitute reload on the same weapon', () => {
    const { arsenal, engine, resume, sample, trigger, sent } = fixture();
    Object.assign(arsenal, { state, did: true, clip: {}, clipT: .28 });
    resume({ ammo: 4, reload: 1500, cooldown: 1500 });
    assert.equal(arsenal.state, 'reload');
    assert.equal(engine.reloadRequest.slot, arsenal.slot);
    sample({ ammo: 4, reload: 900, cooldown: 900 });
    trigger();
    assert.deepEqual(sent, []);
    sample({ ammo: 30, reserve: 64 });
    trigger();
    assert.deepEqual(sent.map(c => c.type), ['shot']);
  });
}

for (const sawDeath of [false, true]) {
  test('a PvP life started offline restores the live reload and fresh stock, saw death=' + sawDeath, () => {
    const { arsenal, engine, resume, sample, sent, trigger } = fixture();
    spendStock(engine);
    engine.ctx.settings.primary = 'rpk';
    if (sawDeath) sample({ alive: false, deaths: 1 });
    resume({ deaths: 1, yaw: 1.3, ammo: 4, reload: 1500, cooldown: 1500 });
    assert.equal(engine.player.yaw, 1.3);
    assert.equal(engine.ctx.settings.primary, 'rpk');
    assert.equal(arsenal.def.id, 'ar');
    assert.equal(arsenal.state, 'reload');
    assert.equal(arsenal.grenades, 2);
    assert.equal(arsenal.slots[1].ammo, 15);
    trigger();
    assert.deepEqual(sent, []);
    sample({ ammo: 30, reserve: 64 });
    trigger();
    assert.deepEqual(sent.map(c => [c.type, c.weapon, c.shotSeq]), [['shot', 'ar', 1]]);
  });
}

test('an offline PvP respawn on the sidearm restores its spent rounds and cooldown before play', () => {
  const { arsenal, engine, resume, sample, trigger, sent } = fixture();
  spendStock(engine);
  sample({ alive: false, deaths: 1 });
  engine.ctx.settings.primary = 'rpk';
  const sidearm = { weapon: 'pistol', ammo: 7, reserve: 28 };
  resume({ ...sidearm, cooldown: 400 }, true);
  assert.equal(arsenal.slots[0].def.id, 'rpk');
  assert.equal(arsenal.def.id, 'pistol');
  assert.equal(arsenal.slot.ammo, 7);
  assert.equal(arsenal.slot.reserve, 28);
  assert.equal(arsenal.cool, .4);
  sample({ ...sidearm, cooldown: 0 });
  engine.game.state = 'playing';
  trigger();
  assert.deepEqual(sent.map(c => [c.type, c.weapon]), [['shot', 'pistol']]);
});

test('a co-op revival offline keeps the spent sidearm and stock and honors the recovered cooldown', () => {
  const { arsenal, engine, resume, sample, trigger, sent } = fixture();
  engine.room = { modeId: 'cordon' };
  spendStock(engine);
  sample({ alive: false });
  resume({ ammo: 6, cooldown: 450 }, true);
  assert.equal(arsenal.cool, .45);
  assert.equal(arsenal.grenades, 1);
  assert.equal(arsenal.slots[1].ammo, 4);
  sample({ ammo: 6, cooldown: 0 });
  engine.game.state = 'playing';
  trigger();
  assert.deepEqual(sent.map(c => c.type), ['shot']);
});

test('a dead baseline waits for the normal respawn before applying a new primary', () => {
  const { arsenal, engine, resume, sample, sent } = fixture();
  spendStock(engine);
  engine.ctx.settings.primary = 'rpk';
  resume({ alive: false, deaths: 1, weapon: 'pistol', ammo: 4 });
  assert.equal(arsenal.def.id, 'ar');
  assert.equal(arsenal.slots[1].ammo, 4);
  assert.equal(arsenal.grenades, 1);
  assert.deepEqual(sent, []);
  sample({ weapon: 'pistol', ammo: 15 });
  assert.equal(arsenal.def.id, 'rpk');
  assert.equal(arsenal.grenades, 2);
  assert.deepEqual(sent.map(c => [c.type, c.weapon]), [['equip', 'rpk']]);
});

test('a welcome without an existing seat still sends the selected loadout on first spawn', () => {
  const { arsenal, engine, resume, sent } = fixture();
  engine.predicted = null;
  engine.ctx.settings.primary = 'rpk';
  resume({ weapon: 'ar' });
  assert.equal(arsenal.def.id, 'rpk');
  assert.deepEqual(sent.map(c => [c.type, c.weapon]), [['equip', 'rpk']]);
});

for (const completed of [false, true]) {
  test('a lost equip cannot keep firing the wrong weapon after resume, holster completed=' + completed, () => {
    const { arsenal, vm, sent, resume, sample, trigger } = fixture();
    const [primary, sidearm] = arsenal.slots;
    arsenal.swap(1);
    if (completed) arsenal.finishHolster();
    resume();
    arsenal.finishHolster();
    assert.equal(arsenal.next, -1);
    assert.equal(arsenal.slot, primary);
    assert.equal(vm.id, 'ar');
    for (let i = 1; i <= 2; i++) {
      trigger();
      sample({ ammo: 8 - i, shotAck: i });
    }
    assert.deepEqual(sent.map(c => [c.type, c.weapon]), [['equip', 'pistol'], ['shot', 'ar'], ['shot', 'ar']]);
    assert.equal(primary.ammo, 6);
    assert.equal(sidearm.ammo, 15);
  });
}

test('a committed swap restores the sidearm and does not override later local actions', () => {
  const { arsenal, vm, engine, sent, resume, sample } = fixture();
  arsenal.state = 'holster';
  arsenal.next = 1;
  arsenal.semiBuf = .14;
  resume({ weapon: 'pistol', ammo: 12, reserve: 42 });
  assert.equal(arsenal.cur, 1);
  assert.equal(vm.id, 'pistol');
  assert.equal(vm.build, arsenal.def.build);
  assert.equal(arsenal.semiBuf, 0);
  assert.equal(arsenal.slot.ammo, 12);
  assert.equal(arsenal.slot.reserve, 42);
  assert.deepEqual(sent, []);
  arsenal.swap(0);
  sample({ weapon: 'pistol' });
  assert.equal(arsenal.state, 'holster');
  arsenal.finishHolster();
  arsenal.state = 'melee';
  sample({ weapon: 'pistol', reload: 500, cooldown: 500 });
  assert.equal(arsenal.def.id, 'ar');
  assert.equal(arsenal.state, 'melee');
  assert.equal(engine.reloadRequest, null);
});

test('a different accepted primary retains the spent sidearm and next-life preference', () => {
  const { arsenal, vm, engine, resume, sent } = fixture();
  spendStock(engine);
  resume({ weapon: 'rpk', ammo: 29, reserve: 51 });
  assert.equal(vm.id, 'rpk');
  assert.equal(engine.player.def, arsenal.def);
  assert.equal(arsenal.slot.ammo, 29);
  assert.equal(arsenal.slots[1].ammo, 4);
  assert.equal(arsenal.grenades, 1);
  assert.equal(engine.ctx.settings.primary, 'ar');
  assert.deepEqual(sent, []);
});

test('a reload never received by the server is cleared on the first recovered snapshot', () => {
  const { arsenal, sent, resume, trigger } = fixture();
  Object.assign(arsenal.slot, { ammo: 8, reserve: 90 });
  arsenal.startReload();
  assert.equal(arsenal.state, 'reload');
  resume();
  trigger();
  assert.equal(arsenal.slot.ammo, 7);
  assert.deepEqual(sent.map(c => c.type), ['reload', 'shot']);
});

for (const primary of ['ar', 'm200']) {
  test(primary + ' keeps a substitute reload until the server refills without resending it', () => {
    const { arsenal, engine, sent, resume, sample, trigger } = fixture(primary);
    arsenal.sinceFire = .2;
    resume({ ammo: 2, reload: 1200, cooldown: 1200 });
    trigger();
    assert.equal(arsenal.slot.ammo, 2);
    assert.equal(arsenal.state, 'reload');
    assert.equal(engine.reloadRequest.duration, 1.2);
    assert.deepEqual(sent, []);
    sample({ ammo: arsenal.def.mag, reserve: 90 - (arsenal.def.mag - 2) });
    trigger();
    assert.equal(arsenal.slot.ammo, arsenal.def.mag - 1);
    assert.deepEqual(sent.map(c => c.type), ['shot']);
  });
}

test('late failure and rejection of the original write cannot release a confirmed reload', () => {
  const { arsenal, engine, resume } = fixture();
  Object.assign(arsenal.slot, { ammo: 8, reserve: 90 });
  arsenal.startReload();
  const old = engine.reloadRequest;
  old.cursor = .4;
  resume({ reload: 800, cooldown: 800 });
  engine.finishReload(old);
  engine.applyEvent({ type: 'reload-rejected', nonce: old.nonce });
  assert.equal(arsenal.state, 'reload');
  assert.equal(engine.reloadRequest.cursor, .4);
  assert.equal(arsenal.cool, 0);
});

test('an immediate resume respects the cooldown and never overrides subsequent local cadence', () => {
  const { arsenal, sent, resume, sample, trigger } = fixture();
  resume({ cooldown: 500 });
  trigger();
  assert.equal(arsenal.slot.ammo, 8);
  assert.deepEqual(sent, []);
  arsenal.cool = .05;
  sample({ cooldown: 300 });
  assert.equal(arsenal.cool, .05);
});

test('a recovered cooldown advances behind pause instead of delaying the first valid shot', () => {
  const { arsenal, engine, sent, resume, sample, trigger } = fixture();
  resume({ cooldown: 500 }, true);
  assert.equal(arsenal.cool, .5);
  sample({ cooldown: 200 });
  assert.equal(arsenal.cool, .2);
  sample({ cooldown: 0 });
  engine.game.state = 'playing';
  trigger();
  assert.equal(sent.length, 1);
});
