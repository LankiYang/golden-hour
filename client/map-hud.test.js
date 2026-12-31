import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareMapHud, mapRaycast } from './maps/map-hud.js';

test('map HUD occlusion follows selected-map boxes, including parallel rays and ray exclusions', () => {
  const raycast = mapRaycast([
    { min: [1, 0, -1], max: [2, 3, 1], noRay: true },
    { min: [4, 0, -1], max: [5, 3, 1] },
    { min: [8, 0, -1], max: [9, 3, 1] },
  ]);
  assert.deepEqual(raycast(0, 1, 0, 1, 0, 0, 10), { dist: 4 });
  assert.equal(raycast(0, 1, 0, 1, 0, 0, 3), false);
  assert.equal(raycast(0, 4, 0, 1, 0, 0, 10), false);
  assert.equal(raycast(0, 1, 0, -1, 0, 0, 10), false);
  assert.deepEqual(raycast(10, 1, 0, -1, 0, 0, 10), { dist: 1 });
});

test('map preparation before the first native intro restores lazily created headings on leave', () => {
  let heading = null;
  const makeCanvas = () => ({width:100,ownerDocument:{createElement:makeCanvas},style:{},replaceWith(){}});
  const originalCanvas = makeCanvas();
  const map = {cv:[originalCanvas],wm:10,hm:10,minx:-5,minz:-5,zone:{title:'hotel',textContent:'原区域'},_plan(){},reset(){},update(){}};
  const start = function() {
    heading = {style:{},getAttribute:()=>null,removeAttribute(){this.style={};},setAttribute(){}};
    return 42;
  };
  const nativeWorld = { clear(a, b) { return !this.raycast(a.x, a.y, a.z, 1, 0, 0, b.x - a.x); }, raycast: () => false };
  const hud = {map,update(dt, state){ return state.world.clear({x:0,y:1,z:0}, {x:9,y:1,z:0}); },matchStart:start,board(){},e:{intro:{querySelector:()=>heading}}};
  const ctx = {hud,world:nativeWorld};
  const blocker = {min:[4,0,-1],max:[5,2,1]};
  const dispose = prepareMapHud({engine:{ctx},mapData:{mapId:'shipment',bounds:{minX:-16,maxX:16,minZ:-15,maxZ:15},colliders:[blocker]},room:{mapName:'装卸货场'}});
  assert.equal(heading,null);
  assert.equal(hud.update(0,{world:nativeWorld}),false);
  assert.equal(ctx.world,nativeWorld);
  assert.equal(hud.matchStart(),42);
  assert.equal(heading.textContent,'装卸货场');
  assert.equal(heading.style.textAlign,'center');
  map.update(); assert.equal(map.zone.textContent,'装卸货场');
  dispose(); dispose();
  assert.equal(hud.update(0,{world:nativeWorld}),true);
  assert.equal(hud.matchStart,start);
  assert.equal(map.cv[0],originalCanvas);
  assert.equal(map.zone.textContent,'原区域');
  assert.deepEqual(heading.style,{});
});

test('HUD spatial index matches individual box hits without reordering the map', () => {
  const boxes = Array.from({ length: 128 }, (_, i) => ({
    min: [i % 16 - 8, 0, (i >> 4) - 4], max: [i % 16 - 7.6, 2, (i >> 4) - 3.6], noRay: i % 9 === 0,
  }));
  boxes.push({ min: [-80, -1, -80], max: [80, 0, 80] });
  const cast = mapRaycast(Object.freeze(boxes)), singles = boxes.map(box => mapRaycast([box]));
  for (let i = 0; i < 200; i++) {
    const args = [i % 20 - 10, i % 4, i % 12 - 6, i % 3 - 1, i % 5 ? 0 : -1, Math.cos(i), 20];
    const nearest = Math.min(...singles.map(ray => ray(...args)?.dist ?? Infinity));
    assert.deepEqual(cast(...args), Number.isFinite(nearest) ? { dist: nearest } : false);
  }
});

for (const [mapId, version, step] of [['favela', '1', 1], ['terminal', '4', 2.5], ['crash', '1', 1]]) {
  test(`${mapId} radar covers lower and upper routes on both HUD layers`, () =>
    checkWalkablePlan(mapId, version, step));
}

async function checkWalkablePlan(mapId, version, step) {
  const { readFile } = await import('node:fs/promises');
  const { createCanvas } = await import('@napi-rs/canvas');
  const load = async file => JSON.parse(await readFile(new URL(`../assets/maps/${mapId}/${version}/${file}`, import.meta.url)));
  const data = await load('world.json');
  const { spawns } = await load('gameplay.json');
  const old = {
    width: 140, replaceWith() {},
    ownerDocument: { createElement() {
      return Object.assign(createCanvas(1, 1), { style: {}, replaceWith() {} });
    } },
  };
  const map = { cv: [old, old], wm: 10, zone: {}, reset() {}, _plan() { assert.fail('flat floor'); } };
  const hud = { map, update() {}, matchStart() {}, board() {}, e: { intro: { querySelector: () => null } } };
  const dispose = prepareMapHud({
    engine: { ctx: { hud, world: {} } }, room: {},
    mapData: { ...data, mapId, version },
  });
  const occupied = new Set(data.nodes.map(({ pos: [x, , z] }) => x + ',' + z));
  const { pos: [x, , z] } = data.nodes.find(({ pos: [x, , z] }) => !occupied.has((x + step) + ',' + z));
  const elevations = spawns.map(({ pos }) => pos[1]);
  assert.ok(Math.max(...elevations) - Math.min(...elevations) > 3);
  for (const canvas of map.cv) {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const alpha = (px, pz) => {
      const index = Math.floor((pz - map.minz) * 14) * canvas.width + Math.floor((px - map.minx) * 14);
      return pixels[index * 4 + 3];
    };
    for (const { pos } of spawns) assert.ok(alpha(pos[0], pos[2]) > 0, `missing spawn at ${pos}`);
    for (const { pos } of data.nodes) assert.ok(alpha(pos[0], pos[2]) > 0, `missing path at ${pos}`);
    assert.ok(alpha(x + step / 2, z) > alpha(x, z));
    assert.equal(alpha(x + step, z), 0);
  }
  dispose();
  assert.deepEqual(map.cv, [old, old]);
}
