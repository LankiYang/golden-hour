// Photo-referenced AAA Mk 14 Mod 0 EBR (Enhanced Battle Rifle · SAGE M14ALCS · 7.62×51mm NATO)
// & 12 independently sculpted bespoke attachments.
// Referenced directly against official US Navy Mk 14 Mod 0 EBR side profile (scratch/weapon-refs/ref-mk14.jpg):
//   - SAGE International M14ALCS CNC-machined dark-gunmetal aluminum chassis with horizontal side flute & rear mini-rail
//   - Oversized contoured rubberized black SAGE mid-handguard grip sleeve with diagonal front bevel & 3 Allen bolts
//   - Open-top forged steel M14 receiver exposing gleaming rotating bolt, hooked op-rod charging handle & National Match sights
//   - Exposed 18" heavy match barrel + parallel under-barrel M14 gas cylinder + winged front sight + SEI Vortex 4-prong hider
//   - Iconic SAGE dual-rod notched telescoping stock + cantilevered Kydex cheek rest + perforated triangular buttplate bracket
//   - ALL 12 attachments independently sculpted (Trijicon ACOG TA11 3.5×35, US Navy Leupold Mark 4 LR/T M3 with OD rings,
//     gold front accent ring & angled rear ocular illumination drum, SEI Good Iron brake, SEI M14DC suppressor,
//     Harris S-BRM exposed-coil-spring bipod, KAC ribbed broomhandle foregrip, KAC 11-rib covers + barricade stop,
//     20/30/Fast M14 mags, SAGE EBR & Collapsed CQB stocks)

import { MeshStandardMaterial, Vector2 } from 'three';
import {
  createSurfaceTextures, createMarkingTexture, createCommonMaterials, createWeaponBuilder,
} from './weapon-source/weapon-kit.mjs';

const tex = createSurfaceTextures(0x14eb80);
const common = createCommonMaterials(tex);

// Authentic US Navy Mk 14 Mod 0 EBR Dark Slate-Gunmetal SAGE CNC Chassis Palette
const sageChassis = new MeshStandardMaterial({
  name: 'SAGE anodized aluminum chassis', color: 0x48505c, metalness: 0.72, roughness: 0.35,
  normalMap: tex.anodizedNormal, normalScale: new Vector2(0.24, 0.24), vertexColors: true,
});
const sageRail = new MeshStandardMaterial({
  name: 'SAGE machined Picatinny rail', color: 0x333a43, metalness: 0.76, roughness: 0.38,
  normalMap: tex.metalNormal, normalScale: new Vector2(0.26, 0.26), vertexColors: true,
});
const kydexPanel = new MeshStandardMaterial({
  name: 'Kydex cheek & grip sleeve', color: 0x1a1d22, metalness: 0.05, roughness: 0.74,
  normalMap: tex.gripNormal, normalScale: new Vector2(0.58, 0.58), vertexColors: true,
});

function makeMk14MarkingMat(side) {
  const map = createMarkingTexture(512, 96, (ctx) => {
    ctx.fillStyle = 'rgba(218, 224, 232, 0.86)';
    if (side === 'left') {
      ctx.font = 'bold 38px monospace';
      ctx.fillText('MK 14 MOD 0 EBR', 22, 44);
      ctx.font = 'bold 22px monospace';
      ctx.fillStyle = 'rgba(186, 196, 208, 0.82)';
      ctx.fillText('NSWC CRANE · 7.62×51 NATO', 22, 80);
    } else {
      ctx.font = 'bold 34px monospace';
      ctx.fillText('SAGE M14ALCS', 24, 44);
      ctx.font = 'bold 22px monospace';
      ctx.fillText('US NAVY · SN 14-0882', 24, 80);
    }
  });
  return new MeshStandardMaterial({
    name: `Mk14 markings ${side}`, map, transparent: true, alphaTest: 0.05,
    roughness: 0.46, metalness: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  });
}
const markL = makeMk14MarkingMat('left');
const markR = makeMk14MarkingMat('right');

