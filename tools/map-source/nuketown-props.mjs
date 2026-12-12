// Nuketown props: vehicles, sheds/crates, yard fences, lamp posts and the sign.
// All geometry is authored here from scratch; footprints come from nuketown-plan.mjs.

import * as THREE from 'three';
import { VEHICLES, SHEDS, FENCES, STREET, HOUSES } from './nuketown-plan.mjs';
import { insideHouse } from './nuketown-layout.mjs';
import { buildBusBody } from './nuketown-bus.mjs';
import { buildTruckBody } from './nuketown-truck.mjs';
import { buildCarBody } from './nuketown-car.mjs';
import { crate, barrier, townSign, shedDetail, pickets, lampPostDetail } from './nuketown-yard-detail.mjs';

// Destructible pane authored in the pen's local frame: the glass system reads
// axis / pos / a0 / a1 in that frame and places it with yaw / ox / oz, so panes
// follow vehicles that are parked at an angle.
function pane(pen, kit, axis, pos, a0, a1, y0, y1, cell = 0.12) {
  const w = a1 - a0, h = y1 - y0;
  kit.glassPanes.push({
    id: kit.glassPanes.length,
    axis,
    pos: +pos.toFixed(4),
    a0: +a0.toFixed(4),
    a1: +a1.toFixed(4),
    y0: +y0.toFixed(4),
    y1: +y1.toFixed(4),
    nx: Math.max(2, Math.min(28, Math.round(w / cell))),
    ny: Math.max(2, Math.min(28, Math.round(h / cell))),
    support: 'frame',
    yaw: +pen.ry.toFixed(4),
    ox: +pen.cx.toFixed(4),
    oz: +pen.cz.toFixed(4),
  });
}

