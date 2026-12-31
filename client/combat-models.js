// Optional weapon art loads after boot. Characters keep the native geometry,
// materials, animation, ragdoll and hit-volume ownership from the game bundle.
import { DEFAULT_PRIMARY_WEAPON, MODEL_WEAPONS, WEAPON_BY_ID, WEAPON_CATALOG } from './weapon-catalog.js';
import { packedBuild, fetchAsset } from './packed-assets.js';
import { createSceneDisposer } from './scene-disposer.js';
import { m200ScopeState } from './m200-profile.js';
export { m200ScopeState } from './m200-profile.js';
import { installM200Handling, prepareM200Gun } from './m200-handling.js';
import { configureRifleGrip } from './first-person-grip.js';
import { weaponRig } from './weapon-rigs.js';
import { observeMainRefresh } from './ui/menu-router.js';
export { m200FactorySight, m200Sights } from './weapon-rigs.js';

const models = new URL('../assets/models/', import.meta.url);
const nativeShell = new Set(['metal', 'poly', 'furn', 'hardware', 'marks']);

function installCarbine(models, scene, id) {
  const parts = Object.fromEntries(['Frame', 'Magazine', 'Stock', 'Muzzle'].map(name => [name, scene.getObjectByName(name)]));
  if (Object.values(parts).some(part => !part)) throw Error('卡宾枪模型缺少外观部件。');
  function apply(gun) {
    // Factory-shell replacements need the standard stock. Other stock shapes
    // and purchased camos retain their own authored surfaces.
    if (gun.id !== id || !gun.parts?.mag || gun.build.camo !== 'factory' || gun.build.stock !== 'std') return gun;
    const clearShell = node => {
      for (const child of [...node.children]) if (child.isMesh && nativeShell.has(child.name)) node.remove(child);
    };
    clearShell(gun.root);
    // Native folded sights were shaped for the old receiver's fixed bases.
    // The active optical mount and the selected iron sight stay on their
    // original sight line.
    if (gun.build.optic !== 'irons') {
      clearShell(gun.parts.buisFrontArm);
      clearShell(gun.parts.buisRearArm);
    }
    const frame = parts.Frame.clone();
    frame.name = 'hotel-carbine-frame';
    gun.root.add(frame, parts.Stock.clone());
    if (gun.build.muzzle === 'none') gun.root.add(parts.Muzzle.clone());
    if (gun.build.magazine === 'std') {
      const mag = parts.Magazine.clone();
      mag.position.set(0, 0, 0);
      clearShell(gun.parts.mag);
      gun.parts.mag.add(mag);
    }
    return gun;
  }
  models.lobbyCarbine = scene;
  return apply;
}

const smoothStep = (start, end, value) => {
  const k = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return k * k * (3 - 2 * k);
};

