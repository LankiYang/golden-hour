// Shared construction kit for the Nuketown map source: local-frame pens (every
// box is authored in a yawed frame and exported as geometry + an OBB collider),
// walls with openings, window/door trim and gable roofs.

import * as THREE from 'three';

// Exterior wall thickness, ground-floor level, upper-floor level, wall top.
export const T = 0.18, F0 = 0.18, H1 = 3.25, TOP = 6.32;

const r4 = v => Math.round(v * 1e4) / 1e4;

// Dominant-axis world/local box projection so textures keep a constant texel density.
export function applyBoxUV(geo, tileMeters = 2) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
    if (ay >= ax && ay >= az) {
      uv[i * 2] = x / tileMeters;
      uv[i * 2 + 1] = z / tileMeters;
    } else if (ax >= az) {
      uv[i * 2] = z / tileMeters;
      uv[i * 2 + 1] = y / tileMeters;
    } else {
      uv[i * 2] = x / tileMeters;
      uv[i * 2 + 1] = y / tileMeters;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export function createKit(materials) {
  const colliders = [];
  const buckets = new Map();
  const halos = [];
  const lamps = [];
  const navSeeds = [];
  const glassPanes = []; // destructible panes authored in a pen's local frame

  const pushGeo = (g, mat) => {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const k of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    }
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat).push(g);
  };

  // A pen authors geometry in a local frame centred at (cx, cz) and rotated by
  // ry about Y (three.js rotation.y). Colliders are emitted as OBBs (yaw).
  const makePen = (cx, cz, ry = 0) => {
    const cs = Math.cos(ry), sn = Math.sin(ry);
    const toWorld = (lx, lz) => [cx + lx * cs + lz * sn, cz - lx * sn + lz * cs];
    const pen = {
      cx, cz, ry, toWorld,
      geo(g, mat) {
        if (ry) g.rotateY(ry);
        if (cx || cz) g.translate(cx, 0, cz);
        pushGeo(g, mat);
      },
      collider(x0, y0, z0, x1, y1, z1, opts = {}) {
        const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
        const minZ = Math.min(z0, z1), maxZ = Math.max(z0, z1);
        const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
        const hx = (maxX - minX) / 2, hz = (maxZ - minZ) / 2;
        const [wx, wz] = toWorld((minX + maxX) / 2, (minZ + maxZ) / 2);
        const c = {
          min: [r4(wx - hx), r4(minY), r4(wz - hz)],
          max: [r4(wx + hx), r4(maxY), r4(wz + hz)],
          noMove: !!opts.noMove,
          noRay: !!opts.noRay,
          surf: opts.surf || 'concrete',
        };
        if (ry) c.yaw = r4(ry);
        colliders.push(c);
        return c;
      },
      box(x0, y0, z0, x1, y1, z1, mat, opts = {}) {
        const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
        const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
        const minZ = Math.min(z0, z1), maxZ = Math.max(z0, z1);
        const w = maxX - minX, h = maxY - minY, d = maxZ - minZ;
        if (w < 1e-4 || h < 1e-4 || d < 1e-4) return;
        const g = new THREE.BoxGeometry(w, h, d).translate((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
        applyBoxUV(g, opts.tile || mat.userData.tile || 2);
        pen.geo(g, mat);
        if (opts.solid !== false) pen.collider(minX, minY, minZ, maxX, maxY, maxZ, opts);
      },
      // Collider-only box (invisible walls, railings, roof shells).
      blocker(x0, y0, z0, x1, y1, z1, opts = {}) {
        pen.collider(x0, y0, z0, x1, y1, z1, opts);
      },
      cyl(x, y, z, r, len, axis, mat, segs = 14, rTop = r) {
        const g = new THREE.CylinderGeometry(rTop, r, len, segs);
        if (axis === 'x') g.rotateZ(Math.PI / 2);
        else if (axis === 'z') g.rotateX(Math.PI / 2);
        g.translate(x, y, z);
        applyBoxUV(g, mat.userData.tile || 2);
        pen.geo(g, mat);
      },
      // Flat polygon in the local XZ plane (fan triangulation), facing up.
      flat(pts, y, mat, tile) {
        const pos = [];
        for (let i = 1; i < pts.length - 1; i++) {
          const a = pts[0], b = pts[i], c = pts[i + 1];
          const ny = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
          const order = ny >= 0 ? [a, b, c] : [a, c, b];
          for (const p of order) pos.push(p[0], y, p[1]);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.computeVertexNormals();
        applyBoxUV(g, tile || mat.userData.tile || 2);
        pen.geo(g, mat);
      },
      // Triangular prism: the triangle (p0, p1, p2) is given as [span, y] pairs and
      // extruded along `axis` from a0 to a1 (axis 'x' -> span is z, axis 'z' -> span is x).
      prism(axis, a0, a1, p0, p1, p2, mat) {
        const P = (a, p) => axis === 'x' ? [a, p[1], p[0]] : [p[0], p[1], a];
        const tris = [];
        const quad = (a, b, c, d) => tris.push([a, b, c], [a, c, d]);
        quad(P(a0, p0), P(a0, p1), P(a0, p2), P(a0, p2));
        quad(P(a1, p0), P(a1, p2), P(a1, p1), P(a1, p1));
        quad(P(a0, p0), P(a1, p0), P(a1, p1), P(a0, p1));
        quad(P(a0, p1), P(a1, p1), P(a1, p2), P(a0, p2));
        quad(P(a0, p2), P(a1, p2), P(a1, p0), P(a0, p0));
        const pos = [];
        // Orient every face away from the prism centroid so the winding is always outward.
        const all = [P(a0, p0), P(a0, p1), P(a0, p2), P(a1, p0), P(a1, p1), P(a1, p2)];
        const C = [0, 1, 2].map(k => all.reduce((s, v) => s + v[k], 0) / 6);
        for (const t of tris) {
          const [a, b, c] = t;
          const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
          const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const mx = (a[0] + b[0] + c[0]) / 3 - C[0], my = (a[1] + b[1] + c[1]) / 3 - C[1], mz = (a[2] + b[2] + c[2]) / 3 - C[2];
          const order = nx * mx + ny * my + nz * mz >= 0 ? [a, b, c] : [a, c, b];
          for (const v of order) pos.push(...v);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.computeVertexNormals();
        applyBoxUV(g, mat.userData.tile || 2);
        pen.geo(g, mat);
      },
    };
    return pen;
  };

  // Wall with rectangular openings.
  //   axis 'x': runs along local x at z = coord; axis 'z': runs along local z at x = coord.
  //   out = ±1: exterior wall (two layers: siding outside, plaster inside), coord is the outer face.
  //   out = 0: interior partition (single layer centred on coord).
  //   openings: [{ a0, a1, y0, y1 }] along the wall axis.
  //   Corner joints (lap): the wall that owns a corner (cap) stops its inner layer short by
  //   tI, and the abutting wall (lap) runs its siding tI further so only siding shows outside.
  const wall = (pen, axis, coord, a0, a1, y0, y1, { out = 0, matOut, matIn, thick = T, openings = [], surf = 'wood', cap = false, lap = false } = {}) => {
    const tO = out ? thick * 0.55 : thick, tI = out ? thick * 0.45 : 0;
    const seg = (s0, s1, yy0, yy1) => {
      if (s1 - s0 < 1e-3 || yy1 - yy0 < 1e-3) return;
      const put = (c0, c1, mat, opts, e0 = 0, e1 = 0) => {
        if (axis === 'x') pen.box(s0 + e0, yy0, c0, s1 + e1, yy1, c1, mat, opts);
        else pen.box(c0, yy0, s0 + e0, c1, yy1, s1 + e1, mat, opts);
      };
      const at0 = s0 === a0, at1 = s1 === a1;
      if (out) {
        put(out > 0 ? coord - tO : coord, out > 0 ? coord : coord + tO, matOut, { surf }, lap && at0 ? -tI : 0, lap && at1 ? tI : 0);
        put(out > 0 ? coord - thick : coord + tO, out > 0 ? coord - tO : coord + thick, matIn, { solid: false }, cap && at0 ? tI : 0, cap && at1 ? -tI : 0);
      } else {
        put(coord - thick / 2, coord + thick / 2, matOut, { surf });
      }
    };
    const ops = [...openings].filter(o => o.a1 > a0 && o.a0 < a1).sort((p, q) => p.a0 - q.a0);
    let cur = a0;
    for (const o of ops) {
      seg(cur, o.a0, y0, y1);
      seg(o.a0, o.a1, y0, o.y0);
      seg(o.a0, o.a1, o.y1, y1);
      cur = o.a1;
    }
    seg(cur, a1, y0, y1);
  };

  // Painted casing + sash bars around an exterior opening (decor only).
  const trimOpening = (pen, axis, coord, out, o, { door = false } = {}) => {
    const m = materials.trim, w = 0.08, d = 0.035;
    const c0 = out > 0 ? coord : coord - d, c1 = out > 0 ? coord + d : coord;
    const put = (s0, s1, yy0, yy1) => {
      if (axis === 'x') pen.box(s0, yy0, c0, s1, yy1, c1, m, { solid: false });
      else pen.box(c0, yy0, s0, c1, yy1, s1, m, { solid: false });
    };
    put(o.a0 - w, o.a0, o.y0, o.y1 + w);
    put(o.a1, o.a1 + w, o.y0, o.y1 + w);
    put(o.a0, o.a1, o.y1, o.y1 + w);
    if (door) {
      put(o.a0 - w, o.a1 + w, o.y0 - 0.04, o.y0);
    } else {
      put(o.a0 - w - 0.04, o.a1 + w + 0.04, o.y0 - 0.07, o.y0);
      const ym = (o.y0 + o.y1) / 2, am = (o.a0 + o.a1) / 2, t = 0.035;
      put(o.a0, o.a1, ym - t / 2, ym + t / 2);
      if (o.a1 - o.a0 > 1.5) {
        const n = Math.max(2, Math.round((o.a1 - o.a0) / 1.1));
        for (let i = 1; i < n; i++) {
          const a = o.a0 + (o.a1 - o.a0) * i / n;
          put(a - t / 2, a + t / 2, o.y0, o.y1);
        }
      } else {
        put(am - t / 2, am + t / 2, o.y0, o.y1);
      }
    }
  };

  // Gable roof with the ridge along `axis` ('x' or 'z'), plus stepped colliders.
  const gableRoof = (pen, x0, x1, z0, z1, yBase, rise, axis, mat, { eave = 0.4, rake = 0.3, gableMat = null, thick = 0.14, steps = 8, wallT = T, eaveNeg = eave, eavePos = eave, rakeA0 = rake, rakeA1 = rake } = {}) => {
    const a0 = axis === 'x' ? x0 : z0, a1 = axis === 'x' ? x1 : z1;
    const s0 = axis === 'x' ? z0 : x0, s1 = axis === 'x' ? z1 : x1;
    const mid = (s0 + s1) / 2, half = (s1 - s0) / 2;
    const pitch = Math.atan2(rise, half);
    // eaveNeg/eavePos/rakeA0/rakeA1 shorten the visual slab only (a roof that dies into a
    // wall); the stepped shell colliders below keep using eave and rake.
    const alongLen = a1 - a0 + rakeA0 + rakeA1, alongMid = (a0 - rakeA0 + a1 + rakeA1) / 2;
    for (const sign of [-1, 1]) {
      const len = Math.hypot(rise, half) + (sign < 0 ? eaveNeg : eavePos) / Math.cos(pitch);
      const g = axis === 'x'
        ? new THREE.BoxGeometry(alongLen, thick, len)
        : new THREE.BoxGeometry(len, thick, alongLen);
      applyBoxUV(g, mat.userData.tile || 2);
      if (axis === 'x') g.rotateX(sign * pitch);
      else g.rotateZ(-sign * pitch);
      const off = (len / 2) * Math.cos(pitch);
      const yc = yBase + rise - (len / 2) * Math.sin(pitch) + thick * 0.5;
      if (axis === 'x') g.translate(alongMid, yc, mid + sign * off);
      else g.translate(mid + sign * off, yc, alongMid);
      pen.geo(g, mat);
      // Stepped shell collider (bullets / grenades only; nobody can get up here).
      for (let i = 0; i < steps; i++) {
        const w0 = half * i / steps, w1 = half * (i + 1) / steps + (i === steps - 1 ? eave : 0);
        const top = yBase + rise * (1 - (i + 0.5) / steps) + thick;
        const lo = mid + sign * w0, hi = mid + sign * w1;
        if (axis === 'x') pen.blocker(a0 - rake, top - 0.45, lo, a1 + rake, top, hi, { surf: 'wood' });
        else pen.blocker(lo, top - 0.45, a0 - rake, hi, top, a1 + rake, { surf: 'wood' });
      }
    }
    // Gable end walls.
    if (gableMat) {
      for (const a of [a0, a1 - wallT]) {
        pen.prism(axis, a, a + wallT, [s0, yBase], [s1, yBase], [mid, yBase + rise], gableMat);
      }
      const n = 5;
      for (let i = 0; i < n; i++) {
        const w = half * (1 - i / n), top = yBase + rise * (1 - (i + 0.5) / n);
        if (axis === 'x') {
          pen.blocker(a0, yBase, mid - w, a0 + wallT, top, mid + w, { surf: 'wood' });
          pen.blocker(a1 - wallT, yBase, mid - w, a1, top, mid + w, { surf: 'wood' });
        } else {
          pen.blocker(mid - w, yBase, a0, mid + w, top, a0 + wallT, { surf: 'wood' });
          pen.blocker(mid - w, yBase, a1 - wallT, mid + w, top, a1, { surf: 'wood' });
        }
      }
    }
  };

  // Ceiling fixture: emissive plate + halo + baked GI lamp.
  const lamp = (pen, lx, y, lz, { radius = 9, gain = 0.8, rgb = [0.44, 0.33, 0.19], halo = 0.8, size = [0.55, 0.05, 0.55] } = {}) => {
    pen.box(lx - size[0] / 2, y - size[1], lz - size[2] / 2, lx + size[0] / 2, y, lz + size[2] / 2, materials.lampGlow, { solid: false });
    const [wx, wz] = pen.toWorld(lx, lz);
    halos.push({ pos: [wx, y - 0.3, wz], radius: halo, color: [1.0, 0.86, 0.62] });
    lamps.push({ pos: [wx, y - 0.45, wz], rgb, radius, bakeGain: gain });
  };

  // Wall sconce: small emissive block on a wall plus its halo and baked pool.
  const sconce = (pen, lx, y, lz, { radius = 4.5, gain = 0.6, rgb = [0.42, 0.31, 0.18], halo = 0.45 } = {}) => {
    pen.box(lx - 0.06, y - 0.1, lz - 0.06, lx + 0.06, y + 0.1, lz + 0.06, materials.bulbWarm, { solid: false });
    const [wx, wz] = pen.toWorld(lx, lz);
    halos.push({ pos: [wx, y, wz], radius: halo, color: [1.0, 0.85, 0.6] });
    lamps.push({ pos: [wx, y, wz], rgb, radius, bakeGain: gain });
  };

  return { colliders, buckets, halos, lamps, navSeeds, glassPanes, makePen, wall, trimOpening, gableRoof, lamp, sconce, materials };
}
