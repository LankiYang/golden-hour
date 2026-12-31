import { dressLobbyOperator } from './shell-uniform.js';
import { createActorView, fitLimb } from './actor-view.js';
import { hostedWeaponCamo } from './hosted-training-loadout.js';
import { installApron, preloadApron } from './maps/lobby-apron.js';
import { createOperatorStage } from './maps/operator-stage.js';
import { renderPixelRatio } from './performance-policy.js';
import { createRenderSurface, qualityLevels } from './render-surface.js';
import { createSceneDisposer, releaseLostContext } from './scene-disposer.js';
import { loadStandaloneThree } from './three-runtime.js';
import { observeMainRefresh } from './ui/menu-router.js';
import { contextDiagnostics } from './webgl-context.js';
import { createWeaponCamos } from './weapon-camo.js';
import { DEFAULT_PRIMARY_WEAPON, PRIMARY_WEAPON_IDS } from './weapon-catalog.js';
import { loadWeaponModel } from './weapon-model.js';

// The Idle clip owns each joint's quaternion. Adjust the display stance
// about the same joint without overwriting its animation tracks.
function pivot(T, bone) {
  const joint = new T.Group();
  bone.parent.add(joint);
  joint.position.copy(bone.position);
  bone.position.set(0, 0, 0);
  joint.add(bone);
  return joint;
}

// Turn the whole weapon about the firing hand, preserving both fitted grip
// transforms. Solve the elbows once per build in the aim pivot's local
// coordinates. The support hand of a long rifle needs a little more room.
function lowReady(T, rig) {
  const skin = rig.body.skeleton, space = new T.Group();
  function arm(side) {
    const upper = skin.getBoneByName('UpperArm' + side).clone();
    space.add(upper);
    const elbow = upper.getObjectByName('Forearm' + side);
    const hand = elbow.getObjectByName('Hand' + side);
    return { upper, elbow, hand, grip: hand.getWorldPosition(new T.Vector3()) };
  }
  const right = arm('R'), left = arm('L');
  const extension = T.MathUtils.smoothstep(right.grip.distanceTo(left.grip), .2, .36);
  const turn = new T.Quaternion().setFromEuler(new T.Euler(.49 - .06 * extension, .91, .08, 'YXZ'));
  const shift = new T.Vector3(-.14 - .015 * extension, -.133 - .022 * extension, .337 - .022 * extension)
    .sub(right.grip.clone().applyQuaternion(turn));
  const move = point => point.applyQuaternion(turn).add(shift);
  // The Mk 14's vertical grip can otherwise sit beyond a fully extended
  // left arm. Draw both hands and the weapon in together with a bent elbow.
  const reach = move(left.grip.clone()).sub(left.upper.position);
  const limit = .96 * (left.elbow.position.length() + left.hand.position.length());
  if (reach.length() > limit) shift.addScaledVector(reach, limit / reach.length() - 1);
  move(rig.gun.position);
  rig.gun.rotation.set(0, Math.PI, 0);
  rig.gun.quaternion.premultiply(turn);
  function fit({ upper, elbow, hand, grip }, poleX) {
    fitLimb(T, upper, elbow, hand, move(grip), new T.Vector3(poleX, -1, .1), turn);
    for (const joint of [upper, elbow, hand]) skin.getBoneByName(joint.name).quaternion.copy(joint.quaternion);
  }
  fit(right, -1.45);
  fit(left, .96);
}