function attachM200OcularPortal(models, model, sight) {
  const opticGroup = model.getObjectByName('Optic');
  if (!opticGroup) return null;
  let lensMesh = null;
  opticGroup.traverse(node => {
    if (node.isMesh && (node.material?.name === 'Blue-green optical coating' || String(node.name).includes('Blue-green optical coating'))) {
      lensMesh = node;
    }
  });
  if (lensMesh?.material?.clone) {
    lensMesh.material = lensMesh.material.clone();
    lensMesh.material.transparent = true;
    lensMesh.material.depthWrite = false;
    lensMesh.material.opacity = .92;
    lensMesh.renderOrder = 9;
  }
  let apertureMask = null;
  let lensVeil = null;
  const T = models?.three;
  if (T?.CircleGeometry && T?.Mesh && T?.MeshBasicMaterial) {
    const maskGeo = new T.CircleGeometry(sight.lensR, 32);
    maskGeo.clearGroups();
    maskGeo.addGroup(0, Infinity, 1);
    // Material[0] is transparent so vmBlur skips velocity writes inside the
    // ocular aperture; group 0->material[1] writes depth first in vmPass so
    // solid interior scope geometry behind the rear lens is cleanly culled.
    const skipBlurMat = new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
    const depthPunchMat = new T.MeshBasicMaterial({ transparent: false, colorWrite: false, depthWrite: true, depthTest: true });
    apertureMask = new T.Mesh(maskGeo, [skipBlurMat, depthPunchMat]);
    apertureMask.name = 'M200OcularMask';
    apertureMask.position.set(0, sight.line[1], sight.lensZ);
    apertureMask.renderOrder = -10;
    apertureMask.frustumCulled = false;
    apertureMask.visible = false;

    const veilMat = new T.MeshBasicMaterial({
      color: 0x0e1920, transparent: true, opacity: 1, depthWrite: false, depthTest: true, fog: false,
    });
    lensVeil = new T.Mesh(new T.CircleGeometry(sight.lensR, 32), veilMat);
    lensVeil.name = 'M200OcularVeil';
    lensVeil.position.set(0, sight.line[1], sight.lensZ + .0004);
    lensVeil.renderOrder = 8;
    lensVeil.frustumCulled = false;
    lensVeil.visible = false;
    opticGroup.add(apertureMask, lensVeil);
  }
  return {
    lensMesh,
    apertureMask,
    lensVeil,
    apply(state) {
      if (apertureMask) apertureMask.visible = state.portalActive;
      if (lensVeil) {
        lensVeil.visible = state.portalActive;
        lensVeil.material.opacity = state.veilOpacity;
      }
      if (lensMesh?.material) lensMesh.material.opacity = state.lensOpacity;
    },
  };
}

function installM200Scope(models, vm) {
  const doc = globalThis.document;
  const hud = doc?.getElementById('hud');
  if (!vm.update) return;
  let scope = null;
  if (hud && doc?.createElement) {
    scope = doc.createElement('div');
    scope.id = 'm200-scope';
    scope.hidden = true;
    scope.setAttribute('aria-hidden', 'true');
    hud.prepend(scope);
  }
  let lastPortal = null;
  const update = vm.update.bind(vm);
  vm.update = (dt, player, arsenal) => {
    if (vm.id === 'm200' && player?.alive) {
      // Replace the sharp iron-sight shoulder jolt at ADS endpoints with a
      // subtle heavy-rifle settle so the ocular ring does not kick off-axis.
      if (player.adsK >= 1 && vm.adsPrev < 1) {
        vm.adsPrev = 1;
        vm.sp?.rz?.hit(.035);
        vm.sp?.py?.hit(-.008);
      } else if (player.adsK <= 0 && vm.adsPrev > 0) {
        vm.adsPrev = 0;
        vm.sp?.rz?.hit(-.04);
        vm.sp?.py?.hit(-.01);
      }
    }
    update(dt, player, arsenal);
    if (vm.id === 'm200' && Number.isFinite(vm.adsArc)) {
      vm.adsArc *= 1 - .58 * smoothStep(.32, .85, player?.adsK ?? 0);
    }
    const active = vm.id === 'm200' && Boolean(player?.alive) && models.game?.state === 'playing';
    const state = m200ScopeState(player?.adsK ?? 0, active);
    const portal = active ? vm.gun?.m200Portal ?? null : null;
    if (lastPortal && lastPortal !== portal) lastPortal.apply(m200ScopeState(0, false));
    if (portal) portal.apply(state);
    lastPortal = portal;
    if (scope) {
      const visible = state.scopeBlend > .001;
      if (scope.hidden === visible) scope.hidden = !visible;
      if (visible) {
        const optic = vm.gun?.build?.optic ?? 'm200scope';
        if (scope.dataset.optic !== optic) scope.dataset.optic = optic;
        scope.style.opacity = state.scopeBlend.toFixed(3);
        scope.style.setProperty('--scope-scale', state.scopeScale.toFixed(4));
      } else {
        scope.style.opacity = '0';
      }
    }
    if (state.hideRig && vm.rig) vm.rig.visible = false;
  };
}

