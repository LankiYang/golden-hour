import fs from 'node:fs/promises';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import {
  CanvasTexture, CircleGeometry, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Group, LatheGeometry,
  Mesh, MeshStandardMaterial, Path, RepeatWrapping, Scene, Shape, SRGBColorSpace, Vector2, Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// Exterior reference: the Soviet RPK light machine gun side profile.
// https://commons.wikimedia.org/wiki/File:Soviet_RPK.JPEG
class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); });
  }
}
globalThis.FileReader = FileReader;
globalThis.ImageData = ImageData;
globalThis.document = { createElement: () => createCanvas(1, 1) };

const root = new Group();
root.name = 'RPK_74';
const partNames = ['Receiver', 'Barrel', 'Handguard', 'GasSystem', 'Stock', 'Muzzle', 'Magazine', 'Optic', 'Bipod'];
const parts = Object.fromEntries(partNames.map(name => {
  const group = new Group(); group.name = name; root.add(group); return [name, group];
}));
const attachmentScene = new Scene();
attachmentScene.name = 'RPK attachments';
const batches = new Map([...Object.values(parts)].map(group => [group, new Map()]));
let part = parts.Receiver;

let seed = 0x7474;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
const woodCanvas = createCanvas(256, 256), woodContext = woodCanvas.getContext('2d');
woodContext.fillStyle = '#634027'; woodContext.fillRect(0, 0, 256, 256);
for (let i = 0; i < 950; i++) {
  const y = random() * 256;
  woodContext.strokeStyle = `rgba(${65 + Math.floor(random() * 58)},${31 + Math.floor(random() * 39)},${10 + Math.floor(random() * 20)},${.06 + random() * .2})`;
  woodContext.lineWidth = .4 + random() * 2.2;
  woodContext.beginPath(); woodContext.moveTo(0, y);
  woodContext.bezierCurveTo(76, y + random() * 7 - 3.5, 181, y + random() * 8 - 4, 256, y + random() * 7 - 3.5);
  woodContext.stroke();
}
const woodTexture = new CanvasTexture(woodCanvas);
woodTexture.colorSpace = SRGBColorSpace; woodTexture.wrapS = woodTexture.wrapT = RepeatWrapping; woodTexture.repeat.set(3, 2);

const metal = new MeshStandardMaterial({ name: 'Parkerized steel', color: 0x353a37, metalness: .68, roughness: .46, vertexColors: true });
const receiverMetal = new MeshStandardMaterial({ name: 'Stamped receiver', color: 0x484b45, metalness: .56, roughness: .53, vertexColors: true });
const edgeMetal = new MeshStandardMaterial({ name: 'Worn steel edges', color: 0x777b72, metalness: .73, roughness: .38, vertexColors: true });
const dark = new MeshStandardMaterial({ name: 'Recessed parts', color: 0x171a18, metalness: .24, roughness: .7 });
const wood = new MeshStandardMaterial({ name: 'Oiled beech furniture', color: 0xffffff, map: woodTexture, roughness: .62, vertexColors: true });
const polymer = new MeshStandardMaterial({ name: 'Ribbed polymer grip', color: 0x292c28, roughness: .81, vertexColors: true });
const glass = new MeshStandardMaterial({
  name: 'Optic glass', color: 0x163834, metalness: .08, roughness: .08,
  transparent: true, opacity: .10, depthWrite: false, side: DoubleSide,
});
const reticleMat = new MeshStandardMaterial({
  name: 'Optic reticle', color: 0xff6a30, emissive: 0xff5522, emissiveIntensity: 3.5,
  roughness: .2, side: DoubleSide,
});

