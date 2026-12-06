// Photo-referenced AAA FN SCAR-H (Mk 17 Mod 0 · 7.62×51mm NATO) & 12 independently sculpted bespoke attachments.
// Referenced directly against real-steel FN SCAR-H side profiles (scratch/weapon-refs/ref-scar.jpg & ref-scar-hires.png):
//   - Iconic "50 shades of FDE" multi-tone finish: metallic bronze-tan anodized upper, matte coyote polymer lower/stock
//   - Extruded monolithic aluminum upper with elongated side charging slot, signature 3-bolt oval black barrel-clamp boss,
//     upper vent slots, bolted black 3/6/9 o'clock Picatinny rails, curved reciprocating handle & bronze brass deflector
//   - Stepped steel gas block with knurled 3-position gas regulator, curved folding front sight stem + circular hood & PWS FSC30
//   - Wide dead-straight 20-round 7.62×51mm steel box magazine & ergonomic contoured A2 pistol grip
//   - Unmistakable FN SCAR "Ugg Boot" folding stock with twin-flute hinge knuckle & 8-rib diagonal serrated front toe ramp
//   - ALL 12 attachments independently sculpted (SU-231 FDE 553 Holo, SOCOM FDE ELCAN SpecterDR, Bronze Vortex Razor HD 1-6× LPVO,
//     SureFire SFMB-762, SureFire SOCOM762-RC2 FDE, TangoDown BGV-MK46 Battlegrip, Atlas BT10 V8 Bipod, 20/30/Fast mags, Ugg/KDG stocks)

import { MeshStandardMaterial, Vector2 } from 'three';
import {
  createSurfaceTextures, createMarkingTexture, createCommonMaterials, createWeaponBuilder,
} from './weapon-source/weapon-kit.mjs';

const tex = createSurfaceTextures(0x175ca8);
const common = createCommonMaterials(tex);

// Authentic FN Herstal "50 Shades of FDE" Multi-Tone Materials (matched to ref-scar-hires.png!)
const scarUpper = new MeshStandardMaterial({
  name: 'SCAR-H anodized bronze-tan upper', color: 0x947851, metalness: 0.58, roughness: 0.36,
  normalMap: tex.anodizedNormal, normalScale: new Vector2(0.24, 0.24), vertexColors: true,
});
const scarLower = new MeshStandardMaterial({
  name: 'SCAR-H coyote polymer lower', color: 0xa68e6b, metalness: 0.05, roughness: 0.65,
  normalMap: tex.polymerNormal, normalScale: new Vector2(0.32, 0.32), vertexColors: true,
});
const scarStockTan = new MeshStandardMaterial({
  name: 'SCAR-H FDE stock polymer', color: 0xb19a77, metalness: 0.05, roughness: 0.63,
  normalMap: tex.polymerNormal, normalScale: new Vector2(0.30, 0.30), vertexColors: true,
});
const scarMagTan = new MeshStandardMaterial({
  name: 'SCAR-H painted steel mag', color: 0xa08862, metalness: 0.45, roughness: 0.42,
  normalMap: tex.metalNormal, normalScale: new Vector2(0.22, 0.22), vertexColors: true,
});

function makeScarMarkingMat(side) {
  const map = createMarkingTexture(512, 96, (ctx) => {
    ctx.fillStyle = 'rgba(34, 28, 20, 0.88)';
    if (side === 'left') {
      ctx.font = 'bold 38px monospace';
      ctx.fillText('FN  SCAR 17S', 24, 44);
      ctx.font = 'bold 22px monospace';
      ctx.fillText('MK 17 MOD 0 · 7.62×51 NATO', 24, 80);
    } else {
      ctx.font = 'bold 32px monospace';
      ctx.fillText('FN HERSTAL BELGIUM', 24, 44);
      ctx.font = 'bold 24px monospace';
      ctx.fillStyle = 'rgba(180, 42, 30, 0.90)';
      ctx.fillText('S    1    A', 24, 82);
    }
  });
  return new MeshStandardMaterial({
    name: `SCAR markings ${side}`, map, transparent: true, alphaTest: 0.05,
    roughness: 0.48, metalness: 0.24, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  });
}
const markL = makeScarMarkingMat('left');
const markR = makeScarMarkingMat('right');