// The native view cache can contain several builds before optional art arrives.
// Rebind only the displayed build, including its in-progress animation.
function replaceCachedViews(models, id, art, apply) {
  const { vm, ctx } = models;
  const active = vm.id === id ? vm.gun : null;
  const cached = Object.entries(vm.guns).filter(([, gun]) => gun.id === id);
  if (vm.build && vm.show) {
    // Keep the old roots attached until every saved variant has compiled.
    // A malformed optional asset must not leave the active slot empty.
    for (const [key] of cached) delete vm.guns[key];
    try {
      for (const [, gun] of cached) vm.build([id], { [id]: gun.build ?? art?.build(id) ?? {} });
    } catch (error) {
      for (const [key, gun] of Object.entries(vm.guns)) {
        if (gun.id !== id) continue;
        gun.root.removeFromParent();
        delete vm.guns[key];
      }
      for (const [key, gun] of cached) vm.guns[key] = gun;
      throw error;
    }
    for (const [, gun] of cached) gun.root.removeFromParent();
  } else {
    for (const [, gun] of cached) apply(gun, gun.build ?? art?.build(id) ?? {}, true);
  }
  if (!active || !vm.show) return;
  vm.show(id, active.build ?? art?.build(id) ?? {});
  const arsenal = models.arsenal ?? ctx?.arsenal;
  if (arsenal?.clip && arsenal.clip === active.clips?.[arsenal.clipName]) {
    arsenal.clip = vm.gun.clips?.[arsenal.clipName] ?? null;
    arsenal.clipDur = arsenal.clip?.duration ?? arsenal.clipDur;
  }
}

// Prebaked cards may exist without an entry in items. Invalidate all variants
// for this id only. Defer generating tab icons until the studio is visible.
function studioRefresh(ctx) {
  const menus = ctx?.hud?.menus, studio = menus?.studio;
  if (!studio) return () => {};
  const pending = new Set();
  function flush(only) {
    for (const id of pending) {
      if (only && id !== only) continue;
      // A failed native bake returns the old factory icon. Retry on the
      // next menu refresh and keep that fallback available to the HUD.
      const fallback = studio.flat.get(id);
      const icon = studio.icons(id);
      if (!icon || icon === fallback) continue;
      studio.flat.set(id, icon);
      const tab = menus.pages?.gunsmith?.querySelector?.(`[data-w="${id}"] img`);
      if (tab) tab.src = icon.line;
      pending.delete(id);
    }
  }
  observeMainRefresh(menus, {
    before() { if (ctx.settings?.primary) flush(ctx.settings.primary); },
  });
  const render = menus._gsRender;
  if (render) menus._gsRender = function(...args) {
    flush();
    return render.apply(this, args);
  };
  return id => {
    const matches = key => key === id || key.startsWith(id + '|');
    for (const [key, item] of studio.items) {
      if (!matches(key)) continue;
      studio.pivot.remove(item.holder);
      studio.items.delete(key);
    }
    if (studio.cur && matches(studio.cur)) {
      studio.cur = studio.prev = studio.sw = studio.sn = null;
    }
    for (const cache of [studio.flat, studio.cards]) {
      // HUD kill feed uses factory(id) synchronously, even before visiting
      // the studio. Keep its fallback until the replacement icon is ready.
      for (const key of cache.keys()) {
        if (cache === studio.flat && key === id) continue;
        if (matches(key)) cache.delete(key);
      }
    }
    // card() retries missing variants and uses shaded[id] only on failure.
    pending.add(id);
    if (menus.page === 'gunsmith') {
      if (menus.gs?.w === id && render) menus._gsRender(false);
      else flush(id);
    } else if (menus.page === 'main' && ctx.settings?.primary === id) {
      menus._refreshMain?.();
    }
  };
}

