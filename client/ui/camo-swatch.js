import { isWeaponCamo } from '../camo-catalog.js';

// Low-data startup can skip the armoury. Keep a small recognisable pattern
// for each finish without creating weapon textures or waiting for a download.
export function paint(id, x, y) {
  switch (id) {
    case 'dune': return 0x80735d;
    case 'timberline': {
      const foliage = Math.sin(x * .21 + Math.sin(y * .25)) + Math.sin(y * .17 + x * .08);
      const net = Math.cos(x * 1.6) + Math.cos(y * 1.6);
      if (y > 40 + .15 * x && Math.abs(net) < .4) return 0x686044;
      return foliage > .8 ? 0x827754 : foliage < -.7 ? 0x343b29 : 0x50583a;
    }
    case 'fracture': {
      const u = x + .42 * y, v = y - .32 * x;
      if (u % 17 < (v + 24) % 12) return 0x444b59;
      return (u + v) % 26 < 5 ? 0x282d38 : 0x788391;
    }
    case 'tigerstripe': {
      const stripe = Math.sin(y * .46 - x * .14 + .3 * Math.sin(x * .3)) + .76 * Math.sin(y * .22 + x * .14)
        + .24 * Math.sin(y * 2.8 + x * .2);
      return stripe > .35 ? 0x202021 : stripe < -1 ? 0x847653 : 0x495136;
    }
    case 'topo':
    case 'damascus': {
      const contours = Math.sin(x * .15 + .6 * Math.cos(y * .27)) + Math.cos(y * .13 + x * .06);
      if (id === 'topo') return Math.cos(7 * contours) > .9 ? 0xad4b23 : 0x252528;
      return Math.sin(10 * contours + y * .54) > 0 ? 0xa29c94 : 0x5f5958;
    }
    case 'carbon':
      return (x >> 2 ^ y >> 2) & 1 ? (x % 4 < 1 ? 0x212122 : 0x363638)
        : (y % 4 < 1 ? 0x252526 : 0x2f2f31);
    case 'gold': {
      const radius = Math.hypot(x - 32, y - 32);
      const rays = Math.cos(18 * Math.atan2(y - 32, x - 32));
      if (radius > 13) return Math.sin(radius * 1.9 + 3 * rays) > 0 ? 0x73521a : 0xb68830;
      return radius < 4 || radius < 9 + 2 * rays ? 0xcca445 : 0x815415;
    }
    case 'obsidian': {
      const crack = Math.sin(x * .24 + Math.cos(y * .18)) + .96 * Math.cos(y * .23 - x * .05);
      return Math.abs(crack) < .075 ? 0xed4b21 : crack > 0 ? 0x19191d : 0x403d3d;
    }
    default: return 0x1e1e22;
  }
}

function drawFallback(ctx, id, size) {
  const image = ctx.createImageData(size, size);
  const pixels = image.data;
  for (let row = 0, i = 0; row < size; row++) {
    for (let col = 0; col < size; col++, i += 4) {
      // Match the rounded, bevelled inset of the baked swatches at 64px.
      const x = (col + .5) * 64 / size, y = (row + .5) * 64 / size;
      const dx = Math.abs(x - 32) - 22, dy = Math.abs(y - 32) - 22;
      const edge = 6 - Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
      if (edge <= 0) continue;
      const light = (dx > dy ? 32 - x : 32 - y) * Math.max(0, 1 - edge / 3);
      const rgb = paint(id, x, y);
      pixels[i] = (rgb >> 16) + light;
      pixels[i + 1] = (rgb >> 8 & 255) + light;
      pixels[i + 2] = (rgb & 255) + light;
      pixels[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

// Each report row owns its canvas. The optional decoded armoury bitmaps
// belong to the menu and remain available for other rows and future games.
export function camoSwatch(doc, camoId, size = 64, swatches) {
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = Number.isInteger(size) && size > 0 ? Math.min(size, 128) : 64;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return canvas;
  const id = isWeaponCamo(camoId) ? camoId : 'factory';
  const source = swatches?.get(id);
  if (source?.width && source.height) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  } else drawFallback(ctx, id, canvas.width);
  return canvas;
}