// Hollow school bus: front door on the curb side (+z) with a step, rear emergency
// door with a step, benches along both sides and a clear centre aisle.
function schoolBus(pen, m, kit) {
  const FY = 0.62, RY = 2.95, DH = 2.62; // floor, roof underside, door head
  const zI = 1.19, zO = 1.25;                             // shell inner / outer half width
  const X0 = -4.3, X1 = 2.7;                              // body rear / front
  const DOOR = [1.5, 2.5];                                // front door (curb side)
  const REAR = 0.45;                                      // rear door half width
  // The high-detail coachwork is visual only. Preserve the ordered physical shell,
  // door clearances, pane IDs and navigation seeds independently of tessellation.
  buildBusBody(pen, m);
  // Chassis, floor plate and engine bay.
  pen.blocker(X0, 0.42, -1.15, 4.3, 0.58, 1.15, { surf: 'metal' });
  pen.blocker(X0, 0.58, -zO, X1, FY, zO, { surf: 'metal' });
  pen.blocker(X0, 0, -1.15, X1, 0.42, 1.15, { surf: 'metal' });
  pen.blocker(X1, FY, -1.05, 4.3, 1.75, 1.05, { surf: 'metal' });
  pen.blocker(X1, 0, -1.2, 4.42, 1.75, 1.2, { surf: 'metal' });
  // Roof and the two end walls (the rear one carries the emergency door).
  pen.blocker(X0, RY, -zO, X1, 3.1, zO, { surf: 'metal' });
  // Front wall: lower panel, windshield band (two posts + a destructible pane) and header.
  pen.blocker(X1 - 0.06, FY, -zI, X1, 1.75, zI, { surf: 'metal' });
  pen.blocker(X1 - 0.06, 2.8, -zI, X1, RY, zI, { surf: 'metal' });
  for (const s of [-1, 1]) pen.blocker(X1 - 0.06, 1.75, s > 0 ? 1.05 : -zI, X1, 2.8, s > 0 ? zI : -1.05, { surf: 'metal' });
  pane(pen, kit, 0, X1 - 0.03, -1.05, 1.05, 1.75, 2.8);
  for (const s of [-1, 1]) {
    const a = s > 0 ? REAR : -zO, b = s > 0 ? zO : -REAR;
    pen.blocker(X0, FY, a, X0 + 0.06, RY, b, { surf: 'metal' });
  }
  pen.blocker(X0, DH, -REAR, X0 + 0.06, RY, REAR, { surf: 'metal' });
  // Side walls: lower panel, window band (pillars + destructible panes), upper panel.
  for (const s of [-1, 1]) {
    const zi = s > 0 ? zI : -zO, zo = s > 0 ? zO : -zI;
    const door = s > 0 ? DOOR : null;
    const w0 = X0 + 0.06, w1 = X1 - 0.06;
    const segs = door ? [[w0, door[0]], [door[1], w1]] : [[w0, w1]];
    for (const [a, b] of segs) {
      pen.blocker(a, FY, zi, b, 1.75, zo, { surf: 'metal' });
      pen.blocker(a, 2.55, zi, b, RY, zo, { surf: 'metal' });
    }
    const panes = door ? 4 : 6;
    for (let i = 0; i <= panes; i++) {
      const a = i === 0 ? w0 : -3.95 + (i - 1) * 1.08 + 0.86;
      const b = i === panes ? (door ? door[0] : w1) : -3.95 + i * 1.08;
      pen.blocker(a, 1.75, zi, b, 2.55, zo, { surf: 'metal' });
    }
    if (door) {
      pen.blocker(door[1], 1.75, zi, w1, 2.55, zo, { surf: 'metal' });
    }
    for (let i = 0; i < panes; i++) {
      const x0 = -3.95 + i * 1.08;
      pane(pen, kit, 2, s > 0 ? (zI + zO) / 2 : -(zI + zO) / 2, x0, x0 + 0.86, 1.75, 2.55);
    }
    if (door) {
      pen.blocker(door[0], DH, zi, door[1], RY, zo, { surf: 'metal' });
    }
  }
  // Interior: benches and rear wheel wells, leaving a 1.44 m centre aisle.
  for (const s of [-1, 1]) {
    const z0 = s > 0 ? 0.72 : -zI, z1 = s > 0 ? zI : -0.72;
    pen.blocker(-3.2, FY, z0, -2.2, 1.04, z1, { surf: 'metal' });
    for (const x of s > 0 ? [-3.3, -2.1, -0.9] : [-3.3, -2.1, -0.9, 0.3]) {
      pen.blocker(x, FY, z0, x + 0.5, 1.02, z1, { surf: 'metal' });
      pen.blocker(x + 0.42, 1.02, z0, x + 0.5, 1.55, z1, { surf: 'metal' });
    }
  }
  // Door steps: two 0.207 m rises up to the 0.62 m floor (ground -> 0.207 -> 0.413 -> floor).
  const SH = FY / 3;
  pen.blocker(DOOR[0] - 0.05, 0, zO, DOOR[1] + 0.05, SH * 2, zO + 0.4, { surf: 'metal' });
  pen.blocker(DOOR[0] - 0.05, 0, zO + 0.4, DOOR[1] + 0.05, SH, zO + 0.8, { surf: 'metal' });
  pen.blocker(X0 - 0.4, 0, -REAR - 0.05, X0, SH * 2, REAR + 0.05, { surf: 'metal' });
  pen.blocker(X0 - 0.8, 0, -REAR - 0.05, X0 - 0.4, SH, REAR + 0.05, { surf: 'metal' });
  kit.lamp(pen, -0.8, RY, 0, { radius: 5.5, gain: 0.5, halo: 0.45, size: [0.5, 0.04, 0.18] });
  // Navigation seeds: aisle, both doors and their steps.
  const seed = (lx, lz) => kit.navSeeds.push(pen.toWorld(lx, lz));
  for (let lx = -3.9; lx <= 2.3; lx += 0.88) seed(lx, 0);
  const dm = (DOOR[0] + DOOR[1]) / 2;
  for (const lz of [0.7, zO, zO + 0.39, zO + 0.79, zO + 1.2]) seed(dm, lz);
  for (const lx of [X0 + 0.4, X0 - 0.39, X0 - 0.79, X0 - 1.2]) seed(lx, 0);
  const [wx, wz] = pen.toWorld(-0.5, 0);
  return [wx, FY, wz];
}

