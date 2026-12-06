// High-detail photo-referenced Bushmaster / Remington ACR 6.8 & 12 independently sculpted attachments.
// Referenced directly against real-steel FDE ACR profile (scratch/weapon-refs/ref-acr.jpg):
//   - Two-tier molded Coyote FDE handguard with curved front handstop hook, oblong vent windows & front mini-rails
//   - Sculpted monolithic FDE upper with pivot-pin collar boss, forward folding charging handle & brass deflector
//   - Ergonomic polymer lower with raised beveled magwell, stippled finger index pad, arched MOE trigger guard & contoured grip
//   - Bushmaster Masada L-shaped folding telescoping stock with notched neck, arched cheek riser & angled toe cutout
//   - 12 100% independently sculpted real-steel attachments (Aimpoint T-2 on Scalarworks, EOTech EXPS3, Trijicon ACOG TA31,
//     Lantac Dragon brake, AAC M4-2000 51T suppressor, Magpul RVG, Magpul AFG-2, 30rd PMAG M3, 45rd Casket Mag,
//     Ranger Pull-Loop Speed Mag, Masada L-Stock, Skeleton Alloy-Truss PDW Stock).

import { MeshStandardMaterial, Vector2 } from 'three';
import {
  createSurfaceTextures, createMarkingTexture, createCommonMaterials, createWeaponBuilder,
} from './weapon-source/weapon-kit.mjs';

const tex = createSurfaceTextures(0xac6802);
const common = createCommonMaterials(tex);

// Authentic Remington / Bushmaster ACR Multi-Shade Coyote FDE Palette
const fdeUpper = new MeshStandardMaterial({
  name: 'ACR anodized FDE upper', color: 0x93754a, metalness: 0.48, roughness: 0.40,
  normalMap: tex.anodizedNormal, normalScale: new Vector2(0.24, 0.24), vertexColors: true,
});
const fdePolymer = new MeshStandardMaterial({
  name: 'ACR coyote polymer', color: 0x9f8054, metalness: 0.06, roughness: 0.65,
  normalMap: tex.polymerNormal, normalScale: new Vector2(0.34, 0.34), vertexColors: true,
});
const fdeDark = new MeshStandardMaterial({
  name: 'ACR FDE dark trim', color: 0x765c3b, metalness: 0.14, roughness: 0.62,
  normalMap: tex.polymerNormal, normalScale: new Vector2(0.28, 0.28), vertexColors: true,
});
const fdeGrip = new MeshStandardMaterial({
  name: 'ACR FDE stippled grip', color: 0x92734b, metalness: 0.05, roughness: 0.74,
  normalMap: tex.gripNormal, normalScale: new Vector2(0.68, 0.68), vertexColors: true,
});

function makeAcrMarkingMat(side) {
  const map = createMarkingTexture(512, 96, (ctx) => {
    ctx.fillStyle = 'rgba(38, 30, 20, 0.88)';
    if (side === 'left') {
      ctx.font = 'bold 40px monospace';
      ctx.fillText('ACR  6.8 SPC', 24, 46);
      ctx.font = 'bold 22px monospace';
      ctx.fillStyle = 'rgba(54, 42, 28, 0.84)';
      ctx.fillText('REMINGTON DEFENSE · MULTI-CAL', 24, 80);
    } else {
      ctx.font = 'bold 34px monospace';
      ctx.fillText('ACR-E · SN 68-0419', 24, 46);
      ctx.font = 'bold 22px monospace';
      ctx.fillText('SAFE   SEMI   AUTO', 24, 80);
    }
  });
  return new MeshStandardMaterial({
    name: `ACR markings ${side}`, map, transparent: true, alphaTest: 0.05,
    roughness: 0.52, metalness: 0.20, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  });
}
const markL = makeAcrMarkingMat('left');
const markR = makeAcrMarkingMat('right');

