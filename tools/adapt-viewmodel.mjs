// Keep sprint poses below the aiming area in the shared training/PvP viewmodel.
// Guard each replacement so upstream bundle changes fail before writing output.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { decodeOperators } from '../client/startup-geometry.js';
import { parseStartupPackHeader } from '../client/startup-pack.js';

export const marker = '/* golden-hour-viewmodel-v1 */';

const legacyWristVolume = [
  '  // Fill the palm-side hollow between the cuff and the base of the thumb.',
  '  vec2 wristSize = vec2( 0.048, 0.045 );',
  '  vec2 wristOffset = ( position.xy - vec2( 0.011, 0.017 ) ) / wristSize;',
  '  float wristWeight = max( 1.0 - dot( wristOffset, wristOffset ), 0.0 );',
  '  float palmEdge = clamp( ( position.z - 0.003 ) / 0.013, 0.0, 1.0 );',
  '  float palmWeight = palmEdge * palmEdge * ( 3.0 - 2.0 * palmEdge );',
  '  float wristBend = length( ghJoint[ 0 ].xyz );',
  '  float wristDepth = mix( 0.005, 0.012, smoothstep( 0.22, 0.90, wristBend ) );',
  '  ghPos.z += wristDepth * palmWeight * wristWeight * wristWeight;',
  '  // Transform the rest normal by the same displacement before skinning.',
  '  vec3 wristSlope = wristDepth * vec3(',
  '    -4.0 * palmWeight * wristWeight * wristOffset / wristSize,',
  '    wristWeight * wristWeight * ( 6.0 * palmEdge * ( 1.0 - palmEdge ) / 0.013 ) );',
  '  objectNormal = normalize( objectNormal - wristSlope * ( objectNormal.z / ( 1.0 + wristSlope.z ) ) );',
  '',
].join('\n');

const nativeSprintPose =
  'v+=E*(-.035*this.sprintF+.012*this.sprintS),y+=E*(-.02*this.sprintF-.012*this.sprintB+.012),M+=E*.03,w+=E*(.2*this.sprintF+.5*this.sprintB+.3*Math.abs(this.sprintS)),T+=E*(.5*this.sprintF+.18*this.sprintB-.25*this.sprintS),S+=E*(.24*this.sprintF-.3*this.sprintS);let _=h.tac*E;w+=_*.3,T-=_*.16,y+=_*.03,v-=_*.02,S+=_*.1;';

const legacyAllWeaponSprintPose =
  'v+=E*(.035*this.sprintF+.012*this.sprintS),y-=E*(.025*this.sprintF+.025*this.sprintB+.02),M+=E*.015,w+=E*(-.035*this.sprintF+.03*this.sprintB+.04*Math.abs(this.sprintS)),T+=E*(.12*this.sprintF+.08*this.sprintB-.1*this.sprintS),S+=E*(.1*this.sprintF-.14*this.sprintS);let _=h.tac*E;w-=_*.015,T-=_*.03,y-=_*.005,v+=_*.008,S+=_*.025;';

// Keep rifles/long guns low below the crosshair during sprint, while preserving
// the pistol's native one-handed high-ready sprint pose so the hand & wrist stay natural.
const scopedSprintPose =
  'let _=h.tac*E;if(this.id==="pistol"){v+=E*(-.035*this.sprintF+.012*this.sprintS),y+=E*(-.02*this.sprintF-.012*this.sprintB+.012),M+=E*.03,w+=E*(.2*this.sprintF+.5*this.sprintB+.3*Math.abs(this.sprintS)),T+=E*(.5*this.sprintF+.18*this.sprintB-.25*this.sprintS),S+=E*(.24*this.sprintF-.3*this.sprintS),w+=_*.3,T-=_*.16,y+=_*.03,v-=_*.02,S+=_*.1}else{v+=E*(.035*this.sprintF+.012*this.sprintS),y-=E*(.025*this.sprintF+.025*this.sprintB+.02),M+=E*.015,w+=E*(-.035*this.sprintF+.03*this.sprintB+.04*Math.abs(this.sprintS)),T+=E*(.12*this.sprintF+.08*this.sprintB-.1*this.sprintS),S+=E*(.1*this.sprintF-.14*this.sprintS),w-=_*.015,T-=_*.03,y-=_*.005,v+=_*.008,S+=_*.025}';

