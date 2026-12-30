import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES, WEAPON_BY_ID } from './weapon-catalog.js';
import { validateRifleGrip } from './first-person-grip.js';

// Eye-relief distances (adsDist) stop each optic's rear ocular ring 6.4-7.1 cm
// in front of vmCamera (near = 0.01 m) so the 3D scope never clips the camera
// near plane and matches the #m200-scope overlay aperture diameter at full ADS.
export const m200Sights = {
  m200prism: { line: [0, .1025, -.068], eye: [0, .1025, .126], adsDist: .172, rearZ: .0394, lensZ: .0370, lensR: .0118 },
  m200long: { line: [0, .1201, -.15], eye: [0, .1201, .23], adsDist: .360, rearZ: .1393, lensZ: .1348, lensR: .0146 },
};
export const m200FactorySight = { line: [0, .1113, -.13], eye: [0, .1113, .23], adsDist: .393, rearZ: .1987, lensZ: .1715, lensR: .0142 };

// GLB part names and measured sockets in metres, in the native gun's frame.
// The first catalog choice is always the factory part. It is also the fallback
// for a partial loadout, including a world model with no explicit attachments.
const rigs = {
  m200: {
    rootName: 'M200_Intervention', gunRootName: 'M200 Intervention',
    variantScenes: ['M200_attachments'], underbarrelPart: 'Bipod',
    sights: { m200scope: m200FactorySight, ...m200Sights },
    muzzleY: .04,
    muzzleEnds: { none: -.84, m200quiet: -.945, m200brake: -.86 },
    gripR: [.014, -.044, .13], gripL: [-.028, -.011, -.177],
    // The bolt-action clips are authored against the bare native receiver.
    shellBuild: { optic: 'irons', muzzle: 'none', underbarrel: 'none', magazine: 'std', stock: 'std', camo: 'factory' },
  },
  rpk: {
    rootName: 'RPK_74', gunRootName: 'RPK',
    variantScenes: ['RPK_attachments', 'RPK attachments'],
    underbarrelPart: 'Bipod',
    sights: {
      irons: { line: [0, .135, .155], eye: [0, .135, .265], adsDist: .110 },
      rpkprism: { line: [0, .148, -.012], eye: [0, .148, .163], adsDist: .175, portalZ: .025, portalR: .0218, reticle: 'prism' },
      rpkscope: { line: [0, .156, -.022], eye: [0, .156, .188], adsDist: .210, portalZ: .045, portalR: .0235, reticle: 'scope' },
    },
    muzzleY: .041,
    muzzleEnds: { none: -.977, rpkbrake: -.948, rpkquiet: -1.073 },
    gripR: [.014, -.044, .125], gripL: [-.024, 0, -.256],
  },
  acr: {
    rootName: 'ACR_68', gunRootName: 'ACR 6.8',
    variantScenes: ['ACR_attachments', 'ACR attachments'],
    sights: {
      irons: { line: [0, .135, .106], eye: [0, .135, .214], adsDist: .108 },
      acrreflex: { line: [0, .138, -.015], eye: [0, .138, .089], adsDist: .104, portalZ: .010, portalR: .0180, reticle: 'dot' },
      acrholo: { line: [0, .141, -.018], eye: [0, .141, .078], adsDist: .096, portalZ: .005, portalR: .0133, reticle: 'ring', openFrame: true },
      acrprism: { line: [0, .145, -.018], eye: [0, .145, .112], adsDist: .130, portalZ: .021, portalR: .0224, reticle: 'prism' },
    },
    muzzleY: .050,
    muzzleEnds: { none: -.742, acrbrake: -.752, acrquiet: -.860 },
    gripR: [.014, -.044, .125], gripL: [-.021, -.005, -.285],
  },
  vector: {
    rootName: 'KRISS_Vector', gunRootName: 'KRISS Vector .45',
    variantScenes: ['Vector_attachments', 'Vector attachments'],
    sights: {
      irons: { line: [0, .126, .098], eye: [0, .126, .206], adsDist: .108 },
      vecreflex: { line: [0, .125, -.020], eye: [0, .125, .066], adsDist: .086, portalZ: -.021, portalR: .0108, reticle: 'dot', openFrame: true },
      vecholo: { line: [0, .135, -.018], eye: [0, .135, .080], adsDist: .098, portalZ: .008, portalR: .0133, reticle: 'ring', openFrame: true },
    },
    muzzleY: .014,
    muzzleEnds: { none: -.412, veccomp: -.468, vecquiet: -.572 },
    gripR: [.014, -.036, .120], gripL: [-.027, -.037, -.162],
  },
  scar: {
    rootName: 'SCAR_H', gunRootName: 'FN SCAR-H',
    variantScenes: ['SCAR-H_attachments', 'SCAR-H attachments', 'SCAR_H_attachments'],
    sights: {
      irons: { line: [0, .136, .102], eye: [0, .136, .214], adsDist: .112 },
      scarholo: { line: [0, .141, -.020], eye: [0, .141, .078], adsDist: .098, portalZ: .003, portalR: .0133, reticle: 'ring', openFrame: true },
      scarprism: { line: [0, .146, -.024], eye: [0, .146, .140], adsDist: .164, portalZ: .052, portalR: .0244, reticle: 'prism' },
      scarscope: { line: [0, .152, -.026], eye: [0, .152, .166], adsDist: .192, portalZ: .074, portalR: .0244, reticle: 'scope' },
    },
    muzzleY: .052,
    muzzleEnds: { none: -.752, scarbrake: -.760, scarquiet: -.878 },
    gripR: [.014, -.044, .125], gripL: [-.022, -.004, -.295],
  },
  mk14: {
    rootName: 'MK14_EBR', gunRootName: 'Mk 14 EBR',
    variantScenes: ['Mk14_EBR_attachments', 'Mk14 EBR attachments'],
    sights: {
      irons: { line: [0, .125, .055], eye: [0, .125, .173], adsDist: .118 },
      mk14prism: { line: [0, .148, -.042], eye: [0, .148, .116], adsDist: .158, portalZ: .026, portalR: .0226, reticle: 'prism' },
      mk14scope: { line: [0, .156, -.052], eye: [0, .156, .190], adsDist: .242, portalZ: .101, portalR: .0254, reticle: 'scope' },
    },
    muzzleY: .054,
    muzzleEnds: { none: -.798, mk14brake: -.808, mk14quiet: -.928 },
    gripR: [.014, -.048, .125], gripL: [-.022, -.002, -.290],
  },
};

export function weaponRig({ id, model }, geometry = rigs[id], choices = WEAPON_ATTACHMENT_CHOICES[id]) {
  if (!geometry) throw Error('Missing weapon rig: ' + id);
  const underbarrelPart = geometry.underbarrelPart ?? 'Underbarrel';
  const slots = { Receiver: 'receiver', Optic: 'optic', Muzzle: 'muzzle', [underbarrelPart]: 'underbarrel', Magazine: 'magazine', Stock: 'stock' };
  const defaults = Object.fromEntries(ATTACHMENT_SLOTS.map(slot => [slot, choices[slot][0]]));
  defaults.camo = 'factory';
  return { ...geometry, id, action: model.action, underbarrelPart, slots, defaults, shellBuild: geometry.shellBuild ?? defaults };
}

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
