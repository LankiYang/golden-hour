import { registerMapScene, registerModeAdapter } from "./content-capabilities.js";
import { prepareTeamHud } from './modes/teams.js';

export { nativeScene } from "./maps/scene-registry.js";
export { filterClientCatalog, mapSceneAdapter, modeAdapter, registerMapScene, registerModeAdapter } from "./content-capabilities.js";

// The menu needs capabilities and team labels synchronously. Only a selected
// map or mode needs its renderer, and the room may close during the import.
function lazyMode(load) {
  return async context => {
    context.signal?.throwIfAborted();
    const prepare = await load();
    context.signal?.throwIfAborted();
    return prepare(context);
  };
}

async function prepareTrainingWorld(engine, mapData, signal) {
  signal?.throwIfAborted();
  const world = await import("./maps/training-world.js");
  signal?.throwIfAborted();
  return world.prepareTrainingWorld(engine, mapData);
}

registerMapScene("gltf", { sharedActorLayer: true, prepareTrainingWorld, async prepare(context) {
  context.signal?.throwIfAborted();
  const [{ prepareGltfScene }, { prepareMapHud }] = await Promise.all([
    import("./maps/gltf-scene.js"), import("./maps/map-hud.js"),
  ]);
  context.signal?.throwIfAborted();
  const sceneCleanup = await prepareGltfScene(context);
  try {
    context.signal?.throwIfAborted();
    const hudCleanup = prepareMapHud(context);
    return () => { try { hudCleanup(); } finally { sceneCleanup(); } };
  } catch (failure) { sceneCleanup(); throw failure; }
} });
registerModeAdapter("teams", { async prepare(context) { return prepareTeamHud(context); } });
registerModeAdapter("hardpoint", {
  prepare: lazyMode(() => import('./modes/hardpoint.js').then(m => m.prepareHardpointHud)),
});
registerModeAdapter("defusal", {
  prepare: lazyMode(() => import('./modes/defusal.js').then(m => m.prepareDefusalHud)),
});
registerModeAdapter('zombies', {
  prepare: lazyMode(() => import('./modes/zombies.js').then(m => m.prepareZombies)),
});
