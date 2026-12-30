// Display-only tailoring. Dimensions follow the operator's millimetre bind
// pose. All panels are skin-bound to the same joint as the supporting item.
export function addKit({ pad, cord, paint, setJoint, surface, streams }) {
  const { canvas, olive, graphite, rubber, steel } = paint;
  const webbing = 0x605843, thread = 0x958469, shadow = 0x322f25;
  const shell = 0x514e40, leather = 0x292725;

  // A padded shell folds back into the trousers along both sides of the
  // patella. The centre ridges follow its arch rather than facing the camera.
  function knee(x) {
    const arc = ([y, width, depth, turn], t) => {
      const u = 2*t - 1;
      const arch = width*width*u*u;
      return [x + 1.065*width*u, y - turn*u*u, -depth + arch*.0082];
    };
    surface([
      [421,31,53,-8], [444,52,68,-6], [469,60,78,-2], [499,65,86,1],
      [530,65,86,2], [561,61,85,6], [578,51,82,6], [585,36,72,4],
    ], 10, false, arc, shell, .84);
    surface([
      [435,28,65,-7], [442,43,70,-5], [468,48,81,-3], [496,52,89,-1],
      [521,52,90,0], [550,49,88,1], [564,44,86,4], [574,31,82,4],
    ], 10, false, arc, 0x322f27, .45);
    surface([
      [447,30,70,-5], [454,37,78,-5], [475,40,86,-4], [498,44,91,-2],
      [518,44,92,0], [540,43,91,1], [556,42,88,3], [568,32,84,4],
    ], 10, false, arc, 0x403e35, .25, {roughness:.8});
    for (const [y, w, d] of [[484,32,89], [497,35,91], [510,36,92], [523,34,92], [536,31,91]]) {
      surface([[y-4,w-3,d-1,3],[y-1,w,d+2,3],[y+2,w-2,d+2,3],[y+4,w-4,d-1,3]],
        6, false, arc, 0x48463b, .2);
    }
  }

  // A bellows pocket is pulled flat at the sides and compressed by a flap.
  function cargo(s) {
    const drape = ([y,width,depth], t) => {
      const u = 2*t - 1, a = .925*s + .77*width*u;
      // Tuck each side into the thigh along the gusset seam.
      depth -= 6 + 26*Math.pow(u, 8);
      const sag = 3*Math.cos(4*u) + 6*s*u;
      const fold = Math.sin(8*u + y*.007)*Math.sin((y-664)*.029)*3;
      return [s*95 + (depth-6+fold)*Math.sin(a), y-sag, -(depth+fold)*Math.cos(a)];
    };
    surface([[650,.58,66],[658,.76,102],[663,.83,114],[709,.83,116],[756,.81,110],
      [777,.81,112],[792,.65,74]], 14, false, drape, 0x555342, 1);
    surface([[735,.75,113],[742,.83,121],[772,.86,119],[785,.82,115],[793,.68,75]],
      14, false, drape, 0x605c4d, 1);
    surface([[742,.81,121],[745,.81,123],[747,.81,121]], 14, false, drape, 0x39372d, .64);
    for (const sign of [-1,1]) {
      cord([[664,.83,112],[706,.83,117],[738,.82,115],[770,.86,118]]
        .map(row => drape(row,sign > 0 ? .97 : .03)), 2, shadow);
    }
    const [x,y,z] = drape([751,.7,121], .5);
    pad(x,y,z,17,26,5,webbing,2,-s*.05,-s*.925,.03,.66);
  }

  // Reinforced cap and rolled seam across the toe box. The native boot
  // contains the laces, tread blocks, collar and tongue.
  function boot(x) {
    // Wrap the rubber rand around the tread. Its rounded nose rises over
    // the front of the boot, with a recessed line above the outsole.
    const rand = ([y,w,d],t) => {
      const angle = 2*Math.PI*t;
      const contour = v => Math.sign(v)*Math.pow(Math.abs(v), .58);
      const z = contour(Math.sin(angle)), nose = Math.max(0,-z);
      const waist = Math.exp(-((z-.23)**2)*13);
      return [x + (w - waist*8)*contour(Math.cos(angle)), y + nose**8 * (y*.52-3), -65+d*z];
    };
    surface([[6,51,151],[10,58,153],[23,58,155],[26,57,155],[31,53,150]],24,true,rand,
      0x1d1d1a,.06,{roughness:.8});
    surface([[22,56,154],[25,59,156],[27,57,154]],24,true,rand,0x272625,.04);
    // Bloused ankle and quarter-panel seam.
    surface([[122,41,39],[130,50,49],[143,51,50],[150,50,50],[163,54,52],[177,49,49]],
      16,true,([y,w,d],t) => [x+w*Math.cos(2*Math.PI*t),y+4*Math.sin(t*12),8+d*Math.sin(2*Math.PI*t)],
      0x2a2a25,.12);

    const toe = ([z,w,h], t) => {
      const u = 2*t - 1, crown = Math.sqrt(Math.max(0,1-u*u));
      return [x + u*w, 25 + h*crown, z + 21*u*u];
    };
    surface([[-218,24,9],[-212,40,23],[-203,48,34],[-186,54,43],[-164,55,47],
      [-158,54,44]], 12, false, toe, leather, .05, {roughness:.7});
    surface([[-176,54,43],[-173,55,48],[-170,55,48],[-168,54,44]],12,false,toe,0x272625);
    for (const s of [-1,1]) {
      cord([[x+50*s,32,-164],[x+46*s,58,-119],[x+41*s,76,-88],
        [x+35*s,100,-55],[x+36*s,137,-32]],3,leather);
      cord([[x+53*s,31,-35],[x+49*s,62,-6],[x+48*s,96,1],
        [x+44*s,126,-6],[x+40*s,144,-23]],3,0x403e36);
    }
  }

  // The neck moves independently inside a sloping shoulder yoke.
  const oval = ([y,w,d,z=0],t) => [w*Math.cos(2*Math.PI*t),y,z+d*Math.sin(2*Math.PI*t)];
  setJoint(3);
  const neck = streams.position.length;
  surface([[1464,89,83,-12],[1500,78,73,-8],[1530,67,64,-5],
    [1562,60,60,-5],[1595,59,60,-6],[1630,63,65,-10]],32,true,([y,w,d,z],t) => {
      const a = t*2*Math.PI, x = Math.cos(a);
      const tendon = Math.exp(-(((Math.abs(x)-.54-(y-1540)*.004)/.155)**2));
      return [w*x,y,z+(d+4*tendon)*Math.sin(a)];
    },0x885b49,0,{roughness:.8,ao:.71});
  // Dim the skin under the jaw and along both clavicles, also on mobile
  // where the menu does not use shadow maps.
  for (let i = neck; i < streams.position.length; i+=3) {
    const y = streams.position[i+1];
    const falloff = .53 + .48*Math.exp(-(((y-1.531)/.033)**2));
    for (let j = i; j < i+3; j++) streams.color[j] *= falloff;
  }
  setJoint(2);
  surface([[1370,205,109],[1410,218,114],[1450,231,111],[1476,216,106],
    [1504,190,100],[1526,141,95],[1547,84,85],[1550,58,64]],36,true,(row,t) => {
      const v = oval(row,t);
      const opening = Math.max(0, -Math.sin(t*2*Math.PI))**5;
      v[1] -= opening*Math.max(row[0]-1450,0)*.51;
      return v;
    },0x736a59,.98);
  // Fold the stand collar back either side of the unfastened top button.
  const collar = ([y,w,d,cut,drop],t) => {
    const a = (1-2*t)*(Math.PI-cut);
    return [w*Math.sin(a), y - drop*Math.max(0,-Math.cos(a)), d*Math.cos(a)];
  };
  const rows = [[1504,96,106,.045,16],[1524,105,110,.17,22],[1557,87,94,.49,33],
    [1567,84,89,.58,34],[1568,79,85,.61,35],[1550,72,80,.57,32]];
  surface(rows,36,false,collar,0x635d50,.7);
  surface([[1464,95,112],[1491,88,106],[1502,80,97],[1505,74,90],[1502,68,72]],
    28,true,oval,0x2c2924,.21);
  for (const t of [0,1]) cord(rows.map(row=>collar(row,t)),2,shadow);
  cord([[-48,1530,-43],[-117,1493,-120],[-148,1380,-155],[-145,1300,-175]],5,rubber);
  for (const s of [-1,1]) {
    // Shaped shoulder webbing with dark piping, a keeper and adjustment bar.
    const strap = ([x,y,z,w],t) => {
      const u = 2*t-1;
      return [s*x + w*u, y - 6*s*u, z + 4*u*u + 7*s*u];
    };
    const strapRows = [[131,1370,-167,24],[123,1410,-161,28],[117,1440,-149,28],
      [107,1483,-133,30],[104,1518,-106,30],[110,1531,-71,30],[127,1525,9,29],[127,1510,65,28]];
    surface(strapRows,6,false,strap,canvas,.48);
    for (const edge of [0,1]) cord(strapRows.map(r => strap(r,edge)),3,shadow);
    pad(121*s,1427,-155,57,37,15,graphite,6,-s*.18,s*.24,.38);
    pad(121*s,1428,-163,42,23,7,olive,4,-s*.18,s*.24,.38,.45);
    pad(112*s,1460,-140,54,13,9,webbing,4,-s*.2,s*.26,.49,.52);
    // Outer utility pouches.
    pad(135*s,1255,-119,76,160,93,olive,19,-s*.06,s*.45,.01,.54);
    pad(140*s,1296,-162,70,56,19,canvas,9,-s*.08,s*.4,.1,.64);
    pad(140*s,1263,-169,22,46,10,shadow,4,-s*.08,s*.4,.08);
    pad(142*s,1253,-174,24,16,8,graphite,4,-s*.08,s*.4,.08);
    // Front magazine pockets and elastic retention.
    pad(s*60,1204,-190,113,86,50,olive,14,s*.025,s*.1,0,.54);
    for (const y of [1192,1222]) {
      pad(s*61,y,-214,102,17,7,webbing,3,s*.025,s*.1,0,.64);
      pad(s*61,y,-216,8,17,5,olive,2,s*.025,s*.1);
    }
    cord([[s*113,1234,-202],[s*114,1189,-205],[s*96,1169,-210],
      [s*22,1168,-217],[s*12,1187,-219]],2,shadow);
  }

  // One tucked, bias-cut shirt behind the belt instead of stacked rolls.
  setJoint(1);
  surface([[1053,144,102],[1078,166,127],[1093,169,130],[1106,156,122],
    [1117,163,128],[1128,162,124],[1140,173,132],[1168,166,127]],
    24,true,([y,w,d],t) => {
      const a = t * 2*Math.PI, drape = 4*Math.sin(a*9 + .03*y);
      return [(w+drape)*Math.cos(a), y + 6*Math.cos(a*4 + .023*y), (d+drape)*Math.sin(a)];
    },0x554e40,.92);

  setJoint(0);
  pad(0,1053,-139,89,47,16,graphite,5);
  pad(0,1053,-150,58,36,10,steel,6);
  pad(0,1053,-155,36,23,6,graphite,4);
  for (const s of [-1,1]) {
    pad(s*55,1052,-137,17,46,14,olive,4,0,s*.32);
    pad(s*37,1053,-153,7,26,7,steel,3);
    pad(s*93,1052,-124,28,67,20,webbing,5,s*.05,s*.5,0,.48);
  }
  // Drop mount bridges the belt and outer holster as the hip shifts.
  pad(174,1027,-14,55,107,71,shadow,10,-.17,.15,0,.2);
  pad(169,1050,-47,35,70,26,olive,6,-.17,.32,0,.54);
  pad(176,1036,-60,35,20,10,graphite,4,-.17,.32);
  pad(208,972,-28,37,88,54,graphite,7,-.10,.12);
  // Folded utility pouch and colour-banded pull tab.
  pad(-152,988,-86,84,135,72,olive,19,-.11,-.33,0,.62);
  pad(-154,1015,-116,84,64,22,canvas,10,-.11,-.33,.11,.5);
  pad(-156,995,-125,22,49,9,graphite,4,-.11,-.33);
  pad(-158,977,-130,29,21,9,steel,4,-.11,-.33);
  pad(-167,973,-133,32,144,16,0x544937,5,-.22);
  for (const [i,col] of [0x843b2b,thread,0x5d6b72,thread].entries()) {
    pad(-166-i*3,978-i*14,-141,33,14,9,col,3,-.22);
  }

  for (const s of [-1,1]) {
    setJoint(s < 0 ? 20 : 27);
    cargo(s);
    setJoint(s < 0 ? 22 : 29);
    knee(95*s);
    setJoint(s < 0 ? 24 : 31);
    boot(95*s);
  }
}

