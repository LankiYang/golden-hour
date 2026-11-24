#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = resolve(repoRoot, '..');
const mapRoot = resolve(workspaceRoot, 'cs2-web/artifacts/performance-maps/maps-v1/de_dust2');
const navPath = resolve(mapRoot, 'compiled/nav.json');
const mapPath = resolve(mapRoot, 'compiled/map.json');
const readyPath = resolve(mapRoot, 'READY.json');
const outputPath = resolve(repoRoot, '.local/dust2/terrain-topdown.svg');

const navBytes = readFileSync(navPath);
const mapBytes = readFileSync(mapPath);
const ready = JSON.parse(readFileSync(readyPath, 'utf8'));
const navHash = createHash('sha256').update(navBytes).digest('hex');
const mapHash = createHash('sha256').update(mapBytes).digest('hex');
if (ready.gameplayHashes['nav.json'] !== navHash || ready.gameplayHashes['map.json'] !== mapHash) {
  throw new Error('Dust II navigation or map data does not match READY.json');
}

const nav = Object.values(JSON.parse(navBytes));
const map = JSON.parse(mapBytes);
if (nav.length !== 2242 || map.id !== 'de_dust2') throw new Error('Unexpected Dust II source data');

const bands = [
  { max: -2, color: '#58747a', label: 'below -2 m' },
  { max: -1, color: '#718b84', label: '-2 to -1 m' },
  { max: 0, color: '#91a889', label: '-1 to 0 m' },
  { max: 1, color: '#b6b88d', label: '0 to 1 m' },
  { max: 2, color: '#cfb17f', label: '1 to 2 m' },
  { max: 3, color: '#c58d68', label: '2 to 3 m' },
  { max: Infinity, color: '#9b6559', label: 'above 3 m' },
];
const bandFor = y => bands.findIndex(band => y < band.max);
const counts = bands.map(() => 0);
const corners = nav.flatMap(area => area.corners);
const bounds = {
  minX: Math.min(...corners.map(point => point[0])),
  maxX: Math.max(...corners.map(point => point[0])),
  minZ: Math.min(...corners.map(point => point[2])),
  maxZ: Math.max(...corners.map(point => point[2])),
  minY: Math.min(...corners.map(point => point[1])),
  maxY: Math.max(...corners.map(point => point[1])),
};

const width = 1680;
const height = 1450;
const plot = { x: 92, y: 180, w: 1110, h: 1160 };
const scale = Math.min(plot.w / (bounds.maxX - bounds.minX), plot.h / (bounds.maxZ - bounds.minZ));
const mapW = (bounds.maxX - bounds.minX) * scale;
const mapH = (bounds.maxZ - bounds.minZ) * scale;
const origin = {
  x: plot.x + (plot.w - mapW) / 2,
  y: plot.y + (plot.h - mapH) / 2,
};
const project = (x, z) => [origin.x + (x - bounds.minX) * scale, origin.y + (z - bounds.minZ) * scale];
const num = value => Number(value.toFixed(2));
const pathFor = area => area.corners.map((point, index) => {
  const [x, y] = project(point[0], point[2]);
  return `${index ? 'L' : 'M'}${num(x)} ${num(y)}`;
}).join(' ') + ' Z';

const polygons = [...nav].sort((a, b) => a.y - b.y).map(area => {
  const band = bandFor(area.y);
  counts[band]++;
  return `<path d="${pathFor(area)}" fill="${bands[band].color}" fill-opacity=".78"/>`;
}).join('\n');

const boundaryLines = [];
const stepLines = [];
const byId = new Map(nav.map(area => [area.id, area]));
for (const area of nav) {
  const portalByEdge = new Map(area.portals.map(portal => [portal.edge, portal]));
  for (let edge = 0; edge < area.corners.length; edge++) {
    const a = area.corners[edge];
    const b = area.corners[(edge + 1) % area.corners.length];
    const portal = portalByEdge.get(edge);
    if (!portal) {
      const [ax, ay] = project(a[0], a[2]);
      const [bx, by] = project(b[0], b[2]);
      boundaryLines.push(`M${num(ax)} ${num(ay)} L${num(bx)} ${num(by)}`);
      continue;
    }
    if (area.id >= portal.to) continue;
    const next = byId.get(portal.to);
    if (!next || Math.abs(next.y - area.y) < 0.45) continue;
    const [ax, ay] = project(portal.a[0], portal.a[2]);
    const [bx, by] = project(portal.b[0], portal.b[2]);
    stepLines.push(`M${num(ax)} ${num(ay)} L${num(bx)} ${num(by)}`);
  }
}

