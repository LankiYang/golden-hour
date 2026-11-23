import fs from 'node:fs/promises';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import {
  DataTexture, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Group, LatheGeometry, Mesh,
  MeshStandardMaterial, Path, PlaneGeometry, RepeatWrapping, RGBAFormat, Scene, Shape, SRGBColorSpace,
  Vector2, Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// Visual reference: CheyTac Black1-1 promotional side profile.
// https://cheytac.com/wp-content/uploads/2025/07/Black1-1.png
// All coordinates are in game asset space and describe exterior display meshes.
class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => {
      this.result = result;
      this.onloadend?.();
    });
  }
}
globalThis.FileReader = FileReader;
globalThis.ImageData = ImageData;
globalThis.document = { createElement: () => createCanvas(1, 1) };

const root = new Group();
root.name = 'M200_Intervention';
const parts = Object.fromEntries(['Frame', 'Bolt', 'Barrel', 'Muzzle', 'Magazine', 'Stock', 'Optic', 'Bipod'].map(name => {
  const group = new Group();
  group.name = name;
  root.add(group);
  return [name, group];
}));
const attachmentScene = new Scene();
attachmentScene.name = 'M200 attachments';
let part = parts.Frame;
const stations = [[-.95,-.99],[-.74,-.78],[-.44,-.46],[-.13,-.15],[.17,.137],[.23,.221],[.42,.42]];
const crossSectionScale = .88;
const barrelCenterY = .04;
const batches = new Map(Object.values(parts).map(group => [group, new Map()]));
const width = 96;
let seed = 0x200514;
const noise = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const height = Array.from({ length: width ** 2 }, noise);
const grainPixels = new Uint8Array(width ** 2 * 4);
for (let y = 0; y < width; y++) {
  for (let x = 0; x < width; x++) {
    const sample = (u, v) => height[((v + width) % width) * width + (u + width) % width];
    const normal = new Vector3((sample(x-1,y)-sample(x+1,y)) * .3, (sample(x,y-1)-sample(x,y+1)) * .3, 1).normalize();
    grainPixels.set([normal.x, normal.y, normal.z].map(value => Math.round(127.5 * (1 + value))), (y * width + x) * 4);
    grainPixels[(y * width + x) * 4 + 3] = 255;
  }
}
const grain = new DataTexture(grainPixels, width, width, RGBAFormat);
grain.wrapS = grain.wrapT = RepeatWrapping;
const finish = (name, color, metalness, roughness, grainScale) => new MeshStandardMaterial({
  name, color, metalness, roughness, vertexColors: true,
  ...(grainScale ? { normalMap: grain, normalScale: new Vector2(grainScale * .58, grainScale * .58) } : {}),
});
const ceramic = finish('Graphite ceramic coating', 0x4b5255, .43, .5, .44);
const upper = finish('Blue-black satin', 0x343e48, .56, .4, .36);
const steel = finish('Brushed gunmetal', 0x576168, .77, .37, .24);
const edge = finish('Satin edge trim', 0x737d81, .69, .35, .19);
const dark = finish('Shadowed seams', 0x171c21, .24, .65, 0);
const rubber = finish('Molded grip rubber', 0x282c2e, .02, .82, .75);
const polymer = finish('Textured stock polymer', 0x3b4243, .06, .64, .62);
const lens = finish('Blue-green optical coating', 0x497b88, .52, .17, 0);
lens.side = DoubleSide;
const bronze = finish('Warm registration marks', 0xa17b54, .49, .44, 0);

