import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCatalog, loadMapData, validateCatalog, validateMapData } from "./catalog.js";

const catalog = {
  defaultMap: "hotel",
  defaultMode: "tdm",
  maps: [{ id: "hotel", name: "暮色酒店", version: "1", clientScene: "hotel", modes: ["tdm"] }],
  modes: [{ id: "tdm", name: "团队死斗", clientAdapter: "teams" }],
};

test("catalog validates registered map and mode IDs against their defaults", () => {
  assert.deepEqual(validateCatalog(catalog), catalog);
  assert.throws(() => validateCatalog({ ...catalog, defaultMap: "missing" }), /不完整/);
  assert.throws(() => validateCatalog({ ...catalog, modes: [{ ...catalog.modes[0], id: "../tdm" }] }), /不完整/);
  assert.throws(() => validateCatalog({ ...catalog, maps: [{ ...catalog.maps[0], modes: [] }] }), /不完整/);
});

test("catalog revision survives loading and rejects malformed values without changing legacy catalogs", async () => {
  const current = { ...catalog, catalogRevision: "fedcba9876543210" };
  const loaded = await loadCatalog("https://api.test", "https://toy.test/play", async () => ({ ok: true, json: async () => current }));
  assert.deepEqual(loaded, current);
  for (const catalogRevision of ["", "1234", "FEDCBA9876543210", null, [current.catalogRevision]]) {
    assert.throws(() => validateCatalog({ ...catalog, catalogRevision }), /目录无效/);
  }
});

test("map data revisions are optional, but only 16 lowercase hex digits may enter a request", async () => {
  const revised = dataRevision => ({ ...catalog, maps: [{ ...catalog.maps[0], dataRevision }] });
  const revision = "0123456789abcdef";
  assert.deepEqual(validateCatalog(revised(revision)), revised(revision));
  const requests = [];
  const fetcher = async url => { requests.push(url.href); return { ok: false, status: 409 }; };
  const load = rev => loadMapData("https://api.test", "https://toy.test/play", "dust2", "17", fetcher, rev);
  for (const invalid of ["", null, [revision], revision.toUpperCase(), revision.slice(1), revision + "0", "v1&floor=9"]) {
    assert.throws(() => validateCatalog(revised(invalid)), /不完整/);
    await assert.rejects(load(invalid), /地址无效/);
  }
  await assert.rejects(load(revision), { status: 409 });
  await assert.rejects(load(), { status: 409 });
  assert.deepEqual(requests, [
    "https://api.test/api/maps/dust2?v=17&rev=0123456789abcdef&floor=2",
    "https://api.test/api/maps/dust2?v=17&floor=2",
  ]);
});

test("catalog loads only from the HTML-approved API origin without credentials", async () => {
  let request;
  const result = await loadCatalog("https://api.test", "https://toy.test/play", async (...args) => {
    request = args;
    return { ok: true, json: async () => catalog };
  });
  assert.deepEqual(result, catalog);
  assert.equal(request[0].href, "https://api.test/api/catalog");
  assert.equal(request[1].credentials, "omit");
  assert.equal(request[1].cache, "no-store");
  await assert.rejects(loadCatalog("https://evil.test/path", "https://toy.test/play", async () => ({ ok: true, json: async () => catalog })), /完整的 Origin/);
  await assert.rejects(loadCatalog("https://api.test", "https://toy.test/play", async () => ({ ok: false })), /不可用/);
});

test("map geometry is versioned, validated and requested from the approved backend", async () => {
  const map = {
    mapId: "warehouse", version: "v2", bounds: { minX: -4, maxX: 4, minZ: -8, maxZ: 8 },
    colliders: [{ min: [-5, -1, -9], max: [5, 0, 9], noMove: false, noRay: false }],
    nodes: [{ pos: [0, 0, 0], links: [] }],
  };
  let request;
  const data = await loadMapData("https://api.test", "https://toy.test/play", "warehouse", "v2", async (url, init) => {
    request = { url, init };
    return { ok: true, json: async () => map };
  });
  assert.deepEqual(data, map);
  assert.equal(request.url.href, "https://api.test/api/maps/warehouse?v=v2");
  assert.equal(request.init.cache, "force-cache");
  assert.equal(request.init.credentials, "omit");
  assert.throws(() => validateMapData({ ...map, colliders: [] }, "warehouse", "v2"), /碰撞数据/);
  assert.throws(() => validateMapData({ ...map, colliders: [{ min: [-1e9, -1, -1e9], max: [1e9, 0, 1e9], noMove: false, noRay: false }] }, 'warehouse', 'v2'), /碰撞数据/);
  assert.throws(() => validateMapData({ ...map, colliders: [{ min: [-10000, -1, -10000], max: [10000, 0, 10000], noMove: false, noRay: false }] }, 'warehouse', 'v2'), /网格/);
  await assert.rejects(loadMapData("https://api.test/path", "https://toy.test/play", "warehouse", "v2", async () => ({ ok: true })), /完整的 Origin/);
});

test("catalog rejects ambiguous identities and dangling map-to-mode links", () => {
  for (const key of ["maps", "modes"]) {
    assert.throws(() => validateCatalog({ ...catalog, [key]: [...catalog[key], catalog[key][0]] }), /不完整/);
  }
  for (const modes of [["tdm", "tdm"], ["tdm", "not-registered"]]) {
    assert.throws(() => validateCatalog({ ...catalog, maps: [{ ...catalog.maps[0], modes }] }), /不完整/);
  }
});
