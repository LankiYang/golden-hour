import fs from 'node:fs/promises';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import {
  CanvasTexture, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Group, LatheGeometry,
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
const batches = new Map([...Object.values(parts), attachmentScene].map(group => [group, new Map()]));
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
const glass = new MeshStandardMaterial({ name: 'Optic glass', color: 0x4f8075, metalness: .44, roughness: .2, side: DoubleSide });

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
  const geometry = new ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: bevel > 0,
    bevelThickness: bevel, bevelSize: bevel, bevelSegments: segments });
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
function rod(a, b, radius, material, segments = 18) {
  tube([[0, 0], [0, radius * .82], [.08, radius], [.92, radius], [1, radius * .84], [1, 0]], a, b, material, segments);
}
function fastener(x, y, z, radius = .004) {
  sleeve.call(null, z, z + .0018, y, radius, edgeMetal, 10, .2);
  sleeve(z + .0018, z + .002, y, radius * .43, dark, 6, .2);
}
function group(name) {
  const value = new Group(); value.name = name; attachmentScene.add(value); batches.set(value, new Map()); return value;
}

// Receiver: a stamped-steel body with visible rails, rivets, trigger and grip.
side([[-.155,.075],[-.139,.029],[-.114,.013],[.090,.012],[.132,.025],[.151,.054],[.136,.091],[-.126,.091]], .062, receiverMetal, 0, [], .003, 3);
side([[-.137,.048],[-.126,.018],[-.099,.004],[.078,.004],[.112,.022],[.118,.050],[.096,.064],[-.12,.064]], .004, metal, .032, [], .0015);
side(roundedRect(-.005,.049,.161,.017,.006), .0025, dark, .034, [], .0006);
side(roundedRect(-.009,.05,.126,.009,.003), .0012, edgeMetal, .036, [], .0003, 1);
for (const s of [-1, 1]) {
  side([[-.108,.080],[-.104,.069],[.073,.069],[.081,.079],[.076,.088],[-.103,.088]], .003, metal, s * .033, [], .0006, 1);
  for (const [z,y] of [[-.116,.028],[-.097,.066],[.089,.029],[.123,.053]]) fastener(s * .034, y, z, .0042);
  side(roundedRect(-.005,.025,.07,.007,.003), .0017, dark, s * .032, [], .0003, 1);
}
// Magazine well, open trigger guard, hand grip, trigger and controls.
side([[-.075,.012],[-.066,-.013],[-.051,-.023],[.023,-.023],[.039,-.009],[.044,.014]], .046, metal, 0, [], .0018);
side([[-.069,-.006],[-.061,-.031],[-.050,-.035],[.029,-.034],[.040,-.021],[.034,-.006]], .039, polymer, 0, [], .0015);
side([[-.052,-.017],[-.046,-.043],[-.031,-.080],[-.007,-.091],[.021,-.082],[.011,-.031]], .034, wood, 0, [], .004, 4);
for (const s of [-1, 1]) for (let i = 0; i < 8; i++) box(.002, -.036 - i * .005, .018, .0018, .0016, metal, s * .017, .0004);
side([[-.004,-.014],[.031,-.016],[.042,-.024],[.040,-.052],[.032,-.065],[-.001,-.066],[-.012,-.052],[-.010,-.027]], .010, metal, 0, [[[-.001,-.027],[.004,-.057],[.028,-.058],[.035,-.051],[.034,-.026]]], .0012);
rod([0,-.025,-.022],[0,-.045,-.027],.0022,edgeMetal,10);
box(-.071, .002, .035, .018, .043, metal, 0, .002);
for (const s of [-1,1]) box(-.080, .010, .027, .0035, .0022, edgeMetal, s * .023, .0005);

