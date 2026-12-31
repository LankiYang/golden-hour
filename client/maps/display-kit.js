import { addKit } from './lobby-kit.js';

// Batch the solid hardware into the same skinned draw as the clothing.
// The rigid mounts use the same joints as the native helmet, belt and kneepads.
export function displayKit(T, head) {
  const streams = {
    position: [], normal: [], uv: [], skinIndex: [], skinWeight: [],
    aux: [], aux2: [], color: [], index: [],
  };
  const canvas = 0x746547, olive = 0x55523e, graphite = 0x292a26;
  const brass = 0x968268, rubber = 0x171916, steel = 0x52544f;
  const color = new T.Color(), p = new T.Vector3(), n = new T.Vector3();
  let joint;
  function vertex(cloth, metal, style) {
    const value = .84 + n.y * .15;
    streams.position.push(.001*p.x, .001*p.y, .001*p.z);
    streams.normal.push(n.x, n.y, n.z);
    streams.skinIndex.push(joint, 0, 0, 0);
    streams.skinWeight.push(1, 0, 0, 0);
    streams.color.push(color.r*value, color.g*value, color.b*value);
    streams.aux.push(style?.lens ? 2 : 0,
      style?.roughness ?? (metal ? .51 : .82), style?.metalness ?? (metal ? .41 : .02),
      style?.ao ?? .92);
    streams.aux2.push(style?.normalScale ?? (cloth ? .56 : .10), cloth, 0);
    streams.uv.push((p.x + .33*p.z)*.004, p.y*.004);
  }
  function add(geo, paint, cloth = 0, style) {
    const start = streams.position.length / 3;
    const { position, normal } = geo.attributes;
    color.setHex(paint);
    const metal = paint === steel || paint === brass;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      vertex(cloth, metal, style);
    }
    for (const i of geo.index.array) streams.index.push(start + i);
  }

  // Loft a shared, smooth surface through profile sections in bind space.
  // Closed sections wrap at the back. Open ones fit against a backing layer.
  function surface(rows, steps, loop, point, paint, cloth = 0, style, cap) {
    const positions = [], indices = [];
    const width = loop ? steps : steps + 1;
    rows.forEach((row, i) => {
      for (let j = 0; j < width; j++) {
        positions.push(...point(row, j / steps));
        if (i && (loop || j < steps)) {
          const a = i * width + j, b = i * width + (j + 1) % width;
          indices.push(a-width, a, b, a-width, b, b-width);
        }
      }
    });
    if (cap) {
      // Fan to a single pole so neither jaw nor crown has a collapsed ring.
      const last = positions.length / 3;
      positions.push(...cap.center);
      for (let j = 0; j < width; j++) {
        const next = (j + 1) % width;
        if (cap.bottom) indices.push(j, next, last);
        else indices.push(last-width+next, last-width+j, last);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    add(g, paint, cloth, style);
  }

  // Build the rounded corner normals once, then stamp different sizes and
  // orientations directly into the streams without allocating a mesh per part.
  const box = new T.BoxGeometry(2, 2, 2, 3, 3, 3);
  const corners = [];
  const angles = new T.Euler(), rotation = new T.Quaternion(), offset = new T.Vector3();
  for (let i = 0; i < box.attributes.position.count; ++i) {
    p.fromBufferAttribute(box.attributes.position, i);
    const axis = v => Math.abs(v) > .8 ? Math.sign(v) : 0;
    corners.push({
      sign: new T.Vector3(Math.sign(p.x), Math.sign(p.y), Math.sign(p.z)),
      normal: new T.Vector3(axis(p.x), axis(p.y), axis(p.z)).normalize(),
    });
  }
  function pad(x, y, z, w, h, d, paint, round = 3, tilt = 0, yaw = 0, pitch = 0, cloth = 0) {
    const start = streams.position.length / 3;
    const r = Math.min(round, w*.49, h*.49, d*.49);
    const metal = paint === steel || paint === brass;
    color.setHex(paint);
    rotation.setFromEuler(angles.set(pitch, yaw, tilt, 'ZYX'));
    offset.set(x, y, z);
    for (const { sign, normal } of corners) {
      p.set(w*.5-r, h*.5-r, d*.5-r).multiply(sign).addScaledVector(normal, r);
      p.applyQuaternion(rotation).add(offset);
      n.copy(normal).applyQuaternion(rotation);
      vertex(cloth, metal);
    }
    for (const i of box.index.array) streams.index.push(start + i);
  }
  function cord(points, radius, color) {
    const curve = new T.CatmullRomCurve3(points.map(v=>new T.Vector3(...v)));
    add(new T.TubeGeometry(curve,10,radius,5),color);
  }

  const paint = {canvas, olive, graphite, brass, rubber, steel};
  const builder = { T, pad, cord, add, surface, streams, paint, setJoint(id) { joint = id; } };
  joint = 4;
  head?.(builder);
  addKit(builder);
  return streams;
}
