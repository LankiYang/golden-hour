import { createCanvas } from '@napi-rs/canvas';

// Bake once into the GLB. The same panorama supplies the visible sky and IBL;
// clients sample a texture instead of evaluating animated noise every pixel.
export function shipmentSky(sunDirection) {
  const width=1024,height=512,canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
  const pixels=ctx.createImageData(width,height),sun=sunDirection.clone().normalize();
  const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
  const hash=(x,y,z)=>{const h=Math.sin(x*127.1+y*311.7+z*74.7)*43758.5453;return h-Math.floor(h);};
  const noise=(x,y,z)=>{
    const ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z),fx=smooth(0,1,x-ix),fy=smooth(0,1,y-iy),fz=smooth(0,1,z-iz);
    let sum=0;for(let a=0;a<2;a++)for(let b=0;b<2;b++)for(let c=0;c<2;c++)sum+=hash(ix+a,iy+b,iz+c)*(a?fx:1-fx)*(b?fy:1-fy)*(c?fz:1-fz);
    return sum;
  };
  for(let py=0;py<height;py++)for(let px=0;px<width;px++){
    // Three's equirectangular mapping: u = atan2(z,x)/(2*pi)+.5.
    const phi=(px/(width-1)-.5)*2*Math.PI,theta=py/(height-1)*Math.PI;
    const x=Math.sin(theta)*Math.cos(phi),y=Math.cos(theta),z=Math.sin(theta)*Math.sin(phi),h=Math.max(0,y);
    let cloud=0,amplitude=.56,frequency=4;
    for(let octave=0;octave<4;octave++){cloud+=noise(x*frequency+7,y*frequency+13,z*frequency+3)*amplitude;frequency*=2.03;amplitude*=.5;}
    cloud=smooth(.43,.72,cloud)*smooth(.01,.2,h)*.78;
    const high=smooth(0,.85,h),ground=smooth(-.16,.015,y),dot=x*sun.x+y*sun.y+z*sun.z;
    const halo=Math.exp((dot-1)*75)*.23,disc=smooth(Math.cos(.016),Math.cos(.007),dot)*.9;
    const horizon=[187,198,204],zenith=[67,111,155],cloudColor=[218,223,224],below=[91,94,93];
    const i=(py*width+px)*4;
    for(let c=0;c<3;c++){
      let color=horizon[c]+(zenith[c]-horizon[c])*high;
      color+=(cloudColor[c]-color)*cloud;
      color=below[c]+(color-below[c])*ground;
      color+=([255,245,223][c]-color)*Math.min(1,halo+disc);
      pixels.data[i+c]=Math.round(color);
    }
    pixels.data[i+3]=255;
  }
  ctx.putImageData(pixels,0,0);return canvas;
}
