// Solstice-Hotel-grade CC0 PBR material library for International Terminal.
// Combines Poly Haven CC0 PBR surface maps with veined Calacatta marble floors,
// walnut coffered ceilings, fluted wood paneling, geometric Solstice woven rugs,
// backlit veined amber onyx, glowing linen lampshades, emerald velvet, aviation
// ULD cargo containers, botanical palm fronds, and native ghWireFence fencing.

import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import sharp from 'sharp';
import * as THREE from 'three';

const TEX_DIR = path.resolve(import.meta.dirname, 'terminal-textures');

try { GlobalFonts.registerFromPath('/System/Library/Fonts/Hiragino Sans GB.ttc', 'GH-CJK'); } catch {}
const FONT = GlobalFonts.has('GH-CJK') ? '"GH-CJK", sans-serif' : 'sans-serif';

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

function makeCanvasTex(name, w, h, draw, { repeat = true } = {}) {
  const canvas = createCanvas(w, h);
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.name = name;
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  return tex;
}

// Signature Solstice veined warm Calacatta marble lobby floor tiles!
function makeCalacattaMarbleTex() {
  return makeCanvasTex('tex-calacatta-marble', 512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#ebe3d5';
    ctx.fillRect(0, 0, w, h);
    let seed = 137;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    // Soft warm stone clouds
    for (let i = 0; i < 40; i++) {
      const x = rnd() * w, y = rnd() * h, r = 30 + rnd() * 75;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, i % 2 === 0 ? 'rgba(218,204,185,0.22)' : 'rgba(255,250,242,0.24)');
      g.addColorStop(1, 'rgba(235,227,213,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Delicate gold-taupe Calacatta mineral veins
    for (let v = 0; v < 22; v++) {
      ctx.beginPath();
      let x = rnd() * w, y = 0;
      ctx.moveTo(x, y);
      for (let step = 0; step <= 12; step++) {
        x += (rnd() - 0.45) * 48;
        y = (step / 12) * h;
        ctx.lineTo(x, y);
      }
      ctx.strokeStyle = v % 3 === 0 ? 'rgba(176,142,102,0.28)' : 'rgba(130,122,115,0.20)';
      ctx.lineWidth = 1.0 + rnd() * 2.8;
      ctx.stroke();
    }
    // Crisp large-format stone slab grout joints (2x2 tiles)
    ctx.strokeStyle = 'rgba(115,102,88,0.32)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w / 2 - 2, h / 2 - 2);
    ctx.strokeRect(w / 2 + 1, 1, w / 2 - 2, h / 2 - 2);
    ctx.strokeRect(1, h / 2 + 1, w / 2 - 2, h / 2 - 2);
    ctx.strokeRect(w / 2 + 1, h / 2 + 1, w / 2 - 2, h / 2 - 2);
  });
}

// Signature Solstice Hotel dark-walnut coffered architectural ceiling with brass accent bevel!
function makeCofferedCeilingTex() {
  return makeCanvasTex('tex-coffered-ceiling', 512, 512, (ctx, w, h) => {
    // Deep espresso walnut coffer beams
    ctx.fillStyle = '#3b281c';
    ctx.fillRect(0, 0, w, h);
    const cell = 256;
    for (let gy = 0; gy < 2; gy++) {
      for (let gx = 0; gx < 2; gx++) {
        const x0 = gx * cell, y0 = gy * cell;
        // Thin brushed brass inner molding
        ctx.fillStyle = '#b99352';
        ctx.fillRect(x0 + 22, y0 + 22, cell - 44, cell - 44);
        // Warm travertine/cream recessed coffer panel with soft ambient corner shade
        const g = ctx.createRadialGradient(x0 + cell / 2, y0 + cell / 2, 16, x0 + cell / 2, y0 + cell / 2, cell * 0.56);
        g.addColorStop(0, '#ddd1be');
        g.addColorStop(0.72, '#c7b8a1');
        g.addColorStop(1, '#92806d');
        ctx.fillStyle = g;
        ctx.fillRect(x0 + 27, y0 + 27, cell - 54, cell - 54);
        // Subtle acoustic micro-lines
        ctx.strokeStyle = 'rgba(90,72,56,0.12)';
        ctx.lineWidth = 1;
        for (let k = 48; k < cell - 44; k += 24) {
          ctx.beginPath(); ctx.moveTo(x0 + 30, y0 + k); ctx.lineTo(x0 + cell - 30, y0 + k); ctx.stroke();
        }
      }
    }
  });
}

// Signature Solstice fluted warm walnut architectural wood wall slats
function makeFlutedWoodTex() {
  return makeCanvasTex('tex-fluted-walnut', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#4c3220';
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) {
      const g = ctx.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, '#2a1a10');
      g.addColorStop(0.2, '#69462d');
      g.addColorStop(0.55, '#7c5436');
      g.addColorStop(0.85, '#4b3120');
      g.addColorStop(1, '#24160d');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 16, h);
    }
    // Horizontal brass inlay accent line
    ctx.fillStyle = 'rgba(210,170,96,0.45)';
    ctx.fillRect(0, h - 8, w, 4);
  });
}

