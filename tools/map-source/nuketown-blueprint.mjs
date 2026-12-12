// 用 nuketown-plan.mjs 的测量值画一张矢量平面蓝图（不依赖任何外部图片）。
// 用法：node tools/map-source/nuketown-blueprint.mjs [输出路径]
import fs from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { BOUNDARY, HOUSES, VEHICLES, SHEDS, FENCES, STREET, NUKETOWN_BOUNDS as B } from './nuketown-plan.mjs';

const S = 20, PAD = 20;
const W = Math.round((B.maxX - B.minX) * S) + PAD * 2, H = Math.round((B.maxZ - B.minZ) * S) + PAD * 2;
const X = (x) => (x - B.minX) * S + PAD, Z = (z) => (z - B.minZ) * S + PAD;
const local = (h, lx, lz) => [h.cx + lx * Math.cos(h.ry) + lz * Math.sin(h.ry), h.cz - lx * Math.sin(h.ry) + lz * Math.cos(h.ry)];
const poly = (g, pts, fill, stroke, lw = 1.5) => {
  g.beginPath(); pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z)))); g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
};
const rect = (g, c, r, fill, stroke, lw) => poly(g, [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]].map(([x, z]) => local(c, x, z)), fill, stroke, lw);
const orect = (g, o, w, d, fill, stroke, lw) => poly(g, [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => local(o, x, z)), fill, stroke, lw);

export function drawBlueprint(background = null) {
  const c = createCanvas(W, H), g = c.getContext('2d');
  if (background) g.drawImage(background, X(-1010 / 20), Z(-1080 / 20));
  g.fillStyle = background ? 'rgba(8,10,14,0.55)' : '#0b0e13'; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 1; g.fillStyle = 'rgba(255,255,255,0.55)'; g.font = '11px sans-serif';
  for (let x = Math.ceil(B.minX / 5) * 5; x <= B.maxX; x += 5) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), H); g.stroke(); g.fillText(`${x}m`, X(x) + 2, 11); }
  for (let z = Math.ceil(B.minZ / 5) * 5; z <= B.maxZ; z += 5) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(W, Z(z)); g.stroke(); g.fillText(`${z}m`, 2, Z(z) - 2); }
  // street
  g.fillStyle = 'rgba(120,120,130,0.35)'; g.beginPath(); g.arc(X(STREET.bulb.x), Z(STREET.bulb.z), STREET.bulb.r * S, 0, Math.PI * 2); g.fill();
  g.fillRect(X(STREET.exit.x0), Z(STREET.exit.z0), (STREET.exit.x1 - STREET.exit.x0) * S, (STREET.exit.z1 - STREET.exit.z0) * S);
  poly(g, BOUNDARY, 'rgba(40,60,40,0.25)', '#ffffff', 2.5);
  for (const h of Object.values(HOUSES)) {
    rect(g, h, h.deck, 'rgba(160,120,70,0.45)', '#c9a070');
    rect(g, h, h.body, 'rgba(70,74,84,0.92)', '#e8e8e8', 2);
    rect(g, h, h.garage, 'rgba(90,94,104,0.92)', '#e8e8e8', 2);
    for (const s of h.stoops) rect(g, h, s, 'rgba(200,200,210,0.6)', '#e8e8e8', 1);
    const [fx, fz] = local(h, h.body.x1 + 0.6, 0); g.fillStyle = '#ffd24a'; g.beginPath(); g.arc(X(fx), Z(fz), 4, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = '13px sans-serif'; const [tx, tz] = local(h, -1.6, 0); g.fillText(h.name, X(tx) - 22, Z(tz) + 4);
  }
  for (const v of VEHICLES) orect(g, v, v.len, v.wid, v.kind === 'schoolbus' ? 'rgba(245,196,40,0.9)' : 'rgba(200,205,215,0.9)', '#fff', 1.5);
  for (const s of SHEDS) orect(g, s, s.w, s.d, 'rgba(150,110,70,0.85)', '#f0d0a0', 1);
  g.strokeStyle = '#ff9a4a'; g.lineWidth = 3;
  for (const [a, b] of FENCES) { g.beginPath(); g.moveTo(X(a[0]), Z(a[1])); g.lineTo(X(b[0]), Z(b[1])); g.stroke(); }
  g.fillStyle = '#fff'; g.font = '16px sans-serif'; g.fillText('Nuketown 结构蓝图（20 px/m，网格 5 m；x 向东，z 向南）', PAD + 6, H - 10);
  return c;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] || 'docs/design/nuketown/plan.png';
  fs.writeFileSync(out, drawBlueprint().toBuffer('image/png'));
  console.log('wrote', out, W, H);
}