const b = createWeaponBuilder({
  rootName: 'ACR_68',
  factorySceneName: 'ACR factory',
  attachmentSceneName: 'ACR attachments',
  partNames: ['Receiver', 'Barrel', 'Handguard', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Underbarrel'],
  metalMaterials: [fdeUpper, common.parkerized, common.gunmetal],
  polymerMaterials: [fdePolymer, fdeDark, fdeGrip, common.polymer, common.gripPolymer],
});

const {
  parkerized, gunmetal, brushedSteel, dark, polymer, gripPolymer,
  rubber, brass, glass, smokedGlass, reticle, sightWhite,
} = common;
const BORE_Y = 0.050;
const RAIL_Y = 0.095;

// =========================================================================
// 1. MONOLITHIC FDE UPPER & ERGONOMIC SCULPTED POLYMER LOWER RECEIVER
// =========================================================================
b.setPart(b.parts.Receiver);

// Extruded monolithic billet aluminum upper receiver (z=+0.138..-0.422)
b.loftRings([
  b.chamferRing(0.138, 0.032, 0.094, 0.0196, 0.0208, 0.0046),
  b.chamferRing(0.048, 0.032, 0.094, 0.0202, 0.0214, 0.0046),
  b.chamferRing(-0.135, 0.032, 0.094, 0.0202, 0.0214, 0.0046),
  b.chamferRing(-0.320, 0.044, 0.094, 0.0186, 0.0198, 0.0044),
  b.chamferRing(-0.422, 0.052, 0.094, 0.0172, 0.0184, 0.0040),
], fdeUpper, { smoothSides: false });

// Full-length uninterrupted continuous dark-anodized MIL-STD-1913 top rail
b.picatinnyRail({ zStart: 0.130, zEnd: -0.420, y: 0.0935, orient: 'top', matBase: parkerized, matTeeth: gunmetal, pitch: 0.0112, width: 0.0215, height: 0.0072 });

// Signature horizontal forward non-reciprocating charging slot + machined side scallop groove
for (const s of [-1, 1]) {
  b.side(b.roundedRect(-0.220, 0.073, 0.108, 0.011, 0.0042), 0.0034, dark, s * 0.0192, [], 0.0005, 1);
  b.box(-0.220, 0.073, 0.098, 0.0055, 0.0020, brushedSteel, s * 0.0184, 0.0003);
  // Crisp horizontal receiver seam trim separating upper & lower
  b.box(0.000, 0.0325, 0.272, 0.0026, 0.0022, fdeDark, s * 0.0208, 0.0003);
  // Signature circular front takedown pivot-pin boss & protective polymer ring (ref-acr.jpg!)
  b.tube([[0, 0.0076], [0.7, 0.0082], [1, 0.0062], [1, 0]], [s * 0.019, 0.034, -0.132], [s * 0.0242, 0.034, -0.132], fdeDark, 16);
  b.hexScrew(s * 0.0235, 0.034, -0.132, s, 0.0046, parkerized, dark);
  // Rear upper/lower retention pins (ref-acr.jpg twin rear pins!)
  b.hexScrew(s * 0.0205, 0.074, 0.118, s, 0.0036, parkerized, dark);
  b.hexScrew(s * 0.0205, 0.044, 0.118, s, 0.0038, parkerized, dark);
}

// Left-side folding non-reciprocating ACR charging handle with spring detent & ribbed finger paddle
b.box(-0.246, 0.073, 0.016, 0.012, 0.014, polymer, -0.025, 0.0014);
b.side([[-0.256, 0.067], [-0.222, 0.067], [-0.226, 0.079], [-0.256, 0.079]], 0.010, polymer, -0.034, [], 0.0014, 2);
b.rod([-0.018, 0.073, -0.246], [-0.036, 0.073, -0.246], 0.0036, brushedSteel, 12);

// Right-side trapezoidal ejection port, gleaming machined bolt carrier, dust lip & angled brass deflector
b.side([[-0.032, 0.044], [0.048, 0.044], [0.044, 0.074], [-0.028, 0.074]], 0.0038, dark, 0.0206, [], 0.0006, 1);
b.box(0.008, 0.059, 0.070, 0.022, 0.0032, brushedSteel, 0.0192, 0.0004);
b.box(0.008, 0.062, 0.036, 0.006, 0.0020, gunmetal, 0.0204, 0.0003); // extractor groove
b.side([[0.046, 0.045], [0.068, 0.048], [0.062, 0.072], [0.046, 0.074]], 0.012, parkerized, 0.0242, [], 0.0014, 2); // black brass deflector like ref-acr.jpg!

// Ergonomic Sculpted Coyote Polymer Lower Receiver (z=+0.138..-0.142)
b.side([
  [-0.142, -0.022],
  [-0.036, -0.022],
  [-0.020, -0.004],
  [0.064, -0.004],
  [0.104, -0.012],
  [0.138, 0.008],
  [0.138, 0.034],
  [-0.138, 0.034],
], 0.038, fdePolymer, 0, [], 0.0024, 3);

// Raised beveled ACR magazine well with diamond-stippled trigger-finger index pad (ref-acr.jpg!)
b.side([
  [-0.146, -0.026], [-0.038, -0.026], [-0.034, 0.025], [-0.142, 0.025],
], 0.043, fdePolymer, 0, [], 0.0022, 2);
for (const s of [-1, 1]) {
  b.side([[-0.136, -0.012], [-0.088, -0.012], [-0.094, 0.016], [-0.132, 0.016]], 0.0030, fdeGrip, s * 0.0218, [], 0.0008, 1);
}
for (let i = 0; i < 4; i++) {
  b.box(-0.145, -0.015 + i * 0.0095, 0.004, 0.0042, 0.034, fdeDark, 0, 0.0006);
}
b.box(-0.092, -0.026, 0.094, 0.005, 0.036, dark, 0, 0.0004);

// Arched Magpul MOE-style curved trigger guard & crisp curved match trigger
b.side([
  [-0.038, -0.004], [-0.032, -0.034], [0.018, -0.040], [0.066, -0.034], [0.078, -0.004],
  [0.066, -0.004], [0.056, -0.027], [0.018, -0.032], [-0.022, -0.027], [-0.026, -0.004],
], 0.015, fdePolymer, 0, [], 0.0014, 2);
b.side([[0.020, -0.002], [0.028, -0.002], [0.022, -0.025], [0.014, -0.023]], 0.0055, parkerized, 0, [], 0.0006, 1);

// Ambidextrous molded ACR controls: circular selector boss, beveled paddle mag release & recessed bolt catch
for (const s of [-1, 1]) {
  b.tube([[0, 0.0074], [0.85, 0.0078], [1, 0.0058], [1, 0]], [s * 0.018, 0.013, 0.062], [s * 0.0226, 0.013, 0.062], fdeDark, 16);
  b.rotatedBox(0.053, 0.017, s * 0.0238, 0.018, 0.0052, 0.004, 0.44, fdePolymer, 0.0007);
  b.box(-0.044, 0.012, 0.022, 0.012, 0.0045, fdeDark, s * 0.0222, 0.0008);
  b.box(-0.076, 0.002, 0.016, 0.011, 0.0042, fdeDark, s * 0.0224, 0.0006);
  // Hammer/trigger cross pins
  b.rivet(s * 0.0195, 0.008, 0.022, s, 0.0026, parkerized);
  b.rivet(s * 0.0195, 0.012, -0.008, s, 0.0026, parkerized);
}
b.decalPlane(-0.0216, 0.058, 0.025, 0.125, 0.024, -1, markL);
b.decalPlane(0.0216, 0.058, -0.088, 0.105, 0.020, 1, markR);

// Silky-smooth contoured Coyote FDE Magpul-style pistol grip (no flat side slabs!)
b.sculptedGrip({ zTop: 0.095, yTop: 0.006, angle: 0.34, len: 0.118, matGrip: fdeGrip, matCap: fdeDark, matTrim: fdeDark, beavertail: true });

// =========================================================================
// 2. TWO-TIER MOLDED ACR VENTED POLYMER HANDGUARD (matched to ref-acr.jpg!)
// =========================================================================
b.setPart(b.parts.Handguard);

// Smooth sculpted upper/lower tapered wraparound handguard
b.loftRings([
  b.chamferRing(-0.136, 0.005, 0.066, 0.0242, 0.0212, 0.0068),
  b.chamferRing(-0.220, 0.007, 0.067, 0.0240, 0.0206, 0.0070),
  b.chamferRing(-0.320, 0.012, 0.069, 0.0226, 0.0194, 0.0070),
  b.chamferRing(-0.405, 0.018, 0.071, 0.0210, 0.0178, 0.0066),
  b.chamferRing(-0.436, 0.024, 0.071, 0.0194, 0.0162, 0.0058),
], fdePolymer, { smoothSides: true });

// Signature curved front muzzle-end handstop hook under the nose of the ACR handguard (ref-acr.jpg!)
b.side([
  [-0.436, 0.026], [-0.412, 0.016], [-0.418, 0.004], [-0.432, 0.006], [-0.438, 0.018],
], 0.028, fdePolymer, 0, [], 0.0024, 2);

// Sculpted rounded-oblong upper cooling windows + 5 lower linear heat-shield slots + bolted black front mini-rails!
for (const s of [-1, 1]) {
  for (let i = 0; i < 3; i++) {
    const zSlot = -0.185 - i * 0.056;
    const yUp = 0.050 + i * 0.0020;
    b.side(b.roundedRect(zSlot, yUp, 0.040, 0.011, 0.0048), 0.0044, dark, s * 0.0218, [], 0.0006, 1);
    b.box(zSlot, yUp + 0.0076, 0.042, 0.0022, 0.0024, fdeDark, s * 0.0228, 0.0004);
  }
  // 5 neat lower heat-shield vents matching ref-acr.jpg!
  for (let i = 0; i < 5; i++) {
    const zl = -0.172 - i * 0.042;
    const yl = 0.022 + i * 0.0022;
    b.side(b.roundedRect(zl, yl, 0.028, 0.0065, 0.0028), 0.0038, dark, s * 0.0205, [], 0.0004, 1);
  }
  // Bolted black 3 & 9 o'clock mini-Picatinny rail sections with dual countersunk screws (ref-acr.jpg!)
  b.picatinnyRail({ zStart: -0.346, zEnd: -0.418, y: 0.047, x: s * 0.0206, orient: s > 0 ? 'right' : 'left', matBase: parkerized, matTeeth: gunmetal, pitch: 0.012, width: 0.019, height: 0.0060 });
  b.hexScrew(s * 0.0258, 0.047, -0.362, s, 0.0024, brushedSteel, dark);
  b.hexScrew(s * 0.0258, 0.047, -0.402, s, 0.0024, brushedSteel, dark);
}
b.picatinnyRail({ zStart: -0.215, zEnd: -0.402, y: 0.014, orient: 'bottom', matBase: parkerized, matTeeth: gunmetal, pitch: 0.012, width: 0.020, height: 0.0062 });

// =========================================================================
// 3. BARREL, QUICK-CHANGE PISTON GAS BLOCK & REGULATOR
// =========================================================================
b.setPart(b.parts.Barrel);
b.sleeve(-0.140, -0.436, BORE_Y, 0.0126, parkerized, 24, 0.04);
b.tube([
  [0.00, 0.0128], [0.16, 0.0128], [0.19, 0.0112],
  [0.84, 0.0102], [0.95, 0.0102], [1.00, 0.0095], [1.00, 0.0048], [0.92, 0.0048],
], [0, BORE_Y, -0.434], [0, BORE_Y, -0.684], parkerized, 28);

// Stepped ACR gas block + 2-position suppressed/unsuppressed piston dial peeking out front
b.side([[-0.478, 0.036], [-0.428, 0.036], [-0.428, 0.078], [-0.464, 0.078], [-0.478, 0.068]], 0.024, gunmetal, 0, [], 0.0014, 2);
b.knurledCollar([0, 0.069, -0.466], [0, 0.069, -0.494], 0.0072, brushedSteel, 10, 0.0009);
b.box(-0.488, 0.075, 0.009, 0.009, 0.005, parkerized, 0, 0.0006);

// =========================================================================
// 4. FACTORY AAC BLACKOUT 51T 3-CHAMBER COMPENSATOR (tip z=-0.742)
// =========================================================================
b.setPart(b.parts.Muzzle);
b.knurledCollar([0, BORE_Y, -0.680], [0, BORE_Y, -0.695], 0.0132, gunmetal, 16, 0.0010); // 51T ratchet teeth!
b.sleeve(-0.694, -0.742, BORE_Y, 0.0122, parkerized, 28, 0.08);
for (const s of [-1, 1]) {
  for (const zc of [-0.704, -0.718, -0.732]) {
    b.side(b.roundedRect(zc, BORE_Y, 0.0085, 0.016, 0.0026), 0.0032, dark, s * 0.0114, [], 0.0004, 1);
  }
}
b.sleeve(-0.739, -0.7425, BORE_Y, 0.0058, dark, 18, 0.1);

// =========================================================================
// 5. REFINED BUSHMASTER ACR MASADA L-SHAPED FOLDING STOCK (ref-acr.jpg!)
// =========================================================================
function buildAcrStandardStock() {
  // Chamfered hinge block with twin horizontal reinforcing ribs & exposed steel hinge knuckle
  b.box(0.150, 0.048, 0.028, 0.076, 0.040, fdePolymer, 0, 0.0022);
  b.tube([[0, 0.0072], [0.1, 0.0082], [0.9, 0.0082], [1, 0.0072]], [0.021, 0.014, 0.152], [0.021, 0.084, 0.152], fdeDark, 18);
  b.rod([0.021, 0.012, 0.152], [0.021, 0.086, 0.152], 0.0040, parkerized, 12);
  for (const ry of [0.032, 0.062]) b.box(0.152, ry, 0.014, 0.006, 0.043, fdeDark, 0, 0.0006);
  b.box(0.152, 0.048, 0.015, 0.020, 0.008, polymer, -0.021, 0.0010);

  // Authentic Masada L-shaped telescoping stock with angled toe sling slot
  b.side([
    [0.160, 0.082],
    [0.376, 0.074],
    [0.398, 0.078],
    [0.402, -0.062],
    [0.354, -0.064],
    [0.332, -0.006],
    [0.312, 0.016],
    [0.160, 0.016],
  ], 0.033, fdePolymer, 0, [
    [[0.354, -0.012], [0.376, -0.012], [0.370, -0.046], [0.348, -0.046]],
  ], 0.0034, 3);

  // 5-position telescoping rail notches + recessed square LOP push button + QD sling cup
  for (const s of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      b.box(0.180 + i * 0.013, 0.034, 0.0058, 0.024, 0.0032, fdeDark, s * 0.0168, 0.0005);
    }
    b.box(0.280, 0.038, 0.026, 0.018, 0.0045, fdeDark, s * 0.0172, 0.0008);
    b.box(0.280, 0.038, 0.014, 0.011, 0.0055, fdePolymer, s * 0.0175, 0.0006);
    b.tube([[0, 0.0048], [0.8, 0.0058], [1, 0.0048]], [s * 0.016, 0.052, 0.374], [s * 0.0198, 0.052, 0.374], parkerized, 14);
  }

  // Smooth sloped pop-up cheek riser with front hinge screw
  b.loftRings([
    b.ovalRing(0.166, 0.080, 0.0186, 0.012, 22, { botFlat: 0.38 }),
    b.ovalRing(0.220, 0.085, 0.0195, 0.013, 22, { botFlat: 0.38 }),
    b.ovalRing(0.305, 0.081, 0.0190, 0.011, 22, { botFlat: 0.38 }),
    b.ovalRing(0.344, 0.075, 0.0174, 0.009, 22, { botFlat: 0.38 }),
  ], fdePolymer, { smoothSides: true });
  for (const s of [-1, 1]) b.hexScrew(s * 0.0178, 0.078, 0.336, s, 0.0028, parkerized, dark);

  // Curved contoured thick black rubber buttpad with horizontal recoil treads
  b.loftRings([
    b.ovalRing(0.398, 0.008, 0.0188, 0.070, 24, { pinchTop: 0.86 }),
    b.ovalRing(0.418, 0.008, 0.0178, 0.068, 24, { pinchTop: 0.86 }),
  ], rubber, { smoothSides: true });
  for (let i = 0; i < 8; i++) b.box(0.419, -0.048 + i * 0.0155, 0.004, 0.0045, 0.028, dark, 0, 0.0006);
}
b.setPart(b.parts.Stock);
buildAcrStandardStock();