// Hollow box truck: open cargo hold with a walk-up stair ramp at the rear, a side
// door (toward the lane between the two vehicles) with steps, and crates for cover.
function boxTruck(pen, m, kit) {
  const FY = 1.05, RY = 3.69, DH = 3.3;                  // cargo floor, roof underside, side-door head
  const zI = 1.44, zO = 1.5;                             // shell inner / outer half width
  const X0 = -5.7, X1 = 1.9;                             // cargo rear / front
  const DOOR = [-0.9, 0.2];                              // side door on +z
  const REAR = 1.1;                                      // rear opening half width
  const dm = (DOOR[0] + DOOR[1]) / 2;
  // The high-detail coachwork is visual only. Preserve the ordered physical shell,
  // door clearances and navigation seeds independently of tessellation.
  buildTruckBody(pen, m, { FY, RY, DH, zI, zO, X0, X1, DOOR, REAR });
  // Chassis, cargo floor plate and cab.
  pen.blocker(-5.6, 0.55, -1.1, 5.6, 0.95, 1.1, { surf: 'metal' });
  pen.box(X0, 0.95, -zO, X1, FY, zO, m.woodFloor, { surf: 'wood' });
  pen.blocker(-5.82, 0, -zO, X1, 0.95, zO, { surf: 'metal' });
  pen.blocker(2.2, 0.7, -1.3, 5.2, 2.75, 1.3, { surf: 'metal' });
  pen.blocker(5.2, 0.7, -1.25, 5.7, 1.65, 1.25, { surf: 'metal' });
  pen.blocker(X1, 0, -1.3, 5.2, 2.75, 1.3, { surf: 'metal' });
  pen.blocker(5.2, 0, -1.3, 5.82, 1.65, 1.3, { surf: 'metal' });
  // Cargo shell: roof, front wall and the rear frame around the open door.
  pen.box(X0, RY, -zO, X1, 3.75, zO, m.truckWhite, { surf: 'metal' });
  pen.box(X1 - 0.06, FY, -zO, X1, RY, zO, m.truckWhite, { surf: 'metal' });
  for (const s of [-1, 1]) {
    const a = s > 0 ? REAR : -zO, b = s > 0 ? zO : -REAR;
    pen.box(X0, FY, a, X0 + 0.06, RY, b, m.truckWhite, { solid: false });
    pen.blocker(X0, FY, a, X0 + 0.06, RY, b, { surf: 'metal' });
  }
  pen.box(X0, 3.5, -REAR, X0 + 0.06, RY, REAR, m.truckWhite, { solid: false });
  pen.blocker(X0, 3.5, -REAR, X0 + 0.06, RY, REAR, { surf: 'metal' });
  // The rolled-up door, lamps, grille, mirrors and roof markers are part of the detailed body.
  // Side walls with the blue band and cargo ribs.
  for (const s of [-1, 1]) {
    const zi = s > 0 ? zI : -zO, zo = s > 0 ? zO : -zI, zf = s > 0 ? zO : -zO;
    const door = s > 0 ? DOOR : null;
    const w0 = X0 + 0.06, w1 = X1 - 0.06;
    const segs = door ? [[w0, door[0]], [door[1], w1]] : [[w0, w1]];
    for (const [a, b] of segs) {
      pen.box(a, FY, zi, b, RY, zo, m.truckWhite, { solid: false });
      pen.blocker(a, FY, zi, b, RY, zo, { surf: 'metal' });
      pen.box(a, 1.9, s > 0 ? zf : zf - 0.02, b, 2.25, s > 0 ? zf + 0.02 : zf, m.truckBlue, { solid: false });
      for (let x = -4.9; x < 1.6; x += 1.3) {
        if (x + 0.035 < a || x - 0.035 > b) continue;
        pen.box(x - 0.035, 1.08, s > 0 ? zf : zf - 0.035, x + 0.035, 3.72, s > 0 ? zf + 0.035 : zf, m.truckWhite, { solid: false });
      }
    }
    if (door) {
      pen.box(door[0], DH, zi, door[1], RY, zo, m.truckWhite, { solid: false });
      pen.blocker(door[0], DH, zi, door[1], RY, zo, { surf: 'metal' });
    }
  }
  // Rear stair ramp (6 x 0.175 m) and the side door: a landing at 0.84 m with three
  // 0.21 m steps running back along the body (ground -> 0.21 -> 0.42 -> 0.63 -> 0.84 -> 1.05 m floor).
  const RN = 6, RR = 0.3, RH = FY / RN, SR = FY / 5;
  for (let i = 0; i < RN; i++) {
    pen.blocker(X0 - (RN - i) * RR, 0, -0.9, X0 - (RN - i - 1) * RR, RH * (i + 1), 0.9, { surf: 'metal' });
  }
  pen.blocker(DOOR[0], 0, zO, DOOR[1], SR * 4, zO + 0.9, { surf: 'metal' });
  for (let i = 1; i <= 3; i++) {
    pen.blocker(DOOR[0] - (4 - i) * 0.4, 0, zO, DOOR[0] - (3 - i) * 0.4, SR * i, zO + 0.9, { surf: 'metal' });
  }
  // Cargo for cover.
  pen.blocker(-4.3, FY, 0.35, -3.4, FY + 0.9, 1.35, { surf: 'wood' });
  pen.blocker(-2.4, FY, -1.35, -1.5, FY + 0.7, -0.5, { surf: 'wood' });
  kit.lamp(pen, -1.9, RY, 0, { radius: 6.5, gain: 0.55, halo: 0.5, size: [0.6, 0.04, 0.2] });
  // Navigation seeds: cargo lanes, side door + steps, rear ramp.
  const seed = (lx, lz) => kit.navSeeds.push(pen.toWorld(lx, lz));
  for (let lx = -5.3; lx <= 1.5; lx += 0.85) for (const lz of [-0.75, 0, 0.75]) seed(lx, lz);
  for (const lz of [1.1, zO, zO + 0.4]) seed(dm, lz);
  for (const off of [0.38, 0.78, 1.18, 1.6]) seed(DOOR[0] - off, zO + 0.45);
  for (let lx = X0 - RN * RR + 0.15; lx <= X0 - 0.1; lx += 0.3) for (const lz of [-0.45, 0, 0.45]) seed(lx, lz);
  for (const lz of [-0.45, 0, 0.45]) seed(X0 - RN * RR - 0.35, lz);
  const [wx, wz] = pen.toWorld(-0.5, 0);
  return [wx, FY, wz];
}

