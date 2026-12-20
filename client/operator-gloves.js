// Local glove coordinates in millimetres. +Y points to the fingers, +Z
// into the palm. Sweep padded sections around the bend of each digit.
const fabric = 0x6b5a3f,
  panel = 0x91805e,
  rubber = 0x433b30,
  edge = 0x998569;
function glove(left, V) {
  const points = [],
    indices = [],
    panels = [];
  // Each row is [x, y, z, half width, half depth, panel colour, bend in degrees].
  // Use the original triangle budget for both orientations and both teams.
  function loft(sides, rows, flat = 1) {
    const start = points.length;
    const curve = (x) => Math.sign(x) * Math.pow(Math.abs(x), flat);
    for (let i = 0; i < rows.length; i++) {
      const [x, y, z, width, depth, color, angle = 0] = rows[i];
      const a = (angle * Math.PI) / 180;
      for (let j = 0; j < sides; j++) {
        const t = (j * 2 * Math.PI) / sides;
        const u = width * curve(Math.cos(t)),
          v = depth * curve(Math.sin(t));
        points.push({ pos: new V(x + u, y - v * Math.sin(a), z + v * Math.cos(a)), normal: new V() });
        if (!i) continue;
        const b = start + i * sides,
          k = (j + 1) % sides;
        panels.push(color, color);
        indices.push(b + j - sides, b + j, b + k, b + j - sides, b + k, b + k - sides);
      }
    }
    const end = points.length - sides;
    for (let j = 1; j < sides - 1; j++) {
      panels.push(rows[0][5], rows.at(-1)[5]);
      indices.push(start, start + j, start + j + 1, end, end + j + 1, end + j);
    }
  }

  // Curved palm with a flared heel and a narrower little-finger side.
  // prettier-ignore
  loft(10,[
    [0,-66,-12,30,21,rubber], [0,-46,-11,39,24,fabric],
    [0,-24,-10,46,24,panel], [0,0,-10,47,21,fabric],
    [0,21,-10,47,19,fabric], [0,36,-10,44,17,panel],
    [0,45,-9,35,12,rubber],
  ],.68);
  const cuff = points.length;
  // Compression cuff, bound to both the twisting forearm and wrist.
  // prettier-ignore
  loft(10,[
    [0,-119,-12,34,33,rubber], [0,-111,-12,44,43,rubber],
    [0,-102,-12,46,45,fabric], [0,-100,-12,46,45,edge],
    [0,-97,-12,44,43,rubber], [0,-77,-12,44,42,fabric],
    [0,-72,-12,45,41,rubber], [0,-35,-12,37,30,fabric],
  ],.84);
  const cuffEnd = points.length;
  for (let i = 0; i < 4; i++) {
    const x = (left ? -1 : 1) * [33, 11, -11, -32][i];
    const y = [39, 41, 38, 31][i];
    const scale = [1, 1.04, 0.97, 0.84][i];
    const reach = left ? 0.9 : 1;
    // prettier-ignore
    const finger = [
      [-15,-10,10,fabric,0],[0,-10,12,panel,12],[11,-5,11,fabric,40],
      [20,9,11,panel,64],[25,23,10,rubber,86],[24,34,10,panel,112],
      [16,43,10,fabric,145],[4,48,9,panel,165],[-2,49,5,rubber,175],
    ];
    loft(
      6,
      finger.map(([dy, z, r, c, a]) => [
        x,
        y + dy * scale,
        (z + 10) * scale * reach - 10,
        r * scale,
        r * scale,
        c,
        a,
      ]),
      0.79,
    );
    // prettier-ignore
    loft(i===0?6:5,[
      [x,y-24,-24,9,5,rubber],[x,y-6,-27,10,7,panel],[x,y+10,-19,7,4,rubber,32],
    ],.74);
  }
  // The thumb starts within the heel, with a broad thenar pad tapering
  // toward a short, rounded tip on the opposite side of the grip.
  const side = left ? -1 : 1;
  // prettier-ignore
  loft(8,[
    [side*18,-44,-10,14,14,fabric,25],[side*26,-26,-6,19,18,fabric,30],
    [side*35,-15,7,18,16,fabric,46],[side*40,-4,20,15,14,fabric,54],
    [side*41,0,24,14,12,rubber,44],[side*41,11,32,13,12,fabric,26],
    [side*38,19,35,11,10,panel,12],[side*34,24,37,7,6,rubber,5],
  ],.88);
  // The support hand cups the model across its axis. Leave the cuff in
  // forearm space and ease the rotation in from the wrist.
  if (left)
    for (const [i, { pos }] of points.entries()) {
      if (i >= cuff && i < cuffEnd) continue;
      const angle = -0.78 * Math.max(0, Math.min(1, (pos.y + 86) / 88));
      const { x, y } = pos;
      pos.x = x * Math.cos(angle) - y * Math.sin(angle);
      const roll = -0.73 * angle;
      const dy = x * Math.sin(angle) + y * Math.cos(angle) - 27,
        dz = pos.z - 22;
      pos.y = 27 + dy * Math.cos(roll) - dz * Math.sin(roll);
      pos.z = 22 + dy * Math.sin(roll) + dz * Math.cos(roll);
    }
  const ab = new V(),
    ac = new V();
  for (let i = 0; i < indices.length; i += 3) {
    const a = points[indices[i]],
      b = points[indices[i + 1]],
      c = points[indices[i + 2]];
    ab.subVectors(b.pos, a.pos).cross(ac.subVectors(c.pos, a.pos)).normalize();
    a.normal.add(ab);
    b.normal.add(ab);
    c.normal.add(ab);
  }
  // Hard colour boundaries at the seams, continuous normals across them.
  const splits = new Map();
  const verts = [];
  const facets = indices.map((id, i) => {
    const color = panels[Math.floor(i / 3)];
    const code = color * points.length + id;
    if (!splits.has(code))
      splits.set(
        code,
        verts.push({ pos: points[id].pos.clone(), normal: points[id].normal.clone(), color }) - 1,
      );
    return splits.get(code);
  });
  return { points: verts, indices: facets };
}