const b = createWeaponBuilder({
  rootName: 'MK14_EBR',
  factorySceneName: 'Mk14 EBR factory',
  attachmentSceneName: 'Mk14 EBR attachments',
  partNames: ['Receiver', 'Barrel', 'Handguard', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Underbarrel'],
  metalMaterials: [sageChassis, sageRail, common.parkerized, common.gunmetal, common.oliveMount, common.goldAccent],
  polymerMaterials: [kydexPanel, common.polymer, common.gripPolymer],
});

const {
  parkerized, gunmetal, brushedSteel, dark, polymer, gripPolymer,
  rubber, brass, goldAccent, oliveMount, glass, reticle, reticleGreen, sightWhite,
} = common;
const BORE_Y = 0.054;
const RAIL_Y = 0.092;

// =========================================================================
// 1. SAGE M14ALCS CNC LOWER CHASSIS & OPEN-TOP FORGED M14 RECEIVER
// =========================================================================
b.setPart(b.parts.Receiver);

// Full-length CNC-machined SAGE lower chassis bed (z=+0.146 to z=-0.488)
b.side([
  [-0.488, 0.022],
  [-0.156, 0.018],
  [-0.146, -0.016],
  [-0.036, -0.016],
  [-0.022, -0.002],
  [0.064, -0.002],
  [0.088, -0.015],
  [0.146, -0.015],
  [0.146, 0.052],
  [0.084, 0.056],
  [-0.156, 0.056],
  [-0.172, 0.068],
  [-0.488, 0.068],
], 0.042, sageChassis, 0, [], 0.0022, 2);

// Signature sleek elongated horizontal CNC receiver side flute + Allen fasteners (per ref-mk14.jpg!)
for (const s of [-1, 1]) {
  b.side(b.roundedRect(-0.028, 0.032, 0.215, 0.016, 0.006), 0.0038, sageRail, s * 0.0212, [], 0.0007, 2);
  b.side(b.roundedRect(-0.028, 0.032, 0.195, 0.007, 0.003), 0.0030, dark, s * 0.0224, [], 0.0004, 1);
  // 3-hole grip-block stock clamp rivets right above pistol grip (prominent in ref-mk14.jpg!)
  for (const hz of [0.096, 0.114, 0.132]) {
    b.hexScrew(s * 0.0218, 0.018, hz, s, 0.0034, brushedSteel, dark);
  }
  b.hexScrew(s * 0.0218, 0.036, -0.142, s, 0.0032, brushedSteel, dark);
}
// Signature rear stub Picatinny rail behind receiver heel (z=+0.088..+0.140, clearly visible in ref-mk14.jpg!)
b.picatinnyRail({ zStart: 0.140, zEnd: 0.088, y: 0.052, orient: 'top', matBase: sageRail, matTeeth: gunmetal, pitch: 0.011, width: 0.021, height: 0.0068 });

// Classic OPEN-TOP FORGED STEEL M14 RECEIVER sitting inside the SAGE aluminum bed!
for (const s of [-1, 1]) {
  b.side([
    [-0.165, 0.050], [0.072, 0.050], [0.072, 0.086],
    [0.026, 0.086], [0.014, 0.074], [-0.102, 0.074], [-0.116, 0.086], [-0.165, 0.086],
  ], 0.0078, parkerized, s * 0.0155, [], 0.0010, 2);
}
// Front receiver ring + rear stripper-clip dovetail bridge + rear vertical tang
b.box(-0.140, 0.068, 0.052, 0.034, 0.038, parkerized, 0, 0.0014);
b.box(0.046, 0.068, 0.048, 0.034, 0.038, parkerized, 0, 0.0014);
b.box(0.082, 0.068, 0.010, 0.030, 0.028, parkerized, 0, 0.0010);

// Recessed bolt trough & GLEAMING BRUSHED-STEEL ROTATING M14 BOLT + extractor lug!
b.box(-0.044, 0.058, 0.125, 0.014, 0.024, dark, 0, 0.0005);
b.sleeve(0.018, -0.106, 0.068, 0.0114, brushedSteel, 24, 0.08);
b.box(-0.046, 0.076, 0.065, 0.006, 0.014, brushedSteel, 0, 0.0006);
b.box(-0.088, 0.077, 0.018, 0.007, 0.018, gunmetal, 0.006, 0.0006); // bolt roller/extractor

// Signature curved right-side M14 OPERATING ROD & HOOKED CHARGING HANDLE!
b.rod([0.0215, 0.054, -0.055], [0.0215, 0.054, -0.265], 0.0052, gunmetal, 14);
b.side([
  [-0.072, 0.050], [-0.040, 0.050], [-0.036, 0.066], [-0.062, 0.068],
], 0.012, parkerized, 0.0245, [], 0.0014, 2);
b.rod([0.025, 0.060, -0.052], [0.043, 0.064, -0.045], 0.0052, brushedSteel, 14);
b.sleeve(-0.041, -0.050, 0.064, 0.0068, parkerized, 14, 0.16, 0.043);

// Classic M14 trigger guard, paddle mag release & Garand-style trigger safety bar
b.side([
  [-0.032, -0.002], [-0.024, -0.038], [0.062, -0.038], [0.072, -0.002],
  [0.062, -0.002], [0.052, -0.030], [-0.016, -0.030], [-0.022, -0.002],
], 0.015, parkerized, 0, [], 0.0012, 2);
b.side([[0.020, 0.000], [0.028, 0.000], [0.022, -0.025], [0.014, -0.023]], 0.0055, brushedSteel, 0, [], 0.0006, 1);
b.rotatedBox(-0.036, -0.024, 0, 0.012, 0.026, 0.016, 0.25, parkerized, 0.0010);
b.box(-0.012, -0.026, 0.014, 0.008, 0.018, gunmetal, 0, 0.0008);

// Silky-smooth contoured Ergo/AR EBR pistol grip (NO boxy side slab!)
b.sculptedGrip({
  zTop: 0.098, yTop: -0.004, angle: 0.34, len: 0.114,
  matGrip: gripPolymer, matCap: polymer, matTrim: dark, fingerNub: true, beavertail: true,
});

// Laser-etched US Navy Mk 14 Mod 0 EBR markings (positioned cleanly above CNC side flute)
b.decalPlane(-0.0216, 0.049, 0.015, 0.112, 0.016, -1, markL);
b.decalPlane(0.0216, 0.049, 0.015, 0.112, 0.016, 1, markR);

// =========================================================================
// 2. SAGE QUAD-RAIL FOREND, SLOTTED HEAT SHIELD & CONTOURED KYDEX GRIP SLEEVE
// =========================================================================
b.setPart(b.parts.Handguard);

// CNC upper aluminum handguard shield arching over barrel (z=-0.165..-0.484)
b.loftRings([
  b.chamferRing(-0.165, 0.056, 0.088, 0.0196, 0.0220, 0.0048),
  b.chamferRing(-0.484, 0.056, 0.088, 0.0190, 0.0214, 0.0048),
], sageChassis, { smoothSides: false });

// Signature EBR elongated upper cooling slots + oversized contoured matte-black SAGE grip sleeve (per ref-mk14.jpg!)
for (const s of [-1, 1]) {
  // Long slotted rectangular CNC cooling vents along upper handguard flanks revealing heavy barrel
  for (let i = 0; i < 6; i++) {
    const zv = -0.194 - i * 0.046;
    b.side(b.roundedRect(zv, 0.074, 0.032, 0.0095, 0.0038), 0.0038, dark, s * 0.0198, [], 0.0005, 1);
  }
  // *** SIGNATURE OVERSIZED CONTOURED BLACK SAGE MID-HANDGUARD GRIP SLEEVE (diagonal front bevel + 3 Allen bolts!) ***
  b.side([
    [-0.162, 0.014], [-0.344, 0.014], [-0.362, 0.034],
    [-0.326, 0.066], [-0.168, 0.066], [-0.162, 0.058],
  ], 0.0062, kydexPanel, s * 0.0222, [], 0.0018, 2);
  // 3 distinct flush Allen fasteners along grip sleeve (straight out of ref-mk14.jpg!)
  for (const gz of [-0.196, -0.258, -0.318]) {
    b.hexScrew(s * 0.0252, 0.054, gz, s, 0.0028, brushedSteel, dark);
  }
  // Forward 3 & 9 o'clock CNC Picatinny rails ahead of sculpted grip sleeve (z=-0.354..-0.482)
  b.picatinnyRail({ zStart: -0.354, zEnd: -0.482, y: 0.046, x: s * 0.0210, orient: s > 0 ? 'right' : 'left', matBase: sageRail, matTeeth: gunmetal, pitch: 0.0115, width: 0.0195, height: 0.0064 });
}
// Under-sleeve ergonomic belly wrap uniting left & right SAGE grip panels cleanly
b.box(-0.254, 0.016, 0.180, 0.008, 0.048, kydexPanel, 0, 0.0022);

// Continuous top Picatinny rail along forend (z=-0.166..-0.482) & bottom 6 o'clock rail ahead of grip sleeve
b.picatinnyRail({ zStart: -0.166, zEnd: -0.482, y: 0.0875, orient: 'top', matBase: sageRail, matTeeth: gunmetal, pitch: 0.0112, width: 0.0215, height: 0.0072 });
b.picatinnyRail({ zStart: -0.346, zEnd: -0.482, y: 0.020, orient: 'bottom', matBase: sageRail, matTeeth: gunmetal, pitch: 0.0115, width: 0.021, height: 0.0064 });

// =========================================================================
// 3. EXPOSED 18" HEAVY BARREL & DISTINCT UNDER-BARREL M14 GAS CYLINDER!
// =========================================================================
b.setPart(b.parts.Barrel);

b.sleeve(-0.165, -0.485, BORE_Y, 0.0132, parkerized, 22, 0.04);
b.tube([
  [0.00, 0.0132], [0.22, 0.0124], [0.76, 0.0118],
  [0.80, 0.0135], [0.96, 0.0112], [1.00, 0.0106], [1.00, 0.0055], [0.92, 0.0055],
], [0, BORE_Y, -0.482], [0, BORE_Y, -0.720], parkerized, 28);

// *** UNMISTAKABLE UNDER-BARREL M14 TUBULAR GAS CYLINDER & FRONT HEX GAS PLUG (per ref-mk14.jpg!) ***
b.sleeve(-0.478, -0.652, 0.024, 0.0094, gunmetal, 22, 0.08);
b.sleeve(-0.650, -0.674, 0.024, 0.0114, parkerized, 20, 0.14);
b.sleeve(-0.672, -0.686, 0.024, 0.0072, brushedSteel, 6, 0.12); // hex gas nut!
for (const zb of [-0.512, -0.635]) {
  b.side([[zb - 0.010, 0.014], [zb + 0.010, 0.014], [zb + 0.010, 0.068], [zb - 0.010, 0.068]], 0.022, parkerized, 0, [], 0.0012, 2);
}
// Front sling swivel loop dangling beneath gas cylinder lock
b.box(-0.625, 0.008, 0.016, 0.012, 0.008, gunmetal, 0, 0.0008);
b.rod([-0.010, 0.002, -0.625], [0.010, 0.002, -0.625], 0.0024, brushedSteel, 10);

// Classic M14 National Match winged front sight base mounted at z=-0.664
b.side([[-0.678, 0.056], [-0.648, 0.056], [-0.654, 0.094], [-0.672, 0.094]], 0.016, parkerized, 0, [], 0.0010, 2);
for (const s of [-1, 1]) {
  b.side([[-0.672, 0.090], [-0.656, 0.090], [-0.659, 0.132], [-0.669, 0.132]], 0.0030, parkerized, s * 0.0076, [], 0.0005, 1);
}
b.box(-0.664, 0.110, 0.005, 0.028, 0.0024, parkerized, 0, 0.0003);
b.box(-0.664, 0.125, 0.0024, 0.0024, 0.0024, sightWhite, 0, 0.0002);

// =========================================================================
// 4. FACTORY SEI VORTEX 4-PRONG FLASH HIDER (tip z=-0.798)
// =========================================================================
b.setPart(b.parts.Muzzle);
b.sleeve(-0.716, -0.738, BORE_Y, 0.0140, gunmetal, 24, 0.12);
for (let i = 0; i < 4; i++) {
  const a0 = (i / 4) * Math.PI * 2 + Math.PI / 4;
  const a1 = a0 + 0.16; // subtle SEI Vortex helical twist!
  b.rod(
    [Math.cos(a0) * 0.0102, BORE_Y + Math.sin(a0) * 0.0102, -0.736],
    [Math.cos(a1) * 0.0102, BORE_Y + Math.sin(a1) * 0.0102, -0.798],
    0.0036, parkerized, 10,
  );
}
b.sleeve(-0.736, -0.742, BORE_Y, 0.0072, dark, 18, 0.10);

// =========================================================================
// 5. ICONIC SAGE EBR DUAL-ROD TELESCOPING STOCK + CANTILEVERED KYDEX CHEEK REST!
// =========================================================================
function buildMk14EbrStock() {
  const zRear = 0.410;
  // CNC rear stock lock block & release lever
  b.box(0.154, 0.020, 0.026, 0.068, 0.044, sageChassis, 0, 0.0020);
  b.box(0.154, -0.016, 0.022, 0.012, 0.020, parkerized, 0, 0.0010);

  // *** SIGNATURE TWIN PARALLEL NOTCHED STEEL TELESCOPING RODS (per ref-mk14.jpg!) ***
  for (const s of [-1, 1]) {
    b.rod([s * 0.0205, 0.018, 0.152], [s * 0.0205, 0.018, zRear - 0.012], 0.0068, brushedSteel, 16);
    for (let i = 0; i < 6; i++) {
      b.box(0.194 + i * 0.028, 0.018, 0.0045, 0.0095, 0.004, dark, s * 0.0248, 0.0003);
    }
    b.rod([s * 0.0155, 0.002, 0.158], [s * 0.0155, -0.006, zRear - 0.026], 0.0038, sageRail, 12);
  }

  // *** SIGNATURE REAR-MOUNTED CANTILEVERED BLACK KYDEX CHEEK REST (matched to ref-mk14.jpg!) ***
  const cz0 = 0.258, cz1 = 0.400, cheekY = 0.082;
  b.box(cz1 - 0.018, (0.022 + cheekY) * 0.5, 0.022, cheekY - 0.016, 0.028, parkerized, 0, 0.0012);
  for (const s of [-1, 1]) {
    b.hexScrew(s * 0.0185, cheekY - 0.016, cz1 - 0.018, s, 0.0038, brushedSteel, dark);
  }
  b.loftRings([
    b.ovalRing(cz0, cheekY - 0.005, 0.020, 0.0115, 22, { botFlat: 0.45 }),
    b.ovalRing(cz0 + 0.024, cheekY, 0.0225, 0.0148, 22, { botFlat: 0.45 }),
    b.ovalRing(cz1 - 0.014, cheekY, 0.0230, 0.0148, 22, { botFlat: 0.45 }),
    b.ovalRing(cz1, cheekY - 0.004, 0.0215, 0.0128, 22, { botFlat: 0.45 }),
  ], kydexPanel, { smoothSides: true });

  // *** ICONIC 4-HOLE PERFORATED SKELETONIZED TRIANGULAR ALUMINUM BUTTPLATE BRACKET (per ref-mk14.jpg!) ***
  const b0 = zRear - 0.042;
  b.side([
    [b0, 0.056], [zRear, 0.058], [zRear, -0.060], [b0 + 0.014, -0.054], [b0, -0.016],
  ], 0.030, sageChassis, 0, [], 0.0022, 2);
  for (const [hz, hy, hr] of [
    [zRear - 0.018, 0.034, 0.0080],
    [zRear - 0.020, 0.008, 0.0075],
    [zRear - 0.017, -0.018, 0.0070],
    [zRear - 0.014, -0.042, 0.0062],
  ]) {
    b.tube([[0, 0], [0, hr], [1, hr], [1, 0]], [-0.016, hy, hz], [0.016, hy, hz], dark, 16);
  }

  // Thick contoured black rubber EBR recoil buttpad
  b.loftRings([
    b.ovalRing(zRear, 0.000, 0.0195, 0.066, 22, { pinchTop: 0.88 }),
    b.ovalRing(zRear + 0.022, 0.000, 0.0185, 0.064, 22, { pinchTop: 0.88 }),
  ], rubber, { smoothSides: true });
  for (let i = 0; i < 7; i++) {
    b.box(zRear + 0.023, -0.048 + i * 0.016, 0.004, 0.0048, 0.028, dark, 0, 0.0006);
  }
}

// Distinct Collapsed SAGE CQB Stock with low-profile CTR-style cheek saddle & QD sling cup!
function buildMk14CompactStock() {
  const zRear = 0.312;
  b.box(0.154, 0.020, 0.026, 0.068, 0.044, sageChassis, 0, 0.0020);
  b.box(0.154, -0.016, 0.022, 0.012, 0.020, parkerized, 0, 0.0010);
  // Shortened collapsed dual steel guide rods
  for (const s of [-1, 1]) {
    b.rod([s * 0.0205, 0.018, 0.152], [s * 0.0205, 0.018, zRear - 0.008], 0.0068, brushedSteel, 16);
    for (let i = 0; i < 3; i++) {
      b.box(0.190 + i * 0.026, 0.018, 0.0045, 0.009, 0.004, dark, s * 0.0248, 0.0003);
    }
  }
  // Compact sloped CTR-style CQB cheek saddle & friction-lock A-frame lower strut
  b.side([
    [0.195, 0.064], [zRear, 0.062], [zRear, -0.048], [0.278, -0.048], [0.195, 0.006],
  ], 0.026, polymer, 0, [
    [[0.222, 0.044], [0.292, 0.044], [0.292, -0.022], [0.222, 0.014]],
  ], 0.0022, 2);
  for (const s of [-1, 1]) {
    b.tube([[0, 0.0080], [0.8, 0.0080], [1, 0.0066], [1, 0.0042], [0.2, 0.0042]],
      [s * 0.012, 0.046, 0.288], [s * 0.0158, 0.046, 0.288], brushedSteel, 16); // outward QD socket!
    b.tube([[0, 0], [1, 0.0042]], [s * 0.013, 0.046, 0.288], [s * 0.0154, 0.046, 0.288], dark, 12);
  }
  b.loftRings([
    b.ovalRing(0.198, 0.068, 0.0175, 0.009, 20, { botFlat: 0.45 }),
    b.ovalRing(0.298, 0.066, 0.0175, 0.009, 20, { botFlat: 0.45 }),
  ], kydexPanel, { smoothSides: true });
  b.loftRings([
    b.ovalRing(zRear, 0.007, 0.0185, 0.058, 22, { pinchTop: 0.88 }),
    b.ovalRing(zRear + 0.016, 0.007, 0.0175, 0.056, 22, { pinchTop: 0.88 }),
  ], rubber, { smoothSides: true });
}

b.setPart(b.parts.Stock);
buildMk14EbrStock();

// =========================================================================
// 6. STRAIGHT 20-RD / 30-RD / FAST PARKERIZED STEEL M14 7.62×51mm MAGAZINES
// =========================================================================
function buildMk14Magazine({ extended = false, fast = false } = {}) {
  const height = extended ? 0.232 : 0.158;
  const zMid = -0.092;
  const yTop = -0.010;
  const yMid = yTop - height * 0.5;
  const magLen = 0.088;
  const magW = 0.029;

  b.loftRings([
    b.chamferRing(zMid - magLen * 0.5, yTop - height, yTop, magW * 0.5, magW * 0.5, 0.0024),
    b.chamferRing(zMid + magLen * 0.5, yTop - height, yTop, magW * 0.5, magW * 0.5, 0.0024),
  ], parkerized, { smoothSides: false });

  // Classic M14 rear rock-in locking lug & front retention tab
  b.box(zMid + magLen * 0.5 + 0.002, yTop - 0.018, 0.006, 0.016, 0.016, gunmetal, 0, 0.0006);
  b.box(zMid - magLen * 0.5 - 0.002, yTop - 0.014, 0.004, 0.010, 0.012, brushedSteel, 0, 0.0004);
  for (const s of [-1, 1]) {
    b.box(zMid - 0.018, yMid - 0.004, 0.010, height * 0.84, 0.0028, gunmetal, s * (magW * 0.49), 0.0005);
    if (extended) {
      b.box(zMid + 0.016, yMid - 0.004, 0.010, height * 0.84, 0.0028, gunmetal, s * (magW * 0.49), 0.0005);
    }
    if (fast) {
      b.box(zMid + 0.010, yMid - 0.012, 0.015, 0.074, 0.0024, dark, s * (magW * 0.50), 0.0003);
      for (let r = 0; r < 5; r++) {
        b.box(zMid + 0.010, yMid - 0.040 + r * 0.014, 0.010, 0.0052, 0.0020, brass, s * (magW * 0.515), 0.0002);
      }
    }
  }
  if (extended) {
    // Riveted steel collar sleeve + heavy rubber anti-drop bumper on 30-rd extended mag!
    b.box(zMid, yTop - height + 0.036, magLen + 0.006, 0.036, magW + 0.005, sageChassis, 0, 0.0014);
    b.box(zMid, yTop - height - 0.008, magLen + 0.010, 0.016, magW + 0.008, rubber, 0, 0.0018);
  } else {
    b.box(zMid, yTop - height - 0.005, magLen + 0.006, 0.010, magW + 0.005, gunmetal, 0, 0.0014);
  }
  if (fast) {
    // Tactical Olive-Drab quick-draw pull-loop strap matching Leupold OD rings!
    b.side([
      [zMid - 0.026, yTop - height - 0.008],
      [zMid + 0.026, yTop - height - 0.008],
      [zMid + 0.031, yTop - height - 0.042],
      [zMid - 0.031, yTop - height - 0.042],
    ], 0.019, oliveMount, 0, [
      [[zMid - 0.017, yTop - height - 0.016], [zMid + 0.017, yTop - height - 0.016],
        [zMid + 0.020, yTop - height - 0.033], [zMid - 0.020, yTop - height - 0.033]],
    ], 0.0018, 2);
  }
}
b.setPart(b.parts.Magazine);
buildMk14Magazine();

// =========================================================================
// 7. FACTORY CLASSIC M14 NATIONAL MATCH REAR PEEP SIGHT (y=0.125)
// =========================================================================
b.setPart(b.parts.Optic);
b.box(0.055, 0.095, 0.032, 0.020, 0.032, parkerized, 0, 0.0012);
for (const s of [-1, 1]) {
  b.side([[0.046, 0.098], [0.064, 0.098], [0.061, 0.134], [0.049, 0.134]], 0.0040, parkerized, s * 0.0108, [], 0.0006, 1);
  b.knurledCollar([s * 0.016, 0.096, 0.055], [s * 0.028, 0.096, 0.055], 0.0104, gunmetal, 14, 0.0008);
  b.box(0.062, 0.125, 0.0012, 0.0022, 0.0022, sightWhite, s * 0.0108, 0.0002);
}
b.hollowTube(0.060, 0.050, 0.125, 0.0054, 0.0078, parkerized, 22);

// =========================================================================
// 8. FACTORY CLASSIC HARRIS S-BRM EXPOSED-COIL-SPRING BIPOD!
// =========================================================================
function buildHarrisSbrmBipod() {
  const z = -0.448, ry = 0.013;
  // Sling-stud Picatinny rail adapter + contoured Harris saddle cradle + rear Pod-Loc tension lever!
  b.box(z, ry - 0.008, 0.052, 0.016, 0.030, parkerized, 0, 0.0012);
  b.box(z, ry - 0.021, 0.038, 0.015, 0.046, gunmetal, 0, 0.0016);
  b.rod([0, ry - 0.022, z + 0.018], [0, ry - 0.036, z + 0.034], 0.0045, brushedSteel, 10); // Pod-Loc lever!
  for (const s of [-1, 1]) {
    // Classic Harris twin stamped steel leg brackets + notched telescoping legs folded forward!
    b.rod([s * 0.024, ry - 0.022, z], [s * 0.028, ry - 0.018, z - 0.178], 0.0070, parkerized, 16);
    // *** SIGNATURE EXPOSED SILVER EXTERNAL HELICAL RETURN COIL SPRINGS (iconic Harris S-BRM look!) ***
    const spStart = [s * 0.019, ry - 0.010, z - 0.008];
    const spEnd = [s * 0.025, ry - 0.018, z - 0.088];
    b.rod(spStart, spEnd, 0.0026, dark, 8); // inner guide shaft
    for (let c = 0; c < 11; c++) {
      const t = (c + 0.5) / 11;
      const sx = spStart[0] + (spEnd[0] - spStart[0]) * t;
      const sy = spStart[1] + (spEnd[1] - spStart[1]) * t;
      const sz = spStart[2] + (spEnd[2] - spStart[2]) * t;
      b.sleeve(sz - 0.0020, sz + 0.0020, sy, 0.0052, brushedSteel, 12, 0.25, sx);
    }
    // Machined notched leg-height rings + side quick-deploy latch button
    for (let n = 0; n < 5; n++) {
      b.sleeve(z - 0.095 - n * 0.015, z - 0.099 - n * 0.015, ry - 0.019, 0.0078, brushedSteel, 12, 0.20, s * 0.0265);
    }
    b.box(z - 0.090, ry - 0.019, 0.014, 0.014, 0.006, brushedSteel, s * 0.034, 0.0008); // spring release latch
    // Classic Harris flared conical flat-bottom rubber feet!
    b.tube([
      [0.00, 0.0075], [0.40, 0.0085], [0.85, 0.0138], [1.00, 0.0142], [1.00, 0],
    ], [s * 0.028, ry - 0.018, z - 0.172], [s * 0.028, ry - 0.018, z - 0.194], rubber, 18);
  }
}

b.setPart(b.parts.Underbarrel);
buildHarrisSbrmBipod();

// =========================================================================
// 9. ALL 12 INDEPENDENTLY SCULPTED MK 14 EBR ATTACHMENTS ('Mk14 EBR attachments')
// =========================================================================

// Cantilevered SAGE M14DCSB optic mount bridge spanning over the open-top M14 receiver
function buildSageOpticBridge() {
  b.side([
    [-0.172, 0.084], [0.046, 0.084], [0.046, 0.096], [-0.172, 0.096],
  ], 0.024, sageRail, 0, [], 0.0012, 2);
  b.box(-0.152, 0.080, 0.036, 0.016, 0.034, parkerized, 0, 0.0012);
  b.box(0.032, 0.080, 0.028, 0.016, 0.034, parkerized, 0, 0.0012);
  b.picatinnyRail({ zStart: 0.042, zEnd: -0.166, y: 0.095, orient: 'top', matBase: sageRail, matTeeth: gunmetal, pitch: 0.0112, width: 0.0215, height: 0.0070 });
}

// --- OPTIC 1: mk14prism = Trijicon ACOG TA11 3.5×35 Wide-Ocular Battle Prism (opticY=0.148, z=-0.042) ---
b.group('mk14prism');
buildSageOpticBridge();
{
  const z = -0.042, ry = RAIL_Y + 0.010, oy = 0.148;
  // Twin-thumbscrew TA51 high rail base sitting strictly below lens inner radius
  b.box(z + 0.004, ry + 0.008, 0.096, 0.016, 0.028, parkerized, 0, 0.0012);
  b.box(z + 0.004, ry + 0.019, 0.072, 0.008, 0.022, gunmetal, 0, 0.0010);
  for (const kz of [z - 0.026, z + 0.032]) {
    b.knurledCollar([-0.014, ry + 0.008, kz], [-0.024, ry + 0.008, kz], 0.0088, brushedSteel, 12, 0.0008);
  }

  // Distinctly ELONGATED TA11 3.5×35 stepped hourglass optical body with wide thin-rimmed ocular (rIn=0.0224, rOut=0.0256!)
  b.hollowTube(z + 0.076, z + 0.032, oy, 0.0224, 0.0256, gunmetal, 42);  // wide thin-bezel ocular eyepiece
  b.hollowTube(z + 0.036, z - 0.040, oy, 0.0185, 0.0218, gunmetal, 36);  // forged center prism waist
  b.hollowTube(z - 0.038, z - 0.106, oy, 0.0205, 0.0266, gunmetal, 38);  // big 35mm objective bell!
  b.hollowTube(z - 0.100, z - 0.112, oy, 0.0215, 0.0278, rubber, 34);    // objective anti-glare rim

  // Glowing EMERALD GREEN tritium/fiber-optic collector tube along upper spine + protective forged ribs!
  b.rod([0, oy + 0.0256, z - 0.004], [0, oy + 0.0256, z - 0.078], 0.0038, reticleGreen, 12);
  for (const s of [-1, 1]) {
    b.side([[z - 0.084, oy + 0.0205], [z + 0.006, oy + 0.0205], [z + 0.002, oy + 0.0305], [z - 0.080, oy + 0.0305]], 0.0032, sageChassis, s * 0.0062, [], 0.0005, 1);
  }
  b.knurledCollar([0.022, oy, z + 0.006], [0.032, oy, z + 0.006], 0.0086, parkerized, 12, 0.0007);
  b.knurledCollar([0, oy + 0.022, z + 0.022], [0, oy + 0.032, z + 0.022], 0.0086, parkerized, 12, 0.0007);

  b.lens(z - 0.098, oy, 0.0202, glass, 32);
  b.reticleChevron(z + 0.071, oy, reticleGreen);
}

// --- OPTIC 2: mk14scope = US Navy Leupold Mark 4 LR/T 3.5-10×40 M3 Wide-Ocular DMR Scope (opticY=0.156, z=-0.052) ---
b.group('mk14scope');
{
  const z = -0.052, ry = RAIL_Y + 0.003, oy = 0.156;
  // Classic US Navy Mk 14 rear stripper-clip dovetail riser block right behind open receiver action
  b.box(0.034, 0.092, 0.042, 0.016, 0.030, parkerized, 0, 0.0012);
  b.box(-0.156, 0.092, 0.036, 0.014, 0.028, sageRail, 0, 0.0010);

  // *** SIGNATURE TWIN TALL OLIVE-DRAB ANODIZED TACTICAL SPLIT RINGS straddling the open action (per ref-mk14.jpg!) ***
  for (const rz of [-0.152, 0.022]) {
    b.box(rz, (ry + oy - 0.021) * 0.5, 0.024, (oy - 0.021) - ry, 0.028, oliveMount, 0, 0.0014);
    b.box(rz, ry + 0.006, 0.028, 0.012, 0.034, oliveMount, 0, 0.0012);
    b.hexScrew(-0.0175, ry + 0.006, rz, -1, 0.0040, brushedSteel, dark);
    b.hollowTube(rz + 0.012, rz - 0.012, oy, 0.0186, 0.0238, oliveMount, 34);
    for (const s of [-1, 1]) {
      b.box(rz, oy, 0.022, 0.012, 0.007, oliveMount, s * 0.0236, 0.0008);
      b.hexScrew(s * 0.0272, oy + 0.003, rz, s, 0.0024, brushedSteel, dark);
    }
  }

  // *** LEUPOLD MARK 4 LR/T 3.5-10×40 M3 MATTE-BLACK 30mm BODY + GOLD FRONT RING + WIDE THIN-BEZEL OCULAR! ***
  b.hollowTube(z + 0.116, z - 0.120, oy, 0.0172, 0.0196, parkerized, 38);   // authentic slim 30mm main tube
  b.hollowTube(z - 0.096, z - 0.160, oy, 0.0180, 0.0268, parkerized, 40);   // flared 40mm objective bell
  b.hollowTube(z - 0.146, z - 0.154, oy, 0.0264, 0.0276, goldAccent, 38);   // iconic Leupold gold front ring!
  b.hollowTube(z - 0.154, z - 0.164, oy, 0.0195, 0.0274, rubber, 34);

  // Wide thin-walled tactical eyepiece bell (rIn=0.0252, rOut=0.0285 -> huge unobstructed sniper viewport!)
  b.hollowTube(z + 0.168, z + 0.110, oy, 0.0252, 0.0285, parkerized, 44);
  b.knurledCollar([0, oy, z + 0.114], [0, oy, z + 0.096], 0.0288, gunmetal, 18, 0.0010, { capped: false });

  // *** SIGNATURE ANGLED REAR OCULAR ILLUMINATION TURRET DRUM perched strictly outside ocular bell (oy+0.027)! ***
  b.knurledCollar([0, oy + 0.027, z + 0.138], [0, oy + 0.048, z + 0.144], 0.0144, parkerized, 16, 0.0011, { capped: true });
  b.tube([[0, 0], [0, 0.0122], [0.85, 0.0122], [1, 0.0102], [1, 0]], [0, oy + 0.046, z + 0.143], [0, oy + 0.052, z + 0.145], gunmetal, 18);

  // Hollow central turret housing collar + TALL EXPOSED KNURLED M3 TARGET TURRETS + GOLD LEUPOLD MEDALLION!
  b.hollowTube(z + 0.018, z - 0.022, oy, 0.0176, 0.0238, parkerized, 36);
  b.box(z - 0.002, oy + 0.022, 0.032, 0.006, 0.026, parkerized, 0, 0.0012);
  b.box(z - 0.002, oy, 0.032, 0.026, 0.006, parkerized, 0.022, 0.0012);
  b.box(z - 0.002, oy, 0.032, 0.026, 0.006, parkerized, -0.022, 0.0012);
  b.knurledCollar([0, oy + 0.023, z - 0.002], [0, oy + 0.045, z - 0.002], 0.0138, parkerized, 16, 0.0011, { capped: true });
  b.knurledCollar([0.023, oy, z - 0.002], [0.042, oy, z - 0.002], 0.0124, parkerized, 14, 0.0010, { capped: true });
  b.knurledCollar([-0.023, oy, z - 0.002], [-0.038, oy, z - 0.002], 0.0128, parkerized, 14, 0.0010, { capped: true });
  b.tube([[0, 0.0052], [1, 0.0052], [1, 0]], [-0.037, oy, z - 0.002], [-0.040, oy, z - 0.002], goldAccent, 14);

  b.lens(z - 0.150, oy, 0.0180, glass, 32);
  b.reticleMilDot(z + 0.156, oy, reticle, 0.038);
}

// --- MUZZLE 1: mk14brake = Smith Enterprise Good Iron Heavy Baffled M14 DMR Brake (tip z=-0.808) ---
b.group('mk14brake');
b.sleeve(-0.716, -0.734, BORE_Y, 0.0156, brushedSteel, 24, 0.14);
b.side([
  [-0.732, 0.034], [-0.806, 0.034], [-0.808, 0.044],
  [-0.808, 0.064], [-0.800, 0.074], [-0.732, 0.074],
], 0.044, parkerized, 0, [], 0.0020, 2);
// Twin massive trapezoidal blast baffle chambers + top anti-rise vent slots!
for (const zc of [-0.752, -0.784]) {
  for (const s of [-1, 1]) {
    b.side([
      [zc - 0.009, BORE_Y - 0.014], [zc + 0.009, BORE_Y - 0.014],
      [zc + 0.012, BORE_Y + 0.014], [zc - 0.012, BORE_Y + 0.014],
    ], 0.0036, dark, s * 0.0222, [], 0.0005, 1);
  }
  b.box(zc, BORE_Y + 0.0196, 0.010, 0.003, 0.014, dark, 0, 0.0004);
}
b.sleeve(-0.804, -0.8085, BORE_Y, 0.0074, dark, 18, 0.10);

// --- MUZZLE 2: mk14quiet = SEI M14DC Direct-Connect Heavy Navy Suppressor (tip z=-0.928) ---
b.group('mk14quiet');
b.knurledCollar([0, BORE_Y, -0.716], [0, BORE_Y, -0.748], 0.0235, gunmetal, 16, 0.0012);
b.tube([
  [0.00, 0.0222], [0.04, 0.0258], [0.95, 0.0258],
  [1.00, 0.0218], [1.00, 0.0078], [0.94, 0.0078],
], [0, BORE_Y, -0.746], [0, BORE_Y, -0.928], parkerized, 38);
// Stepped circumferential heat-dissipation cooling bands along heavy Navy tube
for (const zb of [-0.778, -0.816, -0.854, -0.892, -0.916]) {
  b.sleeve(zb - 0.005, zb + 0.005, BORE_Y, 0.0272, sageChassis, 34, 0.16);
}

// --- UNDERBARREL 1: mk14bipod = Classic Harris S-BRM Exposed-Coil-Spring Bipod ---
b.group('mk14bipod');
buildHarrisSbrmBipod();

// --- UNDERBARREL 2: mk14vgrip = Knight's Armament (KAC) Ribbed Cylindrical Broomhandle Foregrip! ---
b.group('mk14vgrip');
{
  const z = -0.398, ry = 0.013;
  // Classic KAC flared rail mount collar + forward steel locking pin
  b.box(z, ry - 0.008, 0.042, 0.016, 0.032, polymer, 0, 0.0015);
  b.box(z + 0.020, ry - 0.008, 0.006, 0.010, 0.022, brushedSteel, 0, 0.0006);
  // Iconic KAC straight cylindrical broomhandle grip with 10 crisp circumferential grip ribs!
  b.tube([
    [0.00, 0.0156], [0.08, 0.0148], [0.92, 0.0148], [1.00, 0.0152], [1.00, 0],
  ], [0, ry - 0.015, z], [0, ry - 0.106, z], gripPolymer, 24);
  for (let i = 0; i < 9; i++) {
    const yy = ry - 0.025 - i * 0.0084;
    b.tube([[0, 0.0146], [0.5, 0.0160], [1, 0.0146]], [0, yy, z], [0, yy - 0.0046, z], polymer, 22);
  }
  // Prominent oversized KAC knurled bottom locking twist-cap!
  b.knurledCollar([0, ry - 0.104, z], [0, ry - 0.118, z], 0.0166, parkerized, 14, 0.0010);
}

// --- UNDERBARREL 3: mk14light = KAC 11-Rib Low-Profile Tactical Rail Covers + Aluminum Barricade Handstop ---
b.group('mk14light');
{
  // Bottom 11-rib KAC polymer rail cover + left/right sleek forward covers
  b.box(-0.415, 0.010, 0.125, 0.006, 0.024, kydexPanel, 0, 0.0010);
  for (let i = 0; i < 11; i++) {
    b.box(-0.362 - i * 0.0105, 0.0068, 0.005, 0.0024, 0.022, polymer, 0, 0.0004);
  }
  // Low-profile CNC aluminum barricade finger-stop at front of handguard
  b.side([
    [-0.478, 0.012], [-0.452, 0.012], [-0.464, -0.016], [-0.478, -0.014],
  ], 0.018, sageChassis, 0, [], 0.0014, 2);
}

// --- MAGAZINES ---
b.group('mk1420');
buildMk14Magazine({ extended: false, fast: false });

b.group('mk1430');
buildMk14Magazine({ extended: true, fast: false });

b.group('mk14fast');
buildMk14Magazine({ extended: false, fast: true });

// --- STOCKS ---
b.group('mk14ebr');
buildMk14EbrStock();

b.group('mk14compact');
buildMk14CompactStock();

await b.exportGlb(new URL('../assets/models/mk14.glb', import.meta.url), { minTris: 4000, maxTris: 68000 });