function applyM200Action(models, gun, model, sight, muzzle, isViewModel) {
  const { vm } = models;
  gun.mounts?.optic?.position.set(0, sight.line[1], -.055);
  gun.mounts?.muzzle?.position.set(0, .04, muzzle + .014);
  gun.mounts?.underbarrel?.position.set(0, -0.017, -0.30);
  gun.anchors.eject?.set(0.037, 0.044, -0.02);
  if (isViewModel) {
    gun.m200Portal = attachM200OcularPortal(models, model, sight);
    if (typeof gun.update === 'function') {
      const baseUpdate = gun.update.bind(gun);
      const levelQuat = vm.pose?.quaternion?.clone?.() ?? null;
      if (levelQuat) levelQuat.identity();
      gun.update = (dt, gs) => {
        const ars = models?.arsenal;
        const canAlign = !ars || ars.state === 'ready' || ars.state === 'draw';
        const ads = canAlign ? (gs?.ads ?? 0) : 0;
        const sinceFire = ars?.sinceFire ?? 9;
        const settle = smoothStep(.24, .86, ads) * smoothStep(.06, .24, sinceFire) * (1 - Math.min(1, gs?.sprint ?? 0));
        if (settle > 1e-3 && vm.pose) {
          // Bring cheek-weld X/Y onto the optical axis slightly ahead of Z
          // eye relief so the 3D ocular ring frames screen center cleanly.
          vm.pose.position.x += (-sight.line[0] - vm.pose.position.x) * settle * .8;
          vm.pose.position.y += (-sight.line[1] - vm.pose.position.y) * settle * .8;
          if (levelQuat && vm.pose.quaternion?.slerp) vm.pose.quaternion.slerp(levelQuat, settle * .72);
          vm.rig?.updateMatrixWorld?.(true);
        }
        return baseUpdate(dt, gs);
      };
    }
  }
  if (gun.clips && gun.anchors.gripR) prepareM200Gun(gun);
}

// One shared unit aperture per renderer. The opaque pass masks the interior
// of the model, then a transparent pass draws the markings on the same lens.
// No second camera, scene render, or full-screen post-processing pass.
const lensResources = new WeakMap();
function lensKit(T) {
  if (lensResources.has(T)) return lensResources.get(T);
  const disc = new T.CircleGeometry(1, 64);
  disc.clearGroups();
  disc.addGroup(0, Infinity, 1);
  // The native velocity pass checks the first material even for grouped meshes.
  const mask = [
    new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
    new T.MeshBasicMaterial({ colorWrite: false, depthWrite: true }),
  ];
  const materials = new Map();
  const kit = { disc, mask, materials };
  lensResources.set(T, kit);
  return kit;
}

function lensMaterial(T, kit, style) {
  if (kit.materials.has(style)) return kit.materials.get(style);
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { style: { value: ['dot', 'ring', 'prism', 'scope'].indexOf(style) } },
    vertexShader: `
      varying vec2 lens;
      void main() {
        lens = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 lens;
      uniform int style;
      void main() {
        float radius = length(lens);
        float px = max(fwidth(lens.x), fwidth(lens.y));
        vec2 a = abs(lens);
        float dotSize = max(.010, 1.65 * px);
        float line = 2.;
        float width = max(.003, .75 * px);
        if (style == 1) {
          line = abs(radius - .155);
        } else if (style == 2) {
          line = max(abs(lens.y + a.x + .038) * .707, a.x - .078);
          width *= 1.45;
        } else if (style == 3) {
          float along = max(a.x, a.y);
          float crossLine = min(a.x, a.y);
          line = max(crossLine, max(.045 - along, along - .72));
          float ticks = abs(mod(along + .07, .14) - .07);
          if (along > .08 && along < .62)
            line = min(line, max(ticks, crossLine - .023));
        }
        float distanceToMark = min(radius - dotSize, line - width);
        float mark = 1. - smoothstep(-.6 * px, .6 * px, distanceToMark);
        float outline = 1. - smoothstep(.25 * px, 1.35 * px, distanceToMark);
        float rim = style >= 2 ? .28 * smoothstep(.76, 1., radius) : 0.;
        vec3 ink = vec3(.008, .014, .021);
        vec3 light = style == 3 && radius > .035 ? vec3(.21, .24, .25) : vec3(1., .105, .022);
        gl_FragColor = vec4(mix(ink, light, mark), max(rim, max(.84 * outline, mark)));
        // A narrow satin bevel follows the circular edge, independent of the scene lights.
        if (style >= 2 && radius > .945) {
          float bevel = smoothstep(.945, .958, radius);
          float edge = smoothstep(.963, .974, radius) * (1. - smoothstep(.974, .988, radius));
          float bounce = .5 + dot(lens, vec2(-.32, .36));
          gl_FragColor = mix(gl_FragColor, vec4(ink + vec3(.19, .21, .23) * edge * bounce, 1.), bevel);
        }
        #include <colorspace_fragment>
      }`,
  });
  kit.materials.set(style, material);
  return material;
}

