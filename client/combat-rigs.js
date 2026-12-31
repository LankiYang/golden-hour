import { releaseLostContext } from './scene-disposer.js';
import { createActorPool } from './actor-pool.js';
import { createActorView } from './actor-view.js';
import { createWeaponCamos } from './weapon-camo.js';
import { loadWeaponModel } from './weapon-model.js';
import { createWeaponView } from './weapon-view.js';
import { decodeStartupPack } from './startup-pack.js';
import { fetchAsset } from './packed-assets.js';
import { standalonePreset, teamActorWeapons } from './weapon-presets.js';
import { DEFAULT_PRIMARY_WEAPON } from './weapon-catalog.js';

async function loadArms(policy, signal) {
  const response = await fetch(new URL('../assets/startup-pack.bin', import.meta.url), { signal });
  if (!response.ok) throw Error('无法读取第一人称模型。');
  const { arms } = await decodeStartupPack(await response.arrayBuffer(), null,
    { textureLimit: policy.textureLimit, armsOnly: true });
  if (!arms) throw Error('缺少第一人称手臂数据。');
  return arms;
}

async function loadGrips(signal) {
  const response = await fetchAsset(new URL('../assets/grips.json', import.meta.url), { credentials: 'omit', signal });
  if (!response.ok) throw Error('无法读取握持动作。');
  const { grips } = await response.json();
  if (!grips) throw Error('缺少握持动作。');
  return grips;
}

// A scene owns the shared sources. Switching presets replaces the arms rig
// and optional local variant only, never the actor pool, map or simulation.
export async function createCombatRigs({ THREE, renderer, scene, camera, policy, signal, weaponCamo, teamActors = true, networked = false, loadModel = loadWeaponModel }) {
  const lifetime = networked ? new AbortController() : null;
  if (lifetime) signal = AbortSignal.any([signal, lifetime.signal]);
  const camos = createWeaponCamos(THREE, weaponCamo);
  const options = { THREE, scene, camera, signal };
  // Solo survival has no other human seats. Leave the four team bot
  // weapons and operator mesh out of its map/rig startup budget.
  // A cooperative room can still have human squadmates.
  const actorWeapons = teamActors ? teamActorWeapons : networked ? [DEFAULT_PRIMARY_WEAPON] : [];
  const sources = await Promise.allSettled([
    loadArms(policy, signal), loadGrips(signal),
    ...actorWeapons.map(id => loadModel({ THREE, id, signal })),
  ]);
  const arms = sources[0].value, grips = sources[1].value;
  const weaponModels = new Map(actorWeapons.map((id, i) => [id, sources[i + 2].value]));
  let actors, current, disposed = false, selection = 0;
  // Use one fetcher per optional rifle. The world model and local variants
  // can now share even a pending GLB decode. Keep only the downloaded bytes
  // between solo selections, dropping them once the actor pool owns a lease.
  const downloads = new Map();
  async function loadVariant(id, build) {
    if (actorWeapons.includes(id)) return loadModel({ THREE, id, build, signal, camos });
    let source = downloads.get(id);
    if (!source) {
      source = { async fetcher(url, init) {
        if (source.blob) return new Response(source.blob);
        const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
        const response = await fetch(url, { ...init, signal: timeout });
        if (!response.ok) return response;
        const blob = await response.blob();
        timeout.throwIfAborted();
        source.blob = blob;
        return new Response(blob);
      } };
      downloads.set(id, source);
    }
    try {
      const model = await loadModel({ THREE, id, build, signal, camos, fetcher: source.fetcher });
      if (!build || weaponModels.has(id)) source.blob = null;
      return model;
    } catch (error) {
      // A retry after a failed GLB decode must fetch fresh bytes.
      source.blob = null;
      throw error;
    }
  }
  const rigs = new Map();
  function release({ view, model }) {
    view.dispose();
    if (weaponModels.get(model.id) !== model) model.dispose();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    lifetime?.abort();
    downloads.clear();
    actors?.dispose();
    for (const rig of rigs.values()) release(rig);
    rigs.clear();
    current = null;
    for (const model of weaponModels.values()) model?.dispose();
    weaponModels.clear();
    if (arms) for (const ref of [...Object.values(arms.atlas), arms.sleeve.weave]) ref?.image?.close?.();
  }
  try {
    signal.throwIfAborted();
    for (const result of sources) if (result.status === 'rejected') throw result.reason;
    if (actorWeapons.length) {
      const view = await createActorView({ ...options, weaponModels, weaponModel: weaponModels.get(DEFAULT_PRIMARY_WEAPON) });
      actors = networked ? createActorPool({ view, models: weaponModels, policy, loadModel: loadVariant }) : view;
    }
    signal.throwIfAborted();
  } catch (error) {
    dispose();
    throw error;
  }

  async function createRig({ weapon: id, build }) {
    signal.throwIfAborted();
    const base = weaponModels.get(id);
    let view, next;
    try {
      next = base?.build === build ? base : await loadVariant(id, build);
      view = await createWeaponView({ ...options, renderer, arms, grips, weaponModel: next });
      signal.throwIfAborted();
      if (disposed) throw new DOMException('训练场景已释放', 'AbortError');
    } catch (error) {
      view?.dispose();
      if (next && next !== base) next.dispose();
      throw error;
    }
    return { model: next, view };
  }
  // Stage both hands before changing the active pair. Failed model loads
  // cannot leave a half-switched kit or discard the last playable one.
  async function select(id, requested, partner) {
    const wanted = [standalonePreset(id, requested)];
    if (partner?.weapon === id) throw Error('主副武器不能相同。');
    if (partner) wanted.push(standalonePreset(partner.weapon, partner.build));
    const request = ++selection;
    const staged = new Map(), created = [];
    let ready = false;
    try {
      for (const preset of wanted) {
        const old = rigs.get(preset.weapon);
        let rig = old;
        if (old?.model.build !== preset.build) {
          rig = await createRig(preset);
          created.push(rig);
        }
        // A later loadout can commit while this decode is in flight.
        // It owns any reused rigs. Retire only our private additions.
        if (request !== selection) return false;
        staged.set(preset.weapon, rig);
      }
      signal.throwIfAborted();
      if (disposed) throw new DOMException('训练场景已释放', 'AbortError');
      ready = true;
    } catch (error) {
      if (request !== selection) return false;
      throw error;
    } finally {
      if (!ready) for (const rig of created) release(rig);
    }
    const next = staged.get(id);
    if (current && current !== next) current.view.update(0, { alive: false });
    for (const [key, rig] of rigs) if (staged.get(key) !== rig) release(rig);
    rigs.clear();
    for (const [key, rig] of staged) rigs.set(key, rig);
    current = next;
    return true;
  }
  function activate(id) {
    if (current?.model.id === id) return;
    const rig = rigs.get(id);
    if (!rig && !networked) throw Error('尚未准备此武器 ' + id);
    current?.view.update(0, { alive: false });
    current = rig;
  }
  return {
    actors, select, activate, dispose,
    contextLost() {
      // The inactive sidearm, borrowed preview material and bot templates
      // may not be attached to the current world scene.
      actors?.contextLost();
      if (!networked) releaseLostContext(...Array.from(weaponModels.values(), model => model.mesh));
      for (const { model, view } of rigs.values()) {
        releaseLostContext(model.mesh);
        view.contextLost();
      }
    },
    get weapon() { return current?.view; },
    get model() { return current?.model; },
  };
}
