import { createCombatRigs } from './combat-rigs.js';
import { hostedWeaponCamo } from './hosted-training-loadout.js';
import { createOnlineWeaponMotion } from './online-weapon-motion.js';
import { createViewmodelPass } from './viewmodel-pass.js';
import { ATTACHMENT_SLOTS, WEAPON_BY_ID, WEAPON_CATALOG } from './weapon-catalog.js';
import { isWeaponCamo, standalonePreset } from './weapon-presets.js';

const secondary = WEAPON_CATALOG.find(weapon => weapon.slot === 'secondary').id;

// Slot definitions carry the host's approved cosmetic choices. Use the exact
// same server fields as Engine.applySpecs for attachments and capacity.
export function onlineWeaponPreset(engine, id) {
  const slot = engine.ctx.arsenal.slots.find(item => item.def.id === id);
  const local = slot?.def.build ?? engine.runtime.weaponBuild(id) ?? {};
  const field = WEAPON_BY_ID[id]?.build?.field;
  const saved = field === 'weaponBuilds' ? engine.buildFields?.weaponBuilds?.[id] : engine.buildFields?.[field];
  const approved = {};
  for (const key of ATTACHMENT_SLOTS) {
    const part = saved?.[key] ?? local[key];
    if (part) approved[key] = part;
  }
  if (isWeaponCamo(local.camo)) approved.camo = local.camo;
  const preset = standalonePreset(id, approved);
  const spec = engine.specs?.find(weapon => weapon.id === id);
  if (spec?.mag && spec.mag !== preset.capacity) throw Error('配装与当前弹匣容量不一致。');
  return preset;
}

async function mountMark(doc, signal) {
  const hud = doc.getElementById('hud');
  const mark = doc.createElement('div');
  mark.className = 'gh-online-optic';
  mark.setAttribute('aria-hidden', 'true');
  mark.hidden = true;
  const sheet = doc.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('./optic-mark.css', import.meta.url).href;
  try {
    await new Promise((resolve, reject) => {
      const done = fn => () => {
        signal.removeEventListener('abort', cancel);
        sheet.onload = sheet.onerror = null;
        fn();
      };
      const cancel = done(() => reject(signal.reason));
      sheet.onload = done(resolve);
      sheet.onerror = done(() => reject(Error('瞄具刻线加载失败')));
      signal.addEventListener('abort', cancel, { once: true });
      doc.head.append(sheet);
    });
    signal.throwIfAborted();
    hud.append(mark);
  } catch (error) {
    sheet.remove();
    throw error;
  }
  function hide() {
    if (mark.hidden) return;
    mark.hidden = true;
    hud.classList.remove('gh-aim-mark');
  }
  return {
    hide,
    scope: () => !!doc.getElementById('m200-scope'),
    update(kind, state, vm) {
      if (!kind || state.ads <= .87 || state.reloading) return hide();
      if (mark.hidden) {
        mark.hidden = false;
        hud.classList.add('gh-aim-mark');
      }
      if (mark.dataset.kind !== kind) mark.dataset.kind = kind;
      // Read the host's projected sight axis, without advancing native recoil
      // or asking the weapon to calculate another shot.
      const axis = vm.fl?.uniforms?.uGuard?.value;
      const k = Math.min(1, (state.ads - .85) / .1);
      const x = Math.abs(axis?.x) < .25 ? axis.x * k : 0;
      const y = Math.abs(axis?.y) < .25 ? axis.y * k : 0;
      mark.style.left = (50 * (1 + x)).toFixed(3) + '%';
      mark.style.top = (50 * (1 - y)).toFixed(3) + '%';
      mark.style.opacity = Math.min(1, (state.ads - .87) / .1).toFixed(2);
    },
    dispose() { hide(); mark.remove(); sheet.remove(); },
  };
}

