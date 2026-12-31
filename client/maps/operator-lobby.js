import { installApron } from './lobby-apron.js';
import { createIdlePose } from './lobby-pose.js';
import { dressOperator } from './lobby-operator.js';
import { createOperatorStage } from './operator-stage.js';
import { observeMainRefresh } from '../ui/menu-router.js';

export { frameOperator, renderLobbyStage } from './operator-stage.js';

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
  observeMainRefresh(hud.menus, { before() { dirty = true; } });
  return active => {
    if (!active) { dirty = true; return; }
    const id = settings.primary;
    const ready = id === 'ar' ? !!models.lobbyCarbine : models.readyWorldModels?.has(id);
    const attached = rig.gun?.root?.parent === rig.root;
    if (!dirty && previousId === id && previousReady === ready && attached) return;
    build = readBuild(id);
    const key = JSON.stringify([id, ready, build]);
    if (previousKey !== key || !attached) {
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

const installed = new WeakSet();

// This adapter alone knows the native menu, loadout store and frame clock.
export function installOperatorLobby({ models, policy, weaponBuild }) {
  const { three: THREE, gfx, ctx, game } = models;
  if (installed.has(gfx)) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stage = createOperatorStage({
    THREE, renderer: gfx.renderer, mobile: policy.mobile, installApron,
    // Desktop uses the composer scale directly. Mobile keeps its DPR-adjusted buffer.
    getGameScale: () => gfx._renderScale,
    createOperator(T) {
      const rig = ctx.botCtx.createCharacter({ team: 0, ground: () => 0 });
      dressOperator(rig, T);
      const pose = createIdlePose(rig, T);
      const syncLoadout = lobbyLoadout(models, rig, weaponBuild);
      return { root: rig.root, pose, syncLoadout };
    },
  });
  installed.add(gfx);
  models.lobbyScene = stage.scene;
  models.invalidateLobbyFrame = stage.invalidateFrame;
  models.borrowLobby = stage.borrow;

  const inMenu = () => game.state === 'menu' && !game.freeCam;
  function draw() {
    if (document.hidden) return stage.pause();
    const moving = ctx.hud.menus.page === 'main' && !reduced.matches;
    stage.draw(performance.now(), document.body.dataset.menuLayout, moving);
  }
  const render = gfx.render;
  gfx.render = function(dt) {
    if (stage.borrowed) return;
    if (inMenu()) return draw();
    stage.pause();
    return render.call(this, dt);
  };
  // Hand off a complete first frame before bootstrap releases the menu.
  if (inMenu()) draw();
}
