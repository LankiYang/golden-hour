import { isWeaponCamo } from './camo-catalog.js';
import { hydrateArmoury } from './startup-cache.js';
import { WEAPON_IDS } from './weapon-catalog.js';

const imageURL = value => typeof value === 'string' && /^data:image\/(png|webp);base64,/.test(value) ? value : '';

function saveData(doc) {
  const win = doc.defaultView;
  const connection = win?.navigator?.connection;
  return new URLSearchParams(win?.location?.search).get('lowdata') === '1' || connection?.saveData ||
    ['slow-2g', '2g', '3g'].includes(connection?.effectiveType);
}

// The lobby, gunsmith and report all borrow these images. Populate the maps
// in place so that an already mounted view can keep its original references.
export function createShellArt(runtime, { doc = document, lowData = saveData(doc), fetcher = fetch } = {}) {
  const flat = new Map(), cards = new Map(), swatches = runtime.swatches ?? new Map();
  async function load() {
    if (lowData) return false;
    const response = await fetcher(new URL('../assets/armoury.json', import.meta.url), {
      signal: AbortSignal.timeout(1500), priority: 'low',
    });
    if (!response.ok) return false;
    const pack = await response.json(), studio = {};
    if (pack.source !== doc.documentElement.dataset.bundle || !hydrateArmoury(studio, pack)) return false;
    for (const id of ['frag', ...WEAPON_IDS]) {
      const icon = studio.flat.get(id);
      if (imageURL(icon?.sil) && imageURL(icon?.line)) flat.set(id, icon);
      if (imageURL(studio.shaded[id])) cards.set(id, studio.shaded[id]);
    }
    // A single failed finish can use camoSwatch's procedural pattern.
    if (Array.isArray(pack.swatches)) await Promise.allSettled(pack.swatches.map(async ([id, url]) => {
      if (!isWeaponCamo(id) || !imageURL(url)) return;
      const image = doc.createElement('img');
      image.src = url;
      await image.decode();
      swatches.set(id, image);
    }));
    return true;
  }
  return {
    flat, swatches, ready: load().catch(() => false),
    sil: id => flat.get(id)?.sil ?? '',
    line: id => flat.get(id)?.line ?? '',
    card: id => cards.get(id) ?? '',
  };
}