// Long, heavy barrel, gas tube and cooling slots distinguish the RPK from a carbine.
part = parts.Barrel;
sleeve(-.102,-.322,.041,.028,metal,30,.08);
sleeve(-.307,-.865,.041,.017,edgeMetal,28,.1);
sleeve(-.842,-.907,.041,.018,metal,28,.1);
for (const z of [-.330,-.831,-.864]) sleeve(z,z-.006,.041,.021,dark,24,.2);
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
part = parts.Bipod;
box(-.375,.015,.050,.018,.056,receiverMetal,0,.002);
for(const s of [-1,1]) {
  const x=s*.032;
  rod([x,.015,-.386],[x,.002,-.415],.008,metal,18);
  rod([x,.002,-.415],[s*.085,-.133,-.477],.009,receiverMetal,20);
  rod([s*.085,-.133,-.477],[s*.094,-.178,-.482],.011,polymer,20);
  rod([s*.066,-.112,-.462],[s*.089,-.143,-.473],.0045,edgeMetal,12);
}

// Curved 40-round magazine has a forward belly, patterned witness marks and a lip.
part = parts.Magazine;
function curvedMagazine(depth, width, material, drum = false) {
  if (drum) {
    sleeve(-.023,-.161,-.064,.092,material,40,.08);
    for(const s of [-1,1]) sleeve(-.03,-.153,-.064,.095,edgeMetal,40,.06);
    box(-.024,-.078,.029,.015,.035,metal,0,.002);
    for(const s of [-1,1]) for(let i=0;i<6;i++) box(-.10,-.064+i*.023,.004,.0014,.002,edgeMetal,s*width*.51,.0004);
    return;
  }
  const shape = new Shape();
  shape.moveTo(-.038,-.022); shape.lineTo(.053,-.023); shape.lineTo(.066,-.041);
  shape.bezierCurveTo(.068,-.075,.082,-depth*.55,.103,-depth+.019);
  shape.lineTo(.090,-depth+.004); shape.bezierCurveTo(.042,-depth-.006,-.043,-depth+.002,-.055,-depth+.015);
  shape.lineTo(-.045,-depth+.031); shape.bezierCurveTo(-.021,-depth*.56,-.012,-.075,-.038,-.022);
  const points = shape.getPoints(18).map(p=>[p.x,p.y]);
  side(points,width,material,0,[],.002,3);
  for(const s of [-1,1]) {
    for(let i=0;i<6;i++) {
      const y=-.052-i*((depth-.045)/6), z=-.004+i*.006;
      side([[z,y],[z+.006,y],[z+.013,y-.018],[z+.010,y-.023],[z+.004,y-.020]],.0026,edgeMetal,s*width*.48,[],.0007,1);
    }
    box(.005,-.036,.087,.004,.003,edgeMetal,s*width*.49,.0006);
  }
  side([[-.049,-depth+.016],[.097,-depth+.012],[.098,-depth+.027],[-.050,-depth+.031]],width+.003,metal,0,[],.0014,2);
}
curvedMagazine(.222,.047,metal);

// Walnut buttstock and comb are separate from the padded heel for camo/variant swapping.
part = parts.Stock;
side([[.135,.075],[.207,.101],[.319,.106],[.390,.086],[.417,.067],[.411,-.052],[.392,-.077],[.340,-.074],[.235,-.035],[.155,-.018],[.130,.012]],.052,wood,0,[],.004,4);
side([[.191,.098],[.263,.128],[.370,.120],[.403,.093],[.364,.075],[.274,.080]],.046,wood,0,[],.003,3);
for(const s of [-1,1]) {
  side([[.226,.078],[.338,.090],[.371,.074],[.363,-.050],[.334,-.059],[.246,-.026]],.003,dark,s*.027,[],.001);
  side([[.246,.078],[.339,.083],[.352,.068],[.347,-.035],[.324,-.045],[.256,-.020]],.0018,wood,s*.029,[],.0006);
  fastener(s*.029,.031,.359,.0046); fastener(s*.029,-.045,.359,.0042);
}
side([[.397,.079],[.427,.075],[.433,.058],[.431,-.066],[.417,-.082],[.392,-.073],[.398,-.052]],.062,polymer,0,[],.0035,4);
for(let i=0;i<9;i++) box(.428,-.056+i*.013,.006,.004,.057,polymer,0,.0008);

