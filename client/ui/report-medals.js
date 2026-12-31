import { el } from './primitives.js';
import { medalPaint, svgNode } from './rank-emblem.js';

const INK = [null, '#f0c08a', '#f4f8fa', '#fff0b0', '#ffe0a8'];
const SHADOW = { fill: '#000', opacity: .5 };
const OUTLINE = { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round' };

function path(doc, d, attrs) {
  return svgNode(doc, 'path', { d, ...attrs });
}

function rays(doc, d, opacity = .9) {
  return path(doc, d, { ...OUTLINE, 'stroke-width': 1.3, opacity });
}

// All tiers share the same hexagonal backing. Alternate two radii for the
// six and twelve point stars behind the higher tiers.
function rim(sides, radius, inset = radius, rotation = 0) {
  const vertices = Array.from({ length: sides }, (_, i) => {
    const angle = rotation + i * 2 * Math.PI / sides;
    const r = i % 2 ? inset : radius;
    return `${(32 + Math.sin(angle) * r).toFixed(2)} ${(32 - Math.cos(angle) * r).toFixed(2)}`;
  });
  return 'M' + vertices.join('L') + 'z';
}

function medalIcon(doc, { tier, draw }) {
  const svg = svgNode(doc, 'svg', { class: 'medal-svg', viewBox: '0 0 64 64', 'aria-hidden': 'true' });
  const { metal, plate } = medalPaint(doc, svg, tier);
  if (tier === 2) svg.append(path(doc, 'M4 26l6-3v18l-6-3z M60 26l-6-3v18l6-3z', { fill: metal }));
  if (tier === 4) svg.append(path(doc, rim(24, 32, 23), { fill: metal, opacity: .55 }));
  if (tier >= 3) svg.append(path(doc, rim(12, 31.5, 22, Math.PI / 6), { fill: metal }));
  const glyph = svgNode(doc, 'g', { fill: 'currentColor', color: INK[tier] });
  glyph.append(...draw(doc));
  svg.append(
    path(doc, rim(6, 27), { fill: metal }),
    path(doc, rim(6, 24.4), { fill: '#120c08' }),
    path(doc, rim(6, 22.2), { fill: plate, stroke: metal, 'stroke-width': .9 }),
    glyph,
  );
  return svg;
}

function skull(doc, y, scale) {
  return path(doc, 'M12 2.6c-4.5 0-7.6 3-7.6 7.2 0 2.2.9 4.1 2.6 5.4V18c0 1.1.9 2 2 2h6c1.1 0 2-.9 2-2v-2.8c1.7-1.3 2.6-3.2 2.6-5.4 0-4.2-3.1-7.2-7.6-7.2z' +
    'M7.3 10.1l3.6.9v2.1c0 .6-.5 1-1 1H8.6c-.7 0-1.3-.6-1.3-1.3z M16.7 10.1l-3.6.9v2.1c0 .6.5 1 1 1h1.3c.7 0 1.3-.6 1.3-1.3z' +
    'M12 14.6l1 2h-2z M10.3 17.9h.8V20h-.8z M12.9 17.9h.8V20h-.8z',
  { transform: `translate(32 ${y}) scale(${scale}) translate(-12 -11.4)`, 'fill-rule': 'evenodd' });
}

function multiKill(size) {
  return doc => {
    const text = svgNode(doc, 'text', {
      x: 32, y: 40.5, 'text-anchor': 'middle', 'font-family': "Bahnschrift, 'DIN Alternate', sans-serif",
      'font-size': 25, 'font-weight': 700, style: 'font-stretch:80%',
    });
    text.textContent = String(size);
    const diamonds = Array.from({ length: size }, (_, i) => {
      const x = 32 + (i - (size - 1) / 2) * 5.2;
      return path(doc, `M${x} 43.2l2 2-2 2-2-2z`);
    });
    return [text, ...diamonds];
  };
}

function pose(doc, cx, cy, limbs, ...lines) {
  const group = svgNode(doc, 'g', { transform: 'translate(32 32.5) scale(1.08) translate(-12 -12.6)' });
  group.append(svgNode(doc, 'circle', { cx, cy, r: 2.25 }),
    path(doc, limbs, { ...OUTLINE, 'stroke-width': 2.6, 'stroke-linejoin': 'round' }), ...lines);
  return [group];
}

const DOG = 'M6.2 .7L10.1 6.3H13.9L17.8 .7L20.7 9.1L19.2 13.3L15.3 16.7L14.7 21.5L12 23.3L9.3 21.5L8.7 16.7L4.8 13.3L3.3 9.1Z';
const DOG_MASK = DOG + 'M6.6 3.9L8.7 7L5.3 8.6Z M17.4 3.9L15.3 7L18.7 8.6Z M5.6 9.8H18.4L17.5 12.7L13.2 13.7L12 13.1L10.8 13.7L6.5 12.7Z M10.9 18.5H13.1L12.7 20.7H11.3Z';
const VISOR = 'M7.3 10.7H16.7L16.3 11.9H7.7Z';

export function k9Icon(doc) {
  const svg = svgNode(doc, 'svg', { class: 'ic', viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' });
  svg.append(path(doc, DOG_MASK, { 'fill-rule': 'evenodd' }), path(doc, VISOR, { style: 'fill:var(--k9v,currentColor)' }));
  return svg;
}

function k9(doc, x, y, scale, opacity = 1) {
  const group = svgNode(doc, 'g', { transform: `translate(${x} ${y}) scale(${scale}) translate(-12 -12.1)`, opacity });
  group.append(path(doc, DOG_MASK, { 'fill-rule': 'evenodd' }), path(doc, VISOR));
  return group;
}

const MEDALS = new Map([
  ['HEADSHOT', { title: '爆头', tier: 2, draw: doc => [
    skull(doc, 32, .92),
    path(doc, 'M31 17h2v4.5h-2z M31 43.5h2V47h-2z M17 31h4.5v2H17z M42.5 31H47v2h-4.5z'),
  ] }],
  ['DOUBLE KILL', { title: '双杀', tier: 2, draw: multiKill(2) }],
  ['TRIPLE KILL', { title: '三杀', tier: 3, draw: multiKill(3) }],
  ['FURY KILL', { title: '四杀', tier: 3, draw: multiKill(4) }],
  ['FRENZY KILL', { title: '五杀', tier: 4, draw: multiKill(5) }],
  ['LONGSHOT', { title: '远距离击杀', tier: 2, draw: doc => [
    path(doc, 'M32 20.5a11.5 11.5 0 1 0 0 23 11.5 11.5 0 0 0 0-23zm0 2.3a9.2 9.2 0 1 1 0 18.4 9.2 9.2 0 0 1 0-18.4z' +
      'M31.1 17h1.8v10.5h-1.8z M31.1 36.5h1.8V47h-1.8z M17 31.1h10.5v1.8H17z M36.5 31.1H47v1.8H36.5z' +
      'M32 30.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z M30 38.2h4v1.1h-4z M30.6 40.8h2.8v1.1h-2.8z', { 'fill-rule': 'evenodd' }),
  ] }],
  ['POINT BLANK', { title: '贴脸击杀', tier: 1, draw: doc => [
    path(doc, 'M16 28.5h11.5v7H16z M28.3 27.3h2.6v9.4h-2.6z'),
    path(doc, 'M42.54 23.78L42.72 29.07L46.89 29.3L43.99 32.3L47.26 36.2L42.25 35.31L41.45 41.65L38.82 35.82L33.86 38.6L36.28 33.46L32.51 31.43L36.54 30L35.5 25.39L39.41 28.04Z'),
  ] }],
  ['KNOCKOUT', { title: '击倒', tier: 2, draw: doc => [
    path(doc, 'M17 28h5v10.5h-5z M23 24.8c0-1 .8-1.8 1.8-1.8H33c1 0 1.8 .8 1.8 1.8v.9H38c1.3 0 2.3 1 2.3 2.3v.6c0 .5-.2 1-.5 1.4' +
      '.6 .4 1 1.1 1 1.9v.5c0 .7-.3 1.4-.8 1.8 .5 .4 .8 1.1 .8 1.8v.5c0 .8-.4 1.5-1 1.9 .3 .4 .5 .9 .5 1.4v.4c0 1.3-1 2.3-2.3 2.3H26c-1.7 0-3-1.3-3-3z'),
    path(doc, 'M34.8 29.3h5v1.1h-5z M34.8 33.5h5.8v1.1h-5.8z M34.8 37.7h5.8v1.1h-5.8z M27 26.8h7v1.1h-7z', SHADOW),
    rays(doc, 'M43.5 26l3-2 M44.5 32h3.5 M43.5 38l3 2'),
  ] }],
  ['FRAGGED', { title: '手雷击杀', tier: 2, draw: doc => [
    path(doc, 'M28.8 19.5h6.4v3.8h-6.4z M35.8 19.5l5.4 .6 1.6 8.6-2 .4-1.3-7.1-3.7-.4z'),
    svgNode(doc, 'ellipse', { cx: 32, cy: 34, rx: 8.4, ry: 10 }),
    path(doc, 'M23.7 31.4h16.6v1.3H23.7z M23.9 36.4h16.2v1.3H23.9z M28.7 24.4H30v19.2h-1.3z M34 24.4h1.3v19.2H34z', SHADOW),
    svgNode(doc, 'circle', { cx: 25, cy: 21.4, r: 2.7, ...OUTLINE, 'stroke-width': 1.4 }),
    rays(doc, 'M19.5 29.5l-3.2-1.3 M19 35h-3.6 M19.8 40.5l-3 1.7 M44.5 31l3-1.2 M45 36.5h3.4'),
  ] }],
  ['BLOODTHIRSTY', { title: '嗜血', tier: 3, draw: doc => [
    path(doc, 'M32 17.5c5 8 9.2 12 9.2 17.8a9.2 9.2 0 0 1-18.4 0c0-5.8 4.2-9.8 9.2-17.8z'),
    path(doc, 'M27.3 34.6c0 2.9 1.9 5.2 4.7 5.2', { ...OUTLINE, stroke: '#000', 'stroke-opacity': .5, 'stroke-width': 1.8 }),
  ] }],
  ['MERCILESS', { title: '无情', tier: 4, draw: doc => [
    skull(doc, 36, .86),
    path(doc, 'M22 24.5l2.8-7.3 4 5 3.2-7.2 3.2 7.2 4-5 2.8 7.3z'),
  ] }],
  ['K9 TAKEDOWN', { title: 'K9 击倒', tier: 2, draw: doc => [
    k9(doc, 32, 30.5, 1.2),
    path(doc, 'M17.6 36l5.2 1-2.6 3.2 3.6 .7-7.6 6.8 2.2-5.2-3.4-.7z M46.4 36l-5.2 1 2.6 3.2-3.6 .7 7.6 6.8-2.2-5.2 3.4-.7z'),
  ] }],
  ['PACK LEADER', { title: '群首', tier: 3, draw: doc => [
    k9(doc, 18.8, 28.4, .66, .5), k9(doc, 45.2, 28.4, .66, .5),
    path(doc, DOG, { transform: 'translate(32 32.6) scale(1.08) translate(-12 -12.1)',
      fill: '#120c08', stroke: '#120c08', 'stroke-width': 2.8, 'stroke-linejoin': 'round' }),
    k9(doc, 32, 32.6, 1.08),
    path(doc, 'M26.6 47.6l1.7 1.7-1.7 1.7-1.7-1.7z M32 48.4l1.7 1.7-1.7 1.7-1.7-1.7z M37.4 47.6l1.7 1.7-1.7 1.7-1.7-1.7z'),
  ] }],
  ['K9 DESTROYED', { title: '击毁 K9', tier: 2, draw: doc => [
    k9(doc, 32, 32, 1.22), path(doc, 'M44.2 15.8l3 3L19.8 48.2l-3-3z', { fill: '#17100b' }),
    rays(doc, 'M45.5 29.5l3.6-1.3 M46.3 34.6h3.8 M18.6 27.8l-3.4-1 M17.7 33h-3.6'),
  ] }],
  ['SLIDE KILL', { title: '滑铲击杀', tier: 1, draw: doc => pose(doc, 6.8, 8.4,
    'M8.5 11.6L12.4 17 M12.4 17L21 19.4 M12.4 17L17.2 14L20.6 15.6 M9.3 12.9L5.3 17.6', rays(doc, 'M1.8 21.6H9 M2.8 18.6H5', .55)) }],
  ['DIVE KILL', { title: '扑杀', tier: 2, draw: doc => pose(doc, 18.7, 12.9,
    'M16 10.9L9.6 7.6 M9.6 7.6L3.6 5.4 M9.6 7.6L4 9.6 M16.6 12.6L21.2 17.6', rays(doc, 'M3 21.4H21', .4), rays(doc, 'M2.4 13H6 M4 16H7', .55)) }],
  ['AIRBORNE', { title: '空中击杀', tier: 1, draw: doc => [
    path(doc, 'M32 19l5.2 8.2h-3.2V44h-4V27.2h-3.2z M26.3 31.5L17 27v4.2l9.3 6.3z M26.3 39l-7.3-3.6v3.8l7.3 4.8z M37.7 31.5L47 27v4.2l-9.3 6.3z M37.7 39l7.3-3.6v3.8L37.7 44z'),
  ] }],
  ['SURVIVOR', { title: '绝境求生', tier: 1, draw: doc => [
    path(doc, 'M32 45C20.5 36.2 18 31 18 26.8a7 7 0 0 1 14-2.6 7 7 0 0 1 14 2.6c0 4.2-2.5 9.4-14 18.2z'),
    path(doc, 'M19.5 31.5h7l2.3-4.6 4 9.6 2.4-5h9.3', { ...OUTLINE, stroke: '#000', 'stroke-opacity': .62, 'stroke-width': 2, 'stroke-linejoin': 'round' }),
  ] }],
]);

function earned(medals) {
  return Object.entries(medals ?? {}).filter(([name, count]) =>
    MEDALS.has(name) && Number.isSafeInteger(count) && count > 0);
}

export function medalCount(medals) {
  return earned(medals).reduce((sum, [, count]) => sum + count, 0);
}

export function medalList(doc, medals) {
  const list = el('div', { doc, className: 'e-medals' });
  const entries = earned(medals);
  // Stable sort keeps the first award first when both tier and count match.
  entries.sort(([a, n], [b, m]) => MEDALS.get(b).tier - MEDALS.get(a).tier || m - n);
  for (const [name, count] of entries) {
    const medal = MEDALS.get(name);
    list.append(el('div', { doc, className: 'em', title: medal.title },
      medalIcon(doc, medal), el('b', { doc, text: '×' + count })));
  }
  if (!entries.length) list.append(el('span', { doc, className: 'none', text: '本局无勋章' }));
  return list;
}
