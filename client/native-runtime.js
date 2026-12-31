// Composition boundary for the original renderer. Nothing outside its adapters
// needs to know the global host name, debug layout or readiness protocol.
import { nativeSceneLayers } from './scene-layers.js';
import { OnlineGlass } from './glass.js';
import { ImpactSurfaces } from './impact-surfaces.js';
import { mountNativeRoom } from './native-room.js';
import { createRemote } from './remote-actors.js';
import { WEAPON_BY_ID } from './weapon-catalog.js';

export async function waitForNativeHost({
  getHost, doc = globalThis.document, now = () => performance.now(),
  delay = () => new Promise(resolve => setTimeout(resolve, 50)),
}) {
  let last = now(), stage = '', wasVisible = !doc?.hidden, idleVisibleMs = 0;
  for (;;) {
    const host = getHost();
    if (host?.ready) return host;
    const time = now();
    const loading = doc.querySelector('#ltxt')?.textContent || '';
    const failure = doc.querySelector('#err');
    if (failure) throw Error(failure.textContent || '3D 场景初始化失败。');
    if (loading !== stage) {
      stage = loading;
      idleVisibleMs = 0;
    } else if (!doc.hidden && wasVisible) {
      idleVisibleMs += Math.min(time - last, 1000);
    }
    last = time;
    wasVisible = !doc.hidden;
    if (idleVisibleMs > 120000)
      throw Error(`3D 场景在“${stage || '初始化'}”阶段长时间未完成，请检查浏览器的 WebGL 与显卡驱动支持。`);
    await delay();
  }
}

// Model installation publishes readiness to existing in-game tools. The
// renderer owns the underlying handles, including late-bound weapon builders.
export function bindNativeModels(host) {
  const { debug, three, G: game } = host;
  const { vm, m200Art, arsenal, ctx, gfx, match, fpbody } = debug;
  return {
    game, three, ctx, gfx, vm, m200Art, arsenal, match, fpbody,
    weaponArt(id) {
      const key = WEAPON_BY_ID[id]?.build?.adapter;
      return key && debug[key];
    },
    get readyWorldModels() { return host.readyWorldModels; },
    set readyWorldModels(value) { host.readyWorldModels = value; },
    get lobbyCarbine() { return host.lobbyCarbine; },
    set lobbyCarbine(value) { host.lobbyCarbine = value; },
    set combatModels(value) { host.combatModels = value; },
  };
}

// Bind the session once. Stable references keep the update loop allocation-free.
// The renderer installs world models and weapon adapters later in boot, so resolve
// those on demand at spawn/loadout time rather than caching missing functions.
export function bindNativeRuntime(gh, {
  nativeScene, policy, devices = globalThis.GHInput, touch = globalThis.GHTouch,
  getProgressBridge = () => globalThis.GHProgress,
} = {}) {
  const { debug, G: game, three } = gh;
  const { ctx, player, input, gfx, match, physics, world, nav, hotel, glass, fx } = debug || {};
  if (!game || typeof ctx?.botCtx?.createCharacter !== 'function' || typeof player?._camera !== 'function' ||
      !input || !gfx?.scene || !Array.isArray(match?.bots))
    throw Error('当前游戏构建与联机适配器不兼容。');
  // The map adapter may temporarily replace world and physics data. Keep the
  // renderer's model registry and diagnostics out of that mutable scope.
  const training = { world, nav, physics, glass, match, fx, player, gfx, hotel };
  const models = bindNativeModels(gh);
  const sceneLayers = nativeSceneLayers(training, nativeScene, models);
  let progressBridge;
  return {
    game, ctx, player, input, three, sceneLayers, devices, touch, gfx, policy,
    models, training,
    // Never transfer or close the lobby-owned camo bitmaps.
    get swatches() { return debug.swatches; },
    // The lobby stage is installed after the menu actions are wired up.
    get borrowCanvas() { return models.borrowLobby?.bind(models); },
    // The renderer can publish saves late. Both installers must then share
    // the same bridge, including the account's persistence hook.
    get progressBridge() { return progressBridge ??= getProgressBridge(); },
    diagnostics: {
      game, gfx, ctx, physics, boot: debug.boot,
      get network() { return debug.network; },
      view: (...args) => debug.view(...args),
    },
    trainingMap: nativeScene?.trainingMap,
    resetScene() { nativeScene?.reset?.(ctx, { menu: true }); },
    mountRoom: mountNativeRoom,
    createGlass() { return new OnlineGlass(ctx.glass, three); },
    createImpactSurfaces(bounds) {
      const scene = ctx.gfx?.scene, solver = physics || ctx.physics;
      if (!scene || !three) return null;
      const roots = scene.children.filter(root => root.visible && sceneLayers.owners.get(root) !== 'shared');
      return new ImpactSurfaces(roots, three, bounds,
        [...(solver?.bodies || []).map(body => body.obj), solver?.chunkMesh, solver?.caseMesh]);
    },
    updateCamera(dt, arsenal) { player._camera(dt, arsenal); },
    updateDeathCamera(dt) { player._deadCam(dt); },
    damageFlash() { gfx.uniforms.uDamage.value = .6; },
    createRemote(actor, groundAt) {
      return createRemote(actor, player, ctx.botCtx, sceneLayers, groundAt, models.readyWorldModels);
    },
    weaponBuild(id) { return models.weaponArt(id)?.build?.(id); },
    restoreWeapon(slot, saved) {
      const { id, build } = slot.def;
      const adapter = models.weaponArt(id);
      if (!adapter?.stats) return;
      const restored = { ...build, ...saved };
      slot.def = adapter.stats(id, restored);
      if (ctx.vm?.id === id) ctx.vm.show(id, restored);
    },
    releaseWeaponPose() {
      ctx.vm.release();
      ctx.vm.gun?.resetPose?.();
    },
    configureSession(metrics) {
      // Keep ejected cases, silence floor impacts before allocating audio voices.
      ctx.audio.casing = () => {};
      debug.network = metrics;
    },
  };
}

export async function createNativeRuntime(options) {
  return bindNativeRuntime(await waitForNativeHost(options), options);
}