const b = createWeaponBuilder({
  rootName: 'SCAR_H',
  factorySceneName: 'SCAR-H factory',
  attachmentSceneName: 'SCAR-H attachments',
  partNames: ['Receiver', 'Barrel', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Underbarrel'],
  metalMaterials: [scarUpper, scarMagTan, common.parkerized, common.gunmetal, common.bronzeAnodized],
  polymerMaterials: [scarLower, scarStockTan, common.polymer, common.gripPolymer],
});

const {
  parkerized, gunmetal, brushedSteel, dark, polymer, gripPolymer,
  rubber, brass, bronzeAnodized, glass, reticle, sightWhite,
} = common;
const BORE_Y = 0.052;
const RAIL_Y = 0.095;

// =========================================================================
// 1. EXTRUDED MONOLITHIC BRONZE-TAN UPPER & COYOTE POLYMER LOWER RECEIVER
// =========================================================================
b.setPart(b.parts.Receiver);

// Iconic crisp extruded aluminum SCAR monolithic upper (z=+0.136 to z=-0.438)
b.loftRings([
  b.chamferRing(0.136, 0.028, 0.094, 0.0205, 0.0218, 0.0042),
  b.chamferRing(-0.145, 0.028, 0.094, 0.0208, 0.0220, 0.0042),
  b.chamferRing(-0.155, 0.020, 0.094, 0.0206, 0.0216, 0.0042),
  b.chamferRing(-0.422, 0.020, 0.094, 0.0202, 0.0210, 0.0042),
  b.chamferRing(-0.438, 0.025, 0.091, 0.0185, 0.0195, 0.0040),
], scarUpper, { smoothSides: false });

// Continuous full-length anodized bronze-tan MIL-STD-1913 top rail (per ref-scar-hires.png!)
b.picatinnyRail({ zStart: 0.128, zEnd: -0.430, y: 0.093, orient: 'top', matBase: scarUpper, matTeeth: scarUpper, pitch: 0.0112, width: 0.022, height: 0.0072 });

// Signature upper machining details matched directly to ref-scar-hires.png!
for (const s of [-1, 1]) {
  // Narrow elongated upper gas-block/rail groove slot (z=+0.015..-0.245) + 2 forward oval cooling slots!
  b.side(b.roundedRect(-0.115, 0.080, 0.232, 0.0068, 0.0028), 0.0036, dark, s * 0.0205, [], 0.0004, 1);
  for (const zv of [-0.292, -0.372]) {
    b.side(b.roundedRect(zv, 0.079, 0.056, 0.0085, 0.0035), 0.0038, dark, s * 0.0204, [], 0.0004, 1);
  }

  // Long horizontal reciprocating charging handle track along mid-upper (z=-0.018..-0.185)
  b.side(b.roundedRect(-0.102, 0.056, 0.165, 0.0120, 0.0048), 0.0038, dark, s * 0.0208, [], 0.0006, 1);
  b.box(-0.102, 0.056, 0.155, 0.0062, 0.0020, brushedSteel, s * 0.0196, 0.0003);

  // *** ICONIC 3-BOLT OVAL BLACK BARREL-CLAMP BOSS straddling z=-0.188..-0.268 (prominent in ref-scar-hires.png!) ***
  b.side(b.roundedRect(-0.228, 0.056, 0.082, 0.018, 0.0085), 0.0046, parkerized, s * 0.0214, [], 0.0010, 2);
  for (const bz of [-0.204, -0.228, -0.252]) {
    b.hexScrew(s * 0.0236, 0.056, bz, s, 0.0034, gunmetal, dark);
  }

  // Rear receiver Torx screws & front rail mount screws
  for (const [sz, sy] of [[0.110, 0.058], [0.092, 0.058], [-0.415, 0.078]]) {
    b.hexScrew(s * 0.0216, sy, sz, s, 0.0032, parkerized, dark);
  }

  // Signature black bolted 3 & 9 o'clock Picatinny rail panels (z=-0.274..-0.428)
  b.picatinnyRail({ zStart: -0.274, zEnd: -0.428, y: 0.048, x: s * 0.0210, orient: s > 0 ? 'right' : 'left', matBase: parkerized, matTeeth: gunmetal, pitch: 0.0118, width: 0.0195, height: 0.0064 });
  for (const rz of [-0.292, -0.412]) {
    b.hexScrew(s * 0.0268, 0.048, rz, s, 0.0028, brushedSteel, dark);
  }

  // Steel sling eyelet loops at rear upper & forward barrel nose
  b.box(-0.426, 0.072, 0.014, 0.012, 0.0048, parkerized, s * 0.0218, 0.0008);
  b.box(0.118, 0.076, 0.016, 0.012, 0.0048, parkerized, s * 0.0222, 0.0008);
}

// Swept curved reciprocating SCAR charging handle on LEFT flank (z=-0.168)
b.rod([-0.020, 0.056, -0.168], [-0.042, 0.054, -0.160], 0.0045, parkerized, 14);
b.side([
  [-0.172, 0.049], [-0.150, 0.049], [-0.146, 0.059], [-0.168, 0.062],
], 0.012, polymer, -0.043, [], 0.0016, 2);

// Right-side ejection port & prominent chamfered bronze brass deflector
b.side([[-0.036, 0.040], [0.048, 0.040], [0.044, 0.070], [-0.032, 0.070]], 0.0040, dark, 0.0210, [], 0.0006, 1);
b.box(0.006, 0.055, 0.074, 0.020, 0.0030, brushedSteel, 0.0196, 0.0004);
b.side([[0.046, 0.042], [0.072, 0.046], [0.066, 0.068], [0.046, 0.070]], 0.012, scarUpper, 0.0246, [], 0.0014, 2);

// Bolted black 6-o'clock bottom rail along forward upper (z=-0.178..-0.426)
b.picatinnyRail({ zStart: -0.178, zEnd: -0.426, y: 0.019, orient: 'bottom', matBase: parkerized, matTeeth: gunmetal, pitch: 0.0118, width: 0.021, height: 0.0064 });

// Lighter Matte Coyote Polymer SCAR-H 7.62 Lower Receiver (z=+0.136 to z=-0.154)
b.side([
  [-0.154, -0.022],
  [-0.034, -0.022],
  [-0.016, -0.004],
  [0.068, -0.004],
  [0.136, 0.006],
  [0.136, 0.030],
  [-0.148, 0.030],
], 0.038, scarLower, 0, [], 0.0022, 2);

// Wide 7.62 NATO squared-off beveled magwell + front horizontal grip serrations
b.side([
  [-0.158, -0.027], [-0.035, -0.027], [-0.032, 0.026], [-0.153, 0.026],
], 0.046, scarLower, 0, [], 0.0022, 2);
for (let i = 0; i < 4; i++) {
  b.box(-0.157, -0.016 + i * 0.010, 0.004, 0.0045, 0.036, dark, 0, 0.0005);
}
b.box(-0.096, -0.027, 0.108, 0.005, 0.038, dark, 0, 0.0004);

// Enlarged polymer trigger guard & crisp black match trigger
b.side([
  [-0.034, -0.004], [-0.028, -0.037], [0.066, -0.037], [0.078, -0.004],
  [0.066, -0.004], [0.056, -0.030], [-0.020, -0.030], [-0.024, -0.004],
], 0.015, scarLower, 0, [], 0.0014, 2);
b.side([[0.020, -0.002], [0.028, -0.002], [0.022, -0.025], [0.014, -0.023]], 0.0055, parkerized, 0, [], 0.0006, 1);

// Authentic ambidextrous SCAR controls (oversized black mag-release fence guard, fire selector, ping-pong bolt catch, pins!)
for (const s of [-1, 1]) {
  b.rivet(s * 0.020, 0.020, 0.098, s, 0.0044, parkerized);
  b.rivet(s * 0.020, 0.020, -0.140, s, 0.0044, parkerized);
  // Selector drum & sculpted black lever
  b.tube([[0, 0.0072], [0.85, 0.0076], [1, 0.0058], [1, 0]], [s * 0.019, 0.012, 0.060], [s * 0.0238, 0.012, 0.060], parkerized, 14);
  b.rotatedBox(0.052, 0.016, s * 0.0248, 0.018, 0.0055, 0.0042, 0.44, polymer, 0.0006);
  // Raised black polymer fence guard + ambidextrous mag-release button (super distinct in ref-scar-hires.png!)
  b.side(b.roundedRect(-0.044, 0.008, 0.032, 0.022, 0.006), 0.0045, scarLower, s * 0.0226, [], 0.0008, 2);
  b.box(-0.044, 0.008, 0.022, 0.014, 0.0055, parkerized, s * 0.0240, 0.0009);
  // Ping-pong bolt catch paddle on left flank
  if (s === -1) {
    b.box(-0.072, 0.018, 0.014, 0.018, 0.0048, parkerized, -0.0232, 0.0007);
  }
}

// Silky-smooth contoured black A2 pistol grip with iconic front finger bump (NO boxy side slab!)
b.sculptedGrip({
  zTop: 0.096, yTop: 0.006, angle: 0.34, len: 0.118,
  matGrip: gripPolymer, matCap: polymer, matTrim: dark, fingerNub: true, beavertail: true,
});

// Laser-etched FN SCAR-H markings
b.decalPlane(-0.0222, 0.044, 0.032, 0.122, 0.024, -1, markL);
b.decalPlane(0.0222, 0.044, -0.095, 0.112, 0.022, 1, markR);

// =========================================================================
// 2. HEAVY 16" BARREL & ICONIC SCAR STEPPED GAS BLOCK (z=-0.438..-0.684)
// =========================================================================
b.setPart(b.parts.Barrel);

b.tube([
  [0.00, 0.0146], [0.22, 0.0146], [0.26, 0.0126],
  [0.86, 0.0114], [0.95, 0.0114], [1.00, 0.0104], [1.00, 0.0055], [0.92, 0.0055],
], [0, BORE_Y, -0.435], [0, BORE_Y, -0.684], parkerized, 28);

// Signature FN SCAR Gas Block + protruding knurled 3-position gas regulator (per ref-scar-hires.png!)
b.side([
  [-0.526, 0.034], [-0.440, 0.034], [-0.440, 0.090], [-0.514, 0.090], [-0.526, 0.078],
], 0.026, gunmetal, 0, [], 0.0016, 2);
b.sleeve(-0.442, -0.538, 0.077, 0.0092, parkerized, 22, 0.12);
b.knurledCollar([0, 0.077, -0.538], [0, 0.077, -0.556], 0.0080, brushedSteel, 12, 0.0008);
b.box(-0.558, 0.082, 0.008, 0.010, 0.004, parkerized, 0, 0.0005); // regulator index tab
for (const s of [-1, 1]) {
  b.hexScrew(s * 0.0138, 0.044, -0.484, s, 0.0032, brushedSteel, dark);
  b.hexScrew(s * 0.0138, 0.062, -0.464, s, 0.0026, parkerized, dark);
}

// =========================================================================
// 3. FACTORY PWS FSC30 3-PORT MUZZLE BRAKE / COMPENSATOR (tip z=-0.752)
// =========================================================================
b.setPart(b.parts.Muzzle);
b.sleeve(-0.680, -0.696, BORE_Y, 0.0144, gunmetal, 24, 0.14);
b.loftRings([
  b.chamferRing(-0.694, BORE_Y - 0.0136, BORE_Y + 0.0136, 0.0146, 0.0146, 0.0036),
  b.chamferRing(-0.752, BORE_Y - 0.0136, BORE_Y + 0.0136, 0.0146, 0.0146, 0.0036),
], parkerized, { smoothSides: false });
for (const s of [-1, 1]) {
  for (const zc of [-0.706, -0.722, -0.738]) {
    b.side(b.roundedRect(zc, BORE_Y, 0.010, 0.019, 0.0028), 0.0032, dark, s * 0.0144, [], 0.0004, 1);
  }
}
// Top anti-rise gas ports
for (const zc of [-0.708, -0.724, -0.740]) {
  b.box(zc, BORE_Y + 0.0132, 0.006, 0.003, 0.008, dark, 0, 0.0003);
}
b.sleeve(-0.749, -0.7525, BORE_Y, 0.0068, dark, 18, 0.10);

// =========================================================================
// 4. UNMISTAKABLE FN SCAR "UGG BOOT" FOLDING/TELESCOPING STOCK (z=+0.136..+0.430)
// =========================================================================
function buildScarUggBootStock() {
  // Heavy folding hinge block with iconic twin-flute knuckle & black latch button (ref-scar-hires.png!)
  b.box(0.152, 0.050, 0.032, 0.076, 0.042, scarStockTan, 0, 0.0024);
  for (const zy of [0.030, 0.070]) {
    b.box(0.152, zy, 0.034, 0.005, 0.044, scarLower, 0, 0.0006); // knuckle separation grooves
  }
  b.tube([[0, 0.0075], [0.1, 0.0085], [0.9, 0.0085], [1, 0.0075]], [0.022, 0.014, 0.154], [0.022, 0.086, 0.154], parkerized, 18);
  b.box(0.154, 0.050, 0.016, 0.024, 0.009, polymer, -0.022, 0.0010); // black folding button

  // *** THE ICONIC SOLID STEPPED "UGG BOOT" STOCK BODY ***
  b.side([
    [0.164, 0.080],
    [0.376, 0.076],
    [0.408, 0.072],
    [0.412, -0.066],
    [0.362, -0.068],
    [0.336, -0.056],
    [0.298, 0.004],
    [0.264, 0.010],
    [0.164, 0.015],
  ], 0.035, scarStockTan, 0, [], 0.0038, 3);

  // *** SIGNATURE 8-RIB DIAGONAL SERRATED FRONT TOE RAMP (unmistakable detail in ref-scar-hires.png!) ***
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const rz = 0.295 + t * 0.039;
    const ry = -0.001 - t * 0.055;
    b.rotatedBox(rz, ry, 0, 0.011, 0.0042, 0.033, 0.85, scarLower, 0.0006);
  }

  // Recessed telescoping rail channel, black LOP button & rear sling cutout
  for (const s of [-1, 1]) {
    b.side([[0.180, 0.026], [0.312, 0.026], [0.312, 0.054], [0.180, 0.054]], 0.0032, scarLower, s * 0.0176, [], 0.0008, 1);
    b.box(0.302, 0.012, 0.032, 0.015, 0.007, polymer, s * 0.0182, 0.0012);
    // Upper rear sling slot & cheekpiece lock recess
    b.side(b.roundedRect(0.374, 0.056, 0.022, 0.010, 0.0035), 0.0032, dark, s * 0.0178, [], 0.0005, 1);
    b.rivet(s * 0.0180, -0.018, 0.376, s, 0.0032, parkerized);
  }

  // Signature smooth raised adjustable cheekpiece saddle riding on top of stock neck!
  b.loftRings([
    b.ovalRing(0.182, 0.082, 0.0195, 0.0125, 22, { botFlat: 0.35 }),
    b.ovalRing(0.220, 0.090, 0.0205, 0.0138, 22, { botFlat: 0.35 }),
    b.ovalRing(0.302, 0.091, 0.0205, 0.0138, 22, { botFlat: 0.35 }),
    b.ovalRing(0.344, 0.085, 0.0195, 0.0118, 22, { botFlat: 0.35 }),
    b.ovalRing(0.366, 0.077, 0.0180, 0.0096, 22, { botFlat: 0.35 }),
  ], scarLower, { smoothSides: true });
  b.box(0.348, 0.062, 0.018, 0.014, 0.042, polymer, 0, 0.0012); // cheekpiece lock button

  // Thick canted black rubber SCAR buttpad with horizontal recoil treads
  b.loftRings([
    b.ovalRing(0.408, 0.003, 0.0196, 0.074, 24, { pinchTop: 0.86 }),
    b.ovalRing(0.430, 0.003, 0.0186, 0.072, 24, { pinchTop: 0.86 }),
  ], rubber, { smoothSides: true });
  for (let i = 0; i < 8; i++) {
    b.box(0.431, -0.054 + i * 0.016, 0.004, 0.0048, 0.030, dark, 0, 0.0006);
  }
}
b.setPart(b.parts.Stock);
buildScarUggBootStock();

