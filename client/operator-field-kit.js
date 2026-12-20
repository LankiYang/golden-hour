// Original field uniform. All coordinates are in the native operator bind pose.
// Reuse its rigid head section, including the two palette and shadow buffers.
const canvas = 0x897554,
  sand = 0xab946c,
  piping = 0x564934,
  charcoal = 0x222321;
const black = 0x101315,
  steel = 0x464946,
  olive = 0x615e47,
  seam = 0x383328;
const installed = new WeakSet();

export function sculptFieldKit(T) {
  const vertices = [],
    indices = [];
  const color = new T.Color();
  let bone = 4;
  function add(geo, paint, rough = 0.8, metal = 0.04) {
    const start = vertices.length;
    const { position, normal } = geo.attributes;
    color.setHex(paint);
    for (let i = 0; i < position.count; i++) {
      const p = new T.Vector3().fromBufferAttribute(position, i);
      const n = new T.Vector3().fromBufferAttribute(normal, i);
      const shade = bone === 2 && p.y < 1360 ? 0.67 + (0.26 * Math.abs(p.x)) / 120 : 1;
      const ao = (0.84 + 0.14 * n.y) * shade;
      const cloth =
        rough > 0.7
          ? 0.93 +
            0.055 * Math.sin(p.x * 0.147 + p.y * 0.043) +
            0.035 * Math.sin(p.z * 0.132 - p.y * 0.17)
          : 1;
      vertices.push({
        p,
        n,
        bone,
        r: color.r * ao * cloth,
        g: color.g * ao * cloth,
        b: color.b * ao * cloth,
        rough,
        metal,
      });
    }
    if (geo.index) for (const i of geo.index.array) indices.push(start + i);
    else for (let i = 0; i < position.count; i++) indices.push(start + i);
  }
  // Rounded cross sections with a slightly squared jaw and flat brow.
  function shell(rows, paint, power = 0.8, sides = 20, rough = 0.78, metal = 0.04) {
    const pts = [],
      ix = [];
    const curve = (t) => Math.sign(t) * Math.pow(Math.abs(t), power);
    for (let i = 0; i < rows.length; i++) {
      const [y, w, d, z] = rows[i];
      for (let j = 0; j < sides; j++) {
        const a = (j * Math.PI * 2) / sides;
        pts.push(w * curve(Math.cos(a)), y, z + d * curve(Math.sin(a)));
        if (i) {
          const k = i * sides + j,
            l = i * sides + ((j + 1) % sides);
          ix.push(k - sides, k, l, k - sides, l, l - sides);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    add(g, paint, rough, metal);
  }
  function panel(x, y, z, w, h, d, paint, rz = 0, ry = 0, rx = 0, rough = 0.8, metal = 0.04) {
    add(
      new T.BoxGeometry(w, h, d).rotateZ(rz).rotateY(ry).rotateX(rx).translate(x, y, z),
      paint,
      rough,
      metal,
    );
  }
  function drum(x, y, z, r, h, paint, rz = 0, rx = 0, rough = 0.65, metal = 0.18) {
    if (paint === black || paint === piping || paint === olive) {
      add(
        new T.CircleGeometry(r, 8)
          .rotateX(-Math.PI / 2)
          .translate(0, h / 2, 0)
          .rotateZ(rz)
          .rotateX(rx)
          .translate(x, y, z),
        paint,
        rough,
        metal,
      );
    }
    if (paint === black)
      add(
        new T.CircleGeometry(r, 8)
          .rotateX(Math.PI / 2)
          .translate(0, -h / 2, 0)
          .rotateZ(rz)
          .rotateX(rx)
          .translate(x, y, z),
        steel,
        rough,
        metal,
      );
    add(
      new T.CylinderGeometry(r, r, h, 8, 1, true).rotateZ(rz).rotateX(rx).translate(x, y, z),
      paint,
      rough,
      metal,
    );
  }
  function cord(points, r, paint) {
    const path = new T.CatmullRomCurve3(points.map((v) => new T.Vector3(...v)));
    add(new T.TubeGeometry(path, 6, r, 5, false), paint);
  }
  // Close-fitting cloth mask with a ridge over the nose and under-chin folds.
  shell(
    [
      [1584, 40, 48, -24],
      [1594, 57, 83, -36],
      [1614, 69, 103, -34],
      [1640, 78, 112, -29],
      [1661, 81, 117, -30],
      [1672, 82, 111, -26],
      [1690, 84, 106, -20],
      [1740, 84, 107, -16],
    ],
    0x242524,
    0.84,
  );
  shell(
    [
      [1600, 61, 89, -35],
      [1606, 66, 98, -36],
      [1611, 67, 97, -36],
    ],
    charcoal,
  );
  shell(
    [
      [1646, 79, 113, -30],
      [1657, 82, 119, -30],
      [1662, 82, 119, -29],
    ],
    0x333631,
  );
  // Wraparound smoke goggles with distinct lenses, rubber gasket and nose bridge.
  shell(
    [
      [1661, 83, 108, -26],
      [1670, 91, 114, -26],
      [1711, 95, 119, -23],
      [1720, 91, 113, -22],
    ],
    black,
    0.76,
  );
  // A shared curved shield with a raised nose cut, smoked upper tint and
  // narrow contrasting lip. Retain the optical gradient in vertex colours.
  function shield(width, height, offset, paint, glass) {
    const pts = [],
      ix = [],
      steps = 22;
    for (let row = 0; row < 5; row++) {
      const v = [0, 0.28, 0.64, 0.84, 1][row];
      for (let j = 0; j <= steps; j++) {
        const u = (j / steps) * 2 - 1,
          k = Math.abs(u);
        const lower = 1663 + 14 * Math.max(0, 1 - k * 4) + 18 * k * k * k;
        const upper = 1711 - 6 * k * k;
        pts.push(
          width * u,
          lower + (upper - lower) * v + height * (2 * v - 1),
          -158 + 43 * k * k + offset - 4 * v * (1 - v),
        );
        if (row && j) {
          const n = row * (steps + 1) + j;
          ix.push(n - steps - 2, n - 1, n, n - steps - 2, n, n - steps - 1);
        }
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
    geo.setIndex(ix);
    geo.computeVertexNormals();
    const start = vertices.length;
    add(geo, paint, glass ? 0.19 : 0.72, glass ? 0.25 : 0.04);
    if (glass)
      for (let j = start; j < vertices.length; j++) {
        const q = vertices[j],
          row = Math.floor((j - start) / (steps + 1));
        const highlight = Math.max(0, 1 - Math.abs(q.p.x + 32) / 16);
        const value =
          [0.16, 0.26, 0.64, 1.4, 0.34][row] * (1 - 0.52 * Math.abs(q.p.x / width)) +
          (row === 3 ? highlight * 1.22 : 0);
        q.r *= value;
        q.g *= value;
        q.b *= value;
      }
  }
  shield(93, 5, 1, black, false);
  shield(88, 0, -1, 0x904823, true);
  for (const s of [-1, 1]) {
    panel(82 * s, 1694, -96, 18, 36, 77, black, 0, -s * 0.22);
    cord(
      [
        [s * 8, 1660, -150],
        [s * 32, 1641, -143],
        [s * 43, 1613, -127],
      ],
      2,
      black,
    );
  }
  // Fabric-covered shell, rolled edge and canvas crown.
  shell(
    [
      [1708, 98, 126, -9],
      [1713, 108, 140, -9],
      [1722, 110, 141, -9],
      [1758, 102, 131, -5],
      [1793, 86, 112, -3],
      [1817, 59, 79, 0],
      [1829, 25, 36, 0],
      [1831, 0, 0, 0],
    ],
    canvas,
    0.91,
  );
  shell(
    [
      [1704, 99, 128, -10],
      [1708, 111, 143, -10],
      [1716, 112, 143, -10],
      [1720, 109, 141, -10],
    ],
    seam,
    0.88,
  );
  shell(
    [
      [1720, 110, 142, -9],
      [1727, 110, 141, -9],
      [1730, 108, 140, -9],
    ],
    sand,
    0.92,
  );
  for (const s of [-1, 1]) {
    panel(65 * s, 1769, -93, 47, 35, 16, olive, -s * 0.19, -s * 0.61, -0.25);
    panel(65 * s, 1769, -102, 40, 24, 5, piping, -s * 0.19, -s * 0.61, -0.25);
    panel(65 * s, 1770, -106, 32, 6, 3, sand, -s * 0.19, -s * 0.61, -0.25);
  }
  panel(0, 1750, 135, 109, 54, 33, olive);
  panel(0, 1750, 153, 74, 33, 4, seam);
  panel(0, 1750, 156, 50, 11, 2, sand);
  for (const s of [-1, 1]) {
    cord(
      [
        [s * 36, 1723, -145],
        [s * 43, 1797, -99],
        [s * 48, 1826, 0],
        [s * 42, 1799, 103],
        [s * 41, 1745, 132],
      ],
      4,
      piping,
    );
    panel(101 * s, 1744, -3, 15, 22, 138, piping);
    panel(110 * s, 1745, -3, 5, 11, 117, sand);
    for (let i = -2; i <= 2; i++) panel(113 * s, 1744, 22 * i, 3, 7, 11, seam);
    // Headset, cushions and suspension.
    drum(94 * s, 1685, -6, 48, 26, black, Math.PI / 2);
    drum(111 * s, 1685, -6, 43, 22, olive, Math.PI / 2);
    drum(123 * s, 1685, -6, 32, 7, piping, Math.PI / 2);
    panel(126 * s, 1683, -7, 6, 43, 37, canvas);
    cord(
      [
        [s * 110, 1747, 24],
        [s * 131, 1721, 26],
        [s * 130, 1690, 14],
      ],
      3,
      steel,
    );
    cord(
      [
        [s * 90, 1666, -31],
        [s * 70, 1622, -77],
        [s * 39, 1591, -107],
      ],
      6,
      piping,
    );
  }
  cord(
    [
      [117, 1675, -31],
      [124, 1640, -88],
      [88, 1620, -141],
      [37, 1622, -153],
    ],
    3,
    black,
  );
  panel(30, 1622, -154, 33, 15, 14, charcoal);
  panel(0, 1744, -152, 58, 55, 21, piping);
  panel(0, 1760, -169, 35, 66, 23, steel);
  panel(0, 1774, -179, 146, 18, 27, black);
  panel(0, 1750, -185, 27, 29, 9, piping);
  panel(0, 1746, -191, 17, 8, 6, steel);
  for (const side of [-1, 1]) panel(40 * side, 1774, -194, 50, 5, 5, steel);
  // Folded visor silhouette with contrasting trim.
  for (const i of [-1.5, -0.5, 0.5, 1.5]) {
    const tilt = -i * 0.27,
      x = i * 43;
    panel(x, 1806, -173, 11, 30, 5, sand, tilt, 0, 0.32);
    panel(x, 1805, -177, 5, 18, 3, piping, tilt, 0, 0.32);
    for (const [dy, r, h, c] of [
      [0, 19, 85, canvas],
      [-38, 21, 15, black],
      [-29, 20, 4, steel],
      [10, 19.7, 5, piping],
      [30, 21, 12, sand],
      [40, 20, 9, piping],
      [46, 17, 6, black],
    ]) {
      drum(x - dy * Math.sin(tilt), 1805 + dy * Math.cos(tilt), -154 + dy * 0.31, r, h, c, tilt, 0.32);
    }
  }
  // Vest name patch, stitched webbing and twin front pockets.
  bone = 2;
  panel(0, 1422, -167, 115, 48, 12, seam);
  panel(0, 1422, -175, 103, 38, 5, 0x87352b);
  panel(-9, 1421, -179, 24, 7, 3, 0xd1c398, -0.55);
  panel(9, 1421, -179, 24, 7, 3, 0xd1c398, 0.55);
  for (const s of [-1, 1]) {
    panel(s * 82, 1450, -134, 43, 105, 21, canvas, -s * 0.32, s * 0.22, 0.26);
    panel(s * 91, 1441, -158, 35, 39, 10, olive, -s * 0.24);
    for (let k = 0; k < 3; k++) panel(s * 91, 1431 + k * 10, -164, 30, 4, 4, sand, -s * 0.24);
    panel(s * 48, 1307, -197, 88, 126, 22, seam, 0, s * 0.07);
    panel(s * 48, 1375, -202, 67, 49, 17, charcoal, -0.22, 0, -0.17);
    for (let h = 0; h < 3; h++) panel(s * 48 + h * 2, 1370 + h * 10, -212, 58, 3, 4, steel, -0.22);
    panel(s * 48, 1282, -209, 79, 148, 10, canvas, -s * 0.044, s * 0.07);
    for (let k = 0; k < 4; k++)
      panel(s * 48, 1226 + k * 32, -218, 76, 17, 5, k % 2 ? canvas : olive, -s * 0.044, s * 0.07);
    panel(s * 48, 1351, -215, 81, 18, 8, sand, -s * 0.042, s * 0.07);
    panel(s * 48, 1348, -221, 23, 9, 6, seam, -s * 0.042);
  }
  cord(
    [
      [-100, 1433, -162],
      [-132, 1384, -169],
      [-123, 1330, -192],
      [-106, 1263, -203],
    ],
    4,
    black,
  );
  panel(-124, 1290, -181, 43, 112, 39, charcoal, -0.1);
  panel(-124, 1298, -202, 36, 90, 9, olive, -0.1);
  panel(-129, 1366, -182, 20, 46, 17, steel, -0.1);
  for (const d of [-1, 1]) panel(d * 73, 1284, -222, 5, 145, 3, olive, -d * 0.044);
  for (const d of [-1, 1])
    cord(
      [
        [d * 81, 1452, -167],
        [d * 93, 1402, -183],
        [d * 85, 1360, -210],
      ],
      3,
      seam,
    );
  return { vertices, indices };
}

export function installFieldKit({ three: T, debug: { match, fpbody } }) {
  const targets = new Set();
  for (const bot of match.bots) {
    const body = bot.char?.body;
    if (
      body?.skeleton?.boneInverses.length === 34 &&
      body.geometry?.index &&
      !installed.has(body.geometry)
    )
      targets.add(body.geometry);
  }
  if (!targets.size) return;
  const kit = sculptFieldKit(T);
  const tint = new T.Color();
  for (const g of targets) {
    const a = g.attributes,
      idx = g.index.array;
    const head = (i) => a.skinIndex.getX(i) === 4;
    let first = -1,
      count = 0;
    for (let i = 0; i < a.position.count; i++)
      if (head(i)) {
        if (first === -1) first = i;
        if (i !== first + count) {
          count = 0;
          break;
        }
        count++;
      }
    if (count !== 4407 || kit.vertices.length > count) continue;
    const begin = idx.findIndex(head),
      end = begin + 4090 * 3;
    if (
      begin < 0 ||
      end > idx.length ||
      kit.indices.length > end - begin ||
      !idx.subarray(begin, end).every(head)
    )
      continue;
    for (let i = 0; i < a.position.count; i++) {
      const b = a.skinIndex.getX(i);
      if (b === 4) continue;
      const light = a.aux.getX(i) > 0;
      if (light) {
        // Dyed identification tape keeps the team cue without neon bloom.
        const red = a.color.getX(i) > a.color.getZ(i);
        tint.setHex(red ? 0xa32923 : 0x255e92);
        a.color.setXYZ(i, tint.r, tint.g, tint.b);
        a.aux.setXYZW(i, 0.15, 0.83, 0, 0.96);
      } else if ((b === 0 || (b >= 19 && b <= 30)) && a.aux2.getY(i) > .9) {
        // Slate fabric with the underlying camouflage still visible.
        a.color.setXYZ(i, .43*a.color.getX(i), .47*a.color.getY(i), .55*a.color.getZ(i));
      } else if (b === 2 || (b === 0 && a.position.getY(i) > 1)) {
        const lum = a.color.getY(i);
        if (lum < 0.01 || a.aux.getZ(i) > 0.4) continue;
        tint.setHex(lum > 0.04 ? canvas : olive);
        const side = Math.abs(a.position.getX(i)) > .15;
        const scale = Math.min(1, .4 + lum * 6) * (side ? .34 : a.position.getY(i) < 1.32 ? .55 : 1);
        a.color.setXYZ(i, tint.r * scale, tint.g * scale, tint.b * scale);
      }
    }
    for (let j = 0; j < kit.vertices.length; j++) {
      const { p, n, bone, r, g: green, b, rough, metal } = kit.vertices[j],
        i = first + j;
      a.position.setXYZ(i, p.x * 0.001, p.y * 0.001, p.z * 0.001);
      a.normal.setXYZ(i, n.x, n.y, n.z);
      a.color.setXYZ(i, r, green, b);
      a.aux.setXYZW(i, 0, rough, metal, 0.95);
      a.aux2.setXYZ(i, rough > 0.7 ? 0.84 : 0.18, rough > 0.7 ? 0.33 : 0, 0);
      a.uv.setXY(i, (p.x + p.z * 0.5) * 0.003, p.y * 0.003);
      // Preserve the section tag in lane zero on shared palette buffers.
      a.skinIndex.setXYZW(i, 4, bone, 0, 0);
      a.skinWeight.setXYZW(i, 0, 1, 0, 0);
    }
    const shadow = fpbody?.rest?.geometry;
    const write = (index) => {
      for (let j = 0; j < kit.indices.length; j++) index.array[begin + j] = first + kit.indices[j];
      index.array.fill(first, begin + kit.indices.length, end);
      index.needsUpdate = true;
    };
    write(g.index);
    if (
      shadow?.attributes.position === a.position &&
      shadow.index !== g.index &&
      shadow.index?.count === idx.length
    )
      write(shadow.index);
    for (const attr of Object.values(a)) attr.needsUpdate = true;
    installed.add(g);
  }
}
