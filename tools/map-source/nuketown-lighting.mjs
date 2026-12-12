// Nuketown offline lighting: yaw-aware sun/sky occlusion + contact AO + warm
// interior lamp pools baked into vertex colours, plus a clear desert sky panorama.

import * as THREE from 'three';
import { createCanvas } from '@napi-rs/canvas';

// Bright late-afternoon desert daylight (sun from the south-west, ~44 deg up).
export const NUKETOWN_ATMOSPHERE = {
  sun: [-52, 62, 36],
  sunColor: 0xfff0d8,
  sunIntensity: 3.6,
  sky: [0.62, 0.74, 0.92],
  ground: [0.50, 0.44, 0.34],
  hemisphere: 0.7,
  environmentIntensity: 0.92,
  viewIntensity: 1.0,
  background: 'b7cde6',
  fogColor: 'c8d6e2',
  fogDensity: 0.0014,
};

// Interior grading: the sun never reaches indoors, so the baked colour has to
// carry the room. These two values are the whole interior exposure control.
const INTERIOR_FILL = 0.26;    // warm ambient floor inside the house volumes
const INTERIOR_BOUNCE = 0.5;   // share of each lamp that bounces off walls and ceilings

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function createNuketownLightingBaker(colliders, lampSpecs, sunPos, interiorBoxes = []) {
  // Warm bounce that only exists inside the houses and garages. Exterior shade
  // (eaves, porches, the underside of vehicles) must never pick it up.
  const interiorAt = (x, y, z) => {
    for (const b of interiorBoxes) {
      if (y < b.y0 || y > b.y1) continue;
      const rx = x - b.cx, rz = z - b.cz;
      const lx = rx * b.cs - rz * b.sn, lz = rx * b.sn + rz * b.cs;
      if (lx >= b.x0 && lx <= b.x1 && lz >= b.z0 && lz <= b.z1) return true;
    }
    return false;
  };
  // Precompute world envelopes + local frames so rotated (yaw) colliders occlude exactly.
  const occluders = [];
  for (const c of colliders) {
    if (c.noRay || c.max[1] - c.min[1] <= 0.14) continue;
    const yaw = c.yaw || 0;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const cx = (c.min[0] + c.max[0]) / 2, cz = (c.min[2] + c.max[2]) / 2;
    const hx = (c.max[0] - c.min[0]) / 2, hz = (c.max[2] - c.min[2]) / 2;
    const ex = Math.abs(cs) * hx + Math.abs(sn) * hz, ez = Math.abs(sn) * hx + Math.abs(cs) * hz;
    occluders.push({ min: c.min, max: c.max, yaw, cs, sn, cx, cz, x0: cx - ex, x1: cx + ex, z0: cz - ez, z1: cz + ez });
  }
  const CELL = 8;
  const grid = new Map();
  for (const o of occluders) {
    for (let gx = Math.floor(o.x0 / CELL); gx <= Math.floor(o.x1 / CELL); gx++) {
      for (let gz = Math.floor(o.z0 / CELL); gz <= Math.floor(o.z1 / CELL); gz++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(o);
      }
    }
  }
  const sunDir = new THREE.Vector3(...sunPos).normalize();
  const skyDirs = [
    [0, 1, 0],
    [0.45, 0.85, 0.25], [-0.45, 0.85, 0.25],
    [0.25, 0.85, -0.45], [-0.25, 0.85, -0.45],
  ];

  function rayBlocked(ox, oy, oz, dx, dy, dz, maxDist = 48) {
    const endX = ox + dx * maxDist, endY = oy + dy * maxDist, endZ = oz + dz * maxDist;
    const minX = Math.min(ox, endX), maxX = Math.max(ox, endX);
    const minZ = Math.min(oz, endZ), maxZ = Math.max(oz, endZ);
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
      for (let gz = Math.floor(minZ / CELL); gz <= Math.floor(maxZ / CELL); gz++) {
        const list = grid.get(`${gx},${gz}`);
        if (!list) continue;
        for (const o of list) {
          if (o.x1 < minX || o.x0 > maxX || o.z1 < minZ || o.z0 > maxZ) continue;
          let lx = ox, lz = oz, ldx = dx, ldz = dz;
          if (o.yaw) {
            const rx = ox - o.cx, rz = oz - o.cz;
            lx = o.cx + rx * o.cs - rz * o.sn;
            lz = o.cz + rx * o.sn + rz * o.cs;
            ldx = dx * o.cs - dz * o.sn;
            ldz = dx * o.sn + dz * o.cs;
          }
          let tmin = 0.04, tmax = maxDist, hit = true;
          const lo = [lx, oy, lz], ld = [ldx, dy, ldz];
          for (let a = 0; a < 3; a++) {
            if (Math.abs(ld[a]) < 1e-6) {
              if (lo[a] < o.min[a] || lo[a] > o.max[a]) { hit = false; break; }
            } else {
              let t1 = (o.min[a] - lo[a]) / ld[a], t2 = (o.max[a] - lo[a]) / ld[a];
              if (t1 > t2) [t1, t2] = [t2, t1];
              if (t1 > tmin) tmin = t1;
              if (t2 < tmax) tmax = t2;
              if (tmin > tmax) { hit = false; break; }
            }
          }
          if (hit) return true;
        }
      }
    }
    return false;
  }

  function nearbyOccluders(x, z) {
    const out = new Set();
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const o of grid.get(`${gx + dx},${gz + dz}`) || []) out.add(o);
      }
    }
    return out;
  }

  function shadeGeometry(geometry) {
    const pos = geometry.attributes.position;
    const nrm = geometry.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
      const ox = x + nx * 0.06, oy = y + ny * 0.06, oz = z + nz * 0.06;

      const sunDot = Math.max(0, nx * sunDir.x + ny * sunDir.y + nz * sunDir.z);
      const sunVis = sunDot > 0.02 && !rayBlocked(ox, oy, oz, sunDir.x, sunDir.y, sunDir.z, 90) ? 1 : 0;

      let skyOpen = 0;
      for (const d of skyDirs) {
        if (!rayBlocked(ox, oy, oz, d[0], d[1], d[2], 32)) skyOpen++;
      }
      const skyFrac = skyOpen / skyDirs.length;
      const indoor = interiorAt(x, y, z) ? 1 : 0;

      let aoPenalty = 0;
      for (const o of nearbyOccluders(x, z)) {
        let lx = x, lz = z;
        if (o.yaw) {
          const rx = x - o.cx, rz = z - o.cz;
          lx = o.cx + rx * o.cs - rz * o.sn;
          lz = o.cz + rx * o.sn + rz * o.cs;
        }
        // The surface resting on top of this box is not occluded by it.
        if (ny > 0.7 && Math.abs(y - o.max[1]) < 0.08 &&
          lx >= o.min[0] - 0.1 && lx <= o.max[0] + 0.1 && lz >= o.min[2] - 0.1 && lz <= o.max[2] + 0.1) continue;
        const ddx = Math.max(o.min[0] - lx, 0, lx - o.max[0]);
        const ddy = Math.max(o.min[1] - oy, 0, oy - o.max[1]);
        const ddz = Math.max(o.min[2] - lz, 0, lz - o.max[2]);
        const dist = Math.hypot(ddx, ddy, ddz);
        if (dist < 1.2) aoPenalty = Math.max(aoPenalty, (1 - dist / 1.2) * 0.27);
      }

      let lampR = 0, lampG = 0, lampB = 0;
      for (const lp of lampSpecs) {
        const ldx = lp.pos[0] - x, ldy = lp.pos[1] - y, ldz = lp.pos[2] - z;
        const d2 = ldx * ldx + ldy * ldy + ldz * ldz;
        const maxR = lp.radius || 22;
        if (d2 > maxR * maxR) continue;
        const d = Math.sqrt(d2) + 0.6;
        const att = Math.pow(1 - Math.min(1, d / maxR), 1.9) * lp.bakeGain;
        const ndl = clamp((nx * ldx + ny * ldy + nz * ldz) / d * 0.5 + 0.5, 0.3, 1.0);
        // Indoors a share of every fixture bounces off walls and ceilings, so
        // surfaces facing away from the bulb (ceilings, stair risers) still read.
        const bounce = indoor * Math.pow(1 - Math.min(1, d / (maxR * 1.7)), 1.3) * lp.bakeGain * INTERIOR_BOUNCE;
        lampR += lp.rgb[0] * (att * ndl + bounce);
        lampG += lp.rgb[1] * (att * ndl + bounce);
        lampB += lp.rgb[2] * (att * ndl + bounce);
      }

      // Clear-day grade: cool sky fill, warm direct sun, warm practicals indoors.
      const ao = 1.0 - aoPenalty * (indoor ? 0.65 : 1);
      const amb = 0.41 + skyFrac * 0.25 + indoor * INTERIOR_FILL;
      const sunTerm = sunVis * sunDot;
      const lo = 0.3 + indoor * 0.16;
      colors[i * 3] = clamp((amb * 0.96 + sunTerm * 0.50 + lampR) * ao, lo, 1.1);
      colors[i * 3 + 1] = clamp((amb * 0.98 + sunTerm * 0.44 + lampG) * ao, lo, 1.06);
      colors[i * 3 + 2] = clamp((amb * 1.04 + sunTerm * 0.34 + lampB) * ao, lo + 0.01, 1.02);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  return { shadeGeometry };
}