// =========================================================================
// 5. WIDE STRAIGHT 20-RD / 30-RD / SPEED 7.62×51mm STEEL BOX MAGAZINES!
// =========================================================================
function buildScarMagazine({ extended = false, fast = false } = {}) {
  const height = extended ? 0.232 : 0.160;
  const zMid = -0.095;
  const yTop = -0.014;
  const yMid = yTop - height * 0.5;
  const magLen = 0.090;
  const magW = 0.031;

  // Dead-straight chamfered stamped steel 7.62 magazine body
  b.loftRings([
    b.chamferRing(zMid - magLen * 0.5, yTop - height, yTop, magW * 0.5, magW * 0.5, 0.0028),
    b.chamferRing(zMid + magLen * 0.5, yTop - height, yTop, magW * 0.5, magW * 0.5, 0.0028),
  ], fast ? gunmetal : scarMagTan, { smoothSides: false });

  // Twin stamped vertical reinforcing flutes + rear spine witness holes
  for (const s of [-1, 1]) {
    for (const dz of [-0.025, 0.021]) {
      b.box(zMid + dz, yMid - 0.006, 0.011, height * 0.84, 0.0032, fast ? parkerized : scarUpper, s * (magW * 0.49), 0.0006);
    }
    if (fast) {
      // Milled brass cartridge witness window revealing stacked .308 NATO brass rounds!
      b.box(zMid, yMid - 0.014, 0.016, 0.076, 0.0026, dark, s * (magW * 0.50), 0.0004);
      for (let r = 0; r < 5; r++) {
        b.box(zMid, yMid - 0.042 + r * 0.014, 0.011, 0.0052, 0.0022, brass, s * (magW * 0.515), 0.0002);
      }
    }
  }
  // Witness count holes drilled down the rear spine
  for (let i = 0; i < (extended ? 5 : 3); i++) {
    b.box(zMid + magLen * 0.502, yTop - 0.048 - i * 0.032, 0.002, 0.0045, 0.0045, dark, 0, 0.0002);
  }

  // Extended 30-rd magazine gets a ribbed lower reinforcement polymer sleeve + heavy anti-drop bumper!
  if (extended) {
    b.box(zMid, yTop - height + 0.034, magLen + 0.007, 0.056, magW + 0.006, polymer, 0, 0.0018);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        b.box(zMid, yTop - height + 0.014 + i * 0.013, magLen + 0.002, 0.0045, 0.003, dark, s * (magW * 0.5 + 0.003), 0.0004);
      }
    }
    b.box(zMid, yTop - height - 0.008, magLen + 0.012, 0.016, magW + 0.009, scarLower, 0, 0.0020);
  } else {
    b.box(zMid, yTop - height - 0.006, magLen + 0.008, 0.012, magW + 0.006, polymer, 0, 0.0016);
  }

  if (fast) {
    // Curved Magpul 7.62 Ranger rubber pull-loop!
    b.side([
      [zMid - 0.028, yTop - height - 0.010],
      [zMid + 0.028, yTop - height - 0.010],
      [zMid + 0.033, yTop - height - 0.044],
      [zMid - 0.033, yTop - height - 0.044],
    ], 0.021, scarStockTan, 0, [
      [[zMid - 0.018, yTop - height - 0.018], [zMid + 0.018, yTop - height - 0.018],
        [zMid + 0.021, yTop - height - 0.035], [zMid - 0.021, yTop - height - 0.035]],
    ], 0.0020, 2);
  }
}
b.setPart(b.parts.Magazine);
buildScarMagazine();