function car(pen, m, paint) {
  // The detailed body is visual only; the three ordered colliders stay as the shell defined them.
  buildCarBody(pen, m, paint);
  pen.blocker(-2.2, 0.34, -0.92, 2.2, 0.95, 0.92, { surf: 'metal' });
  pen.blocker(-1.25, 0.95, -0.8, 0.85, 1.45, 0.8, { surf: 'metal' });
  pen.blocker(-2.28, 0, -0.92, 2.28, 0.95, 0.92, { surf: 'metal' });
}

function shed(kit, s) {
  const { materials: m, makePen } = kit;
  const pen = makePen(s.x, s.z, s.ry);
  const hw = s.w / 2, hd = s.d / 2;
  // The colliders below are the shell's own; every visual comes from the yard detail pass.
  if (s.id.includes('crate') || s.id === 'bulb-low') {
    pen.blocker(-hw, 0, -hd, hw, s.h, hd, { surf: 'wood' });
    crate(pen, m, hw, s.h, hd);
    return;
  }
  if (s.id === 'exit-barrier') {
    pen.blocker(-hw, 0, -hd, hw, 0.45, hd);
    pen.blocker(-hw, 0.45, -0.3, hw, s.h, 0.3);
    barrier(pen, m, hw, s.h, hd);
    return;
  }
  if (s.id === 'bulb-top') {
    // Brick planter carrying the town sign.
    pen.box(-hw, 0, -hd, hw, s.h, hd, m.brick);
    for (const sx of [-1.2, 1.2]) pen.box(sx - 0.07, s.h, -0.07, sx + 0.07, 4.3, 0.07, m.woodDark, { solid: false });
    pen.blocker(-1.9, 2.45, -0.05, 1.9, 4.25, 0.05, { surf: 'wood' });
    townSign(kit, pen, m, s);
    return;
  }
  const big = s.id === 'nw-garage';
  pen.box(-hw, 0, -hd, hw, s.h, hd, big ? m.sidingWhite : m.woodFence, { surf: 'wood' });
  pen.blocker(-hw - 0.15, s.h, -hd - 0.15, hw + 0.15, s.h + 0.1, hd + 0.15, { surf: 'wood' });
  // The door goes on the face that looks most toward the map centre.
  const faces = [
    { axis: 'x', sign: 1, n: pen.toWorld(1, 0) }, { axis: 'x', sign: -1, n: pen.toWorld(-1, 0) },
    { axis: 'z', sign: 1, n: pen.toWorld(0, 1) }, { axis: 'z', sign: -1, n: pen.toWorld(0, -1) },
  ];
  let door = faces[0], bestDot = -Infinity;
  for (const f of faces) {
    const nx = f.n[0] - s.x, nz = f.n[1] - s.z, len = Math.hypot(nx, nz) || 1;
    const dot = (nx * -s.x + nz * -s.z) / len;
    if (dot > bestDot) { bestDot = dot; door = f; }
  }
  shedDetail(kit, pen, m, s, door);
}

