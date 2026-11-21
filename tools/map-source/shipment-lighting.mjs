import { createCanvas } from '@napi-rs/canvas';
import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;

function blocks(ax, ay, az, bx, by, bz, occluders) {
  const start = [ax, ay, az];
  const delta = [bx - ax, by - ay, bz - az];
  for (const { min, max } of occluders) {
    if (min[0] >= Math.max(ax, bx) || max[0] <= Math.min(ax, bx) ||
        min[2] >= Math.max(az, bz) || max[2] <= Math.min(az, bz)) continue;
    let enter = .018, exit = .982;
    for (let axis = 0; axis < 3 && enter <= exit; axis++) {
      const lo = min[axis] + .006, hi = max[axis] - .006;
      if (Math.abs(delta[axis]) < .0001) {
        if (start[axis] <= lo || start[axis] >= hi) enter = Infinity;
        continue;
      }
      const near = (lo - start[axis]) / delta[axis];
      const far = (hi - start[axis]) / delta[axis];
      enter = Math.max(enter, Math.min(near, far));
      exit = Math.min(exit, Math.max(near, far));
    }
    if (enter <= exit) return true;
  }
  return false;
}

function makeSurfaceNormal() {
  const size = 128;
  const height = new Float32Array(size * size);
  let state = 32791;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const at = (x, y) => (x + size) % size + ((y + size) % size) * size;
  for (let i = 0; i < height.length; i++) height[i] = random() * .32;
  for (let i = 0; i < 1500; i++) {
    const x = random() * size | 0, y = random() * size | 0;
    const radius = 1 + random() * 2.5, amount = .18 + random() * .55;
    for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
      const distance = Math.hypot(dx, dy) / radius;
      if (distance < 1) height[at(x + dx, y + dy)] += amount * (1 - distance * distance);
    }
  }
  const canvas = createCanvas(size, size), ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (height[at(x - 1, y)] - height[at(x + 1, y)]) * .42;
    const dy = (height[at(x, y + 1)] - height[at(x, y - 1)]) * .42;
    const scale = 127 / Math.hypot(dx, dy, 1), i = (x + y * size) * 4;
    image.data.set([128 + dx * scale, 128 + dy * scale, 128 + scale, 255], i);
  }
  ctx.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.name = 'shipment-asphalt-normal';
  return map;
}

export function shipmentLighting(colliders, bounds, sunPosition = [30, 50, 20]) {
  const occluders = colliders.filter(({ min, max }) => max[1] > .16 && min[1] < 6.2);
  const [sx, sy, sz] = sunPosition;
  const sample = [1, 1, 1];

  function illumination(x, y, z, nx, ny, nz) {
    const shadowed = blocks(x + nx * .015, y + ny * .015, z + nz * .015, sx, sy, sz, occluders);
    const sky = Math.max(0, ny) * .12;
    const contact = y < .06 ? Math.min(.16, occluders.reduce((value, box) => {
      const dx = Math.max(box.min[0] - x, 0, x - box.max[0]);
      const dz = Math.max(box.min[2] - z, 0, z - box.max[2]);
      const distance = Math.hypot(dx, dz);
      return distance < 1.8 ? Math.max(value, .14 * (1 - distance / 1.8)) : value;
    }, 0)) : 0;
    const factor = (shadowed ? .68 : 1) + sky - contact;
    sample[0] = clamp(factor * 1.00, .54, 1.22);
    sample[1] = clamp(factor * .98, .52, 1.20);
    sample[2] = clamp(factor * .95, .50, 1.16);
    return sample;
  }

  return {
    shadeGeometry(geometry, material) {
      if (!material?.vertexColors) return;
      const positions = geometry.getAttribute('position');
      const normals = geometry.getAttribute('normal');
      let colors = geometry.getAttribute('color');
      if (!colors) {
        colors = new THREE.Float32BufferAttribute(new Float32Array(positions.count * 3).fill(1), 3);
        geometry.setAttribute('color', colors);
      }
      for (let i = 0; i < positions.count; i++) {
        const tint = illumination(positions.getX(i), positions.getY(i), positions.getZ(i),
          normals.getX(i), normals.getY(i), normals.getZ(i));
        colors.setXYZ(i, clamp(colors.getX(i) * tint[0], 0, 1),
          clamp(colors.getY(i) * tint[1], 0, 1), clamp(colors.getZ(i) * tint[2], 0, 1));
      }
      colors.needsUpdate = true;
    },
    shadeGround(ctx) {
      const width = ctx.canvas.width, height = ctx.canvas.height;
      const mask = createCanvas(width, height), pixels = mask.getContext('2d').createImageData(width, height);
      const mapWidth = bounds.maxX - bounds.minX, mapDepth = bounds.maxZ - bounds.minZ;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const worldX = bounds.minX + (x + .5) * mapWidth / width;
        const worldZ = bounds.minZ + (y + .5) * mapDepth / height;
        const tint = illumination(worldX, .012, worldZ, 0, 1, 0);
        const i = (x + y * width) * 4;
        pixels.data[i] = Math.round(clamp(tint[0], 0, 2) * 127.5);
        pixels.data[i + 1] = Math.round(clamp(tint[1], 0, 2) * 127.5);
        pixels.data[i + 2] = Math.round(clamp(tint[2], 0, 2) * 127.5);
        pixels.data[i + 3] = 255;
      }
      mask.getContext('2d').putImageData(pixels, 0, 0);
      const ground = ctx.getImageData(0, 0, width, height);
      const filter = mask.getContext('2d').getImageData(0, 0, width, height).data;
      for (let i = 0; i < filter.length; i += 4) for (let c = 0; c < 3; c++)
        ground.data[i + c] = Math.round(ground.data[i + c] * filter[i + c] / 128);
      ctx.putImageData(ground, 0, 0);
    },
    normalMap: makeSurfaceNormal(),
  };
}
