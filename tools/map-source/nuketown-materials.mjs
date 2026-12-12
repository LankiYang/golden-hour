// Nuketown-grade CC0 material library.
// Reuses the Poly Haven CC0 PBR sets already vendored for the terminal map and adds
// procedural canvas surfaces (lap siding, asphalt shingles, desert lawn, plank fences,
// brick, carpet, tile, signage). Everything is original geometry + CC0/procedural
// textures; no game rips.

import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import sharp from 'sharp';
import * as THREE from 'three';

const TEX_DIR = path.resolve(import.meta.dirname, 'terminal-textures');

try { GlobalFonts.registerFromPath('/System/Library/Fonts/Helvetica.ttc', 'GH-Sans'); } catch {}
const FONT = GlobalFonts.has('GH-Sans') ? '"GH-Sans", "Helvetica Neue", sans-serif' : 'sans-serif';

async function loadPbrTexture(filename, { srgb = true, tint = null, brightness = 1.0, saturation = 1.0 } = {}) {
  const raw = await fs.readFile(path.join(TEX_DIR, filename));
  let pipe = sharp(raw);
  if (brightness !== 1.0 || saturation !== 1.0) pipe = pipe.modulate({ brightness, saturation });
  if (tint) pipe = pipe.tint(tint);
  const pngBuf = await pipe.png().toBuffer();
  const img = await loadImage(pngBuf);
  const canvas = createCanvas(img.width, img.height);
  canvas.getContext('2d').drawImage(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.name = filename.replace(/\.webp$/, '');
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeCanvasTex(name, w, h, draw) {
  const canvas = createCanvas(w, h);
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.name = name;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const rgb = (c, k = 0) => `rgb(${Math.max(0, Math.min(255, Math.round(c[0] + k)))},${Math.max(0, Math.min(255, Math.round(c[1] + k)))},${Math.max(0, Math.min(255, Math.round(c[2] + k)))})`;

function speckle(ctx, w, h, count, rnd, colors, alphaMax = 0.12, size = 2) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
    ctx.globalAlpha = 0.03 + rnd() * alphaMax;
    const s = 1 + rnd() * size;
    ctx.fillRect(rnd() * w, rnd() * h, s, s);
  }
  ctx.globalAlpha = 1;
}

// Painted horizontal lap siding (10 boards per 1.4 m tile).
function makeSidingTex(base, seed) {
  return makeCanvasTex('nuke-siding', 512, 512, (ctx, w, h) => {
    const rnd = rng(seed);
    const boards = 10, bh = h / boards;
    for (let b = 0; b < boards; b++) {
      const y0 = b * bh, tone = (rnd() - 0.5) * 9;
      const g = ctx.createLinearGradient(0, y0, 0, y0 + bh);
      g.addColorStop(0, rgb(base, tone + 12));
      g.addColorStop(0.82, rgb(base, tone - 6));
      g.addColorStop(1, rgb(base, tone - 22));
      ctx.fillStyle = g;
      ctx.fillRect(0, y0, w, bh + 1);
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fillRect(0, y0 + bh - 4, w, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.fillRect(0, y0, w, 2);
      const jx = Math.floor(rnd() * w);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(jx, y0 + 2, 2, bh - 6);
    }
    for (let i = 0; i < 1500; i++) {
      ctx.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,1)' : 'rgba(255,255,255,1)';
      ctx.globalAlpha = 0.02 + rnd() * 0.05;
      ctx.fillRect(rnd() * w, rnd() * h, 1, 6 + rnd() * 26);
    }
    ctx.globalAlpha = 1;
    speckle(ctx, w, h, 900, rnd, ['#000000', '#ffffff'], 0.06, 2);
  });
}

// Asphalt roof shingles (8 rows x 6 tabs per 2 m tile).
function makeShingleTex(seed) {
  return makeCanvasTex('nuke-shingles', 512, 512, (ctx, w, h) => {
    const rnd = rng(seed);
    ctx.fillStyle = '#5f5850';
    ctx.fillRect(0, 0, w, h);
    const rows = 8, rh = h / rows, tabs = 6, tw = w / tabs;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * tw * 0.5;
      for (let t = -1; t < tabs; t++) {
        const k = (rnd() - 0.5) * 30;
        ctx.fillStyle = rgb([104 + k, 96 + k, 88 + k]);
        ctx.fillRect(t * tw + off + 1, r * rh, tw - 2, rh);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.fillRect(0, r * rh + rh - 5, w, 5);
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(0, r * rh, w, 2);
    }
    speckle(ctx, w, h, 9000, rnd, ['#000000', '#ffffff', '#8a7f72'], 0.16, 2);
  });
}

// Sun-baked desert lawn (4 m tile).
function makeGrassTex(seed) {
  return makeCanvasTex('nuke-grass', 1024, 1024, (ctx, w, h) => {
    const rnd = rng(seed);
    ctx.fillStyle = '#7d8f4c';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) {
      const x = rnd() * w, y = rnd() * h, r = 60 + rnd() * 170;
      const dry = rnd() < 0.4;
      for (const [ox, oy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, dry ? 'rgba(170,156,92,0.22)' : 'rgba(86,116,48,0.24)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
    const tones = ['#4f6b2c', '#6d8c3a', '#8aa04e', '#a8a35c', '#3f5a26', '#93a858'];
    ctx.lineCap = 'round';
    for (let i = 0; i < 46000; i++) {
      const x = rnd() * w, y = rnd() * h, a = rnd() * Math.PI, l = 3 + rnd() * 7;
      ctx.strokeStyle = tones[Math.floor(rnd() * tones.length)];
      ctx.globalAlpha = 0.28 + rnd() * 0.4;
      ctx.lineWidth = 1 + rnd();
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
}

// Painted / weathered vertical planks (8 planks per 1.44 m tile).
function makePlankTex(base, seed, { vertical = true, gap = 0.5 } = {}) {
  return makeCanvasTex('nuke-planks', 512, 512, (ctx, w, h) => {
    const rnd = rng(seed);
    const planks = 8, pw = w / planks;
    if (!vertical) { ctx.translate(w, 0); ctx.rotate(Math.PI / 2); }
    for (let p = 0; p < planks; p++) {
      const x0 = p * pw, tone = (rnd() - 0.5) * 22;
      ctx.fillStyle = rgb(base, tone);
      ctx.fillRect(x0, 0, pw + 1, h);
      for (let i = 0; i < 26; i++) {
        ctx.fillStyle = rnd() < 0.6 ? 'rgba(0,0,0,1)' : 'rgba(255,255,255,1)';
        ctx.globalAlpha = 0.03 + rnd() * 0.07;
        ctx.fillRect(x0 + rnd() * pw, 0, 1 + rnd(), h);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = `rgba(0,0,0,${gap})`;
      ctx.fillRect(x0 + pw - 3, 0, 3, h);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x0, 0, 2, h);
      ctx.fillStyle = 'rgba(30,26,22,0.55)';
      for (const ny of [26, 486]) {
        ctx.beginPath();
        ctx.arc(x0 + pw * 0.5, ny, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    speckle(ctx, w, h, 1200, rnd, ['#000000', '#ffffff'], 0.07, 2);
  });
}

function makeBrickTex(seed) {
  return makeCanvasTex('nuke-brick', 512, 512, (ctx, w, h) => {
    const rnd = rng(seed);
    ctx.fillStyle = '#b3a999';
    ctx.fillRect(0, 0, w, h);
    const rows = 16, rh = h / rows, cols = 6, bw = w / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * bw * 0.5;
      for (let c = -1; c < cols; c++) {
        const k = (rnd() - 0.5) * 34;
        ctx.fillStyle = rgb([158 + k, 78 + k * 0.6, 56 + k * 0.5]);
        ctx.fillRect(c * bw + off + 2, r * rh + 2, bw - 4, rh - 4);
      }
    }
    speckle(ctx, w, h, 5000, rnd, ['#000000', '#ffffff'], 0.12, 2);
  });
}

// Wind-rippled desert sand (14 m tile) with scattered pebbles.
function makeSandTex(seed) {
  return makeCanvasTex('nuke-sand', 1024, 1024, (ctx, w, h) => {
    const rnd = rng(seed);
    ctx.fillStyle = '#bda57e';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 46; i++) {
      const x = rnd() * w, y = rnd() * h, r = 90 + rnd() * 220;
      const dark = rnd() < 0.5;
      for (const [ox, oy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, dark ? 'rgba(150,124,88,0.10)' : 'rgba(210,190,152,0.11)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
    ctx.lineCap = 'round';
    for (let i = 0; i < 150; i++) {
      const y0 = rnd() * h, amp = 4 + rnd() * 10, ph = rnd() * 6.28, len = 120 + rnd() * 520;
      const x0 = rnd() * w - len / 2;
      ctx.strokeStyle = rnd() < 0.5 ? 'rgba(120,96,64,0.16)' : 'rgba(232,214,176,0.16)';
      ctx.lineWidth = 1 + rnd() * 2.5;
      for (const ox of [0, w, -w]) {
        ctx.beginPath();
        for (let x = 0; x <= len; x += 12) {
          const y = y0 + Math.sin((x / len) * 9 + ph) * amp;
          if (x === 0) ctx.moveTo(x0 + ox + x, y); else ctx.lineTo(x0 + ox + x, y);
        }
        ctx.stroke();
      }
    }
    speckle(ctx, w, h, 5200, rnd, ['#6f5a3c', '#e6d3ad', '#8d7652'], 0.34, 3);
  });
}

function makeCarpetTex(base, seed) {
  return makeCanvasTex('nuke-carpet', 256, 256, (ctx, w, h) => {
    const rnd = rng(seed);
    ctx.fillStyle = rgb(base);
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 9000, rnd, ['#000000', '#ffffff'], 0.14, 2);
  });
}

function makeTileTex() {
  return makeCanvasTex('nuke-tile', 512, 512, (ctx, w, h) => {
    const n = 4, s = w / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        ctx.fillStyle = (x + y) % 2 ? '#b9c6c9' : '#ece7da';
        ctx.fillRect(x * s, y * s, s, s);
        ctx.strokeStyle = 'rgba(70,70,70,0.55)';
        ctx.lineWidth = 3;
        ctx.strokeRect(x * s + 1.5, y * s + 1.5, s - 3, s - 3);
      }
    }
  });
}

function makeSignTex() {
  return makeCanvasTex('nuke-sign', 1024, 512, (ctx, w, h) => {
    ctx.fillStyle = '#efe6d0';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#9a2a1f';
    ctx.lineWidth = 18;
    ctx.strokeRect(20, 20, w - 40, h - 40);
    ctx.fillStyle = '#9a2a1f';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 58px ${FONT}`;
    ctx.fillText('WELCOME  TO', w / 2, 104);
    ctx.fillStyle = '#22303a';
    ctx.font = `800 170px ${FONT}`;
    ctx.fillText('NUKETOWN', w / 2, 250);
    ctx.fillStyle = '#9a2a1f';
    ctx.font = `600 54px ${FONT}`;
    ctx.fillText('POPULATION  0', w / 2, 398);
    const rnd = rng(77);
    speckle(ctx, w, h, 2500, rnd, ['#000000', '#ffffff'], 0.08, 3);
  });
}

// Roadside warning board: sun-bleached paint, hazard stripe, original wording.
function makeBillboardTex() {
  return makeCanvasTex('nuke-billboard', 512, 240, (ctx, w, h) => {
    ctx.fillStyle = '#e9dfc4';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#b5361f';
    ctx.fillRect(0, 0, w, 14);
    ctx.fillRect(0, h - 44, w, 44);
    ctx.fillStyle = '#1d1a17';
    for (let x = -40; x < w + 40; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + 18, h);
      ctx.lineTo(x + 62, h - 44);
      ctx.lineTo(x + 44, h - 44);
      ctx.closePath();
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#b5361f';
    ctx.font = `800 44px ${FONT}`;
    ctx.fillText('RESTRICTED  AREA', w / 2, 52);
    ctx.fillStyle = '#22303a';
    ctx.font = `700 30px ${FONT}`;
    ctx.fillText('NUCLEAR  TEST  RANGE', w / 2, 104);
    ctx.font = `600 22px ${FONT}`;
    ctx.fillText('NO ENTRY BEYOND THIS POINT', w / 2, 146);
    const rnd = rng(78);
    speckle(ctx, w, h, 1400, rnd, ['#000000', '#ffffff'], 0.09, 3);
  });
}

// 2x2 atlas of original framed paintings: desert dusk, abstract blocks, still life, lake.
function makeArtTex() {
  return makeCanvasTex('nuke-art', 512, 512, (ctx, w, h) => {
    const rnd = rng(97);
    const q = w / 2;
    { // desert mesa at dusk (top-left)
      const x = 0, y = 0;
      const g = ctx.createLinearGradient(0, y, 0, y + q);
      g.addColorStop(0, '#3b4f7a'); g.addColorStop(0.55, '#e58a4a'); g.addColorStop(1, '#f6d08a');
      ctx.fillStyle = g; ctx.fillRect(x, y, q, q);
      ctx.fillStyle = '#fff3c4'; ctx.beginPath(); ctx.arc(x + q * 0.66, y + q * 0.6, q * 0.09, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6b3f2a';
      ctx.beginPath(); ctx.moveTo(x, y + q * 0.72); ctx.lineTo(x + q * 0.18, y + q * 0.58); ctx.lineTo(x + q * 0.46, y + q * 0.58);
      ctx.lineTo(x + q * 0.56, y + q * 0.7); ctx.lineTo(x + q, y + q * 0.7); ctx.lineTo(x + q, y + q); ctx.lineTo(x, y + q); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#4a2c20';
      ctx.beginPath(); ctx.moveTo(x, y + q * 0.86); ctx.lineTo(x + q * 0.3, y + q * 0.8); ctx.lineTo(x + q * 0.62, y + q * 0.88);
      ctx.lineTo(x + q, y + q * 0.82); ctx.lineTo(x + q, y + q); ctx.lineTo(x, y + q); ctx.closePath(); ctx.fill();
    }
    { // abstract warm blocks (top-right)
      const x = q, y = 0;
      ctx.fillStyle = '#e9dfc9'; ctx.fillRect(x, y, q, q);
      for (const [c, bx, by, bw, bh] of [['#b5563f', 0.08, 0.1, 0.42, 0.5], ['#e0a43a', 0.52, 0.08, 0.36, 0.3], ['#2f6f73', 0.2, 0.56, 0.5, 0.34], ['#7a2f2a', 0.7, 0.46, 0.2, 0.42]]) {
        ctx.fillStyle = c; ctx.fillRect(x + bx * q, y + by * q, bw * q, bh * q);
      }
    }
    { // still life (bottom-left)
      const x = 0, y = q;
      ctx.fillStyle = '#d9cdb4'; ctx.fillRect(x, y, q, q);
      ctx.fillStyle = '#8a5a3c'; ctx.fillRect(x, y + q * 0.7, q, q * 0.3);
      ctx.fillStyle = '#2f5f7a'; ctx.beginPath(); ctx.ellipse(x + q * 0.36, y + q * 0.5, q * 0.13, q * 0.2, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#c8452f'; ctx.beginPath(); ctx.arc(x + q * 0.62, y + q * 0.66, q * 0.09, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e0a43a'; ctx.beginPath(); ctx.arc(x + q * 0.76, y + q * 0.68, q * 0.075, 0, Math.PI * 2); ctx.fill();
    }
    { // mountain lake (bottom-right)
      const x = q, y = q;
      const g = ctx.createLinearGradient(0, y, 0, y + q);
      g.addColorStop(0, '#8fb6d6'); g.addColorStop(0.5, '#d8e6ee'); g.addColorStop(1, '#6f97b4');
      ctx.fillStyle = g; ctx.fillRect(x, y, q, q);
      ctx.fillStyle = '#51687a';
      ctx.beginPath(); ctx.moveTo(x, y + q * 0.6); ctx.lineTo(x + q * 0.3, y + q * 0.3); ctx.lineTo(x + q * 0.55, y + q * 0.52);
      ctx.lineTo(x + q * 0.75, y + q * 0.36); ctx.lineTo(x + q, y + q * 0.62); ctx.lineTo(x + q, y + q); ctx.lineTo(x, y + q); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#3c5263';
      ctx.beginPath(); ctx.moveTo(x, y + q * 0.78); ctx.lineTo(x + q * 0.4, y + q * 0.66); ctx.lineTo(x + q, y + q * 0.8); ctx.lineTo(x + q, y + q); ctx.lineTo(x, y + q); ctx.closePath(); ctx.fill();
    }
    speckle(ctx, w, h, 4000, rnd, ['#000000', '#ffffff'], 0.08, 2);
  });
}

export async function createNuketownMaterials() {
  const [
    tarmacDiff, tarmacNor, tarmacRough,
    concDiff, concNor, concRough,
    wallDiff, wallNor, wallRough,
    metalDiff, metalNor, metalRough,
    woodDiff, woodNor, woodRough, floorDiff,
  ] = await Promise.all([
    loadPbrTexture('tarmac_diff.webp', { srgb: true, brightness: 1.02 }),
    loadPbrTexture('tarmac_nor.webp', { srgb: false }),
    loadPbrTexture('tarmac_rough.webp', { srgb: false }),
    loadPbrTexture('concrete_floor_diff.webp', { srgb: true, brightness: 1.2, saturation: 0.45 }),
    loadPbrTexture('concrete_floor_nor.webp', { srgb: false }),
    loadPbrTexture('concrete_floor_rough.webp', { srgb: false }),
    loadPbrTexture('wall_concrete_diff.webp', { srgb: true, brightness: 1.42, saturation: 0.4, tint: { r: 244, g: 234, b: 214 } }),
    loadPbrTexture('wall_concrete_nor.webp', { srgb: false }),
    loadPbrTexture('wall_concrete_rough.webp', { srgb: false }),
    loadPbrTexture('metal_plate_diff.webp', { srgb: true, brightness: 2.0, saturation: 0.25 }),
    loadPbrTexture('metal_plate_nor.webp', { srgb: false }),
    loadPbrTexture('metal_plate_rough.webp', { srgb: false }),
    loadPbrTexture('wood_diff.webp', { srgb: true, brightness: 1.12 }),
    loadPbrTexture('wood_nor.webp', { srgb: false }),
    loadPbrTexture('wood_rough.webp', { srgb: false }),
    loadPbrTexture('wood_diff.webp', { srgb: true, brightness: 1.85, saturation: 0.82 }),
  ]);

  const mat = (name, opts, { baked = true, tile = 2 } = {}) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: baked, ...opts });
    m.name = name;
    m.userData.tile = tile;
    return m;
  };

  const ns = v => new THREE.Vector2(v, v);
  const colorOnly = (name, color, roughness = 0.6, metalness = 0.04, baked = true) =>
    mat(name, { color, roughness, metalness }, { baked });

  // Upholstery and drapery: physically based cloth with sheen, the same extension the
  // hotel ships (KHR_materials_sheen), so fabric catches light at grazing angles.
  const softMat = (name, color, sheenColor, opts = {}) => {
    const mm = new THREE.MeshPhysicalMaterial({
      vertexColors: true, color, roughness: 0.92, metalness: 0.0,
      sheen: 1.0, sheenRoughness: 0.45, sheenColor: new THREE.Color(sheenColor), ...opts,
    });
    mm.name = name;
    mm.userData.tile = 2;
    return mm;
  };

  const lib = {
    asphalt: mat('nuke-asphalt', {
      map: tarmacDiff, normalMap: tarmacNor, normalScale: ns(0.55),
      roughnessMap: tarmacRough, roughness: 0.9, metalness: 0.04, color: 0xdedede,
    }, { tile: 4 }),
    sidewalk: mat('nuke-sidewalk', {
      map: concDiff, normalMap: concNor, normalScale: ns(0.3),
      roughnessMap: concRough, roughness: 0.86, metalness: 0.03, color: 0xe9e2d4,
    }, { tile: 3 }),
    concrete: mat('nuke-concrete', {
      map: concDiff, normalMap: concNor, normalScale: ns(0.3),
      roughnessMap: concRough, roughness: 0.82, metalness: 0.03, color: 0xcfc8bc,
    }, { tile: 3 }),
    grass: mat('nuke-grass', { map: makeGrassTex(11), roughness: 0.96, metalness: 0.0 }, { tile: 4 }),
    desert: mat('nuke-desert', { map: makeSandTex(71), roughness: 0.96, metalness: 0.0, color: 0xf2e8d6 }, { tile: 14 }),
    backdrop: mat('nuke-backdrop', { color: 0xffffff, roughness: 0.97, metalness: 0.0, side: THREE.DoubleSide }, { tile: 30 }),
    sidingGreen: mat('nuke-siding-green', { map: makeSidingTex([126, 156, 118], 21), roughness: 0.72, metalness: 0.02 }, { tile: 1.4 }),
    sidingYellow: mat('nuke-siding-yellow', { map: makeSidingTex([224, 196, 118], 22), roughness: 0.72, metalness: 0.02 }, { tile: 1.4 }),
    sidingWhite: mat('nuke-siding-white', { map: makeSidingTex([232, 228, 214], 23), roughness: 0.72, metalness: 0.02 }, { tile: 1.4 }),
    trim: colorOnly('nuke-trim', 0xf3efe4, 0.58, 0.02),
    plaster: mat('nuke-plaster', {
      map: wallDiff, normalMap: wallNor, normalScale: ns(0.22),
      roughnessMap: wallRough, roughness: 0.82, metalness: 0.02, color: 0xf2e9d8,
    }, { tile: 3 }),
    woodFloor: mat('nuke-wood-floor', {
      map: floorDiff, normalMap: woodNor, normalScale: ns(0.28),
      roughnessMap: woodRough, roughness: 0.56, metalness: 0.03,
    }, { tile: 2.2 }),
    woodDeck: mat('nuke-wood-deck', {
      map: makePlankTex([150, 122, 92], 31, { vertical: false }), normalMap: woodNor, normalScale: ns(0.22),
      roughness: 0.8, metalness: 0.02,
    }, { tile: 1.44 }),
    woodFence: mat('nuke-wood-fence', {
      map: makePlankTex([168, 140, 104], 32), normalMap: woodNor, normalScale: ns(0.3),
      roughness: 0.84, metalness: 0.02,
    }, { tile: 1.44 }),
    woodCrate: mat('nuke-wood-crate', {
      map: makePlankTex([176, 146, 100], 33, { vertical: false, gap: 0.42 }), normalMap: woodNor, normalScale: ns(0.3),
      roughness: 0.8, metalness: 0.02,
    }, { tile: 1.2 }),
    // Furniture and stair timber reuses the brightened floor texture (same image, so no
    // extra bytes) with a walnut tint: the raw wood_diff set is nearly black on its own.
    woodDark: mat('nuke-wood-dark', {
      map: floorDiff, normalMap: woodNor, normalScale: ns(0.26),
      roughness: 0.5, metalness: 0.04, color: 0xcfa070,
    }, { tile: 1.6 }),
    roof: mat('nuke-roof', { map: makeShingleTex(41), roughness: 0.92, metalness: 0.02 }, { tile: 2 }),
    brick: mat('nuke-brick', { map: makeBrickTex(51), roughness: 0.88, metalness: 0.02 }, { tile: 1.2 }),
    carpet: mat('nuke-carpet', { map: makeCarpetTex([150, 128, 104], 61), roughness: 0.95, metalness: 0.0 }, { tile: 1.6 }),
    tile: mat('nuke-tile', { map: makeTileTex(), roughness: 0.34, metalness: 0.05 }, { tile: 1.2 }),
    steel: mat('nuke-steel', {
      map: metalDiff, normalMap: metalNor, normalScale: ns(0.2),
      roughnessMap: metalRough, roughness: 0.42, metalness: 0.5, color: 0xd4dae2,
    }, { tile: 2 }),
    darkMetal: mat('nuke-dark-metal', { map: metalDiff, roughness: 0.5, metalness: 0.4, color: 0x3c424a }, { tile: 2 }),
    busYellow: colorOnly('nuke-bus-yellow', 0xf0ab1c, 0.44, 0.12),
    busBlack: colorOnly('nuke-bus-black', 0x1c1d20, 0.5, 0.1),
    truckWhite: colorOnly('nuke-truck-white', 0xe9ecef, 0.42, 0.1),
    truckBlue: colorOnly('nuke-truck-blue', 0x2b5f96, 0.4, 0.16),
    carRed: colorOnly('nuke-car-red', 0xa8322a, 0.36, 0.18),
    carTeal: colorOnly('nuke-car-teal', 0x2f7f7a, 0.36, 0.18),
    tire: colorOnly('nuke-tire', 0x1b1c1f, 0.92, 0.02),
    headlight: mat('nuke-headlight', { color: 0xfff6dc, emissive: 0xffe9b8, emissiveIntensity: 0.35, roughness: 0.18, metalness: 0.3 }, { baked: false }),
    taillight: mat('nuke-taillight', { color: 0xb3261e, emissive: 0x7a120c, emissiveIntensity: 0.35, roughness: 0.25, metalness: 0.2 }, { baked: false }),
    amber: mat('nuke-amber', { color: 0xf09a1a, emissive: 0xb86a08, emissiveIntensity: 0.3, roughness: 0.3, metalness: 0.1 }, { baked: false }),
    vehicleGlass: colorOnly('nuke-vehicle-glass', 0x1c2f3d, 0.12, 0.62, false),
    fabric: softMat('nuke-fabric', 0x5f7c8e, 0x9fb6c6),
    bedding: softMat('nuke-bedding', 0xdcd4c2, 0xfff6e6),
    ceramic: colorOnly('nuke-ceramic', 0xf6f2ea, 0.2, 0.04),
    curtain: softMat('nuke-curtain', 0xc4683f, 0xf0a57a, { side: THREE.DoubleSide }),
    brass: colorOnly('nuke-brass', 0xb8934a, 0.38, 0.75),
    foliage: colorOnly('nuke-foliage', 0x4f7d3f, 0.85, 0.0),
    sage: colorOnly('nuke-sage', 0x6b7a4a, 0.9, 0.0),
    straw: colorOnly('nuke-straw', 0xa3965c, 0.92, 0.0),
    art: mat('nuke-art', { map: makeArtTex(), roughness: 0.6, metalness: 0.02 }, { tile: 1 }),
    sign: mat('nuke-sign', { map: makeSignTex(), roughness: 0.6, metalness: 0.04 }, { baked: false }),
    billboard: mat('nuke-billboard', { map: makeBillboardTex(), roughness: 0.7, metalness: 0.02 }, { baked: false }),
    lampGlow: mat('nuke-lamp-glow', {
      color: 0xfff4dc, emissive: 0xffd9a0, emissiveIntensity: 1.25, roughness: 0.2,
    }, { baked: false }),
    bulbWarm: mat('nuke-bulb-warm', {
      color: 0xfff0cc, emissive: 0xffc46a, emissiveIntensity: 1.5, roughness: 0.2,
    }, { baked: false }),
  };
  // Sand in shade: the same texture at the brightness a sun shadow leaves on open ground,
  // for the baked shadows of whatever stands outside the runtime shadow map.
  lib.shade = mat('nuke-shade', { map: lib.desert.map, roughness: 0.96, metalness: 0.0, color: 0xb0a99b }, { tile: 14 });
  // The same on the road: the asphalt set at the brightness a sun shadow leaves on it.
  lib.shadeRoad = mat('nuke-shade-road', {
    map: tarmacDiff, normalMap: tarmacNor, normalScale: ns(0.55),
    roughnessMap: tarmacRough, roughness: 0.9, metalness: 0.04, color: 0xa1a1a1,
  }, { tile: 4 });
  lib.backdrop.userData.prelit = true; // vertex colours are authored, not baked
  return lib;
}
