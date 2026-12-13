// The room adapter supplies mode-specific rules. The native HUD still owns
// layout and animation, including the training-compatible results screen.
const teamRules = Object.freeze({});
export const defusalRules = Object.freeze({
  action: "interact", key: "H", label: "互动",
  matchFinished: room => !!room.modeState?.matchFinished,
});
export const cooperativeRules = Object.freeze({
  action: "interact", key: "H", label: "互动", finalKill: false,
});

export function roundRules(room, adapter) {
  if (adapter) return adapter.roundHud ?? (adapter.cooperative ? cooperativeRules : teamRules);
  // Older room data may only identify the mode.
  if (room?.modeId === "defusal") return defusalRules;
  if (room?.modeId === "cordon" || room?.modeId === "cordon-relay") return cooperativeRules;
  return teamRules;
}

export function introHint(rules, bindings = globalThis.GHInput?.keyBindings) {
  const key = (action, fallback) => bindings?.label?.(action) || fallback;
  const hint = (value, label) => {
    const safe = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return `<span><kbd>${safe}</kbd> ${label}</span>`;
  };
  const movement = ["forward", "left", "back", "right"].map((action, i) => key(action, "WASD"[i]));
  const action = rules.key ? (rules.action ? key(rules.action, rules.key) : rules.key) : key("score", "TAB");
  return hint(movement.join(movement.every(k => k.length === 1) ? "" : " "), "移动") +
    hint(key("reload", "R"), "换弹") + hint(action, rules.label || "战绩");
}

export function syncMatchHud(ctx, snapshot, room, ending) {
  const match = ctx.match;
  match.state = snapshot.phase === "over" ? ending?.ready ? "over" : "ending" : snapshot.phase;
  match.scores = snapshot.scores;
  match.time = snapshot.remaining / 1000;
  match.scoreLimit = room?.scoreLimit || 40;
}

export function startRoundHud(ctx, rules) {
  ctx.hud.matchStart();
  ctx.hud.hint(introHint(rules), 6);
  ctx.audio.music.menu(false);
}

export function countdown(ctx, snapshot, room, previous) {
  if (snapshot.phase === "over" ||
      (snapshot.phase === "countdown" && (room?.deploying || room?.phase === "lobby"))) return previous;
  const count = snapshot.phase === "countdown" ? Math.ceil(snapshot.remaining / 1000) : 0;
  if (previous === count) return previous;
  if (count >= 1 && count <= 3 && (previous < 0 || count < previous)) ctx.audio.ui?.("countdown");
  else if (count === 0 && previous > 0) ctx.audio.ui?.("go");
  ctx.hud.count(count);
  return count;
}

export function showRoundResult(ctx, ending) {
  if (!ending?.ready || !ending.result || ending.shown) return;
  ending.shown = true;
  const { outcome, award } = ending.result;
  ctx.audio.ui?.(outcome === 0 ? "victory" : "defeat");
  ctx.hud.matchEnd(outcome, ctx.match, award);
}
