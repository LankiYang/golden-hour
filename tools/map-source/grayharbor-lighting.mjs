import { createCanvas } from '@napi-rs/canvas';
import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;
const smooth = (start, end, value) => THREE.MathUtils.smoothstep(value, start, end);

export function grayharborLighting(layout, colliders, districts) {
  const sheltered = layout.footprints.filter(part => part.kind === 'interior' || part.kind === 'tent')
    .map(({ rect, kind }) => ({ rect, height: kind === 'tent' ? 3.1 : 5.3, shade: kind === 'tent' ? .68 : .72 }));
  sheltered.push(...districts.shelters, {rect:layout.architecture.checkpoint.rect,height:4.7,shade:.30});
  const lamps = [
    [-56.8, 2.35, 13, 4.4, [.84,.70,.48]],
    [-52.8, 2.35, 13, 4.4, [.89,.67,.39]],
    [-44, 2.44, 27.0, 4.5, [.49,.53,.40]],
    [-44, 2.44, 31.0, 4.5, [.55,.41,.25]],
    [-44.6, 4.52, -38.2, 8.2, [.75,.55,.32]],
    [-37.6, 4.52, -38.2, 7.9, [.78,.58,.34]],
    [-44.6, 4.52, -43.5, 7.4, [.38,.45,.48]],
    [-37.5, 4.52, -32.2, 6.8, [.74,.51,.27]],
    [-30.3, 4.52, -32.2, 7.1, [.39,.46,.53]],
    [-41, 3.73, -29.22, 6.0, [.64,.46,.25]],
    ...districts.lamps,
  ];
  const localOccluders = lamps.map(([x, y, z, radius]) => colliders.filter(({min,max}) =>
    max[1] > .15 && min[1] < y + 1 &&
    max[0] > x-radius && min[0] < x+radius && max[2] > z-radius && min[2] < z+radius));
  const sample = [0,0,0];
  const sunOccluders = colliders.filter(({min,max}) => max[1] > .40 && min[1] < 8);

  function blocks(ax, ay, az, bx, by, bz, occluders) {
    const start = [ax, ay, az];
    const delta = [bx-ax, by-ay, bz-az];
    for (const {min,max} of occluders) {
      if (min[0]>=Math.max(ax,bx) || max[0]<=Math.min(ax,bx) ||
          min[2]>=Math.max(az,bz) || max[2]<=Math.min(az,bz)) continue;
      let enter = .022, exit = .975;
      for (let axis = 0; axis < 3 && enter <= exit; axis++) {
        const lo = min[axis]+.006, hi = max[axis]-.006;
        if (Math.abs(delta[axis]) < .0001) {
          if (start[axis] <= lo || start[axis] >= hi) enter = Infinity;
          continue;
        }
        const near = (lo-start[axis])/delta[axis], far = (hi-start[axis])/delta[axis];
        enter = Math.max(enter, Math.min(near, far));
        exit = Math.min(exit, Math.max(near, far));
      }
      if (enter <= exit) return true;
    }
    return false;
  }

  function illumination(x,y,z,nx,ny,nz,ground = false) {
    let shadow = 0;
    for (const { rect:[rx,rz,w,d],height,shade } of sheltered) {
      if (y > height + .03) continue;
      const inset = Math.min(x-rx, rx+w-x, z-rz, rz+d-z);
      shadow = Math.max(shadow, shade * smooth(-.12, 1.52, inset));
    }
    if (ground) {
      const blocked = blocks(x,y,z,x-22,10,z-14.5,sunOccluders);
      const softEdge = blocks(x-.24,y,z+.18,x-21.6,10,z-15,sunOccluders);
      shadow = Math.max(shadow, .17 * (Number(blocked) + Number(softEdge)));
    }
    sample[0] = .94 - shadow * .94;
    sample[1] = .96 - shadow * .88;
    sample[2] = .98 - shadow * .77;
    for (let i=0;i<lamps.length;i++) {
      const [lx,ly,lz,radius,tint] = lamps[i];
      const dx=lx-x, dy=ly-y, dz=lz-z;
      if (Math.abs(dx) >= radius || Math.abs(dz) >= radius || Math.abs(dy) >= radius) continue;
      const distance = Math.hypot(dx,dy,dz);
      if (!distance || distance >= radius) continue;
      const receiving = Math.max(0,(nx*dx+ny*dy+nz*dz)/distance);
      const falloff = Math.pow(1-distance/radius, 1.38);
      const direct = blocks(x+nx*.015,y+ny*.015,z+nz*.015,lx,ly,lz,localOccluders[i]) ? .18 : 1;
      const strength = falloff * (.24 + .76 * receiving * direct);
      for(let channel=0;channel<3;channel++) sample[channel] += tint[channel] * strength * 1.7;
    }
    return sample;
  }

  return {
    shadeGeometry(geometry, material) {
      if (!material.vertexColors || (material.emissiveIntensity > 0 && material.emissive?.getHex())) return;
      const positions = geometry.getAttribute('position');
      const normals = geometry.getAttribute('normal');
      const colors = geometry.getAttribute('color');
      for (let i = 0; i < positions.count; i++) {
        const tint = illumination(positions.getX(i), positions.getY(i), positions.getZ(i),
          normals.getX(i), normals.getY(i), normals.getZ(i));
        colors.setXYZ(i, clamp(colors.getX(i)*tint[0],0,1), clamp(colors.getY(i)*tint[1],0,1), clamp(colors.getZ(i)*tint[2],0,1));
      }
    },
    shadeGround(ctx, bounds) {
      // Store up to 2x exposure in the small field and expand it onto the
      // ground atlas. The half-scale encoding preserves light above neutral.
      const mask = createCanvas(512, 432);
      const field = mask.getContext('2d');
      const pixels = field.createImageData(mask.width, mask.height);
      const width = bounds.maxX-bounds.minX, depth = bounds.maxZ-bounds.minZ;
      for(let z=0;z<mask.height;z++) for(let x=0;x<mask.width;x++) {
        const color = illumination(bounds.minX+(x+.5)*width/mask.width, .012,
          bounds.minZ+(z+.5)*depth/mask.height, 0, 1, 0, true);
        const i = (x+z*mask.width)*4;
        for(let c=0;c<3;c++) pixels.data[i+c] = Math.round(clamp(1 + (color[c]-1)*.84,0,2)*127.5);
        pixels.data[i+3] = 255;
      }
      field.putImageData(pixels,0,0);
      const widthPx = ctx.canvas.width, heightPx = ctx.canvas.height;
      const fullMask = createCanvas(widthPx,heightPx).getContext('2d');
      fullMask.drawImage(mask,0,0,widthPx,heightPx);
      const filter = fullMask.getImageData(0,0,widthPx,heightPx).data;
      const ground = ctx.getImageData(0,0,widthPx,heightPx);
      for (let i=0;i<filter.length;i+=4) {
        for (let c=0;c<3;c++) ground.data[i+c] *= filter[i+c] / 128;
      }
      ctx.putImageData(ground,0,0);
    }
  };
}

export function makeSurfaceNormal() {
  // A small seamless aggregate relief, shared by the paved yard and concrete.
  const size = 128;
  const height = new Float32Array(size*size);
  let state = 117;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for(let i=0;i<height.length;i++) height[i] = rand()*.39;
  const at = (x,y) => (x+size)%size + ((y+size)%size)*size;
  for(let stone=0;stone<1900;stone++) {
    const x=rand()*size|0, y=rand()*size|0, radius=1+rand()*2, h=.27+rand()*.61;
    for(let a=-3;a<=3;a++) for(let b=-3;b<=3;b++) {
      const distance = Math.hypot(a,b)/radius;
      if(distance<1) height[at(x+a,y+b)] += h*(1-distance*distance);
    }
  }
  const canvas = createCanvas(size,size);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size,size);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const dx=(height[at(x-1,y)]-height[at(x+1,y)])*.38;
    const dy=(height[at(x,y+1)]-height[at(x,y-1)])*.38;
    const scale=127/Math.hypot(dx,dy,1), i=(x+y*size)*4;
    image.data.set([128+dx*scale,128+dy*scale,128+scale,255],i);
  }
  ctx.putImageData(image,0,0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}