// =========================================================================
// 6. FACTORY SCAR-H CIRCULAR-HOODED FRONT SIGHT & REAR PEEP DRUM (y=0.136)
// =========================================================================
b.setPart(b.parts.Optic);
// Rear FN flip-up peep sight at z=+0.102
b.box(0.102, 0.104, 0.034, 0.011, 0.025, parkerized, 0, 0.0012);
for (const s of [-1, 1]) {
  b.side([[0.095, 0.108], [0.109, 0.108], [0.107, 0.143], [0.097, 0.143]], 0.0036, parkerized, s * 0.0092, [], 0.0006, 1);
  b.box(0.108, 0.136, 0.0012, 0.0022, 0.0022, sightWhite, s * 0.0092, 0.0002);
}
b.box(0.102, 0.120, 0.010, 0.013, 0.014, gunmetal, 0, 0.0006);
b.hollowTube(0.106, 0.098, 0.136, 0.0054, 0.0078, parkerized, 22);

// Iconic curved-stem SCAR flip-up front sight tower mounted directly on the gas block (z=-0.492)!
b.side([[-0.506, 0.086], [-0.478, 0.086], [-0.483, 0.124], [-0.499, 0.124]], 0.018, gunmetal, 0, [], 0.0012, 2);
b.hollowTube(-0.484, -0.500, 0.136, 0.0105, 0.0138, parkerized, 28); // unmistakable SCAR circular hood!
b.box(-0.492, 0.129, 0.005, 0.013, 0.0024, parkerized, 0, 0.0003);
b.box(-0.492, 0.136, 0.0024, 0.0024, 0.0024, sightWhite, 0, 0.0002);

