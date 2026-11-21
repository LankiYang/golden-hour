import { createCanvas } from '@napi-rs/canvas';
import * as THREE from 'three';

export function harborFinishes(material) {
  const concrete = material('board-formed-concrete', 0xb5afa0);
  const siding = material('riven-enamel', 0x899997, .74, .12);
  const dark = material('galvanized-frame', 0x35474c, .68, .3);
  const foot = material('tarred-plinth', 0x555b56);
  const amber = material('inspection-yellow', 0xad8648, .82);
  const rust = material('oxide-enamel', 0x854f3f);
  const voids = material('unlit-interiors', 0x182227);
  const curtain = material('tent-edge-curtain', 0x657e71, .96);
  let state = 815;
  const noise = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  function texture(mat, tint, metal) {
    const canvas = createCanvas(512, 512);
    const context = canvas.getContext('2d');
    context.fillStyle = tint;
    context.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 22000; i++) {
      context.fillStyle = noise() < .52 ? 'rgba(0,0,0,.06)' : 'rgba(255,250,232,.11)';
      context.fillRect(noise() * 512, noise() * 512, 1 + noise() * 4, 1 + noise() * 3);
    }
    // Periodic joints and faint streaks are baked at material scale.
    for (let x = 0; x < 512; x += metal ? 64 : 256) {
      context.fillStyle = 'rgba(255,255,255,.14)';
      context.fillRect(x, 0, 3, 512);
      context.fillStyle = 'rgba(28,24,22,.28)';
      context.fillRect(x + 3, 0, metal ? 4 : 2, 512);
    }
    for (let i = 0; i < 130; i++) {
      context.fillStyle = metal ? 'rgba(57,36,24,.11)' : 'rgba(23,27,28,.09)';
      context.fillRect(noise() * 512, noise() * 512, 1 + noise() * 7, 5 + noise() * 76);
    }
    const map = new THREE.CanvasTexture(canvas);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    map.userData.mimeType = 'image/jpeg';
    mat.map = map;
    mat.userData.tileMeters = 3.2;
  }
  texture(concrete, '#c2bcb0', false);
  texture(siding, '#a0aaa7', true);
  const cloth = createCanvas(256,256);
  const paint = cloth.getContext('2d');
  paint.fillStyle = '#a0a69b';
  paint.fillRect(0,0,256,256);
  for (let x=0; x<256; x++) {
    const fold = Math.sin(x*Math.PI/32)*.042 + Math.sin(x*Math.PI/64)*.054;
    paint.fillStyle = fold < 0 ? `rgba(31,46,40,${-fold})` : `rgba(231,223,193,${fold})`;
    paint.fillRect(x,0,1,256);
  }
  for (let n=0; n<8200; n++) {
    paint.fillStyle = noise() > .52 ? 'rgba(37,46,42,.08)' : 'rgba(245,233,210,.09)';
    paint.fillRect(noise()*256,noise()*256,1+noise()*2,1);
  }
  paint.fillStyle = 'rgba(49,53,46,.19)';
  paint.fillRect(4,0,6,256);
  paint.fillStyle = 'rgba(211,200,167,.35)';
  for (let y=0; y<256; y+=5) paint.fillRect(7,y,1,2);
  const shade = paint.createLinearGradient(0,218,0,256);
  shade.addColorStop(0,'rgba(33,39,30,0)');
  shade.addColorStop(1,'rgba(33,39,30,.34)');
  paint.fillStyle = shade;
  paint.fillRect(0,218,256,38);
  const clothMap = new THREE.CanvasTexture(cloth);
  clothMap.wrapS = clothMap.wrapT = THREE.RepeatWrapping;
  clothMap.colorSpace = THREE.SRGBColorSpace;
  clothMap.userData.mimeType = 'image/jpeg';
  curtain.map = clothMap;
  curtain.userData.tileMeters = 1.74;
  return { concrete, siding, dark, foot, amber, rust, voids, curtain };
}