// The native skeleton uses one bone per hand and a second influence for
// the forearm twist. Locate the spans by skinning, not by buffer offsets.
// Future operator assets with different topology keep their own hands.
const hands = [11, 18];
const done = new WeakSet();
function gloveSpan(geometry, bone, model, shadow) {
  const { skinIndex } = geometry.attributes;
  let start = -1,
    end = -1;
  for (let i = 0; i < skinIndex.count; i++) {
    if (skinIndex.getX(i) !== bone && skinIndex.getY(i) !== bone) continue;
    if (start < 0) start = i;
    else if (i !== end + 1) return null;
    end = i;
  }
  if (start < 0 || end - start + 1 < model.points.length) return null;
  const writes = [];
  const targets = [geometry.index];
  // The native first-person body has a separate shadow index over the
  // same attributes. Its visible body and first-person arms exclude hands.
  if (shadow?.attributes.position === geometry.attributes.position && shadow.index !== geometry.index)
    targets.push(shadow.index);
  for (const index of targets) {
    const within = (v) => v >= start && v <= end;
    const offset = index.array.findIndex(within);
    if (offset < 0 || offset % 3 !== 0) return null;
    const stop = offset + model.indices.length;
    if (stop > index.count) return null;
    if (!index.array.subarray(offset, stop).every(within)) return null;
    if (index.array.subarray(stop).some(within)) return null;
    writes.push({ index, offset });
  }
  return { start, writes };
}

