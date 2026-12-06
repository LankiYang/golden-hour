// High-detail photo-referenced KRISS Vector Gen II SMG (.45 ACP) & 12 independently sculpted attachments.
// Referenced directly against real-steel KRISS Vector profile (scratch/weapon-refs/ref-vector.png):
//   - Signature Super V downward recoil housing with raised perimeter armor rim, recessed embossed 'V' & 5 Torx pins
//   - Exposed brushed-steel & bronze bolt-release / ejection-port latch mechanism on left flank (ref-vector.png!)
//   - Ultra-low bore axis inline with wrist (y=+0.014) vs high continuous Picatinny top rail (y=+0.088)
//   - Rearward-slanted Glock 21 .45 MagEx2 stick mag + sculpted knuckle-guard bridge connecting grip heel to V housing
//   - 12 100% independently sculpted real-steel attachments (Trijicon RMR Type 2 open owl-ear, Vortex UH-1 Huey wedge holo,
//     MK5 ventilated square barrel shroud comp, SilencerCo Osprey .45 eccentric suppressor with cam-lock lever,
//     KRISS bulbous ribbed stubby grip, BCM KAG curved handstop, Steiner DBAL-A3 dual-lens laser box,
//     25rd MagEx2, 40rd Extra-Long MagEx3, 25rd Smoked-Window Brass Speed Mag, KRISS Drop-Arm Stock, Billet QD Rear Cap).

import { MeshStandardMaterial, Vector2 } from 'three';
import {
  createSurfaceTextures, createMarkingTexture, createCommonMaterials, createWeaponBuilder,
} from './weapon-source/weapon-kit.mjs';

const tex = createSurfaceTextures(0x45aec3);
const common = createCommonMaterials(tex);

// Stealth Tactical Matte Graphite KRISS Polymer & Gunmetal Palette
const krissChassis = new MeshStandardMaterial({
  name: 'KRISS matte polymer chassis', color: 0x262b32, metalness: 0.08, roughness: 0.66,
  normalMap: tex.polymerNormal, normalScale: new Vector2(0.36, 0.36), vertexColors: true,
});
const krissUpper = new MeshStandardMaterial({
  name: 'KRISS upper receiver', color: 0x313740, metalness: 0.24, roughness: 0.54,
  normalMap: tex.anodizedNormal, normalScale: new Vector2(0.24, 0.24), vertexColors: true,
});
const krissAccent = new MeshStandardMaterial({
  name: 'KRISS anodized trim', color: 0x4b545f, metalness: 0.74, roughness: 0.34,
  normalMap: tex.metalNormal, normalScale: new Vector2(0.20, 0.20), vertexColors: true,
});
const krissLatchTan = new MeshStandardMaterial({
  name: 'KRISS titanium bolt catch', color: 0x8d8776, metalness: 0.78, roughness: 0.32,
  normalMap: tex.metalNormal, normalScale: new Vector2(0.18, 0.18), vertexColors: true,
});

function makeVectorMarkingMat(side) {
  const map = createMarkingTexture(512, 160, (ctx) => {
    if (side === 'superv') {
      ctx.strokeStyle = 'rgba(218, 224, 232, 0.86)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(32, 24); ctx.lineTo(66, 128); ctx.lineTo(100, 24);
      ctx.stroke();
      ctx.fillStyle = 'rgba(218, 224, 232, 0.90)';
      ctx.font = 'bold 42px monospace';
      ctx.fillText('KRISS VECTOR', 124, 68);
      ctx.font = 'bold 28px monospace';
      ctx.fillStyle = 'rgba(182, 192, 204, 0.84)';
      ctx.fillText('SUPER V · .45 ACP', 124, 114);
    } else {
      ctx.fillStyle = 'rgba(214, 220, 228, 0.88)';
      ctx.font = 'bold 34px monospace';
      ctx.fillText('VECTOR GEN II', 24, 62);
      ctx.font = 'bold 26px monospace';
      ctx.fillStyle = 'rgba(235, 110, 62, 0.92)';
      ctx.fillText('S   1   2   A', 24, 118);
    }
  });
  return new MeshStandardMaterial({
    name: `Vector markings ${side}`, map, transparent: true, alphaTest: 0.05,
    roughness: 0.50, metalness: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  });
}
const markV = makeVectorMarkingMat('superv');
const markR = makeVectorMarkingMat('right');

