import { isKnownWeapon } from "./weapon-catalog.js";
import { trainingIdentity } from "./online-kills.js";

// Observe the native match objects; no timer or bundle patch is needed.
export function installTrainingKills({ runtime, account, isOnline, progression }) {
  const { match, player, hud } = runtime.ctx;
  const callbacks = hud.menus.cb;
  const quit = callbacks.onQuit;
  const identity = () => trainingIdentity(account);
  const killCount = () => Number.isSafeInteger(player.kills) && player.kills >= 0 ? player.kills : 0;
  const profileKills = () => progression?.reportProfile?.()?.kills;
  let active = !isOnline() && ["countdown", "live", "ending"].includes(match.state);
  let owner = active ? identity() : null;
  let closed = false;
  const streaks = new Map();
  let confirmedKills = Object.create(null);
  // Installing during a round must not import kills earned before installation.
  let highWater = killCount();

  function checkOwner() {
    // Other modes borrow the same native callbacks and own their own sessions.
    if (isOnline()) {
      active = false;
      owner = null;
      return true;
    }
    if (closed) return false;
    const current = identity();
    if (owner === null) {
      // The first sign-in may earn new kills, never a guest kill or streak.
      if (active && current !== null) {
        owner = current;
        highWater = killCount();
        confirmedKills = Object.create(null);
        streaks.clear();
      }
      return true;
    }
    // A refresh temporarily installs the guest save. Wait for its result
    // before letting native code write mastery or settle the round.
    if (account.state?.status === "authorizing") return false;
    if (current === owner) return true;
    closed = true;
    active = false;
    owner = null;
    // Use the normal menu and scene cleanup, bypassing our settlement hook.
    quit.call(callbacks);
    return false;
  }
  account.addEventListener?.("change", checkOwner);

  function sample() {
    if (!checkOwner()) return 0;
    const kills = player.kills;
    if (!active || !Number.isSafeInteger(kills) || kills <= highWater) return 0;
    const delta = kills - highWater;
    highWater = kills;
    // Advance even for an anonymous account: authorization must not backfill.
    account.record("training", delta);
    return delta;
  }

  function flush() {
    try {
      Promise.resolve(account.flush()).catch(() => {});
    } catch {
      // Account state owns synchronization failures; never claim success here.
    }
  }

  const start = match.start;
  match.start = function (...args) {
    sample();
    if (active) flush();
    active = false;
    const result = start.apply(this, args);
    // start resets every actor's counters, then respawns and starts countdown.
    highWater = killCount();
    confirmedKills = Object.create(null);
    streaks.clear();
    active = !isOnline();
    owner = active ? identity() : null;
    closed = false;
    return result;
  };

  // The original update awards XP *before* calling hud.matchEnd, and
  // _kill writes weapon stats before our challenge and leaderboard hooks.
  const update = match.update;
  if (update) match.update = function (dt, elapsed) {
    if (checkOwner()) return update.call(this, dt, elapsed);
  };
  const kill = match._kill;
  match._kill = function (victim, killer, shot, ...args) {
    if (!checkOwner()) return;
    const local = active && killer === player && victim !== player;
    const weapon = shot?.weapon;
    const gun = isKnownWeapon(weapon);
    const before = killCount();
    const savedKills = local && !gun ? profileKills() : undefined;
    try {
      const result = kill.call(this, victim, killer, shot, ...args);
      if (active && victim === player) streaks.clear();
      // Destroying a dog also runs _kill, but earns no player kill.
      if (local && active && owner === identity() && killCount() > Math.max(before, highWater)) {
        if (gun) {
          confirmedKills[weapon] = (confirmedKills[weapon] ?? 0) + 1;
          const time = runtime.ctx.time?.() ?? 0;
          const previous = streaks.get(weapon);
          const multikill = !!previous && time - previous.lastAt <= 4;
          streaks.set(weapon, { count: multikill ? previous.count + 1 : 1, lastAt: time });
          const distance = victim.pos?.distanceTo?.(player.pos);
          const ads = player.adsK >= .5;
          // The native local match already recorded the weapon kill/headshot
          // inside _kill; persist only the extra contract traits here.
          progression?.challengeKill?.(weapon, {
            ads,
            hipfire: !ads,
            longshot: Number.isFinite(distance) && distance >= 35,
            multikill,
          });
        } else if (savedKills === profileKills()) {
          // Classic only saves gun kills. Credit a grenade, melee or K9 kill
          // once, unless this renderer already added it to the profile.
          progression?.kill?.(weapon, false);
        }
      }
      return result;
    } finally {
      // Native _kill can synchronously call _end on the final scoring kill.
      // Read only the local actor's counter, never team scores or killfeed.
      sample();
    }
  };

  function wrapSettlement(target, name) {
    const original = target[name];
    target[name] = function (...args) {
      if (!checkOwner() && (closed || name === "matchEnd")) return;
      sample();
      const finishing = active;
      try {
        return original.apply(this, args);
      } finally {
        sample();
        // Keep watching the report until quit or a new start. A final
        // upload may itself discover that the SDK user has changed.
        if (name === "matchEnd") progression?.onChallengesChanged?.();
        else {
          owner = null;
          closed = true;
        }
        if (finishing && active) {
          active = false;
          flush();
        }
      }
    };
  }

  // Native quit marks match idle directly, without an end callback. Normal end
  // reaches hud.matchEnd after the slow-motion ending (which still allows kills).
  wrapSettlement(hud, "matchEnd");
  wrapSettlement(callbacks, "onQuit");
  return { sample, get confirmedKills() { return confirmedKills; } };
}
