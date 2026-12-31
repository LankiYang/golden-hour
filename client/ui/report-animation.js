import { rankTimeline } from './rank-timeline.js';

const ease = 'cubic-bezier(.2,.8,.2,1)';
const format = new Intl.NumberFormat('en-US');

function reveal(page, play) {
  const slide = (node, delay, y) => {
    if (!node) return;
    node.style.opacity = '1';
    play(node, [{ opacity: 0, transform: 'translateY(' + y + ')' },
      { opacity: 1, transform: 'none' }], delay, 420);
  };
  slide(page.querySelector('.e-k'), 80, '0');
  const title = page.querySelector('.e-t');
  if (title) {
    title.style.opacity = '1';
    play(title, [{ opacity: 0, letterSpacing: '.6em', transform: 'scale(1.25)' },
      { opacity: 1, transform: 'scale(1)' }], 120, 780);
  }
  const rule = page.querySelector('.e-rule');
  if (rule) {
    rule.style.transform = 'scaleX(1)';
    play(rule, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], 500, 700);
  }
  slide(page.querySelector('.e-s'), 760, '1.2rem');
  page.querySelectorAll('.e-col').forEach((node, i) => slide(node, 1150 + i * 140, '2rem'));
  slide(page.querySelector('.e-btns'), 1900, '1rem');
  const legend = page.querySelector('.legend');
  if (legend) play(legend, [{ opacity: 0 }, { opacity: .75 }], 2100, 400, 'ease-out');
  return title;
}

// The menu supplies seconds. Keep every cue on that clock, including Web
// Animations, so a suspended view cannot play a delayed unlock in a new round.
export function startReportAnimation(page, { award, sound, reducedMotion = false, speed = 1 } = {}) {
  const rate = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const effects = new Set(), rolls = new Set(), camos = [];
  let ms = reducedMotion ? Infinity : 0;
  let rank = award ? rankTimeline(page, award, sound) : null;

  function play(node, frames, delay, duration, easing = ease, personal = false) {
    if (ms >= delay + duration || !node.animate) return;
    const animation = node.animate(frames, { delay, duration, easing, fill: 'backwards' });
    if (!animation) return;
    animation.pause?.();
    effects.add({ animation, end: delay + duration, personal });
  }

  const title = reveal(page, play);
  for (const node of page.querySelectorAll('[data-roll]')) {
    const xp = !!node.closest('.e-xp');
    if (xp && !award) continue;
    rolls.add({ node, target: Number(node.dataset.roll), formatted: !!node.dataset.fmt,
      delay: node.closest('.e-col') ? 1500 : 900, duration: xp ? 1500 : 800,
      personal: xp || !!node.closest('.e-stats > div:nth-child(5)') });
  }
  if (award) page.querySelectorAll('.e-camo').forEach((row, i) => {
    const bar = row.querySelector('.xpbar i');
    if (!bar) return;
    bar.style.transition = 'none';
    bar.style.transform = 'scaleX(0)';
    camos.push({ row, bar, delay: 2100 + i * 380 });
  });

  function showCamo({ row, bar, delay }) {
    if (page.contains?.(bar) === false) return;
    const transform = 'scaleX(' + bar.dataset.to + ')';
    bar.style.transform = transform;
    play(bar, [{ transform: 'scaleX(0)' }, { transform }], delay, 800, ease, true);
    if (reducedMotion || !row.classList.contains('new')) return;
    play(row, [{ backgroundColor: 'rgba(127,224,143,.5)', transform: 'scale(1.04)' },
      { backgroundColor: 'rgba(127,224,143,0)', transform: 'scale(1)' }], delay, 700, ease, true);
    sound?.('unlock');
  }

  function finished() {
    return !rank && !rolls.size && !camos.length && !effects.size;
  }

  function update(dt) {
    if (finished()) return;
    if (page.isConnected === false || (title && page.contains?.(title) === false)) return dispose();
    if (Number.isFinite(dt) && dt > 0) ms += dt * rate * 1000;
    if (rank?.(ms / 1000)) rank = null;
    for (const roll of rolls) {
      if (ms < roll.delay) continue;
      if (page.contains?.(roll.node) === false) { rolls.delete(roll); continue; }
      const t = Math.min(1, (ms - roll.delay) / roll.duration);
      const value = Math.round(roll.target * (1 - (1 - t) ** 3));
      if (value !== roll.last) {
        roll.node.textContent = roll.formatted ? format.format(value) : String(value);
        roll.last = value;
      }
      if (t === 1) rolls.delete(roll);
    }
    while (camos.length && ms >= camos[0].delay) showCamo(camos.shift());
    for (const effect of effects) {
      if (ms < effect.end) effect.animation.currentTime = ms;
      else {
        effect.animation.cancel?.();
        effects.delete(effect);
      }
    }
  }

  // The caller replaces private fields with a notice on account changes.
  // Keep the scoreboard and the rest of the entrance running in that case.
  function stop(all) {
    rank?.dispose?.();
    rank = null;
    camos.length = 0;
    for (const roll of rolls) if (all || roll.personal) rolls.delete(roll);
    for (const effect of effects) {
      if (all || effect.personal) {
        effect.animation.cancel?.();
        effects.delete(effect);
      }
    }
  }
  function dispose() { stop(true); }
  function revoke() { stop(false); }

  update(0);
  return { update, dispose, revoke, get finished() { return finished(); } };
}
