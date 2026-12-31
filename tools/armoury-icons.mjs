import { isDeepStrictEqual } from 'node:util';
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES, WEAPON_IDS } from '../client/weapon-catalog.js';

// The independent menu uses the plain ID. The compatibility menu can
// request the same image using a serialized factory loadout.
export function factoryIconKey(id) {
  const choices = WEAPON_ATTACHMENT_CHOICES[id];
  if (!choices || !WEAPON_IDS.includes(id)) throw Error('Unknown weapon icon: ' + id);
  return [id, ATTACHMENT_SLOTS.map(slot => choices[slot]?.[0] || '-').join('.'), 'factory'].join('|');
}

export const isArmouryImage = value => typeof value === 'string' && /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
const repair = '. Rebuild the affected models with tools/bake-weapon-icons.mjs';

function readIcons(pack) {
  if (pack?.schema !== 1 || !Array.isArray(pack.flat) || !Array.isArray(pack.cards) || !pack.shaded)
    throw Error('Invalid armoury atlas');
  const flat = new Map(pack.flat), cards = new Map(pack.cards);
  if (flat.size !== pack.flat.length || cards.size !== pack.cards.length)
    throw Error('Duplicate armoury key');
  return { flat, cards };
}

function checkEntry(id, icon, shaded) {
  if (icon?.id !== id || !Number.isFinite(icon.aspect) || icon.aspect <= 0 ||
      !isArmouryImage(icon.sil) || !isArmouryImage(icon.line) || !isArmouryImage(shaded))
    throw Error('Missing artwork for ' + id + repair);
}

export function syncFactoryIcons(pack) {
  const { flat, cards } = readIcons(pack);
  for (const id of WEAPON_IDS) {
    // The historical migration can run before a newly added model has
    // been baked. Leave it absent so the icon baker can detect it.
    if (!flat.has(id) && !pack.shaded[id]) continue;
    const key = factoryIconKey(id);
    checkEntry(id, flat.get(id), pack.shaded[id]);
    flat.set(key, flat.get(id));
    cards.set(key, pack.shaded[id]);
  }
  return { ...pack, flat: [...flat], cards: [...cards] };
}

// The compatibility studio still bakes grenades and swatches. Preserve
// factory artwork from the actual models across an unrelated studio bake.
export function mergeStudioIcons(studio, previous) {
  const { flat } = readIcons(studio);
  const shaded = { ...studio.shaded };
  const prior = new Map(previous?.flat);
  for (const id of WEAPON_IDS) {
    if (!prior.has(id) || !previous.shaded?.[id]) continue;
    flat.set(id, prior.get(id));
    shaded[id] = previous.shaded[id];
  }
  return syncFactoryIcons({ ...studio, flat: [...flat], shaded });
}

// A source hash alone cannot detect an arsenal in which five different
// firearms accidentally contain the very same carbine thumbnail.
export function verifyWeaponIcons(pack, { aliases = true } = {}) {
  const { flat, cards } = readIcons(pack);
  const owners = { sil: new Map(), line: new Map(), shaded: new Map() };
  for (const id of ['frag', ...WEAPON_IDS]) {
    const icon = flat.get(id), shaded = pack.shaded[id];
    checkEntry(id, icon, shaded);
    for (const [type, seen] of Object.entries(owners)) {
      const url = type === 'shaded' ? shaded : icon[type];
      if (seen.has(url)) throw Error('Duplicate ' + type + ' artwork for ' + seen.get(url) + ' and ' + id + repair);
      seen.set(url, id);
    }
    if (aliases && id !== 'frag') {
      const key = factoryIconKey(id);
      if (!isDeepStrictEqual(flat.get(key), icon) || cards.get(key) !== shaded)
        throw Error('Stale factory preview for ' + id + repair);
    }
  }
}