function add(geometry, material) {
  if (geometry.index) {
    const indices = geometry.index.array, position = geometry.attributes.position;
    const valid = [], a = new Vector3(), b = new Vector3(), c = new Vector3();
    for (let i = 0; i < indices.length; i += 3) {
      a.fromBufferAttribute(position, indices[i]);
      b.fromBufferAttribute(position, indices[i + 1]).sub(a);
      c.fromBufferAttribute(position, indices[i + 2]).sub(a);
      if (b.cross(c).lengthSq() > 1e-22) valid.push(indices[i], indices[i + 1], indices[i + 2]);
    }
    geometry.setIndex(valid);
  }
  const mesh = geometry.index ? geometry.toNonIndexed() : geometry;
  mesh.clearGroups();
  const position = mesh.attributes.position, normal = mesh.attributes.normal, uv = mesh.attributes.uv;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const nx = Math.abs(normal.getX(i)), ny = Math.abs(normal.getY(i)), nz = Math.abs(normal.getZ(i));
    const face = Math.max(nx, ny, nz);
    uv.setXY(i, (face === nz ? x : z) * (material === wood ? 8 : 34), (face === ny ? x : y) * (material === wood ? 8 : 34));
    const wear = material === receiverMetal || material === metal || material === edgeMetal ? 1 + (1 - face) * .16 : 1;
    const value = wear * (.94 + .035 * Math.sin(z * 123 + y * 81 + x * 69));
    colors.set([value, value, value], i * 3);
  }
  mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const groups = batches.get(part);
  if (!groups.has(material)) groups.set(material, []);
  groups.get(material).push(mesh);
}

function outline(points, Type = Shape) {
  const shape = new Type(); shape.moveTo(...points[0]);
  for (const point of points.slice(1)) shape.lineTo(...point);
  shape.closePath(); return shape;
}
function side(points, width, material, x = 0, holes = [], bevel = .0012, segments = 2) {
  const shape = outline(points);
  shape.holes.push(...holes.map(hole => outline(hole, Path)));
  const geometry = new ExtrudeGeometry(shape, {
    depth: width - 2 * bevel, bevelEnabled: bevel > 0,
    bevelThickness: bevel, bevelSize: bevel, bevelSegments: segments,
  });
  geometry.rotateY(-Math.PI / 2).translate(x + width / 2 - bevel, 0, 0);
  add(geometry, material);
}
function box(z, y, length, height, width, material, x = 0, bevel = .001) {
  side([[z - length / 2, y - height / 2], [z + length / 2, y - height / 2],
    [z + length / 2, y + height / 2], [z - length / 2, y + height / 2]], width, material, x, [], bevel, 2);
}
function roundedRect(z, y, width, height, radius, segments = 4) {
  const shape = new Shape();
  shape.moveTo(z - width / 2 + radius, y - height / 2);
  shape.lineTo(z + width / 2 - radius, y - height / 2);
  shape.quadraticCurveTo(z + width / 2, y - height / 2, z + width / 2, y - height / 2 + radius);
  shape.lineTo(z + width / 2, y + height / 2 - radius);
  shape.quadraticCurveTo(z + width / 2, y + height / 2, z + width / 2 - radius, y + height / 2);
  shape.lineTo(z - width / 2 + radius, y + height / 2);
  shape.quadraticCurveTo(z - width / 2, y + height / 2, z - width / 2, y + height / 2 - radius);
  shape.lineTo(z - width / 2, y - height / 2 + radius);
  shape.quadraticCurveTo(z - width / 2, y - height / 2, z - width / 2 + radius, y - height / 2);
  const points = [];
  shape.getPoints(segments).forEach(point => points.push([point.x, point.y]));
  return points;
}
function tube(profile, start, end, material, segments = 28) {
  const a = new Vector3(...start), b = new Vector3(...end), axis = b.clone().sub(a);
  const geometry = new LatheGeometry(profile.map(([offset, radius]) => new Vector2(radius, offset * axis.length())), segments);
  const transform = new Mesh(); transform.position.copy(a); transform.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize()); transform.updateMatrix();
  geometry.applyMatrix4(transform.matrix); add(geometry, material);
}
function sleeve(z0, z1, y, radius, material, segments = 32, detail = .1) {
  tube([[0, 0], [0, radius * .84], [detail, radius], [1 - detail, radius], [1, radius * .86], [1, 0]], [0, y, z0], [0, y, z1], material, segments);
}
function hollowTube(z0, z1, y, rIn, rOut, material, segments = 32) {
  tube([[0, rIn], [0, rOut], [.06, rOut], [.94, rOut], [1, rOut], [1, rIn], [0, rIn]], [0, y, z0], [0, y, z1], material, segments);
}
function lens(z, y, radius, material, segments = 32) {
  const geometry = new CircleGeometry(radius, segments);
  geometry.translate(0, y, z);
  add(geometry, material);
}
function rod(a, b, radius, material, segments = 18) {
  tube([[0, 0], [0, radius * .82], [.08, radius], [.92, radius], [1, radius * .84], [1, 0]], a, b, material, segments);
}
function fastener(x, y, z, radius = .004) {
  sleeve(z, z + .0018, y, radius, edgeMetal, 10, .2);
  sleeve(z + .0018, z + .002, y, radius * .43, dark, 6, .2);
}
function group(name) {
  const value = new Group(); value.name = name; attachmentScene.add(value); batches.set(value, new Map()); return value;
}