// Signature Solstice Hotel woven mid-century geometric lounge area rug!
function makeLuxuryRugTex() {
  return makeCanvasTex('tex-solstice-rug', 512, 512, (ctx, w, h) => {
    // Rich burnt terracotta base
    ctx.fillStyle = '#8b3526';
    ctx.fillRect(0, 0, w, h);
    // Outer deep navy & gold border
    ctx.strokeStyle = '#182b3f'; ctx.lineWidth = 34; ctx.strokeRect(20, 20, w - 40, h - 40);
    ctx.strokeStyle = '#e5b865'; ctx.lineWidth = 8; ctx.strokeRect(44, 44, w - 88, h - 88);
    ctx.strokeStyle = '#efe4cf'; ctx.lineWidth = 4; ctx.strokeRect(58, 58, w - 116, h - 116);
    // Bold geometric mid-century diamonds & stripes (inspired by Solstice Hotel lobby rug!)
    ctx.fillStyle = '#1d4d46'; // deep emerald panel
    ctx.fillRect(76, 76, w - 152, h - 152);
    ctx.fillStyle = '#a83f2b';
    ctx.beginPath();
    ctx.moveTo(w / 2, 92); ctx.lineTo(w - 92, h / 2); ctx.lineTo(w / 2, h - 92); ctx.lineTo(92, h / 2);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#f2e6cf'; ctx.lineWidth = 8; ctx.stroke();
    ctx.fillStyle = '#e2ae52';
    ctx.beginPath();
    ctx.moveTo(w / 2, 168); ctx.lineTo(w - 168, h / 2); ctx.lineTo(w / 2, h - 168); ctx.lineTo(168, h / 2);
    ctx.closePath(); ctx.fill();
    // Subtle woven textile cross-hatch grain
    ctx.fillStyle = 'rgba(255,248,232,0.06)';
    for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 2);
    for (let x = 0; x < w; x += 8) ctx.fillRect(x, 0, 2, h);
  }, { repeat: false });
}

// Authentic aviation ULD aluminum freight container texture with frame ribs & stencil!
function makeUldCargoTex() {
  return makeCanvasTex('tex-uld-cargo', 512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#c4ccd4';
    ctx.fillRect(0, 0, w, h);
    // Vertical brushed aluminum ribs
    for (let x = 0; x < w; x += 24) {
      ctx.fillStyle = x % 48 === 0 ? 'rgba(255,255,255,0.20)' : 'rgba(60,72,86,0.16)';
      ctx.fillRect(x, 0, 10, h);
    }
    // Riveted steel edge frame
    ctx.strokeStyle = '#5c6672'; ctx.lineWidth = 18; ctx.strokeRect(9, 9, w - 18, h - 18);
    // Hazard yellow-black bottom bumper stripe
    ctx.fillStyle = '#e2aa2e';
    ctx.fillRect(18, h - 42, w - 36, 24);
    ctx.fillStyle = '#1e242b';
    for (let x = 22; x < w - 30; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, h - 42); ctx.lineTo(x + 16, h - 42); ctx.lineTo(x + 4, h - 18); ctx.lineTo(x - 12, h - 18);
      ctx.closePath(); ctx.fill();
    }
    // Aviation cargo stencil badge
    ctx.fillStyle = '#1d3c68';
    ctx.fillRect(42, 46, 250, 56);
    ctx.fillStyle = '#f5f7fa';
    ctx.font = `bold 24px ${FONT}`;
    ctx.fillText('SOLSTICE CARGO', 56, 78);
    ctx.fillStyle = '#f2c14e';
    ctx.font = `bold 15px ${FONT}`;
    ctx.fillText('ULD AKE-627 · MAX 1588 KG', 56, 97);
  }, { repeat: false });
}

// Signature Solstice backlit veined amber onyx marble (used on Atrium Info Pavilion & Check-in)
function makeBacklitOnyxTex() {
  return makeCanvasTex('tex-backlit-onyx', 512, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#f7d598');
    grad.addColorStop(0.45, '#e89b44');
    grad.addColorStop(0.75, '#f9e3b8');
    grad.addColorStop(1, '#c56e28');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    let seed = 91;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let v = 0; v < 28; v++) {
      ctx.beginPath();
      let y = rnd() * h;
      ctx.moveTo(0, y);
      for (let x = 0; x <= w; x += 24) {
        y += Math.sin(x * 0.019 + v) * 9 + (rnd() - 0.5) * 6;
        ctx.lineTo(x, y);
      }
      ctx.strokeStyle = v % 3 === 0 ? 'rgba(255,248,225,0.52)' : 'rgba(122,58,18,0.34)';
      ctx.lineWidth = 1.6 + rnd() * 5.2;
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(85,48,18,0.40)';
    for (let x = 128; x < w; x += 128) ctx.fillRect(x, 0, 2, h);
  });
}