const grid = [];
const gridStartX = Math.ceil(bounds.minX / 10) * 10;
const gridStartZ = Math.ceil(bounds.minZ / 10) * 10;
for (let x = gridStartX; x <= bounds.maxX; x += 10) {
  const [px] = project(x, bounds.minZ);
  grid.push(`<line x1="${num(px)}" y1="${num(origin.y)}" x2="${num(px)}" y2="${num(origin.y + mapH)}"/>`);
  grid.push(`<text x="${num(px)}" y="${num(origin.y + mapH + 19)}" text-anchor="middle">${x}</text>`);
}
for (let z = gridStartZ; z <= bounds.maxZ; z += 10) {
  const [, py] = project(bounds.minX, z);
  grid.push(`<line x1="${num(origin.x)}" y1="${num(py)}" x2="${num(origin.x + mapW)}" y2="${num(py)}"/>`);
  grid.push(`<text x="${num(origin.x - 13)}" y="${num(py + 4)}" text-anchor="end">${z}</text>`);
}

const markers = [];
for (const side of ['T', 'CT']) {
  const spawns = map.spawns[side];
  for (const spawn of spawns) {
    const [x, y] = project(spawn.x, spawn.z);
    markers.push(`<circle cx="${num(x)}" cy="${num(y)}" r="3.2" fill="${side === 'T' ? '#cf7446' : '#527e98'}" fill-opacity=".8"/>`);
  }
  const center = spawns.reduce((sum, spawn) => ({ x: sum.x + spawn.x, z: sum.z + spawn.z }), { x: 0, z: 0 });
  const [x, y] = project(center.x / spawns.length, center.z / spawns.length);
  markers.push(`<text x="${num(x)}" y="${num(y - 17)}" class="map-label">${side} SPAWN</text>`);
}
for (const siteName of ['A', 'B']) {
  const site = map.sites[siteName];
  const [x, y] = project(site.x, site.z);
  markers.push(`<circle cx="${num(x)}" cy="${num(y)}" r="9" fill="#f6f2e9" stroke="#202725" stroke-width="2"/>`);
  markers.push(`<text x="${num(x)}" y="${num(y + 4)}" text-anchor="middle" class="site-letter">${siteName}</text>`);
}

const legend = bands.map((band, index) => {
  const y = 443 + index * 37;
  return `<rect x="1272" y="${y - 15}" width="20" height="20" rx="3" fill="${band.color}"/><text x="1304" y="${y}">${band.label}</text><text x="1580" y="${y}" text-anchor="end" class="count">${counts[index]} areas</text>`;
}).join('\n');
const scaleLength = 20 * scale;
const scaleX = origin.x + 22;
const scaleY = origin.y + mapH - 24;
const centerHigh = Math.max(...nav.map(area => area.y));
const centerLow = Math.min(...nav.map(area => area.y));
const vertexHigh = Math.max(...corners.map(point => point[1]));
const vertexLow = Math.min(...corners.map(point => point[1]));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
<title id="title">Dust II 原始地形导航面俯视图</title>
<desc id="desc">从 CS2 Dust II 原始导航数据绘制的 2,242 个可行走多边形，保留平面坐标和高度。按标高着色，A/B 与 T/CT 标记仅作定位。</desc>
<defs><clipPath id="plot-clip"><rect x="${num(origin.x)}" y="${num(origin.y)}" width="${num(mapW)}" height="${num(mapH)}"/></clipPath></defs>
<rect width="100%" height="100%" fill="#f6f2e9"/>
<rect width="100%" height="8" fill="#487c75"/>
<text x="94" y="48" class="eyebrow">GOLDEN HOUR / MAP REFERENCE</text>
<text x="92" y="105" class="title">Dust II 地形俯视图</text>
<text x="94" y="140" class="subtitle">CS2 原始导航地表 · 正投影 · 标高按米显示</text>
<text x="1198" y="105" text-anchor="end" class="meta">de_dust2  /  1:1 SOURCE COORDINATES</text>
<rect x="${num(origin.x)}" y="${num(origin.y)}" width="${num(mapW)}" height="${num(mapH)}" fill="#e7e1d5" stroke="#85877d" stroke-width="1"/>
<g class="grid" clip-path="url(#plot-clip)">${grid.filter(x => x.startsWith('<line')).join('\n')}</g>
<g clip-path="url(#plot-clip)">${polygons}</g>
<path d="${boundaryLines.join(' ')}" class="boundary" clip-path="url(#plot-clip)"/>
<path d="${stepLines.join(' ')}" class="steps" clip-path="url(#plot-clip)"/>
<g class="coordinates">${grid.filter(x => x.startsWith('<text')).join('\n')}</g>
<g>${markers.join('\n')}</g>
<g transform="translate(${num(origin.x + mapW - 54)} ${num(origin.y + 45)})">
  <path d="M0 28 L0 0 M0 0 L-7 11 M0 0 L7 11" fill="none" stroke="#26312d" stroke-width="2"/>
  <text x="0" y="-8" text-anchor="middle" class="north">N</text>