export function buildCheckpoint(item, { box, sign, light, finishes }) {
  const { concrete, siding, dark, foot, amber, rust, voids } = finishes;
  const [x, z, width, depth] = item.rect;
  const east = x + width, south = z + depth;

  // The through lane and two bypasses are open. The outer booths and the
  // inspection island define the edges, and their silhouettes match collision.
  for (const side of [x + .15, east - .45]) {
    for (const row of [z + .4, south - .6]) {
      box(side - .14, 0, row - .12, .62, 1, .63, concrete, true);
      box(side, 1, row, .34, 3.66, .38, dark);
      box(side - .07, 1, row - .045, .48, .24, .47, amber);
    }
    box(side - .05, 4.22, z, .48, .53, depth, dark);
  }
  box(x - .58, 4.54, z - .62, width + 1.16, .23, depth + 1.24, siding);
  box(x - .61, 4.42, south + .56, width + 1.22, .53, .17, dark);
  box(x - .61, 4.42, z - .75, width + 1.22, .53, .15, dark);
  box(x - .61, 4.40, south + .73, width + 1.22, .09, .024, amber);
  for (const row of [z + 1.3, z + 4.5, south - 1.45]) {
    box(x, 4.23, row, width, .23, .26, dark);
    for (const offset of [2.5, 8, 13.5]) box(x + offset, 4.20, row + .055, 1.25, .035, .14, light);
  }
  sign('QUARANTINE / GATE 03', x + width / 2, 4.70, south + .76, 7.3, '#ddc797', .48, true);

  // Sealed inspection booth. Deep facade recesses, sill and canopy trim give
  // its front an identity at eye level.
  const [bx, bz, bw, bd] = item.booth;
  box(bx, 0, bz, bw, 2.85, bd, concrete, true);
  box(bx - .15, 2.77, bz - .22, bw + .3, .22, bd + .44, dark);
  box(bx - .035, 0, bz - .035, bw + .07, .27, bd + .07, foot);
  box(bx + .35, 1.20, bz + bd, bw - .7, .91, .032, voids);
  for (let offset = .33; offset < bw; offset += .81)
    box(bx + offset, 1.16, bz + bd + .02, .052, 1, .044, dark);
  box(bx + .20, 1.13, bz + bd + .018, bw - .4, .11, .22, siding);
  box(bx + .49, 2.17, bz + bd + .03, 1.65, .09, .1, light);
  sign('INSPECTION', bx + bw / 2, 2.52, bz + bd + .035, 2.85, '#d8e4dc', .37, true);

  // The existing driver route winds past the booth. These barriers are
  // modest waist-high islands, with exactly matching low-cover proxies.
  for (const [xx, zz, length] of item.dividers) {
    box(xx, 0, zz, length, .24, .62, foot, true);
    box(xx + .09, .24, zz + .095, length - .18, .54, .43, concrete, true);
    box(xx + .15, .78, zz + .15, length - .30, .08, .32, rust);
    for (let at = .35; at < length - .25; at += .85)
      box(xx + at, .51, zz + .535, .19, .15, .025, amber);
  }
}

export function dressPowerHall(item, { box, sign, light, beam, finishes }) {
  const { concrete, dark, foot, siding, rust, amber, voids } = finishes;
  const [x, z, width, depth] = item.rect;
  const east = x + width, south = z + depth;
  // Ribbed hall with a raised equipment roof and a distinct exhaust core.
  box(x - .25, 5.35, z - .25, width + .5, .30, depth + .5, dark);
  box(x + 3, 5.63, z + 5.3, width - 6, 1.5, 5, siding);
  box(x + 2.7, 7.04, z + 5, width - 5.4, .23, 5.6, dark);
  for (let tx = x + 4.2; tx < east - 3; tx += 2.2) {
    box(tx, 6.04, z + 10.3, 1.68, .66, .045, voids);
    box(tx, 6.02, z + 10.35, 1.68, .045, .06, dark);
  }
  for (const xStack of [x + 4.8, x + 6.2]) {
    box(xStack, 5.61, z + 2.35, .72, 5.1, .78, rust);
    box(xStack - .12, 10.59, z + 2.2, .96, .20, 1.02, dark);
    for (const y of [6.38, 8.06, 9.66]) box(xStack - .055, y, z + 2.28, .83, .13, .91, foot);
  }
  const entry = item.doors.find(door => door.wall === 'south');
  const half = entry.width / 2;
  for (const tx of [entry.at - half - .24, entry.at + half]) {
    box(tx, 0, south + .06, .24, 4.15, .27, concrete);
    box(tx, 0, south + .333, .24, .85, .024, amber);
  }
  box(entry.at - half - .55, 3.84, south + .02, entry.width + 1.1, .26, 1.25, dark);
  box(entry.at - half, 3.79, south + .72, entry.width, .05, .10, light);
  sign('POWER / 01', entry.at, 4.61, south + .143, 4.7, '#e3c38a', .57, true);

  // Closed service bays and corner piers articulate the long facade. The
  // shallow louver panels sit above head height; the middle opening stays clear.
  for (const fx of [x + 2.4, x + 6.5, east - 10.7, east - 6.6]) {
    box(fx, 2.54, south + .103, 3.25, 1.1, .15, dark);
    box(fx + .14, 2.67, south + .25, 2.97, .83, .05, voids);
    for (let y = 2.74; y < 3.47; y += .15) {
      box(fx + .18, y, south + .295, 2.89, .07, .076, siding);
    }
  }
  for (const fx of [x + .13, x + 10.6, east - 11, east - .53]) {
    box(fx, 0, south + .116, .4, 5.18, .18, dark);
    box(fx - .07, 0, south + .13, .54, .83, .32, foot);
  }
  for (const [start, end] of [[x, entry.at - half - .24], [entry.at + half + .24, east]]) {
    box(start, 0, south + .123, end - start, .43, .035, foot);
  }
  box(x + .13, 0, z + .124, width - .26, .76, .026, foot);
  box(x + .13, .77, z + .124, width - .26, .075, .032, amber);
  for (const tx of [x + 3, x + 12.3, x + 22.8]) {
    box(tx, .83, z + .12, .23, 3.97, .18, dark);
    box(tx + .08, 2.60, z + .26, .075, 2.13, .09, rust);
  }

  for (const tx of [x + 3.4, east - 3.6]) {
    box(tx, 4.44, z + .23, .38, .54, depth - .46, dark);
    box(tx + .40, 4.7, z + .23, .17, .22, depth - .46, rust);
  }
  for (const zz of [z + 2.45, z + 7.8, z + 13.8]) {
    box(x + .23, 4.78, zz, width - .46, .24, .18, dark);
    for (const tx of [x + 4.8, x + 11.5, x + 18.5, x + 25.2]) {
      box(tx, 4.58, zz + .06, 1.42, .086, .28, foot);
      box(tx + .08, 4.55, zz + .08, 1.26, .042, .22, light);
    }
    beam([x + .34, 3.75, zz], [x + 1.9, 4.72, zz], .115, dark);
    beam([east - .34, 3.75, zz], [east - 1.9, 4.72, zz], .115, dark);
  }
}