// Use the match actor's fitted hands and its own Idle clip. A single
// stationary sample suffices until a change of kit. Keep at most the first
// weapon, which the view uses as a fallback, and one replaceable variant.
function fitOperator(T, view, base, first) {
  // Idle puts the lowest sole 12 mm above the origin. The apron contact
  // shadow sits 5 mm below it.
  const player = { id: 1, team: 0, weapon: base.id, deaths: 0, alive: true, connected: true,
    x: 0, y: -.017, z: 0, vx: 0, vz: 0, yaw: -Math.PI, pitch: 0, reload: 0 };
  const frame = { byId: new Map([[player.id, player]]), players: [player] };
  const still = { a: frame, b: frame, t: 1 };
  const gear = new Map();
  view.update(0, still, 0, player.team);
  const rig = view.actors.get(player.id);
  rig.gun.name = 'Lobby primary';
  lowReady(T, rig);
  const finish = dressLobbyOperator(T, rig.body);
  for (const mesh of [rig.body, rig.gun]) mesh.castShadow = mesh.receiveShadow = true;
  const bones = rig.body.skeleton;
  const look = pivot(T, bones.getBoneByName('head'));
  const chest = pivot(T, bones.getBoneByName('chest'));
  pivot(T, bones.getBoneByName('ThighL')).rotation.set(0, .12, .086, 'YXZ');
  pivot(T, bones.getBoneByName('ThighR')).rotation.set(0, -.12, -.086, 'YXZ');
  let current = first, variant;
  return {
    first, get current() { return current; },
    equip(next, model) {
      gear.clear();
      if (model) {
        view.addWeaponVariant(next, model);
        gear.set(player.id, { key: next, weapon: model.id, deaths: player.deaths });
      }
      player.weapon = model?.id ?? base.id;
      view.update(0, still, 0, player.team, gear);
      lowReady(T, rig);
      if (variant) {
        view.removeWeaponVariant(current);
        variant.dispose();
      }
      current = next;
      variant = model;
    },
    pose(time, portrait) {
      // Turn the longer barrels inwards on narrow phones. Keep both feet
      // planted in the same places under the moving upper body.
      const yaw = portrait ? Math.min(.22, .50 / -rig.rifle.muzzle.z - .83) : .22;
      const sway = Math.sin(.71 * time);
      rig.root.position.x = portrait ? -.025 : 0;
      rig.root.rotation.y = yaw;
      rig.gait.rotation.y = .07 - yaw;
      chest.rotation.set(0, .022 * sway, -.036 + .011 * sway);
      look.rotation.set(.09, .10 - yaw + .05 * sway, -.055, 'YXZ');
      rig.mixer.setTime(time);
    },
    contextLost(scene) {
      releaseLostContext(scene, base.mesh, variant?.mesh, rig.bolt?.material,
        ...Array.from(rig.compacts?.values() ?? [], entry => entry.material));
    },
    dispose() {
      finish.dispose();
      view.dispose();
      variant?.dispose();
      base.dispose();
    },
  };
}

// The menu and canvas can be used immediately, even on a slow connection.
// Model completions never submit a frame, resize or touch a borrowed view.
function displayOperator(runtime, doc, signal, fetcher) {
  const { three: T, ctx: { settings, hud } } = runtime;
  const root = new T.Group();
  const camos = createWeaponCamos(T, hostedWeaponCamo(runtime));
  let actor, pending, selected, dirty = true;
  const unobserve = observeMainRefresh(hud.menus, { after() { dirty = true; } });
  function selection() {
    const id = PRIMARY_WEAPON_IDS.includes(settings.primary) ? settings.primary : DEFAULT_PRIMARY_WEAPON;
    const build = runtime.weaponBuild(id);
    return { id, build, key: JSON.stringify([id, build]) };
  }
  async function change(next) {
    let model, view;
    try {
      if (next.key !== actor?.first) {
        model = await loadWeaponModel({ THREE: T, id: next.id, build: next.build, camos, signal, fetcher });
        if (signal.aborted || next !== pending) return;
      }
      if (!actor) view = await createActorView({ THREE: T, scene: root, weaponModel: model, signal, fetcher });
      // A refresh or a return to the original primary can overtake a GLB.
      if (signal.aborted || next !== pending || next.key !== selection().key) return;
      if (actor) actor.equip(next.key, model);
      else actor = fitOperator(T, view, model, next.key);
      view = model = null;
    } catch (error) {
      if (!signal.aborted && pending === next) console.warn('大厅干员预览加载失败', error);
    } finally {
      view?.dispose();
      model?.dispose();
      if (pending === next) pending = null;
    }
  }
  return {
    root,
    syncLoadout(active) {
      if (!active) { dirty = true; return; }
      if (!dirty && selected === settings.primary) return;
      selected = settings.primary;
      dirty = false;
      const next = selection();
      if (next.key === pending?.key) return;
      pending = next.key === actor?.current ? null : next;
      if (pending) void change(next);
    },
    pose(time) { actor?.pose(time, doc.body.dataset.menuLayout === 'portrait'); },
    contextLost(scene) {
      if (actor) actor.contextLost(scene);
      else releaseLostContext(scene);
    },
    dispose() {
      unobserve();
      root.removeFromParent();
      actor?.dispose();
      actor = null;
    },
  };
}

