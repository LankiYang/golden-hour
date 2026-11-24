import { createCanvas } from '@napi-rs/canvas';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function createDust2Dressing(T, scene, finishes) {
  const batches = new Map();
  const wallMaterials = {
    base: finishes.concrete.clone(),
    a: finishes.concrete.clone(),
    b: finishes.concrete.clone(),
    mid: finishes.concrete.clone(),
    spawn: finishes.concrete.clone(),
  };
  wallMaterials.base.name = 'dust-stucco-main';
  wallMaterials.base.color.setHex(0xc9b99c);
  wallMaterials.a.name = 'dust-stucco-a-site';
  wallMaterials.a.color.setHex(0xd0bd98);
  wallMaterials.b.name = 'dust-stucco-b-site';
  wallMaterials.b.color.setHex(0xc3a183);
  wallMaterials.mid.name = 'dust-stucco-mid';
  wallMaterials.mid.color.setHex(0xb9b19c);
  wallMaterials.spawn.name = 'dust-stucco-spawn';
  wallMaterials.spawn.color.setHex(0xd0c29f);

  let seed = 6317;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const stuccoMap = (base, variant) => {
    const canvas = createCanvas(512, 512), ctx = canvas.getContext('2d');
    const color = `#${base.toString(16).padStart(6, '0')}`;
    const wash = ctx.createLinearGradient(0, 0, 82, 512);
    wash.addColorStop(0, '#f0dfbd'); wash.addColorStop(.42, color); wash.addColorStop(1, '#74634d');
    ctx.fillStyle = wash; ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = 'rgba(236,220,185,.17)';
      const x = random() * 560 - 24, y = 30 + random() * 420;
      ctx.beginPath(); ctx.roundRect(x, y, 18 + random() * 68, 14 + random() * 52, 3 + random() * 8); ctx.fill();
    }
    for (let i = 0; i < 4600; i++) {
      const warm = random() > .45;
      ctx.fillStyle = warm ? `rgba(255,239,204,${.025 + random() * .09})` : `rgba(49,39,28,${.025 + random() * .07})`;
      const size = .5 + random() * 3.2;
      ctx.fillRect(random() * 512, random() * 512, size, size * (.4 + random()));
    }
    for (let y = 110; y < 500; y += 128) {
      ctx.fillStyle = 'rgba(68,54,39,.13)'; ctx.fillRect(0, y, 512, 2);
      ctx.fillStyle = 'rgba(255,236,203,.12)'; ctx.fillRect(0, y + 3, 512, 2);
    }
    for (let i = 0; i < 18; i++) {
      const x = random() * 512, y = 40 + random() * 390;
      ctx.strokeStyle = i % 3 === variant % 3 ? 'rgba(91,63,43,.20)' : 'rgba(249,232,197,.15)';
      ctx.lineWidth = .6 + random() * 1.4; ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x + (random() - .5) * 14, y + 8 + random() * 29); ctx.stroke();
    }
    const foot = ctx.createLinearGradient(0, 390, 0, 512);
    foot.addColorStop(0, 'rgba(53,43,32,0)'); foot.addColorStop(1, 'rgba(47,38,29,.35)');
    ctx.fillStyle = foot; ctx.fillRect(0, 390, 512, 122);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace; map.wrapS = map.wrapT = T.RepeatWrapping;
    map.userData.mimeType = 'image/jpeg';
    return map;
  };
  for (const [index, [key, color]] of [
    ['base', 0xc9b99c], ['a', 0xd0bd98], ['b', 0xc3a183], ['mid', 0xb9b19c], ['spawn', 0xd0c29f],
  ].entries()) {
    wallMaterials[key].color.setHex(0xffffff);
    wallMaterials[key].map = stuccoMap(color, index);
    wallMaterials[key].roughness = .96;
  }

  const glass = new T.MeshStandardMaterial({ color: 0x607d80, roughness: .34, metalness: .12, emissive: 0x17282a, emissiveIntensity: .22 });
  glass.name = 'dust-window-glass';
  const litGlass = new T.MeshStandardMaterial({ color: 0xa98f68, roughness: .42, emissive: 0x86643b, emissiveIntensity: .42 });
  litGlass.name = 'dust-window-lit-interior';
  const recess = new T.MeshStandardMaterial({ color: 0x26353a, roughness: .88, metalness: .05 });
  recess.name = 'dust-window-recess';
  const masonry = finishes.siding.clone();
  masonry.name = 'dust-window-frame';
  masonry.color.setHex(0xe0cba5);
  const rust = finishes.rust.clone();
  rust.name = 'dust-facade-rust';
  const trim = finishes.dark.clone();
  trim.name = 'dust-facade-trim';

  const zoneAt = (x, z) => {
    if (x < -24 && z < -57) return 'b';
    if (x > 17 && z < -57) return 'a';
    if (z > 8 && x > -35 && x < 5) return 'spawn';
    if (z < -46 && x > -9 && x < 16) return 'mid';
    if (z < -27 && z > -49) return 'mid';
    return 'base';
  };
  const wallMaterialAt = (x, z) => wallMaterials[zoneAt(x, z)];
  const addBatch = (geometry, material) => {
    if (!batches.has(material)) batches.set(material, []);
    batches.get(material).push(geometry);
  };
  const wallBox = (a, b, t, y, side, width, height, depth, material) => {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const angle = -Math.atan2(dz, dx);
    const normalX = Math.sin(angle), normalZ = Math.cos(angle);
    const geometry = new T.BoxGeometry(width, height, depth);
    geometry.applyMatrix4(new T.Matrix4().compose(
      new T.Vector3(a[0] + dx * t + normalX * side, y, a[1] + dz * t + normalZ * side),
      new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), angle),
      new T.Vector3(1, 1, 1),
    ));
    addBatch(geometry, material);
  };
  const decorateWall = (a, b, baseY, height) => {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 2.4) return;
    const x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2;
    const zone = zoneAt(x, z);
    const sides = [-.235, .235];

    for (const side of sides) {
      wallBox(a, b, .5, baseY + .24, side, length - .1, .18, .11, trim);
      wallBox(a, b, .5, baseY + .39, side, length - .12, .07, .12, masonry);
      if (height > 3.65) {
        wallBox(a, b, .5, baseY + height - .29, side, length - .08, .17, .12, masonry);
        wallBox(a, b, .5, baseY + height - .43, side, length - .12, .055, .13, trim);
      }
    }
    if (length < 4.2 || height < 3.55) return;

    // Stone piers give the long blank walls a human scale and break their silhouette.
    const pierCount = Math.max(1, Math.min(3, Math.floor(length / 8.4)));
    for (const side of sides) {
      for (let i = 1; i <= pierCount; i++) {
        const t = i / (pierCount + 1);
        const pierHeight = Math.min(height - .75, 2.62);
        wallBox(a, b, t, baseY + pierHeight / 2, side, .18, pierHeight, .11, masonry);
        wallBox(a, b, t, baseY + .31, side * 1.17, .34, .15, .16, trim);
        wallBox(a, b, t, baseY + pierHeight + .025, side * 1.17, .35, .12, .15, masonry);
      }

      const windowCount = Math.max(1, Math.min(3, pierCount + 1));
      for (let i = 0; i < windowCount; i++) {
        const t = (i + .5) / windowCount;
        const paneWidth = Math.min(1.62, length / windowCount * .34);
        const paneHeight = 1.12;
        const windowY = baseY + Math.min(height - 1.2, zone === 'spawn' ? 2.08 : 2.18);
        const frameSide = side * 1.22;
        wallBox(a, b, t, windowY, side * 1.04, paneWidth + .24, paneHeight + .24, .13, recess);
        wallBox(a, b, t, windowY, side * 1.44, paneWidth, paneHeight, .055, i % 3 === 0 ? litGlass : glass);
        wallBox(a, b, t, windowY - paneHeight / 2 - .075, frameSide, paneWidth + .28, .13, .17, masonry);
        wallBox(a, b, t, windowY + paneHeight / 2 + .075, frameSide, paneWidth + .3, .14, .19, masonry);
        wallBox(a, b, t - paneWidth / length / 2, windowY, frameSide, .13, paneHeight + .18, .17, masonry);
        wallBox(a, b, t + paneWidth / length / 2, windowY, frameSide, .13, paneHeight + .18, .17, masonry);
        wallBox(a, b, t, windowY, side * 1.51, .045, paneHeight, .045, trim);
        if (zone === 'b' || zone === 'spawn') {
          for (let slat = 0; slat < 4; slat++)
            wallBox(a, b, t, windowY - .31 + slat * .20, side * 1.55, paneWidth - .1, .035, .05, trim);
        }
        wallBox(a, b, t, windowY + paneHeight / 2 + .20, side * 1.54, paneWidth + .56, .08, .32, trim);
        wallBox(a, b, t, baseY + .92, side * 1.38, .32, .22, .10, i % 2 ? rust : masonry);
      }

      // Deep service doors add a human-scale break to longer facades. Keep
      // their frequency low and the recess flush so combat lanes stay clear.
      const doorSeed = Math.abs(Math.round(x * 19 + z * 31 + length * 7));
      if (length > 8 && height > 3.7 && doorSeed % 3 === 0) {
        const t = .5;
        const doorWidth = 1.58, doorHeight = 2.34;
        const doorY = baseY + doorHeight / 2 + .12;
        const face = side * 1.42;
        wallBox(a, b, t, doorY, side * 1.08, doorWidth + .26, doorHeight + .24, .12, recess);
        wallBox(a, b, t, doorY, face, doorWidth, doorHeight, .055, zone === 'b' ? trim : litGlass);
        wallBox(a, b, t, baseY + .20, face * 1.08, doorWidth + .32, .12, .22, trim);
        wallBox(a, b, t, baseY + doorHeight + .20, face * 1.08, doorWidth + .34, .14, .24, masonry);
        wallBox(a, b, t - doorWidth / length / 2, doorY, face * 1.08, .14, doorHeight, .22, masonry);
        wallBox(a, b, t + doorWidth / length / 2, doorY, face * 1.08, .14, doorHeight, .22, masonry);
        wallBox(a, b, t + .28 / length, doorY, face * 1.13, .045, doorHeight - .1, .05, trim);
      }
    }

    // A thin sandstone coping reads as a roof edge without blocking the route below.
    wallBox(a, b, .5, baseY + height + .035, 0, length + .18, .16, .55, trim);
    wallBox(a, b, .5, baseY + height + .125, 0, length + .10, .055, .61, masonry);
  };
  const signMaterial = (label, accent) => {
    const canvas = createCanvas(512, 132), ctx = canvas.getContext('2d');
    ctx.fillStyle = '#263638'; ctx.fillRect(0, 0, 512, 132);
    ctx.fillStyle = accent; ctx.fillRect(0, 0, 14, 132);
    ctx.strokeStyle = '#ddc894'; ctx.lineWidth = 5; ctx.strokeRect(18, 10, 482, 112);
    ctx.fillStyle = '#f0dfb6'; ctx.font = 'bold 51px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, 265, 68, 450);
    const map = new T.CanvasTexture(canvas); map.colorSpace = T.SRGBColorSpace;
    const material = new T.MeshStandardMaterial({ color: 0xffffff, map, roughness: .62, side: T.DoubleSide });
    material.name = `dust-route-sign-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    return material;
  };
  const sign = (label, x, y, z, yaw, accent = '#bd7048') => {
    const panel = new T.Mesh(new T.PlaneGeometry(2.9, .75), signMaterial(label, accent));
    panel.name = `dust-route-sign-${label}`;
    panel.position.set(x + Math.sin(yaw) * .07, y, z + Math.cos(yaw) * .07);
    panel.rotation.y = yaw; panel.castShadow = false; scene.add(panel);
    const backing = new T.Mesh(new T.BoxGeometry(3.03, .84, .12), trim);
    backing.name = `dust-sign-backing-${label}`;
    backing.position.set(x, y, z); backing.rotation.y = yaw; scene.add(backing);
  };
  const flush = () => {
    for (const [material, geometries] of batches) {
      if (!geometries.length) continue;
      const geometry = mergeGeometries(geometries, false);
      const mesh = new T.Mesh(geometry, material);
      mesh.name = `dust2-facade-${material.name}`;
      mesh.castShadow = true; mesh.receiveShadow = true; scene.add(mesh);
    }
    batches.clear();
  };

  return { wallMaterialAt, decorateWall, sign, flush };
}
