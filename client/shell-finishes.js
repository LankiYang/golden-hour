import { isWeaponCamo } from './camo-catalog.js';
import { paint } from './ui/camo-swatch.js';
import { decodeStartupPack } from './startup-pack.js';

// The pack contains the four field paints. Prestige finishes and offline
// fallbacks use the same pattern as the armoury, without its bevel or border.
// Keep CPU pixels only. Each view owns the lifetime of its GPU textures.
function finish(id) {
  const size = 256, gold = id === 'gold', ember = id === 'obsidian';
  const image = pixels(size), orm = pixels(size), emissive = ember ? pixels(size) : undefined;
  const steel = id === 'damascus';
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i += 4) {
    const rgb = paint(id, x * 64 / size, y * 64 / size);
    const r = rgb >> 16, g = rgb >> 8 & 255, b = rgb & 255;
    image.data[i] = r;
    image.data[i + 1] = g;
    image.data[i + 2] = b;
    image.data[i + 3] = 255;
    orm.data[i] = orm.data[i + 3] = 255;
    orm.data[i + 1] = gold || steel ? 108 - (r >> 2) : ember ? 75 : id === 'carbon' ? 95 : 168;
    orm.data[i + 2] = gold || steel ? 222 : ember ? 150 : 48;
    if (ember && r > 150) {
      emissive.data[i] = 130;
      emissive.data[i + 1] = 28;
      emissive.data[i + 2] = 6;
      emissive.data[i + 3] = 255;
    }
  }
  return { image, orm, emissive, repeat: id === 'carbon' ? 9 : 3 };
}
function pixels(size) {
  return { width: size, height: size, data: new Uint8Array(size * size * 4) };
}

const fieldPaints = new Set(['dune', 'timberline', 'fracture', 'tigerstripe']);

export function createShellFinishes({ fetcher = fetch, waitMs = 350 } = {}) {
  const cache = new Map(), controller = new AbortController();
  let pending;
  async function load() {
    const response = await fetcher(new URL('../assets/startup-pack.bin', import.meta.url), {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]), priority: 'low',
    });
    if (!response.ok) return;
    const bytes = await response.arrayBuffer();
    if (controller.signal.aborted) return;
    const { camos } = await decodeStartupPack(bytes, null, { camoPacksOnly: true });
    for (const [id, pack] of Object.entries(camos.packs)) {
      pack.normalMap?.image?.close?.();
      const image = pack.map?.image, orm = pack.orm?.image;
      if (controller.signal.aborted || !fieldPaints.has(id) || !image || !orm || !(pack.tile > 0)) {
        image?.close?.();
        orm?.close?.();
      } else cache.set(id, { image, orm, repeat: 1 / pack.tile });
    }
  }
  // Give the selected paint a chance to load alongside its first gun. All
  // views share one deadline, even if a slow CDN sends the pack much later.
  function prepare(id) {
    if (controller.signal.aborted || !fieldPaints.has(id) || cache.has(id) ||
        typeof globalThis.createImageBitmap !== 'function') return;
    if (!pending) {
      let timer;
      pending = Promise.race([
        load().catch(() => {}),
        new Promise(resolve => { timer = setTimeout(resolve, waitMs); }),
      ]).finally(() => clearTimeout(timer));
    }
    return pending;
  }
  function get(id) {
    if (controller.signal.aborted || !isWeaponCamo(id) || id === 'factory') return;
    if (!cache.has(id)) {
      prepare(id);
      cache.set(id, finish(id));
    }
    return cache.get(id);
  }
  function dispose() {
    controller.abort();
    for (const { image, orm } of cache.values()) { image.close?.(); orm.close?.(); }
    cache.clear();
  }
  return { prepare, get, dispose };
}