export function attachOpticPortal(T, group, sight) {
  if (!group || !sight?.reticle || !T?.ShaderMaterial) return null;
  const kit = lensKit(T);
  const apertureMask = sight.openFrame ? new T.Group() : new T.Mesh(kit.disc, kit.mask);
  apertureMask.name = 'CustomOpticOcularPortal';
  apertureMask.position.set(0, sight.line[1], sight.portalZ);
  apertureMask.scale.setScalar(sight.portalR);
  apertureMask.renderOrder = -10;
  apertureMask.visible = false;
  const markings = new T.Mesh(kit.disc, lensMaterial(T, kit, sight.reticle));
  markings.position.z = .012;
  markings.renderOrder = 12;
  apertureMask.add(markings);
  const original = [];
  group.traverse(node => {
    if (node.isMesh && /Optic (green )?reticle/i.test(node.material?.name))
      original.push([node, node.visible]);
  });
  group.add(apertureMask);
  return {
    apertureMask,
    apply(adsK) {
      const open = Number.isFinite(adsK) && adsK > .35;
      if (apertureMask.visible === open) return;
      apertureMask.visible = open;
      for (const [node, visible] of original) node.visible = visible && !open;
    },
  };
}

function installOpticUpdates(vm) {
  if (!vm?.update || vm._customOpticPortalHooked) return;
  vm._customOpticPortalHooked = true;
  const update = vm.update.bind(vm);
  const hint = globalThis.document?.getElementById?.("hint");
  let previous, aiming = false;
  vm.update = (dt, player, arsenal) => {
    const result = update(dt, player, arsenal);
    const current = vm.gun?.customOpticPortal;
    if (previous && previous !== current) previous.apply(0);
    const ads = player?.alive && Number.isFinite(player.adsK) ? player.adsK : 0;
    current?.apply(ads);
    if (aiming !== (ads > .35)) {
      aiming = ads > .35;
      hint?.toggleAttribute?.('data-aiming', aiming);
    }
    previous = current;
    return result;
  };
}