// =========================================================================
// 6. MAGPUL PMAG GEN M3 6.8 SPC (30rd Waffle / 45rd Quad-Stack Casket / Fast Pull-Loop)
// =========================================================================
function buildAcrPmag30({ fast = false } = {}) {
  const depth = 0.174;
  const matBody = fast ? polymer : fdePolymer;
  const matRib = fast ? gripPolymer : fdeDark;
  const steps = 10, width = 0.029;
  const curveAt = (t) => ({ zMid: -0.088 - Math.pow(t, 1.55) * 0.024, yMid: -0.012 - t * depth, len: 0.074 - t * 0.004 });
  for (let i = 0; i < steps; i++) {
    const a = curveAt(i / steps), c = curveAt((i + 1) / steps);
    const tilt = Math.atan2(c.zMid - a.zMid, -(c.yMid - a.yMid));
    const segH = Math.hypot(c.zMid - a.zMid, c.yMid - a.yMid) + 0.004;
    b.rotatedBox((a.zMid + c.zMid) * 0.5, (a.yMid + c.yMid) * 0.5, 0, a.len, segH, width, -tilt, matBody, 0.0014);
  }
  // Authentic PMAG 3x4 waffle grid ribs + translucent MagLevel cartridge window!
  for (const s of [-1, 1]) {
    for (let i = 1; i <= 5; i++) {
      const t = i / 6.2;
      const c = curveAt(t), n = curveAt(Math.min(1, t + 0.05));
      const tilt = Math.atan2(n.zMid - c.zMid, -(n.yMid - c.yMid));
      b.rotatedBox(c.zMid, c.yMid, s * (width * 0.48), c.len * 0.86, 0.0042, 0.0026, -tilt, matRib, 0.0005);
    }
    // Vertical waffle divider ribs
    const m0 = curveAt(0.20), m1 = curveAt(0.84);
    const mt = Math.atan2(m1.zMid - m0.zMid, -(m1.yMid - m0.yMid));
    for (const dz of [-0.018, 0.018]) {
      b.rotatedBox((m0.zMid + m1.zMid) * 0.5 + dz, (m0.yMid + m1.yMid) * 0.5, s * (width * 0.48),
        0.0042, 0.106, 0.0024, -mt, matRib, 0.0004);
    }
    // Translucent MagLevel window showing glowing 6.8mm SPC brass cartridges!
    const w0 = curveAt(0.36), w1 = curveAt(0.80);
    const wt = Math.atan2(w1.zMid - w0.zMid, -(w1.yMid - w0.yMid));
    b.rotatedBox((w0.zMid + w1.zMid) * 0.5, (w0.yMid + w1.yMid) * 0.5, s * (width * 0.49),
      0.013, 0.072, 0.0022, -wt, dark, 0.0003);
    for (let r = 0; r < 5; r++) {
      const rc = curveAt(0.41 + r * 0.075);
      b.rotatedBox(rc.zMid, rc.yMid, s * (width * 0.506), 0.0085, 0.0046, 0.0020, -wt, brass, 0.0002);
    }
    b.rotatedBox((w0.zMid + w1.zMid) * 0.5, (w0.yMid + w1.yMid) * 0.5, s * (width * 0.518),
      0.013, 0.072, 0.0010, -wt, smokedGlass, 0.0001);
  }
  const end = curveAt(1.0), prev = curveAt(0.9);
  const endTilt = Math.atan2(end.zMid - prev.zMid, -(end.yMid - prev.yMid));
  b.rotatedBox(end.zMid, end.yMid - 0.004, 0, end.len + 0.010, 0.012, width + 0.006, -endTilt, fast ? fdeDark : polymer, 0.0018);
  if (fast) {
    // Signature Coyote Magpul Ranger Rubber Pull-Loop!
    b.side([
      [end.zMid - 0.025, end.yMid - 0.006],
      [end.zMid + 0.025, end.yMid - 0.006],
      [end.zMid + 0.030, end.yMid - 0.042],
      [end.zMid - 0.030, end.yMid - 0.042],
    ], 0.020, fdePolymer, 0, [
      [[end.zMid - 0.016, end.yMid - 0.015], [end.zMid + 0.016, end.yMid - 0.015],
        [end.zMid + 0.019, end.yMid - 0.032], [end.zMid - 0.019, end.yMid - 0.032]],
    ], 0.0020, 2);
  }
}