// Receiver: stamped-steel AK/RPK body with top picatinny rail, forward magwell,
// central trigger guard, and swept rear wood grip aligned to gripR (z = +0.13).
side([[-.155,.075],[-.139,.029],[-.114,.013],[.108,.012],[.144,.024],[.154,.054],[.138,.091],[-.126,.091]], .062, receiverMetal, 0, [], .003, 3);
side([[-.137,.048],[-.126,.018],[-.099,.004],[.092,.004],[.118,.022],[.124,.050],[.100,.064],[-.12,.064]], .004, metal, .032, [], .0015);
side(roundedRect(-.005,.049,.161,.017,.006), .0025, dark, .034, [], .0006);
side(roundedRect(-.009,.05,.126,.009,.003), .0012, edgeMetal, .036, [], .0003, 1);
for (const s of [-1, 1]) {
  side([[-.108,.080],[-.104,.069],[.073,.069],[.081,.079],[.076,.088],[-.103,.088]], .003, metal, s * .033, [], .0006, 1);
  for (const [z,y] of [[-.116,.028],[-.097,.066],[.106,.029],[.132,.053]]) fastener(s * .034, y, z, .0042);
  side(roundedRect(-.005,.025,.07,.007,.003), .0017, dark, s * .032, [], .0003, 1);
}
// Permanent receiver picatinny rail so both optics mount cleanly onto the chassis.
box(-.052, .096, .185, .009, .035, metal, 0, .0012);
for (let i = 0; i < 16; i++) box(-.126 + i * .0095, .103, .0042, .0055, .038, edgeMetal, 0, .0006);

// Forward magazine well (z = -0.118..-0.012), trigger & guard (z = +0.014..+0.082),
// and swept rear pistol grip (z = +0.088..+0.155) matching right hand gripR.
side([[-.118,.014],[-.110,-.012],[-.096,-.021],[-.020,-.021],[-.008,-.009],[-.004,.014]], .048, metal, 0, [], .0018);
side([[-.112,-.005],[-.106,-.029],[-.095,-.033],[-.017,-.032],[-.007,-.019],[-.012,-.005]], .042, polymer, 0, [], .0015);
// Magazine paddle release latch directly behind the magwell.
box(-.002, -.004, .016, .018, .022, metal, 0, .0015);
for (const s of [-1,1]) box(.002, .004, .020, .0035, .0022, edgeMetal, s * .023, .0005);
// Open trigger guard + curved trigger.
side([[.018,-.014],[.078,-.016],[.088,-.024],[.086,-.052],[.076,-.065],[.020,-.066],[.010,-.052],[.012,-.027]], .010, metal, 0, [[[0.022,-.026],[0.026,-.056],[0.072,-.057],[0.079,-.049],[0.078,-.025]]], .0012);
rod([0,-.018,.044],[0,-.045,.050],.0022,edgeMetal,10);
// Swept wood pistol grip at rear of receiver.
side([[.088,-.014],[.092,-.044],[.106,-.088],[.132,-.102],[.158,-.090],[.140,-.022]], .033, wood, 0, [], .004, 4);
side([[.089,-.010],[.139,-.013],[.144,-.025],[.091,-.023]], .036, metal, 0, [], .0014);
for (const s of [-1, 1]) for (let i = 0; i < 8; i++) box(.118 + i * .002, -.038 - i * .006, .018, .0018, .0016, metal, s * .017, .0004);