function add(geometry, material, { decal = false } = {}) {
  if (geometry.index) {
    const index = geometry.index.array;
    const position = geometry.attributes.position;
    const a = new Vector3(), b = new Vector3(), c = new Vector3();
    const triangles = [];
    for (let i = 0; i < index.length; i += 3) {
      a.fromBufferAttribute(position, index[i]);
      b.fromBufferAttribute(position, index[i + 1]).sub(a);
      c.fromBufferAttribute(position, index[i + 2]).sub(a);
      if (b.cross(c).lengthSq() > 1e-22) triangles.push(index[i], index[i + 1], index[i + 2]);
    }
    geometry.setIndex(triangles);
  }
  const mesh = geometry.index ? geometry.toNonIndexed() : geometry;
  mesh.clearGroups();
  const pos = mesh.attributes.position, norm = mesh.attributes.normal, uv = mesh.attributes.uv;
  const colors = new Float32Array(pos.count * 3);
  const normal = new Vector3();
  // Keep the rear of each long optic over the rail while drawing its bell back.
  const lengthScale = part === parts.Optic ? .97 * .94 : part.name === 'm200long' ? .94 : 1;
  const lengthOffset = part === parts.Optic ? .036 * .94 + .009 : part.name === 'm200long' ? .009 : part === parts.Bipod ? .026 : 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) * crossSectionScale;
    const y = barrelCenterY + (pos.getY(i) - barrelCenterY) * crossSectionScale;
    const sourceZ = pos.getZ(i) * lengthScale + lengthOffset;
    const end = stations.findIndex(([before]) => before >= sourceZ);
    const [startZ, startMapped] = stations[end - 1];
    const [endZ, endMapped] = stations[end];
    const scale = (endMapped - startMapped) / (endZ - startZ);
    const z = startMapped + (sourceZ - startZ) * scale;
    pos.setXYZ(i, x, y, z);
    normal.set(norm.getX(i) / crossSectionScale, norm.getY(i) / crossSectionScale, norm.getZ(i) / (lengthScale * scale));
    if (normal.lengthSq() === 0) normal.set(0, 1, 0);
    normal.normalize();
    norm.setXYZ(i, normal.x, normal.y, normal.z);
    const nx = Math.abs(norm.getX(i)), ny = Math.abs(norm.getY(i)), nz = Math.abs(norm.getZ(i));
    if (!decal) {
      const m = Math.max(nx,ny,nz);
      uv.setXY(i, (m === nz ? x : z) * 42, (m === ny ? x : y) * 42);
    }
    const worn = 1 - Math.max(nx,ny,nz);
    const variation = decal ? 1 : .86 + .075 * Math.sin(63 * z + 33 * x + 24 * y) + .33 * worn;
    colors.set([variation, variation, variation], i * 3);
  }
  mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const materials = batches.get(part);
  if (!materials.has(material)) materials.set(material, []);
  materials.get(material).push(mesh);
}

function polygon(points, Type = Shape) {
  const outline = new Type();
  outline.moveTo(...points[0]);
  for (const point of points.slice(1)) outline.lineTo(...point);
  outline.closePath();
  return outline;
}
function side(points, thickness, material, bevel = .0012, x = 0, holes = [], bevelSegments = 2) {
  const outline = polygon(points);
  outline.holes.push(...holes.map(points => polygon(points, Path)));
  const geo = new ExtrudeGeometry(outline, {
    depth: thickness - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel,
    bevelSize: bevel, bevelSegments, steps: 1,
  });
  geo.rotateY(-Math.PI / 2).translate(x + thickness / 2 - bevel, 0, 0);
  add(geo, material);
}
function roundRect(z, y, w, h, r, segments = 2) {
  const corners = [[z+w/2-r,y+h/2-r], [z-w/2+r,y+h/2-r], [z-w/2+r,y-h/2+r], [z+w/2-r,y-h/2+r]];
  return corners.flatMap(([u, v], corner) => Array.from({length: segments + 1}, (_, i) => {
    const angle = (corner + i / segments) * Math.PI / 2;
    return [u + r * Math.cos(angle), v + r * Math.sin(angle)];
  }));
}
function block(z, y, length, h, w, material, bevel = .001, x = 0, segments = 2) {
  side([[z-length/2,y-h/2],[z+length/2,y-h/2],[z+length/2,y+h/2],[z-length/2,y+h/2]], w, material, bevel, x, [], segments);
}
function ringPoint(z, y, radius, segments = 14) {
  return Array.from({length: segments}, (_, i) => [z+radius*Math.cos(i*2*Math.PI/segments), y+radius*Math.sin(i*2*Math.PI/segments)]);
}
function tube(profile, start, end, material, segments = 32) {
  const a = new Vector3(...start), b = new Vector3(...end);
  const axis = b.clone().sub(a);
  const geo = new LatheGeometry(profile.map(([offset, radius]) => new Vector2(radius, offset * axis.length())), segments);
  const orient = new Mesh();
  orient.position.copy(a);
  orient.quaternion.setFromUnitVectors(new Vector3(0,1,0), axis.normalize());
  orient.updateMatrix();
  geo.applyMatrix4(orient.matrix);
  add(geo, material);
}
function sleeve(z0, z1, y, stations, material, segments = 32) {
  tube(stations, [0,y,z0], [0,y,z1], material, segments);
}
function edgedRod(a, b, r, material, segments = 24) {
  tube([[0,0],[0,r*.83],[.07,r],[.93,r],[1,r*.86],[1,0]], a, b, material, segments);
}
function fastener(x, z, y, size, sign, segments = 12) {
  const shape = [[0,0],[0,size*.82],[.2,size],[.76,size],[1,size*.78],[1,0]];
  tube(shape,[x,y,z],[x+sign*.0018,y,z],steel,segments);
  const socket = ringPoint(z,y,size*.48,6);
  side(socket,.0005,dark,0,x+sign*.00183);
}

