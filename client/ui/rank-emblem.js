const METALS = [
  ['#e2a56c', '#b9773f', '#f0c08a', '#7a4a22'],
  ['#f4f8fa', '#aab4bc', '#ffffff', '#69727a'],
  ['#fff0b0', '#e2a52c', '#fff6cf', '#9a6410'],
  ['#fff1d6', '#ff9a3a', '#ffe0a8', '#c2410c'],
];
let nextPaintId = 0;

export function svgNode(doc, tag, attrs = {}) {
  const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

// Keep the two gradients inside each SVG. A rank change or a removed medal
// must leave every other badge's paint references intact.
export function medalPaint(doc, svg, tier) {
  const id = 'gh-award-' + ++nextPaintId;
  const defs = svgNode(doc, 'defs');
  const metal = svgNode(doc, 'linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 1 });
  const plate = svgNode(doc, 'radialGradient', { id: id + '-plate', cx: '.5', cy: '.36', r: '.75' });
  const colors = METALS[tier - 1];
  for (const [i, offset] of ['0', '.38', '.56', '1'].entries()) {
    metal.append(svgNode(doc, 'stop', { offset, 'stop-color': colors[i] }));
  }
  plate.append(
    svgNode(doc, 'stop', { offset: 0, 'stop-color': '#3a2a1c' }),
    svgNode(doc, 'stop', { offset: 1, 'stop-color': '#0d0907' }),
  );
  defs.append(metal, plate);
  svg.append(defs);
  return { metal: `url(#${id})`, plate: `url(#${id}-plate)` };
}

export function rankEmblem(doc, rank) {
  const level = Math.max(1, Math.min(55, Math.floor(rank) || 1));
  // Each title spans five diamonds. Three titles complete a metal tier.
  const title = Math.floor((level - 1) / 5);
  const tier = 1 + Math.floor(title / 3);
  const chevrons = 1 + title % 3;
  const diamonds = 1 + (level - 1) % 5;
  const svg = svgNode(doc, 'svg', {
    class: 'rank-svg', viewBox: '0 0 48 48', width: 48, height: 48, 'aria-hidden': true,
  });
  const { metal, plate } = medalPaint(doc, svg, tier);
  const path = (d, fill) => svgNode(doc, 'path', fill ? { d, fill } : { d });
  if (tier >= 3) svg.append(path('M1 17l6-3v20l-6-3z M47 17l-6-3v20l6-3z', metal));
  if (tier === 4) svg.append(path('M17 4.5l3 2.5 4-5 4 5 3-2.5-1 5.5H18z', metal));
  const marks = svgNode(doc, 'g', { fill: metal });
  svg.append(
    path('M24 3.5l17 6.5v15c0 9-6.6 15.8-17 19.8C13.6 40.8 7 34 7 25V10z', metal),
    path('M24 6.7l14 5.4v12.9c0 7.3-5.3 13-14 16.5-8.7-3.5-14-9.2-14-16.5V12.1z', plate),
    marks,
  );

  const top = 15.5 - (chevrons - 1) * 3.1 + (tier > 1 ? 1.5 : 0);
  for (let i = 0; i < chevrons; i++) {
    const y = top + i * 6.2;
    marks.append(path(`M13.5 ${(y + 6.5).toFixed(1)}L24 ${y.toFixed(1)}l10.5 6.5v4.2L24 ${(y + 4.2).toFixed(1)}l-10.5 6.5z`));
  }
  const y = top + chevrons * 6.2 + 6.4 - 1.7;
  for (let i = 0; i < diamonds; i++) {
    const x = 24 + (i - (diamonds - 1) / 2) * 4.4;
    marks.append(path(`M${x.toFixed(1)} ${y.toFixed(1)}l1.7 1.7-1.7 1.7-1.7-1.7z`));
  }
  return svg;
}
