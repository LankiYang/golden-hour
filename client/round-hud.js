import { revokeReportClock } from './report-clock.js';

// The room adapter supplies mode-specific rules. Both renderers consume
// the same verified outcome, score and award.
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

export function hideShotStats(page) {
  for (const field of [5, 8]) {
    const el = page?.querySelector?.('.e-stats > div:nth-child(' + field + ') b');
    if (el) el.textContent = '—';
  }
}

// Retire both the animation and its private targets. CSS alone would leave
// old career information readable after switching accounts on a shared device.
export function showReportNotice(page, changedAccount, menus) {
  if (changedAccount) {
    revokeReportClock(page);
    hideShotStats(page);
  }
  const growth = page?.querySelector?.('.e-cols > .e-col');
  if (!growth) return;
  if (menus && menus.pages?.end === page) {
    menus.endT = -1;
    menus.endAward = null;
    if (menus.rolls) menus.rolls = menus.rolls.filter(roll => page.contains(roll.el) && !growth.contains(roll.el));
    for (const row of growth.querySelectorAll?.('.e-camo.new') ?? []) row.classList.remove('new');
  }
  const note = growth.ownerDocument.createElement('div');
  note.className = 'training-report-note';
  const title = growth.ownerDocument.createElement('h3');
  title.className = 'sech';
  title.textContent = '成长进度';
  note.append(title, changedAccount
    ? '本局期间切换了账号，本局结算未计入当前账号。'
    : '尚未收到完整结算数据，本页只显示对局战绩。');
  growth.replaceChildren(note);
}

export function showRoundResult(ctx, ending, present) {
  if (!ending?.ready || !ending.result || ending.shown) return;
  ending.shown = true;
  const { outcome, award, score } = ending.result;
  ctx.audio.ui?.(outcome === 0 ? "victory" : "defeat");
  if (present) present(ending.result);
  else ctx.hud.matchEnd(outcome, ctx.match, award);

  // Objective points and bot substitutions count on the board, but only
  // the confirmed human contribution belongs in the XP calculation.
  if (!Number.isSafeInteger(score) || score < 0 || !Number.isSafeInteger(award?.gained) ||
      award.gained < score) return;
  const page = ctx.hud.menus?.pages?.end;
  const fixed = page?.querySelector?.('.e-xp + .e-xpl span:first-child');
  const bonus = page?.querySelector?.('.e-xp + .e-xpl span:last-child');
  if (fixed) fixed.textContent = '计入成长的得分 +' + score;
  if (bonus) bonus.textContent = (outcome === 0 ? '胜利奖励 +' : '完赛奖励 +') + (award.gained - score);
}