// Chassis: the dark face below the rail is recessed behind an open outer panel.
side([[-.131,.053],[-.121,.019],[-.105,.005],[.136,.006],[.149,.015],[.143,.054],[.126,.067],[-.119,.067]], .060, ceramic,.0024);
side([[-.125,.017],[-.116,-.018],[-.100,-.033],[.080,-.033],[.095,-.023],[.158,-.021],[.169,-.008],[.159,.022]], .052, upper,.002);
side([[-.104,-.014],[-.112,-.030],[-.109,-.039],[-.007,-.040],[.004,-.028],[.000,-.013]], .061, ceramic,.0021);
for (const s of [-1, 1]) {
  const port = s > 0 ? [roundRect(.016,.044,.137,.018,.008,4)] : [];
  side([[-.122,.055],[-.117,.028],[-.099,.019],[.117,.018],[.129,.026],[.134,.053],[.122,.059],[-.113,.059]],.0065,upper,.0013,s*.030,port);
  side(roundRect(.018,.006,.195,.004,.001,2),.0014,dark,.0003,s*.029);
  side([[-.106,-.007],[-.102,-.027],[-.070,-.029],[-.060,-.022],[-.060,-.010]],.0036,ceramic,.001,s*.027);
  side([[.074,.012],[.075,-.002],[.127,-.009],[.157,-.007],[.162,.001],[.155,.014]],.005,ceramic,.001,s*.027);
  for (const [z,y,r] of [[-.105,.014,.0048],[-.094,-.023,.0038],[.100,-.001,.0041],[.148,.004,.0042]]) fastener(s*.032,z,y,r,s);
}
// A flat inset supplies shadow and metal color inside the visible side opening.
side(roundRect(.016,.044,.133,.016,.0073,4),.0016,dark,.0004,.0305);
part = parts.Bolt;
side(roundRect(.016,.043,.111,.007,.0033,3),.0015,steel,.00045,.032,[],1);
tube([[0,0],[0,.012],[.15,.016],[.76,.017],[.96,.014],[1,0]], [0,.041,.138], [0,.041,.158], edge, 32);
edgedRod([.031,.040,.143],[.061,-.015,.164],.005,steel,20);
tube([[0,0],[0,.005],[.16,.008],[.57,.010],[.84,.012],[1,.009],[1,0]], [.053,-.009,.161],[.066,-.030,.173],upper,24);
part = parts.Frame;
block(.006,.070,.229,.010,.039,upper,.0017);
for (let i=0; i<23; i++) block(-.103 + i*.010,.078,.0061,.006,.045,ceramic,.00065,0,1);

// Molded grip and the open guard are shaped from their side contours.
side([[.092,-.018],[.129,-.018],[.141,-.030],[.155,-.056],[.176,-.114],[.171,-.124],[.144,-.129],[.125,-.123],[.116,-.086],[.107,-.074],[.108,-.061],[.101,-.048]], .037, rubber,.004,0,[],4);
for (const s of [-1,1]) {
  side([[.108,-.037],[.133,-.031],[.147,-.061],[.166,-.113],[.159,-.119],[.138,-.120],[.127,-.078]],.0038,polymer,.0014,s*.018);
  for (let i=0; i<9; i++) block(.134+i*.0031,-.056-i*.0065,.025,.002,.0018,rubber,.00045,s*.020,1);
}
side([[.029,-.023],[.025,-.063],[.037,-.070],[.099,-.067],[.109,-.059],[.111,-.021]], .018, upper,.0014,0,[[[.037,-.028],[.035,-.056],[.041,-.061],[.092,-.059],[.101,-.052],[.102,-.029]]]);
side([[.072,-.024],[.066,-.031],[.062,-.042],[.064,-.054],[.070,-.056],[.073,-.052],[.068,-.044],[.071,-.035],[.079,-.028]], .008, steel,.0006);