// Factory underbarrel: KAC coyote ribbed 6 o'clock rail panel with steel clip
b.setPart(b.parts.Underbarrel);
b.box(-0.305, 0.011, 0.112, 0.0052, 0.023, scarStockTan, 0, 0.0008);
for (let i = -4; i <= 4; i++) {
  b.box(-0.305 + i * 0.011, 0.0082, 0.0045, 0.0022, 0.021, scarLower, 0, 0.0003);
}
b.box(-0.248, 0.011, 0.008, 0.006, 0.014, brushedSteel, 0, 0.0004);

// =========================================================================
// 7. ALL 12 INDEPENDENTLY SCULPTED FN SCAR-H ATTACHMENTS ('SCAR-H attachments')
// =========================================================================
function foldedScarFrontSight() {
  b.box(-0.472, 0.095, 0.044, 0.012, 0.018, gunmetal, 0, 0.0012);
  b.box(0.104, 0.105, 0.036, 0.010, 0.022, parkerized, 0, 0.0010);
}

// --- OPTIC 1: scarholo = SOCOM SU-231 / EOTech 553 FDE Wide-Window Battle Holo (opticY=0.141, z=-0.020) ---
b.group('scarholo');
foldedScarFrontSight();
{
  const z = -0.020, ry = RAIL_Y + 0.005, oy = 0.141;
  // Full-length anodized FDE dual-ARMS throw-lever QD riser base
  b.box(z - 0.018, ry + 0.008, 0.128, 0.016, 0.030, parkerized, 0, 0.0014);
  for (const lz of [z + 0.022, z - 0.044]) {
    b.rotatedBox(lz, ry + 0.008, -0.019, 0.022, 0.009, 0.006, 0.12, gunmetal, 0.0009);
    b.rivet(-0.022, ry + 0.008, lz + 0.006, -1, 0.0028, brushedSteel);
  }
  // Signature elongated twin-AA forward battery compartment sitting strictly BELOW wide glass window!
  b.loftRings([
    b.chamferRing(z - 0.022, ry + 0.012, ry + 0.021, 0.0195, 0.0180, 0.0032),
    b.chamferRing(z - 0.088, ry + 0.012, ry + 0.021, 0.0195, 0.0180, 0.0032),
    b.chamferRing(z - 0.094, ry + 0.014, ry + 0.019, 0.0165, 0.0160, 0.0028),
  ], scarUpper, { smoothSides: false });
  b.box(z - 0.091, ry + 0.017, 0.008, 0.007, 0.028, polymer, 0, 0.0008);

  // Slim-bezel wide-window FDE aluminum protective hood (37×32mm clear glass viewport!)
  b.box(z + 0.002, ry + 0.018, 0.044, 0.0045, 0.042, parkerized, 0, 0.0007);
  for (const s of [-1, 1]) {
    b.side([
      [z - 0.018, ry + 0.017], [z + 0.024, ry + 0.017],
      [z + 0.022, oy + 0.0195], [z - 0.016, oy + 0.0195],
    ], 0.0030, scarUpper, s * 0.0202, [], 0.0006, 2);
    b.hexScrew(s * 0.0218, ry + 0.027, z + 0.002, s, 0.0022, brushedSteel, dark);
  }
  b.box(z + 0.003, oy + 0.0202, 0.042, 0.0032, 0.0434, scarUpper, 0, 0.0007);
  b.rotatedBox(z + 0.028, ry + 0.015, 0, 0.014, 0.009, 0.028, -0.35, polymer, 0.0008);
  b.box(z + 0.033, ry + 0.018, 0.003, 0.004, 0.005, brushedSteel, -0.007, 0.0003);
  b.box(z + 0.033, ry + 0.018, 0.003, 0.004, 0.005, brushedSteel, 0.007, 0.0003);
  b.lensPane(z + 0.002, oy, 0.037, 0.032, glass);
  b.reticleHoloRing(z + 0.001, oy, reticle, 0.0044);
}

