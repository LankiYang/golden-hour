import { GlassState, decodeGlassMask, validGlass } from './glass-state.js';

// One quad per pane and one texel per damage cell. Pack rows tallest-first so
// that the server cell budget also bounds the texture, even for rotated panes.
function buildPanes(T, defs) {
  const width = 256, slots = [];
  let x = 0, y = 0, height = 0;
  for (const pane of [...defs].sort((a, b) => b.ny - a.ny)) {
    if (x + pane.nx > width) { x = 0; y = height; }
    slots[pane.id] = { x, y };
    height = Math.max(height, y + pane.ny);
    x += pane.nx;
  }
  const positions = [], indices = [], uv = [];
  for (const d of defs) {
    const { x, y } = slots[d.id];
    const cos = Math.cos(d.yaw || 0), sin = Math.sin(d.yaw || 0);
    const start = positions.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const a = u ? d.a1 : d.a0;
      const lx = d.axis === 0 ? d.pos : a, lz = d.axis === 0 ? a : d.pos;
      positions.push((d.ox || 0) + lx * cos + lz * sin, v ? d.y1 : d.y0,
        (d.oz || 0) - lx * sin + lz * cos);
      uv.push((x + u * d.nx) / width, (y + v * d.ny) / height);
    }
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  const geometry = new T.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  // Three's standard alphaMap reads the green channel. No mipmap bleed
  // between independent panes when viewed at a grazing angle.
  const alphaMap = new T.DataTexture(new Uint8Array(width * height * 2).fill(255), width, height, T.RGFormat);
  alphaMap.needsUpdate = true;
  const material = new T.MeshStandardMaterial({
    alphaMap, color: 0xb9d2d8, roughness: .035, opacity: .15, alphaTest: .01,
    transparent: true, side: T.DoubleSide, depthWrite: false, forceSinglePass: true,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'glass';
  return { slots, mesh, alphaMap };
}

class PaneState extends GlassState {
  constructor(defs, slots, alphaMap) {
    super();
    this.defs = defs;
    this.slots = slots;
    this.alphaMap = alphaMap;
  }
  resetRendering() {
    this.alphaMap.image.data.fill(255);
    this.alphaMap.needsUpdate = true;
  }
  render(state) {
    const def = this.defs[state.id];
    if (!def) return;
    const mask = state.broken ? null : decodeGlassMask(def, state);
    if (!state.broken && !mask) return;
    const { x, y } = this.slots[state.id];
    const { data, width } = this.alphaMap.image;
    for (let j = 0; j < def.ny; j++) {
      for (let i = 0; i < def.nx; i++) {
        const cell = j * def.nx + i;
        if (state.broken || (mask[cell >> 3] & (1 << (cell & 7)))) {
          data[((y + j) * width + x + i) * 2 + 1] = 0;
        }
      }
    }
    this.alphaMap.needsUpdate = true;
  }
}

export function createStandaloneGlass({ THREE, scene, defs }) {
  if (!defs?.length) return { event() {}, dispose() {} };
  if (!validGlass(defs)) throw Error('地图玻璃定义无效。');
  const { slots, mesh, alphaMap } = buildPanes(THREE, defs);
  const state = new PaneState(defs, slots, alphaMap);
  scene.add(mesh);
  let disposed = false;
  return {
    event(e) { if (!disposed) state.receive(e); },
    dispose() {
      if (disposed) return;
      disposed = true;
      state.states.clear();
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
      alphaMap.dispose();
    },
  };
}