// 45-rd Stepped High-Capacity SureFire/PMAG Coffin Casket Magazine (unmistakable stepped wide lower!)
function buildAcrCasket45() {
  // Standard upper feed tower entering magwell
  b.box(-0.088, -0.040, 0.074, 0.062, 0.029, fdePolymer, 0, 0.0014);
  // Smooth chamfered flare transition into quad-stack casket lower body!
  b.side([
    [-0.126, -0.062], [-0.052, -0.062], [-0.056, -0.092], [-0.130, -0.092],
  ], 0.044, fdeDark, 0, [], 0.0032, 2);
  // Wide quad-stack coffin lower magazine body (width=0.046 vs 0.029 standard!)
  const steps = 6;
  const cAt = (t) => ({ zMid: -0.092 - Math.pow(t, 1.35) * 0.024, yMid: -0.088 - t * 0.142, len: 0.078 });
  for (let i = 0; i < steps; i++) {
    const a = cAt(i / steps), c = cAt((i + 1) / steps);
    const tilt = Math.atan2(c.zMid - a.zMid, -(c.yMid - a.yMid));
    const segH = Math.hypot(c.zMid - a.zMid, c.yMid - a.yMid) + 0.004;
    b.rotatedBox((a.zMid + c.zMid) * 0.5, (a.yMid + c.yMid) * 0.5, 0, a.len, segH, 0.046, -tilt, fdePolymer, 0.0020);
  }
  // Dual reinforcing channels + twin side cartridge witness slots on quad-stack walls!
  for (const s of [-1, 1]) {
    for (let i = 1; i <= 5; i++) {
      const t = i / 6;
      const c = cAt(t), n = cAt(Math.min(1, t + 0.06));
      const tilt = Math.atan2(n.zMid - c.zMid, -(n.yMid - c.yMid));
      b.rotatedBox(c.zMid, c.yMid, s * 0.0232, 0.068, 0.005, 0.0028, -tilt, fdeDark, 0.0005);
    }
    const w0 = cAt(0.22), w1 = cAt(0.78);
    const wt = Math.atan2(w1.zMid - w0.zMid, -(w1.yMid - w0.yMid));
    b.rotatedBox((w0.zMid + w1.zMid) * 0.5, (w0.yMid + w1.yMid) * 0.5, s * 0.0234, 0.015, 0.084, 0.0024, -wt, dark, 0.0003);
    for (let r = 0; r < 6; r++) {
      const rc = cAt(0.28 + r * 0.09);
      b.rotatedBox(rc.zMid, rc.yMid, s * 0.0242, 0.010, 0.0048, 0.0020, -wt, brass, 0.0002);
    }
  }
  const end = cAt(1.0), prev = cAt(0.9);
  const endTilt = Math.atan2(end.zMid - prev.zMid, -(end.yMid - prev.yMid));
  b.rotatedBox(end.zMid, end.yMid - 0.006, 0, 0.088, 0.014, 0.052, -endTilt, polymer, 0.0022);
}