function restoreNativeHandsAndPistolSprint(source) {
  let out = source;
  // Revert the global +12mm palm-side wrist bulge (gh-arm-9 -> gh-arm-8):
  // on the pistol both wrists bend ~0.75 rad and the bulge pushes the right palm
  // directly into the grip and left hand, breaking the <0.5mm solved pistol grip.
  const hook = '  int ja = int( aBend.x + 0.5 )';
  const inflated = legacyWristVolume + hook;
  const oldKey = 'e.customProgramCacheKey=()=>"gh-arm-9"';
  const nativeKey = 'e.customProgramCacheKey=()=>"gh-arm-8"';
  if (out.includes(inflated) || out.includes(oldKey)) {
    if (out.split(inflated).length !== 2 || out.split(oldKey).length !== 2) {
      throw Error('Expected the legacy gh-arm-9 wrist-volume shader');
    }
    out = out.replace(inflated, hook).replace(oldKey, nativeKey);
  }
  if (!out.includes(scopedSprintPose)) {
    if (out.split(legacyAllWeaponSprintPose).length === 2) {
      out = out.replace(legacyAllWeaponSprintPose, scopedSprintPose);
    } else if (out.split(nativeSprintPose).length === 2) {
      out = out.replace(nativeSprintPose, scopedSprintPose);
    } else {
      throw Error('Expected one viewmodel sprint pose match');
    }
  }
  return out;
}

// Shape the glove in the unmirrored bind pose before the thumb and wrist
// rotate. The inverse transpose of I + delta * gradient^T carries both
// the glove and web normals through the same smooth deformation.
const thenarShader = `uniform vec2 ghThenar;
void ghPad( inout vec3 p, inout vec3 n, vec3 center, vec3 radius, vec3 delta ) {
  vec3 q = ( p - center ) / radius;
  float r = dot( q, q );
  if ( r >= 1.0 ) return;
  float s = 1.0 - r;
  vec3 gradient = ( -12.0 * r * s ) * q / radius;
  n = normalize( n - gradient * ( dot( n, delta ) / ( 1.0 + dot( gradient, delta ) ) ) );
  p += delta * ( s * s * ( 1.0 + 2.0 * r ) );
}`;

const thenarPose = `  if ( ghThenar.x + ghThenar.y > 0.0 && position.y > 0.0 && position.y < 0.080 && position.x > 0.0 ) {
    ghPad( ghPos, objectNormal, vec3( 0.0285, 0.046, 0.025 ), vec3( 0.023, 0.027, 0.029 ),
           vec3( -0.0027, 0.0053, 0.0001 ) * ghThenar.x );
    ghPad( ghPos, objectNormal, vec3( 0.037, 0.038, 0.015 ), vec3( 0.021, 0.030, 0.027 ),
           vec3( 0.0058, 0.0005, 0.0014 ) * ghThenar.y );
  }`;

// The rifle builder owns a fresh rig and hip transform here. Resolve the
// per-model grip after either bake path and before bO snapshots animation keys.
const gripStages = [
  [
    'function Ky(o,{detail:t="view",build:e=null,portal:s=!0}={}){let n=t==="view"?rt0[o]:lt0[o],i=n?n({build:e,detail:t,portal:s})',
    'function Ky(o,{detail:t="view",build:e=null,portal:s=!0,configureGrip}={}){let n=t==="view"?rt0[o]:lt0[o],i=n?n({build:e,detail:t,portal:s,configureGrip})',
  ],
  [
    'd.arms=new hf(d,KJ),d.hands={right:d.arms.R.root,left:d.arms.L.root},YJ(d),bO(d)',
    'd.arms=new hf(d,KJ),d.hands={right:d.arms.R.root,left:d.arms.L.root},YJ(d),o.configureGrip?.(d),bO(d)',
  ],
  [
    'varying vec2 vGhUv;\nvec3 ghRot(',
    `varying vec2 vGhUv;\n${thenarShader}\nvec3 ghRot(`,
  ],
  [
    '1.05 ) );\n  int ja = int( aBend.x',
    `1.05 ) );\n${thenarPose}\n  int ja = int( aBend.x`,
  ],
  [
    'n.uniforms.ghWatch=e.userData.watch,n.uniforms.ghThumbRef=',
    'n.uniforms.ghWatch=e.userData.watch,n.uniforms.ghThenar=e.userData.thenar??{value:[0,0]},n.uniforms.ghThumbRef=',
  ],
  ['e.customProgramCacheKey=()=>"gh-arm-8"', 'e.customProgramCacheKey=()=>"gh-arm-10"'],
];

function configureRifleBuilder(source) {
  for (const [before, after] of gripStages) {
    const count = source.split(before).length - 1;
    const applied = source.split(after).length - 1;
    if (count + applied !== 1) throw Error('Expected one rifle grip stage: ' + before);
    if (count) source = source.replace(before, after);
  }
  return source;
}

