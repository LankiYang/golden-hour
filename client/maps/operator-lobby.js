import { installApron } from './lobby-apron.js';
import { createIdlePose } from './lobby-pose.js';
import { dressOperator } from './lobby-operator.js';

// Mesh clones still share the first-person materials. Keep the blued finish
// local to this display and reuse it when the player switches back to the AR.
const displayFinishes = new WeakMap();
function rifleFinish(original) {
  if (!displayFinishes.has(original)) {
    const finish = original.clone();
    finish.color.multiplyScalar(.37);
    finish.roughness = .61;
    finish.metalness = .29;
    displayFinishes.set(original, finish);
  }
  return displayFinishes.get(original);
}

// Retain the lightweight actor's grip anchors. The authored carbine is
// complete only for the stock reflex build. Custom parts take precedence.
function displayWeapon(models, weapon, build) {
  const gun = models.ctx.botCtx.worldGun(weapon, build);
  if (weapon !== 'ar' || !models.lobbyCarbine) return gun;
  const { camo, stock, optic, muzzle, magazine, underbarrel } = gun.build;
  if (camo !== 'factory' || stock !== 'std' || optic !== 'reflex' ||
      muzzle !== 'none' || magazine !== 'std' || underbarrel !== 'none') return gun;
  gun.root.getObjectByName('world')?.removeFromParent();
  const rifle = models.lobbyCarbine.clone();
  rifle.traverse(part => {
    if (!part.isMesh) return;
    part.material = Array.isArray(part.material)
      ? part.material.map(rifleFinish) : rifleFinish(part.material);
  });
  gun.root.add(rifle);
  return gun;
}

// A saved primary may be displayed before its world model arrives. Keep the
// preview in sync with the loadout card, without rebuilding on every frame.
export function lobbyLoadout(models, rig, readBuild) {
  const { settings, hud } = models.ctx;
  let dirty = true, previousKey, previousId, previousReady, build;
  rig.gunFactory = weapon => displayWeapon(models, weapon, build);
  const refresh = hud.menus._refreshMain;
  hud.menus._refreshMain = function(...args) {
    dirty = true;
    return refresh.apply(this, args);
  };
  return active => {
    if (!active) { dirty = true; return; }
    const id = settings.primary;
    const ready = id === 'ar' ? !!models.lobbyCarbine : models.readyWorldModels?.has(id);
    if (!dirty && previousId === id && previousReady === ready) return;
    build = readBuild(id);
    const key = JSON.stringify([id, ready, build]);
    if (previousKey !== key || !rig.gun || rig.gun.root.parent !== rig.root) {
      rig.setWeapon(id);
      rig.gun?.root?.traverse?.(part => {
        if (part.isMesh) part.castShadow = part.receiveShadow = true;
      });
      previousKey = key;
    }
    previousId = id;
    previousReady = ready;
    dirty = false;
  };
}

// Maintain the same apparent size at all render scales. In compact layouts
// where the panels stack, keep the head and rifle in the open centre.
export function frameOperator(camera, aspect, layout) {
  const phone = layout === 'portrait';
  const wide = layout === 'wide';
  const distance = phone ? Math.max(5.45, 2.22/aspect) : wide ? 4.47 : 4.34;
  const centre = phone ? 1.29 : wide ? 1.01 : .991;
  const x = phone ? 0 : -.039 * distance * aspect * Math.tan(camera.fov*Math.PI/360) * 2;
  camera.aspect = aspect;
  camera.position.set(x, 1.04, distance);
  camera.lookAt(x, centre, 0);
  camera.updateProjectionMatrix();
}

// One close shadow frustum in the desktop lobby. Preserve both the match
// quality settings and any pending request to repaint a static map shadow.
export function renderLobbyStage(renderer, stage, camera, castShadows, T) {
  if (!castShadows) return renderer.render(stage, camera);
  const shadows = renderer.shadowMap;
  const { enabled, type, needsUpdate } = shadows;
  try {
    shadows.enabled = true;
    shadows.type = T.PCFShadowMap;
    shadows.needsUpdate = true;
    renderer.render(stage, camera);
  } finally {
    shadows.enabled = enabled;
    shadows.type = type;
    shadows.needsUpdate = needsUpdate;
  }
}

// Reuse the renderer and asset caches, never the match camera or player rig.
export function installOperatorLobby(models, policy) {
  const { three: T, gfx, ctx, game: G } = models;
  const { renderer } = gfx;
  const stage = new T.Scene();
  const castShadows = !policy.mobile;
  const camera = new T.PerspectiveCamera(31, 1, .05, 24);
  const fit = installApron(T, stage, castShadows);
  const rig = ctx.botCtx.createCharacter({ team: 0, ground: () => 0 });
  dressOperator(rig, T);
  rig.root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
  });
  stage.add(rig.root);
  const syncLoadout = lobbyLoadout(models, rig, id => globalThis.GHProgress?.readLoadout()?.builds?.[id]);
  const idle = createIdlePose(rig, T);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let elapsed = 0, last = 0, layout;
  // The match composer owns the gameplay resolution. At the menu only,
  // supersample the much lighter scene within a 2 MP desktop budget.
  const size = new T.Vector2();
  let lobbyScale, gameScale;

  function displayScale() {
    if (policy.mobile) return;
    const current = renderer.getPixelRatio();
    if (current !== lobbyScale) gameScale = current;
    renderer.getSize(size);
    lobbyScale = Math.max(gameScale, Math.min(1.35, Math.sqrt(2e6 / (size.x * size.y))));
    if (current !== lobbyScale) renderer.setPixelRatio(lobbyScale);
  }

  function draw(now) {
    displayScale();
    const { width, height } = renderer.domElement;
    if (!width || !height) return;
    const aspect = width / height;
    const mode = document.body.dataset.menuLayout;
    const resize = !last || camera.aspect !== aspect || layout !== mode;
    const moving = ctx.hud.menus.page === 'main' && !reduced.matches;
    if (last && !resize && now - last < (moving ? 28 : 95)) return;
    if (moving && last) elapsed += Math.min(.1, (now - last) / 1000);
    last = now;
    if (resize) {
      layout = mode;
      frameOperator(camera, aspect, mode);
      fit(aspect);
    }
    syncLoadout(true);
    idle(elapsed);
    renderer.info.reset();
    renderer.setRenderTarget(null);
    renderer.clear();
    renderLobbyStage(renderer, stage, camera, castShadows, T);
  }

  const render = gfx.render;
  gfx.render = function(dt) {
    if (G.state === 'menu' && !G.freeCam) return draw(performance.now());
    if (last && lobbyScale !== undefined && renderer.getPixelRatio() === lobbyScale && gameScale !== lobbyScale)
      renderer.setPixelRatio(gameScale);
    syncLoadout(false);
    last = 0;
    return render.call(this, dt);
  };
  // Hand off a complete first frame before bootstrap releases the menu.
  if (G.state === 'menu' && !G.freeCam) draw(performance.now());
}