export function buildPowerEquipment(item, { box, sign, light, collider, finishes }) {
  const { dark, foot, siding, rust, amber, voids } = finishes;
  const [x, z, width, depth] = item.rect;
  const tall = item.kind === 'occluder';
  const height = tall ? 2.85 : 1.08;
  const face = z + depth;
  collider(x, z, width, depth, height);
  box(x, 0, z, width, .17, depth, foot);
  box(x + .055, .17, z + .055, width - .11, height - .25, depth - .205, siding);
  box(x, height - .105, z, width, .105, depth, dark);
  // Seams, hinges and controls turn the same collision footprint into a bank
  // of connected switchgear instead of an anonymous cover box.
  const panelWidth = (width - .2) / 4;
  for (let i = 0; i < 4; i++) {
    const px = x + .1 + i * panelWidth;
    box(px, .24, face - .155, panelWidth - .06, height - .42, .064, i === 0 ? rust : dark);
    box(px + .06, .31, face - .10, panelWidth - .18, height - .57, .044, siding);
    box(px + panelWidth - .25, .42, face - .061, .08, .20, .044, voids);
    box(px + .13, height - .38, face - .061, .15, .07, .044, i % 2 ? light : amber);
    if (!tall) continue;
    box(px + .25, .65, face - .062, panelWidth - .56, .75, .032, voids);
    for (let y = .71; y < 1.36; y += .115) {
      box(px + .27, y, face - .036, panelWidth - .60, .048, .035, foot);
    }
  }
  if (tall) sign('MAIN SWITCHGEAR', x + width / 2, height - .24, face + .018, 2.7, '#e1bc7c', .22, true);
}

export function buildPortGantry(item, { box, beam, finishes }) {
  const { dark, rust, amber, voids } = finishes;
  const { x, z, height, span } = item;
  const foot = 3.4, head = 1.42;
  // Framed silhouettes remain readable through fog without a dense skyline.
  for (const row of [z, z + 7.1]) {
    beam([x - foot, 0, row], [x - head, height - 3.2, row], .52, dark);
    beam([x + foot, 0, row], [x + head, height - 3.2, row], .52, dark);
    beam([x - foot + .7, 6, row], [x + head, height - 3.2, row], .25, rust);
  }
  box(x - 2.17, height - 3.4, z - .4, 4.34, .76, 8.02, rust);
  box(x - 2.4, height - 2.6, z + 2.9, 2.2, 2.03, 3.22, amber);
  box(x - 2.42, height - 2.25, z + 3.2, .045, 1.1, 2.6, voids);
  const start = x - 6;
  for (const zz of [z + 2.4, z + 4.7]) {
    box(start, height - .52, zz, span, .33, .26, dark);
    box(start, height + 1.28, zz, span, .31, .26, rust);
    for (let offset = 0; offset + 3 < span; offset += 3)
      beam([start + offset, height - .4, zz], [start + offset + 3, height + 1.4, zz], .17, rust);
  }
  box(x + span - 11, height - 10, z + 3.62, .065, 9.7, .065, dark);
  box(x + span - 11.43, height - 10.19, z + 3.35, .94, .25, .58, amber);
}
