import { test } from "node:test";
import assert from "node:assert/strict";
import {
  filterClientCatalog,
  mapSceneAdapter,
  modeAdapter,
  registerMapScene,
  registerModeAdapter,
} from "./content-adapters.js";

test("client catalog exposes only maps and modes with registered adapters", () => {
  const catalog = {
    defaultMap: "hotel",
    defaultMode: "tdm",
    maps: [
      { id: "hotel", name: "Hotel", version: "1", clientScene: "hotel", modes: ["tdm", "unsupported"] },
      { id: "future", name: "Future", version: "1", clientScene: "future_scene", modes: ["tdm"] },
    ],
    modes: [
      { id: "tdm", name: "TDM", clientAdapter: "teams" },
      { id: "unsupported", name: "Unsupported", clientAdapter: "future_mode" },
    ],
  };
  const filtered = filterClientCatalog(catalog);
  assert.deepEqual(filtered.maps.map((map) => map.id), ["hotel"]);
  assert.deepEqual(filtered.maps[0].modes, ["tdm"]);
  assert.deepEqual(filtered.modes.map((mode) => mode.id), ["tdm"]);
  assert.throws(() => filterClientCatalog({ ...catalog, defaultMap: "future" }), /不支持/);
});

test("registered adapters can prepare room-specific content and optional cleanup", async () => {
  const context = { room: { room: "abc" } };
  let prepared;
  const cleanup = () => {};
  registerMapScene("test_scene", { async prepare(value) { prepared = value; return cleanup; } });
  registerModeAdapter("test_mode", { async prepare(value) { assert.equal(value, context); } });
  assert.equal(await mapSceneAdapter("test_scene").prepare(context), cleanup);
  await modeAdapter("test_mode").prepare(context);
  assert.equal(prepared, context);
  assert.equal(mapSceneAdapter("missing"), null);
  assert.equal(modeAdapter("missing"), null);
});
