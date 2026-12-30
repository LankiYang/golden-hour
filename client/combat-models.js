// Optional weapon art loads after boot. Characters keep the native geometry,
// materials, animation, ragdoll and hit-volume ownership from the game bundle.
import { DEFAULT_PRIMARY_WEAPON, MODEL_WEAPONS, WEAPON_BY_ID, WEAPON_CATALOG } from './weapon-catalog.js';
import { packedBuild, fetchAsset } from './packed-assets.js';
import { installM200Handling, prepareM200Gun } from './m200-handling.js';
import { configureRifleGrip } from './first-person-grip.js';
const models = new URL('../assets/models/', import.meta.url);
const nativeShell = new Set(['metal', 'poly', 'furn', 'hardware', 'marks']);

function installCarbine(GH, scene) {
  const { vm } = GH.debug;
  const parts = Object.fromEntries(['Frame', 'Magazine', 'Stock', 'Muzzle'].map(name => [name, scene.getObjectByName(name)]));
  if (Object.values(parts).some(part => !part)) throw Error('卡宾枪模型缺少外观部件。');
  function apply(gun) {
    // Factory-shell replacements need the standard stock. Other stock shapes
    // and purchased camos retain their own authored surfaces.
    if (gun.id !== 'ar' || !gun.parts?.mag || gun.build.camo !== 'factory' || gun.build.stock !== 'std') return gun;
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
  const build = vm.ctx.buildGun.bind(vm.ctx);
  vm.ctx.buildGun = (id, options) => {
    if (id !== 'ar' || options?.configureGrip) return build(id, options);
    if (options?.detail !== 'view') return apply(build(id, options));
    return apply(build(id, { ...options, configureGrip: gun => configureRifleGrip(gun, id, gun.build) }));
  };
  replaceCachedViews(GH, 'ar', null, apply);
  GH.lobbyCarbine = scene;
}

const m200Slots = {
  Optic: 'optic', Muzzle: 'muzzle', Bipod: 'underbarrel', Magazine: 'magazine', Stock: 'stock',
};
// Eye-relief distances (adsDist) stop each optic's rear ocular ring 6.4-7.1 cm
// in front of vmCamera (near = 0.01 m) so the 3D scope never clips the camera
// near plane and matches the #m200-scope overlay aperture diameter at full ADS.
export const m200Sights = {
  m200prism: { line: [0, .1025, -.068], eye: [0, .1025, .126], adsDist: .172, rearZ: .0394, lensZ: .0370, lensR: .0118 },
  m200long: { line: [0, .1201, -.15], eye: [0, .1201, .23], adsDist: .360, rearZ: .1393, lensZ: .1348, lensR: .0146 },
};
export const m200FactorySight = { line: [0, .1113, -.13], eye: [0, .1113, .23], adsDist: .393, rearZ: .1987, lensZ: .1715, lensR: .0142 };
const m200MuzzleEnds = { m200quiet: -.945, m200brake: -.86 };

const smoothStep = (start, end, value) => {
  const k = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return k * k * (3 - 2 * k);
};

export function m200ScopeState(adsK, active = true) {
  const k = active && Number.isFinite(adsK) ? Math.max(0, Math.min(1, adsK)) : 0;
  const portalOpen = smoothStep(.16, .64, k);
  const scopeBlend = smoothStep(.68, .94, k);
  return {
    portalActive: k > .14,
    veilOpacity: 1 - portalOpen * .94,
    lensOpacity: .92 * (1 - portalOpen * .9),
    scopeBlend,
    scopeScale: .93 + .07 * scopeBlend,
    hideRig: scopeBlend >= .985,
  };
}

function attachM200OcularPortal(GH, model, sight) {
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
  const T = GH?.three;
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

function installM200Scope(GH, vm) {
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
    const active = vm.id === 'm200' && Boolean(player?.alive) && GH.G?.state === 'playing';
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
function replaceCachedViews(GH, id, art, apply) {
  const { vm, ctx } = GH.debug;
  const active = vm.id === id ? vm.gun : null;
  for (const [key, gun] of Object.entries(vm.guns)) {
    if (gun.id !== id) continue;
    const build = gun.build ?? art?.build(id) ?? {};
    if (vm.build && vm.show) {
      gun.root.removeFromParent();
      delete vm.guns[key];
      vm.build([id], { [id]: build });
    } else apply(gun, build, true);
  }
  if (!active || !vm.show) return;
  vm.show(id, active.build ?? art?.build(id) ?? {});
  const arsenal = GH.debug.arsenal ?? ctx?.arsenal;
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
      const icon = studio.icons(id);
      if (!icon) continue;
      studio.flat.set(id, icon);
      const tab = menus.pages?.gunsmith?.querySelector?.(`[data-w="${id}"] img`);
      if (tab) tab.src = icon.line;
      pending.delete(id);
    }
  }
  const main = menus._refreshMain;
  if (main) menus._refreshMain = function(...args) {
    if (ctx.settings?.primary) flush(ctx.settings.primary);
    return main.apply(this, args);
  };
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
    delete studio.shaded[id];
    pending.add(id);
    if (menus.page === 'gunsmith') {
      flush();
      if (menus.gs?.w === id) menus._gsRender?.(false);
    } else if (menus.page === 'main' && ctx.settings?.primary === id) {
      menus._refreshMain?.();
    }
  };
}