b.setPart(b.parts.Magazine);
buildAcrPmag30();

// =========================================================================
// 7. FACTORY MAGPUL MBUS GEN 2 FLIP-UP IRON SIGHTS (Sight line y=0.135)
// =========================================================================
b.setPart(b.parts.Optic);
// Rear MBUS Gen 2 curved protective wings + release paddles
b.box(0.106, 0.103, 0.038, 0.011, 0.025, polymer, 0, 0.0012);
for (const s of [-1, 1]) {
  b.side([[0.096, 0.106], [0.116, 0.106], [0.113, 0.142], [0.101, 0.142]], 0.0038, polymer, s * 0.0094, [], 0.0008, 2);
  b.box(0.1132, 0.135, 0.0012, 0.0022, 0.0022, sightWhite, s * 0.0094, 0.0002);
  b.box(0.106, 0.105, 0.014, 0.007, 0.005, fdeDark, s * 0.014, 0.0008); // spring release tabs!
}
b.box(0.106, 0.119, 0.011, 0.013, 0.014, parkerized, 0, 0.0006);
b.hollowTube(0.110, 0.102, 0.135, 0.0054, 0.0078, parkerized, 22);
// Front MBUS Gen 2 hooded post
b.box(-0.398, 0.103, 0.034, 0.011, 0.025, polymer, 0, 0.0012);
for (const s of [-1, 1]) {
  b.side([[-0.408, 0.106], [-0.388, 0.106], [-0.392, 0.143], [-0.404, 0.143]], 0.0035, polymer, s * 0.0086, [], 0.0008, 2);
}
b.box(-0.398, 0.123, 0.005, 0.022, 0.0026, parkerized, 0, 0.0003);
b.box(-0.398, 0.135, 0.0026, 0.0026, 0.0026, sightWhite, 0, 0.0002);

