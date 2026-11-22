import * as T from 'three';
import { createCanvas } from '@napi-rs/canvas';

// All scenery is baked and batched with the map. It never enters the combat
// collision/nav data, and distant cargo uses a small purpose-built mesh.
export const shipmentAtmosphere = {
  sun: [-65, 48, -62], sunColor: 0xffdfb0, sunIntensity: 2.7,
  sky: [.72, .82, .94], ground: [.38, .37, .33], hemisphere: 1.24,
  environmentIntensity: .78, viewIntensity: .95,
  background: 'b8b3a7', fogColor: 'b8b3a7', fogDensity: .0048,
};

export function shipmentExterior({ addMesh, halfWidth: W, halfDepth: D }) {
  let seed = 84127;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const mat = (name, color, opts = {}) => {
    const m = new T.MeshStandardMaterial({ color, roughness: .87, metalness: .22, ...opts });
    m.name = 'harbor-' + name; return m;
  };
  // Small shared atlases give the exterior weathering without adding decals
  // or a unique texture to every shipping box / warehouse panel.
  const metalCanvas = createCanvas(256, 256), ctx = metalCanvas.getContext('2d');
  ctx.fillStyle = '#b2b5ad'; ctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 16) {
    const g = ctx.createLinearGradient(x, 0, x + 16, 0);
    g.addColorStop(0, '#737e7d'); g.addColorStop(.22, '#c4c6ba'); g.addColorStop(.64, '#a7aaa1'); g.addColorStop(1, '#6b7676');
    ctx.fillStyle = g; ctx.fillRect(x, 0, 16, 256);
  }
  for (let i = 0; i < 5000; i++) {
    ctx.fillStyle = i % 3 ? 'rgba(30,39,39,.06)' : 'rgba(229,220,185,.06)';
    ctx.fillRect(random() * 256, random() * 256, 1 + random() * 5, 1 + random() * 3);
  }
  for (let i = 0; i < 110; i++) {
    const x = random() * 256, y = random() * 256;
    ctx.fillStyle = 'rgba(92,54,32,.18)'; ctx.fillRect(x, y, .6 + random() * 2, 8 + random() * 65);
  }
  ctx.fillStyle = 'rgba(28,38,38,.25)'; ctx.fillRect(0, 230, 256, 26);
  const metalMap = new T.CanvasTexture(metalCanvas); metalMap.colorSpace = T.SRGBColorSpace; metalMap.name = 'harbor-weathered-corrugation';
  const steel = mat('steel-frame', 0x465757, { metalness: .66, roughness: .64 });
  const rust = mat('oxide', 0x76513a);
  const concrete = mat('quay-concrete', 0x747970, { metalness: 0 });
  const dark = mat('rubber-and-recesses', 0x202e32, { metalness: .08 });
  const wall = mat('weathered-sheet', 0x849184, { map: metalMap });
  const roof = mat('warehouse-roof', 0x536465, { map: metalMap });
  const cranePaint = mat('crane-paint', 0x9eaa99, { map: metalMap, roughness: .73, metalness: .48 });
  const orange = mat('safety-ochre', 0xb07c37, { map: metalMap });
  const cargo = [mat('cargo-petrol', 0x355d61, { map: metalMap }), mat('cargo-red', 0x8e4437, { map: metalMap }),
    mat('cargo-sand', 0x9d9c84, { map: metalMap }), mat('cargo-blue', 0x435971, { map: metalMap })];
  const glass = mat('control-room-glass', 0x263f4a, { metalness: .42, roughness: .26, emissive: 0x537074, emissiveIntensity: .11 });
  const lamps = mat('work-lights', 0xffdf9d, { emissive: 0xffc16a, emissiveIntensity: 2.2, roughness: .55, metalness: 0 });
  const redLamp = mat('navigation-red', 0xc45130, { emissive: 0xff4c16, emissiveIntensity: 1.4 });
  const manifest = { theme: 'working-container-terminal', cranes: 0, cargoStacks: 0, cargoBoxes: 0, warehouses: 0, floodlightMasts: 0, vessels: 0 };
  const up = new T.Vector3(0, 1, 0);
  function box(x, y, z, w, h, d, material, yaw = 0) {
    addMesh(new T.BoxGeometry(w, h, d), material, new T.Matrix4().compose(new T.Vector3(x, y, z),
      new T.Quaternion().setFromAxisAngle(up, yaw), new T.Vector3(1, 1, 1)));
  }
  function beam(a, b, width, material, depth = width) {
    const start = new T.Vector3(...a), end = new T.Vector3(...b), direction = end.clone().sub(start);
    addMesh(new T.BoxGeometry(width, direction.length(), depth), material, new T.Matrix4().compose(
      start.add(end).multiplyScalar(.5), new T.Quaternion().setFromUnitVectors(up, direction.normalize()), new T.Vector3(1, 1, 1)));
  }
  function cylinder(x, y, z, radius, height, material, segments = 12) {
    addMesh(new T.CylinderGeometry(radius, radius, height, segments), material, new T.Matrix4().makeTranslation(x, y, z));
  }
  function rail(a, b, material = steel) { beam(a, b, .055, material); }

  const signs = createCanvas(1024, 1024), signCtx = signs.getContext('2d');
  const labels = [['SHORELINE', 'CONTAINER TERMINAL  /  04'], ['04  /  FREIGHT', 'AUTHORIZED PERSONNEL ONLY'],
    ['CAUTION', 'HEAVY EQUIPMENT OPERATING'], ['WAREHOUSE 06', 'EXPORT  /  CONSOLIDATION']];
  labels.forEach(([title, subtitle], i) => {
    const y = i * 256;
    signCtx.fillStyle = i === 2 ? '#b99550' : '#203b42'; signCtx.fillRect(0, y, 1024, 256);
    signCtx.strokeStyle = '#cbc9ae'; signCtx.lineWidth = 5; signCtx.strokeRect(14, y + 14, 996, 228);
    signCtx.fillStyle = i === 2 ? '#263332' : '#dddac0';
    signCtx.font = 'bold 82px sans-serif'; signCtx.fillText(title, 45, y + 114);
    signCtx.font = '32px sans-serif'; signCtx.fillText(subtitle, 49, y + 186);
    for (const x of [28, 996]) for (const dy of [28, 228]) { signCtx.fillStyle = '#9ca79e'; signCtx.beginPath(); signCtx.arc(x, y + dy, 5, 0, 7); signCtx.fill(); }
  });
  const signTexture = new T.CanvasTexture(signs); signTexture.colorSpace = T.SRGBColorSpace; signTexture.name = 'harbor-terminal-signs';
  const signMaterial = mat('terminal-signs', 0xffffff, { map: signTexture, roughness: .85, metalness: .12 });
  function sign(x, y, z, width, row, yaw = 0) {
    const g = new T.PlaneGeometry(width, width / 4), uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, (3 - row + uv.getY(i)) / 4);
    addMesh(g, signMaterial, new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromAxisAngle(up, yaw), new T.Vector3(1, 1, 1)));
  }

  // Keep the original solid boundary. Skin it with panel seams, footings,
  // rusted frames, wiring, and warning signs seen from a player's eye height.
  for (const axis of [0, 2]) for (const side of [-1, 1]) {
    const extent = axis === 0 ? D : W, fixed = side * (axis === 0 ? W : D);
    const at = (along, height, offset = 0) => axis === 0 ? [fixed + offset, height, along] : [along, height, fixed + offset];
    for (let u = -extent; u < extent; u += 2.7) {
      const length = Math.min(2.7, extent - u), mid = u + length / 2;
      box(...at(mid, 1.9), axis === 0 ? .12 : length - .06, 2.8, axis === 0 ? length - .06 : .12, wall);
      box(...at(u, 1.95, -side * .13), axis === 0 ? .13 : .16, 3.65, axis === 0 ? .16 : .13, steel);
      for (let rib = .22; rib < length; rib += .22) box(...at(u + rib, 1.89, -side * .1), axis === 0 ? .035 : .024, 2.75, axis === 0 ? .024 : .035, steel);
      box(...at(mid, .28, -side * .05), axis === 0 ? .28 : length, .55, axis === 0 ? length : .28, concrete);
      beam(at(u, 3.73), at(u + length, 3.73), .075, rust);
      beam(at(u, 3.91), at(u + length, 3.91), .026, steel);
    }
    beam(at(-extent, 3.35, -side * .17), at(extent, 3.35, -side * .17), .065, dark);
  }
  sign(0, 2.3, -D + .23, 5.4, 0);
  sign(-W + .23, 2.15, 5, 2.6, 2, Math.PI / 2);
  sign(W - .23, 2.15, -5, 2.6, 2, -Math.PI / 2);
  sign(6, 2.1, D - .23, 3.6, 1, Math.PI);
  // A loading gate, portal and guard office establish the service entrance.
  for (const x of [-5.1, 5.1]) box(x, 2.65, D + .7, .28, 5.3, .3, steel);
  box(0, 5.05, D + .7, 10.5, .35, .38, steel);
  sign(0, 4.22, D + .46, 6, 1, Math.PI);
  box(12, 2.45, D + 7.5, 5.2, 4.9, 4, wall);
  box(12, 5, D + 7.5, 5.65, .25, 4.4, roof);
  box(12, 3.15, D + 5.47, 4.25, 1.05, .08, glass);
  for (const x of [10.6, 12, 13.4]) box(x, 3.15, D + 5.4, .07, 1.16, .12, steel);
  box(11.7, 4.1, D + 5.25, 2.8, .09, .2, lamps);

  // Simplified, fully closed exterior cargo: ribs, castings, end frames and
  // locking bars are geometry, while the shared metal atlas supplies wear.
  function container(x, y, z, color, yaw = 0, length = 6.06) {
    const c = cargo[color % cargo.length], cos = Math.cos(yaw), sin = Math.sin(yaw);
    const near = Math.hypot(x, z) < 39;
    const at = (a, b, d) => [x + cos * a + sin * d, y + b, z - sin * a + cos * d];
    box(...at(0, 1.29, 0), length, 2.57, 2.44, c, yaw);
    for (const s of [-1, 1]) {
      for (const h of [.12, 2.49]) box(...at(0, h, s * 1.23), length, .10, .09, c, yaw);
      if (near) for (let u = -length / 2 + .25; u < length / 2 - .15; u += .36) box(...at(u, 1.30, s * 1.235), .055, 2.25, .048, c, yaw);
      for (const end of [-1, 1]) {
        box(...at(end * (length / 2 - .06), 1.3, s * 1.2), .13, 2.6, .14, c, yaw);
        box(...at(end * (length / 2 + .012), 1.3, s * .66), .045, 2.17, .045, steel, yaw);
      }
    }
    if (near) for (let u = -length / 2 + .32; u < length / 2 - .2; u += .4) box(...at(u, 2.588, 0), .055, .035, 2.29, c, yaw);
    manifest.cargoBoxes++;
  }
  function stack(x, z, layers, color, yaw = 0, length = 6.06) {
    for (let y = 0; y < layers; y++) container(x + (y === layers - 1 ? .08 : 0), y * 2.59, z, color + y, yaw, length);
    manifest.cargoStacks++;
  }
  for (let i = 0; i < 7; i++) {
    stack(-23.7, -17 + i * 6.25, 2 + (i % 3 === 0 ? 1 : 0), i, Math.PI / 2);
    stack(22.4, -17 + i * 6.25, 2 + (i % 3), i + 2, Math.PI / 2);
  }
  for (let i = 0; i < 7; i++) {
    stack(-19.4 + i * 6.3, -24.7, i % 3 === 0 ? 4 : 2 + (i % 2), i + 2);
    if (i !== 3 && i !== 4) stack(-19.4 + i * 6.3, 26.7, 2 + (i % 2), i);
  }
  for (let i = 0; i < 5; i++) stack(-21 + i * 12.5, -39, 2 + i % 3, i, 0, 12.12);

  // Service road, container pads and quay connect the playable yard to a
  // continuous port surface instead of an isolated square floating in space.
  const yardCanvas=createCanvas(512,512), yctx=yardCanvas.getContext('2d');
  yctx.fillStyle='#969b91';yctx.fillRect(0,0,512,512);
  for(let i=0;i<35000;i++){const v=70+Math.floor(random()*100);yctx.fillStyle='rgba('+v+','+v+','+v+',.13)';yctx.fillRect(random()*512,random()*512,.4+random()*3,.4+random()*3);}
  for(let i=0;i<50;i++){const x=random()*512,z=random()*512;yctx.strokeStyle='rgba(38,49,46,.18)';yctx.lineWidth=.5+random();yctx.beginPath();yctx.moveTo(x,z);yctx.lineTo(x+random()*70,z+random()*70);yctx.stroke();}
  const yardTexture=new T.CanvasTexture(yardCanvas);yardTexture.colorSpace=T.SRGBColorSpace;yardTexture.wrapS=yardTexture.wrapT=T.RepeatWrapping;yardTexture.repeat.set(9,9);yardTexture.name='harbor-quay-weathering';
  const yard=mat('quay-surface',0xaaa99b,{map:yardTexture,metalness:0});
  box(0, -.32, -9, 210, .4, 170, yard);
  const asphalt = mat('service-road', 0x474f50, { metalness: 0 });
  box(0, -.105, -33, 118, .035, 8.5, asphalt);
  box(32, -.105, 8, 8.5, .035, 78, asphalt);
  const lane = mat('road-markings', 0xb5a76d, { metalness: 0 });
  for (let x = -56; x <= 55; x += 5.5) box(x, -.078, -33, 2.5, .012, .12, lane);
  for (let z = -28; z < 45; z += 5.5) box(32, -.078, z, .12, .012, 2.5, lane);
  for (const z of [-37.3, -28.7]) box(0, -.078, z, 118, .012, .1, lane);
  // Quay edge, fenders and bollards in front of the water.
  box(0, -.9, -94, 214, 2.8, 2.5, concrete);
  for (let x = -98; x <= 100; x += 9) {
    box(x, -.1, -92.5, 3.3, .15, .35, lane);
    box(x, -1, -95.4, .9, 1.8, .35, dark);
    cylinder(x + 3.4, .28, -92.1, .27, .65, steel);
    box(x + 3.4, .58, -92.1, .8, .15, .35, steel);
  }

  function warehouse(x, z, width, depth, height, reverse = false) {
    const face = reverse ? -1 : 1, front = z + face * depth / 2;
    box(x, height / 2, z, width, height, depth, wall);
    box(x, .55, z, width + .15, 1.1, depth + .15, concrete);
    // Two roof pitches with actual overhangs and a raised ridge.
    const pitch = Math.atan2(1.1,depth/2), roofHalf = Math.hypot(depth / 2 + .6, 1.1);
    for (const side of [-1, 1]) {
      const g = new T.BoxGeometry(width + 1.4, .18, roofHalf).rotateX(side * pitch);
      addMesh(g, roof, new T.Matrix4().makeTranslation(x, height + .55, z + side * depth / 4));
    }
    box(x, height + 1.16, z, width + 1.4, .18, .35, steel);
    for (let u = -width / 2 + 3.6; u < width / 2 - 2; u += 7.1) {
      box(x + u, 2.75, front + face * .06, 5.1, 4.9, .11, dark);
      box(x + u, 3.0, front + face * .14, 4.75, 4.3, .11, roof);
      for (let h = 1.2; h < 5.1; h += .27) box(x + u, h, front + face * .22, 4.65, .035, .05, steel);
      box(x + u, .6, front + face * 1.3, 5.9, .24, 2.6, concrete);
      for (const side of [-1, 1]) cylinder(x + u + side * 2.9, .8, front + face * 1.8, .08, 1.5, orange, 6);
      box(x + u, 6.6, front + face * .13, 5.5, .95, .09, glass);
      for (const dx of [-1.8, 0, 1.8]) box(x + u + dx, 6.6, front + face * .21, .055, 1.02, .08, steel);
      box(x + u, 5.4, front + face * .38, .85, .12, .25, lamps);
      box(x + u, height + .6, z - depth * .2, 1.5, .8, 1.6, roof);
      cylinder(x + u, height + 1.4, z - depth * .2, .31, 1, steel);
    }
    sign(x, height - .9, front + face * .23, Math.min(11, width * .34), 3, reverse ? Math.PI : 0);
    manifest.warehouses++;
  }
  warehouse(-39, 24, 22, 45, 10.5);
  warehouse(13, 55, 61, 16, 10.2, true);
  warehouse(66, -30, 27, 35, 12);
  // Loading trailers, crane rails, service clutter, and pipes prevent the
  // middle distance from becoming a perfectly empty concrete apron.
  for(const [x,z,color] of [[-20,-48,2],[8,-49,0],[39,34,1]]) {
    box(x,1.1,z,11.9,.28,2.4,steel);
    container(x,1.3,z,color,0,12.12);
    for(const dx of [-4.3,-3.4,3.4]) for(const side of [-1,1]) {
      const g=new T.CylinderGeometry(.45,.45,.28,10).rotateX(Math.PI/2);
      addMesh(g,dark,new T.Matrix4().makeTranslation(x+dx,.47,z+side*1.13));
    }
    box(x-4.6,.6,z,.1,1.1,1.65,steel);
  }
  for(const z of [-84,-72]) {
    box(0,-.005,z,160,.08,.12,steel);
    for(let x=-78;x<80;x+=2.2)box(x,-.035,z,1.1,.07,.8,concrete);
  }
  for(const [x,z] of [[-32,-20],[36,25],[45,-52],[-25,45]]) {
    box(x,.4,z,2.2,.8,1.6,wall);
    box(x,.85,z,2.3,.1,1.7,steel);
    for(let n=0;n<3;n++)cylinder(x+1.7+n*.52,.55,z,.22,1.1,cargo[1],8);
  }
  for(const z of [2,16,30]) {
    beam([-49,9.2,z],[-27,9.2,z],.35,steel);
    for(const x of [-49,-27])beam([x,0,z],[x,9.2,z],.25,steel);
  }
  beam([-50,9.5,2],[-26,9.5,2],.45,rust);
  beam([-48,9.5,16],[-25,9.5,16],.32,steel);

  function mast(x, z, height) {
    cylinder(x, height / 2, z, .115, height, steel, 8);
    box(x, .25, z, .8, .5, .8, concrete);
    box(x, height, z, 4.3, .15, .22, steel);
    for (const dx of [-1.65, -.55, .55, 1.65]) {
      box(x + dx, height - .13, z, .66, .52, .45, dark);
      box(x + dx, height - .21, z + .25, .53, .30, .035, lamps);
    }
    cylinder(x, height + .48, z, .075, .6, steel, 8);
    cylinder(x, height + .81, z, .10, .13, redLamp, 8);
    manifest.floodlightMasts++;
  }
  for (const [x, z, h] of [[-17,-18,14],[18,-18,17],[-18,18,14],[18,19,15],[-45,-46,21],[39,-45,22],[36,38,21]]) mast(x, z, h);

  function crane(x, z, yaw = 0, scale = 1) {
    const tr = (a, b, c) => [x + scale * (Math.cos(yaw) * a + Math.sin(yaw) * c), b * scale, z + scale * (-Math.sin(yaw) * a + Math.cos(yaw) * c)];
    const cb = (a, b, c, w, h, d, m) => box(...tr(a,b,c), w * scale, h * scale, d * scale, m, yaw);
    const bar = (a, b, w, m = cranePaint) => beam(tr(...a), tr(...b), w * scale, m);
    for (const side of [-1, 1]) for (const end of [-1, 1]) {
      cb(side * 8, 1.0, end * 6, 2.4, 1.6, 4.6, steel);
      for (const wheel of [-1.35, 0, 1.35]) cb(side * 8, .45, end * 6 + wheel, 2.65, .85, .55, dark);
      bar([side * 8,1.5,end * 6], [side * 5.1,25,end * 4.3], .85);
    }
    for (const side of [-1,1]) {
      bar([side*8,4,-6],[side*8,4,6], .7);
      bar([side*7.5,7,-5.7],[side*5.3,23,4.3], .24);
      bar([side*7.5,7,5.7],[side*5.3,23,-4.3], .24);
      bar([-5.1,25,side*4.3],[5.1,25,side*4.3], 1.0);
      bar([side*3.2,26,-38],[side*3.2,26,28], .7);
      bar([side*3.2,29,-38],[side*3.2,29,28], .38);
      for (let u=-38;u<28;u+=6) {
        bar([side*3.2,26,u],[side*3.2,29,Math.min(u+6,28)], .16);
        bar([side*3.2,29,u],[side*3.2,26,Math.min(u+6,28)], .16);
        bar([-3.2,26,u],[3.2,26,u], .25);
      }
      bar([side*3,29,-3],[side*2.7,40,-5], .5);
      bar([side*2.7,40,-5],[side*3,29,-35], .075, steel);
      bar([side*2.7,40,-5],[side*3,29,25], .075, steel);
      bar([side*3.2,27.4,-37],[side*3.2,27.4,27], .06, steel);
    }
    cb(0,25.6,-7,10.8,3.4,8.5,cranePaint);
    cb(0,27.4,-7,11.4,.3,9.0,steel);
    cb(4.4,24.2,11,3.6,2.8,3.8,cranePaint);
    cb(4.4,24.6,13,3.0,1.3,.08,glass);
    cb(6.23,24.6,11,.08,1.3,3.0,glass);
    cb(0,25.7,14,6.4,.75,3.8,orange);
    for (const a of [-2.6,2.6]) for (const c of [12.8,15.2]) bar([a,25.5,c],[a,13,c], .045, steel);
    cb(0,12.8,14,6.3,.5,2.6,orange);
    cb(0,11.2,14,6.06,2.59,2.44,cargo[0]);
    // Access stair, handrails and a warning beacon break up the silhouette.
    bar([-5.9,3,5.8],[-3.7,25,4.3], .13, steel);
    bar([-5.1,3,5.8],[-2.9,25,4.3], .13, steel);
    for (let y=3;y<25;y+=.45) bar([-5.9+(y-3)*.1,y,5.8-(y-3)*.068],[-5.1+(y-3)*.1,y,5.8-(y-3)*.068], .055, steel);
    cb(0,40.3,-5,.45,.35,.45,redLamp);
    manifest.cranes++;
  }
  crane(-42, -77, -.04, 1.1);
  crane(6, -81, .02, 1.2);
  crane(57, -85, -.06, .96);
  // A smaller rail gantry and inland pipe bridge close the opposite skyline.
  for (const x of [-22,22]) {
    beam([x,0,43],[x,16.4,43], .65, steel);
    beam([x,0,49],[x,16.4,49], .65, steel);
    box(x,1,46,1.2,1.2,8.2,orange);
    beam([x,4,43],[x,15,49], .18, steel);
  }
  for(const z of [43,49]) {
    box(0,16.4,z,46,1.1,.75,orange);
    box(0,18,z,46,.22,.24,steel);
    for(let x=-22;x<22;x+=4) beam([x,16.5,z],[x+4,18,z], .14, steel);
  }
  box(5,15.3,46,3,1.5,3,wall);
  box(5,15.5,44.45,2.5,.75,.08,glass);

  // Low-frequency geometry and a baked ripple texture keep harbor water
  // cheap even on mobile; no screen-space/reflection capture is necessary.
  const waterCanvas = createCanvas(512, 256), wctx = waterCanvas.getContext('2d');
  wctx.fillStyle='#526e76'; wctx.fillRect(0,0,512,256);
  for(let i=0;i<1400;i++) {
    wctx.strokeStyle=i%3?'rgba(182,195,183,.10)':'rgba(24,48,58,.17)';wctx.lineWidth=.4+random();
    const x=random()*512,y=random()*256;wctx.beginPath();wctx.moveTo(x,y);wctx.quadraticCurveTo(x+5,y-1,x+4+random()*27,y);wctx.stroke();
  }
  const waterTexture=new T.CanvasTexture(waterCanvas);waterTexture.colorSpace=T.SRGBColorSpace;
  waterTexture.wrapS=waterTexture.wrapT=T.RepeatWrapping;waterTexture.repeat.set(5,5);waterTexture.name='harbor-ripple-bake';
  const water=mat('basin-water',0xa9b9b6,{map:waterTexture,roughness:.48,metalness:.38});
  box(0,-2.15,-229,540,.1,269,water);
  // Hull has a raked bow and stern; the bridge and staggered cargo rise
  // behind the quay cranes, rather than reading as another solid warehouse.
  const hull=mat('vessel-hull',0x273e47,{metalness:.4});
  const hullRed=mat('vessel-waterline',0x724b40);
  const outline=[[-76,-8],[-69,-11],[62,-11],[77,-5],[81,0],[77,5],[62,11],[-69,11],[-76,8]];
  const hullShape=new T.Shape(outline.map(([a,b])=>new T.Vector2(a,b)));
  const hullGeometry=new T.ExtrudeGeometry(hullShape,{depth:7.1,bevelEnabled:false}).rotateX(-Math.PI/2).translate(0,-1.7,-123);
  addMesh(hullGeometry,hull);
  box(-4,5.48,-123,137,.22,19.8,rust);
  box(-5,-.5,-112,131,1.1,.16,hullRed);
  for(let i=0;i<10;i++) for(let row=0;row<3;row++) {
    const layers=i<2?1:i>7?2:3+(i%2);
    for(let layer=0;layer<layers;layer++) container(-61+i*12.25,5.55+layer*2.59,-130.1+row*5.0,(i+row+layer)%4,0,12.12);
  }
  for(let level=0;level<4;level++) {
    box(-64,7.0+level*2.6,-123,14.5-level*.7,2.55,18.5-level*.5,wall);
    if(level>0) box(-64,7.5+level*2.6,-113.62-level*.25,12.5-level*.7,1.0,.1,glass);
  }
  box(-64,17.4,-123,13.3,.22,18,steel);
  cylinder(-66,21,-123,.10,7,steel,8);
  box(-66,23,-123,5,.12,.12,steel);
  box(-60,18.8,-125,3,4.3,3.5,cargo[1]);
  cylinder(-60,21.2,-125,.55,1.2,dark);
  manifest.vessels++;
  // Inland utilities, vents and antennae add a second kind of industrial
  // silhouette, so every direction isn't merely a repeating cargo wall.
  for(const x of [-68,-58,-48]) {
    cylinder(x,6.5,-32,3.7,13,wall,16);
    cylinder(x,13.1,-32,3.85,.3,steel,16);
    for(const y of [3,9,12.4]) cylinder(x,y,-32,3.77,.14,steel,16);
    box(x,14,-32,1.2,1.6,1.2,roof);
    for(let y=1;y<13;y+=.45) box(x+3.82,y,-32,.06,.055,.8,steel);
  }
  for(const x of [-57,-38,-19,0,19,38,57]) {
    box(x,3,78,16,6+(x%3),16,roof);
    cylinder(x+3,8.5,78,.45,6,steel,8);
  }
  for(const x of [-60,68]) {
    beam([x,0,41],[x,29,41], .2, steel);
    beam([x,20,41],[x-3,29,41], .1, steel);
    box(x,26,41,4.5,.11,.11,steel);
    box(x,29.2,41,.25,.25,.25,redLamp);
  }
  return manifest;
}