export function fitKit(geo, sourceCount, T) {
  const { position, normal, skinIndex, color, aux, aux2 } = geo.attributes;
  const tint = new T.Color(), n = new T.Vector3();
  for (let i = 0; i < position.count; i++) {
    const bone = skinIndex.getX(i);
    if (bone < 3) {
      // Fit the carrier and belt with the fatigues. Taper at the hips and
      // neck, but keep rigid belt mounts straight all the way down the leg.
      const y = position.getY(i);
      const mount = bone === 0 && skinIndex.getY(i) === 0;
      const hip = mount ? .74 : T.MathUtils.smoothstep(y, .88, 1.02);
      const amount = hip * (1 - T.MathUtils.smoothstep(y, 1.45, 1.55));
      const width = 1 + .136*amount, depth = 1 + .025*amount;
      position.setX(i,position.getX(i)*width);
      position.setZ(i,position.getZ(i)*depth);
      n.fromBufferAttribute(normal,i);
      n.set(n.x/width,n.y,n.z/depth).normalize();
      normal.setXYZ(i,n.x,n.y,n.z);
      continue;
    }
    if (i < sourceCount && (bone === 21 || bone === 22 || bone === 28 || bone === 29) && aux2.getZ(i) > .9) {
      // The original kneepad now serves as the backing of the new cap.
      position.setZ(i,position.getZ(i)*.815);
      color.setXYZ(i,.028,.025,.019);
      continue;
    }
    if (bone !== 24 && bone !== 31) continue;
    const y = position.getY(i), z = position.getZ(i);
    // Fit native laces, tread, seam and toe cap on the same last.
    const height = .91, length = z < -.07 ? .855 : 1;
    let toe = -.07 + (z+.07)*length;
    if (i < sourceCount && y <= .043 && z < -.165) {
      const edge = (Math.abs(position.getX(i))-.095)/.061;
      toe += z < -.211 && Math.abs(edge) < .2 ? .018 : .022*edge*edge*(-z-.165)/.055;
    }
    position.setY(i,y*height);
    position.setZ(i,toe);
    n.fromBufferAttribute(normal,i);
    n.set(n.x,n.y/height,n.z/length).normalize();
    normal.setXYZ(i,n.x,n.y,n.z);
    if (i >= sourceCount) continue;
    const laces = aux.getY(i) > .75 && y > .07 && y < .21 && z < 0;
    const tread = y < .029;
    tint.setHex(laces ? 0x3d3a33 : tread ? 0x111214 : 0x1c1c1e);
    const light = .78 + .2*Math.sin(94*y + 36*z);
    color.setXYZ(i,tint.r*light,tint.g*light,tint.b*light);
    aux.setY(i, tread || laces ? .9 : .84);
  }
}
