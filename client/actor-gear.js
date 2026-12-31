import { MAX_PLAYERS } from './snapshot-codec.js';
import { ATTACHMENT_SLOTS, isKnownWeapon, WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';
import { standalonePreset } from './weapon-presets.js';

function record(value) {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Presets intern immutable builds per weapon. Share a visual key across
// players and lives, without holding on to a room or its messages.
const keys = new WeakMap();
function visual(weapon, parts, wire) {
  if (!isKnownWeapon(weapon) || !record(parts)) return null;
  const choices = WEAPON_ATTACHMENT_CHOICES[weapon];
  let custom = false;
  for (const slot of Object.getOwnPropertyNames(parts)) {
    // Canonical local builds include factory paint and an empty pistol
    // stock. Neither field is an attachment the host can request.
    if (!wire && slot === 'camo' && parts[slot] === 'factory') continue;
    if (!ATTACHMENT_SLOTS.includes(slot)) return null;
    const options = choices[slot];
    if (!wire && !options.length && parts[slot] === '') continue;
    const index = options.indexOf(parts[slot]);
    if (index < 0) return null;
    if (index > 0) custom = true;
  }
  if (wire && !custom) return null;
  const { build } = standalonePreset(weapon, parts);
  if (!keys.has(build)) keys.set(build, [weapon, ...ATTACHMENT_SLOTS.map(slot => build[slot])].join(':'));
  return { build, key: keys.get(build) };
}

export function actorGearKey(weapon, build = {}) {
  return visual(weapon, build, false)?.key ?? null;
}

const validID = id => Number.isInteger(id) && id > 0 && id <= 0xffffffff;
const rowID = row => record(row) && Object.hasOwn(row, 'id') ? row.id : null;

function readEntry(row) {
  if (Object.keys(row).length !== 4 || !['weapon', 'deaths', 'build'].every(k => Object.hasOwn(row, k))) return null;
  const { weapon, deaths } = row;
  if (!Number.isInteger(deaths) || deaths < 0 || deaths > 0xffff) return null;
  const model = visual(weapon, row.build, true);
  return model && Object.freeze({ weapon, deaths, ...model });
}

// null leaves the current roster alone. Without a seat the message replaces
// the roster, so the first message after a reconnect needs no prior state.
export function readActorGear(event, room, round, previous) {
  if (!record(event) || !['type', 'room', 'round', 'actors'].every(k => Object.hasOwn(event, k)) ||
      event.type !== 'actor-gear' || typeof room !== 'string' || !room || event.room !== room ||
      !Number.isSafeInteger(round) || round <= 0 || event.round !== round ||
      !Array.isArray(event.actors) || event.actors.length > MAX_PLAYERS) return null;
  const { actors } = event;
  if (Object.hasOwn(event, 'seat')) {
    const { seat } = event;
    if (!validID(seat) || actors.length > 1 || !(previous instanceof Map) || previous.size > MAX_PLAYERS) return null;
    // The host explicitly removes a single player's gear with an empty list.
    // A malformed replacement must never be interpreted as a removal.
    if (!actors.length) {
      const next = new Map(previous);
      next.delete(seat);
      return next;
    }
    if (rowID(actors[0]) !== seat || (previous.size === MAX_PLAYERS && !previous.has(seat))) return null;
    const entry = readEntry(actors[0]);
    return entry && new Map(previous).set(seat, entry);
  }
  const gear = new Map(), seen = new Set();
  for (const row of actors) {
    const id = rowID(row);
    if (!validID(id)) continue;
    // An ambiguous seat must fall back even if just one copy was valid.
    if (seen.has(id)) {
      gear.delete(id);
      continue;
    }
    seen.add(id);
    const entry = readEntry(row);
    if (entry) gear.set(id, entry);
  }
  return gear;
}
