// Display-only tailoring. Dimensions follow the operator's millimetre bind
// pose. All panels are skin-bound to the same joint as the supporting item.
export function addKit({ T, pad, cord, add, paint, setJoint, surface }) {
  const { canvas, olive, graphite, rubber, steel } = paint;
  const webbing = 0x605843, thread = 0x958469, shadow = 0x322f25;
  const shell = 0x514e40, leather = 0x292725;

  // A padded shell folds back into the trousers along both sides of the
  // patella. The centre ridges follow its arch rather than facing the camera.
  function knee(x) {
    const arc = ([y, width, depth, turn], t) => {
      const u = 2*t - 1;
      return [x + width*u, y - turn*u*u, -depth + u*u*width*width*.0067];
    };
    surface([
      [427,28,50,-6], [439,51,77,-3], [466,63,93,-1], [499,71,104,1],
      [530,69,105,2], [558,64,99,6], [573,50,96,5], [585,29,83,4], [588,18,72,3],
    ], 10, false, arc, shell, .78);
    surface([
      [447,28,80,-6], [452,42,91,-6], [471,50,100,-4], [495,57,108,-1],
      [520,58,111,0], [544,54,108,1], [561,45,103,4], [569,28,97,4],
    ], 10, false, arc, graphite);
    surface([
      [455,32,88,-5], [459,38,97,-6], [475,45,104,-4], [498,51,112,-2],
      [518,52,114,0], [540,49,112,1], [556,43,107,3], [563,28,99,4],
    ], 10, false, arc, 0x4a473b, .09, {roughness:.65});
    for (const [y, w, d] of [[488,35,109], [502,40,113], [516,40,114], [530,35,113]]) {
      surface([[y-4,w-3,d-1,3],[y-1,w,d+2,3],[y+3,w-2,d+2,3],[y+5,w-4,d-1,3]],
        6, false, arc, 0x555144, .08);
    }
    for (const sign of [-1,1]) {
      cord([[x+sign*41,457,-73], [x+sign*58,481,-77], [x+sign*66,521,-78],
        [x+sign*56,555,-80], [x+sign*39,576,-84]], 1.9, shadow);
    }
  }

  // A bellows pocket is pulled flat at the sides and compressed by a flap.
  function cargo(s) {
    const drape = ([y,width,depth], t) => {
      const u = 2*t - 1, a = .89*s + width*u;
      // Tuck each side into the thigh along the gusset seam.
      depth += 9 - 34*Math.pow(u, 8);
      const sag = 5*Math.cos(4*u) + 9*s*u;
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
    pad(x,y,z,21,30,6,webbing,3,-s*.05,-s*.89,.03,.66);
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
    surface([[22,56,154],[25,59,156],[27,57,154]],24,true,rand,0x383732,.04);
    // Bloused ankle and quarter-panel seam.
    surface([[122,41,39],[130,50,49],[143,51,50],[150,50,50],[163,54,52],[177,49,49]],
      16,true,([y,w,d],t) => [x+w*Math.cos(2*Math.PI*t),y+4*Math.sin(t*12),8+d*Math.sin(2*Math.PI*t)],
      0x2a2a25,.12);

    const toe = ([z,w,h], t) => {
      const u = 2*t - 1, crown = Math.sqrt(Math.max(0,1-u*u));
      return [x + u*w, 25 + h*crown, z + 21*u*u];
    };
    surface([[-218,24,9],[-212,40,23],[-203,48,34],[-186,54,43],[-164,55,47],
      [-158,54,44]], 12, false, toe, leather, .05, {roughness:.56});
    surface([[-176,54,43],[-173,55,48],[-170,55,48],[-168,54,44]],12,false,toe,0x373531);
    for (const s of [-1,1]) {
      cord([[x+50*s,32,-164],[x+46*s,58,-119],[x+41*s,76,-88],
        [x+35*s,100,-55],[x+36*s,137,-32]],3,leather);
      cord([[x+53*s,31,-35],[x+49*s,62,-6],[x+48*s,96,1],
        [x+44*s,126,-6],[x+40*s,144,-23]],3,0x403e36);
    }
  }

  setJoint(2);
  cord([[-48,1530,-43],[-117,1493,-120],[-148,1380,-155],[-145,1300,-175]],5,rubber);
  for (const s of [-1,1]) {
    add(new T.SphereGeometry(1,12,8).scale(74,62,68).rotateZ(-s*.32)
      .translate(s*176,1474,0),0x8b806b,.99);
    // Shaped shoulder webbing with dark piping, a keeper and adjustment bar.
    const strap = ([x,y,z,w],t) => {
      const u = 2*t-1;
      return [s*x + w*u, y - 6*s*u, z + 4*u*u + 7*s*u];
    };
    const strapRows = [[131,1370,-167,24],[123,1410,-161,28],[117,1440,-149,28],
      [107,1483,-123,32],[95,1518,-88,32],[92,1531,-37,32],[94,1535,6,31]];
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
  const { position, skinIndex, color, aux, aux2 } = geo.attributes;
  const tint = new T.Color();
  for (let i = 0; i < sourceCount; i++) {
    const bone = skinIndex.getX(i);
    if ((bone === 21 || bone === 22 || bone === 28 || bone === 29) && aux2.getZ(i) > .9) {
      // The original kneepad now serves as the backing of the new cap.
      position.setZ(i,position.getZ(i)*.9);
      color.setXYZ(i,.028,.025,.019);
      continue;
    }
    if (bone !== 24 && bone !== 31) continue;
    const y = position.getY(i), z = position.getZ(i);
    if (y < .042 && z < -.165) {
      const edge = (Math.abs(position.getX(i))-.095)/.061;
      position.setZ(i, z + .022*edge*edge*(-z-.165)/.055);
    }
    if (y <= .043 && z < -.211 && Math.abs(Math.abs(position.getX(i))-.095)<.012) {
      position.setZ(i,z+.018);
    }
    const laces = aux.getY(i) > .75 && y > .07 && y < .21 && z < 0;
    const tread = y < .029;
    tint.setHex(laces ? 0x504d40 : tread ? 0x18191a : 0x272725);
    const light = .78 + .2*Math.sin(94*y + 36*z);
    color.setXYZ(i,tint.r*light,tint.g*light,tint.b*light);
    aux.setY(i, tread || laces ? .85 : .75);
  }
}
