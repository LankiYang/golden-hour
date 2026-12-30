import { Group, Vector3, PerspectiveCamera } from 'three';
import { World, motion } from './simulation.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareTrainingFlight, prepareTrainingWorld, trainingRoutes } from './maps/training-world.js';

test('K9 handles stale goals without displacing valid shortest paths', () => {
  const routes = trainingRoutes([
    { i: 0, links: [{ to: 1, c: 2 }, { to: 2, c: 8 }] },
    { i: 1, links: [{ to: 2, c: 3 }] },
    { i: 2, links: [] },
  ]);
  const goal = routes.row(2);
  assert.deepEqual([...goal.distance], [5, 3, 0]);
  assert.deepEqual([...goal.next], [1, 2, 2]);

  const missing = routes.row(2813);
  assert.deepEqual([...missing.distance], [1e9, 1e9, 1e9]);
  assert.deepEqual([...missing.next], [-1, -1, -1]);
  for (const bad of [-1, 0.5, 3, NaN, Infinity, undefined, '2']) {
    assert.equal(routes.row(bad), missing);
  }
  assert.equal(routes.row(2), goal);
  assert.deepEqual([...routes.row(0).next], [0, -1, -1]);
});

test('entering and leaving authored maps invalidates cached nodes on reused actors', () => {
  class Nav {
    nodes = [];
    add(x, y, z) { this.nodes.push({ i: this.nodes.length, x, y, z, links: [] }); }
  }
  class World { addCollider() {} }
  const nav = new Nav();
  nav.add(5, 0, 0);
  const hotelNodes = nav.nodes;
  const player = { e: {}, _k9n: 0 };
  const bot = { e: {}, corpses: [], _k9n: 0 };
  const k9 = { nn: 1, navDistance() {} };
  const match = { actors: [player, bot], bots: [bot], k9 };
  const engine = {
    ctx: {},
    training: {
      player, match, nav, world: new World(), physics: { reset() {} },
      glass: { panes: [], reset() {} }, hotel: { inPool() {} }, fx: {},
    },
  };
  const restore = prepareTrainingWorld(engine, {
    colliders: [], spawns: [],
    nodes: [{ pos: [0, 0, 0], links: [1] }, { pos: [2, 0, 0], links: [] }],
  });
  assert.deepEqual(match.actors.map(actor => actor._k9n), [-1, -1]);
  assert.equal(k9.ghRoutes.row(1).next[0], 1);
  player._k9n = 0;
  bot._k9n = 1;

  restore();
  assert.equal(nav.nodes, hotelNodes);
  assert.equal(k9.ghRoutes, undefined);
  assert.deepEqual(match.actors.map(actor => actor._k9n), [-1, -1]);
});


test('training queries stop at the real face of a rotated wall and restore the native world', () => {
  const { engine, world, hotelRay } = nativeFixture();
  const theta = Math.PI / 4, c = Math.cos(theta), s = Math.sin(theta);
  const wall = { min: [-4, 0, -.1], max: [4, 3, .1], yaw: theta };
  const floor = { min: [-6, -.4, -6], max: [6, 0, 6] };
  const step = { min: [1, 0, 2], max: [2.2, .2, 4], yaw: theta };
  const physics = engine.training.physics;
  const nativeStep = body => {
    const [x, , z] = body.x;
    const boxes = physics.world.query(x-.3, z-.3, x+.3, z+.3, physics._cands);
    assert.ok(!boxes.some(col => col.shape === wall), 'the native solver must not see the enclosing box');
  };
  Object.assign(physics, { world, _step: nativeStep, _cands: [], _centroid() {} });
  const dispose = prepareTrainingWorld(engine, { colliders: [wall, floor, step], spawns: [], nodes: [] });
  try {
    const hit = {};
    const particle = d => ({ x: [s*d,1,c*d], o: [s*d,1,c*d], n: 1, r: [.05] });
    const free = particle(3.4), contact = particle(.115);
    physics._step(free);
    assert.deepEqual(free, particle(3.4), 'no phantom impact in empty corners');
    physics._step(contact);
    assert.ok(Math.abs(contact.x[0]*s + contact.x[2]*c - .15) < 1e-8);
    assert.deepEqual(contact.o, contact.x, 'depenetration must not add velocity');
    assert.ok(world.raycast(2 * s, 1, 2 * c, -s, 0, -c, 10, hit));
    assert.ok(Math.abs(hit.t - 1.9) < 1e-8);
    assert.ok(Math.abs(hit.nx - s) < 1e-8 && Math.abs(hit.nz - c) < 1e-8);
    assert.equal(world.overlap(2.3, .4, 2.3, 2.5, 1, 2.5), null, 'empty corner inside the broad phase box');
    const actor = { x: 2 * s, y: .001, z: 2 * c, r: .32, h: 1.8, onGround: true };
    for (let i = 0; i < 30; i++) world.move(actor, -.1 * s, -.05, -.1 * c, { step: .42, snap: true });
    assert.ok(actor.x * s + actor.z * c > .418, 'movement cannot cross the wall');
    assert.ok(actor.hitWall);
    assert.equal(world.groundAt(1.6, 3, .22), .2);
    const walker = { x: .3, y: .001, z: 3, r: .32, h: 1.8, onGround: true };
    for (let i = 0; i < 9; i++) world.move(walker, .1, -.045, 0, { step: .42, snap: true });
    assert.ok(walker.y > .19 && walker.onGround, 'native step logic climbs the rotated tread');
  } finally {
    dispose();
  }
  assert.equal(physics.world, world);
  assert.equal(physics._step, nativeStep);
  assert.equal(world.raycast, hotelRay);
  assert.equal(world.cols.length, 0);
});

