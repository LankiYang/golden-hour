// The lobby and both teams share the animated skeleton layout and cloth maps.
// Only the display rig wears this uniform. All modelling is in bind-space mm.
function uniformMaterial(source, T) {
  const shell = new T.MeshStandardMaterial({
    vertexColors: true, map: source.map, normalMap: source.normalMap,
  });
  shell.customProgramCacheKey = () => 'lobby-ripstop-1';
  shell.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aux;
        attribute vec3 aux2;
        varying vec4 surface;
        varying vec3 textile;
        varying vec3 rest;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        rest = position; surface = aux;
        textile = aux2;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 surface;
        varying vec3 textile;
        varying vec3 rest;`)
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec4 fleck = texture2D(map, vMapUv);
          // Two scales of the original fabric break up repeated colour fields.
          vec4 weave = texture2D(map, vMapUv * 3.6);
          float tone = fleck.g * .86 + weave.g * .23;
          vec3 print = mix(vec3(.32,.28,.23), vec3(.80,.79,.61), smoothstep(.046,.094,tone));
          print = mix(print, vec3(1.48,1.31,1.14), smoothstep(.10,.154,tone));
          diffuseColor.rgb *= mix(vec3(1.), print, textile.y) * (.8 + .4 * fleck.a);
        #endif
        diffuseColor.rgb *= mix(.6, 1., surface.w);
        // Leg folds stay on the fabric when the stance moves. The tangent
        // perturbation below follows the same diagonal compression lines.
        float fold = 0.;
        if (textile.y > .95) {
          float skew = 2.4*sin(32.*rest.y + 15.*rest.z) + sin(38.*rest.z);
          float phase = 153.*rest.y + skew + 58.*abs(rest.x);
          fold = (.25 + .75*abs(sin(16.*rest.y))) * sin(phase);
          diffuseColor.rgb *= .88 + .18*fold;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = surface.y;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = surface.z;')
      .replace('#include <normal_fragment_maps>', `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec4 detail = texture2D(normalMap, vNormalMapUv);
          vec2 xy = (mix(detail.rg, detail.ba, textile.z) * 2. - 1.) * textile.x;
          xy.y += fold * .32;
          normal = normalize(tbn * vec3(xy, sqrt(max(1. - dot(xy, xy), .05))));
        #endif`)
      .replace('#include <aomap_fragment>', `
        reflectedLight.indirectDiffuse *= surface.w;
        reflectedLight.indirectSpecular *= surface.w;
        if (surface.x > 1.) {
          // Amber lens with a reflected skyline. Reflect in view space so
          // the highlight travels across the visor as the head turns.
          vec3 ray = reflect(-normalize(vViewPosition), normal);
          float line = 36.*(rest.y-1.686) + ray.y*.25 - .024*sin(12.*ray.x);
          float skyline = smoothstep(-.28,.21,line) * (1.-.72*smoothstep(.13,.9,line));
          float gleam = exp(-15.*abs(ray.x+.45)) * smoothstep(-.32,.08,line);
          float edge = 1. - smoothstep(.056,.086,abs(rest.x));
          vec3 sky = mix(vec3(.03,.014,.007),vec3(.43,.118,.021),skyline);
          reflectedLight.indirectSpecular += (sky + vec3(.65,.43,.27)*(gleam+.16*exp(-21.*abs(line-.08)))) * (.23+.66*edge);
        }`);
  };
  return shell;
}