// The round fore-end, dark barrel and short exterior cap follow the side photo.
part = parts.Barrel;
sleeve(-.110,-.442,.04,[[0,0],[0,.023],[.025,.027],[.11,.028],[.17,.025],[.65,.025],[.67,.027],[.95,.027],[1,.025],[1,0]],upper,32);
sleeve(-.121,-.153,.04,[[0,.025],[0,.030],[.15,.033],[.81,.033],[1,.029],[1,.025]],ceramic,24);
for (const z of [-.147,-.430]) sleeve(z,z-.004,.04,[[0,.026],[.22,.028],[.8,.028],[1,.026]],dark,z === -.147 ? 28 : 25);
for (const s of [-1,1]) {
  side(roundRect(-.202,.043,.035,.0058,.0025,3),.002,dark,.0004,s*.0248,[],1);
  side(roundRect(-.248,.043,.018,.0045,.002,2),.0019,dark,.00035,s*.0248,[],1);
}
sleeve(-.422,-.752,.04,[[0,0],[0,.019],[.09,.017],[.58,.0155],[.87,.014],[1,.014],[1,0]],steel,32);
// Four long shallow strips define the highlights of the fluted exterior.
for (let i=0;i<6;i++) {
  const a = i*Math.PI/3;
  const at = (rad,z) => [rad*Math.sin(a), .04+rad*Math.cos(a), z];
  tube([[0,0],[.055,.0021],[.11,.0025],[.76,.0023],[.96,.0016],[1,0]], at(.016,-.464), at(.0138,-.704), upper,12);
}
part = parts.Muzzle;
sleeve(-.733,-.8,.04,[[0,0],[0,.015],[.08,.017],[.24,.017],[.31,.022],[.88,.022],[.98,.019],[1,0]],upper,32);
for (const s of [-1,1]) for (let i=0;i<4;i++) {
  const z=-.759-i*.010;
  side(roundRect(z,.040,.0064,.019,.0028,1),.0015,dark,.0003,s*.0216,[],1);
  side([[z-.0030,.031],[z-.0015,.031],[z-.0015,.049],[z-.0030,.048]],.0014,edge,.00028,s*.022);
}

part = parts.Barrel;
// Webbed carrying handle with silhouette cutouts and rounded finger scallops.
const handle = [[-.113,.009],[-.124,-.016],[-.129,-.057],[-.149,-.057]];
for (let i=0; i<4; i++) {
  const z=-.160-i*.019;
  for(let j=0;j<=3;j++) { const a=j*Math.PI/3; handle.push([z+.008*Math.cos(a),-.057-.006*Math.sin(a)]); }
}
handle.push([-.229,-.055],[-.241,-.019],[-.269,-.008],[-.305,-.014],[-.304,-.045],[-.256,-.082],[-.120,-.082],[-.107,-.075],[-.105,-.012]);
const holes = Array.from({length:5},(_,i)=>ringPoint(-.15-i*.019,-.071,.0043,10));
holes.push([[-.248,-.036],[-.283,-.035],[-.282,-.044],[-.251,-.069],[-.245,-.061]]);
side(handle,.019,ceramic,.00125,0,holes,1);
for (const s of [-1,1]) for (const z of [-.252,-.282]) fastener(s*.010,z,-.023,.0046,s);

part = parts.Magazine;
side([[-.098,-.026],[-.091,-.125],[-.082,-.135],[.012,-.139],[.018,-.131],[.013,-.039],[.004,-.027]], .047, upper,.002,0,[],4);
side([[-.092,-.124],[-.091,-.136],[.011,-.143],[.017,-.137],[.014,-.128]], .051, steel,.0013,0,[],3);
for (const s of [-1,1]) for (let j=0;j<5;j++) {
  const z=-.081+j*.018;
  side([[z,-.037],[z+.007,-.037],[z+.009,-.128],[z+.005,-.133],[z+.001,-.130]],.003,steel,.0008,s*.0243);
  side([[z-.003,-.041],[z-.001,-.041],[z+.001,-.128],[z-.002,-.128]],.001,dark,.0002,s*.0242);
}