function installRifle(models, { scene, scenes = [] }, spec) {
  const { vm, m200Art } = models;
  const boltAction = spec.action === 'm200';
  const factory = scene.getObjectByName(spec.rootName);
  if (!factory && !boltAction) throw Error(`${spec.gunRootName} 模型缺少工厂外观。`);
  const variants = scenes.find(candidate => spec.variantScenes.includes(candidate.name));
  const projected = new WeakMap();
  function buildModel(build) {
    // Earlier M200 exports have a single scene without the attachment tree.
    if (!factory) return scene.clone(true);
    const model = factory.clone(false);
    for (const source of factory.children) {
      const slot = spec.slots[source.name];
      const variant = (slot && variants?.getObjectByName(build[slot])) || source;
      const copy = variant.clone(true);
      copy.name = source.name;
      model.add(copy);
    }
    if (m200Art && build.camo && build.camo !== 'factory') {
      model.traverse(mesh => {
        const surface = mesh.userData.camoSurface;
        if (!mesh.isMesh || !surface) return;
        const material = m200Art.camo(build.camo, surface);
        if (!material) return;
        const source = mesh.geometry;
        if (!projected.has(source)) projected.set(source, m200Art.project(source.clone()));
        mesh.geometry = projected.get(source);
        mesh.material = material;
      });
    }
    return model;
  }
  if (boltAction) installM200Scope(models, vm);
  function apply(gun, build = {}, isViewModel = false) {
    if (gun.root.name === spec.gunRootName) return gun;
    for (const child of [...gun.root.children]) {
      if (['armR', 'armL', 'frag', 'fragInHand', 'mag'].includes(child.name) || child === vm.flashGroup || child === vm.laserBeam) continue;
      child.visible = false;
      const meshes = [];
      child.traverse(object => { if (object.isMesh) meshes.push(object); });
      for (const mesh of meshes) mesh.removeFromParent();
    }
    gun.id = spec.id;
    gun.root.name = spec.gunRootName;
    gun.build = build;
    const model = buildModel(build);
    gun.root.add(model);
    const magazine = model.getObjectByName('Magazine');
    if (gun.parts?.mag && magazine) {
      gun.parts.mag.clear();
      gun.root.updateWorldMatrix(true, true);
      gun.parts.mag.attach(magazine);
    }
    let opticGroup = model.getObjectByName('Optic');
    if (!boltAction && gun.mounts) {
      const mountSpecs = [
        ['Optic', gun.mounts.optic, build.optic || spec.defaults.optic],
        ['Muzzle', gun.mounts.muzzle, build.muzzle || spec.defaults.muzzle],
        [spec.underbarrelPart, gun.mounts.underbarrel, build.underbarrel || spec.defaults.underbarrel],
      ];
      for (const [partName, mount, attachmentId] of mountSpecs) {
        const partObj = model.getObjectByName(partName);
        if (!mount || !partObj) continue;
        mount.clear();
        mount.visible = true;
        mount.position.set(0, 0, 0);
        mount.rotation.set(0, 0, 0);
        mount.scale.set(1, 1, 1);
        partObj.userData.attachment = attachmentId;
        mount.attach(partObj);
      }
      if (gun.mounts.optic?.children?.[0]) opticGroup = gun.mounts.optic.children[0];
    }
    const sight = spec.sights[build.optic] ?? spec.sights[spec.defaults.optic];
    const muzzleZ = spec.muzzleEnds[build.muzzle] ?? spec.muzzleEnds[spec.defaults.muzzle];
    gun.anchors.muzzle.set(0, spec.muzzleY, muzzleZ);
    gun.anchors.sight.set(...sight.line);
    gun.anchors.eye?.set(...sight.eye);
    if (!isViewModel) {
      gun.anchors.gripR?.position.set(...spec.gripR);
      gun.anchors.gripL?.position.set(...spec.gripL);
    }
    gun.adsDist = sight.adsDist;
    if (boltAction) applyM200Action(models, gun, model, sight, muzzleZ, isViewModel);
    else gun.customOpticPortal = isViewModel ? attachOpticPortal(models.three, opticGroup, sight) : null;
    return gun;
  }
  return apply;
}

// Bind each native entry point once. An imported model always calls the
// original shell builder directly, even when that shell also has optional
// art installed. Loading order must not change the weapon's grip or meshes.
function installBuilders({ vm, ctx }) {
  const models = new Map();
  function bind(owner, key, target) {
    if (typeof owner?.[key] !== 'function') return;
    const native = owner[key].bind(owner);
    owner[key] = (id, options) => {
      const entry = models.get(id);
      if (!entry) return native(id, options);
      const { shell, shellBuild, art, apply } = entry;
      const view = target === 'view' && options?.detail === 'view';
      if (!shell) {
        if (target !== 'view' || options?.configureGrip) return native(id, options);
        const setup = view ? { ...options, configureGrip: gun => configureRifleGrip(gun, id, gun.build) } : options;
        return apply(native(id, setup));
      }
      if (target === 'world') return apply(native(shell, shellBuild), options ?? {});
      const loadout = options?.build ?? art?.build(id);
      const setup = { ...options, build: shellBuild };
      // The grip must be configured before clips capture the rest sockets.
      if (view) setup.configureGrip = gun => configureRifleGrip(gun, id, loadout);
      return apply(native(shell, setup), loadout, view);
    };
  }
  bind(vm.ctx, 'buildGun', 'view');
  bind(ctx?.botCtx, 'worldGun', 'world');
  const studio = ctx?.hud?.menus?.studio;
  if (studio !== vm.ctx) bind(studio, 'buildGun', 'studio');
  return models;
}