// Batch the solid hardware into the same skinned draw as the clothing.
// The rigid mounts use the same joints as the native helmet, belt and kneepads.
function equipment(T) {
  const streams = {
    position: [], normal: [], uv: [], skinIndex: [], skinWeight: [],
    aux: [], aux2: [], color: [], index: [],
  };
  const canvas = 0x746547, olive = 0x55523e, graphite = 0x292a26;
  const brass = 0x968268, rubber = 0x171916, steel = 0x52544f;
  const color = new T.Color(), p = new T.Vector3(), n = new T.Vector3();
  let joint;
  function vertex(cloth, metal) {
    const value = .84 + n.y * .15;
    streams.position.push(.001*p.x, .001*p.y, .001*p.z);
    streams.normal.push(n.x, n.y, n.z);
    streams.skinIndex.push(joint, 0, 0, 0);
    streams.skinWeight.push(1, 0, 0, 0);
    streams.color.push(color.r*value, color.g*value, color.b*value);
    streams.aux.push(0, metal ? .51 : .82, metal ? .41 : .02, .92);
    streams.aux2.push(cloth ? .56 : .16, cloth, 0);
    streams.uv.push((p.x + .33*p.z)*.004, p.y*.004);
  }
  function add(geo, paint, cloth = 0) {
    const start = streams.position.length / 3;
    const { position, normal } = geo.attributes;
    color.setHex(paint);
    const metal = paint === steel || paint === brass;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      vertex(cloth, metal);
    }
    for (const i of geo.index.array) streams.index.push(start + i);
  }

  // Build the rounded corner normals once, then stamp different sizes and
  // orientations directly into the streams without allocating a mesh per part.
  const box = new T.BoxGeometry(2, 2, 2, 3, 3, 3);
  const corners = [];
  const angles = new T.Euler(), rotation = new T.Quaternion(), offset = new T.Vector3();
  for (let i = 0; i < box.attributes.position.count; ++i) {
    p.fromBufferAttribute(box.attributes.position, i);
    const axis = v => Math.abs(v) > .8 ? Math.sign(v) : 0;
    corners.push({
      sign: new T.Vector3(Math.sign(p.x), Math.sign(p.y), Math.sign(p.z)),
      normal: new T.Vector3(axis(p.x), axis(p.y), axis(p.z)).normalize(),
    });
  }
  function pad(x, y, z, w, h, d, paint, round = 3, tilt = 0, yaw = 0, pitch = 0, cloth = 0) {
    const start = streams.position.length / 3;
    const r = Math.min(round, w*.49, h*.49, d*.49);
    const metal = paint === steel || paint === brass;
    color.setHex(paint);
    rotation.setFromEuler(angles.set(pitch, yaw, tilt, 'ZYX'));
    offset.set(x, y, z);
    for (const { sign, normal } of corners) {
      p.set(w*.5-r, h*.5-r, d*.5-r).multiply(sign).addScaledVector(normal, r);
      p.applyQuaternion(rotation).add(offset);
      n.copy(normal).applyQuaternion(rotation);
      vertex(cloth, metal);
    }
    for (const i of box.index.array) streams.index.push(start + i);
  }
  function cord(points, radius, color) {
    const curve = new T.CatmullRomCurve3(points.map(v=>new T.Vector3(...v)));
    add(new T.TubeGeometry(curve,10,radius,5),color);
  }

  joint = 4;
  // Recessed shroud with mounting tabs, retaining cords and fasteners.
  pad(0,1756,-140,64,64,15,olive,6,0,0,.37);
  pad(0,1753,-150,44,46,15,graphite,6,0,0,.37);
  pad(0,1754,-158,28,27,3,rubber,1,0,0,.37);
  pad(0,1751,-159,24,6,5,steel,1,0,0,.37);
  pad(0,1732,-160,47,9,6,graphite,2,0,0,.37);
  for (const sign of [-1,1]) {
    cord([[32*sign,1743,-150],[77*sign,1736,-122],[103*sign,1732,-66],[112*sign,1740,-32]],2.3,rubber);
    for (const y of [1736,1775]) {
      add(new T.CylinderGeometry(3.6,3.6,3,7).rotateX(1.57)
        .translate(25*sign,y,y===1736?-157:-143),steel);
    }
  }
  for (const sign of [-1,1]) {
    cord([[73*sign,1651,-96],[57*sign,1645,-129],[30*sign,1629,-138],[8*sign,1621,-135]],1.7,graphite);
    cord([[71*sign,1642,-98],[46*sign,1629,-129],[15*sign,1606,-131]],2,graphite);
    for (let row=0; row<3; row++)
      for (let i=0; i<4; i++) {
        const x = (4 + i*7)*sign;
        add(new T.CircleGeometry(1.6,6).rotateY(3.14).translate(x,1647-row*6,-147+row*2),rubber);
      }
  }
  pad(31,1622,-154,37,20,18,graphite,9,-.12);

  joint = 2;
  // Radio harness and a tensioned webbing strap on the outer shoulder.
  cord([[-48,1530,-43],[-117,1493,-120],[-148,1380,-155],[-145,1300,-175]],5,rubber);
  for (const s of [-1,1]) {
    add(new T.SphereGeometry(1,14,10).scale(74,61,66).translate(s*182,1479,0),0x968569,.90);
    pad(106*s,1479,-84,60,127,29,olive,13,-s*.32,s*.24,.61,.48);
    pad(117*s,1460,-115,47,120,30,canvas,13,-s*.23,s*.27,.53,.69);
    pad(121*s,1422,-145,51,30,14,graphite,6,-s*.18,s*.29,.45);
    pad(121*s,1423,-151,34,21,7,olive,4,-s*.18,s*.29,.45,.35);
    pad(130*s,1265,-123,59,155,86,olive,17,-s*.06,s*.4,.01,.54);
    pad(130*s,1300,-162,56,47,14,canvas,6,-s*.08,s*.35,.08,.65);
    pad(129*s,1281,-169,17,25,10,graphite,3,-s*.08,s*.35,.08);
  }
  // Stitched magazine shingles and belt keepers bridge the gap below the rifle.
  for (const s of [-1, 1]) {
    pad(s*65,1204,-195,110,81,38,olive,11,s*.025,s*.1,0,.69);
    for (const y of [1194,1221]) {
      pad(s*64,y,-213,104,17,7,canvas,3,s*.025,s*.1,0,.65);
      pad(s*64,y,-216,8,16,4,olive,2,s*.025,s*.1);
    }
  }
  // Soft folded fabric behind the belt, between the carrier and trousers.
  joint = 1;
  for (let i = 0; i < 3; i++) {
    add(new T.SphereGeometry(1,20,8).scale(164-i*4,46,131)
      .rotateZ(i === 1 ? -.075 : .04).translate(0,1089+i*27,0),0x534b37,.86);
  }
  joint = 0;
  pad(0,1052,-137,84,48,17,graphite,6);
  pad(0,1052,-148,54,35,7,steel,3);
  pad(0,1052,-153,39,20,4,graphite,2);
  for (const s of [-1,1]) {
    pad(s*51,1052,-136,16,45,14,olive,4,0,s*.32);
    pad(s*29,1052,-151,6,27,6,brass);
  }
  for (const x of [75,113]) {
    pad(x,1051,-125,28,66,20,olive,6,.08,.5,0,.45);
    pad(x,1056,-136,27,25,7,graphite,3,.08,.5);
  }
  pad(-155,981,-84,80,138,70,olive,16,-.11,-.33,0,.62);
  pad(-153,1010,-115,81,64,22,canvas,9,-.11,-.33,.11,.5);
  pad(-156,995,-126,22,49,9,graphite,4,-.11,-.33);
  pad(-158,977,-130,29,21,9,steel,4,-.11,-.33);
  pad(-177,1005,-117,49,19,82,olive,6,-.22,-.08);
  pad(-171,967,-128,29,156,29,graphite,9,-.22);
  pad(-173,976,-137,33,40,35,0x995035,8,-.22);
  pad(-172,970,-137,35,14,36,0xd2bca1,5,-.22);
  for (const s of [-1,1]) {
    joint = s<0 ? 22 : 29;
    const x = 95*s;
    pad(x,515,-70,132,155,49,0x55503e,22,0,0,0,.75);
    pad(x,521,-91,104,125,31,graphite,15);
    pad(x,527,-102,91,95,22,0x4a4739,11);
    for (const side of [-1,1]) {
      pad(x + side*47,515,-100,8,69,9,rubber,3,side*.08);
      for (const yy of [478,566])
        add(new T.CylinderGeometry(3,3,3,7).rotateX(1.57).translate(x+side*34, yy,-111),steel);
    }
    for (let i=-1; i<=1; i++)
      pad(x,530+i*18,-114,69-Math.abs(i)*10,8,6,0x36362f,3);
    joint = s<0 ? 20 : 27;
    pad(s*167,727,-32,53,166,101,olive,19,0,s*.34,.08,.66);
    pad(s*170,776,-44,55,64,113,canvas,14,0,s*.34,.08,.55);
    joint = s<0 ? 8 : 15;
    add(new T.SphereGeometry(1,12,8).scale(56,52,52).translate(402*s,1273,0),0x4a483a,.58);
  }
  return streams;
}