part = parts.Stock;
for (const x of [-.015,.015]) {
  edgedRod([x,-.002,.145],[x,-.002,.357],.0054,edge,28);
  edgedRod([x,-.002,.148],[x,-.002,.203],.0073,upper,20);
}
side([[.328,.065],[.369,.067],[.385,.058],[.389,-.068],[.376,-.079],[.341,-.074],[.327,-.040],[.331,-.017],[.329,.010],[.316,.027],[.310,.048]],.057, upper,.0025,0,[[[.334,.037],[.345,.047],[.360,.042],[.363,.007],[.352,-.002],[.338,.005]]]);
side([[.211,.050],[.218,.063],[.259,.068],[.365,.069],[.370,.065],[.363,.052],[.317,.049],[.299,.043],[.246,.047]], .052, polymer,.003,0,[],4);
side([[.378,.060],[.388,.067],[.394,.063],[.397,.044],[.401,-.051],[.396,-.077],[.386,-.081],[.376,-.073],[.380,-.053]],.065,rubber,.003,0,[],4);
for(let i=0;i<11;i++) block(.398-i*.0005,-.060+i*.011,.005,.004,.055,rubber,.0008,0,2);
for(const s of [-1,1]) {
  side(roundRect(.370,.002,.016,.075,.006,4),.0034,steel,.0008,s*.029);
  for (const y of [-.046,.039]) fastener(s*.030,.355,y,.0053,s);
}
side([[.313,-.047],[.344,-.047],[.354,-.068],[.347,-.080],[.325,-.083],[.313,-.070]],.032,upper,.0015);
edgedRod([0,-.073,.336],[0,-.143,.328],.009,steel,26);
tube([[0,0],[0,.013],[.23,.017],[.55,.017],[1,.015],[1,0]], [0,-.135,.328],[0,-.146,.327],rubber,28);
tube([[0,0],[0,.012],[.2,.015],[.78,.015],[1,.013],[1,0]], [0,-.082,.335],[0,-.104,.333],ceramic,26);

part = parts.Bipod;
sleeve(-.298,-.328,.04,[[0,.026],[0,.032],[.12,.035],[.83,.035],[1,.033],[1,.026]],ceramic,24);
for (const s of [-1,1]) {
  const x = s*.033;
  side([[-.324,.068],[-.300,.066],[-.291,.053],[-.292,.013],[-.304,-.011],[-.328,-.012],[-.335,.020],[-.333,.055]], .012, upper,.0023,x);
  fastener(s*.041,-.315,.054,.0067,s,18);
  fastener(s*.041,-.315,.014,.0054,s,16);
  const p = [s*.044,.006,-.315], q=[s*.087,-.109,-.343], r=[s*.111,-.179,-.358];
  edgedRod(p,q,.011,ceramic,24);
  edgedRod([s*.080,-.091,-.337],r,.0065,steel,22);
  tube([[0,0],[0,.009],[.14,.012],[.83,.012],[1,.010],[1,0]], [s*.080,-.092,-.340],[s*.092,-.121,-.346],upper,24);
  edgedRod([s*.064,-.106,-.342],[s*.100,-.106,-.342],.0044,edge,18);
  tube([[0,0],[0,.010],[.23,.018],[.52,.021],[.85,.019],[1,.015],[1,0]], [r[0],-.169,r[2]],[r[0],-.189,r[2]],rubber,32);
  for(let i=0;i<3;i++) block(-.356,-.184+i*.003,.026,.0017,.027,rubber,.00055,r[0],1);
}