// The animation shell is shared. Select the actual weapon and accessory
// sockets before animation clips take copies of the resting hand transforms.
function buildRifle(build, options, body, id, loadout, isViewModel) {
  const shell = { ...options, build: body };
  if (isViewModel) shell.configureGrip = gun => configureRifleGrip(gun, id, loadout);
  return build('ar', shell);
}

function installM200(GH, { scene, scenes = [] }) {
  const { vm, ctx, m200Art } = GH.debug;
  const factory = scene.getObjectByName('M200_Intervention');
  const variants = scenes.find(candidate => candidate.name === 'M200_attachments');
  const projected = new WeakMap();
  function buildModel(build) {
    if (!factory) return scene.clone(true);
    const model = factory.clone(false);
    for (const part of factory.children) {
      const choice = variants?.getObjectByName(build[m200Slots[part.name]]) ?? part;
      const copy = choice.clone(true);
      copy.name = part.name;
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
  const menus = ctx?.hud?.menus;
  const studio = menus?.studio;
  const keepNative = new Set(['armR', 'armL', 'frag', 'fragInHand', 'mag']);
  function apply(gun, build = {}, isViewModel = false) {
    if (gun.root.name === 'M200 Intervention') return gun;
    for (const child of [...gun.root.children]) {
      if (keepNative.has(child.name) || child === vm.flashGroup || child === vm.laserBeam) continue;
      child.visible = false;
      const shell = [];
      child.traverse(object => { if (object.isMesh) shell.push(object); });
      for (const mesh of shell) mesh.removeFromParent();
    }
    gun.id = 'm200';
    gun.root.name = 'M200 Intervention';
    gun.build = build;
    const model = buildModel(build);
    gun.root.add(model);
    const mag = gun.parts?.mag;
    const magazine = model.getObjectByName('Magazine');
    if (mag && magazine) {
      mag.clear();
      // Transfer the display mesh into the native animated magazine group.
      gun.root.updateWorldMatrix(true, true);
      mag.attach(magazine);
    }
    const sight = m200Sights[build.optic] ?? m200FactorySight;
    const muzzle = m200MuzzleEnds[build.muzzle] ?? -.84;
    gun.anchors.muzzle.set(0, .04, muzzle);
    gun.anchors.sight.set(...sight.line);
    gun.mounts?.optic?.position.set(0, sight.line[1], -.055);
    gun.mounts?.muzzle?.position.set(0, .04, muzzle + .014);
    gun.mounts?.underbarrel?.position.set(0, -0.017, -0.30);
    gun.anchors.eject?.set(0.037, 0.044, -0.02);
    gun.anchors.eye?.set(...sight.eye);
    if (!isViewModel) {
      gun.anchors.gripR?.position.set(.014, -.044, .13);
      gun.anchors.gripL?.position.set(-.028, -.011, -.177);
    }
    gun.adsDist = sight.adsDist;
    if (isViewModel) {
      gun.m200Portal = attachM200OcularPortal(GH, model, sight);
      if (typeof gun.update === 'function') {
        const baseUpdate = gun.update.bind(gun);
        const levelQuat = vm.pose?.quaternion?.clone?.() ?? null;
        if (levelQuat) levelQuat.identity();
        gun.update = (dt, gs) => {
          const ars = GH.debug?.arsenal;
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
    return gun;
  }
  function patchBuilder(owner, key) {
    const build = owner[key].bind(owner);
    owner[key] = (id, options) => {
      if (id !== 'm200') return build(id, options);
      // The native shell only supplies movement and animation. The chosen
      // M200 parts and camo come from its own build and shared finish library.
      const body = { optic: 'irons', muzzle: 'none', underbarrel: 'none', magazine: 'std', stock: 'std', camo: 'factory' };
      if (key === 'worldGun') return apply(build('ar', body), options ?? {}, false);
      const isViewModel = owner === vm.ctx && options?.detail === 'view';
      const loadout = options?.build ?? m200Art?.build(id);
      return apply(buildRifle(build, options, body, id, loadout, isViewModel), loadout, isViewModel);
    };
  }
  patchBuilder(vm.ctx, 'buildGun');
  if (GH.debug.arsenal) installM200Handling(GH);
  installM200Scope(GH, vm);
  if (ctx?.botCtx?.worldGun) patchBuilder(ctx.botCtx, 'worldGun');
  replaceCachedViews(GH, 'm200', m200Art, apply);
  if (studio) patchBuilder(studio, 'buildGun');
}

const CUSTOM_WEAPON_SPECS = {
  rpk: {
    id: 'rpk', label: 'RPK',
    rootName: 'RPK_74', gunRootName: 'RPK',
    variantScenes: ['RPK_attachments', 'RPK attachments'],
    underbarrelPart: 'Bipod',
    slots: { Receiver: 'receiver', Optic: 'optic', Muzzle: 'muzzle', Bipod: 'underbarrel', Magazine: 'magazine', Stock: 'stock' },
    defaults: { optic: 'irons', muzzle: 'none', underbarrel: 'rpkbipod', magazine: 'rpk40', stock: 'rpkwood', camo: 'factory' },
    sights: {
      irons: { line: [0, .135, .155], eye: [0, .135, .265], adsDist: .110 },
      rpkprism: { line: [0, .148, -.012], eye: [0, .148, .163], adsDist: .175, portalZ: .025, portalR: .0218, reticle: 'prism' },
      rpkscope: { line: [0, .156, -.022], eye: [0, .156, .188], adsDist: .210, portalZ: .045, portalR: .0235, reticle: 'scope' },
    },
    muzzleY: .041,
    muzzleEnds: { none: -.977, rpkbrake: -.948, rpkquiet: -1.073 },
    gripR: [.014, -.044, .125], gripL: [-.024, 0, -.256],
  },
  acr: {
    id: 'acr', label: 'ACR 6.8',
    rootName: 'ACR_68', gunRootName: 'ACR 6.8',
    variantScenes: ['ACR_attachments', 'ACR attachments'],
    underbarrelPart: 'Underbarrel',
    slots: { Receiver: 'receiver', Optic: 'optic', Muzzle: 'muzzle', Underbarrel: 'underbarrel', Magazine: 'magazine', Stock: 'stock' },
    defaults: { optic: 'irons', muzzle: 'none', underbarrel: 'none', magazine: 'acr30', stock: 'acrstd', camo: 'factory' },
    sights: {
      irons: { line: [0, .135, .106], eye: [0, .135, .214], adsDist: .108 },
      acrreflex: { line: [0, .138, -.015], eye: [0, .138, .089], adsDist: .104, portalZ: .010, portalR: .0180, reticle: 'dot' },
      acrholo: { line: [0, .141, -.018], eye: [0, .141, .078], adsDist: .096, portalZ: .005, portalR: .0133, reticle: 'ring', openFrame: true },
      acrprism: { line: [0, .145, -.018], eye: [0, .145, .112], adsDist: .130, portalZ: .021, portalR: .0224, reticle: 'prism' },
    },
    muzzleY: .050,
    muzzleEnds: { none: -.742, acrbrake: -.752, acrquiet: -.860 },
    gripR: [.014, -.044, .125], gripL: [-.021, -.005, -.285],
  },
  vector: {
    id: 'vector', label: 'KRISS Vector .45',
    rootName: 'KRISS_Vector', gunRootName: 'KRISS Vector .45',
    variantScenes: ['Vector_attachments', 'Vector attachments'],
    underbarrelPart: 'Underbarrel',
    slots: { Receiver: 'receiver', Optic: 'optic', Muzzle: 'muzzle', Underbarrel: 'underbarrel', Magazine: 'magazine', Stock: 'stock' },
    defaults: { optic: 'irons', muzzle: 'none', underbarrel: 'vecvgrip', magazine: 'vec25', stock: 'vecfold', camo: 'factory' },
    sights: {
      irons: { line: [0, .126, .098], eye: [0, .126, .206], adsDist: .108 },
      vecreflex: { line: [0, .125, -.020], eye: [0, .125, .066], adsDist: .086, portalZ: -.021, portalR: .0108, reticle: 'dot', openFrame: true },
      vecholo: { line: [0, .135, -.018], eye: [0, .135, .080], adsDist: .098, portalZ: .008, portalR: .0133, reticle: 'ring', openFrame: true },
    },
    muzzleY: .014,
    muzzleEnds: { none: -.412, veccomp: -.468, vecquiet: -.572 },
    gripR: [.014, -.036, .120], gripL: [-.027, -.037, -.162],
  },
  scar: {
    id: 'scar', label: 'FN SCAR-H',
    rootName: 'SCAR_H', gunRootName: 'FN SCAR-H',
    variantScenes: ['SCAR-H_attachments', 'SCAR-H attachments', 'SCAR_H_attachments'],
    underbarrelPart: 'Underbarrel',
    slots: { Receiver: 'receiver', Optic: 'optic', Muzzle: 'muzzle', Underbarrel: 'underbarrel', Magazine: 'magazine', Stock: 'stock' },
    defaults: { optic: 'irons', muzzle: 'none', underbarrel: 'none', magazine: 'scar20', stock: 'scarboot', camo: 'factory' },
    sights: {
      irons: { line: [0, .136, .102], eye: [0, .136, .214], adsDist: .112 },
      scarholo: { line: [0, .141, -.020], eye: [0, .141, .078], adsDist: .098, portalZ: .003, portalR: .0133, reticle: 'ring', openFrame: true },
      scarprism: { line: [0, .146, -.024], eye: [0, .146, .140], adsDist: .164, portalZ: .052, portalR: .0244, reticle: 'prism' },
      scarscope: { line: [0, .152, -.026], eye: [0, .152, .166], adsDist: .192, portalZ: .074, portalR: .0244, reticle: 'scope' },
    },
    muzzleY: .052,
    muzzleEnds: { none: -.752, scarbrake: -.760, scarquiet: -.878 },
    gripR: [.014, -.044, .125], gripL: [-.022, -.004, -.295],
  },
  mk14: {
    id: 'mk14', label: 'Mk 14 EBR',
    rootName: 'MK14_EBR', gunRootName: 'Mk 14 EBR',
    variantScenes: ['Mk14_EBR_attachments', 'Mk14 EBR attachments'],
    underbarrelPart: 'Underbarrel',
    slots: { Receiver: 'receiver', Optic: 'optic', Muzzle: 'muzzle', Underbarrel: 'underbarrel', Magazine: 'magazine', Stock: 'stock' },
    defaults: { optic: 'irons', muzzle: 'none', underbarrel: 'mk14bipod', magazine: 'mk1420', stock: 'mk14ebr', camo: 'factory' },
    sights: {
      irons: { line: [0, .125, .055], eye: [0, .125, .173], adsDist: .118 },
      mk14prism: { line: [0, .148, -.042], eye: [0, .148, .116], adsDist: .158, portalZ: .026, portalR: .0226, reticle: 'prism' },
      mk14scope: { line: [0, .156, -.052], eye: [0, .156, .190], adsDist: .242, portalZ: .101, portalR: .0254, reticle: 'scope' },
    },
    muzzleY: .054,
    muzzleEnds: { none: -.798, mk14brake: -.808, mk14quiet: -.928 },
    gripR: [.014, -.048, .125], gripL: [-.022, -.002, -.290],
  },
};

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

function installCustomWeapon(GH, { scene, scenes = [] }, spec) {
  const { vm, ctx, rpkArt, m200Art } = GH.debug;
  const factory = scene.getObjectByName(spec.rootName);
  if (!factory) throw Error(`${spec.label} 模型缺少工厂外观。`);
  const variants = scenes.find(candidate => spec.variantScenes.includes(candidate.name));
  const projected = new WeakMap();
  function buildModel(build) {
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
  const menus = ctx?.hud?.menus;
  const studio = menus?.studio;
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
    if (gun.mounts) {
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
    const sight = spec.sights[build.optic] ?? spec.sights.irons;
    const muzzleZ = spec.muzzleEnds[build.muzzle] ?? spec.muzzleEnds.none;
    gun.anchors.muzzle.set(0, spec.muzzleY, muzzleZ);
    gun.anchors.sight.set(...sight.line);
    gun.anchors.eye?.set(...sight.eye);
    if (!isViewModel) {
      gun.anchors.gripR?.position.set(...spec.gripR);
      gun.anchors.gripL?.position.set(...spec.gripL);
    }
    gun.adsDist = sight.adsDist;
    gun.customOpticPortal = isViewModel ? attachOpticPortal(GH.three, opticGroup, sight) : null;
    return gun;
  }
  function patchBuilder(owner, key) {
    const build = owner[key].bind(owner);
    owner[key] = (id, options) => {
      if (id !== spec.id) return build(id, options);
      const body = spec.defaults;
      if (key === 'worldGun') return apply(build('ar', body), options ?? {}, false);
      const isViewModel = owner === vm.ctx && options?.detail === 'view';
      const loadout = options?.build ?? rpkArt?.build(id);
      return apply(buildRifle(build, options, body, id, loadout, isViewModel), loadout, isViewModel);
    };
  }
  patchBuilder(vm.ctx, 'buildGun');
  if (ctx?.botCtx?.worldGun) patchBuilder(ctx.botCtx, 'worldGun');
  replaceCachedViews(GH, spec.id, rpkArt, apply);
  if (studio) patchBuilder(studio, 'buildGun');
}

function createModelLoader() {
  const loader = Promise.all([import('./vendor/gltf-loader.js'), import('./vendor/meshopt-decoder.js')])
    .then(([{GLTFLoader}, {MeshoptDecoder}]) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder));
  return name => loader.then(async value => {
    const url = new URL(name, models);
    if (!packedBuild) return value.loadAsync(url.href);
    const response = await fetchAsset(url);
    if (!response.ok) throw Error('Model HTTP ' + response.status);
    return value.parseAsync(await response.arrayBuffer(), models.href);
  });
}

// The GLTF bridge requires GH.three, which exists at script load, well
// before the HUD and character builders are ready to install the models.
export function preloadDefaultWeapon(load = createModelLoader()) {
  const file = WEAPON_BY_ID[DEFAULT_PRIMARY_WEAPON].model?.file;
  if (!file) return load;
  const pending = load(file);
  // installCombatModels handles the failure and keeps native geometry.
  pending.catch(() => {});
  return name => name === file ? pending : load(name);
}

export function installCombatModels(GH, injected = {}) {
  const load = injected.load ?? createModelLoader();
  installOpticUpdates(GH.debug.vm);
  const refresh = studioRefresh(GH.debug.ctx);
  const ready = GH.readyWorldModels = new Set();
  const warm = injected.schedule && scheduleWorldModels(GH, injected.schedule);
  const jobs = MODEL_WEAPONS.map(async ({ id, short, model }) => {
    const key = model.key ?? id;
    try {
      const asset = await load(model.file);
      if (model.installer === 'carbine') installCarbine(GH, asset.scene);
      else if (model.installer === 'm200') installM200(GH, asset);
      else installCustomWeapon(GH, asset, CUSTOM_WEAPON_SPECS[id]);
      if (model.installer !== 'carbine') {
        ready.add(id);
        warm?.(id);
        refresh(id);
      }
      return [key, true];
    } catch (error) {
      console.warn(short + '模型未载入，使用原有外观。', error);
      return [key, false];
    }
  });
  GH.combatModels = Promise.all(jobs).then(results => ({ operator: true, ...Object.fromEntries(results) }));
  // The lobby only needs the selected primary. Other models can arrive later.
  const primary = GH.debug.ctx?.settings?.primary;
  return jobs[MODEL_WEAPONS.findIndex(weapon => weapon.id === primary)];
}


// The native world builders memoize geometry on first use. Populate those
// caches before first contact, without retaining a second set of scene nodes.
export function scheduleWorldModels(gh, schedule) {
  const ctx = gh.debug.ctx.botCtx;
  const queue = new Set();
  let scheduled = false;
  function next() {
    scheduled = false;
    if (gh.G.state === 'playing') {
      queue.clear();
      return;
    }
    const id = queue.values().next().value;
    queue.delete(id);
    try { ctx.worldGun(id); }
    catch (error) { console.warn('World model warmup skipped', id, error); }
    if (queue.size && !scheduled) enqueueNext();
  }
  function enqueueNext() {
    scheduled = true;
    schedule(next);
  }
  function enqueue(id) {
    if (gh.G.state === 'playing') return;
    queue.add(id);
    if (!scheduled) enqueueNext();
  }
  // Imported models must use the installed builder, never the placeholder.
  for (const { id, model } of WEAPON_CATALOG)
    if (!model || model.installer === 'carbine') enqueue(id);
  return enqueue;
}