function nativeFixture() {
  const bundle = readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
  const code = /,Mw=(class\{.*?\});var ww=/s.exec(bundle)?.[1];
  assert.ok(code, 'native world must be available');
  const NativeWorld = new Function('const Gd=4,Nr=0.0001,Tg=0.001; return ' + code)();
  const world = new NativeWorld(), hotelRay = world.raycast;
  const nav = { constructor: class { nodes = []; add() {} }, add() {} };
  const engine = {
    ctx: {},
    training: {
      player: { e: {} }, match: { actors: [], bots: [], k9: { navDistance() {} } },
      nav, world, physics: { reset() {} }, glass: { panes: [], reset() {} },
      hotel: { inPool() {} }, fx: {},
    },
  };
  return {engine, world, hotelRay};
}

test('Nuketown tilted room, garage and exterior walls permit tangential travel', () => {
  const data = JSON.parse(readFileSync(new URL('../assets/maps/nuketown/3/world.json', import.meta.url)));
  const w = new World(data.colliders, data.bounds);
  const { engine, world } = nativeFixture();
  const restore = prepareTrainingWorld(engine, { colliders: data.colliders, spawns: [], nodes: [] });
  let lanes = 0;
  try {
    for (const c of data.colliders) {
      if (!c.yaw || c.noMove || ![3.07, 6.32, 2.95].includes(c.max[1])) continue;
      const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
      const a = c.max[0]-c.min[0], b = c.max[2]-c.min[2];
      if (Math.max(a,b) < 1.4 || Math.min(a,b) > .4) continue;
      for (const side of [-1,1]) for (const dir of [-1,1]) {
        const [nx,nz] = a>b ? [sn*side,cs*side] : [cs*side,-sn*side];
        const tx = nz*dir, tz = -nx*dir, r = Math.min(a,b)/2+.321;
        const x = (c.min[0]+c.max[0])/2+nx*r, z = (c.min[2]+c.max[2])/2+nz*r;
        const y = w.groundAt(x,z,c.max[1]>4 ? 3.23 : .18,.05);
        if (!Number.isFinite(y) || [0,.15,.3,.45,.6,.75].some(d => w.blockedAt(x+tx*d,y,z+tz*d,1.8))) continue;
        const m = motion({x,y,z});
        const actor = {x,y:y+.001,z,r:.32,h:1.8,onGround:true};
        const yaw = Math.atan2(nx*.7-tx,nz*.7-tz);
        for (let i=0; i<12; i++) {
          w.move(m,{yaw,forward:1,right:0,buttons:0});
          world.move(actor,-Math.sin(yaw)*.055,-.01,-Math.cos(yaw)*.055,{step:.42,snap:true});
        }
        for (const body of [m,actor])
          assert.ok((body.x-x)*tx+(body.z-z)*tz >= .25, (body === m ? 'online' : 'training')+' stuck at '+[x,y,z]);
        lanes++;
      }
    }
    assert.ok(lanes >= 240);
  } finally { restore(); }
});

