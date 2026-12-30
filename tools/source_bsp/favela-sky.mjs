// Warm sea haze, high cirrus and a broken low cloud bank. Evaluate noise
// on the cloud plane in world coordinates so the panorama wraps seamlessly.
import { createCanvas } from '@napi-rs/canvas';

const mix = (a, b, x) => a + (b - a) * x;
function ramp(a, b, t) {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = ramp(0, 1, x - ix), fy = ramp(0, 1, y - iy);
  function at(x, y) {
    let n = Math.imul(x, 97755331) ^ Math.imul(y, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  return mix(mix(at(ix, iy), at(ix+1, iy), fx), mix(at(ix, iy+1), at(ix+1, iy+1), fx), fy);
}

function cloud(x, z) {
  let density = 0, amount = .43;
  for (let i = 0; i < 7; i++) {
    density += noise(x, z) * amount;
    const next = x * 1.79 - z * .94;
    z = x * .94 + z * 1.79 + 7;
    x = next + 12;
    amount *= .57;
  }
  return density;
}

export function favelaSky() {
  const width = 2048, height = width / 2;
  const sky = createCanvas(width, height), ctx = sky.getContext('2d');
  const image = ctx.createImageData(width, height);
  const horizon = [149, 171, 173], zenith = [91, 145, 172], mist = [219, 234, 235];
  for (let row = 0; row < height; row++) {
    const angle = Math.PI * (row / height - .5);
    const h = -Math.sin(angle), scale = Math.cos(angle) / (.13 + Math.max(h, 0));
    const haze = ramp(-.04, .37, h), depth = ramp(0, .83, h) ** .52;
    for (let col = 0; col < width; col++) {
      const t = 2 * Math.PI * col / width;
      const x = Math.cos(t), z = Math.sin(t);
      const drift = noise(x * scale * .56, z * scale * .6);
      const band = h > -.04 ? cloud(x * scale * .94 + 4, z * scale * 1.64 + drift * 1.5) : 0;
      const cover = .72 * ramp(.24, .80, band) * haze;
      const glow = (1 - depth) * (5 + 27 * drift + 8 * haze);
      for (let c = 0; c < 3; c++) {
        const air = mix(horizon[c], zenith[c], depth);
        image.data[4 * (row * width + col) + c] = mix(air, mist[c], cover) + glow * (1 - .33*c);
      }
      image.data[4 * (row * width + col) + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  // Keep distant silhouettes well below the playable roofs. No extra draw
  // calls, parallax or shadow casters for this remote scenery.
  for (const [seed, color] of [[35, '#a6b5b5'], [87, '#96a9a9']]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let col = 0; col <= width; col++) {
      const t = col * Math.PI * 2 / width;
      const v = cloud(Math.cos(t) * 3 + seed, Math.sin(t) * 3);
      ctx.lineTo(col, height * (.514 + (seed - 35) * .00038 - v * .095));
    }
    ctx.lineTo(width, height);
    ctx.fill();
  }
  return sky;
}