export async function createOnlineViewmodel({
  engine, THREE, gfx, signal, policy, loadModel, createKit = createCombatRigs, createMark = mountMark,
}) {
  signal.throwIfAborted();
  const { arsenal } = engine.ctx;
  const pass = createViewmodelPass(gfx);
  const motion = createOnlineWeaponMotion();
  let kit, mark, built, requested, activeSlot, pending = false, failed = false, disposed = false;
  let primaryDef, secondaryDef, records, primary, frames = 0, shots = 0, reticle;
  function restore() {
    pass.restore();
    // Native-only actions may own several seconds of animation. Do not
    // resume a frozen muzzle flash, reload or recoil when this layer returns.
    if (activeSlot) kit?.weapon?.update(0, { alive: false });
    mark?.hide();
    activeSlot = null;
    reticle = undefined;
  }
  function reset() {
    restore();
    motion.reset();
    records = null;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    restore();
    mark?.dispose();
    kit?.dispose();
  }

  // Selection stages both slots atomically. Serialize rapid loadout events:
  // only the latest completed pair may take the pass back from the host.
  async function select() {
    pending = true;
    try {
      while (!disposed && requested && requested !== built) {
        const pair = requested;
        try {
          await kit.select(pair.main.weapon, pair.main.build, pair.side);
          built = pair;
        } catch (error) {
          if (pair === requested) throw error;
        }
      }
    } catch (error) {
      if (!disposed) fallback(error);
    } finally {
      pending = false;
    }
  }
  function fallback(error) {
    restore();
    motion.reset();
    failed = true;
    globalThis.GHDiagnostics?.record('online-viewmodel-fallback', error?.name);
  }
  function refresh() {
    const first = arsenal.slots[0]?.def, second = arsenal.slots[1]?.def;
    // The lobby choice can change during a life. The equipped slots still
    // own the current meshes until the server and arsenal change on respawn.
    const equipped = first?.id ?? engine.primary;
    if (primary === equipped && primaryDef === first && secondaryDef === second && records === engine.buildFields) return;
    primary = equipped;
    primaryDef = first;
    secondaryDef = second;
    records = engine.buildFields;
    try {
      const main = onlineWeaponPreset(engine, primary);
      const side = onlineWeaponPreset(engine, secondary);
      if (!failed && requested?.main === main && requested.side === side) return;
      restore();
      motion.reset();
      failed = false;
      requested = { main, side };
      if (!pending) return select();
    } catch (error) {
      requested = null;
      fallback(error);
    }
  }

  try {
    kit = await createKit({ THREE, renderer: gfx.renderer, scene: gfx.scene, camera: gfx.camera,
      policy, signal, weaponCamo: hostedWeaponCamo(engine.runtime), teamActors: false, loadModel });
    signal.throwIfAborted();
    signal.addEventListener('abort', dispose, { once: true });
    mark = await createMark(gfx.renderer.domElement.ownerDocument, signal);
    if (disposed) mark.dispose();
    signal.throwIfAborted();
    await refresh();
    signal.throwIfAborted();
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    reset, dispose,
    fire(id) { if (!disposed && !failed && !pending) motion.fire(id, arsenal.slot); },
    contextLost() {
      if (disposed) return;
      reset();
      kit.contextLost();
    },
    update(dt) {
      if (disposed) return;
      try {
        if (engine.game.state !== 'playing' || !engine.player.alive) return reset();
        refresh();
        if (pending || failed || !built || requested !== built) return restore();
        const slot = arsenal.slot, id = slot?.def?.id;
        const preset = id === primary ? built.main : id === secondary ? built.side : null;
        if (!preset) return reset();
        const state = motion.sample(engine, dt, id);
        if (!state || (preset.boltAction && state.ads > .45 && !mark.scope())) return restore();
        // A respawn can replace a slot between HUD frames while retaining
        // the same model. activate() only retires rigs on a change of gun.
        if (activeSlot && activeSlot !== slot && kit.model?.id === id) restore();
        kit.activate(id);
        const view = kit.weapon;
        const wake = activeSlot !== slot;
        // Even the first frame can fire before the host pass is available.
        // Let restore clear that shot if presentation fails.
        activeSlot = slot;
        if (state.fired) {
          // Only a sleeping rig needs to be woken before it accepts fire.
          if (wake) view.update(0, state);
          view.fire();
          shots++;
        }
        view.update(dt, state);
        if (!pass.present(view)) return reset();
        frames++;
        const aiming = arsenal.state === 'ready' || arsenal.state === 'pump' || arsenal.state === 'draw';
        reticle = state.ads > .87 && aiming ? preset.reticle : undefined;
        mark.update(reticle, state, engine.ctx.vm);
      } catch (error) {
        fallback(error);
      }
    },
    stats() {
      return { id: kit.model?.id, build: kit.model?.build, active: !!activeSlot, reticle: reticle ?? null, frames, shots, failed, pending };
    },
  };
}
