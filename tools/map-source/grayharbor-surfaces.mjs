import { createCanvas } from '@napi-rs/canvas';

const mix = (a, b, t) => a + (b-a)*t;
const unit = value => Math.max(0, Math.min(1, value));
function ease(value) {
  const t = unit(value);
  return t*t*(3-2*t);
}
function noise(x,y) {
  const hash = (a,b) => {
    const n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263);
    return ((Math.imul(n ^ n >>> 13, 1274126177) ^ n >>> 16) >>> 0) / 4294967295;
  };
  const i = Math.floor(x), j = Math.floor(y);
  const a = ease(x-i), b = ease(y-j);
  return mix(mix(hash(i,j),hash(i+1,j),a),mix(hash(i,j+1),hash(i+1,j+1),a),b);
}

export function makeHarborSky() {
  const width = 1024, height = 512;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const sky = ctx.createImageData(width,height);
  for (let y=0; y<height; y++) {
    const v = y/height;
    const horizon = Math.exp(-Math.pow((v-.495)*8.3,2));
    for (let x=0; x<width; x++) {
      // Sampling around a circle keeps the panorama seamless and gives cloud
      // layers different scales as they converge at the horizon.
      const angle = x/width*2*Math.PI;
      const layer = .9+2.5*Math.abs(v-.47);
      const a = Math.cos(angle)*layer+13;
      const b = Math.sin(angle)*layer+v*9.6+17;
      const n = noise(a,b)*.57 + noise(a*2.7,b*3.1)*.28 + noise(a*7,b*9)*.15;
      const clouds = ease((n-.35)*3.5) * ease((.515-v)*13);
      const warm = Math.pow((1+Math.cos(angle-3.68))*.5,4);
      const breakInClouds = warm*horizon*(.68-.51*clouds);
      const under = ease((v-.505)*10);
      const color = [
        45+62*horizon+104*breakInClouds-22*clouds,
        57+58*horizon+66*breakInClouds-24*clouds,
        69+49*horizon+25*breakInClouds-23*clouds,
      ];
      const offset = (x+y*width)*4;
      for (let c=0;c<3;c++) sky.data[offset+c] = mix(color[c], [65,69,71][c], under);
      sky.data[offset+3] = 255;
    }
  }
  ctx.putImageData(sky,0,0);
  return canvas;
}

export function paintHarborYards(ctx, gx, gz, layout) {
  const mask = createCanvas(512,512);
  const rough = mask.getContext('2d');
  rough.fillStyle = '#d2d2d2';
  rough.fillRect(0,0,512,512);
  const sx = 512/ctx.canvas.width, sz = 512/ctx.canvas.height;
  const convert = ([x,z]) => [gx(x),gz(z)];
  const rect = (x,z,w,d,color) => {
    ctx.fillStyle = color;
    ctx.fillRect(gx(x),gz(z),gx(x+w)-gx(x),gz(z+d)-gz(z));
  };
  function stroke(points,color,width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    points.forEach((point,index) => index ? ctx.lineTo(...convert(point)) : ctx.moveTo(...convert(point)));
    ctx.stroke();
  }
  function pad([x,z,w,d],tint,spacing) {
    rect(x,z,w,d,tint);
    for (let a=x+spacing; a<x+w; a+=spacing) {
      stroke([[a,z],[a,z+d]],'rgba(24,30,29,.32)',1.2);
      stroke([[a+.09,z],[a+.09,z+d]],'rgba(191,178,144,.22)',1);
    }
    for (let b=z+spacing; b<z+d; b+=spacing) {
      stroke([[x,b],[x+w,b]],'rgba(24,30,29,.31)',1.2);
    }
  }
  pad([-53,16,13,8],'#62766c',2.4);
  pad([33,-39.9,26,15.6],'#686f73',3.8);
  pad([34,20.5,28,18.4],'#786b5a',4.1);
  pad([-9.8,13,19.6,12],'#716c60',4.1);
  pad([-48,-30,14,8.4],'#776a58',3.4);

  // Paint paired edge lines and keep the center of each route clear.
  const routes = [
    {path:[[-3.3,27],[-7.9,24.2],[-7.9,17],[-11,13.7],[-31,13.7],[-33,20],[-40,22]],color:'#8bb8a2'},
    {path:[[3.3,27],[8.3,24.2],[8.3,17],[11.7,15.2],[21.5,15.2],[29,18.6],[35,21.3],[43.5,21.3]],color:'#c99b63'},
    {path:[[-40,-24.3],[-28,-24.3],[-19,-16.1],[15,-16.1],[23,-24.3],[43.5,-24.3],[43.5,-37.2]],color:'#94aab0'},
  ];
  for (const {path,color} of routes) {
    stroke(path,'rgba(33,37,32,.54)',5);
    ctx.setLineDash([10,3]);
    stroke(path,color,2.7);
    ctx.setLineDash([]);
  }
  for (const [x,z,w,d] of [[-7.7,25,15.4,.32],[-38.8,20.8,.6,2.5],[33,24,26,.25],[-20,-16.2,17,.20],[35,-25,23,.22]]) {
    rect(x,z,w,d,'#454948');
    for (let offset=.18; offset < Math.max(w,d)-.15; offset+=.23) {
      if (w>d) rect(x+offset,z+.035,.1,d-.07,'#656963');
      else rect(x+.035,z+offset,w-.07,.1,'#656963');
    }
  }
  for (const [x,z,w] of [[-16,17.8,4.4],[13.4,17.5,4.7],[-43.4,-27.2,5.2],[44.2,-27.8,5.6],[37.4,31.8,13.7]]) {
    for (let at=0; at<w; at+=.74) stroke([[x+at,z],[x+at+.28,z+.74]],'#ba9b62',3.6);
  }

  // Wet patches have drawn edges in the base texture and independent
  // roughness. No extra transparent surfaces or reflection passes.
  const puddles = [
    [-3.9,36.8,2.3,.75], [5.1,30,1.1,2], [-7.1,19,1.2,1.75], [7,15.4,1.45,.63],
    [-36.3,20.3,2.25,.8], [-51,22.9,2,1.1], [-37,-26.7,2.45,1.04],
    [45,-30.7,2.65,.78], [51,-35,1.39,1.75], [45,26.6,3.32,1.06],
    [1,15.3,2.2,.9], [-9.4,-5,1.2,2.1], [13.2,4.1,.95,2], [3.2,-12.3,3.2,1.15],
  ];
  puddles.forEach(([x,z,w,d],index) => {
    const points = Array.from({length:25},(_,i) => {
      const a = i/25*Math.PI*2;
      const edge = .77 + noise(i*.54,index*2.4)*.26;
      return [x + Math.cos(a)*w*edge, z + Math.sin(a)*d*edge];
    }).map(convert);
    const trace = (p, xScale, zScale) => {
      p.beginPath();
      points.forEach(([px,pz],i) => i ? p.lineTo(px*xScale,pz*zScale) : p.moveTo(px*xScale,pz*zScale));
      p.closePath();
    };
    trace(ctx,1,1);
    ctx.fillStyle = 'rgba(30,40,46,.39)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(121,129,125,.34)';
    ctx.lineWidth = 1.15;
    ctx.stroke();
    trace(rough,sx,sz);
    rough.fillStyle = '#777777';
    rough.fill();
  });
  return mask;
}