function createModelLoader() {
  let loader;
  return async (name, signal) => {
    loader ??= Promise.all([import('./vendor/gltf-loader.js'), import('./vendor/meshopt-decoder.js')])
      .then(([{GLTFLoader}, {MeshoptDecoder}]) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder));
    const value = await loader;
    signal?.throwIfAborted();
    const url = new URL(name, models);
    if (!packedBuild && !signal) return value.loadAsync(url.href);
    const response = await fetchAsset(url, { signal });
    if (!response.ok) throw Error('Model HTTP ' + response.status);
    const data = await response.arrayBuffer();
    signal?.throwIfAborted();
    return value.parseAsync(data, models.href);
  };
}

// Abort a stalled transfer and free its slot even if a decoder cannot be
// interrupted. A late result must not replace the fallback on the active gun.
async function loadLobbyModel(load, file) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(load(file, controller.signal)).then(asset => {
        if (controller.signal.aborted) createSceneDisposer(asset)();
        return asset;
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new DOMException('武器模型加载超时', 'TimeoutError');
          controller.abort(error);
          reject(error);
        }, 15000);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

// Three is registered as soon as the renderer script loads, well
// before the HUD and character builders are ready to install the models.
export function preloadDefaultWeapon(load = createModelLoader()) {
  const file = WEAPON_BY_ID[DEFAULT_PRIMARY_WEAPON].model?.file;
  if (!file) return load;
  const pending = loadLobbyModel(load, file);
  // installCombatModels handles the failure and keeps native geometry.
  pending.catch(() => {});
  const cached = (name, signal) => name === file ? pending : load(name, signal);
  cached.preloaded = file;
  return cached;
}

// Call only after presentInitialMenu has revealed the configured UI. Two
// frame callbacks allow a paint between them. Hidden tabs can suspend frames.
export function afterLobbyPaint(win = globalThis) {
  return new Promise(resolve => {
    let frame;
    const finish = () => {
      win.cancelAnimationFrame(frame);
      win.clearTimeout(watchdog);
      resolve();
    };
    const watchdog = win.setTimeout(finish, 2500);
    frame = win.requestAnimationFrame(() => { frame = win.requestAnimationFrame(finish); });
  });
}

function lobbyModelJobs(models, install, preloaded, { afterLobby, mobile }) {
  const { ctx, game, vm } = models;
  const queue = new Map();
  let open = false, active = 0;
  function start(weapon) {
    active++;
    return install(weapon).finally(() => { active--; pump(); });
  }
  function pump() {
    while (open && queue.size && active < (mobile ? 1 : 2)) {
      const menus = ctx?.hud?.menus;
      const preview = menus?.page === 'gunsmith' && menus.gs?.w;
      const held = game?.state === 'playing' && vm?.id;
      const id = [preview, held, ctx?.settings?.primary].find(id => queue.has(id)) ?? queue.keys().next().value;
      const resolve = queue.get(id);
      queue.delete(id);
      resolve(start(WEAPON_BY_ID[id]));
    }
  }
  const jobs = MODEL_WEAPONS.map(weapon => {
    if (weapon.id === ctx?.settings?.primary || weapon.model.file === preloaded) return start(weapon);
    return new Promise(resolve => queue.set(weapon.id, resolve));
  });
  function cancel() {
    for (const [id, resolve] of queue) resolve([WEAPON_BY_ID[id].model.key ?? id, false]);
    queue.clear();
  }
  afterLobby.then(shown => {
    if (shown === false) return cancel();
    open = true;
    pump();
  }, cancel);
  return jobs;
}