test('training flight uses the native solver at a stable rate and bounces on physical boundaries', () => {
  const bundle = readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
  const source = /,_w=(class\{.*?\}),p\$=new Float32Array/s.exec(bundle)?.[1];
  assert.ok(source, 'native physics must be available');
  const Physics = new Function('xr','DD','X2','return '+source)(new Vector3(),9.81,{});
  const {engine, world} = nativeFixture();
  const physics = engine.training.physics = Object.assign(Object.create(Physics.prototype), {
    world, scene:new Group(), reset(){}, _cands:[], bodies:[], h:1/90,
    hooks:{audio:{grenadeBounce(){}},fx:{}},
  });
  engine.training.gfx = {camera:new PerspectiveCamera(),renderer:{domElement:{height:480}}};
  const original = physics._step, launch = physics.throwGrenade;
  const floor = { min:[-10,-1,-10], max:[10,0,10] };
  const wall = { min:[2,0,-4], max:[2.04,4,4], noRay:true };
  const run = (yaw, schedule) => {
    const restoreWorld = prepareTrainingWorld(engine, { colliders:[floor,{...wall,yaw}], nodes:[],spawns:[] });
    const restore = prepareTrainingFlight(engine.training);
    const model = new Group();
    const start = new Vector3(0,1,0);
    const body = physics.throwGrenade(model,start,new Vector3(8,1,0),2,engine.training.player);
    assert.deepEqual(model.position.toArray(),start.toArray());
    assert.equal(model.parent,physics.scene);
    const frames = [];
    for (let n=0;n<30;n++) {
      for (const dt of schedule) physics._step(body,dt,.5);
      frames.push([...body.x]);
    }
    assert.ok(frames.every(([x,y])=>x<2.05 && y>=.049));
    assert.ok(frames[10][0]<frames[7][0], 'reflected off the thin boundary');
    if (yaw) assert.ok(Math.abs(frames[10][2])>.1,'angled wall redirects the prop');
    else assert.equal(frames[10][2],0);
    assert.ok(frames.some(([,y],i)=>i>16 && y>frames[i-1][1]),'floor bounce');
    restore();
    restoreWorld();
    assert.equal(physics.throwGrenade,launch);
    assert.equal(physics._step,original);
    assert.equal(physics.world,world);
    return frames;
  };
  for (const yaw of [0,.18]) {
    const expected = run(yaw,[1/30]);
    for (const schedule of [[1/60,1/60], [1/120,1/120,1/120,1/120], [.004,.012,1/30-.016]])
      assert.deepEqual(run(yaw,schedule),expected);
  }
});

test('Source ladders lead onto the same landings in prediction and native training', () => {
  const routes = JSON.parse(readFileSync(new URL('../internal/game/testdata/source-ladders.json', import.meta.url)));
  for (const id of new Set(routes.map(r => r.map))) {
    const { colliders, bounds } = JSON.parse(readFileSync(new URL(`../assets/maps/${id}/1/world.json`, import.meta.url)));
    const prediction = new World(colliders, bounds);
    const { engine, world } = nativeFixture(), player = engine.training.player;
    const restore = prepareTrainingWorld(engine, { colliders, nodes: [], spawns: [] });
    try {
      for (const route of routes.filter(r => r.map === id)) {
        const [x, y, z] = route.start, yaw = route.yaw * Math.PI / 180;
        const landed = body => Math.abs(body.y - route.landing) < .05 && Math.hypot(body.x - x, body.z - z) > 2.6;
        const state = motion({ x, y, z });
        for (let i = 0; i < 300 && !(state.ground && landed(state)); i++)
          prediction.move(state, { forward: 1, right: 0, buttons: 0, yaw });
        assert.ok(state.ground && landed(state), `${id} prediction stopped at height ${state.y}`);

        for (const [hz, limit] of [[60, 4.6], [20, 7.5]]) {
          const actor = player.e = { x, y: y + .001, z, r: .32, h: 1.8, onGround: true };
          const vel = player.vel = { x: 0, y: 0, z: 0 };
          player.yaw = yaw;
          player.mode = 'normal';
          player.ctx = { input: { any: codes => codes.includes('KeyW') } };
          for (let i = 0; i < 5 * hz && !(actor.onGround && landed(actor)); i++) {
            const speed = Math.min(limit, Math.hypot(vel.x, vel.z) + (actor.onGround ? 40 : 18) / hz);
            vel.x = -Math.sin(yaw) * speed;
            vel.z = -Math.cos(yaw) * speed;
            vel.y -= 22 / hz;
            world.move(actor, vel.x / hz, vel.y / hz, vel.z / hz, { step: .42, snap: vel.y <= 0 });
            if (actor.onGround || actor.hitCeil) vel.y = 0;
          }
          assert.ok(actor.onGround && landed(actor), `${id} training at ${hz} Hz stopped at height ${actor.y}`);
        }
      }
    } finally { restore(); }
  }
});

test('ladders require a forward approach and respect ceilings and retreat', () => {
  const w = new World([
    { min: [-7, -.1, -7], max: [7, 0, 7] },
    { min: [-.4, 0, -.05], max: [.4, 5, 0], ladder: true },
    { min: [-1, 3, 0], max: [1, 3.2, 1] },
  ]);
  for (const [x, z, yaw, forward, right] of [
    [0, .36, 0, 0, 1], [.75, -.02, Math.PI / 2, 1, 0], [0, .36, Math.PI, 1, 0],
  ]) {
    const body = motion({ x, y: 0, z });
    w.move(body, { yaw, forward, right, buttons: 0 });
    assert.equal(body.y, 0);
  }
  const body = motion({ x: 0, y: 0, z: .36 });
  for (let i = 0; i < 60; i++) w.move(body, { yaw: 0, forward: 1, right: 0, buttons: 0 });
  assert.ok(Math.abs(body.y - 1.2) < .002);
  for (let i = 0; i < 60; i++) w.move(body, { yaw: 0, forward: -1, right: 0, buttons: 0 });
  assert.ok(body.ground && body.z > 1);
});