// Clear desert sky panorama with soft cumulus bands and a sun glow (feeds PMREM).
export function nuketownDaySky(sunPos) {
  const width = 2048, height = 1024;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, height);
  const sun = new THREE.Vector3(...sunPos).normalize();
  const hash = (x, y) => { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); };
  const vnoise = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = smooth(0, 1, x - ix), fy = smooth(0, 1, y - iy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (x, y) => {
    let v = 0, amp = 0.5;
    for (let i = 0; i < 5; i++) { v += amp * vnoise(x, y); x = x * 2.03 + 17.3; y = y * 2.03 + 9.1; amp *= 0.5; }
    return v;
  };
  for (let py = 0; py < height; py++) {
    const theta = (py / (height - 1)) * Math.PI;
    const sinT = Math.sin(theta), y = Math.cos(theta);
    for (let px = 0; px < width; px++) {
      const phi = (px / (width - 1) - 0.5) * 2 * Math.PI;
      const x = sinT * Math.cos(phi), z = sinT * Math.sin(phi);
      let r, g, b;
      if (y >= 0) {
        const t = Math.pow(y, 0.55);
        r = 206 + (58 - 206) * t;
        g = 221 + (118 - 221) * t;
        b = 236 + (202 - 236) * t;
        const inv = 1 / (y + 0.14);
        const c = fbm(x * inv * 1.5 + 3.1, z * inv * 1.5 + 1.7);
        const cover = smooth(0.50, 0.74, c) * smooth(0.015, 0.2, y) * (1 - smooth(0.6, 0.95, y)) * 0.88;
        r += (252 - r) * cover;
        g += (251 - g) * cover;
        b += (250 - b) * cover;
        const sd = Math.max(0, x * sun.x + y * sun.y + z * sun.z);
        const glow = Math.pow(sd, 20) * 0.42 + Math.pow(sd, 600) * 1.0;
        r += 255 * glow * 0.55;
        g += 244 * glow * 0.55;
        b += 214 * glow * 0.55;
      } else {
        const t = Math.min(1, -y * 5);
        r = 206 + (188 - 206) * t;
        g = 221 + (172 - 221) * t;
        b = 236 + (140 - 236) * t;
      }
      const i = (py * width + px) * 4;
      pixels.data[i] = clamp(r, 0, 255);
      pixels.data[i + 1] = clamp(g, 0, 255);
      pixels.data[i + 2] = clamp(b, 0, 255);
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