// Factory underbarrel: snapped-on Magpul XTM textured FDE rail panels
b.setPart(b.parts.Underbarrel);
for (const zc of [-0.258, -0.348]) {
  b.box(zc, 0.007, 0.072, 0.0055, 0.022, fdeDark, 0, 0.0009);
  for (let i = -2; i <= 2; i++) b.box(zc + i * 0.012, 0.004, 0.004, 0.0022, 0.020, fdePolymer, 0, 0.0003);
}

// =========================================================================
// 8. ALL 12 INDEPENDENTLY SCULPTED ACR 6.8 ATTACHMENTS ('ACR attachments')
// =========================================================================
function foldedAcrMbus() {
  b.box(-0.390, 0.106, 0.044, 0.011, 0.024, fdePolymer, 0, 0.0012);
  b.box(0.110, 0.106, 0.042, 0.011, 0.024, fdePolymer, 0, 0.0012);
}

// --- OPTIC 1: acrreflex = Aimpoint T-2 Micro on Scalarworks LEAP/01 Skeletonized Alloy Riser! (opticY=0.138, z=-0.015) ---
b.group('acrreflex');
foldedAcrMbus();
{
  const z = -0.015, ry = RAIL_Y + 0.006, oy = 0.138;
  // Skeletonized Scalarworks LEAP/01 CNC open-truss mount with iconic large left knurled ClickDrive thumbwheel!
  b.side([[z - 0.026, ry], [z + 0.026, ry], [z + 0.022, oy - 0.019], [z - 0.022, oy - 0.019]],
    0.024, gunmetal, 0, [
      [[z - 0.013, ry + 0.004], [z + 0.013, ry + 0.004], [z + 0.010, oy - 0.022], [z - 0.010, oy - 0.022]],
    ], 0.0012, 2);
  b.knurledCollar([-0.012, ry + 0.008, z], [-0.021, ry + 0.008, z], 0.0082, brushedSteel, 14, 0.0008);
  // Wide-aperture thin-walled cylindrical Aimpoint Micro T-2 tube (rIn=0.0178, rOut=0.0206 -> wide crisp sight picture!)
  b.hollowTube(z + 0.030, z - 0.034, oy, 0.0178, 0.0204, parkerized, 38);
  b.hollowTube(z + 0.032, z + 0.024, oy, 0.0178, 0.0208, rubber, 34);   // sleek thin rear eyepiece rim
  b.hollowTube(z - 0.028, z - 0.037, oy, 0.0180, 0.0214, rubber, 34);   // objective flip-cap collar
  // Flipped-open translucent objective dust cap perched neatly on top of front hood
  b.rotatedBox(z - 0.034, oy + 0.025, 0, 0.018, 0.004, 0.022, -0.35, polymer, 0.0008);
  // Signature Aimpoint T-2 angled right-side rotary brightness rheostat drum + top elevation cap
  b.knurledCollar([0.018, oy + 0.006, z + 0.006], [0.028, oy + 0.012, z + 0.006], 0.0076, gunmetal, 12, 0.0008);
  b.tube([[0, 0.0056], [0.85, 0.0060], [1, 0.0045], [1, 0]], [0, oy + 0.020, z - 0.006], [0, oy + 0.027, z - 0.006], parkerized, 14);
  b.lens(z - 0.026, oy, 0.0176, glass, 32);
  b.reticleDot(z + 0.028, oy, reticle, 0.00105);
}

// --- OPTIC 2: acrholo = Black EOTech EXPS3-0 Wide-Window Holo (opticY=0.141, z=-0.018) ---
b.group('acrholo');
foldedAcrMbus();
{
  const z = -0.018, ry = RAIL_Y + 0.006, oy = 0.141;
  // QD rail base + left-side steel throw lever
  b.box(z - 0.008, ry + 0.006, 0.088, 0.012, 0.030, gunmetal, 0, 0.0014);
  b.box(z + 0.008, ry + 0.006, 0.030, 0.008, 0.006, brushedSteel, -0.018, 0.0008);
  // Sleek low transverse front CR123 battery pod (strictly below wide glass window!) + knurled brass cap
  b.side([
    [z - 0.056, ry + 0.011], [z - 0.016, ry + 0.011],
    [z - 0.016, ry + 0.022], [z - 0.048, ry + 0.023], [z - 0.056, ry + 0.018],
  ], 0.034, parkerized, 0, [], 0.0016, 2);
  b.knurledCollar([0.016, ry + 0.017, z - 0.036], [0.023, ry + 0.017, z - 0.036], 0.0064, brass, 10, 0.0006);
  // Wide-window thin-walled black EOTech EXPS3 armored U-hood (36×31mm clear glass viewport!)
  for (const s of [-1, 1]) {
    b.side([
      [z - 0.014, ry + 0.011], [z + 0.026, ry + 0.011],
      [z + 0.023, oy + 0.019], [z - 0.011, oy + 0.019],
    ], 0.0030, parkerized, s * 0.0198, [
      [[z - 0.007, ry + 0.020], [z + 0.016, ry + 0.020], [z + 0.014, oy + 0.012], [z - 0.006, oy + 0.012]],
    ], 0.0007, 2);
  }
  b.box(z + 0.006, oy + 0.0192, 0.034, 0.0032, 0.0426, parkerized, 0, 0.0008);
  // Twin recessed right-side windage/elevation dials
  for (const dz of [-0.006, 0.011]) {
    b.tube([[0, 0.0056], [0.85, 0.0060], [1, 0.0048], [1, 0]], [0.021, ry + 0.021, z + dz], [0.025, ry + 0.021, z + dz], brushedSteel, 16);
  }
  for (const dz of [-0.006, 0.006]) b.box(z + 0.008 + dz, ry + 0.018, 0.007, 0.005, 0.003, gunmetal, -0.0215, 0.0004);
  b.box(z + 0.006, oy - 0.0165, 0.030, 0.0028, 0.037, dark, 0, 0.0004);
  b.lensPane(z + 0.004, oy, 0.036, 0.031, glass);
  b.reticleHoloRing(z + 0.004, oy, reticle, 0.0044);
}