function uniformGeometry(source, T) {
  const geo = new T.BufferGeometry();
  const extra = equipment(T);
  for (const [name, attr] of Object.entries(source.attributes)) {
    if (!extra[name]) continue;
    const array = new attr.array.constructor(attr.array.length + extra[name].length);
    array.set(attr.array);
    array.set(extra[name],attr.array.length);
    geo.setAttribute(name,new T.BufferAttribute(array,attr.itemSize));
  }
  const { position, color, aux, aux2, skinIndex } = geo.attributes;
  const count = source.attributes.position.count;
  const remove = new Uint8Array(count);
  const shade = new T.Color();
  for (let i = 0; i < count; ++i) {
    const bone = skinIndex.getX(i);
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const head = bone === 4 && skinIndex.getY(i) === 4;
    const chest = bone === 2 || (bone === 4 && skinIndex.getY(i) === 2);
    const fabric = aux2.getY(i);
    shade.fromBufferAttribute(color, i);
    if (head) {
      // Strip the raised quad tubes, retaining the helmet trim and headset.
      if (y > 1.72 && z < -.110 && aux.getZ(i) > .10) remove[i] = 1;
      if (y > 1.716 && z < -.14 && aux.getY(i) > .79 && (Math.abs(x) < .034 || z < -.158)) remove[i] = 1;
      if (y > 1.73 && aux.getY(i) > .75) aux2.setY(i, .78);
      if (aux.getY(i) < .25) {
        aux.setX(i, 2);
        aux2.setX(i, 0);
        shade.setHex(0x3a1707);
        position.setZ(i, z - .003 * Math.cos(x * 34));
      }
    } else if (aux.getX(i) > 0) {
      shade.setHex(0x635943);
      aux.setX(i, 0);
    } else if (fabric > .90) {
      shade.setHex(bone >= 5 && bone < 19 ? 0x8a806c : 0x585746);
      aux2.setX(i, .6);
    } else if (bone === 1 || bone === 3) {
      shade.setHex(0x37342c);
    } else if (chest) {
      if (aux.getY(i) > .79) aux2.setY(i, .34);
      if (y > 1.5 && z < .1) shade.multiplyScalar(.70);
      // Shape the rigid plate carrier under the armholes, taper its waist.
      if (bone === 2 && skinIndex.getY(i) === 0 && y < 1.5) {
        const taper = Math.max(0, 1 - (y - 1.145) / .22);
        position.setX(i, x * (1 - taper * .12));
        position.setZ(i, z * (1 - .10 * taper));
      }
    } else if (bone === 10 || bone === 17) {
      shade.multiplyScalar(.36);
    }
    color.setXYZ(i, shade.r, shade.g, shade.b);
  }
  const input = source.index.array;
  const Index = position.count < 65535 ? Uint16Array : Uint32Array;
  const idx = new Index(input.length + extra.index.length);
  let offset = 0;
  for (let i = 0; i < input.length; i += 3) {
    if (remove[input[i]] || remove[input[i+1]] || remove[input[i+2]]) continue;
    idx[offset++] = input[i]; idx[offset++] = input[i+1]; idx[offset++] = input[i+2];
  }
  for (const i of extra.index) idx[offset++] = count+i;
  geo.setIndex(new T.BufferAttribute(idx.subarray(0,offset),1));
  return geo;
}

export function dressOperator(rig, T) {
  const { body } = rig;
  if (body?.skeleton?.bones?.length !== 34 || !body.geometry?.index) return;
  const attrs = body.geometry.attributes;
  if (!attrs.aux2 || !attrs.aux || !attrs.skinIndex || !attrs.color) return;
  body.material = uniformMaterial(body.material, T);
  body.geometry = uniformGeometry(body.geometry, T);
}