part = parts.Optic;
const sight = .121;
const scopeSegments = 32;
sleeve(.168,-.272,sight,[[0,.015],[0,.024],[.018,.027],[.11,.027],[.151,.024],[.173,.020],[.25,.017],[.42,.017],[.52,.016],[.58,.018],[.64,.023],[.72,.030],[.79,.032],[.96,.032],[.985,.030],[1,.028],[1,.023]],upper,scopeSegments);
for (const [z, size, r] of [[.132,.017,.028],[.094,.016,.024],[.075,.010,.021],[-.023,.016,.021],[-.250,.012,.034],[-.266,.008,.033]]) {
  sleeve(z,z-size,sight,[[0,r-.003],[.17,r],[.83,r],[1,r-.003]],ceramic,24);
}
for (const [z, size, r] of [[.127,.012,.0277],[.087,.010,.024],[-.254,.008,.034]]) {
  for (let i=0;i<11;i++) {
    const a = i*2*Math.PI/11;
    const at = v => [r*Math.sin(a),sight+r*Math.cos(a),v];
    tube([[0,0],[0,.001],[1,.00082],[1,0]],at(z),at(z-size),steel,5);
  }
}
const lensProfile = [[0,0],[.32,.009],[.62,.017],[.88,.022],[1,.025]];
sleeve(-.265,-.271,sight,lensProfile,lens,32);
sleeve(.160,.166,sight,lensProfile.map(([u,r])=>[u,r*.62 ]),lens,28);
for (const z of [.058,-.038]) {
  block(z,.086,.030,.010,.044,upper,.0016);
  for (const s of [-1,1]) {
    side([[z-.008,.082],[z+.009,.082],[z+.011,.105],[z+.007,.114],[z-.008,.113],[z-.011,.099]],.008,steel,.0014,s*.017);
    fastener(s*.022,z,.094,.0046,s);
  }
  sleeve(z-.010,z+.010,sight,[[0,.016],[0,.021],[.13,.023],[.85,.023],[1,.021],[1,.016]],ceramic,40);
}
block(.013,sight,.032,.034,.040,upper,.0028);
const turretProfile = [[0,0],[0,.010],[.12,.013],[.40,.014],[.45,.017],[.84,.017],[.95,.0155],[1,.013],[1,0]];
tube(turretProfile,[0,sight+.013,.013],[0,sight+.046,.013],ceramic,24);
tube(turretProfile,[.016,sight,.013],[.041,sight,.013],upper,24);
for (let i=0;i<18;i++) {
  const a = i*2*Math.PI/18;
  const x = .0167*Math.cos(a), z=.013+.0167*Math.sin(a);
  tube([[0,0],[0,.0011],[1,.0009],[1,0]],[x,sight+.030,z],[x,sight+.040,z],steel,5);
}
for (let i=0;i<16;i++) {
  const a = i*2*Math.PI/16;
  const y = sight+.0169*Math.cos(a), z=.013+.0169*Math.sin(a);
  tube([[0,0],[0,.0009],[1,.0007],[1,0]],[.029,y,z],[.037,y,z],steel,5);
}
// Capped hinges and tilted empty lens-cap rims give the outline two small breaks.
for(const [z,y,d] of [[-.268,sight+.026,-1],[.155,sight+.023,1]]) {
  block(z,y,.016,.011,.012,upper,.0011);
  const capR = d < 0 ? .032 : .025;
  tube([[0,capR-.004],[0,capR],[.16,capR+.001],[.8,capR+.001],[1,capR],[1,capR-.004],[0,capR-.004]],
    [0,y+.007,z+d*.010], [0,y+.013,z+d*.007], upper, 20);
}

part = parts.Frame;
const atlas = createCanvas(512,128);
const label = atlas.getContext('2d');
label.fillStyle='#b1bab8';
label.font='bold 36px monospace';
label.fillText('M200',19,47);
label.font='19px monospace';
label.fillText('INTERVENTION / SOLSTICE',19,76);
label.fillStyle='#a78b66';
label.fillRect(20,92,76,2);
label.fillStyle='#a3aeae';
label.font='13px monospace';
label.fillText('GH 0200     SERIES 01',111,98);
const decals = new DataTexture(new Uint8Array(label.getImageData(0,0,512,128).data),512,128,RGBAFormat);
decals.colorSpace = SRGBColorSpace;
decals.flipY = true;
const stencil = new MeshStandardMaterial({name:'Laser-marked identification',map:decals,transparent:true,depthWrite:false,roughness:.72});
const lettering = new PlaneGeometry(.154,.0385).rotateY(-Math.PI/2).translate(-.03335,.042,.003);
add(lettering,stencil,{decal:true});
for (const s of [-1,1]) for (let i=0;i<3;i++) block(.123+i*.0055,.036,.003,.003,.0015,bronze,.00035,s*.0335,1);

function attachment(id) {
  part = new Group();
  part.name = id;
  attachmentScene.add(part);
  batches.set(part, new Map());
}

// Alternate optical housings have dedicated mounts, glass, and silhouettes.
attachment('m200prism');
const prismY = .111;
side([[-.128,.095],[-.118,.083],[-.067,.083],[-.054,.089],[.049,.089],[.063,.101],[.061,.128],[.040,.137],[-.109,.143],[-.129,.131]], .065, ceramic,.003);
for (const z of [-.096,.034]) block(z,.084,.028,.010,.039,upper,.0015);
for (const [z,d,r] of [[-.126,-1,.022],[.058,1,.016]]) {
  sleeve(z,z+d*.010,prismY,[[0,r],[.14,r+.005],[.86,r+.005],[1,r+.003],[1,r*.81],[.35,r*.81]],upper,30);
  sleeve(z+d*.006,z+d*.007,prismY,[[0,0],[0,r*.81],[1,r*.81]],lens,24);
}
for (const s of [-1,1]) {
  side(roundRect(-.031,.112,.087,.021,.008,3),.004,upper,.001,s*.033);
  for (const z of [-.088,.032]) fastener(s*.033,z,.113,.004,s);
}
for (const z of [-.064,-.052,-.040]) block(z,.140,.004,.003,.032,steel,.0006);