export async function createShellStage(runtime, {
  doc = document, createSurface = createRenderSurface, fetcher = fetch,
} = {}) {
  const win = doc.defaultView, canvas = doc.getElementById('c');
  const { ctx, policy } = runtime;
  const lifetime = new AbortController(), { signal } = lifetime;
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)');
  preloadApron();
  const THREE = runtime.three ??= await loadStandaloneThree();
  function quality(value) {
    if (qualityLevels.includes(value)) return value;
    const thin = policy.mobile || win.navigator?.hardwareConcurrency <= 4 ||
      win.navigator?.deviceMemory <= 4 || contextDiagnostics(canvas)?.software;
    return thin ? 'low' : 'medium';
  }
  // Surface quality chooses MSAA only at context creation. The actual
  // effect preset below can change without recreating the shared renderer.
  const antialias = ctx.settings.antialias;
  const initial = antialias === 'off' ? 'low' : antialias === 'enhanced' ? 'medium' : quality(ctx.settings.quality);
  const surface = createSurface({ THREE, canvas, quality: initial, policy });
  const gfx = runtime.gfx = ctx.gfx = surface.gfx;
  const { renderer } = gfx;
  let stage, operator, frame, lost, force = true;
  const active = () => !signal.aborted && !lost && !doc.hidden && !stage.borrowed;
  function invalidateFrame() {
    force = true;
    stage.invalidateFrame();
  }
  function stop() {
    if (frame != null) win.cancelAnimationFrame(frame);
    frame = null;
  }
  function draw(now) {
    frame = null;
    if (!active()) return;
    if (force && ctx.hud.menus.page === 'gunsmith') stage.prepareDisplay();
    if (runtime.gunsmithPreview?.draw(now, force)) stage.invalidateFrame();
    else stage.draw(now, doc.body.dataset.menuLayout, ctx.hud.menus.page === 'main' && !reducedMotion.matches);
    force = false;
    frame = win.requestAnimationFrame(draw);
  }
  function resize() {
    if (!stage || !active()) return;
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    const ratio = renderPixelRatio({ width, height, scale: gfx._renderScale,
      devicePixelRatio: win.devicePixelRatio, mobile: policy.mobile, pixelBudget: policy.renderPixelBudget });
    renderer.setDrawingBufferSize(width, height, ratio);
    renderer.getDrawingBufferSize(gfx.size);
    invalidateFrame();
  }
  function resume() {
    if (!active()) return;
    surface.configure();
    // Only renderLobbyStage may enable the desktop close-up shadow pass.
    renderer.shadowMap.enabled = false;
    resize();
    if (frame == null) draw(win.performance.now());
  }
  function borrowCanvas() {
    if (signal.aborted || lost) throw Error('大厅画面尚未就绪，请重试。');
    const release = stage.borrow();
    stop();
    let returned = false;
    return () => {
      if (returned) return;
      returned = true;
      release();
      if (signal.aborted) surface.dispose();
      else resume();
    };
  }
  function dispose() {
    if (signal.aborted) return;
    lifetime.abort();
    stop();
    if (runtime.borrowCanvas === borrowCanvas) delete runtime.borrowCanvas;
    try {
      operator?.dispose();
      if (stage) {
        stage.scene.background?.dispose?.();
        stage.scene.background = null;
        createSceneDisposer(stage.scene)();
        stage.scene.clear();
      }
    } finally {
      if (!stage?.borrowed) surface.dispose();
    }
  }
  try {
    Object.assign(gfx, {
      size: new THREE.Vector2(), resize, quality: quality(ctx.settings.quality),
      _renderScale: ctx.settings.renderScale ?? policy.defaultRenderScale,
      setQuality(value) { gfx.quality = quality(value); },
      setRenderScale(value) { gfx._renderScale = value; resize(); },
    });
    operator = displayOperator(runtime, doc, signal, fetcher);
    stage = createOperatorStage({ THREE, renderer, mobile: policy.mobile, installApron,
      createOperator: () => operator, getGameScale: () => gfx._renderScale });
    gfx.scene = stage.scene;
    gfx.camera = stage.camera;
    lost = renderer.getContext().isContextLost();
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      lost = true;
      stop();
      operator.contextLost(stage.scene);
    }, { signal });
    canvas.addEventListener('webglcontextrestored', () => { lost = false; resume(); }, { signal });
    doc.addEventListener('visibilitychange', () => doc.hidden ? stop() : resume(), { signal });
    win.addEventListener('resize', resize, { signal });
    runtime.borrowCanvas = borrowCanvas;
    resume();
    return { scene: stage.scene, camera: stage.camera, invalidateFrame, dispose,
      get borrowed() { return stage.borrowed; } };
  } catch (error) { dispose(); throw error; }
}
