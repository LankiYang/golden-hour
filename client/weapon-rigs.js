import { WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID } from './weapon-catalog.js';
import { validateRifleGrip } from './first-person-grip.js';
import { rigs, weaponRig } from './weapon-sockets.js';
export { weaponRig, m200Sights, m200FactorySight } from './weapon-sockets.js';

// Run as part of catalog generation, before a broken socket can ship to any
// of the three builders (first person, world and gunsmith).
export function validateWeaponRigs(catalog = WEAPON_BY_ID, attachments = WEAPON_ATTACHMENT_CHOICES, geometry = rigs) {
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  for (const weapon of Object.values(catalog)) {
    const { id, model } = weapon;
    if (!model) continue;
    const choices = attachments[id];
    validateRifleGrip(id, choices);
    if (model.action === 'overlay' && model.shell === null) continue;
    const shell = catalog[model.shell];
    if (!shell || shell.model?.shell || !['rifle', 'm200'].includes(model.action))
      throw Error('Invalid animation shell or action: ' + id);
    const rig = weaponRig(weapon, geometry[id], choices);
    if (!rig.rootName || !rig.gunRootName || !rig.variantScenes.length ||
        !Number.isFinite(rig.muzzleY) || !vector(rig.gripR) || !vector(rig.gripL))
      throw Error('Invalid weapon rig: ' + id);
    for (const optic of choices.optic) {
      const sight = rig.sights[optic];
      if (!vector(sight?.line) || !vector(sight?.eye) || !(sight.adsDist > 0 && Number.isFinite(sight.adsDist)))
        throw Error('Missing or invalid optic socket: ' + id + '/' + optic);
    }
    for (const muzzle of choices.muzzle) {
      if (!Number.isFinite(rig.muzzleEnds[muzzle])) throw Error('Missing muzzle socket: ' + id + '/' + muzzle);
    }
  }
}