const installations = new WeakMap();
export function installCombatModels(models, injected = {}) {
  const primary = models.ctx?.settings?.primary;
  const installed = installations.get(models);
  if (installed) return installed.get(primary);
  // Room entry temporarily wraps startReload. Install the persistent bolt
  // cycle first so a late GLB cannot bind it to one room's reload handler.
  if (models.arsenal) installM200Handling(models);
  const builders = installBuilders(models);
  const load = injected.load ?? createModelLoader();
  installOpticUpdates(models.vm);
  const refresh = studioRefresh(models.ctx);
  const ready = models.readyWorldModels = new Set();
  const warm = injected.schedule && scheduleWorldModels(models, injected.schedule, injected.afterLobby);
  async function install(weapon) {
    const { id, short, model } = weapon;
    const key = model.key ?? id;
    try {
      const asset = injected.afterLobby && load.preloaded !== model.file
        ? await loadLobbyModel(load, model.file) : await load(model.file);
      const spec = model.shell ? weaponRig(weapon) : null;
      const apply = spec ? installRifle(models, asset, spec) : installCarbine(models, asset.scene, id);
      const art = spec ? models.weaponArt(id) : null;
      builders.set(id, { shell: model.shell, shellBuild: spec?.shellBuild, art, apply });
      replaceCachedViews(models, id, art, apply);
      if (spec) {
        refresh(id);
        ready.add(id);
        warm?.(id);
      }
      return [key, true];
    } catch (error) {
      builders.delete(id);
      ready.delete(id);
      console.warn(short + '模型未载入，使用原有外观。', error);
      return [key, false];
    }
  }
  const jobs = injected.afterLobby
    ? lobbyModelJobs(models, install, load.preloaded, injected)
    : MODEL_WEAPONS.map(install);
  models.combatModels = Promise.all(jobs).then(results => ({ operator: true, ...Object.fromEntries(results) }));
  // The lobby only needs the selected primary. Other models can arrive later.
  const pending = new Map(MODEL_WEAPONS.map(({ id }, i) => [id, jobs[i]]));
  installations.set(models, pending);
  return pending.get(primary);
}


// The native world builders memoize geometry on first use. Populate those
// caches before first contact, without retaining a second set of scene nodes.
export function scheduleWorldModels(models, schedule, afterLobby) {
  const ctx = models.ctx.botCtx;
  const queue = new Set();
  let scheduled = false;
  // Hosted matches keep the native game in 'loading' throughout live play.
  // Dropped warmups are safe: worldGun still builds each weapon on demand.
  const inMenu = () => models.game.state === 'menu';
  function next() {
    scheduled = false;
    if (!inMenu()) return queue.clear();
    const id = queue.values().next().value;
    queue.delete(id);
    try { ctx.worldGun(id); }
    catch (error) { console.warn('World model warmup skipped', id, error); }
    if (queue.size && !scheduled) enqueueNext();
  }
  function enqueueNext() {
    scheduled = true;
    if (!afterLobby) return schedule(next);
    // Even the lightweight native meshes can compete with the first paint.
    // Subsequent warmups still use the host's one-model-per-frame schedule.
    afterLobby.then(shown => {
      if (shown === false) return queue.clear();
      afterLobby = null;
      if (!inMenu()) {
        scheduled = false;
        return queue.clear();
      }
      schedule(next);
    }, () => queue.clear());
  }
  function enqueue(id) {
    if (!inMenu()) return;
    queue.add(id);
    if (!scheduled) enqueueNext();
  }
  // Imported models must use the installed builder, never the placeholder.
  for (const { id, model } of WEAPON_CATALOG)
    if (!model?.shell) enqueue(id);
  return enqueue;
}
