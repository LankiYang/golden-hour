import { createCanvas } from '@napi-rs/canvas';

export function dust2Sky(sunDirection) {
  const width = 2048, height = 1024;
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#496879');
  sky.addColorStop(.37, '#78999e');
  sky.addColorStop(.51, '#c6b99c');
  sky.addColorStop(.62, '#a68c65');
  sky.addColorStop(1, '#443a31');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  let state = 41823;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 95; i++) {
    const x = random() * width, y = 185 + random() * 315;
    const w = 28 + random() * 125, h = 5 + random() * 14;
    ctx.fillStyle = `rgba(245,238,220,${.025 + random() * .055})`;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const mesaLayer = (baseline, amplitude, color, phase) => {
    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(0, baseline);
    for (let x = 0; x <= width; x += 12) {
      const theta = x / width * Math.PI * 2;
      const broad = Math.sin(theta * 3 + phase) * amplitude * .56;
      const shelf = Math.sin(theta * 8 + phase * 1.7) * amplitude * .28;
      const ridge = Math.sin(theta * 17 + phase * 2.3) * amplitude * .12;
      const mesa = Math.max(0, Math.sin(theta * 5 + phase + .7)) * amplitude * .24;
      ctx.lineTo(x, baseline + broad + shelf + ridge - mesa);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  mesaLayer(555, 39, '#c4b18e', .9);
  mesaLayer(588, 50, '#a48e6c', 2.4);
  mesaLayer(630, 64, '#75634b', 4.1);

  const sun = sunDirection.clone().normalize();
  const longitude = Math.atan2(sun.z, sun.x);
  const px = ((longitude / (Math.PI * 2) + .5) * width + width) % width;
  const py = Math.acos(Math.max(-1, Math.min(1, sun.y))) / Math.PI * height;
  const glow = ctx.createRadialGradient(px, py, 3, px, py, 112);
  glow.addColorStop(0, 'rgba(255,242,208,.92)');
  glow.addColorStop(.12, 'rgba(255,225,174,.52)');
  glow.addColorStop(1, 'rgba(255,214,160,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(px - 112, py - 112, 224, 224);
  ctx.beginPath();
  ctx.arc(px, py, 12, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,245,216,.96)';
  ctx.fill();

  const haze = ctx.createLinearGradient(0, 480, 0, 690);
  haze.addColorStop(0, 'rgba(224,207,170,0)');
  haze.addColorStop(.52, 'rgba(224,207,170,.22)');
  haze.addColorStop(1, 'rgba(224,207,170,0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 480, width, 210);
  return canvas;
}