</g>
<path d="M${num(scaleX)} ${num(scaleY)} h${num(scaleLength)}" stroke="#202725" stroke-width="4"/>
<path d="M${num(scaleX)} ${num(scaleY - 5)} v10 M${num(scaleX + scaleLength)} ${num(scaleY - 5)} v10" stroke="#202725" stroke-width="2"/>
<text x="${num(scaleX + scaleLength / 2)}" y="${num(scaleY - 10)}" text-anchor="middle" class="scale-label">20 m</text>
<text x="1272" y="205" class="section">高度分带</text>
<text x="1272" y="233" class="note">按导航面中心高度着色</text>
${legend}
<line x1="1272" y1="730" x2="1582" y2="730" stroke="#cbc5b8"/>
<text x="1272" y="770" class="section">原始范围</text>
<text x="1272" y="805" class="body">X ${bounds.minX.toFixed(1)} 至 ${bounds.maxX.toFixed(1)} m</text>
<text x="1272" y="833" class="body">Z ${bounds.minZ.toFixed(1)} 至 ${bounds.maxZ.toFixed(1)} m</text>
<text x="1272" y="861" class="body">面中心高差 ${(centerHigh - centerLow).toFixed(2)} m</text>
<text x="1272" y="889" class="body">${nav.length.toLocaleString('en-US')} 原始导航多边形</text>
<text x="1272" y="917" class="note">顶点范围 ${vertexLow.toFixed(2)} 至 ${vertexHigh.toFixed(2)} m</text>
<line x1="1272" y1="928" x2="1582" y2="928" stroke="#cbc5b8"/>
<text x="1272" y="970" class="section">图例</text>
<circle cx="1282" cy="1007" r="6" fill="#cf7446"/><text x="1300" y="1012" class="body">T 出生候选</text>
<circle cx="1282" cy="1043" r="6" fill="#527e98"/><text x="1300" y="1048" class="body">CT 出生候选</text>
<circle cx="1282" cy="1079" r="7" fill="#f6f2e9" stroke="#202725" stroke-width="2"/><text x="1300" y="1084" class="body">A/B 安放点</text>
<path d="M1272 1120 h26" class="steps"/><text x="1308" y="1125" class="body">高差连接边</text>
<path d="M1272 1156 h26" class="boundary"/><text x="1308" y="1161" class="body">导航边界</text>
<line x1="1272" y1="1200" x2="1582" y2="1200" stroke="#cbc5b8"/>
<text x="1272" y="1240" class="section">说明</text>
<text x="1272" y="1273" class="note">只绘制原始可行走导航面；</text>
<text x="1272" y="1297" class="note">墙体、屋顶和不可走装饰未绘制。</text>
<text x="1272" y="1321" class="note">层叠空间在俯视投影中会重合。</text>
<text x="92" y="1410" class="footer">SOURCE: CS2 build ${map.sourceBuild} · READY hashes verified · Coordinate grid in meters · North is -Z</text>
<style>
text{font-family:Arial,"PingFang SC","Hiragino Sans GB",sans-serif;fill:#242b28;letter-spacing:0}
.eyebrow{font-size:12px;font-weight:700;fill:#487c75}
.title{font-size:40px;font-weight:700}
.subtitle,.meta{font-size:16px;fill:#65706a}
.meta{font-size:12px;font-weight:700}
.grid line{stroke:#65706a;stroke-opacity:.17;stroke-width:.55}
.coordinates{font-size:11px;fill:#72786e}
.boundary{fill:none;stroke:#303733;stroke-opacity:.65;stroke-width:.85;stroke-linecap:round;stroke-linejoin:round}
.steps{fill:none;stroke:#fff9ed;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.map-label{font-size:11px;font-weight:700;fill:#202725;paint-order:stroke;stroke:#f6f2e9;stroke-width:3px}
.site-letter{font-size:11px;font-weight:700;fill:#202725}
.north{font-size:13px;font-weight:700}
.scale-label{font-size:11px;font-weight:700}
.section{font-size:16px;font-weight:700}
.note{font-size:12px;fill:#69716a}
.body{font-size:14px}
.count{font-size:11px;fill:#73786f}
.footer{font-size:11px;fill:#788078}
</style>
</svg>`;

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, svg);
console.log(`Wrote ${outputPath}`);
console.log(`Verified nav ${navHash} and map ${mapHash}; ${nav.length} areas, center height ${(centerHigh - centerLow).toFixed(2)} m, vertex range ${(vertexHigh - vertexLow).toFixed(2)} m`);
