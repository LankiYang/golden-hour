import { rankEmblem } from './rank-emblem.js';

const TITLES = {
  RECRUIT: '新兵', OPERATOR: '干员', SPECIALIST: '专精', SERGEANT: '中士', LIEUTENANT: '中尉',
  CAPTAIN: '上尉', MAJOR: '少校', COLONEL: '上校', COMMANDER: '指挥官', VANGUARD: '先锋', LEGEND: '传奇',
};
const format = value => Math.round(value).toLocaleString('en-US');
const ease = t => 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;
const PROMOTION = 2.6;

export function rankLabels(rank) {
  const capped = rank.t >= 1;
  return {
    title: TITLES[rank.title] ?? rank.title,
    into: capped ? `额外 ${format(rank.into)} 经验` : `${format(rank.into)} / ${format(rank.span)} 经验`,
    next: capped ? '满级' : '军衔 ' + (rank.rank + 1),
  };
}

// All times are seconds from opening the report. Sampling a later phase must
// also apply any rank change skipped between frames.
export function rankTimeline(page, award, sound) {
  const { before, after } = award ?? {};
  const find = id => page?.querySelector('#e-' + id);
  const bar = find('bar');
  if (!bar || !before || !after) return Object.assign(() => true, { dispose() {} });

  const levels = after.rank - before.rank;
  const up = find('up');
  const animations = [];
  let last = -1, finished = false;

  function show(rank) {
    const labels = rankLabels(rank);
    find('lv').textContent = String(rank.rank);
    find('tt').textContent = labels.title;
    find('into').textContent = labels.into;
    find('next').textContent = labels.next;
  }

  function promote(seconds) {
    show(after);
    const emblem = rankEmblem(page.ownerDocument, after.rank);
    find('emb').replaceChildren(emblem);
    up.textContent = levels > 1 ? `军衔提升 ×${levels}` : '军衔提升';
    up.style.opacity = '1';
    if (seconds === Infinity) return;
    sound?.('rankup');
    function play(node, frames, duration) {
      if ((seconds - PROMOTION) * 1000 >= duration || !node.animate) return;
      const effect = node.animate(frames, { duration, easing: 'cubic-bezier(.2,.8,.2,1)' });
      effect.pause();
      animations.push(effect);
    }
    play(emblem, [
      { transform: 'scale(1.9)', filter: 'brightness(3)' },
      { transform: 'scale(.94)', filter: 'brightness(1.5)', offset: .6 },
      { transform: 'scale(1)', filter: 'brightness(1)' },
    ], 520);
    play(up, [
      { opacity: 0, transform: 'translateX(-1rem)' },
      { opacity: 1, transform: 'none' },
    ], 300);
  }

  function dispose() {
    finished = true;
    for (const animation of animations) animation.cancel();
    animations.length = 0;
    return true;
  }

  function step(elapsedSeconds) {
    if (finished) return true;
    if (page.isConnected === false || bar.isConnected === false) return dispose();
    const seconds = Math.max(0, elapsedSeconds || 0);
    if (seconds <= last) return false;
    if (last < 0) {
      show(before);
      up.style.opacity = '0';
    }
    let fraction;
    if (levels <= 0) {
      fraction = before.t + (after.t - before.t) * ease((seconds - 1.7) / 1.4);
      if (seconds >= 3.1) show(after);
    } else if (seconds < PROMOTION) {
      fraction = before.t + (1 - before.t) * ease((seconds - 1.7) / .9);
    } else {
      if (last < PROMOTION) promote(seconds);
      fraction = after.t >= 1 || seconds < 2.7 ? 1 : after.t * ease((seconds - 2.7) / 1.1);
    }
    last = seconds;
    const done = seconds >= (levels > 0 ? 3.9 : 3.1);
    bar.style.transform = `scaleX(${done ? after.t : fraction})`;
    if (done) return dispose();
    for (const animation of animations) animation.currentTime = (seconds - PROMOTION) * 1000;
    return false;
  }
  step.dispose = dispose;
  return step;
}
