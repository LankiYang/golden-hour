const MEDICAL = '#9ce0c7';
const CARGO = '#e5ac69';
const COMMAND = '#e4d7ac';
const RADIO = '#9ad5ef';

// Light locations accompany their fixtures so the bake follows the meshes.
export function districtBuilder({ box, beam, sign, collider, finishes, material }) {
  const { concrete, siding, dark, foot, rust, voids } = finishes;
  const green = material('hospital-enamel', 0x3e7970, .63, .12);
  const orange = material('dock-primer', 0x96683c, .72, .18);
  const pale = material('chalk-enamel', 0xc8bea3, .69, .08);
  const glass = material('armored-panes', 0x41636b, .32, .43);
  const blackout = material('protective-rubber', 0x21282a);
  const conduit = material('ventilation-galvanized', 0x7d8582, .61, .35);
  const hazard = material('signal-ochre', 0xc49d4e);
  const sea = material('relay-enamel', 0x3c626e, .62, .3);
  const lamps = [];
  const shelters = [];
  const glows = new Map();

  function fixture(x,y,z,{ name, hex, tint, radius, width = 1.2, forward = 1 }) {
    if (!glows.has(name)) {
      const lens = material('lens-' + name, hex, .56);
      lens.emissive.setHex(hex);
      lens.emissiveIntensity = .8;
      glows.set(name, lens);
    }
    box(x-width/2,y-.06,z-.09,width,.13,.18,dark);
    box(x-width/2+.05,y-.042,z+forward*.086-(forward < 0 ? .025 : 0),width-.10,.075,.026,glows.get(name));
    box(x-width/2+.05,y-.062,z-.065,width-.1,.025,.13,glows.get(name));
    lamps.push([x,y-.08,z+forward*.36,radius,tint]);
  }

  const amber = { name:'amber', hex:0xffc07a, tint:[1.06,.56,.27], radius:8 };
  const jade = { name:'jade', hex:0xc9ffdc, tint:[.31,.92,.69], radius:7.4 };
  const blue = { name:'blue', hex:0xcbe9ff, tint:[.42,.68,1.05], radius:7.7 };

  function trim(x,z,w,d,h,course) {
    box(x-.06,0,z-.06,w+.12,.35,d+.12,foot);
    box(x-.22,h,z-.22,w+.44,.23,d+.44,dark);
    for (const px of [x+.12,x+w-.25]) {
      box(px,.35,z-.03,.15,h-.35,d+.06,dark);
    }
    box(x,.53,z+d,w,.105,.036,course);
    box(x,.53,z-.035,w,.105,.036,course);
  }

  function frame(x,y,z,w,h,tint) {
    box(x,y,z,w,h,.115,dark);
    box(x+.085,y+.085,z+.115,w-.17,h-.17,.024,tint);
  }

  function vent(x,y,z,w,h) {
    frame(x,y,z,w,h,voids);
    for (let yy=y+.13; yy<y+h-.075; yy+=.14) {
      box(x+.10,yy,z+.145,w-.20,.065,.062,conduit);
    }
  }

  function bollard(x,z) {
    box(x-.115,0,z-.115,.23,.09,.23,dark);
    box(x-.079,.09,z-.079,.158,.78,.158,hazard);
    box(x-.08,.63,z-.08,.16,.105,.16,blackout);
    collider(x-.079,z-.079,.158,.158,.87);
  }

  function dispatch({ rect:[x,z,w,d] }) {
    const front = z+d;
    const roof = 3.25;
    box(x,0,z,w,roof,d,concrete,true);
    trim(x,z,w,d,roof,orange);
    box(x+.27,2.3,front,w-.54,.42,.055,orange);
    for (const px of [x+.31,x+1.58,x+2.85,x+4.12]) {
      frame(px,1.27,front,1.25,.94,glass);
      box(px+.09,1.43,front+.144,1.07,.07,.037,siding);
      box(px+.56,1.33,front+.147,.053,.81,.04,dark);
    }
    box(x+.27,1.15,front,5.1,.10,.23,foot);
    frame(x+6.38,.36,front,1.30,1.93,sea);
    frame(x+6.60,1.52,front+.14,.88,.38,voids);
    box(x+7.39,1.11,front+.166,.07,.10,.05,hazard);
    box(x-.40,2.70,front,w+.8,.20,.87,dark);
    box(x-.40,2.83,front+.86,w+.8,.095,.032,orange);
    sign('PORT DISPATCH',0,2.99,front+.901,4.25,COMMAND,.32,true);
    sign('<  MEDICAL',x+1.37,2.53,front+.065,2.08,MEDICAL,.31,true);
    sign('CARGO  >',x+w-1.37,2.53,front+.065,2.08,CARGO,.31,true);
    fixture(x+1.16,2.67,front+.51,amber);
    fixture(x+w-1.16,2.67,front+.51,amber);
    vent(x+5.38,.63,front, .77,1.56);
    vent(x+.75,.68,z-.176,2.36,1.28);
    box(x+.46,1.61,z-.11,.07,1.65,.08,dark);
    box(x+.44,3.31,z+.8,2.95,.68,1.22,siding);
    for (let rib=x+.62; rib<x+3.2; rib+=.29) {
      box(rib,3.46,z+2.02,.07,.40,.05,dark);
    }
    box(x+.3,3.94,z+.69,3.22,.13,1.48,dark);
    beam([x+w-1.33,3.3,z+2.28],[x+w-1.33,5.26,z+2.28],.065,dark);
    beam([x+w-2.06,4.76,z+2.28],[x+w-.6,4.76,z+2.28],.055,conduit);
    box(x+w-1.43,5.22,z+2.19,.20,.14,.18,glows.get('amber'));
    sign('TO LANDING PAD',x+w/2,2.56,z-.045,3.16,COMMAND,.32,true,Math.PI);
    fixture(x+w*.59,2.86,z-.05,{...jade,forward:-1});
  }

  function transfer({ id,rect:[x,z,w,d] }) {
    const isPad = id === 'cover-f3';
    const skin = isPad ? green : sea;
    const h = isPad ? 2.86 : 3.3;
    box(x,0,z,w,h,d,siding,true);
    trim(x,z,w,d,h,skin);
    box(x+.16,.63,z+d,w-.32,1.61,.056,skin);
    for (const off of [.52,w-3.18]) vent(x+off,.83,z+d,2.5,1.03);
    for (const off of [1.12,w*.46,w-.8]) {
      box(x+off,.39,z+d+.08,.055,2.39,.052,dark);
      box(x+off-.051,.92,z+d+.065,.15,.065,.14,conduit);
    }
    if (isPad) {
      const towerX=x+.62, towerZ=z+.31;
      box(towerX,2.87,towerZ,2.67,1.91,2.36,dark);
      frame(towerX+.14,3.27,towerZ+2.36,2.38,.99,glass);
      box(towerX+1.26,3.28,towerZ+2.509,.082,.96,.058,dark);
      box(towerX-.11,4.74,towerZ-.10,2.89,.21,2.58,green);
      box(towerX-.11,4.79,towerZ+2.48,2.89,.065,.032,hazard);
      const pole = [towerX+.5, towerZ+.57];
      beam([pole[0],4.90,pole[1]],[pole[0],6.85,pole[1]],.078,dark);
      beam([pole[0]-.35,6.04,pole[1]],[pole[0]+.48,6.04,pole[1]],.044,conduit);
      fixture(pole[0],6.86,pole[1],{...jade, name:'beacon', hex:0xe5a468, tint:[.56,.25,.09], radius:2.8,width:.24});
      sign('LANDING PAD',x+w/2,2.48,z+d+.061,w*.64,COMMAND,.36,true);
      fixture(x+w/2,2.80,z+d+.06,{...jade,width:2.7});
      return;
    }
    box(x+.44,h+.23,z+.30,w*.69,.71,d-.6,skin);
    box(x+.25,h+.91,z+.16,w*.69+.36,.16,d-.32,dark);
    sign('<  POWER      COMMS  >',x+w/2,2.58,z+d+.071,w*.79,RADIO,.36,true);
    fixture(x+w/2,2.89,z+d+.06,{...blue,width:3.5});
  }

  function canopy({ rect:[x,z,w,d],kind }) {
    const medical = kind === 'canopy';
    const color = medical ? green : orange;
    const tint = medical ? MEDICAL : CARGO;
    const roof = medical ? 3.1 : 3.95;
    const front = medical ? z+d : z;
    const back = medical ? z : z+d;
    const facing = medical ? 1 : -1;
    const post = .26;
    for (const px of [x+.25,x+w-.25-post]) {
      for (const pz of [z+.24,z+d-.24-post]) {
        box(px,0,pz,post,roof,post,dark,true);
        box(px-.053,0,pz-.053,post+.106,.61,post+.106,concrete);
        box(px-.041,.47,pz-.041,post+.08,.165,post+.08,color);
      }
    }
    box(x-.30,roof,z-.32,w+.60,.12,d+.64,siding);
    box(x-.33,roof-.14,front+facing*.31-.065,w+.66,.30,.13,color);
    for (let at=x+.25; at<x+w; at+=1.55) {
      box(at,roof-.11,z-.27,.09,.10,d+.54,dark);
    }
    if (medical) {
      const bx = x+.77;
      box(bx,0,back+.43,3.72,1.12,.83,green,true);
      box(bx-.09,.99,back+.34,3.90,.13,1.01,pale);
      for (let i=0;i<3;i++) {
        frame(bx+.14+i*1.22,.19,back+1.26,1.04,.65,dark);
        box(bx+.53+i*1.22,.69,back+1.407,.27,.047,.035,pale);
      }
      const partitionX = x+.63;
      box(partitionX,0,back+.39,.105,2.19,2.29,finishes.curtain,true);
      box(partitionX+.018,2.11,back+.40,.079,.081,2.24,conduit);
      for (let index=0; index<3; index++) {
        box(bx+.30+index*.46,1.12,back+.6,.37,.24,.28,pale);
        box(bx+.43+index*.46,1.24,back+.881,.12,.036,.025,green);
      }
      box(x+.62,roof-.068,front+.382,.62,.17,.032,pale);
      box(x+.845,roof-.24,front+.384,.17,.51,.032,pale);
      sign('FIELD HOSPITAL',x+w*.55,roof+.04,front+.396,4.4,tint,.32,true);
      for (const offset of [1.5,6.3]) fixture(x+offset,roof-.24,z+d*.62,jade);
    } else {
      box(x,0,back-.29,w,.73,.29,concrete,true);
      box(x, .72, back-.29,w,1.83,.29,siding,true);
      for (const offset of [.9,5.8,10.7]) {
        box(x+offset,.75,back-.36,3.4,1.73,.1,orange);
        for (let slat=.87;slat<2.45;slat+=.19) box(x+offset,slat,back-.375,3.4,.035,.025,foot);
        box(x+offset-.12,.07,back-.59,.18,.93,.31,blackout);
        box(x+offset+3.32,.07,back-.59,.18,.93,.31,blackout);
        fixture(x+offset+1.7,roof-.25,z+d*.44,{...amber,forward:-1});
      }
      for (const [offset, depth, width] of [[1.23,.87,1.8],[11.04,1.10,2.30]]) {
        const px=x+offset, pz=back-.48-depth;
        box(px,0,pz,width,.94,depth,orange,true);
        box(px,.055,pz-.04,width,.13,.065,foot);
        box(px,.86,pz-.055,width,.11,.072,foot);
        box(px+.052,.02,pz-.057,.113,.95,.071,dark);
        box(px+width-.16,.02,pz-.057,.113,.95,.071,dark);
        box(px+width*.55,.41,pz-.061,.34,.23,.018,pale);
      }
      sign('FREIGHT / BAY 02',x+w/2,roof+.035,front-.396,5.7,tint,.33,true,Math.PI);
    }
    shelters.push({rect:[x,z,w,d],height:roof,shade:medical ? .36 : .47});
  }

  function relay({ rect:[x,z,w,d] }) {
    const front = z+d;
    const h = 4.65;
    box(x,0,z,w,h,d,sea,true);
    trim(x,z,w,d,h,pale);
    box(x,h-.33,front,w,.31,.18,conduit);
    box(x,h-1.54,front,w,.15,.055,pale);
    for (const offset of [.35,w-4.7]) {
      box(x+offset,1.08,front,4.16,2.64,.09,dark);
      for (let i=0;i<3;i++) vent(x+offset+.14+i*1.33,1.57,front+.09,1.22,1.84);
    }
    for (const offset of [6.15,13.3]) {
      box(x+offset-.17,0,front-.045,3.36,3.31,.33,dark);
      for (let i=0;i<2;i++) {
        frame(x+offset+i*1.5,.12,front+.28,1.48,2.88,conduit);
        frame(x+offset+.43+i*1.5,1.64,front+.43,.60,.54,glass);
        box(x+offset+.91+i*.50,1.01,front+.44,.17,.067,.043,dark);
      }
      box(x+offset-.25,3.14,front+.15,3.52,.19,.87,dark);
      fixture(x+offset+1.5,3.13,front+.65,blue);
    }
    for (const offset of [5.25,17.2]) {
      box(x+offset,.39,front+.11,.10,3.66,.13,conduit);
      beam([x+offset+.04,4.04,front+.14],[x+offset+.04,4.56,front-.97],.106,conduit);
    }
    box(x+3,h+.22,z+.75,6.3,1.38,3.85,siding);
    for (let i=0;i<3;i++) vent(x+3.28+i*1.98,h+.50,z+4.60,1.75,.76);
    box(x+2.82,h+1.58,z+.58,6.65,.17,4.19,dark);
    sign('HARBOR COMMS',x+w/2,3.90,front+.08,6.6,RADIO,.47,true);
  }

  function barrier({ rect:[x,z,w,d] }) {
    box(x,0,z,w,.98,d,concrete,true);
    box(x,.78,z,w,.20,d,foot);
    for (let at=x+.23;at<x+w-.12;at+=.62) {
      box(at,.81,z-.02,.28,.11,.024,hazard);
      box(at,.81,z+d,.28,.11,.024,hazard);
    }
  }

  function powerService({rect:[x,z,w,d],doors}) {
    const south=z+d;
    for (const [pos, color] of [[x+1.6,orange],[x+w-7.8,sea]]) {
      box(pos,.22,z+.126,5.85,.80,.09,color);
      box(pos,1.02,z+.132,5.85,.065,.082,conduit);
      box(pos,.58,south-.182,5.85,.29,.056,color);
    }
    for (const {wall,at,width} of doors.filter(door => door.wall !== 'south')) {
      const side = wall === 'west' ? x : x+w;
      const direction = wall === 'west' ? -1 : 1;
      for (const pz of [at-width/2-.19,at+width/2]) {
        box(side-.16,0,pz,.32,2.49,.19,dark);
        box(side-.171,.23,pz,.342,.77,.193,hazard);
      }
      box(side-.28,2.35,at-width/2,.56,.15,width,dark);
      sign('SERVICE EXIT', side+direction*.16,2.77,at,2.6,CARGO,.34,true,direction*Math.PI/2);
    }
    for (const pos of [x+2.25,x+w-3.35]) {
      const face = south-.125;
      box(pos,1.62,face-.14,.87,1.05,.14,rust);
      box(pos+.12,1.73,face-.158,.64,.27,.019,voids);
      beam([pos+.42,2.67,face-.09],[pos+.42,4.19,face-.09],.056,conduit);
    }
    sign('MAIN SWITCHGEAR',x+w/2,3.36,z+.127,5.3,CARGO,.42,true);
    // Wall-mounted units leave the circulation space behind the equipment open.
    const west = x+.126;
    for (const [index, zz] of [z+1.05,z+2.49,z+3.93].entries()) {
      box(west,.48,zz,.29,2.25,1.26,index===1 ? rust : dark);
      box(west+.29,.63,zz+.11,.047,1.95,1.04,conduit);
      for (const yy of [1.87,2.04,2.21]) {
        box(west+.338,yy,zz+.26,.033,.058,.73,index===1 ? hazard : voids);
      }
      beam([west+.18,2.73,zz+.59],[west+.18,3.22,zz+.59],.075,conduit);
    }
    beam([west+.18,3.22,z+.46],[west+.18,3.22,z+5.87],.105,dark);
  }

  return {dispatch,transfer,canopy,relay,barrier,powerService,lamps,shelters,bollard,fixture,amber,jade,blue};
}
