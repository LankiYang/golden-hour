const padAngles = [24, 67, 113, 156, 204, 247, 293, 336].map(degrees => degrees * Math.PI / 180);

export function dressExfil({ point:[x,z], radius }, { box, beam, finishes, material }) {
  const { dark, rust, amber } = finishes;
  const guide = material('recessed-pad-guide', 0x9aa09b, .48);
  guide.emissive.setHex(0x83977c);
  guide.emissiveIntensity = .65;
  for (const angle of padAngles) {
    const px = x + Math.cos(angle)*(radius+.34);
    const pz = z + Math.sin(angle)*(radius+.34);
    box(px-.205, .006, pz-.14, .41, .036, .28, dark);
    box(px-.116, .043, pz-.062, .232, .022, .124, guide);
  }

  // Mount mooring eyes inside the peninsulas created by the existing cover.
  for (const [cx,cz] of [[-13.0,11.45], [-8.93,11.45], [11,-3.49], [15,-3.49]]) {
    box(cx-.20,.982,cz-.16,.40,.04,.32,amber);
    beam([cx-.14,1.022,cz],[cx-.14,1.152,cz],.046,rust);
    beam([cx+.14,1.022,cz],[cx+.14,1.152,cz],.046,rust);
    beam([cx-.14,1.152,cz],[cx+.14,1.152,cz],.046,rust);
  }
}

export function paintExfil(ctx, gx, gz, { point:[x,z], radius }) {
  ctx.save();
  ctx.translate(gx(x),gz(z));
  ctx.scale(gx(x+1)-gx(x),gz(z+1)-gz(z));
  ctx.fillStyle='#737674';
  ctx.fillRect(-radius-.5,-radius-.5,2*radius+1,2*radius+1);
  ctx.strokeStyle='rgba(26,35,40,.40)';
  ctx.lineWidth=.07;
  for (const offset of [-6.4,-3.2,0,3.2,6.4]) {
    ctx.beginPath();
    ctx.moveTo(offset,-radius-.5);
    ctx.lineTo(offset,radius+.5);
    ctx.moveTo(-radius-.5,offset);
    ctx.lineTo(radius+.5,offset);
    ctx.stroke();
  }

  ctx.strokeStyle='#d0b676';
  ctx.lineWidth=.26;
  for (let i=0;i<4;i++) {
    const start = i*Math.PI/2+.12;
    ctx.beginPath();
    ctx.arc(0,0,radius-.24,start,start+Math.PI/2-.24);
    ctx.stroke();
  }
  ctx.fillStyle='#dfd0a8';
  ctx.fillRect(-1.45,-2.15,.54,4.3);
  ctx.fillRect(.91,-2.15,.54,4.3);
  ctx.fillRect(-.91,-.275,1.82,.55);
  for (const a of padAngles) {
    const px = Math.cos(a)*(radius+.34), pz = Math.sin(a)*(radius+.34);
    const glow=ctx.createRadialGradient(px,pz,0,px,pz,.83);
    glow.addColorStop(0,'rgba(209,211,161,.42)');
    glow.addColorStop(1,'rgba(209,211,161,0)');
    ctx.fillStyle=glow;
    ctx.fillRect(px-.83,pz-.83,1.66,1.66);
  }
  ctx.restore();
}

export function dressObjectiveConsole({ id, point:[x,z] }, { box, sign, light, finishes }) {
  const { dark, rust, amber, foot, voids } = finishes;
  const isPower = id === 'P1';
  box(x-.24,.01,z-.22,.48,.105,.44,foot);
  box(x-.095,.115,z-.09,.19,.91,.18,dark);
  box(x-.275,.875,z-.15,.55,.405,.30,isPower ? rust : dark);
  box(x-.224,.96,z+.151,.45,.21,.015,voids);
  for (const [offset,tint] of [[-.151, light],[-.02, amber],[.112,foot]]) {
    box(x+offset,1.01,z+.167,.065,.073,.013,tint);
  }
  sign(isPower ? 'POWER NO. 1' : 'COMMS LINK', x,1.227,z+.151,.44,'#e2ce9f',.093,true);
}