// Long, heavy barrel, gas tube, cooling slots, and permanent front sight post/hood.
part = parts.Barrel;
sleeve(-.102,-.322,.041,.028,metal,30,.08);
sleeve(-.307,-.865,.041,.017,edgeMetal,28,.1);
sleeve(-.842,-.907,.041,.018,metal,28,.1);
for (const z of [-.330,-.831,-.864]) sleeve(z,z-.006,.041,.021,dark,24,.2);
// Fixed RPK front sight base, protective side ears, and sharp center post (tip at y = 0.135).
side([[-.817,.051],[-.824,.068],[-.821,.110],[-.789,.110],[-.790,.068],[-.798,.052]],.016,metal,0,[],.0012);
for (const s of [-1, 1]) {
  side([[-.814,.108],[-.812,.138],[-.796,.138],[-.795,.108]], .0026, metal, s * .0076, [], .0006, 1);
}
box(-.804, .1225, .0045, .025, .0024, edgeMetal, 0, .0004);

part = parts.GasSystem;
sleeve(-.095,-.393,.089,.012,metal,24,.1);
sleeve(-.097,-.348,.089,.017,receiverMetal,24,.1);
rod([0,.105,-.102],[0,.106,-.363],.003,edgeMetal,12);
box(-.345,.093,.038,.025,.047,receiverMetal,0,.0018);
for(const s of [-1,1]) for (let i=0;i<3;i++) box(-.189-i*.047,.095,.022,.003,.003,dark,s*.023,.0006);

part = parts.Handguard;
side([[-.102,.073],[-.110,.056],[-.122,.020],[-.337,.020],[-.362,.036],[-.355,.074],[-.322,.082],[-.125,.082]], .051, wood,0,[],.003,3);
for(const s of [-1,1]) {
  side([[-.130,.074],[-.135,.066],[-.331,.066],[-.343,.054],[-.335,.048],[-.124,.052]],.0035,metal,s*.026,[],.001);
  for(let i=0;i<11;i++) box(-.145-i*.017,.038,.006,.017,.002,dark,s*.026,.001);
}

// Fixed RPK bipod folds from the forward gas block; its legs are individually modeled.
function bipodMesh() {
  box(-.375,.015,.050,.018,.056,receiverMetal,0,.002);
  for(const s of [-1,1]) {
    const x=s*.032;
    rod([x,.015,-.386],[x,.002,-.415],.008,metal,18);
    rod([x,.002,-.415],[s*.085,-.133,-.477],.009,receiverMetal,20);
    rod([s*.085,-.133,-.477],[s*.094,-.178,-.482],.011,polymer,20);
    rod([s*.066,-.112,-.462],[s*.089,-.143,-.473],.0045,edgeMetal,12);
  }
}
part = parts.Bipod;
bipodMesh();

