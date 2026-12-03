// Golden-Hour Airport atmosphere, dramatic Solstice-grade sunset panorama sky (driving PMREM IBL),
// offline vertex-color GI + deep contact AO baker, and Solstice Hotel-style volumetric
// light shafts & additive lamp glow halos (via gltf-scene.js userData.ghShader).

import { createCanvas } from '@napi-rs/canvas';
import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;

export const TERMINAL_ATMOSPHERE = {
  // Low-angle dramatic Solstice sunset from SW (~16° elevation) pouring rich warm amber
  // rays across the Tarmac, through the Glass Boarding Hallway, and into the Atrium Skylights!
  sun: [-118, 36, 86],
  sunColor: 0xffad62,
  sunIntensity: 4.6,
  // Match Solstice Hotel's dramatic low hemisphere fill so warm interior fixtures & golden sun pop!
  sky: [0.50, 0.62, 0.80],
  ground: [0.38, 0.28, 0.21],
  hemisphere: 0.42,
  environmentIntensity: 0.72,
  viewIntensity: 0.96,
  background: '6d5041',
  fogColor: '6a4d3e',
  fogDensity: 0.0021,
};

// Dramatic Solstice Golden-Hour Airport sky panorama (glowing peach-amber sunset horizon,
// warm sunlit cumulus clouds, deep twilight indigo zenith). Feeds PMREM reflections!
export function terminalGoldenSky(sunPos) {
  const width = 2048, height = 1024;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, height);
  const sun = new THREE.Vector3(...sunPos).normalize();

  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hash = (x, y, z) => { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); };
  const noise = (x, y, z) => {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = smooth(0, 1, x - ix), fy = smooth(0, 1, y - iy), fz = smooth(0, 1, z - iz);
    let s = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++)
      s += hash(ix + a, iy + b, iz + c) * (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (c ? fz : 1 - fz);
    return s;
  };

  for (let py = 0; py < height; py++) {
    const theta = (py / (height - 1)) * Math.PI;
    const sinT = Math.sin(theta), y = Math.cos(theta);
    const h = Math.max(0, y);
    const high = smooth(0, 0.70, h);
    const mid = smooth(0, 0.26, h);
    const groundFade = smooth(-0.12, 0.02, y);

    for (let px = 0; px < width; px++) {
      const phi = (px / (width - 1) - 0.5) * 2 * Math.PI;
      const x = sinT * Math.cos(phi), z = sinT * Math.sin(phi);
      const dot = x * sun.x + y * sun.y + z * sun.z;

      let cloud = 0, amp = 0.54, freq = 2.7;
      for (let o = 0; o < 5; o++) {
        cloud += noise(x * freq + 11, y * freq * 1.2 + 5, z * freq + 19) * amp;
        freq *= 2.04; amp *= 0.5;
      }
      const cloudMask = smooth(0.38, 0.67, cloud) * smooth(0.01, 0.14, h) * (1 - smooth(0.58, 0.90, h)) * 0.90;
      const cloudRim = smooth(0.32, 0.56, cloud) * Math.pow(Math.max(0, dot), 2.8);

      // Rich Solstice twilight sunset palette: blazing peach-gold sunset -> rose dusk -> deep cobalt zenith
      const warmAzimuth = Math.pow(Math.max(0, dot * 0.5 + 0.5), 2.1) * Math.exp(-h * 2.8);
      const horizonCool = [148, 134, 152];
      const horizonWarm = [255, 158, 86];
      const midSky = [88, 108, 152];
      const zenith = [22, 42, 78];
      const groundTint = [72, 56, 48];

      const halo = Math.exp((dot - 1) * 20) * 0.72 + Math.exp((dot - 1) * 4.8) * 0.30;
      const disc = smooth(Math.cos(0.017), Math.cos(0.006), dot) * 1.2;

      const idx = (py * width + px) * 4;
      for (let c = 0; c < 3; c++) {
        const hor = horizonCool[c] + (horizonWarm[c] - horizonCool[c]) * warmAzimuth;
        let col = hor + (midSky[c] - hor) * mid;
        col = col + (zenith[c] - col) * high;
        const cloudLit = [255, 198, 138][c] * (0.55 + 0.45 * warmAzimuth) + [55, 22, 0][c] * cloudRim;
        const cloudDark = [86, 82, 108][c];
        const cloudCol = cloudDark + (cloudLit - cloudDark) * smooth(0.32, 0.68, 1 - cloud + warmAzimuth * 0.55);
        col += (cloudCol - col) * cloudMask;
        col = groundTint[c] + (col - groundTint[c]) * groundFade;
        col += ([255, 212, 146][c] - col * 0.18) * Math.min(1.0, halo * 0.72) + [255, 240, 200][c] * disc;
        pixels.data[idx + c] = Math.round(clamp(col, 0, 255));
      }
      pixels.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

// Subdivide large triangles so baked vertex-color GI/AO & warm lamp pools resolve crisply
export function subdivideLargeTriangles(geo, maxEdge = 3.2, maxPasses = 3) {
  let current = geo.index ? geo.toNonIndexed() : geo.clone();
  for (let pass = 0; pass < maxPasses; pass++) {
    const pos = current.attributes.position;
    const nrm = current.attributes.normal;
    const uv = current.attributes.uv;
    const triCount = pos.count / 3;
    const outPos = [], outNrm = [], outUv = [];
    let splitAny = false;
    const pushV = (p, n, u) => { outPos.push(p[0], p[1], p[2]); outNrm.push(n[0], n[1], n[2]); outUv.push(u[0], u[1]); };
    const getP = i => [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const getN = i => [nrm.getX(i), nrm.getY(i), nrm.getZ(i)];
    const getU = i => [uv.getX(i), uv.getY(i)];
    const mid = (a, b) => a.map((v, k) => (v + b[k]) * 0.5);
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

    for (let t = 0; t < triCount; t++) {
      const i0 = t * 3, i1 = i0 + 1, i2 = i0 + 2;
      const p0 = getP(i0), p1 = getP(i1), p2 = getP(i2);
      const n0 = getN(i0), n1 = getN(i1), n2 = getN(i2);
      const u0 = getU(i0), u1 = getU(i1), u2 = getU(i2);
      const d01 = dist(p0, p1), d12 = dist(p1, p2), d20 = dist(p2, p0);
      const longest = Math.max(d01, d12, d20);
      if (longest <= maxEdge) {
        pushV(p0, n0, u0); pushV(p1, n1, u1); pushV(p2, n2, u2);
        continue;
      }
      splitAny = true;
      if (d01 >= d12 && d01 >= d20) {
        const pm = mid(p0, p1), nm = mid(n0, n1), um = mid(u0, u1);
        pushV(p0, n0, u0); pushV(pm, nm, um); pushV(p2, n2, u2);
        pushV(pm, nm, um); pushV(p1, n1, u1); pushV(p2, n2, u2);
      } else if (d12 >= d01 && d12 >= d20) {
        const pm = mid(p1, p2), nm = mid(n1, n2), um = mid(u1, u2);
        pushV(p0, n0, u0); pushV(p1, n1, u1); pushV(pm, nm, um);
        pushV(p0, n0, u0); pushV(pm, nm, um); pushV(p2, n2, u2);
      } else {
        const pm = mid(p2, p0), nm = mid(n2, n0), um = mid(u2, u0);
        pushV(p0, n0, u0); pushV(p1, n1, u1); pushV(pm, nm, um);
        pushV(pm, nm, um); pushV(p1, n1, u1); pushV(p2, n2, u2);
      }
    }
    if (!splitAny) break;
    const next = new THREE.BufferGeometry();
    next.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
    next.setAttribute('normal', new THREE.Float32BufferAttribute(outNrm, 3));
    next.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
    current = next;
  }
  return current;
}

// Fast spatial-grid raycaster for offline baked GI / sun occlusion / deep contact AO
export function createTerminalLightingBaker(colliders, lampSpecs, sunPos) {
  const occluders = colliders.filter(c => !c.noRay && (c.max[1] - c.min[1]) > 0.14);
  const grid = new Map();
  for (let i = 0; i < occluders.length; i++) {
    const c = occluders[i];
    for (let gx = Math.floor(c.min[0] / 8); gx <= Math.floor(c.max[0] / 8); gx++) {
      for (let gz = Math.floor(c.min[2] / 8); gz <= Math.floor(c.max[2] / 8); gz++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(c);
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
    const gx0 = Math.floor(minX / 8), gx1 = Math.floor(maxX / 8);
    const gz0 = Math.floor(minZ / 8), gz1 = Math.floor(maxZ / 8);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const list = grid.get(`${gx},${gz}`);
        if (!list) continue;
        for (const c of list) {
          if (c.max[0] < minX || c.min[0] > maxX || c.max[2] < minZ || c.min[2] > maxZ) continue;
          let tmin = 0.04, tmax = maxDist;
          const o = [ox, oy, oz], d = [dx, dy, dz];
          let hit = true;
          for (let a = 0; a < 3; a++) {
            if (Math.abs(d[a]) < 1e-6) {
              if (o[a] < c.min[a] || o[a] > c.max[a]) { hit = false; break; }
            } else {
              let t1 = (c.min[a] - o[a]) / d[a], t2 = (c.max[a] - o[a]) / d[a];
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
    const gx = Math.floor(x / 8), gz = Math.floor(z / 8);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const c of grid.get(`${gx + dx},${gz + dz}`) || []) out.add(c);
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

      // 1. Direct Golden-Hour Sun Visibility
      const sunDot = Math.max(0, nx * sunDir.x + ny * sunDir.y + nz * sunDir.z);
      const sunVis = sunDot > 0.02 && !rayBlocked(ox, oy, oz, sunDir.x, sunDir.y, sunDir.z, 90) ? 1 : 0;

      // 2. Multi-Ray Sky Hemisphere Visibility (distinguishes sunlit outdoor / skylight atrium vs cozy interior)
      let skyOpen = 0;
      for (const d of skyDirs) {
        if (!rayBlocked(ox, oy, oz, d[0], d[1], d[2], 32)) skyOpen++;
      }
      const skyFrac = skyOpen / skyDirs.length;

      // 3. Rich Contact AO near wall-floor corners, under wings, & around desks/furniture
      let aoPenalty = 0;
      for (const c of nearbyOccluders(x, z)) {
        if (ny > 0.7 && Math.abs(y - c.max[1]) < 0.08 && x >= c.min[0] - 0.1 && x <= c.max[0] + 0.1 && z >= c.min[2] - 0.1 && z <= c.max[2] + 0.1) continue;
        const dx = Math.max(c.min[0] - ox, 0, ox - c.max[0]);
        const dy = Math.max(c.min[1] - oy, 0, oy - c.max[1]);
        const dz = Math.max(c.min[2] - oz, 0, oz - c.max[2]);
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 1.55) {
          aoPenalty = Math.max(aoPenalty, (1 - dist / 1.55) * 0.36);
        }
      }
      // Subtle floor/ceiling vertical corner AO gradient
      if (Math.abs(ny) < 0.4) {
        const floorDist = Math.min(Math.abs(y - 0), Math.abs(y - 3.2), Math.abs(y - 5.8));
        if (floorDist < 0.80) aoPenalty = Math.max(aoPenalty, (1 - floorDist / 0.80) * 0.22);
      }

      // 4. Warm Interior Architectural Lamp Bounce Pools (golden Solstice warmth!)
      let lampR = 0, lampG = 0, lampB = 0;
      for (const lp of lampSpecs) {
        const ldx = lp.pos[0] - x, ldy = lp.pos[1] - y, ldz = lp.pos[2] - z;
        const d2 = ldx * ldx + ldy * ldy + ldz * ldz;
        const maxR = lp.radius || 22;
        if (d2 > maxR * maxR) continue;
        const d = Math.sqrt(d2) + 0.6;
        const att = Math.pow(1 - Math.min(1, d / maxR), 1.9) * lp.bakeGain;
        const ndl = clamp((nx * ldx + ny * ldy + nz * ldz) / d * 0.55 + 0.45, 0.22, 1.0);
        lampR += lp.rgb[0] * att * ndl;
        lampG += lp.rgb[1] * att * ndl;
        lampB += lp.rgb[2] * att * ndl;
      }

      // Rich Solstice warm-vs-cool contrast: golden sunlit surfaces + warm amber indoor pools + cool twilight crevices
      const ao = 1.0 - aoPenalty;
      const baseR = (0.37 + skyFrac * 0.22 + sunVis * sunDot * 0.38 + lampR) * ao;
      const baseG = (0.35 + skyFrac * 0.24 + sunVis * sunDot * 0.27 + lampG) * ao;
      const baseB = (0.38 + skyFrac * 0.31 + sunVis * sunDot * 0.14 + lampB) * ao;

      colors[i * 3] = clamp(baseR, 0.24, 1.08);
      colors[i * 3 + 1] = clamp(baseG, 0.23, 1.02);
      colors[i * 3 + 2] = clamp(baseB, 0.26, 0.98);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  return { shadeGeometry };
}

// Solstice Hotel-style soft volumetric golden sunbeam shafts (rendered via gltf-scene.js userData.ghShader)
export function createVolumetricShaftsMesh(shaftSpecs) {
  const positions = [], normals = [], uvs = [];
  const sun = new THREE.Vector3(...TERMINAL_ATMOSPHERE.sun).normalize();
  const down = sun.clone().negate();

  for (const s of shaftSpecs) {
    const origin = new THREE.Vector3(...s.pos);
    const len = s.length || 14;
    const w = s.width || 4.0;
    const right = s.axis === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    for (const dirRight of [right, new THREE.Vector3(-right.z, 0, right.x)]) {
      const half = dirRight.clone().multiplyScalar(w * 0.5);
      const topL = origin.clone().sub(half);
      const topR = origin.clone().add(half);
      const botL = topL.clone().addScaledVector(down, len);
      const botR = topR.clone().addScaledVector(down, len);
      const nrm = new THREE.Vector3().crossVectors(dirRight, down).normalize();
      const push = (v, u, vt) => {
        positions.push(v.x, v.y, v.z);
        normals.push(nrm.x, nrm.y, nrm.z);
        uvs.push(u, vt);
      };
      push(topL, 0, 1); push(botL, 0, 0); push(botR, 1, 0);
      push(topL, 0, 1); push(botR, 1, 0); push(topR, 1, 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const mat = new THREE.MeshBasicMaterial({ color: 0xffc87a, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide });
  mat.name = 'term-volumetric-shaft';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terminal-sun-shafts';
  mesh.userData.ghRender = { castShadow: false, receiveShadow: false, renderOrder: 8 };
  mesh.userData.ghShader = {
    uniforms: { uR: 1.0, uG: 0.72, uB: 0.36, uOpacity: 0.22 },
    vertex: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragment: `
      uniform float uR;
      uniform float uG;
      uniform float uB;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float edgeX = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
        float fadeY = smoothstep(0.0, 0.38, vUv.y) * (1.0 - smoothstep(0.84, 1.0, vUv.y));
        float viewFade = smoothstep(0.05, 0.50, abs(dot(normalize(vN), normalize(vV))));
        float streak = 0.78 + 0.22 * sin(vUv.x * 22.0 + vUv.y * 4.5);
        float a = edgeX * edgeX * fadeY * viewFade * streak * uOpacity;
        gl_FragColor = vec4(vec3(uR, uG, uB) * a, a);
      }
    `,
  };
  return mesh;
}

// Soft glowing additive light halos (for chandeliers, sconces, floor lamps, floodlights, runway beacons)
export function createLightHalosMesh(haloSpecs) {
  const positions = [], normals = [], uvs = [], colors = [];
  for (const h of haloSpecs) {
    const [cx, cy, cz] = h.pos;
    const r = h.radius || 0.9;
    const [cr, cg, cb] = h.color || [1.0, 0.80, 0.46];
    const axes = [
      [[r, 0, 0], [0, r, 0], [0, 0, 1]],
      [[0, 0, r], [0, r, 0], [1, 0, 0]],
      [[r, 0, 0], [0, 0, r], [0, 1, 0]],
    ];
    for (const [u, v, n] of axes) {
      const p = (su, sv) => [cx + u[0] * su + v[0] * sv, cy + u[1] * su + v[1] * sv, cz + u[2] * su + v[2] * sv];
      const push = (pt, uu, vv) => {
        positions.push(...pt);
        normals.push(...n);
        uvs.push(uu, vv);
        colors.push(cr, cg, cb);
      };
      push(p(-1, -1), 0, 0); push(p(1, -1), 1, 0); push(p(1, 1), 1, 1);
      push(p(-1, -1), 0, 0); push(p(1, 1), 1, 1); push(p(-1, 1), 0, 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide });
  mat.name = 'term-light-halos';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terminal-light-halos';
  mesh.userData.ghRender = { castShadow: false, receiveShadow: false, renderOrder: 9 };
  mesh.userData.ghShader = {
    uniforms: { uIntensity: 0.30 },
    vertex: `
      attribute vec3 color;
      varying vec2 vUv;
      varying vec3 vCol;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vCol = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragment: `
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vCol;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float d = length(vUv - vec2(0.5)) * 2.0;
        float glow = exp(-d * d * 4.8) * (1.0 - smoothstep(0.72, 1.0, d));
        float viewFade = smoothstep(0.12, 0.58, abs(dot(normalize(vN), normalize(vV))));
        float a = glow * viewFade * uIntensity;
        gl_FragColor = vec4(vCol * a, a);
      }
    `,
  };
  return mesh;
}
