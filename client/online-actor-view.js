import { createActorView } from './actor-view.js';
import { createActorPool } from './actor-pool.js';
import { DEFAULT_PRIMARY_WEAPON } from './weapon-catalog.js';
import { loadWeaponModel } from './weapon-model.js';
import { teamActorWeapons } from './weapon-presets.js';

// One room, one attachment to the native world. The host still owns the
// snapshot clock, gameplay actors, hit feedback, camera and render loop.
export async function createOnlineActorView({ THREE, gfx, layers, signal, policy, fetcher, loadModel = loadWeaponModel, cooperative = false }) {
  signal?.throwIfAborted();
  const group = new THREE.Group();
  group.name = 'online-actors';
  const lifetime = new AbortController();
  const options = { THREE, signal: lifetime.signal, fetcher };
  const models = new Map();
  let pool, disposed = false;

  function release(resource) {
    try { resource?.dispose(); }
    catch { globalThis.GHDiagnostics?.record('online-actor-cleanup-error'); }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    lifetime.abort();
    layers.forget(group);
    group.removeFromParent();
    release(pool);
    for (const model of models.values()) release(model);
    models.clear();
  }

  // A decoder can finish after cancellation. Drain all initial leases before
  // handing the host an error, and publish the group only after a full bake.
  const cancel = () => lifetime.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const weapons = cooperative ? [DEFAULT_PRIMARY_WEAPON] : teamActorWeapons;
    const sources = await Promise.allSettled(weapons.map(id => loadModel({ ...options, id })));
    for (const result of sources) if (result.status === 'fulfilled') models.set(result.value.id, result.value);
    lifetime.signal.throwIfAborted();
    for (const result of sources) if (result.status === 'rejected') throw result.reason;
    const view = await createActorView({ ...options, scene: group, camera: gfx.camera,
      weaponModels: models, weaponModel: models.get(DEFAULT_PRIMARY_WEAPON) });
    pool = createActorPool({ view, models, policy, loadModel: id => loadModel({ ...options, id }) });
    lifetime.signal.throwIfAborted();
    gfx.scene.add(group);
    layers.share(group);
    lifetime.signal.throwIfAborted();
    signal?.addEventListener('abort', dispose, { once: true });
  } catch (error) {
    dispose();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }

  return { ...pool, dispose };
}