// --- OPTIC 3: acrprism = Trijicon ACOG TA31-F Wide-Ocular 2.5× Prism (opticY=0.145, z=-0.018) ---
b.group('acrprism');
foldedAcrMbus();
{
  const z = -0.018, ry = RAIL_Y + 0.006, oy = 0.145;
  // TA51 Thumbscrew mount + skeletonized forged hourglass saddle (strictly below oy - 0.023!)
  b.box(z, ry + 0.006, 0.072, 0.012, 0.028, parkerized, 0, 0.0014);
  for (const dz of [-0.022, 0.022]) {
    b.knurledCollar([-0.014, ry + 0.006, z + dz], [-0.021, ry + 0.006, z + dz], 0.0064, gunmetal, 10, 0.0006);
  }
  b.side([[z - 0.026, ry + 0.011], [z + 0.026, ry + 0.011], [z + 0.022, oy - 0.0235], [z - 0.022, oy - 0.0235]],
    0.022, gunmetal, 0, [
      [[z - 0.014, ry + 0.015], [z + 0.014, ry + 0.015], [z + 0.011, oy - 0.026], [z - 0.011, oy - 0.026]],
    ], 0.0012, 2);
  // Sleek thin-rimmed wide-ocular ACOG TA31 tube (rIn=0.0222, rOut=0.0254 at rear ocular!)
  b.hollowTube(z + 0.046, z - 0.052, oy, 0.0222, 0.0246, dark, 40);
  b.hollowTube(z + 0.046, z + 0.024, oy, 0.0222, 0.0254, parkerized, 40);
  b.hollowTube(z + 0.014, z - 0.016, oy, 0.0236, 0.0278, gunmetal, 38);
  b.hollowTube(z - 0.022, z - 0.056, oy, 0.0238, 0.0298, parkerized, 38);
  b.hollowTube(z - 0.052, z - 0.056, oy, 0.0244, 0.0304, fdeUpper, 34);
  // Signature ACOG red glowing external fiber-optic tube + forged protective rib arches!
  b.box(z - 0.022, oy + 0.029, 0.040, 0.0052, 0.009, parkerized, 0, 0.0008);
  b.rod([0, oy + 0.0325, z - 0.004], [0, oy + 0.0325, z - 0.042], 0.0024, reticle, 10);
  for (const dz of [-0.010, -0.024, -0.038]) b.box(z + dz, oy + 0.0325, 0.0035, 0.007, 0.0105, gunmetal, 0, 0.0005);
  // Tethered turret caps
  b.knurledCollar([0, oy + 0.026, z + 0.012], [0, oy + 0.036, z + 0.012], 0.0068, brushedSteel, 10, 0.0006);
  b.knurledCollar([0.026, oy, z - 0.002], [0.036, oy, z - 0.002], 0.0066, brushedSteel, 10, 0.0006);
  b.lens(z - 0.048, oy, 0.0220, glass, 32);
  b.reticleChevron(z + 0.042, oy, reticle);
}

// --- MUZZLE 1: acrbrake = Lantac Dragon Faceted CNC Compensator (tip z=-0.752) ---
b.group('acrbrake');
b.knurledCollar([0, BORE_Y, -0.680], [0, BORE_Y, -0.694], 0.0140, brushedSteel, 12, 0.0008);
b.loftRings([
  b.chamferRing(-0.692, BORE_Y - 0.0145, BORE_Y + 0.0145, 0.0165, 0.0165, 0.0052),
  b.chamferRing(-0.748, BORE_Y - 0.0145, BORE_Y + 0.0145, 0.0165, 0.0165, 0.0052),
  b.chamferRing(-0.752, BORE_Y - 0.0120, BORE_Y + 0.0120, 0.0135, 0.0135, 0.0040),
], parkerized, { smoothSides: false });
for (const s of [-1, 1]) {
  for (const zc of [-0.706, -0.724, -0.740]) {
    b.side(b.roundedRect(zc, BORE_Y, 0.0105, 0.021, 0.0032), 0.0034, dark, s * 0.0164, [], 0.0004, 1);
  }
}
for (const zc of [-0.710, -0.728]) b.box(zc, BORE_Y + 0.0146, 0.007, 0.0024, 0.009, dark, 0, 0.0003); // top anti-rise ports!
b.sleeve(-0.749, -0.7525, BORE_Y, 0.0068, dark, 18, 0.1);