// Iron sights, a wide front hood and the RPK's high rear tangent leaf.
part = parts.Optic;
box(.119,.095,.038,.010,.026,metal,0,.0013);
side([[.083,.099],[.090,.158],[.101,.166],[.133,.163],[.143,.152],[.145,.099]],.008,receiverMetal,0,[],.0017);
side([[.105,.102],[.111,.152],[.124,.153],[.130,.103]],.003,dark,.005,[],.0006,1);
side([[-.817,.051],[-.824,.068],[-.821,.113],[-.814,.126],[-.794,.128],[-.786,.115],[-.789,.069],[-.798,.052]],.009,metal,0,[],.0015);
side([[-.811,.057],[-.814,.070],[-.812,.108],[-.806,.118],[-.800,.116],[-.795,.106],[-.796,.072],[-.802,.058]],.002,dark,.006,[],.0006,1);
box(.105,.135,.028,.012,.030,metal,0,.0018);
// top rail runs from the receiver across the rear sight.
box(-.059,.099,.138,.009,.035,metal,0,.0012);
for(let i=0;i<13;i++) box(-.112+i*.009,.107,.004,.006,.038,edgeMetal,0,.0006);

// Factory slant brake is the default; alternate parts replace only the matching slot.
part = parts.Muzzle;
sleeve(-.875,-.977,.041,.020,metal,30,.08);
side([[-.885,.018],[-.900,.014],[-.914,.023],[-.917,.061],[-.906,.069],[-.885,.061]],.044,receiverMetal,0,[],.002,3);
for(const s of [-1,1]) for(const z of [-.893,-.905,-.913]) {
  side(roundedRect(z,.042,.006,.024,.002),.0017,dark,s*.022,[],.0004,1);
  box(z+.004,.042,.002,.022,.002,edgeMetal,s*.023,.0004);
}

// Mounts expose real alternate geometry for the gunsmith, not flat icons.
part = group('rpkprism');
side([[-.115,.105],[-.107,.094],[-.071,.094],[-.052,.103],[.025,.103],[.043,.116],[.039,.153],[-.086,.158],[-.113,.145]],.061,receiverMetal,0,[],.0025,3);
for(const [z,r] of [[-.111,.022],[.042,.019]]) sleeve(z,z+.014,.132,r,metal,24,.15);
sleeve(-.114,-.116,.132,.017,glass,24,.1); sleeve(.043,.045,.132,.014,glass,24,.1);
box(-.034,.094,.049,.009,.036,metal,0,.0012);
part = group('rpkscope');
sleeve(.060,-.220,.145,.025,metal,36,.08);
for(const [z,r] of [[.049,.025],[-.204,.038]]) sleeve(z,z-.018,.145,r,receiverMetal,30,.1);
sleeve(.057,.059,.145,.017,glass,26,.1); sleeve(-.218,-.220,.145,.032,glass,30,.1);
for(const z of [.022,-.047]) { box(z,.108,.026,.012,.043,metal,0,.0016); sleeve(z-.014,z+.014,.145,.022,edgeMetal,24,.1); }
box(-.04,.092,.060,.009,.043,receiverMetal,0,.001);

part = group('rpkbrake');
sleeve(-.884,-.897,.041,.019,edgeMetal,28,.12);
side([[-.891,.018],[-.913,.014],[-.928,.023],[-.931,.063],[-.919,.071],[-.890,.061]],.050,metal,0,[],.002,3);
for(const s of [-1,1]) for(const z of [-.900,-.914,-.926]) {
  side(roundedRect(z,.043,.007,.029,.002),.0018,dark,s*.025,[],.00045,1);
  box(z+.004,.043,.002,.026,.002,edgeMetal,s*.026,.0004);
}
part = group('rpkquiet');
sleeve(-.884,-1.073,.041,.027,metal,36,.09);
for(const z of [-.91,-1.02]) sleeve(z,z-.014,.041,.030,receiverMetal,32,.1);
for(const s of [-1,1]) for(let i=0;i<6;i++) side(roundedRect(-.933-i*.012,.041,.004,.021,.0015),.0014,dark,s*.029,[],.0003,1);