function makeEscalatorStepTex() {
  return makeCanvasTex('tex-escalator-step', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#383f49';
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 8) {
      ctx.fillStyle = x % 16 === 0 ? '#242930' : '#555e6b';
      ctx.fillRect(x, 0, 4, h);
    }
    ctx.fillStyle = '#efb932';
    ctx.fillRect(0, 0, w, 18);
    ctx.fillRect(0, h - 18, w, 18);
    ctx.fillRect(0, 0, 12, h);
    ctx.fillRect(w - 12, 0, 12, h);
  });
}

function makeFidsSignTex() {
  return makeCanvasTex('tex-sign-fids', 512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#0a131f';
    ctx.fillRect(0, 0, w, h);
    const bar = ctx.createLinearGradient(0, 0, w, 0);
    bar.addColorStop(0, '#dfa026');
    bar.addColorStop(1, '#f4c65c');
    ctx.fillStyle = bar;
    ctx.fillRect(0, 0, w, 46);
    ctx.fillStyle = '#0b1522';
    ctx.font = `bold 24px ${FONT}`;
    ctx.fillText('SOLSTICE INTL · 国际出发', 18, 32);
    const rows = [
      ['SA-102', 'TOKYO / 东京', 'A1', 'BOARDING', '#5be38c'],
      ['SA-204', 'SHANGHAI / 上海', 'A2', 'ON TIME', '#73cbff'],
      ['SA-318', 'SINGAPORE / 新加坡', 'A3', 'GATE OPEN', '#f5ce56'],
      ['SA-627', 'LONDON / 伦敦', 'A2', 'FINAL CALL', '#ff7b5c'],
      ['SA-809', 'ZURICH / 苏黎世', 'A5', 'ON TIME', '#73cbff'],
    ];
    rows.forEach((r, i) => {
      const y = 74 + i * 36;
      ctx.fillStyle = i % 2 === 0 ? '#112033' : '#0d1929';
      ctx.fillRect(8, y - 22, w - 16, 32);
      ctx.fillStyle = '#f8d66b'; ctx.font = `bold 17px ${FONT}`; ctx.fillText(r[0], 18, y);
      ctx.fillStyle = '#ebf2fa'; ctx.font = `16px ${FONT}`; ctx.fillText(r[1], 106, y);
      ctx.fillStyle = '#a9c4e0'; ctx.fillText(r[2], 320, y);
      ctx.fillStyle = r[4]; ctx.font = `bold 15px ${FONT}`; ctx.fillText(r[3], 370, y);
    });
  }, { repeat: false });
}

function makeBurgerSignTex() {
  return makeCanvasTex('tex-sign-burger', 512, 192, (ctx, w, h) => {
    ctx.fillStyle = '#92221d';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffd566';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.strokeStyle = '#fff2d2';
    ctx.lineWidth = 2;
    ctx.strokeRect(18, 18, w - 36, h - 36);
    ctx.fillStyle = '#ffda6b';
    ctx.font = `bold 52px ${FONT}`;
    ctx.fillText('BURGER BAY', 44, 96);
    ctx.fillStyle = '#fff5e4';
    ctx.font = `bold 22px ${FONT}`;
    ctx.fillText('航站楼美式汉堡 · 现磨咖啡 & 烤肉汉堡', 44, 144);
  }, { repeat: false });
}

function makeBurgerMenuTex() {
  return makeCanvasTex('tex-burger-menu', 512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1b120e';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ad2b24';
    ctx.fillRect(0, 0, w, 40);
    ctx.fillStyle = '#ffe184';
    ctx.font = `bold 22px ${FONT}`;
    ctx.fillText('CLASSIC GRILL MENU · 招牌菜单', 20, 28);
    const items = [
      ['DOUBLE SMASH BURGER 双层牛肉堡', '¥48'],
      ['CRISPY CHICKEN DELUXE 脆鸡堡', '¥42'],
      ['TRUFFLE FRIES 黑松露薯条', '¥24'],
      ['GOLDEN LATTE 拿铁咖啡', '¥28'],
      ['VANILLA SHAKE 香草奶昔', '¥26'],
    ];
    items.forEach(([name, price], i) => {
      const y = 76 + i * 36;
      ctx.fillStyle = '#f6ead4'; ctx.font = `bold 17px ${FONT}`; ctx.fillText(name, 22, y);
      ctx.fillStyle = '#ffbe4d'; ctx.font = `bold 18px ${FONT}`; ctx.fillText(price, w - 72, y);
      ctx.fillStyle = 'rgba(255,215,130,0.16)'; ctx.fillRect(20, y + 10, w - 40, 1);
    });
  }, { repeat: false });
}

