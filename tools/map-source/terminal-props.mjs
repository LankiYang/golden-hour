// Solstice Hotel-grade sculptural multi-part hero props & architectural dressing
// for International Terminal (3-tier brass & crystal chandeliers, 24-frond palms,
// plush sofas with throw pillows & marble coffee tables, standing linen floor lamps,
// column brass wall sconces, backlit onyx pavilion, Burger Bay diner with tabletop
// props, security checkpoint with stanchions, sculpted Flight 627 airliner,
// ULD cargo containers, airport ground fleet, and distant parked jets).

import * as THREE from 'three';

export function createPropBuilders({ addGeo, box, cyl, signPanel, addCollider, materials, halos }) {
  const pushHalo = (pos, radius = 0.85, color = [1.0, 0.80, 0.46]) => {
    halos.push({ pos, radius, color });
  };

  // =========================================================================
  // 1. LUSH 24-FROND BOTANICAL PALM TREE IN SCULPTED MARBLE/BRASS PLANTER
  // =========================================================================
  function addPalmPlanter(cx, y, cz, { w = 1.7, d = 1.7, height = 2.9, solid = true, roundPot = false } = {}) {
    if (roundPot) {
      if (solid) addCollider([cx - w / 2, y, cz - d / 2], [cx + w / 2, y + 0.78, cz + d / 2], { surf: 'concrete' });
      cyl(cx, y + 0.36, cz, w * 0.48, w * 0.38, 0.72, 'y', materials.darkMetal, 16);
      cyl(cx, y + 0.72, cz, w * 0.50, w * 0.50, 0.08, 'y', materials.brass, 16);
      cyl(cx, y + 0.73, cz, w * 0.42, w * 0.42, 0.05, 'y', materials.walnut, 12);
    } else {
      box(cx - w / 2, y, cz - d / 2, cx + w / 2, y + 0.72, cz + d / 2, materials.wallInt, { solid });
      box(cx - w / 2 - 0.04, y + 0.68, cz - d / 2 - 0.04, cx + w / 2 + 0.04, y + 0.78, cz + d / 2 + 0.04, materials.brass, { solid: false });
      box(cx - w / 2 - 0.04, y, cz - d / 2 - 0.04, cx + w / 2 + 0.04, y + 0.12, cz + d / 2 + 0.04, materials.brass, { solid: false });
      box(cx - w / 2 + 0.14, y + 0.70, cz - d / 2 + 0.14, cx + w / 2 - 0.14, y + 0.77, cz + d / 2 - 0.14, materials.walnut, { solid: false });
    }

    // Ringed curved palm trunk (6 natural tapered segments + subtle multi-stem accent!)
    const trunkH = height * 0.58;
    for (let s = 0; s < 6; s++) {
      const t0 = s / 6, t1 = (s + 1) / 6;
      const r0 = 0.135 - t0 * 0.055, r1 = 0.135 - t1 * 0.055;
      const seg = new THREE.CylinderGeometry(r1, r0, trunkH / 6 + 0.04, 8);
      seg.translate(cx + Math.sin(t0 * 1.4) * 0.08, y + 0.75 + (t0 + 0.08) * trunkH, cz + Math.cos(t0 * 1.2) * 0.04);
      addGeo(seg, materials.walnut, { worldUV: false });
    }

    // 24 gracefully arched 5-segment botanical palm fronds across 3 lush height tiers!
    const crownY = y + 0.75 + trunkH;
    const crownX = cx + 0.06;
    const tiers = [
      { count: 10, pitch0: 0.22, droop: 1.15, len: height * 0.68, w: 0.46, phase: 0.0, dy: -0.14 },
      { count: 8,  pitch0: 0.68, droop: 0.88, len: height * 0.58, w: 0.40, phase: 0.35, dy: 0.04 },
      { count: 6,  pitch0: 1.16, droop: 0.54, len: height * 0.42, w: 0.30, phase: 0.72, dy: 0.16 },
    ];
    for (const tier of tiers) {
      for (let i = 0; i < tier.count; i++) {
        const yaw = (i / tier.count) * Math.PI * 2 + tier.phase + (i % 2) * 0.12;
        const dx = Math.cos(yaw), dz = Math.sin(yaw);
        const rx = -dz, rz = dx;
        const segs = 5;
        const pos = [], uvs = [];
        const pt = (t, side) => {
          const r = t * tier.len;
          const elev = Math.sin(tier.pitch0) * r - tier.droop * t * t * tier.len * 0.50;
          const halfW = tier.w * Math.sin(Math.pow(t, 0.58) * Math.PI) * 0.55;
          return [
            crownX + dx * r + rx * halfW * side,
            crownY + tier.dy + elev - Math.abs(side) * 0.08,
            cz + dz * r + rz * halfW * side,
          ];
        };
        for (let k = 0; k < segs; k++) {
          const t0 = k / segs, t1 = (k + 1) / segs;
          for (const side of [-1, 1]) {
            const c0 = pt(t0, 0), c1 = pt(t1, 0), e0 = pt(t0, side), e1 = pt(t1, side);
            const push = (p, u, v) => { pos.push(...p); uvs.push(u, v); };
            if (side > 0) {
              push(c0, 0.5, t0); push(e0, 1, t0); push(e1, 1, t1);
              push(c0, 0.5, t0); push(e1, 1, t1); push(c1, 0.5, t1);
            } else {
              push(c0, 0.5, t0); push(e1, 0, t1); push(e0, 0, t0);
              push(c0, 0.5, t0); push(c1, 0.5, t1); push(e1, 0, t1);
            }
          }
        }
        const fg = new THREE.BufferGeometry();
        fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        fg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        fg.computeVertexNormals();
        addGeo(fg, materials.palmLeaf, { worldUV: false });
      }
    }
  }

  // =========================================================================
  // 2. SIGNATURE SOLSTICE 3-TIER BRASS & CRYSTAL-ROD CHANDELIER!
  // =========================================================================
  function addBrassChandelier(cx, yCeil, cz, { radius = 2.5, drop = 2.4, bulbs = 12 } = {}) {
    const yRing = yCeil - drop;
    // Recessed brass ceiling medallion + central rod + 4 angled radial suspension cables
    cyl(cx, yCeil - 0.08, cz, 0.44, 0.44, 0.16, 'y', materials.brass, 14);
    cyl(cx, yCeil - drop / 2, cz, 0.04, 0.04, drop, 'y', materials.brass, 8);
    for (let c = 0; c < 4; c++) {
      const a = (c / 4) * Math.PI * 2 + 0.4;
      const sx = cx + Math.cos(a) * radius * 0.92, sz = cz + Math.sin(a) * radius * 0.92;
      const v0 = new THREE.Vector3(cx, yCeil - 0.1, cz);
      const v1 = new THREE.Vector3(sx, yRing + 0.04, sz);
      const len = v0.distanceTo(v1);
      const cable = new THREE.CylinderGeometry(0.014, 0.014, len, 5);
      const dir = v1.clone().sub(v0).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      cable.applyQuaternion(q);
      const mid = v0.clone().add(v1).multiplyScalar(0.5);
      cable.translate(mid.x, mid.y, mid.z);
      addGeo(cable, materials.brass, { worldUV: false });
    }

    // 3 Cascading Concentric Brushed Brass Rings + Hanging Crystal Glass Rods (Solstice signature!)
    const rings = [
      { r: radius,        tube: 0.068, dy: 0.0,   rods: 24, rodLen: 0.56 },
      { r: radius * 0.68, tube: 0.056, dy: -0.34, rods: 16, rodLen: 0.48 },
      { r: radius * 0.38, tube: 0.048, dy: -0.64, rods: 10, rodLen: 0.40 },
    ];
    for (const rg of rings) {
      const torus = new THREE.TorusGeometry(rg.r, rg.tube, 8, 28);
      torus.rotateX(Math.PI / 2);
      torus.translate(cx, yRing + rg.dy, cz);
      addGeo(torus, materials.brass, { worldUV: false });
      for (let i = 0; i < rg.rods; i++) {
        const a = (i / rg.rods) * Math.PI * 2;
        const rx = cx + Math.cos(a) * rg.r, rz = cz + Math.sin(a) * rg.r;
        const h = rg.rodLen * (i % 2 === 0 ? 1.0 : 0.72);
        // Hanging vertical brass/crystal glass prism rods!
        cyl(rx, yRing + rg.dy - h * 0.5, rz, 0.024, 0.018, h, 'y', i % 3 === 0 ? materials.warmBulb : materials.brass, 6);
      }
    }
    // Warm amber glass globe bulbs + soft golden atmospheric aura
    for (let i = 0; i < bulbs; i++) {
      const a = (i / bulbs) * Math.PI * 2;
      const bx = cx + Math.cos(a) * (radius * 0.84), bz = cz + Math.sin(a) * (radius * 0.84);
      const orb = new THREE.SphereGeometry(0.10, 8, 6);
      orb.translate(bx, yRing - 0.16, bz);
      addGeo(orb, materials.warmBulb, { worldUV: false });
      if (i % 3 === 0) pushHalo([bx, yRing - 0.16, bz], 0.85, [1.0, 0.78, 0.42]);
    }
    pushHalo([cx, yRing - 0.35, cz], radius * 1.15, [1.0, 0.74, 0.36]);
  }

  // Warm glass pendant lamp (for Burger Bay booths & counters)
  function addPendantLamp(cx, yCeil, cz, drop = 1.8) {
    const y = yCeil - drop;
    cyl(cx, yCeil - drop / 2, cz, 0.015, 0.015, drop, 'y', materials.darkMetal, 6);
    cyl(cx, y + 0.14, cz, 0.08, 0.28, 0.28, 'y', materials.brass, 12);
    const bulb = new THREE.SphereGeometry(0.10, 8, 6);
    bulb.translate(cx, y - 0.02, cz);
    addGeo(bulb, materials.warmBulb, { worldUV: false });
    pushHalo([cx, y - 0.04, cz], 0.68, [1.0, 0.78, 0.40]);
  }

  // Signature Solstice Standing Floor Lamp (tapered glowing linen shade on brushed brass pole!)
  function addFloorLamp(cx, y, cz, h = 1.72) {
    cyl(cx, y + 0.03, cz, 0.22, 0.24, 0.06, 'y', materials.brass, 12);
    cyl(cx, y + h * 0.42, cz, 0.025, 0.03, h * 0.84, 'y', materials.brass, 8);
    // Tapered glowing linen shade
    cyl(cx, y + h - 0.16, cz, 0.18, 0.30, 0.42, 'y', materials.lampShade, 14);
    cyl(cx, y + h + 0.05, cz, 0.185, 0.185, 0.025, 'y', materials.brass, 14);
    cyl(cx, y + h - 0.37, cz, 0.305, 0.305, 0.025, 'y', materials.brass, 14);
    pushHalo([cx, y + h - 0.16, cz], 1.1, [1.0, 0.78, 0.42]);
  }

  // Architectural Brass & Frosted Glass Column/Wall Sconce (gives rhythmic Solstice warmth!)
  function addWallSconce(cx, cy, cz, normalAxis = 'z', sign = 1) {
    const ox = normalAxis === 'x' ? sign * 0.08 : 0;
    const oz = normalAxis === 'z' ? sign * 0.08 : 0;
    box(cx + ox - 0.09, cy - 0.30, cz + oz - 0.09, cx + ox + 0.09, cy + 0.30, cz + oz + 0.09, materials.brass, { solid: false });
    cyl(cx + ox * 1.6, cy, cz + oz * 1.6, 0.055, 0.055, 0.48, 'y', materials.lampShade, 8);
    pushHalo([cx + ox * 2.5, cy, cz + oz * 2.5], 0.72, [1.0, 0.76, 0.38]);
  }

  // =========================================================================
  // 3. PLUSH SOLSTICE LOUNGE SOFAS, COFFEE TABLES, RUGS & AIRPORT BENCHES
  // =========================================================================
  function addLoungeSofa(x0, y, z0, x1, z1, { solid = true, faceSouth = true, withRug = false, withTable = false } = {}) {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const w = x1 - x0;
    if (solid) addCollider([x0, y, z0], [x1, y + 0.96, z1], { surf: 'wood' });

    // Optional Solstice woven mid-century geometric area rug flush under seating group!
    if (withRug) {
      const rz0 = faceSouth ? z0 - 0.7 : z0 - 2.6;
      const rz1 = faceSouth ? z1 + 2.6 : z1 + 0.7;
      box(x0 - 1.1, y + 0.005, rz0, x1 + 1.1, y + 0.022, rz1, materials.rugLuxury, { solid: false, worldUV: false });
    }

    // Tapered walnut/brass plinth legs + rich upholstered frame
    box(x0 + 0.08, y, z0 + 0.08, x1 - 0.08, y + 0.14, z1 - 0.08, materials.brass, { solid: false });
    box(x0, y + 0.14, z0, x1, y + 0.44, z1, materials.leatherCognac, { solid: false });
    // Sculpted back & plush rounded armrests
    const backZ0 = faceSouth ? z0 : z1 - 0.30;
    const backZ1 = faceSouth ? z0 + 0.30 : z1;
    box(x0, y + 0.42, backZ0, x1, y + 0.92, backZ1, materials.leatherCognac, { solid: false });
    box(x0, y + 0.42, z0, x0 + 0.28, y + 0.76, z1, materials.leatherCognac, { solid: false });
    box(x1 - 0.28, y + 0.42, z0, x1, y + 0.76, z1, materials.leatherCognac, { solid: false });
    // Rounded bolster rolls along top of armrests
    cyl(x0 + 0.14, y + 0.76, cz, 0.13, 0.13, z1 - z0, 'z', materials.leatherCognac, 8);
    cyl(x1 - 0.14, y + 0.76, cz, 0.13, 0.13, z1 - z0, 'z', materials.leatherCognac, 8);

    // Individual plump seat cushions + angled back cushions!
    const cushions = Math.max(3, Math.round(w / 1.1));
    const cw = (w - 0.62) / cushions;
    const seatZ0 = faceSouth ? z0 + 0.30 : z0 + 0.04;
    const seatZ1 = faceSouth ? z1 - 0.04 : z1 - 0.30;
    for (let i = 0; i < cushions; i++) {
      const sx = x0 + 0.31 + i * cw;
      box(sx + 0.03, y + 0.44, seatZ0, sx + cw - 0.03, y + 0.56, seatZ1, materials.leatherCognac, { solid: false });
      box(sx + 0.05, y + 0.54, faceSouth ? backZ1 : backZ0 - 0.14, sx + cw - 0.05, y + 0.94, faceSouth ? backZ1 + 0.14 : backZ0, materials.leatherCognac, { solid: false });
    }
    // Signature Solstice jewel-tone emerald velvet & cream throw pillows tucked in corners!
    const pilZ = faceSouth ? z0 + 0.42 : z1 - 0.42;
    box(x0 + 0.34, y + 0.54, pilZ - 0.14, x0 + 0.76, y + 0.88, pilZ + 0.14, materials.velvetEmerald, { solid: false });
    box(x1 - 0.76, y + 0.54, pilZ - 0.14, x1 - 0.34, y + 0.88, pilZ + 0.14, materials.burgerCream, { solid: false });

    // Optional styled Solstice dark-marble & brass coffee table with ceramic vase + art books!
    if (withTable) {
      const tz = faceSouth ? z1 + 1.15 : z0 - 1.15;
      const tw = Math.min(2.6, w * 0.48), td = 0.96;
      box(cx - tw / 2 + 0.14, y, tz - td / 2 + 0.12, cx - tw / 2 + 0.22, y + 0.42, tz - td / 2 + 0.20, materials.brass, { solid: false });
      box(cx + tw / 2 - 0.22, y, tz - td / 2 + 0.12, cx + tw / 2 - 0.14, y + 0.42, tz - td / 2 + 0.20, materials.brass, { solid: false });
      box(cx - tw / 2 + 0.14, y, tz + td / 2 - 0.20, cx - tw / 2 + 0.22, y + 0.42, tz + td / 2 - 0.12, materials.brass, { solid: false });
      box(cx + tw / 2 - 0.22, y, tz + td / 2 - 0.20, cx + tw / 2 - 0.14, y + 0.42, tz + td / 2 - 0.12, materials.brass, { solid: false });
      box(cx - tw / 2, y + 0.42, tz - td / 2, cx + tw / 2, y + 0.48, tz + td / 2, materials.floorGranite, { solid: false });
      box(cx - tw / 2 - 0.02, y + 0.40, tz - td / 2 - 0.02, cx + tw / 2 + 0.02, y + 0.44, tz + td / 2 + 0.02, materials.brass, { solid: false });
      // Sculpted cream ceramic table vase + stacked hardcover coffee-table books!
      cyl(cx - 0.45, y + 0.66, tz, 0.09, 0.15, 0.36, 'y', materials.burgerCream, 12);
      cyl(cx - 0.45, y + 0.88, tz, 0.05, 0.09, 0.12, 'y', materials.burgerCream, 10);
      box(cx + 0.15, y + 0.48, tz - 0.22, cx + 0.72, y + 0.55, tz + 0.20, materials.velvetEmerald, { solid: false });
      box(cx + 0.20, y + 0.55, tz - 0.18, cx + 0.68, y + 0.61, tz + 0.16, materials.coverBurger, { solid: false });
    }
  }

  function addAirportBenchRow(x0, y, z0, x1, z1) {
    addCollider([x0, y, z0], [x1, y + 0.98, z1], { surf: 'metal' });
    const w = x1 - x0;
    const seats = Math.max(3, Math.round(w / 0.92));
    box(x0 + 0.25, y + 0.30, (z0 + z1) / 2 - 0.08, x1 - 0.25, y + 0.42, (z0 + z1) / 2 + 0.08, materials.steel, { solid: false });
    for (const lx of [x0 + 0.4, x1 - 0.4]) {
      box(lx - 0.08, y, z0 + 0.14, lx + 0.08, y + 0.36, z1 - 0.14, materials.steel, { solid: false });
    }
    const sw = w / seats;
    for (let i = 0; i < seats; i++) {
      const sx0 = x0 + i * sw + 0.07, sx1 = x0 + (i + 1) * sw - 0.07;
      box(sx0, y + 0.40, z0 + 0.05, sx1, y + 0.50, z1 - 0.05, materials.planeSeat, { solid: false });
      box(sx0, y + 0.48, (z0 + z1) / 2 - 0.14, sx1, y + 0.96, (z0 + z1) / 2 + 0.14, materials.planeSeat, { solid: false });
      box(sx1 + 0.01, y + 0.46, z0 + 0.16, sx1 + 0.06, y + 0.68, z1 - 0.16, materials.brass, { solid: false });
    }
  }

  // Brass-framed aviation art poster with warm overhead picture light
  function addFramedArt(cx, cy, cz, axis, variant = 1, w = 2.0, h = 2.8) {
    const mat = variant === 1 ? materials.art1 : materials.art2;
    if (axis === 'z') {
      box(cx - w / 2 - 0.09, cy - h / 2 - 0.09, cz - 0.06, cx + w / 2 + 0.09, cy + h / 2 + 0.09, cz + 0.06, materials.brass, { solid: false });
      signPanel(cx - w / 2, cy - h / 2, cz - 0.07, cx + w / 2, cy + h / 2, cz + 0.07, mat);
      box(cx - 0.55, cy + h / 2 + 0.18, cz - 0.18, cx + 0.55, cy + h / 2 + 0.25, cz + 0.18, materials.brass, { solid: false });
      box(cx - 0.45, cy + h / 2 + 0.14, cz - 0.08, cx + 0.45, cy + h / 2 + 0.19, cz + 0.08, materials.warmBulb, { solid: false });
    } else {
      box(cx - 0.06, cy - h / 2 - 0.09, cz - w / 2 - 0.09, cx + 0.06, cy + h / 2 + 0.09, cz + w / 2 + 0.09, materials.brass, { solid: false });
      signPanel(cx - 0.07, cy - h / 2, cz - w / 2, cx + 0.07, cy + h / 2, cz + w / 2, mat);
      box(cx - 0.18, cy + h / 2 + 0.18, cz - 0.55, cx + 0.18, cy + h / 2 + 0.25, cz + 0.55, materials.brass, { solid: false });
      box(cx - 0.08, cy + h / 2 + 0.14, cz - 0.45, cx + 0.08, cy + h / 2 + 0.19, cz + 0.45, materials.warmBulb, { solid: false });
    }
  }

  // =========================================================================
  // 4. ATRIUM BACKLIT ONYX DUTY-FREE & INFO PAVILION (Solstice signature!)
  // =========================================================================
  function addAtriumPavilion(y) {
    addCollider([-15.5, y, -38.5], [-7.5, y + 1.15, -32.5], { surf: 'wood' });
    addCollider([-13.5, y + 1.15, -36.5], [-9.5, y + 2.6, -34.5], { surf: 'metal' });
    box(-15.48, y, -38.48, -7.52, y + 0.16, -32.52, materials.brass, { solid: false });
    box(-15.45, y + 0.16, -38.45, -7.55, y + 1.02, -32.55, materials.onyxGlow, { solid: false, tile: 3.5 });
    box(-15.60, y + 1.02, -38.60, -7.40, y + 1.16, -32.40, materials.walnut, { solid: false });
    // Central fluted-walnut & brass monolith housing double-sided glowing FIDS departures screens
    box(-13.5, y + 1.16, -36.5, -9.5, y + 2.75, -34.5, materials.wallWoodPanel, { solid: false });
    box(-13.56, y + 2.66, -36.56, -9.44, y + 2.80, -34.44, materials.brass, { solid: false });
    signPanel(-13.38, y + 1.32, -36.57, -9.62, y + 2.58, -36.50, materials.signFids);
    signPanel(-13.38, y + 1.32, -34.50, -9.62, y + 2.58, -34.43, materials.signFids);
    // Floating architectural walnut-slat overhead canopy with brass rim & recessed downlights
    box(-15.6, y + 3.65, -38.6, -7.4, y + 3.92, -32.4, materials.walnut, { solid: false });
    box(-15.66, y + 3.62, -38.66, -7.34, y + 3.74, -32.34, materials.brass, { solid: false });
    for (const [lx, lz] of [[-14.6, -37.6], [-8.4, -37.6], [-14.6, -33.4], [-8.4, -33.4]]) {
      cyl(lx, y + 2.4, lz, 0.055, 0.055, 2.5, 'y', materials.brass, 8);
      cyl(lx, y + 3.60, lz, 0.14, 0.14, 0.05, 'y', materials.warmBulb, 10);
      pushHalo([lx, y + 3.52, lz], 0.72, [1.0, 0.78, 0.42]);
    }
  }

  // =========================================================================
  // 5. HERO SECURITY CHECKPOINT (Metal Detectors + X-Ray + Brass Stanchions)
  // =========================================================================
  function addSecurityCheckpoint(y) {
    for (const cx of [-23.5, -15.5, -7.5, 0.5]) {
      box(cx - 1.35, y, -53.2, cx - 1.1, y + 2.8, -52.4, materials.steel);
      box(cx + 1.1, y, -53.2, cx + 1.35, y + 2.8, -52.4, materials.steel);
      box(cx - 1.35, y + 2.6, -53.2, cx + 1.35, y + 2.95, -52.4, materials.steel);
      box(cx - 1.37, y, -53.22, cx - 1.08, y + 0.22, -52.38, materials.darkMetal, { solid: false });
      box(cx + 1.08, y, -53.22, cx + 1.37, y + 0.22, -52.38, materials.darkMetal, { solid: false });
      box(cx - 0.72, y + 2.70, -53.25, cx + 0.72, y + 2.85, -52.35, materials.navGreen, { solid: false });
      pushHalo([cx, y + 2.78, -52.8], 0.55, [0.35, 1.0, 0.52]);
    }
    for (const bx of [-19.5, -11.5, -3.5]) {
      box(bx - 0.9, y, -54.8, bx + 0.9, y + 1.15, -51.4, materials.coverBlue);
      box(bx - 0.92, y, -54.82, bx + 0.92, y + 0.16, -51.38, materials.brass, { solid: false });
      box(bx - 0.70, y + 1.15, -53.55, bx + 0.70, y + 1.88, -52.25, materials.steel);
      box(bx - 0.62, y + 1.16, -53.58, bx + 0.62, y + 1.78, -53.52, materials.tire, { solid: false });
      box(bx - 0.62, y + 1.16, -52.28, bx + 0.62, y + 1.78, -52.22, materials.tire, { solid: false });
      box(bx - 0.78, y + 1.12, -54.72, bx + 0.78, y + 1.20, -53.55, materials.steel, { solid: false });
      box(bx - 0.78, y + 1.12, -52.25, bx + 0.78, y + 1.20, -51.48, materials.steel, { solid: false });
      // Carry-on roller suitcase + grey plastic security tray
      box(bx - 0.34, y + 1.20, -54.50, bx + 0.34, y + 1.46, -53.85, materials.leatherCognac, { solid: false });
      box(bx - 0.28, y + 1.20, -52.05, bx + 0.28, y + 1.32, -51.60, materials.darkMetal, { solid: false });
      // Security monitor on angled post
      cyl(bx + 0.72, y + 1.50, -54.1, 0.04, 0.04, 0.7, 'y', materials.darkMetal, 8);
      box(bx + 0.52, y + 1.65, -54.35, bx + 0.92, y + 2.02, -54.22, materials.darkMetal, { solid: false });
      box(bx + 0.56, y + 1.69, -54.37, bx + 0.88, y + 1.98, -54.34, materials.signFids, { solid: false });
      // Brass queue stanchion posts + velvet barrier belt leading up to X-ray!
      for (const sz of [-56.4, -58.4]) {
        cyl(bx, y + 0.48, sz, 0.032, 0.032, 0.96, 'y', materials.brass, 8);
        cyl(bx, y + 0.03, sz, 0.16, 0.18, 0.06, 'y', materials.brass, 10);
      }
      box(bx - 0.02, y + 0.84, -58.4, bx + 0.02, y + 0.90, -56.4, materials.coverBurger, { solid: false });
    }
    // Security rear check-in desks (backlit onyx + walnut + dual monitors)
    for (const [dx0, dx1] of [[-22, -14], [-10, -2]]) {
      addCollider([dx0, y, -64.5], [dx1, y + 1.15, -63.2], { surf: 'wood' });
      box(dx0, y, -64.5, dx1, y + 0.15, -63.2, materials.brass, { solid: false });
      box(dx0, y + 0.15, -64.5, dx1, y + 1.02, -63.2, materials.onyxGlow, { solid: false });
      box(dx0 - 0.06, y + 1.02, -64.56, dx1 + 0.06, y + 1.16, -63.14, materials.walnut, { solid: false });
      box(dx0 + 1.5, y + 1.16, -64.0, dx0 + 2.3, y + 1.58, -63.88, materials.darkMetal, { solid: false });
      box(dx1 - 2.3, y + 1.16, -64.0, dx1 - 1.5, y + 1.58, -63.88, materials.darkMetal, { solid: false });
    }
  }

  // =========================================================================
  // 6. HERO BURGER BAY RETRO-MODERN DINER & FOOD COURT
  // =========================================================================
  function addBurgerBay(y, yCeil) {
    addCollider([22, y, -46.5], [34, y + 1.15, -45.4], { surf: 'wood' });
    addCollider([22, y, -45.4], [23.1, y + 1.15, -38.5], { surf: 'wood' });
    box(22, y, -46.5, 34, y + 0.14, -45.4, materials.brass, { solid: false });
    box(22, y + 0.14, -46.5, 34, y + 1.02, -45.4, materials.dinerTile, { solid: false, tile: 2.2 });
    box(21.92, y + 1.02, -46.58, 34.08, y + 1.16, -45.32, materials.burgerCream, { solid: false });
    box(22, y, -45.4, 23.1, y + 0.14, -38.5, materials.brass, { solid: false });
    box(22, y + 0.14, -45.4, 23.1, y + 1.02, -38.5, materials.dinerTile, { solid: false, tile: 2.2 });
    box(21.92, y + 1.02, -45.4, 23.18, y + 1.16, -38.42, materials.burgerCream, { solid: false });
    // Countertop diner equipment: stainless espresso machine, soda dispenser & glowing glass pastry dome!
    box(23.5, y + 1.16, -46.25, 24.9, y + 1.88, -45.55, materials.steel, { solid: false });
    box(23.6, y + 1.62, -46.30, 24.8, y + 1.72, -45.50, materials.brass, { solid: false });
    box(29.8, y + 1.16, -46.3, 31.6, y + 1.72, -45.5, materials.glass, { solid: false });
    box(29.9, y + 1.16, -46.2, 31.5, y + 1.24, -45.6, materials.brass, { solid: false });
    box(30.1, y + 1.24, -46.05, 31.3, y + 1.38, -45.75, materials.coverOrange, { solid: false }); // pastries!
    // 5 Retro Chrome & Red Swivel Barstools along West counter
    for (let sz = -44.6; sz <= -39.4; sz += 1.25) {
      cyl(21.45, y + 0.35, sz, 0.05, 0.18, 0.70, 'y', materials.steel, 10);
      cyl(21.45, y + 0.72, sz, 0.24, 0.24, 0.12, 'y', materials.coverBurger, 12);
    }
    // Illuminated BURGER BAY fascia + backlit menu boards
    box(22, y + 2.8, -46.5, 34, y + 4.18, -45.1, materials.coverBurger, { solid: false });
    box(21.95, y + 2.75, -46.56, 34.05, y + 2.84, -45.04, materials.brass, { solid: false });
    signPanel(22.6, y + 2.92, -45.05, 33.4, y + 4.06, -44.98, materials.signBurger);
    signPanel(22.6, y + 2.92, -46.58, 33.4, y + 4.06, -46.51, materials.signBurger);
    box(26, y, -43.5, 31.5, y + 2.5, -40.2, materials.steel);
    signPanel(26.4, y + 1.25, -40.16, 31.1, y + 2.38, -40.10, materials.signBurgerMenu);

    // Sculpted Diner Booths positioned cleanly in the Open Burger Bay Dining Court (leaving South Hall of Shops open for the iconic Cross Display Counter!)
    for (const [tx, tz] of [[17.5, -39.5], [27.5, -36.5], [34.5, -36.5]]) {
      addCollider([tx - 1.3, y, tz - 1.1], [tx + 1.3, y + 1.0, tz + 1.1], { surf: 'wood' });
      // Sculpted booth seats (base plinth + lower cushion + higher backrest + rounded top lip!)
      for (const side of [-1, 1]) {
        const bz = tz + side * 0.84;
        box(tx - 1.25, y, bz - 0.22, tx + 1.25, y + 0.12, bz + 0.22, materials.brass, { solid: false });
        box(tx - 1.25, y + 0.12, bz - 0.24, tx + 1.25, y + 0.48, bz + 0.24, materials.coverBurger, { solid: false });
        box(tx - 1.25, y + 0.48, tz + side * 0.92 - 0.14, tx + 1.25, y + 0.94, tz + side * 0.92 + 0.14, materials.coverBurger, { solid: false });
        cyl(tx, y + 0.94, tz + side * 0.92, 0.13, 0.13, 2.5, 'x', materials.coverBurger, 8);
      }
      cyl(tx, y + 0.38, tz, 0.08, 0.24, 0.76, 'y', materials.brass, 10);
      box(tx - 1.16, y + 0.74, tz - 0.54, tx + 1.16, y + 0.80, tz + 0.54, materials.brass, { solid: false });
      box(tx - 1.13, y + 0.80, tz - 0.51, tx + 1.13, y + 0.87, tz + 0.51, materials.burgerCream, { solid: false });
      // Tabletop diner dressing: napkin dispenser + food tray + coffee cups!
      box(tx - 0.78, y + 0.87, tz - 0.18, tx - 0.32, y + 0.90, tz + 0.18, materials.coverBurger, { solid: false });
      cyl(tx - 0.45, y + 0.96, tz + 0.06, 0.055, 0.045, 0.12, 'y', materials.burgerCream, 8);
      box(tx + 0.65, y + 0.87, tz - 0.09, tx + 0.82, y + 1.03, tz + 0.09, materials.steel, { solid: false });
      addPendantLamp(tx, yCeil, tz, 2.2);
    }
  }

  // =========================================================================
  // 7. TRUE CYLINDRICAL SCULPTED AIRLINER ("SOLSTICE AIR · FLIGHT 627")
  // =========================================================================
  function addSculptedAirliner(PX, YP, Y0) {
    const CY = 4.48;   // fuselage centerline Y (belly = 2.16m -> full tarmac walk-under clearance; crown = 6.80m!)
    const RX = 2.62;   // exterior horizontal semi-axis
    const RY = 2.32;   // exterior vertical semi-axis
    const WALL = 0.20; // curved fuselage shell wall thickness
    const SEGS = 28;   // smooth 28-segment oval fuselage cross-section

    // Helper: build a smooth lofted double-wall or outer-shell fuselage strip across longitudinal rings
    // Each ring: { z, cy, rx, ry, cutLeft?, cutRight?, cutVentral? }
    const buildFuselageLoft = (rings, { doubleSided = true, outerMat = materials.planeHull, innerMat = materials.planeWhite, uScale = 9.5 } = {}) => {
      const outPos = [], outNrm = [], outUv = [];
      const inPos = [], inNrm = [], inUv = [];
      const capPos = [], capNrm = [], capUv = [];

      const pt = (r, theta, inset = 0) => [
        PX + Math.max(0.01, r.rx - inset) * Math.sin(theta),
        r.cy - Math.max(0.01, r.ry - inset) * Math.cos(theta),
        r.z,
      ];
      const nrmAt = (r0, r1, theta, invert = false) => {
        const dz = Math.max(0.05, r1.z - r0.z);
        const drx = (r1.rx - r0.rx) / dz;
        const dry = (r1.ry - r0.ry) / dz;
        const dcy = (r1.cy - r0.cy) / dz;
        const rx = Math.max(0.12, (r0.rx + r1.rx) * 0.5);
        const ry = Math.max(0.12, (r0.ry + r1.ry) * 0.5);
        // Tangent along theta & z
        const tx = rx * Math.cos(theta), ty = ry * Math.sin(theta), tz = 0;
        const zx = drx * Math.sin(theta), zy = dcy - dry * Math.cos(theta), zz = 1;
        // Outward normal = T_theta x T_z
        let nx = ty * zz - tz * zy;
        let ny = tz * zx - tx * zz;
        let nz = tx * zy - ty * zx;
        const len = Math.hypot(nx, ny, nz) || 1;
        const s = invert ? -1 / len : 1 / len;
        return [nx * s, ny * s, nz * s];
      };
      const pushTri = (posArr, nrmArr, uvArr, a, b, c, na, nb, nc, ua, ub, uc) => {
        posArr.push(...a, ...b, ...c);
        nrmArr.push(...na, ...nb, ...nc);
        uvArr.push(...ua, ...ub, ...uc);
      };
      const isCut = (ring, thetaMid) => {
        const yMid = ring.cy - ring.ry * Math.cos(thetaMid);
        const sx = Math.sin(thetaMid);
        if (ring.cutLeft && sx < -0.35 && yMid >= YP - 0.05 && yMid <= YP + 2.62) return true;
        if (ring.cutRight && sx > 0.35 && yMid >= YP - 0.05 && yMid <= YP + 2.62) return true;
        if (ring.cutVentral && yMid < 5.50 && Math.abs(sx) * ring.rx < 1.80) return true;
        return false;
      };

      for (let i = 0; i < rings.length - 1; i++) {
        const r0 = rings[i], r1 = rings[i + 1];
        const cutSpec = {
          cy: (r0.cy + r1.cy) * 0.5, rx: (r0.rx + r1.rx) * 0.5, ry: (r0.ry + r1.ry) * 0.5,
          cutLeft: r0.cutLeft && r1.cutLeft,
          cutRight: r0.cutRight && r1.cutRight,
          cutVentral: r0.cutVentral && r1.cutVentral,
        };
        for (let k = 0; k < SEGS; k++) {
          const t0 = (k / SEGS) * Math.PI * 2;
          const t1 = ((k + 1) / SEGS) * Math.PI * 2;
          const tm = (t0 + t1) * 0.5;
          if (isCut(cutSpec, tm)) continue;

          // Flip U direction on starboard (+X) side so "SOLSTICE AIR" reads left-to-right on BOTH sides!
          const uSign = Math.sin(tm) > 0 ? -1 : 1;
          const u0 = (r0.z * uSign) / uScale, u1 = (r1.z * uSign) / uScale;
          const v0 = (1 - Math.cos(t0)) * 0.5;
          const v1 = (1 - Math.cos(t1)) * 0.5;
          const p00 = pt(r0, t0), p01 = pt(r0, t1), p10 = pt(r1, t0), p11 = pt(r1, t1);
          const n0 = nrmAt(r0, r1, t0, false), n1 = nrmAt(r0, r1, t1, false);
          pushTri(outPos, outNrm, outUv, p00, p01, p11, n0, n1, n1, [u0, v0], [u0, v1], [u1, v1]);
          pushTri(outPos, outNrm, outUv, p00, p11, p10, n0, n1, n0, [u0, v0], [u1, v1], [u1, v0]);

          if (doubleSided && r0.rx > WALL + 0.25 && r1.rx > WALL + 0.25) {
            const q00 = pt(r0, t0, WALL), q01 = pt(r0, t1, WALL), q10 = pt(r1, t0, WALL), q11 = pt(r1, t1, WALL);
            const m0 = nrmAt(r0, r1, t0, true), m1 = nrmAt(r0, r1, t1, true);
            pushTri(inPos, inNrm, inUv, q00, q11, q01, m0, m1, m1, [u0, v0], [u1, v1], [u0, v1]);
            pushTri(inPos, inNrm, inUv, q00, q10, q11, m0, m0, m1, [u0, v0], [u1, v0], [u1, v1]);

            // Cap doorway horizontal edges when adjacent angular neighbor is cut
            const prevCut = isCut(cutSpec, tm - (Math.PI * 2) / SEGS);
            const nextCut = isCut(cutSpec, tm + (Math.PI * 2) / SEGS);
            if (prevCut) {
              const cn = [0, Math.cos(t0) > 0 ? 1 : -1, 0];
              pushTri(capPos, capNrm, capUv, p00, p10, q10, cn, cn, cn, [0, 0], [1, 0], [1, 1]);
              pushTri(capPos, capNrm, capUv, p00, q10, q00, cn, cn, cn, [0, 0], [1, 1], [0, 1]);
            }
            if (nextCut) {
              const cn = [0, Math.cos(t1) > 0 ? -1 : 1, 0];
              pushTri(capPos, capNrm, capUv, p01, q11, p11, cn, cn, cn, [0, 0], [1, 1], [1, 0]);
              pushTri(capPos, capNrm, capUv, p01, q01, q11, cn, cn, cn, [0, 0], [0, 1], [1, 1]);
            }
          }
        }
      }

      const emit = (p, n, u, mat) => {
        if (!p.length) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
        addGeo(g, mat, { worldUV: false });
      };
      emit(outPos, outNrm, outUv, outerMat);
      emit(inPos, inNrm, inUv, innerMat);
      emit(capPos, capNrm, capUv, materials.steel);
    };

    // 1) MAIN CYLINDRICAL FUSELAGE BARREL (Z = 1.5 .. 37.5) with clean Jetbridge & Over-wing Exit cutouts!
    const barrelSegments = [
      { z0: 1.5,  z1: 4.0,  cutLeft: false, cutRight: false },
      { z0: 4.0,  z1: 7.2,  cutLeft: true,  cutRight: false }, // Jetbridge L1 door
      { z0: 7.2,  z1: 19.5, cutLeft: false, cutRight: false },
      { z0: 19.5, z1: 22.5, cutLeft: true,  cutRight: true },  // Over-wing emergency exits
      { z0: 22.5, z1: 37.5, cutLeft: false, cutRight: false },
    ];
    for (const seg of barrelSegments) {
      const steps = Math.max(1, Math.round((seg.z1 - seg.z0) / 3.5));
      const rings = [];
      for (let s = 0; s <= steps; s++) {
        const z = seg.z0 + (seg.z1 - seg.z0) * (s / steps);
        rings.push({ z, cy: CY, rx: RX, ry: RY, cutLeft: seg.cutLeft, cutRight: seg.cutRight });
      }
      buildFuselageLoft(rings, { doubleSided: true, outerMat: materials.planeHull, innerMat: materials.planeWhite });
    }
    // Crisp brushed-aluminum vertical doorway jamb frames at each fuselage exit!
    for (const [dx, dz] of [[PX - 2.38, 4.0], [PX - 2.38, 7.2], [PX - 2.38, 19.5], [PX - 2.38, 22.5], [PX + 2.38, 19.5], [PX + 2.38, 22.5]]) {
      box(dx - 0.14, YP, dz - 0.10, dx + 0.14, YP + 2.62, dz + 0.10, materials.steel, { solid: false });
    }

    // 2) SEAMLESS DROOPING AEROSPACE NOSE CONE (Z = -5.1 .. 1.5) — clears Glass Hallway window by 0.9m!
    const noseRings = [];
    const noseSteps = 12;
    const noseAt = t => {
      const s = 1 - t;
      const profile = Math.pow(Math.max(0.001, 1 - Math.pow(s, 1.85)), 0.56);
      return {
        z: -5.1 + t * 6.6,
        rx: Math.max(0.06, RX * profile),
        ry: Math.max(0.06, RY * profile),
        cy: CY - 0.72 * Math.pow(s, 1.55),
      };
    };
    for (let i = 0; i <= noseSteps; i++) noseRings.push(noseAt(i / noseSteps));
    buildFuselageLoft(noseRings, { doubleSided: false, outerMat: materials.planeWhite, uScale: 8 });
    // Sleek dark cobalt-charcoal weather-radar nose radome cap
    const radome = new THREE.SphereGeometry(0.62, 16, 12);
    radome.scale(1.02, 0.88, 1.35);
    radome.translate(PX, 3.80, -4.62);
    addGeo(radome, materials.planeStripe, { worldUV: false });

    // Wrap-around 6-pane Faceted Aerospace Cockpit Windshield seated cleanly ON TOP of outer nose skin!
    for (let p = -2; p <= 2; p++) {
      const a = p * 0.36;
      const tPane = 0.56 + Math.abs(p) * 0.095;
      const nr = noseAt(tPane);
      // Place pane cleanly proud (+0.07m) of the curved upper nose shoulder so dark glass reads crisply!
      const theta = Math.PI - a * 0.85; // near crown-shoulder
      const px = PX + (nr.rx + 0.08) * Math.sin(a * 0.98) * 0.88;
      const py = nr.cy + (nr.ry + 0.08) * Math.cos(a * 0.55) * 0.48;
      const pz = nr.z - 0.08;
      const g = new THREE.BoxGeometry(0.74, 0.58, 0.14);
      g.rotateX(-0.42);
      g.rotateY(-a * 1.12);
      g.translate(px, py, pz);
      addGeo(g, materials.darkGlass, { worldUV: false });
      void theta;
    }
    // Cockpit rear glass bulkhead & glowing dual avionics console inside cabin at Z=1.5!
    box(PX - 1.95, YP, 1.5, PX + 1.95, YP + 1.05, 2.8, materials.darkMetal);
    box(PX - 1.50, YP + 0.92, 1.65, PX - 0.32, YP + 1.10, 1.98, materials.signFids, { solid: false });
    box(PX + 0.32, YP + 0.92, 1.65, PX + 1.50, YP + 1.10, 1.98, materials.signFids, { solid: false });
    addCollider([PX - 2.1, 2.3, -4.5], [PX + 2.1, 5.8, 1.5], { surf: 'metal' });

    // 3) SEAMLESS UPSWEPT TAPERED TAIL CONE (Z = 37.5 .. 49.8) — exact vertex match to barrel at Z=37.5!
    const tailRings = [];
    const tailSteps = 12;
    for (let i = 0; i <= tailSteps; i++) {
      const s = i / tailSteps;
      const rx = RX * (1 - 0.86 * Math.pow(s, 1.08));
      const ry = RY * (1 - 0.85 * Math.pow(s, 1.08));
      const cy = CY + 1.92 * Math.pow(s, 1.12);
      const z = 37.5 + s * 12.3;
      tailRings.push({ z, cy, rx, ry, cutVentral: s < 0.28 });
    }
    buildFuselageLoft(tailRings, { doubleSided: true, outerMat: materials.planeWhite, innerMat: materials.steel, uScale: 9 });
    cyl(PX, 6.40, 50.0, 0.24, 0.36, 0.85, 'z', materials.darkMetal, 14); // metallic APU exhaust nozzle!
    // Rear cabin doorframe jambs framing the ventral boarding stair cleanly
    box(PX - 2.15, YP, 37.35, PX - 1.82, YP + 2.65, 37.65, materials.steel);
    box(PX + 1.82, YP, 37.35, PX + 2.15, YP + 2.65, 37.65, materials.steel);

    // 4) EXACT WALKABLE CABIN COLLIDERS & CURVED INTERIOR DRESSING (Zero Nav Regressions!)
    box(PX - 2.25, YP - 0.25, 1.5, PX + 2.25, YP, 37.5, materials.planeCabin, { surf: 'metal', tile: 2.5 });
    addCollider([PX - 2.1, 2.22, 2.0], [PX + 2.1, YP - 0.25, 37.0], { surf: 'metal' });
    addCollider([PX - 2.3, 6.08, 1.5], [PX + 2.3, 6.65, 37.5], { surf: 'metal' });
    // Invisible structural side wall colliders matching exact approved doorways!
    const addSideColliders = (xCenter, openings) => {
      const sorted = [...openings].sort((a, b) => a[0] - b[0]);
      let cur = 1.5;
      for (const [oz0, oz1, oy0, oy1] of sorted) {
        if (oz0 > cur + 0.01) addCollider([xCenter - 0.2, YP, cur], [xCenter + 0.2, 6.1, oz0], { surf: 'metal' });
        if (oy1 < 6.1 - 0.01) addCollider([xCenter - 0.2, oy1, oz0], [xCenter + 0.2, 6.1, oz1], { surf: 'metal' });
        cur = Math.max(cur, oz1);
      }
      if (37.5 > cur + 0.01) addCollider([xCenter - 0.2, YP, cur], [xCenter + 0.2, 6.1, 37.5], { surf: 'metal' });
    };
    addSideColliders(PX - 2.35, [[4.0, 7.2, YP, YP + 2.65], [19.5, 22.5, YP, YP + 2.5]]);
    addSideColliders(PX + 2.35, [[19.5, 22.5, YP, YP + 2.5]]);

    // Dorsal antennas + flashing red aviation beacon on curved fuselage crown
    box(PX - 0.04, 6.72, 11.5, PX + 0.04, 7.45, 12.6, materials.planeWhite, { solid: false });
    box(PX - 0.04, 6.72, 25.5, PX + 0.04, 7.22, 26.3, materials.planeWhite, { solid: false });
    const beacon = new THREE.SphereGeometry(0.14, 10, 8);
    beacon.translate(PX, 6.86, 17.5);
    addGeo(beacon, materials.navRed, { worldUV: false });
    pushHalo([PX, 6.95, 17.5], 0.85, [1.0, 0.28, 0.22]);

    // Sculpted Cabin Interior: Overhead baggage bins tucked neatly against curved ceiling + cozy warm LED coves!
    box(PX - 2.08, 5.18, 8.6, PX - 1.24, 5.90, 36.8, materials.planeWhite, { solid: false });
    box(PX + 1.24, 5.18, 8.6, PX + 2.08, 5.90, 36.8, materials.planeWhite, { solid: false });
    box(PX - 1.26, 5.20, 8.8, PX - 1.20, 5.30, 36.6, materials.brass, { solid: false });
    box(PX + 1.20, 5.20, 8.8, PX + 1.26, 5.30, 36.6, materials.brass, { solid: false });
    box(PX - 1.18, 5.92, 4.0, PX - 0.96, 5.98, 36.5, materials.ceilingLight, { solid: false, worldUV: false });
    box(PX + 0.96, 5.92, 4.0, PX + 1.18, 5.98, 36.5, materials.ceilingLight, { solid: false, worldUV: false });
    for (let lz = 8; lz <= 32; lz += 8) pushHalo([PX, 5.86, lz], 0.85, [1.0, 0.82, 0.56]);
    box(PX - 0.45, 5.75, 37.24, PX + 0.45, 5.95, 37.32, materials.navGreen, { solid: false });

    // Forward Walnut & Brass Galley Arch + Ergonomic Passenger Seats
    box(PX - 2.05, YP, 8.2, PX - 1.35, YP + 2.3, 8.55, materials.wallWoodPanel);
    box(PX + 1.35, YP, 8.2, PX + 2.05, YP + 2.3, 8.55, materials.wallWoodPanel);
    box(PX - 1.38, YP, 8.16, PX - 1.31, YP + 2.32, 8.59, materials.brass, { solid: false });
    box(PX + 1.31, YP, 8.16, PX + 1.38, YP + 2.32, 8.59, materials.brass, { solid: false });
    for (let sz = 10.2; sz <= 34.5; sz += 2.6) {
      if (sz >= 18.8 && sz <= 23.2) continue;
      for (const [sx0, sx1] of [[PX - 2.05, PX - 1.02], [PX + 1.02, PX + 2.05]]) {
        addCollider([sx0, YP, sz - 0.45], [sx1, YP + 1.05, sz + 0.45], { surf: 'metal' });
        box(sx0, YP, sz - 0.42, sx1, YP + 0.44, sz + 0.35, materials.planeSeat, { solid: false });
        box(sx0, YP + 0.42, sz + 0.14, sx1, YP + 1.05, sz + 0.44, materials.planeSeat, { solid: false });
        box(sx0 + 0.06, YP + 0.84, sz + 0.11, sx1 - 0.06, YP + 1.07, sz + 0.45, materials.burgerCream, { solid: false });
        box((sx0 + sx1) / 2 - 0.04, YP + 0.44, sz - 0.38, (sx0 + sx1) / 2 + 0.04, YP + 0.58, sz + 0.18, materials.brass, { solid: false });
      }
    }

    // 5) SLEEK AERODYNAMIC VERTICAL TAIL STABILIZER + SWEPT HORIZONTAL TAILPLANES
    const finShape = new THREE.Shape();
    finShape.moveTo(0.0, 0.0);
    finShape.lineTo(3.6, 1.0);    // smooth dorsal root strake fillet anchored into crown!
    finShape.lineTo(9.4, 7.2);    // 41-deg swept leading edge
    finShape.lineTo(12.2, 7.2);   // sleek tapered fin cap
    finShape.lineTo(10.8, 0.5);   // rudder trailing edge anchored into tail cone!
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.30, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2 });
    finGeo.rotateY(-Math.PI / 2);
    finGeo.translate(PX + 0.15, 5.55, 36.8);
    addGeo(finGeo, materials.planeStripe, { worldUV: false });
    const finGold = new THREE.Shape();
    finGold.moveTo(4.8, 2.2); finGold.lineTo(11.1, 2.2); finGold.lineTo(11.5, 3.4); finGold.lineTo(6.0, 3.4); finGold.closePath();
    const finGoldGeo = new THREE.ExtrudeGeometry(finGold, { depth: 0.48, bevelEnabled: false });
    finGoldGeo.rotateY(-Math.PI / 2);
    finGoldGeo.translate(PX + 0.24, 5.55, 36.8);
    addGeo(finGoldGeo, materials.planeGold, { worldUV: false });
    pushHalo([PX, 12.9, 47.8], 0.95, [1.0, 0.28, 0.20]);

    for (const side of [-1, 1]) {
      const sh = new THREE.Shape();
      sh.moveTo(0, 0); sh.lineTo(side * 7.2, 2.4); sh.lineTo(side * 7.2, 3.7); sh.lineTo(0, 3.2); sh.closePath();
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.20, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2 });
      g.rotateX(Math.PI / 2);
      g.rotateZ(side * 0.08);
      g.translate(PX, 5.72, 43.2); // anchored solidly inside upswept tail cone!
      addGeo(g, materials.planeWhite, { worldUV: false });
    }

    // 6) TRUE 3D CAMBERED SWEPT AIRFOIL WINGS + CURVED BELLY WINGBOX FAIRING + BLENDED SHARKLETS!
    // Kept strictly below cabin floor YP=3.15 (top = 2.38 + 0.72 = 3.10m) so cabin aisle stays 100% flush!
    const bellyFairing = new THREE.SphereGeometry(1.0, 20, 14);
    bellyFairing.scale(3.10, 0.72, 8.2);
    bellyFairing.translate(PX, 2.38, 21.2);
    addGeo(bellyFairing, materials.planeWhite, { worldUV: false });

    addCollider([-34.0, 2.38, 17.5], [PX - 2.4, 2.78, 25.5], { surf: 'metal' });
    addCollider([-43.0, 2.45, 20.5], [-34.0, 2.82, 26.5], { surf: 'metal' });
    addCollider([PX + 2.4, 2.38, 17.5], [-14.0, 2.78, 25.5], { surf: 'metal' });
    addCollider([-14.0, 2.45, 20.5], [-6.5, 2.82, 26.5], { surf: 'metal' });

    const airfoil = [
      [0.00,  0.00], [0.08,  0.42], [0.25,  0.54], [0.55,  0.44], [0.85,  0.22], [1.00,  0.00],
      [0.82, -0.14], [0.50, -0.26], [0.22, -0.32], [0.06, -0.24],
    ];
    const loftAirfoilWing = (stations, mat, flipSide = false) => {
      const pos = [], uvs = [];
      const evalPt = (st, [au, ay]) => {
        const roll = st.roll || 0;
        return [
          st.x - Math.sin(roll) * ay * st.thick,
          st.y + Math.cos(roll) * ay * st.thick,
          st.z0 + au * (st.z1 - st.z0),
        ];
      };
      const push = (a, b, c) => {
        pos.push(...a, ...b, ...c);
        uvs.push(0, 0, 1, 0, 1, 1);
      };
      for (let s = 0; s < stations.length - 1; s++) {
        const s0 = stations[s], s1 = stations[s + 1];
        for (let k = 0; k < airfoil.length; k++) {
          const a0 = airfoil[k], a1 = airfoil[(k + 1) % airfoil.length];
          const p00 = evalPt(s0, a0), p01 = evalPt(s0, a1);
          const p10 = evalPt(s1, a0), p11 = evalPt(s1, a1);
          if (flipSide) {
            push(p00, p11, p01); push(p00, p10, p11);
          } else {
            push(p00, p01, p11); push(p00, p11, p10);
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.computeVertexNormals();
      addGeo(g, mat, { worldUV: false });
    };

    for (const [side, tipX] of [[-1, -43.0], [1, -6.5]]) {
      const rootX = PX + side * 2.15;
      const midX = rootX + (tipX - rootX) * 0.45;
      loftAirfoilWing([
        { x: rootX, y: 2.50, z0: 15.8, z1: 26.2, thick: 0.92, roll: 0 },
        { x: midX,  y: 2.66, z0: 18.6, z1: 25.8, thick: 0.56, roll: 0 },
        { x: tipX,  y: 2.86, z0: 21.8, z1: 26.2, thick: 0.28, roll: 0 },
      ], materials.planeWhite, side < 0);

      // Curved Blended Airbus/Boeing Sharklet Winglet arching gracefully upward with true 3D thickness!
      const sharkStations = [];
      for (let i = 0; i <= 5; i++) {
        const t = i / 5;
        const arcX = tipX + side * (Math.sin(t * Math.PI * 0.5) * 0.78);
        const arcY = 2.86 + Math.pow(t, 1.35) * 2.35;
        const z0 = 21.8 + t * 2.8;
        const z1 = 26.2 + t * 0.5;
        sharkStations.push({ x: arcX, y: arcY, z0, z1, thick: 0.26 * (1 - t * 0.42), roll: side * t * Math.PI * 0.48 });
      }
      loftAirfoilWing(sharkStations, materials.planeStripe, side < 0);

      // Sleek aerodynamic underwing flap-track canoe fairings
      for (const fFrac of [0.30, 0.56, 0.78]) {
        const fx = rootX + (tipX - rootX) * fFrac;
        const fz = 25.4 + fFrac * 0.4;
        cyl(fx, 2.26 + fFrac * 0.22, fz, 0.14, 0.10, 2.6, 'z', materials.steel, 10);
      }
      // Port Red / Starboard Green Wingtip Navigation Strobe Pod
      const navOrb = new THREE.SphereGeometry(0.18, 10, 8);
      navOrb.translate(tipX + side * 0.18, 2.90, 21.8);
      addGeo(navOrb, side < 0 ? materials.navRed : materials.navGreen, { worldUV: false });
      pushHalo([tipX + side * 0.25, 2.92, 21.8], 1.0, side < 0 ? [1.0, 0.25, 0.20] : [0.25, 1.0, 0.45]);
    }

    // 7) HIGH-BYPASS DOUBLE-WALLED LATHED TURBOFAN ENGINES (Aerodynamic Nacelles + Pylons!)
    for (const ex of [PX - 8.5, PX + 8.5]) {
      // Aerodynamic curved outer + inner intake nacelle lathe profile (along Y, then rotated to Z)
      const cowlPts = [
        new THREE.Vector2(0.84, 0.85), // inner fan duct wall
        new THREE.Vector2(0.92, 0.12), // inner intake throat
        new THREE.Vector2(1.02, 0.00), // rounded chrome lip
        new THREE.Vector2(1.14, 0.35), // curved forward cowl bulge
        new THREE.Vector2(1.18, 1.45), // max fan diameter
        new THREE.Vector2(1.06, 3.10), // tapered fan cowl
        new THREE.Vector2(0.84, 4.45), // bypass nozzle exit
      ];
      const cowl = new THREE.LatheGeometry(cowlPts, 24);
      cowl.rotateX(Math.PI / 2);
      cowl.translate(ex, 1.60, 15.85);
      addGeo(cowl, materials.planeWhite, { worldUV: false });

      // Brushed chrome intake lip ring
      const lip = new THREE.TorusGeometry(0.99, 0.095, 10, 24);
      lip.translate(ex, 1.60, 15.92);
      addGeo(lip, materials.steel, { worldUV: false });
      // Deep dark fan backplate + 18 twisted titanium fan blades + spiraled white spinner cone
      cyl(ex, 1.60, 16.58, 0.90, 0.90, 0.18, 'z', materials.darkMetal, 20);
      for (let b = 0; b < 18; b++) {
        const ba = (b / 18) * Math.PI * 2;
        const blade = new THREE.BoxGeometry(0.11, 0.74, 0.04);
        blade.rotateY(0.32);
        blade.rotateZ(ba);
        blade.translate(ex + Math.cos(ba + Math.PI / 2) * 0.44, 1.60 + Math.sin(ba + Math.PI / 2) * 0.44, 16.44);
        addGeo(blade, materials.steel, { worldUV: false });
      }
      cyl(ex, 1.60, 16.22, 0.05, 0.28, 0.65, 'z', materials.planeWhite, 14);
      // Hot-section core exhaust cone + streamlined aerodynamic underwing pylon!
      cyl(ex, 1.60, 20.85, 0.66, 0.36, 1.55, 'z', materials.darkMetal, 18);
      const pylonShape = new THREE.Shape();
      pylonShape.moveTo(0, 0); pylonShape.lineTo(4.2, 0); pylonShape.lineTo(4.8, 0.85); pylonShape.lineTo(0.8, 0.85); pylonShape.closePath();
      const pylon = new THREE.ExtrudeGeometry(pylonShape, { depth: 0.44, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 1 });
      pylon.rotateY(-Math.PI / 2);
      pylon.translate(ex + 0.22, 2.08, 16.8);
      addGeo(pylon, materials.steel, { worldUV: false });
      addCollider([ex - 1.05, 0.75, 15.8], [ex + 1.05, 2.48, 21.2], { surf: 'metal' });
    }

    // 8) DUAL-WHEEL HYDRAULIC LANDING GEAR (Nose + Main Bogies + Gear Doors + Taxi Lamp)
    cyl(PX, 1.30, 3.4, 0.18, 0.18, 2.05, 'y', materials.steel, 10);
    for (const dx of [-0.36, 0.36]) {
      cyl(PX + dx, 0.45, 3.4, 0.45, 0.45, 0.26, 'x', materials.tire, 16);
      cyl(PX + dx, 0.45, 3.4, 0.22, 0.22, 0.28, 'x', materials.steel, 12);
    }
    box(PX - 0.14, 1.45, 3.16, PX + 0.14, 1.65, 3.24, materials.warmBulb, { solid: false });
    pushHalo([PX, 1.55, 3.1], 0.72, [1.0, 0.90, 0.70]);
    addCollider([PX - 0.5, Y0, 2.9], [PX + 0.5, 2.25, 3.9], { surf: 'metal' });
    for (const gx of [PX - 3.0, PX + 3.0]) {
      cyl(gx, 1.42, 22.9, 0.22, 0.22, 2.15, 'y', materials.steel, 10);
      for (const dx of [-0.48, 0.48]) {
        cyl(gx + dx, 0.58, 22.9, 0.58, 0.58, 0.36, 'x', materials.tire, 16);
        cyl(gx + dx, 0.58, 22.9, 0.28, 0.28, 0.38, 'x', materials.steel, 12);
      }
      addCollider([gx - 0.7, Y0, 22.1], [gx + 0.7, 2.35, 23.7], { surf: 'metal' });
    }
  }

  // =========================================================================
  // 8. AVIATION ULD CARGO CONTAINER + GROUND SERVICE FLEET + DISTANT JETS
  // =========================================================================
  function addUldCargo(x0, y0, z0, x1, y1, z1, mat = materials.cargoUld) {
    addCollider([x0, y0, z0], [x1, y1, z1], { surf: 'metal' });
    // Base forklift pallet deck + corner bumper frame + stenciled ULD aluminum shell!
    box(x0 - 0.04, y0, z0 - 0.04, x1 + 0.04, y0 + 0.18, z1 + 0.04, materials.darkMetal, { solid: false });
    box(x0, y0 + 0.18, z0, x1, y1 - 0.12, z1, mat, { solid: false, worldUV: false });
    box(x0 - 0.03, y1 - 0.12, z0 - 0.03, x1 + 0.03, y1, z1 + 0.03, materials.steel, { solid: false });
  }

  function addGroundFleet(Y0) {
    // --- Sculpted Aviation Fuel Tanker Truck (X: -9.2..4.5, Z: 29.0..32.8) ---
    addCollider([-6.5, Y0, 29.0], [4.5, 2.35, 32.8], { surf: 'metal' });
    addCollider([-9.2, Y0, 29.4], [-6.5, 2.25, 32.4], { surf: 'metal' });
    box(-6.6, 0.58, 29.25, 4.45, 0.96, 32.55, materials.darkMetal, { solid: false });
    cyl(-1.0, 1.65, 30.9, 1.16, 1.16, 10.2, 'x', materials.planeWhite, 20);
    cyl(-1.0, 1.65, 30.9, 1.19, 1.19, 1.75, 'x', materials.coverBurger, 20);
    cyl(-1.0, 1.65, 30.9, 1.20, 1.20, 0.24, 'x', materials.planeGold, 20);
    box(-5.2, 2.78, 30.35, 3.2, 2.86, 31.45, materials.steel, { solid: false });
    for (const hx of [-3.5, -1.0, 1.5]) cyl(hx, 2.88, 30.9, 0.36, 0.36, 0.14, 'y', materials.darkMetal, 10);
    box(-9.12, 0.56, 29.45, -6.58, 2.24, 32.35, materials.cargoYellow, { solid: false });
    box(-9.18, 1.38, 29.62, -8.55, 2.08, 32.18, materials.darkGlass, { solid: false });
    box(-9.18, 0.82, 29.75, -9.08, 1.24, 32.05, materials.steel, { solid: false });
    box(-9.18, 0.84, 29.52, -9.10, 1.04, 29.82, materials.warmBulb, { solid: false });
    box(-9.18, 0.84, 31.98, -9.10, 1.04, 32.28, materials.warmBulb, { solid: false });
    cyl(-7.8, 2.38, 30.9, 0.16, 0.18, 0.22, 'y', materials.warmBulb, 10);
    pushHalo([-7.8, 2.45, 30.9], 0.82, [1.0, 0.72, 0.20]);
    for (const wx of [-8.0, -4.4, 1.8, 3.2]) {
      for (const wz of [29.32, 32.48]) {
        cyl(wx, 0.48, wz, 0.48, 0.48, 0.34, 'z', materials.tire, 14);
        cyl(wx, 0.48, wz, 0.24, 0.24, 0.36, 'z', materials.steel, 10);
      }
    }

    // --- Yellow Airport Baggage Tug + 3 Linked Luggage Carts (West Tarmac) ---
    addCollider([-45.5, Y0, 12.0], [-42.5, 1.55, 15.2], { surf: 'metal' });
    box(-45.4, 0.35, 12.0, -42.6, 1.15, 15.2, materials.cargoYellow, { solid: false });
    box(-45.1, 1.15, 12.6, -42.9, 1.58, 14.3, materials.darkGlass, { solid: false });
    box(-45.2, 1.58, 12.5, -42.8, 1.66, 14.4, materials.steel, { solid: false });
    cyl(-44.0, 1.78, 13.4, 0.12, 0.14, 0.18, 'y', materials.warmBulb, 8);
    pushHalo([-44.0, 1.85, 13.4], 0.68, [1.0, 0.72, 0.22]);
    for (const wz of [12.6, 14.6]) {
      cyl(-45.4, 0.34, wz, 0.34, 0.34, 0.26, 'x', materials.tire, 12);
      cyl(-42.6, 0.34, wz, 0.34, 0.34, 0.26, 'x', materials.tire, 12);
    }
    const bagMats = [materials.coverBurger, materials.coverBlue, materials.leatherCognac, materials.cargoYellow, materials.velvetEmerald];
    [17.0, 22.5, 28.0].forEach((cz, idx) => {
      addCollider([-45.5, Y0, cz], [-42.5, 1.45, cz + 3.5], { surf: 'metal' });
      box(-44.1, 0.42, cz - 1.8, -43.9, 0.50, cz, materials.darkMetal, { solid: false });
      box(-45.5, 0.34, cz, -42.5, 0.56, cz + 3.5, materials.steel, { solid: false });
      box(-45.5, 0.56, cz, -42.5, 1.38, cz + 0.10, materials.cargoYellow, { solid: false });
      box(-45.5, 0.56, cz + 3.4, -42.5, 1.38, cz + 3.5, materials.cargoYellow, { solid: false });
      box(-45.3, 0.56, cz + 0.25, -43.85, 1.36, cz + 1.55, bagMats[idx % 5], { solid: false });
      box(-43.75, 0.56, cz + 0.32, -42.7, 1.44, cz + 1.75, bagMats[(idx + 1) % 5], { solid: false });
      box(-45.2, 0.56, cz + 1.78, -43.6, 1.28, cz + 3.22, bagMats[(idx + 2) % 5], { solid: false });
      box(-43.5, 0.56, cz + 1.95, -42.75, 1.48, cz + 3.18, bagMats[(idx + 3) % 5], { solid: false });
      for (const wz of [cz + 0.65, cz + 2.85]) {
        cyl(-45.4, 0.30, wz, 0.30, 0.30, 0.22, 'x', materials.tire, 12);
        cyl(-42.6, 0.30, wz, 0.30, 0.30, 0.22, 'x', materials.tire, 12);
      }
    });

    // --- Detailed Airport Shuttle Bus in South Courtyard (X: 16..24, Z: 50..52.8) ---
    addCollider([16.0, Y0, 50.0], [24.0, 2.2, 52.8], { surf: 'metal' });
    box(16.0, 0.45, 50.0, 24.0, 1.22, 52.8, materials.planeWhite, { solid: false });
    box(15.96, 0.42, 49.94, 24.04, 0.62, 52.86, materials.darkMetal, { solid: false }); // rubber bumper skirt
    box(15.98, 0.96, 49.98, 24.02, 1.12, 52.82, materials.planeGold, { solid: false }); // Solstice gold beltline stripe!
    box(16.0, 1.22, 50.0, 24.0, 2.02, 52.8, materials.darkGlass, { solid: false });
    // Crisp window pillars along bus sides
    for (let px = 17.5; px <= 22.5; px += 1.65) {
      box(px - 0.08, 1.22, 49.97, px + 0.08, 2.04, 52.83, materials.planeWhite, { solid: false });
    }
    box(16.0, 2.02, 50.0, 24.0, 2.24, 52.8, materials.planeStripe, { solid: false });
    box(15.96, 1.94, 50.4, 16.04, 2.18, 52.4, materials.signGates, { solid: false }); // front destination LED
    box(18.2, 2.24, 50.6, 21.8, 2.50, 52.2, materials.steel, { solid: false });
    box(15.94, 0.68, 50.2, 16.04, 0.90, 50.56, materials.warmBulb, { solid: false });
    box(15.94, 0.68, 52.24, 16.04, 0.90, 52.6, materials.warmBulb, { solid: false });
    box(23.96, 0.68, 50.2, 24.06, 0.90, 50.56, materials.navRed, { solid: false });
    box(23.96, 0.68, 52.24, 24.06, 0.90, 52.6, materials.navRed, { solid: false });
    for (const bx of [17.8, 22.2]) {
      for (const bz of [50.1, 52.7]) {
        cyl(bx, 0.44, bz, 0.44, 0.44, 0.30, 'z', materials.tire, 14);
        cyl(bx, 0.44, bz, 0.22, 0.22, 0.32, 'z', materials.steel, 10);
      }
    }
  }

  // Sleek Sculpted Distant Parked Jet (replaces plain cylinder on outer airfield!)
  function addDistantJet(dx, dz, yaw = 0) {
    const gAll = (geo, mat) => {
      geo.rotateY(yaw);
      geo.translate(dx, 0, dz);
      addGeo(geo, mat, { worldUV: false });
    };
    const body = new THREE.CylinderGeometry(2.0, 2.0, 30, 14);
    body.rotateX(Math.PI / 2); body.translate(0, 4.1, 0);
    gAll(body, materials.planeWhite);
    const nose = new THREE.ConeGeometry(2.0, 5.5, 14);
    nose.rotateX(-Math.PI / 2); nose.translate(0, 4.1, -17.7);
    gAll(nose, materials.planeWhite);
    const tail = new THREE.ConeGeometry(1.9, 7.0, 14);
    tail.rotateX(Math.PI / 2); tail.translate(0, 4.4, 18.5);
    gAll(tail, materials.planeWhite);
    for (const s of [-1, 1]) {
      const sh = new THREE.Shape();
      sh.moveTo(0, -3); sh.lineTo(s * 16, 3); sh.lineTo(s * 16, 7); sh.lineTo(0, 4); sh.closePath();
      const wg = new THREE.ExtrudeGeometry(sh, { depth: 0.36, bevelEnabled: false });
      wg.rotateX(Math.PI / 2); wg.translate(0, 3.1, 0);
      gAll(wg, materials.planeWhite);
      const eng = new THREE.CylinderGeometry(0.85, 0.75, 4.0, 12);
      eng.rotateX(Math.PI / 2); eng.translate(s * 6.5, 2.0, -1.0);
      gAll(eng, materials.steel);
    }
    const fin = new THREE.Shape();
    fin.moveTo(0, 0); fin.lineTo(5.5, 6.2); fin.lineTo(8.2, 6.2); fin.lineTo(7.2, 0); fin.closePath();
    const fg = new THREE.ExtrudeGeometry(fin, { depth: 0.3, bevelEnabled: false });
    fg.rotateY(-Math.PI / 2); fg.translate(0.15, 5.4, 12.2);
    gAll(fg, materials.planeStripe);
    pushHalo([dx, 12.0, dz + 16 * Math.cos(yaw)], 1.3, [1.0, 0.25, 0.20]);
  }

  function addFloodlightTower(lx, lz, h = 15.5) {
    cyl(lx, h / 2, lz, 0.16, 0.30, h, 'y', materials.steel, 10);
    box(lx - 0.55, 0, lz - 0.55, lx + 0.55, 0.65, lz + 0.55, materials.wallExt, { solid: false });
    box(lx - 1.7, h - 0.5, lz - 0.42, lx + 1.7, h + 0.35, lz + 0.42, materials.darkMetal, { solid: false });
    box(lx - 1.55, h - 0.38, lz - 0.46, lx + 1.55, h + 0.24, lz + 0.46, materials.warmBulb, { solid: false });
    pushHalo([lx, h - 0.1, lz], 2.8, [1.0, 0.82, 0.48]);
  }

  // =========================================================================
  // 10. SOLSTICE-GRADE ENVIRONMENTAL PROPS: TRASH BINS, GIFT SHOP BOUTIQUE,
  //     VASES, BOTTLES, LUGGAGE CARTS, SUITCASES, KIOSKS, STANCHIONS & CLUTTER
  // =========================================================================

  // Helper: place rotated/translated sub-geometry cleanly
  const addLocalBox = (cx, y, cz, yaw, lx0, ly0, lz0, lx1, ly1, lz1, mat) => {
    const w = Math.abs(lx1 - lx0), h = Math.abs(ly1 - ly0), d = Math.abs(lz1 - lz0);
    if (w < 1e-4 || h < 1e-4 || d < 1e-4) return;
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate((lx0 + lx1) / 2, (ly0 + ly1) / 2, (lz0 + lz1) / 2);
    if (yaw) g.rotateY(yaw);
    g.translate(cx, y, cz);
    addGeo(g, mat, { worldUV: false });
  };
  const addLocalCyl = (cx, y, cz, yaw, lx, ly, lz, rTop, rBot, len, axis, mat, segs = 10) => {
    const g = new THREE.CylinderGeometry(rTop, rBot, len, segs);
    if (axis === 'x') g.rotateZ(Math.PI / 2);
    else if (axis === 'z') g.rotateX(Math.PI / 2);
    g.translate(lx, ly, lz);
    if (yaw) g.rotateY(yaw);
    g.translate(cx, y, cz);
    addGeo(g, mat, { worldUV: false });
  };

  // Sculpted Solstice Airport Twin Brushed-Steel & Walnut Trash / Recycling Bin!
  function addTrashBin(cx, y, cz, { dual = true, axis = 'x', solid = false } = {}) {
    const offsets = dual ? (axis === 'x' ? [-0.24, 0.24] : [-0.24, 0.24]) : [0];
    if (solid) {
      const rx = dual && axis === 'x' ? 0.46 : 0.24;
      const rz = dual && axis === 'z' ? 0.46 : 0.24;
      addCollider([cx - rx, y, cz - rz], [cx + rx, y + 0.86, cz + rz], { surf: 'metal' });
    }
    offsets.forEach((off, idx) => {
      const bx = cx + (axis === 'x' ? off : 0);
      const bz = cz + (axis === 'z' ? off : 0);
      // Dark rubber plinth + brushed steel tapered body + fluted walnut wrap + brass top rim
      cyl(bx, y + 0.03, bz, 0.19, 0.20, 0.06, 'y', materials.tire, 12);
      cyl(bx, y + 0.42, bz, 0.205, 0.185, 0.72, 'y', materials.steel, 12);
      cyl(bx, y + 0.36, bz, 0.210, 0.195, 0.42, 'y', materials.walnut, 12);
      cyl(bx, y + 0.78, bz, 0.215, 0.215, 0.045, 'y', materials.brass, 12);
      // Recessed dark chute & arched stainless hood
      cyl(bx, y + 0.81, bz, 0.165, 0.165, 0.04, 'y', materials.darkMetal, 10);
      cyl(bx, y + 0.84, bz, 0.11, 0.19, 0.08, 'y', materials.steel, 10);
      // Color-coded waste/recycling badge band (navy recycling / dark charcoal general waste)
      const badgeMat = idx === 1 ? materials.coverBlue : materials.velvetEmerald;
      cyl(bx, y + 0.64, bz, 0.208, 0.206, 0.065, 'y', badgeMat, 12);
    });
  }

  // Sculpted Solstice Ceramic Vase (LatheGeometry amphora / teardrop + brass rim + green sprig)
  function addVase(cx, y, cz, { scale = 1.0, variant = 0 } = {}) {
    const pts = variant === 0
      ? [[0.001, 0], [0.09, 0], [0.13, 0.08], [0.15, 0.20], [0.11, 0.32], [0.065, 0.40], [0.085, 0.46], [0.06, 0.46]]
      : [[0.001, 0], [0.08, 0], [0.12, 0.14], [0.10, 0.28], [0.06, 0.38], [0.075, 0.42], [0.055, 0.42]];
    const lathe = new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r * scale, h * scale)), 10);
    lathe.translate(cx, y, cz);
    const mat = variant === 0 ? materials.ceramicWhite : variant === 1 ? materials.velvetEmerald : materials.brass;
    addGeo(lathe, mat, { worldUV: false });
    cyl(cx, y + (variant === 0 ? 0.45 : 0.41) * scale, cz, 0.088 * scale, 0.082 * scale, 0.025 * scale, 'y', materials.brass, 10);
    // Decorative botanical sprigs rising out of vase mouth
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1 + variant;
      const g = new THREE.BoxGeometry(0.055 * scale, 0.22 * scale, 0.015 * scale);
      g.rotateZ((i - 1) * 0.28);
      g.rotateY(a);
      g.translate(cx + Math.cos(a) * 0.03 * scale, y + (0.50 + (i % 2) * 0.05) * scale, cz + Math.sin(a) * 0.03 * scale);
      addGeo(g, materials.palmLeaf, { worldUV: false });
    }
  }

  // Sculpted Boutique Perfume / Single-Malt Spirit Bottle Row
  function addBottleRow(x0, y, z0, x1, z1, { count = 5, tall = true } = {}) {
    const mats = [materials.bottleAmber, materials.bottleEmerald, materials.ceramicWhite, materials.bottleAmber, materials.bottleEmerald];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const bx = x0 + (x1 - x0) * t;
      const bz = z0 + (z1 - z0) * t;
      const h = (tall ? 0.24 : 0.15) + ((i * 37) % 3) * 0.035;
      const r = tall ? 0.042 : 0.038;
      const mat = mats[i % mats.length];
      if (i % 3 === 1 && !tall) {
        // Faceted square luxury perfume flacon!
        box(bx - r, y, bz - r * 0.7, bx + r, y + h * 0.72, bz + r * 0.7, mat, { solid: false });
        cyl(bx, y + h * 0.86, bz, r * 0.48, r * 0.48, h * 0.28, 'y', materials.brass, 8);
      } else {
        cyl(bx, y + h * 0.38, bz, r, r * 0.96, h * 0.76, 'y', mat, 8);
        cyl(bx, y + h * 0.84, bz, r * 0.36, r * 0.65, h * 0.18, 'y', mat, 8);
        cyl(bx, y + h * 0.96, bz, r * 0.42, r * 0.42, h * 0.10, 'y', materials.brass, 8);
      }
    }
  }

  // Luxury Wrapped Duty-Free Gift Boxes & Boutique Shopping Bags
  function addGiftBoxes(cx, y, cz, yaw = 0) {
    addLocalBox(cx, y, cz, yaw, -0.24, 0, -0.16, 0.06, 0.20, 0.14, materials.burgerCream);
    addLocalBox(cx, y, cz, yaw, -0.245, 0.17, -0.165, 0.065, 0.21, 0.145, materials.brass);
    addLocalBox(cx, y, cz, yaw, -0.11, 0, -0.165, -0.07, 0.215, 0.145, materials.brass);
    addLocalBox(cx, y, cz, yaw, -0.16, 0.205, -0.10, 0.02, 0.34, 0.08, materials.velvetEmerald);
    addLocalBox(cx, y, cz, yaw, -0.165, 0.31, -0.105, 0.025, 0.345, 0.085, materials.brass);
    // Upright boutique shopping bag beside boxes
    addLocalBox(cx, y, cz, yaw, 0.10, 0, -0.10, 0.30, 0.28, 0.06, materials.coverBurger);
    addLocalBox(cx, y, cz, yaw, 0.14, 0.28, -0.03, 0.26, 0.34, -0.01, materials.brass);
  }

  // Miniature Solstice Air Model Jet on Brushed-Brass Pedestal (Hero Gift Shop Centerpiece!)
  function addMiniPlaneModel(cx, y, cz, yaw = 0) {
    // Walnut base + angled brass stand
    addLocalCyl(cx, y, cz, yaw, 0, 0.025, 0, 0.18, 0.20, 0.05, 'y', materials.walnut, 12);
    addLocalCyl(cx, y, cz, yaw, 0, 0.16, 0, 0.018, 0.026, 0.26, 'y', materials.brass, 8);
    // Miniature fuselage, swept wings, twin engines & blue/gold tailfin
    addLocalCyl(cx, y, cz, yaw, 0, 0.30, 0, 0.052, 0.052, 0.72, 'z', materials.planeWhite, 10);
    addLocalCyl(cx, y, cz, yaw, 0, 0.30, -0.42, 0.008, 0.052, 0.14, 'z', materials.planeWhite, 8);
    addLocalCyl(cx, y, cz, yaw, 0, 0.31, 0.42, 0.052, 0.012, 0.15, 'z', materials.planeWhite, 8);
    addLocalBox(cx, y, cz, yaw, -0.34, 0.285, -0.04, 0.34, 0.305, 0.09, materials.planeWhite);
    addLocalBox(cx, y, cz, yaw, -0.14, 0.295, 0.32, 0.14, 0.310, 0.40, materials.planeWhite);
    addLocalBox(cx, y, cz, yaw, -0.012, 0.32, 0.28, 0.012, 0.48, 0.42, materials.planeStripe);
    addLocalBox(cx, y, cz, yaw, -0.014, 0.39, 0.30, 0.014, 0.42, 0.41, materials.planeGold);
    addLocalCyl(cx, y, cz, yaw, -0.14, 0.26, -0.02, 0.024, 0.022, 0.11, 'z', materials.steel, 8);
    addLocalCyl(cx, y, cz, yaw, 0.14, 0.26, -0.02, 0.024, 0.022, 0.11, 'z', materials.steel, 8);
  }

  // Sleek Countertop POS Cash Register / Check-in Monitor + Espresso Mug
  function addPosRegister(cx, y, cz, yaw = 0) {
    addLocalBox(cx, y, cz, yaw, -0.22, 0, -0.18, 0.22, 0.08, 0.16, materials.darkMetal);
    addLocalCyl(cx, y, cz, yaw, 0, 0.17, -0.05, 0.028, 0.036, 0.18, 'y', materials.steel, 8);
    addLocalBox(cx, y, cz, yaw, -0.20, 0.20, -0.08, 0.20, 0.44, -0.03, materials.darkMetal);
    addLocalBox(cx, y, cz, yaw, -0.18, 0.22, -0.028, 0.18, 0.42, -0.022, materials.signFids);
    // Tiny porcelain coffee cup beside monitor
    addLocalCyl(cx, y, cz, yaw, 0.34, 0.012, 0.04, 0.072, 0.06, 0.016, 'y', materials.ceramicWhite, 8);
    addLocalCyl(cx, y, cz, yaw, 0.34, 0.065, 0.04, 0.046, 0.038, 0.095, 'y', materials.ceramicWhite, 8);
  }

  // Compact Solstice Brass & Warm Linen Table/Counter Lamp
  function addTableLamp(cx, y, cz) {
    cyl(cx, y + 0.025, cz, 0.10, 0.115, 0.05, 'y', materials.brass, 10);
    cyl(cx, y + 0.20, cz, 0.018, 0.022, 0.32, 'y', materials.brass, 8);
    cyl(cx, y + 0.40, cz, 0.12, 0.17, 0.22, 'y', materials.lampShade, 12);
    cyl(cx, y + 0.51, cz, 0.122, 0.122, 0.018, 'y', materials.brass, 12);
    pushHalo([cx, y + 0.40, cz], 0.52, [1.0, 0.80, 0.44]);
  }

  // Espresso Cups + Stacked Glossy Magazines + Tray (Tabletop Storytelling!)
  function addCoffeeTableCluster(cx, y, cz, yaw = 0) {
    addLocalBox(cx, y, cz, yaw, -0.28, 0, -0.16, 0.04, 0.025, 0.14, materials.walnut);
    addLocalCyl(cx, y, cz, yaw, -0.18, 0.065, -0.02, 0.042, 0.035, 0.085, 'y', materials.ceramicWhite, 8);
    addLocalCyl(cx, y, cz, yaw, -0.05, 0.065, 0.04, 0.042, 0.035, 0.085, 'y', materials.ceramicWhite, 8);
    addLocalBox(cx, y, cz, yaw, 0.10, 0, -0.14, 0.38, 0.028, 0.12, materials.coverBlue);
    addLocalBox(cx, y, cz, yaw, 0.13, 0.028, -0.11, 0.36, 0.052, 0.10, materials.burgerCream);
  }

  // Sculpted Leather / Hard-Shell Airport Rolling Suitcase
  function addSuitcase(cx, y, cz, yaw = 0, variant = 0) {
    const bodyMat = variant === 0 ? materials.leatherCognac : variant === 1 ? materials.coverBlue : materials.coverBurger;
    const w = variant === 2 ? 0.52 : 0.62, h = variant === 2 ? 0.66 : 0.44, d = 0.24;
    addLocalBox(cx, y, cz, yaw, -w / 2, 0.05, -d / 2, w / 2, h + 0.05, d / 2, bodyMat);
    addLocalBox(cx, y, cz, yaw, -w / 2 - 0.01, 0.04, -d / 2 - 0.01, w / 2 + 0.01, 0.10, d / 2 + 0.01, materials.darkMetal);
    addLocalBox(cx, y, cz, yaw, -w / 2 + 0.06, 0.05, -d / 2 - 0.015, -w / 2 + 0.11, h + 0.05, d / 2 + 0.015, materials.brass);
    addLocalBox(cx, y, cz, yaw, w / 2 - 0.11, 0.05, -d / 2 - 0.015, w / 2 - 0.06, h + 0.05, d / 2 + 0.015, materials.brass);
    // Telescoping pull handle + top grip
    addLocalBox(cx, y, cz, yaw, -0.10, h + 0.05, -0.025, 0.10, h + 0.11, 0.025, materials.darkMetal);
    if (variant === 2) {
      addLocalCyl(cx, y, cz, yaw, -0.08, h + 0.22, 0, 0.014, 0.014, 0.34, 'y', materials.steel, 6);
      addLocalCyl(cx, y, cz, yaw, 0.08, h + 0.22, 0, 0.014, 0.014, 0.34, 'y', materials.steel, 6);
      addLocalBox(cx, y, cz, yaw, -0.10, h + 0.37, -0.025, 0.10, h + 0.41, 0.025, materials.tire);
    }
    for (const wx of [-w * 0.36, w * 0.36]) {
      addLocalCyl(cx, y, cz, yaw, wx, 0.03, 0, 0.03, 0.03, d * 0.7, 'z', materials.tire, 6);
    }
  }

  // Iconic Solstice Hotel Brass Birdcage Luggage Trolley Loaded with Suitcases!
  function addLuggageCart(cx, y, cz, yaw = 0, { solid = true } = {}) {
    if (solid) addCollider([cx - 0.62, y, cz - 0.52], [cx + 0.62, y + 1.15, cz + 0.52], { surf: 'metal' });
    // Walnut base + luxury burgundy carpet pad + brass perimeter bumper
    addLocalBox(cx, y, cz, yaw, -0.58, 0.12, -0.34, 0.58, 0.19, 0.34, materials.walnut);
    addLocalBox(cx, y, cz, yaw, -0.54, 0.19, -0.30, 0.54, 0.22, 0.30, materials.coverBurger);
    addLocalBox(cx, y, cz, yaw, -0.60, 0.13, -0.36, 0.60, 0.18, -0.33, materials.brass);
    addLocalBox(cx, y, cz, yaw, -0.60, 0.13, 0.33, 0.60, 0.18, 0.36, materials.brass);
    // 4 rubber caster wheels
    for (const wx of [-0.44, 0.44]) {
      for (const wz of [-0.24, 0.24]) {
        addLocalCyl(cx, y, cz, yaw, wx, 0.065, wz, 0.065, 0.065, 0.045, 'z', materials.tire, 8);
      }
    }
    // Tall brushed-brass birdcage vertical posts + arched top crossbar + center finial orb!
    for (const px of [-0.52, 0.52]) {
      addLocalCyl(cx, y, cz, yaw, px, 0.92, -0.26, 0.022, 0.022, 1.44, 'y', materials.brass, 8);
      addLocalCyl(cx, y, cz, yaw, px, 0.92, 0.26, 0.022, 0.022, 1.44, 'y', materials.brass, 8);
      addLocalCyl(cx, y, cz, yaw, px, 1.64, 0, 0.022, 0.022, 0.54, 'z', materials.brass, 8);
    }
    addLocalCyl(cx, y, cz, yaw, 0, 1.66, 0, 0.024, 0.024, 1.06, 'x', materials.brass, 8);
    const orb = new THREE.SphereGeometry(0.065, 8, 6);
    orb.translate(cx, y + 1.72, cz);
    addGeo(orb, materials.brass, { worldUV: false });
    // Stacked luggage on the trolley deck
    addSuitcase(cx, y + 0.22, cz, yaw + 0.12, 0);
    addLocalBox(cx, y, cz, yaw, -0.22, 0.71, -0.12, 0.24, 0.98, 0.12, materials.coverBlue);
    addLocalBox(cx, y, cz, yaw, -0.12, 0.71, -0.13, -0.08, 0.98, 0.13, materials.brass);
    addLocalBox(cx, y, cz, yaw, 0.10, 0.71, -0.13, 0.14, 0.98, 0.13, materials.brass);
  }

  // Polished Brass Queue Stanchions + Velvet Barrier Belt
  function addStanchionRun(x0, z0, x1, z1, y, posts = 3) {
    for (let i = 0; i < posts; i++) {
      const t = posts === 1 ? 0.5 : i / (posts - 1);
      const px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
      cyl(px, y + 0.03, pz, 0.15, 0.17, 0.06, 'y', materials.brass, 10);
      cyl(px, y + 0.48, pz, 0.028, 0.028, 0.92, 'y', materials.brass, 8);
      cyl(px, y + 0.95, pz, 0.042, 0.032, 0.05, 'y', materials.darkMetal, 8);
    }
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    if (len > 0.2) {
      const yaw = Math.atan2(dx, dz);
      const belt = new THREE.BoxGeometry(0.03, 0.065, len);
      belt.rotateY(yaw);
      belt.translate((x0 + x1) / 2, y + 0.86, (z0 + z1) / 2);
      addGeo(belt, materials.coverBurger, { worldUV: false });
    }
  }

  // Modern Airport Self-Check-In Touchscreen Kiosk
  function addSelfCheckinKiosk(cx, y, cz, yaw = 0) {
    addLocalBox(cx, y, cz, yaw, -0.26, 0, -0.22, 0.26, 0.08, 0.24, materials.darkMetal);
    addLocalBox(cx, y, cz, yaw, -0.20, 0.08, -0.16, 0.20, 1.48, 0.16, materials.steel);
    addLocalBox(cx, y, cz, yaw, -0.22, 1.02, -0.18, 0.22, 1.54, 0.18, materials.darkMetal);
    addLocalBox(cx, y, cz, yaw, -0.18, 1.08, 0.175, 0.18, 1.46, 0.19, materials.signFids);
    addLocalBox(cx, y, cz, yaw, -0.16, 0.84, 0.16, 0.16, 0.92, 0.22, materials.brass);
  }

  // Illuminated Airport Beverage & Travel Snack Vending Machine
  function addVendingMachine(cx, y, cz, yaw = 0, { solid = true } = {}) {
    if (solid) addCollider([cx - 0.56, y, cz - 0.44], [cx + 0.56, y + 2.02, cz + 0.44], { surf: 'metal' });
    addLocalBox(cx, y, cz, yaw, -0.54, 0, -0.40, 0.54, 2.02, 0.40, materials.darkMetal);
    addLocalBox(cx, y, cz, yaw, -0.48, 1.84, 0.39, 0.48, 1.98, 0.42, materials.onyxGlow);
    addLocalBox(cx, y, cz, yaw, -0.46, 0.56, 0.34, 0.22, 1.78, 0.39, materials.burgerCream);
    // 3 illuminated rows of colorful drink cans/bottles inside display window
    for (let r = 0; r < 3; r++) {
      const sy = 0.72 + r * 0.34;
      addLocalBox(cx, y, cz, yaw, -0.44, sy - 0.02, 0.34, 0.20, sy, 0.40, materials.steel);
      const rowMats = [materials.coverBurger, materials.bottleEmerald, materials.bottleAmber, materials.coverBlue];
      for (let c = 0; c < 4; c++) {
        addLocalCyl(cx, y, cz, yaw, -0.36 + c * 0.15, sy + 0.10, 0.37, 0.036, 0.036, 0.18, 'y', rowMats[(c + r) % 4], 6);
      }
    }
    addLocalBox(cx, y, cz, yaw, -0.46, 0.54, 0.402, 0.22, 1.80, 0.414, materials.glass);
    // Keypad & pickup chute on right side
    addLocalBox(cx, y, cz, yaw, 0.27, 1.02, 0.39, 0.46, 1.48, 0.42, materials.brass);
    addLocalBox(cx, y, cz, yaw, -0.44, 0.16, 0.36, 0.44, 0.42, 0.42, materials.tire);
  }

  // =========================================================================
  // 11. LUXURY SOLSTICE DUTY-FREE GIFT SHOP INTERIOR (X=-17..-3, Z=-30..-16)
  // =========================================================================
  function addGiftShopInterior(y, addDestructiblePane) {
    // Signature woven Solstice boutique runner rug framing the central onyx island
    box(-14.6, y + 0.005, -26.0, -5.4, y + 0.022, -20.2, materials.rugLuxury, { solid: false, worldUV: false });

    // Overhead illuminated SOLSTICE DUTY FREE signs facing BOTH Atrium (North) and Glass Hallway (South)
    signPanel(-13.8, y + 3.55, -30.26, -6.2, y + 4.48, -30.18, materials.signDutyFree);
    signPanel(-12.2, y + 3.46, -15.78, -7.8, y + 4.06, -15.70, materials.signDutyFree);

    // Full-length Illuminated Walnut & Brass Wall Display Shelving on BOTH West (-16.55) & East (-3.45) walls!
    for (const [side, wx] of [[-1, -16.65], [1, -3.35]]) {
      const xMin = side < 0 ? wx : wx - 0.56;
      const xMax = side < 0 ? wx + 0.56 : wx;
      const frontX = side < 0 ? xMax - 0.18 : xMin + 0.18;
      // Clean thin wall-hugging collider along each shelving unit
      addCollider([xMin, y, -28.4], [xMax, y + 2.75, -17.6], { surf: 'wood' });
      // Fluted walnut cabinet base + brass plinth + illuminated back recess
      box(xMin, y, -28.4, xMax, y + 0.14, -17.6, materials.brass, { solid: false });
      box(xMin, y + 0.14, -28.4, xMax, y + 0.78, -17.6, materials.walnut, { solid: false });
      box(side < 0 ? xMin : xMax - 0.08, y + 0.78, -28.4, side < 0 ? xMin + 0.08 : xMax, y + 2.72, -17.6, materials.wallWoodPanel, { solid: false });
      // Top cornice + glowing warm under-cornice LED strip
      box(xMin, y + 2.66, -28.44, xMax, y + 2.82, -17.56, materials.walnut, { solid: false });
      box(xMin, y + 2.62, -28.44, xMax, y + 2.67, -17.56, materials.brass, { solid: false });
      box(frontX - 0.04, y + 2.58, -28.0, frontX + 0.04, y + 2.62, -18.0, materials.warmBulb, { solid: false });
      // Vertical walnut bay dividers (3 boutique bays per wall)
      for (const dz of [-28.35, -24.8, -21.2, -17.65]) {
        box(xMin, y + 0.78, dz - 0.06, xMax, y + 2.66, dz + 0.06, materials.walnut, { solid: false });
      }
      // 3 illuminated display shelves stocked with perfume/spirit bottles, gift boxes & ceramic vases!
      for (const [sIdx, sy] of [[0, y + 0.78], [1, y + 1.38], [2, y + 1.98]]) {
        box(xMin, sy, -28.35, xMax, sy + 0.045, -17.65, materials.walnut, { solid: false });
        box(side < 0 ? xMax - 0.04 : xMin, sy + 0.005, -28.35, side < 0 ? xMax + 0.01 : xMin + 0.04, sy + 0.04, -17.65, materials.brass, { solid: false });
        // Bay 1 (North): Spirits & Perfumes
        addBottleRow(frontX, sy + 0.045, -27.9, frontX, -25.2, { count: 7, tall: sIdx !== 1 });
        // Bay 2 (Middle): Gift Boxes, Ceramic Vases & Souvenir Display
        if (sIdx === 0) {
          addGiftBoxes(frontX, sy + 0.045, -23.8, side < 0 ? Math.PI / 2 : -Math.PI / 2);
          addGiftBoxes(frontX, sy + 0.045, -22.1, side < 0 ? Math.PI / 2 : -Math.PI / 2);
        } else if (sIdx === 1) {
          addVase(frontX, sy + 0.045, -24.0, { scale: 0.78, variant: 0 });
          addVase(frontX, sy + 0.045, -23.0, { scale: 0.85, variant: 1 });
          addVase(frontX, sy + 0.045, -22.0, { scale: 0.76, variant: 2 });
        } else {
          addBottleRow(frontX, sy + 0.045, -24.3, frontX, -21.7, { count: 6, tall: true });
        }
        // Bay 3 (South): Cosmetics, Bottles & Wrapped Gifts
        if (sIdx === 1) {
          addGiftBoxes(frontX, sy + 0.045, -19.9, side < 0 ? Math.PI / 2 : -Math.PI / 2);
          addVase(frontX, sy + 0.045, -18.5, { scale: 0.80, variant: side < 0 ? 0 : 1 });
        } else {
          addBottleRow(frontX, sy + 0.045, -20.7, frontX, -18.1, { count: 6, tall: sIdx === 2 });
        }
      }
    }

    // Two Luxury Glass Display Vitrines flanking the South-Side boutique corners (X=-14.3 & X=-5.7, Z=-18.4)
    // Positioned cleanly out of both North [-14.2..-5.8] and South [-12.2..-7.8] doorway sightlines/lanes!
    for (const [vIdx, vx] of [[0, -14.3], [1, -5.7]]) {
      const vz = -18.6;
      addCollider([vx - 0.65, y, vz - 0.65], [vx + 0.65, y + 1.05, vz + 0.65], { surf: 'wood' });
      box(vx - 0.64, y, vz - 0.64, vx + 0.64, y + 0.14, vz + 0.64, materials.brass, { solid: false });
      box(vx - 0.62, y + 0.14, vz - 0.62, vx + 0.62, y + 0.96, vz + 0.62, materials.onyxGlow, { solid: false });
      box(vx - 0.66, y + 0.96, vz - 0.66, vx + 0.66, y + 1.05, vz + 0.66, materials.walnut, { solid: false });
      // Brass corner posts + top showcase canopy with mini downlight
      for (const ox of [-0.58, 0.58]) {
        for (const oz of [-0.58, 0.58]) {
          cyl(vx + ox, y + 1.56, vz + oz, 0.018, 0.018, 1.02, 'y', materials.brass, 6);
        }
      }
      box(vx - 0.62, y + 2.06, vz - 0.62, vx + 0.62, y + 2.14, vz + 0.62, materials.walnut, { solid: false });
      box(vx - 0.54, y + 2.03, vz - 0.54, vx + 0.54, y + 2.07, vz + 0.54, materials.warmBulb, { solid: false });
      pushHalo([vx, y + 1.98, vz], 0.55, [1.0, 0.84, 0.52]);
      // Destructible glass walls on all 4 sides of the boutique display vitrine!
      if (addDestructiblePane) {
        addDestructiblePane({ axis: 'z', pos: vz - 0.58, a0: vx - 0.56, a1: vx + 0.56, y0: y + 1.05, y1: y + 2.06, support: 'frame', cell: 0.28 });
        addDestructiblePane({ axis: 'z', pos: vz + 0.58, a0: vx - 0.56, a1: vx + 0.56, y0: y + 1.05, y1: y + 2.06, support: 'frame', cell: 0.28 });
        addDestructiblePane({ axis: 'x', pos: vx - 0.58, a0: vz - 0.56, a1: vz + 0.56, y0: y + 1.05, y1: y + 2.06, support: 'frame', cell: 0.28 });
        addDestructiblePane({ axis: 'x', pos: vx + 0.58, a0: vz - 0.56, a1: vz + 0.56, y0: y + 1.05, y1: y + 2.06, support: 'frame', cell: 0.28 });
      }
      // Hero showcase contents inside vitrine (Miniature Solstice Air Jet on West, Luxury Porcelain Vase & Perfume Set on East!)
      if (vIdx === 0) {
        addMiniPlaneModel(vx, y + 1.05, vz, 0.45);
      } else {
        addVase(vx - 0.16, y + 1.05, vz - 0.08, { scale: 1.05, variant: 0 });
        addBottleRow(vx + 0.12, y + 1.05, vz - 0.22, vx + 0.24, vz + 0.24, { count: 3, tall: false });
      }
    }

    // Rich Tabletop Props atop the Central Backlit Onyx Duty-Free Counter (X=-13.2..-6.8, Z=-24.2..-22.2, top Y=y+1.14)
    addPosRegister(-11.8, y + 1.14, -23.2, 0);
    addPosRegister(-8.2, y + 1.14, -23.2, Math.PI);
    addTableLamp(-12.7, y + 1.14, -22.6);
    addTableLamp(-7.3, y + 1.14, -23.8);
    // Center stepped velvet & brass perfume tester riser + miniature Solstice Air model + ceramic vase!
    box(-10.85, y + 1.14, -23.65, -9.15, y + 1.24, -22.75, materials.brass, { solid: false });
    box(-10.78, y + 1.24, -23.58, -9.22, y + 1.32, -22.82, materials.velvetEmerald, { solid: false });
    addMiniPlaneModel(-10.0, y + 1.32, -23.2, -0.35);
    addBottleRow(-10.72, y + 1.32, -22.92, -9.28, -22.92, { count: 5, tall: false });
    addGiftBoxes(-10.0, y + 1.14, -23.95, 0);
    // Neat twin stainless trash bin tucked inside NE corner of Gift Shop
    addTrashBin(-4.5, y, -29.1, { dual: false, solid: false });
    addVase(-15.2, y, -29.1, { scale: 1.45, variant: 1 });
  }

  // =========================================================================
  // 12. HALL OF SHOPS CROSS-COUNTER BOUTIQUE DRESSING (X=23..29, Z=-29..-23)
  // =========================================================================
  function addHallOfShopsDressing(y) {
    // Central brushed-brass & walnut 4-sided luxury perfume/watch display tower on the '+' island!
    box(25.45, y + 1.16, -26.55, 26.55, y + 2.15, -25.45, materials.wallWoodPanel, { solid: false });
    box(25.40, y + 2.12, -26.60, 26.60, y + 2.22, -25.40, materials.brass, { solid: false });
    signPanel(25.50, y + 1.45, -25.43, 26.50, y + 2.02, -25.39, materials.signDutyFree);
    signPanel(25.50, y + 1.45, -26.61, 26.50, y + 2.02, -26.57, materials.signDutyFree);
    addVase(26.0, y + 2.22, -26.0, { scale: 1.1, variant: 0 });
    // Each of the 4 wings of the '+' counter stocked with luxury retail storytelling!
    addBottleRow(23.3, y + 1.16, -26.0, 25.0, -26.0, { count: 5, tall: false });
    addTableLamp(23.5, y + 1.16, -25.6);
    addGiftBoxes(27.8, y + 1.16, -26.0, 0.3);
    addTableLamp(28.5, y + 1.16, -26.4);
    addPosRegister(26.0, y + 1.16, -28.2, Math.PI);
    addMiniPlaneModel(26.0, y + 1.16, -23.9, 0.4);
    addTrashBin(15.2, y, -27.2, { dual: true, axis: 'z', solid: false });
  }

  return {
    addPalmPlanter,
    addBrassChandelier,
    addPendantLamp,
    addFloorLamp,
    addWallSconce,
    addLoungeSofa,
    addAirportBenchRow,
    addFramedArt,
    addAtriumPavilion,
    addSecurityCheckpoint,
    addBurgerBay,
    addSculptedAirliner,
    addUldCargo,
    addGroundFleet,
    addDistantJet,
    addFloodlightTower,
    addTrashBin,
    addVase,
    addBottleRow,
    addGiftBoxes,
    addMiniPlaneModel,
    addPosRegister,
    addTableLamp,
    addCoffeeTableCluster,
    addSuitcase,
    addLuggageCart,
    addStanchionRun,
    addSelfCheckinKiosk,
    addVendingMachine,
    addGiftShopInterior,
    addHallOfShopsDressing,
  };
}