// Curved 40-round RPK magazine feeds from forward magwell (-0.105..-0.015) and curves FORWARD (-Z)!
function curvedMagazine(depth, width, material, { drum = false, fast = false } = {}) {
  if (drum) {
    // Upper feed tower seats squarely into the magwell (-0.108..-0.016).
    side([[-.104,-.014],[-.104,-.062],[-.020,-.062],[-.018,-.014]], .045, receiverMetal, 0, [], .0016);
    sleeve(-.026,-.162,-.108,.092,material,40,.08);
    for(const s of [-1,1]) sleeve(-.033,-.154,-.108,.095,edgeMetal,40,.06);
    sleeve(-.018,-.033,-.108,.030,receiverMetal,28,.12);
    for(const s of [-1,1]) for(let i=0;i<6;i++) {
      const a = i * Math.PI / 3;
      box(-.092 + .064 * Math.cos(a), -.108 + .064 * Math.sin(a), .010, .010, .003, edgeMetal, s * .069, .0006);
    }
    return;
  }
  const shape = new Shape();
  shape.moveTo(-.106, -.018);
  shape.lineTo(-.018, -.020);
  shape.bezierCurveTo(-.020, -.072, -.042, -depth * .56, -.088, -depth + .018);
  shape.lineTo(-.102, -depth + .004);
  shape.bezierCurveTo(-.142, -depth - .005, -.166, -depth + .002, -.178, -depth + .016);
  shape.lineTo(-.166, -depth + .034);
  shape.bezierCurveTo(-.146, -depth * .58, -.126, -.075, -.106, -.018);
  const points = shape.getPoints(18).map(p => [p.x, p.y]);
  side(points, width, material, 0, [], .002, 3);
  for(const s of [-1,1]) {
    for(let i=0;i<6;i++) {
      const y = -.048 - i * ((depth - .052) / 6);
      const z = -.064 - i * .011;
      side([[z,y],[z-.007,y],[z-.016,y-.018],[z-.011,y-.023],[z-.004,y-.019]], .0028, edgeMetal, s * width * .48, [], .0007, 1);
    }
    box(-.064, -.036, .084, .004, .003, edgeMetal, s * width * .49, .0006);
  }
  if (fast) {
    // Extended rubberized tactical magpul pad + finger pull-loop at base.
    side([[-.182,-depth+.010],[-.092,-depth+.005],[-.082,-depth-.014],[-.186,-depth-.008]], width + .007, receiverMetal, 0, [], .002, 3);
    side([[-.156,-depth-.006],[-.116,-depth-.008],[-.108,-depth-.036],[-.162,-depth-.034]], .022, polymer, 0, [[[-.147,-depth-.013],[-.122,-depth-.014],[-.119,-depth-.028],[-.150,-depth-.027]]], .0016);
  } else {
    side([[-.176,-depth+.014],[-.090,-depth+.010],[-.088,-depth+.025],[-.174,-depth+.029]], width + .003, metal, 0, [], .0014, 2);
  }
}
part = parts.Magazine;
curvedMagazine(.225, .046, metal);

// Walnut clubfoot buttstock.
function woodStock() {
  side([[.135,.075],[.207,.101],[.319,.106],[.390,.086],[.417,.067],[.411,-.052],[.392,-.077],[.340,-.074],[.235,-.035],[.155,-.018],[.130,.012]],.052,wood,0,[],.004,4);
  side([[.191,.098],[.263,.128],[.370,.120],[.403,.093],[.364,.075],[.274,.080]],.046,wood,0,[],.003,3);
  for(const s of [-1,1]) {
    side([[.226,.078],[.338,.090],[.371,.074],[.363,-.050],[.334,-.059],[.246,-.026]],.003,dark,s*.027,[],.001);
    side([[.246,.078],[.339,.083],[.352,.068],[.347,-.035],[.324,-.045],[.256,-.020]],.0018,wood,s*.029,[],.0006);
    fastener(s*.029,.031,.359,.0046); fastener(s*.029,-.045,.359,.0042);
  }
  side([[.397,.079],[.427,.075],[.433,.058],[.431,-.066],[.417,-.082],[.392,-.073],[.398,-.052]],.062,polymer,0,[],.0035,4);
  for(let i=0;i<9;i++) box(.428,-.056+i*.013,.006,.004,.057,polymer,0,.0008);
}
part = parts.Stock;
woodStock();

// Rear iron U-notch tangent sight (wide open center notch along y = 0.135; front post & rail stay on Barrel & Receiver).
part = parts.Optic;
box(.108,.098,.026,.010,.022,metal,0,.0010);
box(.108,.109,.016,.014,.020,receiverMetal,0,.0009);
for (const s of [-1, 1]) {
  side([[.101,.114],[.103,.132],[.115,.132],[.117,.114]], .0042, receiverMetal, s * .0068, [], .0005, 1);
  side([[.099,.112],[.102,.138],[.116,.138],[.119,.112]], .0030, metal, s * .0102, [], .0006, 1);
}

// Factory slant brake.
part = parts.Muzzle;
sleeve(-.875,-.977,.041,.020,metal,30,.08);
side([[-.885,.018],[-.900,.014],[-.914,.023],[-.917,.061],[-.906,.069],[-.885,.061]],.044,receiverMetal,0,[],.002,3);
for(const s of [-1,1]) for(const z of [-.893,-.905,-.913]) {
  side(roundedRect(z,.042,.006,.024,.002),.0017,dark,s*.022,[],.0004,1);
  box(z+.004,.042,.002,.022,.002,edgeMetal,s*.023,.0004);
}

