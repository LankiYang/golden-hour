// The fixtures sit on building edges. Ground markings and wear are painted
// into the existing ground atlas so they do not create extra render passes.
export function dressInspection(item, { box, beam, sign, light, finishes }) {
  const { dark, siding, foot, amber, rust, voids } = finishes;
  const [x, z, width, depth] = item.booth;
  const front = z + depth;
  const east = x + width;

  for (let i = 0; i < 4; i++) {
    const pane = x + .48 + i * 1.07;
    box(pane, 1.31, front + .034, .92, .71, .018, dark);
    box(pane + .08, 1.43, front + .053, .76, .48, .012, voids);
    beam([pane + .10, 1.55, front + .07], [pane + .77, 1.78, front + .07], .019, siding);
  }
  box(x + .18, .61, front + .06, 1.2, .39, .09, rust);
  sign('SCAN ID', x + .78, .81, front + .155, .92, '#ddd1ac', .28, true);
  box(east - .04, 0, front - 2.05, .10, 2.24, 1.1, dark);
  box(east + .062, .08, front - 1.98, .05, 2.07, .96, siding);
  box(east + .113, 1.52, front - 1.69, .025, .38, .42, voids);
  box(east + .113, 1.04, front - 1.83, .07, .06, .26, foot);
  box(east + .115, .12, front - 1.96, .014, .17, .92, dark);

  const panelX = east - .82;
  box(panelX, .05, front + .022, .061, 1.33, .064, dark);
  box(panelX - .13, 1.31, front + .021, .33, .42, .13, dark);
  box(panelX - .075, 1.50, front + .153, .22, .14, .012, amber);
  box(panelX + .045, 1.39, front + .154, .053, .044, .017, light);
}

export function dressPowerService(item, mainBank, { box, beam, sign, light, finishes }) {
  const { dark, foot, siding, rust, amber, voids } = finishes;
  const [x, z, width, depth] = item.rect;
  const [bankX, bankZ, bankWidth, bankDepth] = mainBank.rect;
  const south = z + depth;
  const entry = item.doors.find(door => door.wall === 'south');
  const westJamb = entry.at - entry.width / 2;
  const eastJamb = entry.at + entry.width / 2;
  // Recess the trim into the existing wall collision. The entry keeps its width.
  for (const jamb of [westJamb - .115, eastJamb]) {
    box(jamb, 0, south - .19, .115, 2.47, .38, dark);
    box(jamb, .06, south - .202, .115, .94, .031, amber);
  }
  box(westJamb - .115, 2.35, south - .19, entry.width + .23, .16, .38, dark);
  box(eastJamb + .42, 1.18, south - .27, .44, .39, .145, rust);
  box(eastJamb + .52, 1.32, south - .285, .23, .12, .016, voids);
  box(eastJamb + .434, 1.55, south - .18, .047, 2.19, .052, dark);

  // Trace the cable tray from the switchgear up to the wall distribution.
  const bankRight = bankX + bankWidth;
  const bankFront = bankZ + bankDepth;
  for (const offset of [0,.14,.28]) {
    const fx = bankRight - .8 - offset;
    const fz = bankFront - .32 - offset;
    const path = [[fx,2.84,fz], [fx,3.46,fz], [fx,3.85,fz-.45], [fx,3.85,z+.24]];
    path.slice(1).forEach((p, i) => beam(path[i], p, .046, offset > .1 ? dark : rust));
  }
  for (const bracket of [z+1.4,z+3.6,z+5.8]) {
    box(bankRight - 1.22, 3.80, bracket, .57, .105, .08, dark);
    beam([bankRight - 1.11,3.89,bracket],[bankRight - 1.11,5.28,bracket],.036,foot);
  }
  // Flush surfaces have contrast at eye level even with baked lighting.
  for (const offset of [2.2, width - 4.7]) {
    const fx = x + offset;
    box(fx, 1.06, z + .121, 2.45, 1.66, .15, siding);
    box(fx + .08, 2.12, z + .267, 2.29, .1, .019, dark);
    for (let i = 0; i < 3; i++) {
      const px = fx + .185 + .78 * i;
      box(px, 1.36, z + .270, .53, .62, .026, dark);
      box(px + .12, 1.79, z + .297, .13, .066, .017, i === 2 ? amber : light);
      box(px + .31, 1.45, z + .297, .075, .22, .027, voids);
    }
    box(fx + 1.21, 2.67, z + .175, .066, 1.56, .06, dark);
    sign('DISTRIBUTION', fx + 1.23, 2.49, z + .284, 1.72, '#e1bc7c', .22, true);
  }
}

