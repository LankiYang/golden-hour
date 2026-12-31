import { ATTACHMENT_SLOTS, EXTENDED_WEAPON_IDS, WEAPON_BY_ID } from './weapon-catalog.js';

const buildFields = new Set(Object.values(WEAPON_BY_ID).map(w => w.build?.field).filter(Boolean));

// Both network clients send only attachment IDs. The lobby owns the paint,
// unlocks and save data, while the host computes every weapon statistic.
export function attachmentIDs(saved) {
  if (!saved) return;
  const ids = {};
  for (const slot of ATTACHMENT_SLOTS) {
    if (typeof saved[slot] === 'string' && saved[slot]) ids[slot] = saved[slot];
  }
  return ids;
}

export function joinBuildFields(runtime, primary) {
  const field = WEAPON_BY_ID[primary]?.build?.field;
  const fields = {};
  if (field && field !== 'weaponBuilds') fields[field] = attachmentIDs(runtime?.weaponBuild(primary));
  const extended = {};
  for (const id of EXTENDED_WEAPON_IDS) {
    const value = attachmentIDs(runtime?.weaponBuild(id));
    if (value) extended[id] = value;
  }
  if (Object.keys(extended).length) fields.weaponBuilds = extended;
  return fields;
}

// A welcome starts a new baseline. Older loadout events may replace only
// one weapon, leaving the other channels and unmentioned weapons intact.
export function appliedBuildFields(previous, event) {
  const fields = event.type === 'welcome' ? {} : { ...previous };
  for (const field of buildFields) {
    if (!Object.hasOwn(event, field)) continue;
    fields[field] = field === 'weaponBuilds' && event[field]
      ? { ...fields[field], ...event[field] } : event[field];
  }
  return fields;
}

export function appliedBuild(fields, id) {
  const field = WEAPON_BY_ID[id]?.build?.field;
  return field === 'weaponBuilds' ? fields?.weaponBuilds?.[id] : fields?.[field];
}