// --- MUZZLE 2: acrquiet = AAC M4-2000 51T Quick-Detach Suppressor (tip z=-0.860) ---
b.group('acrquiet');
b.knurledCollar([0, BORE_Y, -0.680], [0, BORE_Y, -0.704], 0.0222, gunmetal, 18, 0.0012); // 51T ratchet mount!
b.box(-0.692, BORE_Y - 0.022, 0.018, 0.008, 0.012, brushedSteel, 0, 0.0010); // quick-detach spring latch!
b.tube([
  [0.00, 0.0225], [0.06, 0.0242], [0.94, 0.0242], [1.00, 0.0205], [1.00, 0.0068], [0.94, 0.0068],
], [0, BORE_Y, -0.702], [0, BORE_Y, -0.860], parkerized, 36);
for (const [z0, z1, r] of [[-0.756, -0.766, 0.0252], [-0.812, -0.822, 0.0252], [-0.848, -0.858, 0.0248]]) {
  b.sleeve(z0, z1, BORE_Y, r, gunmetal, 32, 0.14);
}
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2;
  b.rod([Math.cos(a) * 0.0244, BORE_Y + Math.sin(a) * 0.0244, -0.710],
    [Math.cos(a) * 0.0244, BORE_Y + Math.sin(a) * 0.0244, -0.752], 0.0015, fdeUpper, 8);
}
b.hollowTube(-0.856, -0.8605, BORE_Y, 0.0075, 0.0195, brass, 28); // subtle heat-tinted front crown!

// --- UNDERBARREL 1: acrvgrip = Magpul RVG Sculpted Hourglass Vertical Grip ---
b.group('acrvgrip');
{
  const z = -0.295, ry = 0.009;
  b.box(z, ry - 0.006, 0.044, 0.011, 0.026, polymer, 0, 0.0014);
  for (const dz of [-0.012, 0.012]) b.hexScrew(0.0135, ry - 0.006, z + dz, 1, 0.0026, brushedSteel, dark);
  // Smooth Magpul RVG hourglass contour tapering neatly at mid-palm and flaring at bottom cap
  b.tube([
    [0.00, 0.0175], [0.14, 0.0165], [0.36, 0.0138], [0.64, 0.0146],
    [0.88, 0.0168], [0.96, 0.0160], [1.00, 0.0130], [1.00, 0.00],
  ], [0, ry - 0.010, z], [0, ry - 0.098, z], gripPolymer, 26);
  // Molded front/rear vertical traction ribs
  for (const dz of [-0.0145, 0.0145]) b.box(z + dz, ry - 0.054, 0.003, 0.056, 0.012, polymer, 0, 0.0005);
}

// --- UNDERBARREL 2: acrangled = Magpul AFG-2 Sculpted Curved Angled Foregrip ---
b.group('acrangled');
{
  const z = -0.300, ry = 0.009;
  b.box(z, ry - 0.005, 0.114, 0.009, 0.026, polymer, 0, 0.0012);
  b.side([
    [z + 0.052, ry - 0.006], [z + 0.040, ry - 0.036], [z + 0.004, ry - 0.046],
    [z - 0.044, ry - 0.038], [z - 0.058, ry - 0.024], [z - 0.040, ry - 0.006],
  ], 0.030, fdePolymer, 0, [], 0.0032, 3);
  // Curved ergonomic front finger stop + recessed side grip scallops
  b.side([
    [z - 0.030, ry - 0.018], [z - 0.054, ry - 0.038], [z - 0.044, ry - 0.056], [z - 0.024, ry - 0.046],
  ], 0.024, fdeGrip, 0, [], 0.0022, 2);
  for (const s of [-1, 1]) {
    b.side(b.roundedRect(z + 0.006, ry - 0.024, 0.056, 0.016, 0.005), 0.0030, fdeDark, s * 0.0152, [], 0.0006, 1);
    for (const dz of [-0.028, 0.028]) b.hexScrew(s * 0.0156, ry - 0.016, z + dz, s, 0.0028, brushedSteel, dark);
  }
}

// --- MAGAZINES ---
b.group('acr30'); buildAcrPmag30({ fast: false });
b.group('acr45'); buildAcrCasket45();
b.group('acrfast'); buildAcrPmag30({ fast: true });

// --- STOCKS ---
b.group('acrstd'); buildAcrStandardStock();

b.group('acrlight');
// Remington ACR Skeletonized Alloy-Truss Folding PDW Stock (distinct billet truss & paracord cheek!)
b.box(0.150, 0.048, 0.026, 0.072, 0.038, gunmetal, 0, 0.0020);
b.tube([[0, 0.0065], [0.1, 0.0075], [0.9, 0.0075], [1, 0.0065]], [0.020, 0.016, 0.152], [0.020, 0.082, 0.152], brushedSteel, 16);
for (const s of [-1, 1]) {
  b.rod([s * 0.010, 0.074, 0.158], [s * 0.010, 0.070, 0.368], 0.0074, fdeUpper, 16);
  b.rod([s * 0.010, 0.022, 0.158], [s * 0.010, -0.040, 0.364], 0.0064, parkerized, 16);
  // Diagonal alloy stiffening cross-brace
  b.rod([s * 0.009, 0.022, 0.215], [s * 0.009, 0.071, 0.312], 0.0044, gunmetal, 12);
}
// Paracord-ribbed wrap along top cheek weld tube!
for (let i = 0; i < 11; i++) {
  b.box(0.195 + i * 0.011, 0.073, 0.007, 0.017, 0.030, fdeDark, 0, 0.0012);
}
b.loftRings([
  b.ovalRing(0.364, 0.014, 0.0180, 0.062, 22, { pinchTop: 0.86 }),
  b.ovalRing(0.384, 0.014, 0.0170, 0.060, 22, { pinchTop: 0.86 }),
], rubber, { smoothSides: true });
for (let i = 0; i < 6; i++) b.box(0.385, -0.036 + i * 0.018, 0.004, 0.0045, 0.026, dark, 0, 0.0005);

await b.exportGlb(new URL('../assets/models/acr.glb', import.meta.url), { minTris: 5000, maxTris: 70000 });
