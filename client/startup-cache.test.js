import { test } from "node:test";
import assert from "node:assert/strict";
import {
  captureMaterials,
  restoreMaterials,
  writeMaterialsCache,
} from "./startup-cache.js";

const vec = (x, y) => ({
  toArray: () => [x, y],
  fromArray(v) {
    this.value = v;
  },
});
function texture(data = new Uint8Array([1, 2, 3, 4])) {
  return {
    isTexture: true,
    isDataTexture: true,
    image: { width: 1, height: 1, data },
    repeat: vec(2, 3),
    offset: vec(0.1, 0.2),
    center: vec(0, 0),
    userData: { tile: [0.5, 1] },
    flipY: false,
    colorSpace: "srgb",
    wrapS: 1000,
    generateMipmaps: true,
  };
}
const create = (record) => ({
  image: { data: record.data, width: record.width, height: record.height },
  repeat: vec(0, 0),
  offset: vec(0, 0),
  center: vec(0, 0),
});
test("material cache preserves pixels, UV settings, colour and shared textures", () => {
  const original = texture();
  const pack = captureMaterials({
    timings: { old: 99 },
    floor: { map: original, tile: [1, 2] },
    art: [original],
  });
  const result = restoreMaterials(structuredClone(pack), create, 4);
  assert.equal(pack.textures.length, 1);
  assert.equal(pack.textures[0].canvas, false);
  assert.equal(pack.bytes, 4);
  assert.deepEqual(result.floor.map.image.data, original.image.data);
  assert.equal(result.art[0], result.floor.map);
  assert.deepEqual(result.floor.map.repeat.value, [2, 3]);
  assert.equal(result.floor.map.flipY, false);
  assert.equal(result.floor.map.colorSpace, "srgb");
  assert.equal(result.floor.map.anisotropy, 4);
  assert.equal(result.floor.map.needsUpdate, true);
});
test("corrupt or obsolete material data fails safely", () => {
  assert.equal(restoreMaterials({ schema: 2 }, create, 4), null);
  const pack = captureMaterials({ map: texture() });
  const bad = structuredClone(pack);
  bad.textures[0].data = new Uint8Array(3);
  assert.throws(() => restoreMaterials(bad, create, 4), /Invalid/);
  pack.tree.map.texture = 99;
  assert.throws(() => restoreMaterials(pack, create, 4), /reference/);
});

test("canvas material pixels retain their original upload type", () => {
  const original = texture();
  original.isDataTexture = false;
  original.flipY = true;
  original.image = {
    width: 1,
    height: 1,
    getContext: () => ({
      getImageData: () => ({ data: new Uint8ClampedArray([5, 6, 7, 8]) }),
    }),
  };
  const pack = captureMaterials({ screen: original });
  assert.equal(pack.textures[0].canvas, true);
  assert.equal(pack.textures[0].properties.flipY, true);
  assert.deepEqual(Array.from(pack.textures[0].data), [5, 6, 7, 8]);
});

test("mobile capture obeys its own smaller byte budget", () => {
  assert.throws(() => captureMaterials({ map: texture() }, 3), /budget/);
  assert.equal(captureMaterials({ map: texture() }, 4).bytes, 4);
});

test("cache budget is checked before allocating any canvas pixel readbacks", () => {
  let readbacks = 0;
  const canvas = texture();
  canvas.isDataTexture = false;
  canvas.image = { width: 4, height: 4, getContext() { readbacks++; throw Error("readback"); } };
  assert.throws(() => captureMaterials({ first: texture(), canvas }, 4), /budget/);
  assert.equal(readbacks, 0);
});

test("an invalid later record or reference cannot create partial restored textures", () => {
  const pack = captureMaterials({ a: texture(), b: texture() });
  let created = 0;
  pack.textures[1].data = new Uint8Array(3);
  assert.throws(() => restoreMaterials(pack, () => { created++; return create(); }, 4), /Invalid/);
  assert.equal(created, 0);
  pack.textures[1].data = new Uint8Array(4);
  pack.tree.b.texture = 12;
  assert.throws(() => restoreMaterials(pack, () => { created++; return create(); }, 4), /reference/);
  assert.equal(created, 0);
});

test("consumed cache records release pixels while restored textures retain shared references", () => {
  const original = texture();
  const pack = captureMaterials({ a: original, b: original });
  const restored = restoreMaterials(pack, create, 4, { consume: true });
  assert.deepEqual(pack.textures, [null]);
  assert.equal(restored.a, restored.b);
  assert.deepEqual([...restored.a.image.data], [1, 2, 3, 4]);
});

test("material cache writer reads the next canvas only after the previous IDB write", async (t) => {
  const requests = [], captures = [];
  let tx, closed = 0;
  const store = { clear() {}, put(value) {
    const request = { value: structuredClone(value) };
    requests.push(request);
    return request;
  } };
  const db = { transaction() { tx = { objectStore: () => store, abort() {} }; return tx; }, close() { closed++; } };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else delete globalThis.indexedDB;
  });
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open() {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  } } });
  const canvas = (id) => {
    const value = texture();
    value.isDataTexture = false;
    value.image = { width: 1, height: 1, getContext: () => ({ getImageData() {
      captures.push(id);
      return { data: new Uint8ClampedArray([id, 2, 3, 4]) };
    } }) };
    return value;
  };
  const writing = writeMaterialsCache("key", { a: canvas(1), b: canvas(2) });
  await new Promise(setImmediate);
  assert.deepEqual(captures, [], "manifest starts without material readbacks");
  requests[0].onsuccess();
  assert.deepEqual(captures, [1]);
  requests[1].onsuccess();
  assert.deepEqual(captures, [1, 2]);
  requests[2].onsuccess();
  tx.oncomplete();
  assert.deepEqual(await writing, { bytes: 8, textures: 2 });
  assert.equal(closed, 1);
});