// === RPK ATTACHMENT VARIANTS (loaded under scene 'RPK_attachments') ===

// 1. Optics: wide-window thin-bezel hollow tubes (non-overlapping rings, zero z-fighting!) + crisp reticle.
part = group('rpkprism');
const prismY = .148;
// Rail clamp base sitting cleanly on receiver picatinny rail (y = 0.106).
box(-.012, .106, .054, .014, .042, receiverMetal, 0, .0016);
for (const s of [-1, 1]) for (const z of [-.030, .006]) fastener(s * .022, .106, z, .0040);
// Compact structural riser cheeks cleanly outside the outer housing (r = 0.026).
for (const s of [-1, 1]) {
  side([[-.042,.110],[-.034,.104],[.010,.104],[.018,.112],[.014,.166],[-.034,.168],[-.044,.154]], .0055, receiverMetal, s * .0255, [], .0014, 2);
}
// Non-overlapping thin-walled wide optical housing (length 6.4 cm, inner bore r = 0.022).
hollowTube(.020, -.044, prismY, .022, .0248, dark, 36);
hollowTube(.020, .006, prismY, .0250, .0265, receiverMetal, 36);
hollowTube(-.028, -.044, prismY, .0250, .0268, receiverMetal, 36);
rod([0, prismY + .024, -.012], [0, prismY + .035, -.012], .0075, edgeMetal, 20);
// Single clear anti-reflective front objective glass + crisp glowing chevron reticle.
lens(-.042, prismY, .0215, glass, 32);
box(-.012, prismY + .0004, .0010, .0014, .0014, reticleMat, 0, .0001);
for (const s of [-1, 1]) rod([s * .0010, prismY - .0006, -.012], [s * .0042, prismY - .0044, -.012], .0006, reticleMat, 8);

part = group('rpkscope');
const scopeY = .156;
// Riser rail + twin sleek scope rings cleanly seated on receiver rail (y = 0.106).
box(-.025, .105, .092, .012, .044, receiverMetal, 0, .0015);
for (const z of [.006, -.058]) {
  box(z, .118, .018, .022, .038, metal, 0, .0014);
  hollowTube(z - .009, z + .009, scopeY, .0268, .030, edgeMetal, 32);
  for (const s of [-1, 1]) fastener(s * .023, .105, z, .0038);
}
// Non-overlapping main inner tunnel (rIn = 0.0235) + wider front objective bell (zero coplanar surfaces!).
hollowTube(.040, -.068, scopeY, .0235, .0265, dark, 36);
hollowTube(.040, .024, scopeY, .0267, .0285, receiverMetal, 36);
hollowTube(-.068, -.104, scopeY, .0260, .0305, receiverMetal, 36);
// Compact top & side adjustment turrets.
rod([0, scopeY + .025, -.026], [0, scopeY + .041, -.026], .009, edgeMetal, 22);
rod([.025, scopeY, -.026], [.040, scopeY, -.026], .0085, edgeMetal, 22);
// Single clear coated objective lens + fine illuminated crosshair & center dot.
lens(-.101, scopeY, .0255, glass, 36);
box(-.022, scopeY, .0009, .0014, .0014, reticleMat, 0, .0001);
box(-.022, scopeY, .0009, .024, .00055, reticleMat, 0, .0001);
box(-.022, scopeY, .0009, .00055, .024, reticleMat, 0, .0001);

// 2. Muzzles: distinct tank brake vs chunky tactical suppressor.
part = group('rpkbrake');
sleeve(-.884, -.904, .041, .021, edgeMetal, 28, .12);
side([[-.896,.013],[-.924,.010],[-.944,.018],[-.948,.066],[-.930,.074],[-.896,.064]], .056, metal, 0, [], .0022, 3);
for (const s of [-1, 1]) for (const z of [-.907, -.923, -.937]) {
  side(roundedRect(z, .043, .009, .034, .002), .002, dark, s * .028, [], .0005, 1);
  box(z + .005, .043, .0025, .032, .0022, edgeMetal, s * .029, .0004);
}
part = group('rpkquiet');
sleeve(-.882, -1.073, .041, .029, metal, 36, .09);
for (const z of [-.895, -1.015]) sleeve(z, z - .016, .041, .032, receiverMetal, 32, .1);
for (const s of [-1, 1]) for (let i = 0; i < 6; i++) side(roundedRect(-.928 - i * .014, .041, .005, .023, .0015), .0016, dark, s * .031, [], .0003, 1);
sleeve(-1.071, -1.074, .041, .012, dark, 24, .1);