// --- OPTIC 2: scarprism = SOCOM SU-230 FDE ELCAN SpecterDR 1-4× Wide-Ocular Optic (opticY=0.146, z=-0.024) ---
b.group('scarprism');
foldedScarFrontSight();
{
  const z = -0.024, ry = RAIL_Y + 0.005, oy = 0.146;
  // Precision ARMS dual-lever QD mount base sitting strictly below lens inner radius
  b.box(z, ry + 0.008, 0.118, 0.016, 0.030, parkerized, 0, 0.0012);
  b.box(z, ry + 0.018, 0.098, 0.006, 0.024, gunmetal, 0, 0.0009);
  for (const lz of [z - 0.038, z + 0.034]) {
    b.rotatedBox(lz, ry + 0.008, -0.019, 0.022, 0.009, 0.006, 0.15, brushedSteel, 0.0009);
    b.rivet(-0.021, ry + 0.008, lz + 0.006, -1, 0.0028, parkerized);
  }
  b.knurledCollar([0, ry + 0.008, z + 0.056], [0, ry + 0.008, z + 0.068], 0.0095, parkerized, 12, 0.0008);

  // Sleek wide-ocular ELCAN SpecterDR FDE bronze-tan housing (zero lip overlap with rubber rim!)
  b.hollowTube(z + 0.052, z - 0.078, oy, 0.0220, 0.0254, scarUpper, 40);
  b.hollowTube(z + 0.077, z + 0.050, oy, 0.0243, 0.0274, scarUpper, 42);
  b.hollowTube(z - 0.052, z - 0.086, oy, 0.0228, 0.0284, scarUpper, 40);
  // Sleek thin dark rubber eye-rim & objective armor bumper
  b.hollowTube(z + 0.084, z + 0.077, oy, 0.0242, 0.0276, rubber, 42);
  b.hollowTube(z - 0.082, z - 0.089, oy, 0.0234, 0.0292, rubber, 36);

  // Iconic left-side 1×/4× magnification throw lever track + rotary battery/illumination drum!
  b.box(z - 0.006, oy - 0.006, 0.062, 0.012, 0.007, parkerized, -0.0258, 0.0008);
  b.rotatedBox(z + 0.008, oy - 0.006, -0.032, 0.018, 0.007, 0.012, 0.42, brushedSteel, 0.0008);
  b.knurledCollar([-0.024, oy + 0.008, z + 0.026], [-0.035, oy + 0.014, z + 0.026], 0.0098, gunmetal, 14, 0.0009);

  // Backup iron sight nubs perched cleanly on top of ELCAN housing
  b.box(z - 0.074, oy + 0.032, 0.008, 0.010, 0.008, parkerized, 0, 0.0006);
  b.box(z + 0.068, oy + 0.031, 0.010, 0.008, 0.012, parkerized, 0, 0.0006);

  b.lens(z - 0.076, oy, 0.0225, glass, 32);
  b.reticleChevron(z + 0.079, oy, reticle);
}

// --- OPTIC 3: scarscope = Anodized Stealth Bronze Vortex Razor HD Gen II-E 1-6×24 LPVO (opticY=0.152, z=-0.026) ---
b.group('scarscope');
foldedScarFrontSight();
{
  const z = -0.026, ry = RAIL_Y + 0.005, oy = 0.152;
  // 1-piece Geissele Super Precision cantilevered black aluminum mount with scalloped dual rings & cross-bolts!
  b.side([
    [z - 0.072, ry], [z + 0.066, ry], [z + 0.056, ry + 0.024], [z - 0.064, ry + 0.024],
  ], 0.026, parkerized, 0, [
    [[z - 0.038, ry + 0.006], [z + 0.032, ry + 0.006], [z + 0.026, ry + 0.018], [z - 0.032, ry + 0.018]],
  ], 0.0012, 2);
  for (const cz of [z - 0.052, z + 0.044]) {
    b.box(cz, (ry + 0.020 + oy - 0.020) * 0.5, 0.024, (oy - 0.020) - (ry + 0.016), 0.028, parkerized, 0, 0.0012);
    b.hollowTube(cz + 0.012, cz - 0.012, oy, 0.0196, 0.0244, parkerized, 34);
    for (const s of [-1, 1]) {
      b.box(cz, oy, 0.022, 0.012, 0.008, gunmetal, s * 0.0240, 0.0008);
      b.hexScrew(s * 0.0278, oy + 0.003, cz, s, 0.0024, brushedSteel, dark);
    }
    b.hexScrew(-0.0135, ry + 0.008, cz, -1, 0.0036, brushedSteel, dark);
  }

  // *** UNMISTAKABLE ANODIZED STEALTH BRONZE VORTEX RAZOR HD 1-6×24 WIDE-OCULAR LPVO! ***
  b.hollowTube(z + 0.074, z - 0.132, oy, 0.0176, 0.0204, bronzeAnodized, 38); // authentic slim 30mm tube
  b.hollowTube(z + 0.114, z + 0.068, oy, 0.0242, 0.0274, bronzeAnodized, 44); // ultra-thin wide ocular bell (3.2mm bronze ring!)
  b.hollowTube(z - 0.092, z - 0.138, oy, 0.0182, 0.0226, bronzeAnodized, 38); // sleek 24mm objective bell
  // Knurled magnification ring + TALL 10-o'clock quick-throw lever paddle!
  b.knurledCollar([0, oy, z + 0.070], [0, oy, z + 0.054], 0.0278, parkerized, 18, 0.0010, { capped: false });
  b.rod([-0.019, oy + 0.020, z + 0.062], [-0.035, oy + 0.036, z + 0.062], 0.0038, parkerized, 10);
  b.sleeve(z + 0.058, z + 0.066, oy + 0.036, 0.0052, bronzeAnodized, 12, 0.16, -0.035);

  // Hollow central turret saddle collar + external turret bosses!
  b.hollowTube(z + 0.015, z - 0.023, oy, 0.0180, 0.0246, bronzeAnodized, 36);
  b.box(z - 0.004, oy + 0.023, 0.032, 0.006, 0.026, bronzeAnodized, 0, 0.0014);
  b.box(z - 0.004, oy - 0.023, 0.032, 0.006, 0.026, bronzeAnodized, 0, 0.0014);
  b.box(z - 0.004, oy, 0.032, 0.026, 0.006, bronzeAnodized, 0.023, 0.0014);
  b.box(z - 0.004, oy, 0.032, 0.026, 0.006, bronzeAnodized, -0.023, 0.0014);
  b.knurledCollar([0, oy + 0.024, z - 0.004], [0, oy + 0.037, z - 0.004], 0.0120, bronzeAnodized, 14, 0.0009);
  b.knurledCollar([0.024, oy, z - 0.004], [0.037, oy, z - 0.004], 0.0115, bronzeAnodized, 14, 0.0009);
  b.knurledCollar([-0.024, oy, z - 0.004], [-0.038, oy, z - 0.004], 0.0124, parkerized, 14, 0.0009);

  b.lens(z - 0.128, oy, 0.0178, glass, 32);
  b.reticleMilDot(z + 0.103, oy, reticle, 0.036);
}