export async function dressTriage(rect, { box, beam, sign, collider, light, finishes, prop }) {
  const [x, z, width, depth] = rect;
  const { dark, foot } = finishes;

  // A cot bay and a registration station occupy the edges of the aisle.
  for (const [asset, bounds, height, yaw] of [
    ['cot', [x + 4.0, z + 1.23, 1.95, .75], .62, 0],
    ['cot', [x + 5.80, z + depth - 2.05, 1.95, .75], .62, Math.PI],
    ['wardScreen', [x + 3.0, z + .89, .43, 1.07], 1.70, Math.PI/2],
    ['triageDesk', [x + 6.88, z + .97, 1.52, 1.0], 1.49, Math.PI],
  ]) {
    await prop(asset, bounds, height, yaw);
    collider(...bounds, asset === 'triageDesk' ? .9 : height);
  }

  beam([x+.55,2.49,z+depth/2],[x+width-.62,2.49,z+depth/2],.044,foot);
  for (const xx of [x+2.7,x+6.72]) {
    box(xx, 2.38, z+depth/2-.07, 1.15, .088, .145, dark);
    box(xx+.075, 2.353, z+depth/2-.055, 1, .027, .115, light);
  }
  const labelZ = z + depth * .48;
  for (const [xx, yaw] of [[x + .33, -Math.PI/2], [x + width - .31, Math.PI/2]]) {
    sign('MEDICAL / TRIAGE', xx, 2.46, labelZ, 1.72, '#c1dbca', .31, true, yaw);
  }
}

export async function dressWard([x,z,width,depth], { box, sign, light, collider, prop, finishes }) {
  const { dark, siding, voids, foot, amber } = finishes;
  // Set the beds and supply cart against the curtains. The narrowest point
  // still has over three metres across the centre aisle.
  for (const [rect, yaw] of [
    [[x+.64,z+2.4,.76,1.95], Math.PI/2],
    [[x+width-1.40,z+5.45,.76,1.95], -Math.PI/2],
  ]) {
    await prop('cot', rect, .62, yaw);
    collider(...rect, .62);
  }
  const cartX = x+.65, cartZ = z+6.61;
  for (const at of [cartX, cartX+.59]) {
    for (const side of [cartZ, cartZ+1.05]) box(at,0,side,.062,1.2,.062,dark);
  }
  for (const y of [.16,.68,1.15]) box(cartX,y,cartZ,.65,.061,1.11,siding);
  for (const [dx,dz,mat] of [[.10,.11,foot],[.10,.51,voids],[.11,.75,amber]]) {
    box(cartX+dx,.743,cartZ+dz,.38,.18,.19,mat);
  }
  collider(cartX,cartZ,.65,1.11,1.20);

  for (const zz of [z+3,z+7]) {
    const cx = x + width / 2;
    box(cx-.07,2.49,zz-.55,.14,.085,1.10,dark);
    box(cx-.05,2.45,zz-.48,.1,.04,.96,light);
  }
  for (const [zz,yaw] of [[z+.34,Math.PI],[z+depth-.34,0]]) {
    sign('OBSERVATION WARD',x+width/2,2.46,zz,1.83,'#c1dbca',.31,true,yaw);
  }
}