export function adaptViewmodel(source) {
  if (source.includes(marker)) return configureRifleBuilder(restoreNativeHandsAndPistolSprint(source));
  const patches = [
    [
      'a.root.visible=!1,a.root.traverse(r=>{r.isMesh&&(r.frustumCulled=!1,r.castShadow=!1,r.receiveShadow=!1)}),this.clip.add(a.root)',
      // Three traverses invisible descendants for matrix updates. Only dormant
      // gun roots are skipped; show() marks the selected gun visible before any
      // IK, muzzle, ejection or render work. updateWorldMatrix remains untouched.
      'let ghUpdate=a.root.updateMatrixWorld;a.root.updateMatrixWorld=function(ghForce){if(this.visible)ghUpdate.call(this,ghForce)};a.root.visible=!1,a.root.traverse(r=>{r.isMesh&&(r.frustumCulled=!1,r.castShadow=!1,r.receiveShadow=!1)}),this.clip.add(a.root)',
    ],
    [
      'let r=s.footStr,l=s.footSide;',
      'let r=s.footStr*(t.sprinting?.7:1),l=s.footSide;',
    ],
    [
      'n.sprint!==s.sprint&&(n.sprint=s.sprint,i.rx.hit(.9),i.py.hit(.12),i.rz.hit(.5)),n.sprintEnd!==s.sprintEnd&&(n.sprintEnd=s.sprintEnd,i.rx.hit(-.7),i.rz.hit(-.4),i.py.hit(-.1))',
      'n.sprint!==s.sprint&&(n.sprint=s.sprint,i.rx.hit(.25),i.py.hit(-.08),i.rz.hit(.18)),n.sprintEnd!==s.sprintEnd&&(n.sprintEnd=s.sprintEnd,i.rx.hit(-.2),i.rz.hit(-.15),i.py.hit(-.04))',
    ],
    [
      nativeSprintPose,
      scopedSprintPose,
    ],
    [
      'F0=e.bobAmt*Ht(1,.2,c)*(1-.2*h.crouch),m0=h.sprint',
      'F0=e.bobAmt*Ht(1,.2,c)*(1-.2*h.crouch)*(1-.4*h.sprint),m0=h.sprint',
    ],
  ];
  for (const [before, after] of patches) {
    const count = source.split(before).length - 1;
    if (count !== 1) throw Error('Expected one viewmodel adaptation match (' + count + '): ' + before);
    source = source.replace(before, after);
  }
  return marker + '\n' + configureRifleBuilder(restoreNativeHandsAndPistolSprint(source));
}
function rekeyBinaryHeader(buf, isGHSP, oldSource, newSource) {
  const hdrOffset = 8;
  const hdrLenOffset = isGHSP ? 4 : 0;
  const length = buf.readUInt32LE(hdrLenOffset);
  const header = JSON.parse(buf.subarray(hdrOffset, hdrOffset + length).toString('utf8'));
  if (header.source !== oldSource) throw Error('Binary header source mismatch');
  header.source = newSource;
  const encoded = Buffer.from(JSON.stringify(header), 'utf8');
  if (encoded.length !== length) throw Error('Binary header length changed during rekey');
  encoded.copy(buf, hdrOffset);
  return buf;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const file = new URL('dist/game.js', root);
  const source = fs.readFileSync(file, 'utf8');
  const adapted = adaptViewmodel(source);
  if (source === adapted) {
    console.log('Viewmodel adaptation already applied.');
    process.exit(0);
  }
  const hash = contents => createHash('sha256').update(contents).digest('hex');
  const previous = hash(source), next = hash(adapted);
  const updates = [];
  for (const name of ['armoury.json', 'grips.json']) {
    const url = new URL('assets/' + name, root);
    const pack = JSON.parse(fs.readFileSync(url, 'utf8'));
    if (pack.source === previous) {
      pack.source = next;
      updates.push([url, JSON.stringify(pack)]);
    }
  }
  for (const name of ['internal/game/bot_profiles.json', 'internal/game/testdata/native-bot-aim.json']) {
    const url = new URL(name, root);
    const fixture = JSON.parse(fs.readFileSync(url, 'utf8'));
    if (fixture.source === previous) {
      fixture.source = next;
      updates.push([url, JSON.stringify(fixture, null, name.endsWith('bot_profiles.json') ? 2 : 0) + '\n']);
    }
  }
  const operatorsURL = new URL('assets/operators.bin', root);
  if (fs.existsSync(operatorsURL)) {
    const operators = fs.readFileSync(operatorsURL);
    try {
      decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previous);
      rekeyBinaryHeader(operators, false, previous, next);
      decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), next);
      updates.push([operatorsURL, operators]);
    } catch { /* upstream fresh build runs before startup pack exists */ }
  }
  const startupPackURL = new URL('assets/startup-pack.bin', root);
  if (fs.existsSync(startupPackURL)) {
    const startupPack = fs.readFileSync(startupPackURL);
    try {
      parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), previous);
      rekeyBinaryHeader(startupPack, true, previous, next);
      parseStartupPackHeader(startupPack.buffer.slice(startupPack.byteOffset, startupPack.byteOffset + startupPack.length), next);
      updates.push([startupPackURL, startupPack]);
    } catch { /* re-baked right after */ }
  }
  for (const [target, contents] of [...updates, [file, adapted]]) fs.writeFileSync(target, contents);
  console.log('Applied first-person viewmodel adjustments and rekeyed linked assets.');
}