attachment('m200long');
const longY=.131;
sleeve(.173,-.289,longY,[[0,.015],[0,.024],[.018,.026],[.139,.026],[.18,.021],[.53,.020],[.61,.023],[.73,.034],[.91,.039],[.98,.039],[1,.036],[1,.031]],upper,44);
for (const [z,r] of [[.148,.027],[.088,.025],[-.046,.026],[-.259,.041]]) sleeve(z,z-.017,longY,[[0,r-.005],[.12,r],[.82,r],[1,r-.003]],ceramic,36);
for (const [z,r] of [[-.287,.031],[.166,.016]]) sleeve(z,z+.002,longY,[[0,0],[0,r],[1,r]],lens,32);
for (const z of [.065,-.035]) {
  block(z,.086,.032,.010,.046,upper,.0015);
  block(z,.105,.023,.033,.038,ceramic,.002);
  sleeve(z-.009,z+.009,longY,[[0,.018],[0,.022],[.15,.025],[.87,.025],[1,.022],[1,.018]],steel,32);
  for (const s of [-1,1]) fastener(s*.02,z,.103,.0048,s);
}
block(-.002,longY,.039,.035,.044,upper,.0025);
for (const [start,end] of [[[0,longY+.013,-.002],[0,longY+.05,-.002]],[[.02,longY,-.002],[.042,longY,-.002]]]) {
  tube(turretProfile,start,end,ceramic,34);
}
for(let i=0;i<18;i++) {
  const a=i*2*Math.PI/18;
  const x=.017*Math.sin(a), z=-.002+.017*Math.cos(a);
  edgedRod([x,longY+.034,z],[x,longY+.046,z],.001,steel,5);
}

// Closed display meshes for the alternate front silhouettes.
attachment('m200quiet');
sleeve(-.725,-.905,.04,[[0,0],[0,.015],[.06,.019],[.14,.026],[.83,.026],[.94,.022],[.99,.017],[1,0]],upper,40);
for (const z of [-.757,-.873]) sleeve(z,z-.013,.04,[[0,.023],[.22,.027],[.74,.027],[1,.022]],ceramic,36);
for(const sign of [-1,1]) for(const y of [.034,.044]) {
  side(roundRect(-.811,y,.064,.005,.0021,3),.0014,dark,.0003,sign*.0257);
}
sleeve(-.904,-.905,.04,[[0,0],[0,.012],[1,.012],[1,0]],dark,28);

attachment('m200brake');
sleeve(-.728,-.815,.04,[[0,0],[0,.015],[.16,.021],[.80,.022],[.98,.017],[1,0]],steel,36);
side([[-.748,.020],[-.797,.017],[-.816,.026],[-.814,.059],[-.799,.066],[-.748,.062],[-.738,.050],[-.738,.030]],.048,upper,.0024);
for (const s of [-1,1]) for (const z of [-.757,-.778,-.799]) {
  side(roundRect(z,.041,.013,.023,.004,3),.002,dark,.0004,s*.0242);
  block(z+.0065,.041,.002,.022,.002,edge,.00048,s*.025);
}

attachment('m200fold');
sleeve(-.272,-.302,.04,[[0,.026],[0,.031],[.14,.034],[.86,.034],[1,.03],[1,.026]],ceramic,30);
for (const s of [-1,1]) {
  const x=s*.034;
  side([[-.302,.028],[-.308,.008],[-.288,-.018],[-.271,-.018],[-.266,.016]],.012,upper,.0017,x);
  fastener(s*.041,-.289,.008,.006,s,18);
  edgedRod([x,-.018,-.289],[s*.041,-.006,-.417],.0076,ceramic,24);
  edgedRod([s*.04,-.008,-.382],[s*.043,-.003,-.450],.0059,steel,22);
  block(-.448,-.004,.018,.017,.019,rubber,.0023,s*.043);
}

attachment('m200light');
sleeve(-.274,-.292,.04,[[0,.026],[0,.030],[.16,.032],[.84,.032],[1,.030],[1,.026]],upper,30);
block(-.282,.009,.036,.013,.045,polymer,.0016);
for (const s of [-1,1]) fastener(s*.022,-.282,.01,.004,s);