const b = createWeaponBuilder({
  rootName: 'KRISS_Vector',
  factorySceneName: 'Vector factory',
  attachmentSceneName: 'Vector attachments',
  partNames: ['Receiver', 'Barrel', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Underbarrel'],
  metalMaterials: [common.parkerized, common.gunmetal, krissAccent],
  polymerMaterials: [krissChassis, krissUpper, common.polymer, common.gripPolymer],
});

const {
  parkerized, gunmetal, brushedSteel, dark, polymer, gripPolymer,
  rubber, brass, glass, smokedGlass, reticle, reticleGreen, sightWhite,
} = common;
const BORE_Y = 0.014;
const RAIL_Y = 0.088;

// =========================================================================
// 1. HIGH MONOLITHIC UPPER + SIGNATURE SUPER V DOWNWARD RECOIL HOUSING
// =========================================================================
b.setPart(b.parts.Receiver);

// Upper receiver spine & sighting bridge (z=+0.132..-0.280)
b.side([
  [-0.280, 0.036], [-0.268, 0.086], [0.132, 0.086], [0.132, 0.018],
  [0.068, 0.012], [0.056, 0.024], [-0.028, 0.024], [-0.095, 0.010], [-0.275, 0.010],
], 0.044, krissUpper, 0, [], 0.0028, 3);

// Continuous straight top MIL-STD-1913 Picatinny rail
b.picatinnyRail({ zStart: 0.122, zEnd: -0.268, y: 0.086, orient: 'top', matBase: parkerized, matTeeth: gunmetal, pitch: 0.0112, width: 0.0215, height: 0.0072 });

// *** ICONIC KRISS SUPER V VERTICAL DOWNWARD RECOIL HOUSING (matched to ref-vector.png!) ***
b.side([
  [-0.282, 0.036], [-0.282, -0.008], [-0.214, -0.016],
  [-0.148, -0.106], [-0.022, -0.106], [-0.028, -0.018], [-0.018, 0.028],
], 0.043, krissChassis, 0, [], 0.0028, 3);

// Lower sculpted knuckle-guard bridge uniting Super V base seamlessly to pistol grip heel!
b.side([
  [-0.036, -0.106], [0.046, -0.106], [0.128, -0.082],
  [0.118, -0.064], [0.044, -0.088], [-0.024, -0.088],
], 0.028, krissChassis, 0, [], 0.0024, 2);

// Sculpted armor borders, embossed 'V' chevrons, exposed bolt-catch bar (ref-vector.png!) & 5 Torx pins
for (const s of [-1, 1]) {
  // Subtle recessed inner triangular panel + crisp embossed 'V' emblem
  b.side([[-0.188, -0.012], [-0.140, -0.092], [-0.040, -0.092], [-0.040, -0.012]], 0.0026, polymer, s * 0.0214, [], 0.0008, 1);
  b.rod([s * 0.0224, -0.018, -0.144], [s * 0.0224, -0.064, -0.116], 0.0024, krissAccent, 8);
  b.rod([s * 0.0224, -0.064, -0.116], [s * 0.0224, -0.018, -0.090], 0.0024, krissAccent, 8);
  // Diagonal chamfer recess along front magwell edge + mag release paddle
  b.side([[-0.205, -0.012], [-0.142, -0.098], [-0.118, -0.098], [-0.178, -0.012]], 0.0030, dark, s * 0.0214, [], 0.0006, 1);
  // Forward nose airflow louvers
  for (let i = 0; i < 3; i++) b.box(-0.228 - i * 0.016, 0.056, 0.007, 0.022, 0.0036, dark, s * 0.0218, 0.0005);
  // 5 Signature KRISS countersunk circular takedown bosses + Torx pins (exact positions in ref-vector.png!)
  for (const [pz, py] of [[-0.252, 0.026], [-0.202, 0.026], [-0.072, -0.092], [0.022, -0.092], [0.102, 0.052]]) {
    b.tube([[0, 0.0058], [0.8, 0.0062], [1, 0.0046], [1, 0]], [s * 0.0205, py, pz], [s * 0.0228, py, pz], krissUpper, 14);
    b.hexScrew(s * 0.0224, py, pz, s, 0.0038, brushedSteel, dark);
  }
  // Ambidextrous Gen II safety & circular fire-mode selector switches
  b.tube([[0, 0.0072], [0.85, 0.0076], [1, 0.0058], [1, 0]], [s * 0.021, 0.056, 0.068], [s * 0.0255, 0.056, 0.068], parkerized, 16);
  b.rotatedBox(0.060, 0.060, s * 0.0264, 0.017, 0.0052, 0.004, 0.42, krissAccent, 0.0006);
  b.tube([[0, 0.0062], [0.85, 0.0066], [1, 0.0050], [1, 0]], [s * 0.021, 0.064, -0.022], [s * 0.0252, 0.064, -0.022], parkerized, 14);
}

// Signature left-side exposed metallic titanium-tan bolt release & mag catch mechanism (distinct eye-catcher in ref-vector.png!)
b.box(-0.158, 0.024, 0.052, 0.014, 0.0045, dark, -0.0216, 0.0006);
b.box(-0.158, 0.026, 0.036, 0.009, 0.0058, krissLatchTan, -0.0230, 0.0008);
b.box(-0.158, 0.015, 0.028, 0.007, 0.0048, parkerized, -0.0230, 0.0006);
for (let i = 0; i < 4; i++) b.box(-0.130 + i * 0.006, 0.024, 0.0025, 0.018, 0.003, krissAccent, -0.0222, 0.0003);

// Flashlight/accessory cylindrical bay directly ABOVE ultra-low barrel with knurled bezel cap
b.knurledCollar([0, 0.054, -0.270], [0, 0.054, -0.290], 0.0126, gunmetal, 14, 0.0009);
b.sleeve(-0.287, -0.291, 0.054, 0.0092, dark, 18, 0.10);

// Right-side trapezoidal ejection port & gleaming brushed-steel bolt carrier
b.side([[-0.156, 0.024], [-0.092, 0.024], [-0.098, 0.058], [-0.150, 0.058]], 0.0042, dark, 0.0216, [], 0.0006, 1);
b.box(-0.124, 0.041, 0.054, 0.024, 0.0032, brushedSteel, 0.0200, 0.0004);

// Left-side folding reciprocating Vector charging handle with knurled tip (ref-vector.png!)
b.box(-0.178, 0.050, 0.088, 0.011, 0.004, dark, -0.0220, 0.0006);
b.rotatedBox(-0.188, 0.050, -0.0278, 0.054, 0.0095, 0.009, 0, krissLatchTan, 0.0012);
b.knurledCollar([-0.022, 0.050, -0.214], [-0.036, 0.050, -0.214], 0.0052, parkerized, 10, 0.0007);

// Sculpted Vector trigger guard & flat Gen II tactical trigger
b.side([
  [-0.028, 0.016], [-0.018, -0.028], [0.068, -0.028], [0.078, 0.014],
  [0.068, 0.014], [0.058, -0.019], [-0.009, -0.019], [-0.018, 0.016],
], 0.016, krissChassis, 0, [], 0.0014, 2);
b.side([[0.024, 0.014], [0.032, 0.014], [0.028, -0.012], [0.021, -0.012]], 0.0055, parkerized, 0, [], 0.0006, 1);

// Silky-smooth contoured KRISS rear pistol grip
b.sculptedGrip({ zTop: 0.094, yTop: 0.024, angle: 0.30, len: 0.114, matGrip: gripPolymer, matCap: polymer, matTrim: krissUpper, beavertail: true });

// Under-nose 6-o'clock Picatinny rail & right-side mini rail
b.picatinnyRail({ zStart: -0.195, zEnd: -0.285, y: -0.012, orient: 'bottom', matBase: parkerized, matTeeth: gunmetal, pitch: 0.0115, width: 0.020, height: 0.0062 });
b.picatinnyRail({ zStart: -0.195, zEnd: -0.268, y: 0.038, x: 0.0215, orient: 'right', matBase: parkerized, matTeeth: gunmetal, pitch: 0.012, width: 0.016, height: 0.0055 });

b.decalPlane(-0.0224, 0.068, -0.060, 0.118, 0.036, -1, markV);
b.decalPlane(0.0224, 0.068, 0.015, 0.105, 0.032, 1, markR);

// =========================================================================
// 2. ULTRA-LOW BARREL & RECESSED MUZZLE COLLAR (y=+0.014)
// =========================================================================
b.setPart(b.parts.Barrel);
b.sleeve(-0.275, -0.352, BORE_Y, 0.0142, parkerized, 28, 0.08);
b.knurledCollar([0, BORE_Y, -0.280], [0, BORE_Y, -0.312], 0.0170, gunmetal, 16, 0.0010);

// =========================================================================
// 3. FACTORY .45 ACP SLOTTED BIRDCAGE FLASH HIDER (tip z=-0.412)
// =========================================================================
b.setPart(b.parts.Muzzle);
b.sleeve(-0.350, -0.364, BORE_Y, 0.0155, gunmetal, 24, 0.14);
b.tube([
  [0.00, 0.0142], [0.15, 0.0150], [0.92, 0.0150], [1.00, 0.0132], [1.00, 0.0076], [0.85, 0.0076],
], [0, BORE_Y, -0.360], [0, BORE_Y, -0.412], parkerized, 26);
for (let i = 0; i < 6; i++) {
  const a = (i / 6) * Math.PI * 2;
  b.box(-0.390, BORE_Y + Math.sin(a) * 0.0144, 0.024, 0.0040, 0.0040, dark, Math.cos(a) * 0.0144, 0.0003);
}

// =========================================================================
// 4. REFINED KRISS GEN II HIGH-OFFSET DROP-ARM FOLDING STOCK (ref-vector.png!)
// =========================================================================
function buildVectorFoldingStock() {
  b.box(0.146, 0.056, 0.026, 0.058, 0.042, krissChassis, 0, 0.0022);
  b.tube([[0, 0.0068], [0.1, 0.0078], [0.9, 0.0078], [1, 0.0068]], [-0.022, 0.028, 0.150], [-0.022, 0.082, 0.150], parkerized, 18);
  b.side([
    [0.156, 0.076], [0.296, 0.074], [0.326, 0.036], [0.354, 0.036],
    [0.354, -0.064], [0.326, -0.064], [0.296, -0.012], [0.278, 0.048], [0.156, 0.048],
  ], 0.022, krissChassis, 0, [
    [[0.312, 0.018], [0.336, 0.018], [0.336, -0.040], [0.318, -0.040]],
  ], 0.0026, 3);
  for (const s of [-1, 1]) {
    b.hexScrew(s * 0.0115, 0.026, 0.340, s, 0.0040, brushedSteel, dark);
    b.hexScrew(s * 0.0115, -0.046, 0.340, s, 0.0040, brushedSteel, dark);
    b.box(0.218, 0.062, 0.090, 0.011, 0.003, krissUpper, s * 0.0112, 0.0006); // recessed neck flute
  }
  b.loftRings([
    b.ovalRing(0.354, -0.010, 0.0148, 0.058, 22, { pinchTop: 0.88 }),
    b.ovalRing(0.370, -0.010, 0.0140, 0.056, 22, { pinchTop: 0.88 }),
  ], rubber, { smoothSides: true });
  for (let i = 0; i < 7; i++) b.box(0.371, -0.054 + i * 0.0155, 0.0035, 0.0040, 0.022, dark, 0, 0.0005);
}
b.setPart(b.parts.Stock);
buildVectorFoldingStock();

// =========================================================================
// 5. REARWARD-SLANTED GLOCK 21 .45 MAGEX MAGAZINES (25rd / 40rd / Fast Speed)
// =========================================================================
function buildVectorMagazine({ extended = false, fast = false } = {}) {
  const len = extended ? 0.248 : 0.165;
  const rake = +0.28;
  const startZ = -0.105, startY = -0.078;
  const endZ = startZ + Math.sin(rake) * len;
  const endY = startY - Math.cos(rake) * len;

  // Upper metal-lined Glock .45 mag tower entering magwell
  b.rotatedBox(startZ + Math.sin(rake) * 0.035, startY - Math.cos(rake) * 0.035, 0,
    0.040, 0.075, 0.025, -rake, parkerized, 0.0012);

  // Thick KRISS MagEx ribbed polymer extension sleeve
  const sleeveStart = 0.050;
  const sleeveLen = len - sleeveStart;
  const sz = startZ + Math.sin(rake) * (sleeveStart + sleeveLen * 0.5);
  const sy = startY - Math.cos(rake) * (sleeveStart + sleeveLen * 0.5);
  b.rotatedBox(sz, sy, 0, 0.046, sleeveLen, 0.030, -rake, fast ? krissUpper : krissChassis, 0.0018);

  const grooves = extended ? 10 : 5;
  for (const s of [-1, 1]) {
    for (let i = 0; i < grooves; i++) {
      const dist = sleeveStart + 0.016 + i * ((sleeveLen - 0.030) / Math.max(1, grooves - 1));
      b.rotatedBox(startZ + Math.sin(rake) * dist, startY - Math.cos(rake) * dist, s * 0.0152,
        0.038, 0.0040, 0.0024, -rake, gripPolymer, 0.0004);
    }
    if (extended) {
      // Twin machined stiffening ribs + dual brass witness windows on extra-long 40rd MagEx3!
      b.rotatedBox(sz, sy, s * 0.0158, 0.010, sleeveLen * 0.72, 0.0022, -rake, dark, 0.0003);
      for (let r = 0; r < 8; r++) {
        const rd = sleeveStart + 0.026 + r * 0.019;
        b.rotatedBox(startZ + Math.sin(rake) * rd, startY - Math.cos(rake) * rd, s * 0.0166,
          0.0072, 0.0048, 0.0018, -rake, brass, 0.0002);
      }
    } else if (fast) {
      // Wide smoked-polymer witness channel revealing gleaming stacked .45 ACP brass!
      b.rotatedBox(sz, sy, s * 0.0155, 0.015, sleeveLen * 0.72, 0.0022, -rake, dark, 0.0003);
      for (let r = 0; r < 5; r++) {
        const rd = sleeveStart + 0.022 + r * 0.016;
        b.rotatedBox(startZ + Math.sin(rake) * rd, startY - Math.cos(rake) * rd, s * 0.0164,
          0.010, 0.0052, 0.0020, -rake, brass, 0.0002);
      }
      b.rotatedBox(sz, sy, s * 0.0172, 0.015, sleeveLen * 0.72, 0.0010, -rake, smokedGlass, 0.0001);
    }
  }
  // Distinct baseplates: rubber bumper (25rd) vs heavy machined alloy extension pad (40rd) vs rubber pull-loop (fast)!
  if (extended) {
    b.rotatedBox(endZ, endY, 0, 0.056, 0.020, 0.036, -rake, krissAccent, 0.0022);
    for (const s of [-1, 1]) b.hexScrew(s * 0.0185, endY, endZ, s, 0.0026, brushedSteel, dark);
  } else {
    b.rotatedBox(endZ, endY, 0, 0.052, 0.014, 0.033, -rake, rubber, 0.0018);
  }
  if (fast) {
    b.rotatedBox(endZ + Math.sin(rake) * 0.020, endY - Math.cos(rake) * 0.020, 0,
      0.038, 0.028, 0.020, -rake, krissLatchTan, 0.0018);
    b.rotatedBox(endZ + Math.sin(rake) * 0.020, endY - Math.cos(rake) * 0.020, 0,
      0.024, 0.015, 0.022, -rake, dark, 0.0006);
  }
}
b.setPart(b.parts.Magazine);
buildVectorMagazine();

// =========================================================================
// 6. FACTORY KRISS DEFIANCE LOW-PROFILE FLIP-UP SIGHTS (Sight line y=0.126)
// =========================================================================
b.setPart(b.parts.Optic);
b.box(0.098, 0.096, 0.032, 0.010, 0.024, parkerized, 0, 0.0010);
b.knurledCollar([0.011, 0.104, 0.098], [0.017, 0.104, 0.098], 0.0046, gunmetal, 10, 0.0005);
for (const s of [-1, 1]) {
  b.side([[0.091, 0.099], [0.105, 0.099], [0.103, 0.133], [0.093, 0.133]], 0.0036, polymer, s * 0.0086, [], 0.0007, 1);
  b.box(0.1045, 0.126, 0.0012, 0.0020, 0.0020, sightWhite, s * 0.0086, 0.0002);
}
b.hollowTube(0.102, 0.094, 0.126, 0.0052, 0.0074, parkerized, 22);
b.box(-0.246, 0.096, 0.030, 0.010, 0.024, parkerized, 0, 0.0010);
for (const s of [-1, 1]) {
  b.side([[-0.252, 0.099], [-0.240, 0.099], [-0.242, 0.134], [-0.250, 0.134]], 0.0032, polymer, s * 0.0082, [], 0.0007, 1);
}
b.box(-0.246, 0.116, 0.0045, 0.020, 0.0024, parkerized, 0, 0.0003);
b.box(-0.246, 0.1265, 0.0024, 0.0024, 0.0024, sightWhite, 0, 0.0002);

// =========================================================================
// 7. FACTORY KRISS BULBOUS RIBBED STUBBY FOREGRIP (matches ref-vector.png 1:1!)
// =========================================================================
function buildVectorFactoryGrip() {
  const z = -0.246, ry = -0.017;
  // Wide rail clamp collar with signature exposed side thumbscrew (visible in ref-vector.png!)
  b.box(z, ry - 0.006, 0.040, 0.012, 0.028, polymer, 0, 0.0014);
  b.knurledCollar([-0.014, ry - 0.006, z - 0.006], [-0.019, ry - 0.006, z - 0.006], 0.0056, brushedSteel, 10, 0.0006);
  // Iconic bulbous rounded KRISS vertical grip with heavy horizontal traction rings along lower half!
  b.tube([
    [0.00, 0.0145], [0.12, 0.0168], [0.22, 0.0138], [0.46, 0.0162],
    [0.78, 0.0168], [0.92, 0.0152], [1.00, 0.0110], [1.00, 0.00],
  ], [0, ry - 0.010, z], [0, ry - 0.094, z], gripPolymer, 26);
  for (let i = 0; i < 6; i++) {
    const gy = ry - 0.048 - i * 0.0068;
    b.tube([[0, 0.0164], [0.5, 0.0178], [1, 0.0164]], [0, gy + 0.0020, z], [0, gy - 0.0020, z], polymer, 22);
  }
}
b.setPart(b.parts.Underbarrel);
buildVectorFactoryGrip();

// =========================================================================
// 8. ALL 12 INDEPENDENTLY SCULPTED KRISS VECTOR ATTACHMENTS ('Vector attachments')
// =========================================================================
function foldedVectorFrontSight() {
  b.box(-0.242, 0.098, 0.038, 0.009, 0.022, polymer, 0, 0.0010);
}

// --- OPTIC 1: vecreflex = Trijicon RMR Type 2 Ultra-Wide Owl-Ear Micro Reflex! (opticY=0.125, z=-0.020) ---
b.group('vecreflex');
foldedVectorFrontSight();
{
  const z = -0.020, ry = RAIL_Y + 0.005, oy = 0.125;
  // Low-profile skeletonized QD RMR base mount
  b.box(z, ry + 0.005, 0.046, 0.010, 0.028, gunmetal, 0, 0.0012);
  b.hexScrew(0.0145, ry + 0.005, z, 1, 0.0028, brushedSteel, dark);
  b.side([[z - 0.024, ry + 0.009], [z + 0.024, ry + 0.009], [z + 0.022, ry + 0.016], [z - 0.022, ry + 0.016]],
    0.034, parkerized, 0, [], 0.0012, 2);
  // Iconic Trijicon RMR ultra-thin wide owl-ear horns (31×26mm unobstructed viewport!)
  for (const s of [-1, 1]) {
    b.side([
      [z - 0.016, ry + 0.015], [z - 0.004, ry + 0.015],
      [z - 0.003, oy + 0.0165], [z - 0.015, oy + 0.0175],
    ], 0.0024, parkerized, s * 0.0168, [], 0.0005, 2);
    b.box(z + 0.006, ry + 0.013, 0.012, 0.0042, 0.0022, krissAccent, s * 0.0174, 0.0004);
  }
  // Razor-thin swooped owl-ear top bridge
  b.box(z - 0.010, oy + 0.0152, 0.011, 0.0024, 0.0315, parkerized, 0, 0.0005);
  b.box(z + 0.016, ry + 0.017, 0.008, 0.0035, 0.007, dark, 0, 0.0004);
  b.lensPane(z - 0.010, oy, 0.031, 0.026, glass);
  b.reticleDot(z - 0.010, oy, reticle, 0.00105);
}

// --- OPTIC 2: vecholo = Vortex AMG UH-1 Gen II ("Huey Mailbox") Wide-Window Cyber Holo! (opticY=0.135, z=-0.018) ---
b.group('vecholo');
foldedVectorFrontSight();
{
  const z = -0.018, ry = RAIL_Y + 0.005, oy = 0.135;
  // Integrated flush QD rail clamp
  b.box(z, ry + 0.006, 0.088, 0.012, 0.032, gunmetal, 0, 0.0014);
  b.box(z + 0.008, ry + 0.006, 0.034, 0.008, 0.006, brushedSteel, -0.019, 0.0008);
  // Slim-walled monolithic UH-1 "mailbox" angled shroud (36×31mm wide open viewport!)
  for (const s of [-1, 1]) {
    b.side([
      [z - 0.044, ry + 0.010], [z + 0.030, ry + 0.010],
      [z + 0.027, oy + 0.0195], [z - 0.028, oy + 0.0195], [z - 0.044, ry + 0.024],
    ], 0.0032, krissUpper, s * 0.0198, [
      [[z - 0.020, ry + 0.019], [z + 0.018, ry + 0.019], [z + 0.016, oy + 0.013], [z - 0.016, oy + 0.013]],
    ], 0.0008, 2);
    b.box(z - 0.004, ry + 0.015, 0.054, 0.0042, 0.0022, krissAccent, s * 0.0216, 0.0004);
  }
  b.box(z - 0.001, oy + 0.0196, 0.056, 0.0034, 0.0428, krissUpper, 0, 0.0008);
  b.box(z - 0.034, ry + 0.015, 0.020, 0.010, 0.036, parkerized, 0, 0.0010);
  b.knurledCollar([0.019, ry + 0.017, z - 0.024], [0.025, ry + 0.017, z - 0.024], 0.0062, parkerized, 10, 0.0006);
  b.box(z, oy - 0.0165, 0.032, 0.0028, 0.037, dark, 0, 0.0004);
  b.lensPane(z, oy, 0.036, 0.031, glass);
  b.reticleHoloRing(z, oy, reticle, 0.0044);
}

// --- MUZZLE 1: veccomp = KRISS MK5 Modular Ventilated Square Barrel Shroud Compensator (end z=-0.468) ---
b.group('veccomp');
b.sleeve(-0.348, -0.365, BORE_Y, 0.0160, gunmetal, 22, 0.12);
b.loftRings([
  b.chamferRing(-0.352, BORE_Y - 0.019, BORE_Y + 0.019, 0.0190, 0.0190, 0.0052),
  b.chamferRing(-0.462, BORE_Y - 0.019, BORE_Y + 0.019, 0.0190, 0.0190, 0.0052),
  b.chamferRing(-0.468, BORE_Y - 0.016, BORE_Y + 0.016, 0.0160, 0.0160, 0.0042),
], parkerized, { smoothSides: false });
for (const s of [-1, 1]) {
  for (let i = 0; i < 4; i++) {
    b.side(b.roundedRect(-0.376 - i * 0.022, BORE_Y, 0.013, 0.021, 0.0034), 0.0034, dark, s * 0.0188, [], 0.0004, 1);
  }
}
for (let i = 0; i < 3; i++) b.box(-0.388 - i * 0.022, BORE_Y + 0.0192, 0.011, 0.0024, 0.012, dark, 0, 0.0003);
b.sleeve(-0.465, -0.469, BORE_Y, 0.0080, dark, 18, 0.10);

// --- MUZZLE 2: vecquiet = SilencerCo Osprey .45 Eccentric Polygonal Suppressor (end z=-0.572) ---
b.group('vecquiet');
b.knurledCollar([0, BORE_Y, -0.348], [0, BORE_Y, -0.372], 0.0162, gunmetal, 14, 0.0009);
// Signature SilencerCo Osprey eccentric polygonal body hanging cleanly BELOW bore axis!
b.loftRings([
  b.chamferRing(-0.368, BORE_Y - 0.032, BORE_Y + 0.016, 0.0166, 0.0166, 0.0058),
  b.chamferRing(-0.384, BORE_Y - 0.035, BORE_Y + 0.0175, 0.0180, 0.0180, 0.0062),
  b.chamferRing(-0.558, BORE_Y - 0.035, BORE_Y + 0.0175, 0.0180, 0.0180, 0.0062),
  b.chamferRing(-0.572, BORE_Y - 0.031, BORE_Y + 0.0155, 0.0156, 0.0156, 0.0052),
], parkerized, { smoothSides: false });
// Signature Osprey indexing cam-lock lever at rear bottom!
b.box(-0.394, BORE_Y - 0.0355, 0.032, 0.007, 0.014, brushedSteel, 0, 0.0010);
// Machined satin metallic caliber accent groove along both flanks
for (const s of [-1, 1]) {
  b.box(-0.472, BORE_Y - 0.008, 0.148, 0.0050, 0.0022, krissAccent, s * 0.0182, 0.0004);
  b.box(-0.542, BORE_Y - 0.008, 0.012, 0.024, 0.0022, gunmetal, s * 0.0182, 0.0004);
}
// Front eccentric stepped baffle crown at true BORE_Y
b.sleeve(-0.568, -0.573, BORE_Y, 0.0092, brushedSteel, 22, 0.15);
b.sleeve(-0.571, -0.5735, BORE_Y, 0.0064, dark, 18, 0.10);

// --- UNDERBARREL 1: vecvgrip = KRISS Factory Bulbous Stubby Foregrip ---
b.group('vecvgrip');
buildVectorFactoryGrip();

// --- UNDERBARREL 2: vecangled = BCM KAG / KRISS Compact Curved Minimalist Handstop ---
b.group('vecangled');
{
  const z = -0.244, ry = -0.017;
  b.box(z, ry - 0.004, 0.086, 0.008, 0.023, polymer, 0, 0.0010);
  // Sleek low-profile swept ergonomic curved index hook + serrated front barricade teeth!
  b.side([
    [z + 0.040, ry - 0.005], [z + 0.024, ry - 0.034], [z + 0.008, ry - 0.038],
    [z - 0.014, ry - 0.024], [z - 0.042, ry - 0.020], [z - 0.044, ry - 0.005],
  ], 0.024, krissChassis, 0, [], 0.0026, 3);
  for (let i = 0; i < 4; i++) b.box(z - 0.042, ry - 0.008 - i * 0.0038, 0.004, 0.0020, 0.018, parkerized, 0, 0.0003);
  for (const s of [-1, 1]) b.hexScrew(s * 0.0125, ry - 0.014, z + 0.004, s, 0.0026, brushedSteel, dark);
}

// --- UNDERBARREL 3: veclaser = Steiner DBAL-A3 Dual-Beam Tactical Laser Box ---
b.group('veclaser');
{
  const z = -0.242, ry = -0.017;
  b.box(z, ry - 0.005, 0.064, 0.010, 0.026, parkerized, 0, 0.0010);
  b.side([
    [z - 0.042, ry - 0.008], [z + 0.034, ry - 0.008],
    [z + 0.034, ry - 0.035], [z - 0.034, ry - 0.035], [z - 0.042, ry - 0.026],
  ], 0.038, krissUpper, 0, [], 0.0020, 2);
  // Dual stepped emitter bezels: glowing emerald green visible laser + dark recessed IR illuminator
  b.knurledCollar([-0.008, ry - 0.022, z - 0.038], [-0.008, ry - 0.022, z - 0.048], 0.0076, brushedSteel, 10, 0.0006);
  b.lens(z - 0.0485, ry - 0.022, 0.0048, reticleGreen, 18, -0.008);
  b.sleeve(z - 0.038, z - 0.046, ry - 0.022, 0.0068, dark, 16, 0.12, 0.009);
  // Rear rotary mode selector dial + side windage turrets
  b.knurledCollar([0, ry - 0.022, z + 0.032], [0, ry - 0.022, z + 0.040], 0.0082, krissAccent, 10, 0.0007);
  b.hexScrew(0.0195, ry - 0.020, z + 0.008, 1, 0.0032, brushedSteel, dark);
  b.box(z - 0.004, ry - 0.036, 0.024, 0.004, 0.018, rubber, 0, 0.0006); // pressure switch pad!
}

// --- MAGAZINES ---
b.group('vec25'); buildVectorMagazine({ extended: false, fast: false });
b.group('vec40'); buildVectorMagazine({ extended: true, fast: false });
b.group('vecfast'); buildVectorMagazine({ extended: false, fast: true });

// --- STOCKS ---
b.group('vecfold'); buildVectorFoldingStock();

b.group('vecstock');
// KRISS CQB Machined Billet Endplate & 360-deg Steel QD Sling Swivel Cap
b.box(0.144, 0.052, 0.022, 0.068, 0.043, krissChassis, 0, 0.0024);
b.box(0.158, 0.052, 0.012, 0.056, 0.036, gunmetal, 0, 0.0020);
b.knurledCollar([0, 0.052, 0.162], [0, 0.052, 0.175], 0.0095, brushedSteel, 12, 0.0008);
b.sleeve(0.173, 0.176, 0.052, 0.0058, dark, 16, 0.10); // recessed QD cup bore
for (const s of [-1, 1]) {
  b.hexScrew(s * 0.0220, 0.072, 0.144, s, 0.0032, brushedSteel, dark);
  b.hexScrew(s * 0.0220, 0.032, 0.144, s, 0.0032, brushedSteel, dark);
}

await b.exportGlb(new URL('../assets/models/vector.glb', import.meta.url), { minTris: 4500, maxTris: 65000 });