function makeBooksSignTex() {
  return makeCanvasTex('tex-sign-books', 512, 160, (ctx, w, h) => {
    ctx.fillStyle = '#16273c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e0b865';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#f7e2b2';
    ctx.font = `bold 44px ${FONT}`;
    ctx.fillText('BOOKS & NEWS', 42, 82);
    ctx.fillStyle = '#cddceb';
    ctx.font = `22px ${FONT}`;
    ctx.fillText('机场书店 · 书刊与免税精品', 44, 126);
  }, { repeat: false });
}

function makeGateSignTex() {
  return makeCanvasTex('tex-sign-gate', 512, 128, (ctx, w, h) => {
    ctx.fillStyle = '#141c24';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#eab332';
    ctx.fillRect(0, 0, w, 12);
    ctx.fillRect(0, h - 12, w, 12);
    ctx.fillStyle = '#f7ca4d';
    ctx.font = `bold 38px ${FONT}`;
    ctx.fillText('GATES A1–A6   →', 28, 66);
    ctx.fillStyle = '#ecf2f8';
    ctx.font = `bold 21px ${FONT}`;
    ctx.fillText('登机口 · 廊桥客机 · 安检通道', 28, 102);
  }, { repeat: false });
}

function makeDutyFreeSignTex() {
  return makeCanvasTex('tex-sign-dutyfree', 512, 128, (ctx, w, h) => {
    ctx.fillStyle = '#151210';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d9ad5d';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.strokeStyle = 'rgba(217,173,93,0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(13, 13, w - 26, h - 26);
    ctx.fillStyle = '#f5d288';
    ctx.font = `bold 38px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('SOLSTICE DUTY FREE', w / 2, 62);
    ctx.fillStyle = '#e7dcc8';
    ctx.font = `bold 20px ${FONT}`;
    ctx.fillText('精品免税店 · 香水 · 名酒 · 纪念礼品', w / 2, 98);
    ctx.textAlign = 'left';
  }, { repeat: false });
}

function makeAviationArtTex(variant) {
  return makeCanvasTex(`tex-art-${variant}`, 256, 384, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    if (variant === 1) {
      g.addColorStop(0, '#1a3654'); g.addColorStop(0.55, '#ce723e'); g.addColorStop(1, '#f0be6e');
    } else {
      g.addColorStop(0, '#162736'); g.addColorStop(0.5, '#316270'); g.addColorStop(1, '#e5af6a');
    }
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 236, 190, 0.90)';
    ctx.beginPath(); ctx.arc(w * 0.5, h * 0.44, 58, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#15222e';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.72); ctx.lineTo(w * 0.32, h * 0.54); ctx.lineTo(w * 0.62, h * 0.68);
    ctx.lineTo(w * 0.85, h * 0.50); ctx.lineTo(w, h * 0.64); ctx.lineTo(w, h); ctx.lineTo(0, h);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,250,235,0.78)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(22, h * 0.34); ctx.lineTo(w * 0.72, h * 0.22); ctx.stroke();
    ctx.fillStyle = '#fff8ec';
    ctx.font = `bold 20px ${FONT}`;
    ctx.fillText(variant === 1 ? 'SOLSTICE AIR' : 'GOLDEN HORIZON', 28, h - 42);
    ctx.fillStyle = '#f2c36b';
    ctx.font = `13px ${FONT}`;
    ctx.fillText(variant === 1 ? 'NONSTOP · INTERNATIONAL' : 'TERMINAL A · DEPARTURES', 28, h - 20);
  }, { repeat: false });
}

function makeBookshelfTex() {
  return makeCanvasTex('tex-bookshelf', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#4a2f1c';
    ctx.fillRect(0, 0, w, h);
    const palette = ['#b83e32', '#26537d', '#d99f38', '#2a6b54', '#dfd6c5', '#694475', '#2e5d6b', '#c96b3b'];
    let seed = 42;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let row = 0; row < 4; row++) {
      const y0 = row * 64 + 8, rh = 48;
      ctx.fillStyle = '#20130a';
      ctx.fillRect(6, y0, w - 12, rh);
      let x = 10;
      while (x < w - 18) {
        const bw = 9 + Math.floor(rnd() * 11);
        const bh = rh - 4 - Math.floor(rnd() * 10);
        ctx.fillStyle = palette[Math.floor(rnd() * palette.length)];
        ctx.fillRect(x, y0 + (rh - bh), bw - 1, bh);
        ctx.fillStyle = 'rgba(255,245,215,0.28)';
        ctx.fillRect(x + 1, y0 + (rh - bh) + 5, bw - 3, 3);
        x += bw;
      }
      ctx.fillStyle = '#68442a';
      ctx.fillRect(0, y0 + rh, w, 8);
    }
  });
}

function makePlaneHullTex() {
  // Mapped smoothly from belly (v=0) -> window equator (v=0.5) -> white fuselage crown (v=1)
  return makeCanvasTex('tex-plane-hull', 1024, 512, (ctx, w, h) => {
    // Glossy pearlescent white upper crown
    ctx.fillStyle = '#f4f6fa';
    ctx.fillRect(0, 0, w, h);
    // Smooth aerodynamic metallic belly shading (bottom 34% of canvas -> v = 0..0.34)
    const bellyGrad = ctx.createLinearGradient(0, h * 0.66, 0, h);
    bellyGrad.addColorStop(0, '#e6ecf3');
    bellyGrad.addColorStop(0.35, '#cfd8e4');
    bellyGrad.addColorStop(1, '#9aa8b8');
    ctx.fillStyle = bellyGrad;
    ctx.fillRect(0, h * 0.66, w, h * 0.34);

    // Crisp aluminum skin panel seams & subtle circumferential rivet lines
    ctx.strokeStyle = 'rgba(72,88,108,0.14)';
    ctx.lineWidth = 1.5;
    for (let x = 0; x < w; x += 64) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (const py of [0.18, 0.36, 0.66, 0.82]) {
      ctx.beginPath(); ctx.moveTo(0, h * py); ctx.lineTo(w, h * py); ctx.stroke();
    }

    // Solstice Air deep cobalt + champagne-gold livery cheatline curving below windows!
    ctx.fillStyle = '#163f7c';
    ctx.fillRect(0, h * 0.56, w, 34);
    ctx.fillStyle = '#e0aa3b';
    ctx.fillRect(0, h * 0.56 + 34, w, 12);
    ctx.fillStyle = '#c48d28';
    ctx.fillRect(0, h * 0.56 + 46, w, 4);

    // Subtle "SOLSTICE AIR" fuselage title lettering above window belt
    ctx.fillStyle = '#183f78';
    ctx.font = `bold 26px ${FONT}`;
    ctx.fillText('SOLSTICE AIR', 48, h * 0.31);
    ctx.fillText('SOLSTICE AIR', 560, h * 0.31);
    ctx.fillStyle = '#c48d28';
    ctx.font = `bold 13px ${FONT}`;
    ctx.fillText('FLIGHT 627 · INTERNATIONAL', 50, h * 0.35);
    ctx.fillText('FLIGHT 627 · INTERNATIONAL', 562, h * 0.35);

    // Realistic oval airline passenger windows with brushed aluminum bezels & sunset sky glint!
    for (let x = 22; x < w; x += 48) {
      ctx.fillStyle = '#a4b2c2';
      ctx.beginPath(); ctx.roundRect(x - 3, h * 0.41 - 3, 24, 42, 11); ctx.fill();
      ctx.fillStyle = '#122234';
      ctx.beginPath(); ctx.roundRect(x, h * 0.41, 18, 36, 8); ctx.fill();
      // Warm interior cabin glow at bottom + golden sunset glass reflection at top
      ctx.fillStyle = 'rgba(255,212,150,0.42)';
      ctx.beginPath(); ctx.roundRect(x + 3, h * 0.41 + 4, 7, 13, 3); ctx.fill();
      ctx.fillStyle = 'rgba(255,190,110,0.22)';
      ctx.beginPath(); ctx.roundRect(x + 2, h * 0.41 + 21, 14, 11, 3); ctx.fill();
    }
  });
}

function makeCabinCarpetTex() {
  return makeCanvasTex('tex-cabin-carpet', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#253447';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1d2938';
    for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) {
      if (((x + y) / 16) % 2 === 0) ctx.fillRect(x, y, 8, 8);
    }
    ctx.fillStyle = '#e8c982';
    ctx.fillRect(28, 0, 5, h);
    ctx.fillRect(w - 33, 0, 5, h);
  });
}

function makeDinerTileTex() {
  return makeCanvasTex('tex-diner-tile', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#efe3ce';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(110,82,64,0.24)';
    ctx.lineWidth = 2;
    for (let y = 0; y < h; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      const off = (y / 32) % 2 === 0 ? 0 : 32;
      for (let x = off; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 32); ctx.stroke(); }
    }
    ctx.fillStyle = '#a82923';
    ctx.fillRect(0, 64, w, 64);
    ctx.fillStyle = '#e0ab3f';
    ctx.fillRect(0, 128, w, 10);
  });
}

function makePalmLeafTex() {
  return makeCanvasTex('tex-palm-leaf', 256, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#4f853b');
    g.addColorStop(0.55, '#34642e');
    g.addColorStop(1, '#1f411c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#6c9d4c';
    ctx.fillRect(w / 2 - 4, 0, 8, h);
    // Crisp palm leaflet pinnate serration stripes
    ctx.strokeStyle = 'rgba(16,36,14,0.42)';
    ctx.lineWidth = 4;
    for (let y = 10; y < h; y += 14) {
      ctx.beginPath(); ctx.moveTo(w / 2, y); ctx.lineTo(0, y + 22); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w / 2, y); ctx.lineTo(w, y + 22); ctx.stroke();
    }
  }, { repeat: false });
}

export async function createTerminalMaterials() {
  const [
    tarmacDiff, tarmacNor, tarmacRough,
    terrazzoNor, terrazzoRough,
    concFloorDiff, concFloorNor, concFloorRough,
    wallIntDiff, wallIntNor, wallIntRough,
    wallExtDiff, wallExtNor, wallExtRough,
    metalDiff, metalNor, metalRough,
    corrugDiff, corrugNor, corrugRough,
    woodDiff, woodNor, woodRough,
    walnutDiff,
  ] = await Promise.all([
    loadPbrTexture('tarmac_diff.webp', { srgb: true, brightness: 0.96 }),
    loadPbrTexture('tarmac_nor.webp', { srgb: false }),
    loadPbrTexture('tarmac_rough.webp', { srgb: false }),
    loadPbrTexture('terrazzo_nor.webp', { srgb: false }),
    loadPbrTexture('terrazzo_rough.webp', { srgb: false }),
    loadPbrTexture('concrete_floor_diff.webp', { srgb: true, brightness: 1.18, saturation: 0.45 }),
    loadPbrTexture('concrete_floor_nor.webp', { srgb: false }),
    loadPbrTexture('concrete_floor_rough.webp', { srgb: false }),
    loadPbrTexture('wall_concrete_diff.webp', { srgb: true, brightness: 1.38, saturation: 0.48, tint: { r: 238, g: 224, b: 204 } }),
    loadPbrTexture('wall_concrete_nor.webp', { srgb: false }),
    loadPbrTexture('wall_concrete_rough.webp', { srgb: false }),
    loadPbrTexture('wall_facade_diff.webp', { srgb: true, brightness: 1.34, saturation: 0.50, tint: { r: 235, g: 220, b: 202 } }),
    loadPbrTexture('wall_facade_nor.webp', { srgb: false }),
    loadPbrTexture('wall_facade_rough.webp', { srgb: false }),
    loadPbrTexture('metal_plate_diff.webp', { srgb: true, brightness: 2.0, saturation: 0.25 }),
    loadPbrTexture('metal_plate_nor.webp', { srgb: false }),
    loadPbrTexture('metal_plate_rough.webp', { srgb: false }),
    loadPbrTexture('corrugated_diff.webp', { srgb: true, brightness: 1.50, saturation: 0.32 }),
    loadPbrTexture('corrugated_nor.webp', { srgb: false }),
    loadPbrTexture('corrugated_rough.webp', { srgb: false }),
    loadPbrTexture('wood_diff.webp', { srgb: true, brightness: 1.18 }),
    loadPbrTexture('wood_nor.webp', { srgb: false }),
    loadPbrTexture('wood_rough.webp', { srgb: false }),
    loadPbrTexture('wood_diff.webp', { srgb: true, brightness: 0.58, tint: { r: 150, g: 98, b: 64 } }),
  ]);

  const onyxTex = makeBacklitOnyxTex();
  const fidsTex = makeFidsSignTex();
  const burgerTex = makeBurgerSignTex();
  const burgerMenuTex = makeBurgerMenuTex();
  const booksTex = makeBooksSignTex();
  const gateTex = makeGateSignTex();
  const dutyFreeTex = makeDutyFreeSignTex();

  const mat = (name, opts, baked = true) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: baked, ...opts });
    m.name = name;
    return m;
  };

  const wireFence = new THREE.MeshStandardMaterial({
    color: 0x9aa4ae, roughness: 0.45, metalness: 0.65,
    transparent: true, side: THREE.DoubleSide, alphaTest: 0.05,
  });
  wireFence.name = 'term-wire-fence';
  wireFence.userData = { ghWireFence: true };

  return {
    tarmac: mat('term-tarmac', {
      map: tarmacDiff, normalMap: tarmacNor, normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: tarmacRough, roughness: 0.88, metalness: 0.05,
    }),
    lowerFloor: mat('term-lower-floor', {
      map: concFloorDiff, normalMap: concFloorNor, normalScale: new THREE.Vector2(0.30, 0.30),
      roughnessMap: concFloorRough, roughness: 0.48, metalness: 0.06, color: 0xeae2d6,
    }),
    upperFloor: mat('term-upper-floor', {
      // Warm veined Calacatta marble lobby floor with silky satin sheen (zero harsh specular spots!)
      map: makeCalacattaMarbleTex(), normalMap: terrazzoNor, normalScale: new THREE.Vector2(0.14, 0.14),
      roughnessMap: terrazzoRough, roughness: 0.46, metalness: 0.06, color: 0xf6efe4,
    }),
    floorGranite: mat('term-floor-granite', {
      map: concFloorDiff, roughness: 0.34, metalness: 0.12, color: 0x3b4048,
    }),
    rugLuxury: mat('term-rug-luxury', {
      map: makeLuxuryRugTex(), roughness: 0.92, metalness: 0.02,
    }),
    wallInt: mat('term-wall-int', {
      map: wallIntDiff, normalMap: wallIntNor, normalScale: new THREE.Vector2(0.24, 0.24),
      roughnessMap: wallIntRough, roughness: 0.74, metalness: 0.04, color: 0xf1e7d8,
    }),
    wallWoodPanel: mat('term-wall-wood-panel', {
      map: makeFlutedWoodTex(), normalMap: woodNor, normalScale: new THREE.Vector2(0.32, 0.32),
      roughness: 0.48, metalness: 0.06,
    }),
    wallExt: mat('term-wall-ext', {
      map: wallExtDiff, normalMap: wallExtNor, normalScale: new THREE.Vector2(0.40, 0.40),
      roughnessMap: wallExtRough, roughness: 0.74, metalness: 0.08, color: 0xe6dcd0,
    }),
    roof: mat('term-roof', {
      // Signature Solstice dark-walnut coffered architectural interior ceiling!
      map: makeCofferedCeilingTex(), roughness: 0.68, metalness: 0.08, color: 0xf2e9dc,
    }),
    roofTop: mat('term-roof-top', {
      // Clean architectural gravel/concrete exterior airport rooftop membrane!
      map: concFloorDiff, normalMap: concFloorNor, normalScale: new THREE.Vector2(0.25, 0.25),
      roughness: 0.86, metalness: 0.04, color: 0xc9c2b8,
    }),
    stairs: mat('term-stairs', {
      map: makeEscalatorStepTex(), roughness: 0.48, metalness: 0.35,
    }),
    steel: mat('term-steel', {
      map: metalDiff, normalMap: metalNor, normalScale: new THREE.Vector2(0.2, 0.2),
      roughnessMap: metalRough, roughness: 0.38, metalness: 0.48, color: 0xd8dfe8,
    }),
    brass: mat('term-brass', {
      color: 0xd9ad5d, roughness: 0.28, metalness: 0.76,
    }, false),
    darkMetal: mat('term-dark-metal', {
      map: metalDiff, roughness: 0.48, metalness: 0.36, color: 0x454d58,
    }),
    corrugated: mat('term-corrugated', {
      map: corrugDiff, normalMap: corrugNor, normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: corrugRough, roughness: 0.68, metalness: 0.22, color: 0xd5dce6,
    }),
    wood: mat('term-wood', {
      map: woodDiff, normalMap: woodNor, normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: woodRough, roughness: 0.56, metalness: 0.04,
    }),
    walnut: mat('term-walnut', {
      map: walnutDiff, normalMap: woodNor, normalScale: new THREE.Vector2(0.26, 0.26),
      roughness: 0.40, metalness: 0.06, color: 0x9c7250,
    }),
    onyxGlow: mat('term-onyx-glow', {
      map: onyxTex, emissive: 0xffa648, emissiveMap: onyxTex, emissiveIntensity: 0.64,
      roughness: 0.28, metalness: 0.06,
    }, false),
    lampShade: mat('term-lamp-shade', {
      color: 0xfbf0da, emissive: 0xffbe64, emissiveIntensity: 0.92, roughness: 0.78, metalness: 0.02,
    }, false),
    coverOrange: mat('term-counter-amber', {
      map: woodDiff, normalMap: woodNor, normalScale: new THREE.Vector2(0.2, 0.2),
      roughness: 0.48, metalness: 0.06, color: 0xd2975d,
    }),
    coverBlue: mat('term-counter-navy', {
      map: metalDiff, roughness: 0.44, metalness: 0.24, color: 0x2c5c8a,
    }),
    coverBurger: mat('term-burger-red', { color: 0xa62a22, roughness: 0.42, metalness: 0.10 }),
    burgerCream: mat('term-burger-cream', { color: 0xf4e8d2, roughness: 0.36, metalness: 0.05 }),
    dinerTile: mat('term-diner-tile', { map: makeDinerTileTex(), roughness: 0.36, metalness: 0.06 }),
    leatherCognac: mat('term-leather-cognac', { color: 0x874523, roughness: 0.52, metalness: 0.05 }),
    velvetEmerald: mat('term-velvet-emerald', { color: 0x1d5246, roughness: 0.76, metalness: 0.04 }),
    cargoYellow: mat('term-cargo-yellow', { map: metalDiff, roughness: 0.48, metalness: 0.24, color: 0xdd9f2d }),
    cargoWhite: mat('term-cargo-white', {
      map: corrugDiff, normalMap: corrugNor, normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.54, metalness: 0.28, color: 0xe6ebf2,
    }),
    cargoUld: mat('term-cargo-uld', {
      map: makeUldCargoTex(), roughness: 0.46, metalness: 0.34,
    }),
    tire: mat('term-tire', { color: 0x21252b, roughness: 0.90, metalness: 0.04 }),
    palmLeaf: mat('term-palm-leaf', {
      map: makePalmLeafTex(), roughness: 0.56, metalness: 0.04, side: THREE.DoubleSide,
    }),
    planeWhite: mat('term-plane-white', { color: 0xf0f3f7, roughness: 0.28, metalness: 0.26 }),
    planeHull: mat('term-plane-hull', { map: makePlaneHullTex(), roughness: 0.30, metalness: 0.24 }),
    planeStripe: mat('term-plane-stripe', { color: 0x184483, roughness: 0.32, metalness: 0.30 }),
    planeGold: mat('term-plane-gold', { color: 0xdca538, roughness: 0.30, metalness: 0.55 }, false),
    planeCabin: mat('term-plane-carpet', { map: makeCabinCarpetTex(), roughness: 0.86, metalness: 0.02 }),
    planeSeat: mat('term-plane-seat', { color: 0x1c3b60, roughness: 0.64, metalness: 0.06 }),
    tarmacMark: mat('term-tarmac-mark', { color: 0xebb632, roughness: 0.80, metalness: 0.02 }),
    tarmacWhite: mat('term-tarmac-white', { color: 0xeaeff4, roughness: 0.82, metalness: 0.02 }),
    glass: mat('term-glass', {
      color: 0x8bc7de, roughness: 0.06, metalness: 0.34,
      transparent: true, opacity: 0.34, depthWrite: false,
    }, false),
    darkGlass: mat('term-dark-glass', { color: 0x182d40, roughness: 0.14, metalness: 0.66 }, false),
    wireFence,
    backdrop: mat('term-backdrop', { color: 0x453b42, roughness: 0.92, metalness: 0.04 }, false),
    // Carefully calibrated emissives: lush Solstice amber glow WITHOUT blinding bloom whiteout!
    ceilingLight: mat('term-ceiling-light', {
      color: 0xfff6e5, emissive: 0xffd89e, emissiveIntensity: 1.05, roughness: 0.18,
    }, false),
    warmBulb: mat('term-warm-bulb', {
      color: 0xfff1cf, emissive: 0xffba58, emissiveIntensity: 1.55, roughness: 0.16,
    }, false),
    navRed: mat('term-nav-red', { color: 0xff3b30, emissive: 0xff3b30, emissiveIntensity: 1.9, roughness: 0.2 }, false),
    navGreen: mat('term-nav-green', { color: 0x34c759, emissive: 0x34c759, emissiveIntensity: 1.7, roughness: 0.2 }, false),
    signFids: mat('term-sign-fids', {
      map: fidsTex, emissive: 0xffffff, emissiveMap: fidsTex, emissiveIntensity: 0.56, roughness: 0.24,
    }, false),
    signBurger: mat('term-sign-burger', {
      map: burgerTex, emissive: 0xffffff, emissiveMap: burgerTex, emissiveIntensity: 0.52, roughness: 0.26,
    }, false),
    signBurgerMenu: mat('term-sign-burger-menu', {
      map: burgerMenuTex, emissive: 0xffffff, emissiveMap: burgerMenuTex, emissiveIntensity: 0.48, roughness: 0.26,
    }, false),
    signBooks: mat('term-sign-books', {
      map: booksTex, emissive: 0xffffff, emissiveMap: booksTex, emissiveIntensity: 0.44, roughness: 0.30,
    }, false),
    signGates: mat('term-sign-gates', {
      map: gateTex, emissive: 0xffffff, emissiveMap: gateTex, emissiveIntensity: 0.50, roughness: 0.26,
    }, false),
    signDutyFree: mat('term-sign-dutyfree', {
      map: dutyFreeTex, emissive: 0xffd27a, emissiveMap: dutyFreeTex, emissiveIntensity: 0.44, roughness: 0.24,
    }, false),
    ceramicWhite: mat('term-ceramic-white', { color: 0xf8f3ea, roughness: 0.16, metalness: 0.04 }),
    bottleAmber: mat('term-bottle-amber', { color: 0xb9681e, roughness: 0.08, metalness: 0.28 }, false),
    bottleEmerald: mat('term-bottle-emerald', { color: 0x1b6d4a, roughness: 0.08, metalness: 0.26 }, false),
    art1: mat('term-art-1', { map: makeAviationArtTex(1), roughness: 0.42, metalness: 0.05 }, false),
    art2: mat('term-art-2', { map: makeAviationArtTex(2), roughness: 0.42, metalness: 0.05 }, false),
    bookshelf: mat('term-bookshelf', { map: makeBookshelfTex(), roughness: 0.66, metalness: 0.04 }),
  };
}