export function bakeDetailMarks(ctx, gx, gz, layout) {
  const { booth } = layout.architecture.checkpoint;
  const [bx,bz,bw,bd] = booth;
  const front = bz + bd;
  const hall = layout.footprints.find(item => item.id === 'power-hall').rect;
  const triage = layout.footprints.find(item => item.id === 'triage').rect;
  const ward = layout.footprints.find(item => item.id === 'ward').rect;
  const [hx,hz,hw,hd] = hall;
  const [tx,tz,tw,td] = triage;
  let seed = 90318;
  const noise = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  function slab(x,z,w,d,color) {
    ctx.fillStyle = color;
    ctx.fillRect(gx(x),gz(z),gx(x+w)-gx(x),gz(z+d)-gz(z));
  }
  function line(points, color, pixels) {
    ctx.strokeStyle = color;
    ctx.lineWidth = pixels;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const [x,z] of points) ctx.lineTo(gx(x),gz(z));
    ctx.stroke();
  }
  function pads([x,z,w,d], tint, pitch) {
    slab(x,z,w,d,tint);
    for (let xx=x+pitch; xx < x+w; xx+=pitch) line([[xx,z],[xx,z+d]],'rgba(35,40,40,.18)',1.2);
    for (let zz=z+pitch; zz < z+d; zz+=pitch) line([[x,zz],[x+w,zz]],'rgba(35,40,40,.18)',1.2);
  }
  pads([bx-.15,front-.06,bw+.34,1.78],'#75736b',1.34);
  pads([hx-.06,hz,hw+.12,hd+.96],'rgba(134,132,116,.62)',4.3);
  pads([tx,tz,tw,td],'rgba(118,125,110,.64)',1.8);
  pads(ward,'rgba(112,123,118,.72)',1.8);
  const [wx,wz,ww,wd] = ward;
  for (const dx of [1.57,ww-1.57]) {
    line([[wx+dx,wz+1.2],[wx+dx,wz+wd-1.25]],'rgba(200,193,144,.66)',1.15);
  }

  for (const x of [-5.2,5.2]) {
    line([[x,28.0],[x,39.4]],'#b39a63',2);
    line([[x+.21,28.0],[x+.21,39.4]],'#b39a63',2);
  }
  for (const [z, rows] of [[35.1,8],[26.2,5]]) {
    slab(-7.1,z,14.2,.29,'#303b3c');
    for (let i=0; i<56; i++) slab(-6.99+i*.25,z+.055,.115,.178,i%rows?'#4b5250':'#8b8b75');
  }
  for (const [x,z,w] of [[-6.7,37.5,2.1],[5.28,37.8,2.2],[-43.5,-29.43,5.0]]) {
    for (let dx=0;dx<w;dx+=.45) line([[x+dx,z],[x+dx+.21,z-.65]],'#bb9b58',2.6);
  }
  // Wheel residue follows the lane. Leaks and chips collect at contact points.
  for (const x of [-1.95, 1.65]) {
    for (let i=0;i<7;i++) {
      const dx=(noise()-.5)*.28, alpha=(.022+noise()*.023).toFixed(3);
      const z=43-noise()*10, length=2.2+noise()*3.4;
      line([[x+dx,z],[x+dx+.08,z-length*.5],[x+dx+.18,z-length]],`rgba(25,30,32,${alpha})`,1.1+noise()*.75);
    }
  }
  for (const [x,z,sx,sz] of [[-8.9,34.9,.9,1.42],[7.2,34.5,.8,1.8],[-46.8,-36.95,2.6,.9],[-33,-33.3,1.7,2.0],[-51.6,12.44,1.7,1.33]]) {
    ctx.save();
    ctx.translate(gx(x),gz(z));
    ctx.scale(Math.abs(gx(x+sx)-gx(x)),Math.abs(gz(z+sz)-gz(z)));
    const stain = ctx.createRadialGradient(0,0,0,0,0,1);
    stain.addColorStop(0,'rgba(21,29,29,.43)');
    stain.addColorStop(.65,'rgba(28,32,33,.22)');
    stain.addColorStop(1,'rgba(34,40,40,0)');
    ctx.fillStyle=stain;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  }
  for(const [x,z,w,d] of [[bx,front,bw,1.6],[-7.2,35.18,14.4,.45],[hx,hz,hw,hd],[tx,tz,tw,td]]) {
    for(let i=0;i<Math.round(w*d*6);i++) {
      const px=x+noise()*w, pz=z+noise()*d;
      slab(px,pz,.052+noise()*.2,.043+noise()*.13,noise()>.5?'rgba(185,183,167,.23)':'rgba(31,35,34,.16)');
    }
  }
}