function applyGlove(body, bone, model, { start, writes }) {
  const bind = body.skeleton.boneInverses[bone].clone().invert();
  const color = body.material.color.clone();
  const a = body.geometry.attributes;
  const pos = body.position.clone(),
    normal = pos.clone();
  for (const [i, vertex] of model.points.entries()) {
    const slot = start + i,
      { x, y, z } = vertex.pos;
    const w = Math.max(0, Math.min(1, (y + 78) / 44));
    pos.copy(vertex.pos).multiplyScalar(0.001).applyMatrix4(bind);
    normal.copy(vertex.normal).transformDirection(bind);
    a.position.setXYZ(slot, pos.x, pos.y, pos.z);
    a.normal.setXYZ(slot, normal.x, normal.y, normal.z);
    color.setHex(vertex.color);
    // Preserve seam shadows on the native low-detail material.
    const shade = .78 + .22 * Math.max(0, -vertex.normal.z);
    a.color.setXYZ(slot, color.r * shade, color.g * shade, color.b * shade);
    const pad = vertex.color === rubber;
    a.aux.setXYZW(slot, 0, pad ? 0.74 : 0.9, pad ? 0.31 : 0.08, pad ? 0.62 : 0.87);
    a.aux2.setXYZ(slot, pad ? 0.22 : 0.45, 0, 0);
    a.uv.setXY(slot, (x + 0.65 * z) * 0.002, y * 0.002);
    a.skinIndex.setXYZW(slot, bone - 1, bone, 0, 0);
    a.skinWeight.setXYZW(slot, 1 - w, w, 0, 0);
  }
  for (const { index, offset } of writes) {
    index.array.set(
      model.indices.map((i) => i + start),
      offset,
    );
  }
}

// Shape shallow compression folds in bind space once per native palette.
// Shared vertex positions keep the shadow and animated mesh in sync.
function sleeveFolds({ position, normal, skinIndex, aux, aux2 }, buffers) {
  // Packed palettes may use distinct typed views of the very same positions.
  const { buffer, byteOffset } = position.array;
  let slices = buffers.get(buffer);
  if (!slices) buffers.set(buffer, slices = new Map());
  const existing = slices.get(byteOffset);
  if (existing) {
    for (const [i, shade] of existing) aux.setW(i, aux.getW(i) * shade);
    return;
  }
  const creases = [];
  slices.set(byteOffset, creases);
  for (let i = 0; i < position.count; i++) {
    const bone = skinIndex.getX(i);
    if (!(bone >= 5 && bone <= 9 || bone >= 12 && bone <= 16)) continue;
    if (aux2.getY(i) < .95 || aux.getX(i) > 0) continue;
    const x = Math.abs(position.getX(i)), y = position.getY(i), z = position.getZ(i);
    const bend = Math.max(0, 1 - Math.abs(x - .411) / .185);
    if (!bend) continue;
    const phase = (x - y * .72 + z * .28) * 69;
    const ridge = Math.sin(phase) * .72 + Math.sin(phase * 1.84 + 1) * .28;
    const offset = .0048 * bend * ridge;
    position.setXYZ(i, position.getX(i) + normal.getX(i) * offset,
      y + normal.getY(i) * offset, z + normal.getZ(i) * offset);
    if (ridge < 0) {
      const shade = 1 + .29 * bend * ridge;
      aux.setW(i, aux.getW(i) * shade);
      creases.push([i, shade]);
    }
  }
}

// Both menu and combat rigs use the native palette cache. Patch it once
// after either pack restoration or procedural construction, before rendering.
export function installOperatorGloves({ match, fpbody }) {
  const buffers = new Map();
  let models;
  for (const bot of match.bots) {
    const body = bot.char?.body,
      g = body?.geometry;
    if (!g || done.has(g) || body.skeleton?.boneInverses.length !== 34 || !g.index) continue;
    if (
      !["position", "normal", "uv", "color", "aux", "aux2", "skinIndex", "skinWeight"].every(
        (key) => g.attributes[key],
      )
    )
      continue;
    models ??= hands.map((bone) => glove(bone === hands[0], body.position.constructor));
    const spans = hands.map((bone, i) => gloveSpan(g, bone, models[i], fpbody?.rest?.geometry));
    if (!spans.every(Boolean)) continue;
    sleeveFolds(g.attributes, buffers);
    hands.forEach((bone, i) => applyGlove(body, bone, models[i], spans[i]));
    for (const { index } of spans[0].writes) index.needsUpdate = true;
    for (const attr of Object.values(g.attributes)) attr.needsUpdate = true;
    done.add(g);
  }
}