function magazineBody(depth, material) {
  side([[-.098,-.027],[-.094,-depth+.019],[-.083,-depth+.007],[.007,-depth],[.020,-depth+.014],[.015,-.039],[.003,-.027]],.047,material,.0023);
  for (const s of [-1,1]) for(let i=0;i<4;i++) {
    const z=-.079+i*.023;
    side([[z,-.041],[z+.009,-.041],[z+.012,-depth+.016],[z+.007,-depth+.009],[z+.001,-depth+.013]],.0037,steel,.0009,s*.024);
  }
}
attachment('m200ext');
magazineBody(.182,upper);
side([[-.095,-.164],[-.092,-.180],[.009,-.187],[.022,-.176],[.016,-.168]],.052,ceramic,.0016);
for (const s of [-1,1]) side(roundRect(-.042,-.147,.070,.010,.003,3),.0017,dark,.00035,s*.026);
attachment('m200fast');
magazineBody(.131,upper);
side([[-.103,-.115],[-.102,-.132],[-.087,-.139],[.025,-.139],[.029,-.128],[.017,-.119]],.055,polymer,.002);
side([[-.063,-.135],[-.069,-.151],[-.062,-.159],[-.019,-.159],[-.011,-.152],[-.016,-.136]],.022,rubber,.0013,0,[[[-.057,-.139],[-.059,-.149],[-.023,-.149],[-.020,-.139]]]);
for (const s of [-1,1]) for(const z of [-.072,-.046,-.020]) block(z,-.128,.009,.004,.002,bronze,.00055,s*.028);

attachment('m200stocklight');
side([[.153,.008],[.208,.021],[.327,.054],[.379,.059],[.386,.043],[.389,-.066],[.365,-.076],[.319,-.070],[.206,-.016],[.153,-.013]],.042,upper,.003,0,[[[.224,.009],[.339,.040],[.360,.037],[.359,-.050],[.329,-.052],[.236,-.015]]]);
side([[.280,.044],[.329,.063],[.375,.065],[.382,.055],[.370,.043],[.290,.034]],.047,polymer,.002);
side([[.380,.059],[.393,.062],[.399,.049],[.401,-.057],[.393,-.074],[.376,-.075],[.381,-.060]],.054,rubber,.0021);
for (const s of [-1,1]) for (const [z,y] of [[.188,.004],[.363,.038],[.367,-.056]]) fastener(s*.022,z,y,.0046,s);

attachment('m200padded');
side([[.153,.009],[.213,.017],[.251,.047],[.373,.061],[.388,.049],[.390,-.078],[.372,-.087],[.307,-.078],[.227,-.032],[.154,-.017]],.057,upper,.0032,0,[[[.235,-.008],[.279,.004],[.342,-.014],[.350,-.046],[.335,-.055],[.268,-.034]]]);
side([[.232,.049],[.270,.070],[.367,.071],[.381,.061],[.378,.045],[.268,.039]],.060,polymer,.0035);
side([[.378,.049],[.394,.059],[.406,.048],[.409,-.070],[.400,-.085],[.380,-.087],[.379,-.067]],.071,rubber,.0034);
for (let i=0;i<9;i++) block(.408,-.058+i*.012,.005,.004,.066,rubber,.0009);
for (const s of [-1,1]) {
  side(roundRect(.348,.010,.036,.055,.009,4),.004,ceramic,.0011,s*.030);
  for(const y of [-.012,.029]) fastener(s*.033,.348,y,.0045,s);
}

let count = 0;
for (const [group, materials] of batches) {
  let triangles = 0;
  for (const [mat, pieces] of materials) {
    const mesh = new Mesh(mergeVertices(mergeGeometries(pieces)), mat);
    mesh.name = group.name + ' / ' + mat.name;
    if (mat === ceramic || mat === upper) mesh.userData.camoSurface = 'metal';
    if (mat === polymer) mesh.userData.camoSurface = 'polymer';
    triangles += mesh.geometry.index.count / 3;
    group.add(mesh);
  }
  if (group.parent === root) count += triangles;
  if (group === parts.Bolt) {
    group.position.set(0, .04, .111);
    for (const mesh of group.children) mesh.geometry.translate(0, -.04, -.111);
  }
  console.log(group.name, triangles);
}
if (count !== 24_412) throw Error('M200 triangle count must match the shipped M4 exterior: ' + count);
const factoryScene = new Scene();
factoryScene.name = 'M200 factory';
factoryScene.add(root);
const bytes = await new GLTFExporter().parseAsync([factoryScene, attachmentScene], { binary: true });
await fs.writeFile(new URL('../assets/models/m200.glb', import.meta.url), Buffer.from(bytes));
console.log('M200 GLB:', count, 'triangles,', Buffer.byteLength(bytes), 'bytes.');