// --- MUZZLE 1: scarbrake = SureFire SFMB-762 Stepped Dual-Chamber SOCOM Brake (tip z=-0.760) ---
b.group('scarbrake');
// Fast-Attach labyrinth mounting ring & index pin behind baffles
b.sleeve(-0.680, -0.696, BORE_Y, 0.0156, gunmetal, 24, 0.14);
b.sleeve(-0.696, -0.708, BORE_Y, 0.0172, brushedSteel, 24, 0.12);
b.tube([
  [0.00, 0.0155], [0.08, 0.0155], [0.12, 0.0148],
  [0.92, 0.0148], [1.00, 0.0132], [1.00, 0.0068], [0.92, 0.0068],
], [0, BORE_Y, -0.706], [0, BORE_Y, -0.760], parkerized, 28);
// Twin oversized dual-chamber elliptical side baffle ports + top gas bleed ports
for (const zc of [-0.722, -0.744]) {
  for (const s of [-1, 1]) {
    b.side(b.roundedRect(zc, BORE_Y, 0.014, 0.022, 0.004), 0.0038, dark, s * 0.0142, [], 0.0004, 1);
  }
  b.box(zc, BORE_Y + 0.0144, 0.006, 0.003, 0.007, dark, 0, 0.0003);
}
b.sleeve(-0.757, -0.7605, BORE_Y, 0.0074, dark, 18, 0.10);

// --- MUZZLE 2: scarquiet = SureFire SOCOM762-RC2 FDE Cerakote Suppressor (tip z=-0.878) ---
b.group('scarquiet');
// Knurled Fast-Attach black QD locking collar + spring latch tab
b.knurledCollar([0, BORE_Y, -0.680], [0, BORE_Y, -0.710], 0.0232, parkerized, 16, 0.0012);
b.box(-0.694, BORE_Y - 0.024, 0.024, 0.008, 0.011, gunmetal, 0, 0.0010); // QD unlock latch
// FDE Cerakote welded main baffle body with dual weld-seam rings & 4-prong flash-hiding front crown!
b.tube([
  [0.00, 0.0220], [0.04, 0.0252], [0.94, 0.0252],
  [0.98, 0.0228], [1.00, 0.0205], [1.00, 0.0080], [0.94, 0.0080],
], [0, BORE_Y, -0.708], [0, BORE_Y, -0.878], scarUpper, 36);
for (const zw of [-0.765, -0.822, -0.866]) {
  b.sleeve(zw - 0.004, zw + 0.004, BORE_Y, 0.0262, gunmetal, 32, 0.18);
}
// 4 recessed scalloped flash-suppressor teeth machined into front endcap
for (let i = 0; i < 4; i++) {
  const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
  b.rod([Math.cos(a) * 0.015, BORE_Y + Math.sin(a) * 0.015, -0.872], [Math.cos(a) * 0.015, BORE_Y + Math.sin(a) * 0.015, -0.879], 0.0038, parkerized, 8);
}

// --- UNDERBARREL 1: scarvgrip = TangoDown BGV-MK46 FDE Battlegrip with Dual Pressure-Switch Pockets! ---
b.group('scarvgrip');
{
  const z = -0.305, ry = 0.012;
  // Flared rail mount collar with twin steel ADM/thumbscrew locking bars
  b.box(z, ry - 0.009, 0.048, 0.018, 0.036, scarLower, 0, 0.0018);
  for (const s of [-1, 1]) {
    b.box(z, ry - 0.009, 0.040, 0.008, 0.005, parkerized, s * 0.019, 0.0007);
  }
  // Contoured FDE vertical battlegrip cylinder (y=ry-0.016 down to ry-0.104)
  b.tube([
    [0.00, 0.0168], [0.12, 0.0154], [0.50, 0.0160],
    [0.86, 0.0156], [0.94, 0.0168], [1.00, 0.0154], [1.00, 0],
  ], [0, ry - 0.015, z], [0, ry - 0.104, z], scarLower, 24);
  // *** SIGNATURE DUAL RECESSED SIDE PRESSURE-SWITCH POCKETS (iconic TangoDown detail!) ***
  for (const s of [-1, 1]) {
    b.side(b.roundedRect(z, ry - 0.056, 0.018, 0.058, 0.004), 0.0036, dark, s * 0.0154, [], 0.0006, 1);
    b.box(z, ry - 0.056, 0.012, 0.046, 0.0022, polymer, s * 0.0164, 0.0005); // snap-in switch cover plate
  }
  // Knurled waterproof storage screw-off buttcap
  b.knurledCollar([0, ry - 0.095, z], [0, ry - 0.108, z], 0.0162, parkerized, 14, 0.0008);
}