part = group('rpkbipod');
box(-.375,.015,.050,.018,.056,receiverMetal,0,.002);
for(const s of [-1,1]) {
  const x=s*.032; rod([x,.015,-.386],[x,.002,-.415],.008,metal,18);
  rod([x,.002,-.415],[s*.085,-.133,-.477],.009,receiverMetal,20);
  rod([s*.085,-.133,-.477],[s*.094,-.178,-.482],.011,polymer,20);
  rod([s*.066,-.112,-.462],[s*.089,-.143,-.473],.0045,edgeMetal,12);
}
part = group('rpkfold');
box(-.356,.005,.048,.018,.053,receiverMetal,0,.002);
side([[-.339,.009],[-.331,-.012],[-.346,-.035],[-.392,-.031],[-.403,-.017],[-.387,.006]],.036,polymer,0,[],.002,3);
for(const s of [-1,1]) for(let i=0;i<4;i++) box(-.353,.002-i*.007,.004,.0017,.002,metal,s*.019,.0004);

part = group('rpk40');
curvedMagazine(.222,.047,metal);
part = group('rpk75');
curvedMagazine(.222,.047,metal,true);
part = group('rpkfast');
curvedMagazine(.222,.047,polymer);
side([[-.036,-.193],[.085,-.194],[.093,-.207],[.078,-.221],[-.040,-.220]],.050,receiverMetal,0,[],.0015,2);
for(const s of [-1,1]) box(.016,-.039,.074,.004,.002,edgeMetal,s*.026,.0004);

part = group('rpkwood');
side([[.135,.075],[.207,.101],[.319,.106],[.390,.086],[.417,.067],[.411,-.052],[.392,-.077],[.340,-.074],[.235,-.035],[.155,-.018],[.130,.012]],.052,wood,0,[],.004,4);
side([[.191,.098],[.263,.128],[.370,.120],[.403,.093],[.364,.075],[.274,.080]],.046,wood,0,[],.003,3);
side([[.397,.079],[.427,.075],[.433,.058],[.431,-.066],[.417,-.082],[.392,-.073],[.398,-.052]],.062,polymer,0,[],.0035,4);
part = group('rpkfoldstock');
rod([.137,.049,.075],[.357,.056,.074],.008,metal,18); rod([.137,-.035,.068],[.357,-.035,.071],.008,metal,18);
side([[.153,.056],[.188,.074],[.320,.078],[.368,.064],[.373,-.045],[.339,-.063],[.194,-.027],[.154,-.012]],.041,receiverMetal,0,[],.0025,3);
for(const s of [-1,1]) box(.285,.040,.045,.009,.004,metal,s*.022,.001);
side([[.364,.058],[.393,.056],[.399,.040],[.397,-.057],[.383,-.072],[.361,-.066],[.366,-.042]],.055,polymer,0,[],.0025,3);

let factoryTriangles = 0;
for (const [group, materials] of batches) {
  let triangles = 0;
  for (const [material, pieces] of materials) {
    const merged = mergeGeometries(pieces, false);
    if (!merged) throw Error('Unable to merge RPK geometry: ' + group.name + ' / ' + material.name);
    const mesh = new Mesh(mergeVertices(merged), material);
    mesh.name = group.name + ' / ' + material.name;
    if (material === metal || material === receiverMetal || material === edgeMetal) mesh.userData.camoSurface = 'metal';
    if (material === polymer) mesh.userData.camoSurface = 'polymer';
    triangles += mesh.geometry.index.count / 3;
    group.add(mesh);
  }
  if (group.parent === root) factoryTriangles += triangles;
  if (triangles) console.log(group.name, triangles, 'triangles');
}
if (factoryTriangles < 4_000 || factoryTriangles > 45_000) throw Error('RPK factory exterior has an unexpected triangle count: ' + factoryTriangles);
const factoryScene = new Scene(); factoryScene.name = 'RPK factory'; factoryScene.add(root);
const bytes = await new GLTFExporter().parseAsync([factoryScene, attachmentScene], { binary: true });
await fs.writeFile(new URL('../assets/models/rpk.glb', import.meta.url), Buffer.from(bytes));
console.log('RPK GLB:', factoryTriangles, 'factory triangles,', Buffer.byteLength(bytes), 'bytes.');
