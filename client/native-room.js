import { bindDragAim, clearInputState } from "./desktop-input.js";
import { STEP } from "./session-timing.js";
import { advanceReload } from "./reload-sync.js";
import { feedbackRange } from "./online-feedback.js";
import { resetTeamRadar } from "./allegiance.js";

// Native frame time is capped at 1/18 s. Below that rate a player may die
// and respawn before the first draw ever finishes. Recover lost clip time
// from the room tick. Leave normal frame interpolation and event order intact.
export function syncActionClip(arsenal, start, tick) {
  if (start == null || tick == null || tick < start) return;
  if (!["draw", "holster", "throw"].includes(arsenal.state)) return;
  const elapsed = (tick - start) * STEP;
  // Tolerate two snapshot intervals of jitter. Never rewind or skip the
  // native event dispatcher (including the single grenade release cue).
  if (elapsed > arsenal.clipT + 4 * STEP)
    arsenal.clipT = Math.min(arsenal.clipDur, elapsed);
}

// One room temporarily owns the native renderer. Record each override where
// it is installed, including whether the method was inherited on entry.
export function mountNativeRoom(engine, primary, entryPage) {
  const { ctx, player, input } = engine;
  const { arsenal, match, hud, combat } = ctx;
  const controls = new AbortController();
  const undo = [];
  function remember(target, key) {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    undo.push(() => {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else delete target[key];
    });
  }
  function replace(target, key, value) {
    const original = target[key];
    remember(target, key);
    target[key] = value;
    return original;
  }
  function dispose() {
    controls.abort();
    while (undo.length) undo.pop()();
  }

  try {
    if (!engine.deploymentRequested) input.unlock();
    match.k9.clear();
    for (const bot of match.bots)
      for (const rig of bot.rigs) replace(rig.root, "visible", false);
    replace(match, "bots", []);
    replace(match, "actors", [player]);
    // The HUD and snapshots write these fields during play.
    for (const key of ["scores", "scoreLimit", "time"]) remember(match, key);
    remember(player, "team");
    resetTeamRadar(hud.map);
    replace(match, "update", () => {});
    replace(match, "damage", () => {});
    replace(engine, "pelletMarker", 0);
    const hudUpdate = replace(hud, "update", (dt, state) => {
      engine.pelletMarker = 0;
      if (!engine.lastSnapshot || !engine.roundStarted) return;
      if (engine.game.state !== "playing") {
        engine.renderRemotes(dt);
        engine.renderModeFrame(dt);
      }
      hudUpdate.call(hud, dt, engine.equipment.hudState(state));
      engine.modeHud?.();
      engine.onlineViewmodel?.update(dt * (engine.game.timeScale ?? 1));
      if (hud.magRoll) {
        // Finish the native roll so confirmed ammo and reserve change together.
        hud.magRoll = null;
        const counter = hud.e.mag;
        counter._v = state.ars.slot.ammo;
        counter.textContent = counter._v;
      }
    });
    replace(player, "damage", () => {});
    ctx.settings.primary = primary;
    let clipStart;
    const play = replace(arsenal, "_play", (...args) => {
      clipStart = engine.lastSnapshot?.tick;
      return play.apply(arsenal, args);
    });
    engine.resetArsenal(primary);
    // Unlock checks can replace the saved loadout during reset.
    engine.primary = ctx.settings.primary;
    replace(arsenal, "_throw", () => engine.equipment.release("grenade"));
    replace(player, "update", (dt, ars) => engine.update(dt, ars));
    replace(combat, "fire", (actor, eye, dir, weapon, spread, muzzle) => {
      if (engine.phase === "live" && player.alive) {
        engine.sendShot(dir, weapon.id);
        engine.onlineViewmodel?.fire(weapon.id);
      }
      const range = feedbackRange(engine.specs, weapon?.id);
      engine.shotFeedback(actor, eye, dir, muzzle, range, { weapon, spread });
      return {
        point: eye.clone().addScaledVector(dir, 140),
        actor: null, head: false, any: false, dist: 140,
      };
    });
    replace(combat, "melee", (actor, _eye, dir) => engine.melee(actor, dir));
    const reload = replace(arsenal, "startReload", () => engine.startReload());
    // Native animation cues play, but only a snapshot can refill the clip.
    replace(arsenal, "_load", () => { arsenal.loaded = true; });
    const weaponEvents = replace(arsenal, "_events", () => {
      if (!engine.ending) syncActionClip(arsenal, clipStart, engine.lastSnapshot?.tick);
      advanceReload(engine.reloadRequest, arsenal);
      weaponEvents.call(arsenal);
    });
    const swap = replace(arsenal, "swap", slot => {
      const weapon = arsenal.slots[slot];
      if (!weapon || !player.alive) return;
      const before = arsenal.state;
      swap.call(arsenal, slot);
      if (before !== "holster" && arsenal.state === "holster") {
        engine.reloadRequest = null;
        engine.net.send(engine.equipCommand(weapon.def.id)).catch(() => {});
      }
    });
    // Native automatic fire reads held() only. A complete tap between
    // frames survives in pressed() until endFrame, on every input device.
    // Let the native weapon check cooldown and ammo in the same update.
    if (entryPage === "online") {
      const held = replace(input, "held", code => held.call(input, code) ||
        (code === "Mouse0" && engine.game.state === "playing" && engine.phase === "live" &&
          !engine.ending && player.alive && arsenal.def.auto && input.pressed(code)));
    }
    replace(input, "onLockChange", locked => {
      if (!locked) {
        engine.releaseDrag();
        clearInputState(input);
        if (engine.game.state === "playing") engine.pause();
      }
      engine.dispatchEvent(new CustomEvent("lock", { detail: locked }));
    });
    replace(input, "lock", () => engine.lock({ fallbackToDrag: true }));
    engine.dragMode = false;
    engine.dragActive = false;
    engine.dragPointer = null;
    bindDragAim(input, engine, controls.signal, () => input.onLockChange(false));
    hud.show("menu");
    hud.menus.go(entryPage);
    engine.game.state = "menu";
    engine.game.timeScale = 1;
    match.state = "idle";
    match.live = false;
    return { reload: () => reload.call(arsenal), dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