// --- UNDERBARREL 2: scarbipod = Atlas BT10 V8 CNC Canting Bipod with 5-Position Circular Leg Knuckles! ---
b.group('scarbipod');
{
  const z = -0.398, ry = 0.012;
  // ADM QD Picatinny mount block + billet CNC central cant/pan swivel knuckle
  b.box(z, ry - 0.009, 0.050, 0.018, 0.032, parkerized, 0, 0.0014);
  b.rotatedBox(z, ry - 0.009, -0.018, 0.024, 0.008, 0.005, 0.12, gunmetal, 0.0008);
  b.tube([[0, 0.013], [0.2, 0.015], [0.8, 0.015], [1, 0.012]], [0, ry - 0.017, z], [0, ry - 0.034, z], gunmetal, 20);
  b.knurledCollar([0, ry - 0.033, z], [0, ry - 0.046, z], 0.0115, parkerized, 14, 0.0009); // bottom tension knob!

  // *** ICONIC CIRCULAR 5-POSITION DETENT LEG KNUCKLES + TUBULAR LEGS FOLDED FORWARD + SPHERICAL BALL FEET ***
  for (const s of [-1, 1]) {
    // Circular notched steel detent boss on left & right of central knuckle
    b.tube([[0, 0.011], [0.2, 0.0125], [0.8, 0.0125], [1, 0.010]], [s * 0.014, ry - 0.025, z], [s * 0.028, ry - 0.025, z], brushedSteel, 18);
    // Telescoping black anodized Atlas leg folded neatly forward along barrel
    b.rod([s * 0.026, ry - 0.025, z], [s * 0.031, ry - 0.020, z - 0.168], 0.0068, parkerized, 16);
    // Knurled leg-extension locking collar mid-way along leg
    b.knurledCollar([s * 0.029, ry - 0.022, z - 0.095], [s * 0.0295, ry - 0.0215, z - 0.114], 0.0092, gunmetal, 12, 0.0008);
    // Signature Atlas bulbous spherical rubber ball foot!
    b.tube([
      [0.00, 0.006], [0.25, 0.0115], [0.55, 0.0128], [0.85, 0.0105], [1.00, 0.004], [1.00, 0],
    ], [s * 0.031, ry - 0.020, z - 0.164], [s * 0.031, ry - 0.020, z - 0.188], rubber, 18);
  }
}

// --- MAGAZINES ---
b.group('scar20');
buildScarMagazine({ extended: false, fast: false });

b.group('scar30');
buildScarMagazine({ extended: true, fast: false });

b.group('scarfast');
buildScarMagazine({ extended: false, fast: true });

// --- STOCKS ---
b.group('scarboot');
buildScarUggBootStock();

// --- STOCK 2: scarlight = KDG / VLTOR Skeletonized Folding SCAR Stock ---
b.group('scarlight');
{
  // Machined black aluminum hinge adapter block + steel hinge pin
  b.box(0.152, 0.050, 0.028, 0.072, 0.040, parkerized, 0, 0.0020);
  b.tube([[0, 0.0065], [0.1, 0.0075], [0.9, 0.0075], [1, 0.0065]], [0.021, 0.016, 0.154], [0.021, 0.084, 0.154], brushedSteel, 16);

  // CNC-machined bronze-tan trapezoidal skeleton frame with open lightening cutout!
  b.side([
    [0.162, 0.078], [0.376, 0.074], [0.376, -0.050],
    [0.352, -0.052], [0.162, 0.016],
  ], 0.022, scarUpper, 0, [
    [[0.184, 0.058], [0.348, 0.056], [0.348, -0.024], [0.184, 0.030]],
  ], 0.0020, 2);
  // Diagonal internal CNC reinforcement strut + flush outward-facing steel QD sling sockets!
  b.rod([0, 0.056, 0.256], [0, -0.006, 0.312], 0.0055, parkerized, 12);
  for (const s of [-1, 1]) {
    b.tube([[0, 0.0082], [0.8, 0.0082], [1, 0.0068], [1, 0.0044], [0.2, 0.0044]],
      [s * 0.010, 0.062, 0.362], [s * 0.0138, 0.062, 0.362], brushedSteel, 16);
    b.tube([[0, 0], [1, 0.0044]], [s * 0.011, 0.062, 0.362], [s * 0.0134, 0.062, 0.362], dark, 12);
  }
  // Low-profile coyote polymer beveled cheek saddle riding on upper strut
  b.loftRings([
    b.ovalRing(0.192, 0.082, 0.0175, 0.0095, 20, { botFlat: 0.40 }),
    b.ovalRing(0.326, 0.080, 0.0175, 0.0095, 20, { botFlat: 0.40 }),
  ], scarStockTan, { smoothSides: true });
  // Slim contoured athletic rubber recoil buttpad
  b.loftRings([
    b.ovalRing(0.374, 0.012, 0.0185, 0.066, 22, { pinchTop: 0.86 }),
    b.ovalRing(0.394, 0.012, 0.0175, 0.064, 22, { pinchTop: 0.86 }),
  ], rubber, { smoothSides: true });
}

await b.exportGlb(new URL('../assets/models/scar.glb', import.meta.url), { minTris: 4000, maxTris: 65000 });
