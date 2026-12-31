import { createSceneDisposer } from './scene-disposer.js';
import { fetchAsset } from './packed-assets.js';
import { bindThree } from './three-runtime.js';
import { DEFAULT_PRIMARY_WEAPON, WEAPON_BY_ID } from './weapon-catalog.js';
import { paintWeapon } from './weapon-camo.js';
import { standalonePreset } from './weapon-presets.js';
import { compactSockets, buildCompactMesh } from './compact-model.js';
import { prepareCarbine } from './carbine-model.js';
import { prepareRifle } from './rifle-model.js';

// Views borrow the template. The scene holds its lease until both views
// are detached. Dropping the release closure also frees the source.
function ownModel(id, build, mesh, release = createSceneDisposer(mesh)) {
  return Object.freeze({
    id, build,
    get mesh() {
      if (!mesh) throw Error('武器模型已释放。');
      return mesh;
    },
    dispose() {
      if (!mesh) return;
      mesh = null;
      release();
      release = null;
    },
  });
}

async function loadSource(THREE, id, signal, fetcher) {
  const url = new URL('../assets/models/' + WEAPON_BY_ID[id].model.file, import.meta.url);
  const [{ GLTFLoader }, { MeshoptDecoder }, { mergeGeometries }, response] = await Promise.all([
    import('./vendor/gltf-loader.js'), import('./vendor/meshopt-decoder.js'),
    import('./vendor/buffer-geometry-utils.js'), fetchAsset(url, { credentials: 'omit', signal }, fetcher),
  ]);
  if (!response.ok) throw Error(`武器资源加载失败 (${response.status}) ${url.pathname}`);
  const buffer = await response.arrayBuffer();
  signal?.throwIfAborted();
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, '');
  try {
    signal?.throwIfAborted();
    const weapon = WEAPON_BY_ID[id];
    const rifle = weapon.model.key === 'carbine'
      ? prepareCarbine(THREE, gltf, mergeGeometries)
      : prepareRifle(THREE, weapon, gltf, mergeGeometries);
    const release = createSceneDisposer(gltf);
    return { buildMesh: rifle.buildMesh, dispose() { rifle.dispose(); release(); } };
  } catch (error) {
    createSceneDisposer(gltf)();
    throw error;
  }
}

// Optics and magazines in the same scene share one download, decode and material.
// Independent cancellation domains never borrow another scene's pending load.
const sources = new WeakMap();
export async function loadWeaponModel({ THREE, id = DEFAULT_PRIMARY_WEAPON, build = {}, signal, fetcher = fetch, camos }) {
  signal?.throwIfAborted();
  const configuration = standalonePreset(id, build).build;
  if (configuration.camo !== 'factory' && !camos) throw Error('未适配的武器配件组合 ' + id);
  bindThree(THREE);
  if (configuration.camo === 'factory') return loadTemplate(THREE, id, configuration, signal, fetcher);

  const prepared = camos.prepare?.(configuration.camo);
  const model = await loadTemplate(THREE, id, configuration, signal, fetcher);
  let paint;
  try {
    if (prepared) await prepared;
    signal?.throwIfAborted();
    paint = camos(configuration.camo);
    const mesh = paintWeapon(model.mesh, paint);
    return ownModel(id, configuration, mesh, () => {
      mesh.material.dispose();
      paint.dispose();
      model.dispose();
    });
  } catch (error) {
    paint?.dispose();
    model.dispose();
    throw error;
  }
}

async function loadTemplate(THREE, id, configuration, signal, fetcher) {
  if (Object.hasOwn(compactSockets, id))
    return ownModel(id, configuration, buildCompactMesh(THREE, id, configuration));

  const scope = signal ?? fetcher;
  const entries = sources.get(scope) ?? new Set();
  let shared = [...entries].find(s => s.id === id && s.fetcher === fetcher);
  if (!shared) {
    shared = { id, fetcher, refs: 0, pending: loadSource(THREE, id, signal, fetcher) };
    entries.add(shared);
    sources.set(scope, entries);
  }
  shared.refs++;
  let source;
  function drop() {
    if (--shared.refs) return;
    entries.delete(shared);
    if (!entries.size) sources.delete(scope);
    source?.dispose();
  }
  try {
    source = await shared.pending;
    signal?.throwIfAborted();
    const mesh = source.buildMesh(configuration);
    return ownModel(id, configuration, mesh, () => { mesh.geometry.dispose(); drop(); });
  } catch (error) {
    drop();
    throw error;
  }
}