// 3. Underbarrel: deployed bipod vs slim polymer handstop.
part = group('rpkbipod');
bipodMesh();
part = group('rpkfold');
box(-.348, .012, .064, .016, .046, receiverMetal, 0, .002);
side([[-.322,.010],[-.314,-.014],[-.332,-.044],[-.378,-.038],[-.394,-.016],[-.378,.010]], .036, polymer, 0, [], .0024, 3);
for (const s of [-1, 1]) for (let i = 0; i < 4; i++) box(-.342, .002 - i * .008, .005, .002, .002, edgeMetal, s * .019, .0004);

// 4. Magazines: forward-curved 40rd steel vs 75rd drum vs fast polymer pull-loop mag.
part = group('rpk40');
curvedMagazine(.225, .046, metal);
part = group('rpk75');
curvedMagazine(.225, .046, metal, { drum: true });
part = group('rpkfast');
curvedMagazine(.225, .046, polymer, { fast: true });

// 5. Stocks: beechwood clubfoot vs tubular skeleton folding stock (fixed axes!).
part = group('rpkwood');
woodStock();
part = group('rpkfoldstock');
// Receiver side-folding hinge trunnion block.
box(.144, .044, .028, .068, .048, receiverMetal, 0, .0025);
for (const s of [-1, 1]) fastener(s * .025, .054, .142, .0052);
// Twin horizontal tubular struts + angled skeleton strut frame with window cutout (stays inside x = +-0.024).
for (const s of [-1, 1]) {
  rod([s * .014, .058, .145], [s * .014, .062, .362], .0095, metal, 20);
  rod([s * .014, -.004, .148], [s * .014, -.042, .354], .0085, receiverMetal, 20);
}
side([[.152,.066],[.358,.070],[.364,-.048],[.328,-.056],[.152,.008]], .024, metal, 0,
  [[[.186,.048],[.330,.052],[.332,-.030],[.186,.004]]], .002, 3);
// Slim tactical rubber buttpad.
side([[.354,.068],[.386,.064],[.392,.044],[.390,-.056],[.374,-.070],[.352,-.060]], .048, polymer, 0, [], .003, 3);
for (let i = 0; i < 7; i++) box(.390, -.046 + i * .015, .006, .004, .042, polymer, 0, .0008);

let factoryTriangles = 0;
for (const [grp, materials] of batches) {
  let triangles = 0;
  for (const [material, pieces] of materials) {
    const merged = mergeGeometries(pieces, false);
    if (!merged) throw Error('Unable to merge RPK geometry: ' + grp.name + ' / ' + material.name);
    const mesh = new Mesh(mergeVertices(merged), material);
    mesh.name = grp.name + ' / ' + material.name;
    if (material === metal || material === receiverMetal || material === edgeMetal) mesh.userData.camoSurface = 'metal';
    if (material === polymer) mesh.userData.camoSurface = 'polymer';
    triangles += mesh.geometry.index.count / 3;
    grp.add(mesh);
  }
  if (grp.parent === root) factoryTriangles += triangles;
  if (triangles) console.log(grp.name, triangles, 'triangles');
}
if (factoryTriangles < 4_000 || factoryTriangles > 45_000) throw Error('RPK factory exterior has an unexpected triangle count: ' + factoryTriangles);
const factoryScene = new Scene(); factoryScene.name = 'RPK factory'; factoryScene.add(root);
const bytes = await new GLTFExporter().parseAsync([factoryScene, attachmentScene], { binary: true });
await fs.writeFile(new URL('../assets/models/rpk.glb', import.meta.url), Buffer.from(bytes));
console.log('RPK GLB:', factoryTriangles, 'factory triangles,', Buffer.byteLength(bytes), 'bytes.');