function lampPost(kit, x, z, towardX, towardZ, name, runtimeLamps) {
  const { materials: m, makePen, halos, lamps } = kit;
  const pen = makePen(0, 0, 0);
  const dx = towardX - x, dz = towardZ - z, len = Math.hypot(dx, dz) || 1;
  const ax = x + (dx / len) * 0.95, az = z + (dz / len) * 0.95;
  pen.blocker(x - 0.1, 0, z - 0.1, x + 0.1, 4.3, z + 0.1, { surf: 'metal' });
  lampPostDetail(kit, pen, m, x, z, ax, az);
  halos.push({ pos: [ax, 4.05, az], radius: 1.5, color: [1.0, 0.88, 0.62] });
  lamps.push({ pos: [ax, 3.9, az], rgb: [0.30, 0.25, 0.16], radius: 15, bakeGain: 0.5 });
  runtimeLamps.push({ name, pos: [ax, 3.95, az], color: 0xffd9a0, intensity: 16, distance: 24 });
}

export function buildNuketownProps(kit, houses) {
  const { materials: m, makePen } = kit;
  const runtimeLamps = [];
  let busInside = null, truckInside = null;

  for (const v of VEHICLES) {
    const pen = makePen(v.x, v.z, v.ry);
    if (v.kind === 'schoolbus') busInside = schoolBus(pen, m, kit);
    else truckInside = boxTruck(pen, m, kit);
  }

  // Park beside the approaches so both garage doors have a walkable lane.
  const place = (house, lx, lz, yaw, paint) => {
    const [wx, wz] = house.pen.toWorld(lx, lz);
    car(makePen(wx, wz, house.pen.ry + yaw), m, paint);
  };
  place(houses.west, 6.65, 5.35, 0, m.carRed);
  place(houses.east, -0.1, 12.4, -Math.PI / 2, m.carTeal);

  for (const s of SHEDS) shed(kit, s);

  // White picket yard fences (posts, two rails, individual pickets).
  for (const [a, b] of FENCES) {
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
    const pen = makePen((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.atan2(-dz, dx));
    const posts = Math.max(1, Math.round(L / 2.4)), postXs = [];
    for (let k = 0; k <= posts; k++) {
      const c = -L / 2 + (k * L) / posts;
      postXs.push(c);
      pen.box(c - 0.05, 0, -0.05, c + 0.05, 1.14, 0.05, m.trim, { solid: false });
    }
    pen.box(-L / 2, 0.26, -0.018, L / 2, 0.34, 0.018, m.trim, { solid: false });
    pen.box(-L / 2, 0.8, -0.018, L / 2, 0.88, 0.018, m.trim, { solid: false });
    pickets(pen, m, L, postXs);
    pen.blocker(-L / 2, 0, -0.04, L / 2, 1.06, 0.04, { surf: 'wood' });
  }

  // Street lamps on the sidewalk ring.
  const b = STREET.bulb, r = b.r + 0.65;
  const angles = [215, 250, 292, 340];
  angles.forEach((deg, i) => {
    const a = (deg * Math.PI) / 180;
    const x = b.x + Math.cos(a) * r, z = b.z + Math.sin(a) * r;
    if (insideHouse(HOUSES.west, x, z, 0.3) || insideHouse(HOUSES.east, x, z, 0.3)) {
      throw Error(`Street lamp ${i + 1} at (${x.toFixed(2)}, ${z.toFixed(2)}) is inside a house footprint`);
    }
    lampPost(kit, x, z, b.x, b.z, `nuke-lamp-${i + 1}`, runtimeLamps);
  });

  return { runtimeLamps, busInside, truckInside };
}
