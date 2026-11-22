import { createCanvas } from '@napi-rs/canvas';

// Bake once into the GLB. The same panorama supplies the visible sky and IBL;
// clients sample a texture instead of evaluating animated noise every pixel.
export function shipmentSky(sunDirection) {
  const width=2048,height=1024,canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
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
    let cloud=0,amplitude=.56,frequency=3.1;
    for(let octave=0;octave<5;octave++){cloud+=noise(x*frequency+7,y*frequency*.72+13,z*frequency+3)*amplitude;frequency*=2.03;amplitude*=.5;}
    const cloudBody=smooth(.36,.65,cloud),cloudShade=smooth(.39,.69,cloud);
    cloud=cloudBody*smooth(-.02,.14,h)*.90;
    const high=smooth(0,.85,h),ground=smooth(-.16,.015,y),dot=x*sun.x+y*sun.y+z*sun.z;
    const halo=Math.exp((dot-1)*38)*.46,disc=smooth(Math.cos(.011),Math.cos(.0045),dot)*.96;
    const horizon=[195,190,174],zenith=[64,100,126],cloudColor=[218,216,201],below=[164,169,164];
    const warm=Math.exp((dot-1)*5)*Math.exp(-h*2.4);
    const i=(py*width+px)*4;
    for(let c=0;c<3;c++){
      let color=horizon[c]+(zenith[c]-horizon[c])*high;
      const cloudLight=cloudColor[c]-cloudShade*[43,41,32][c]+warm*[22,12,0][c];
      color+=(cloudLight-color)*cloud;
      color+=([225,194,151][c]-color)*warm*.30;
      color=below[c]+(color-below[c])*ground;
      color+=([255,245,223][c]-color)*Math.min(1,halo+disc);
      pixels.data[i+c]=Math.round(color);
    }
    pixels.data[i+3]=255;
  }
  ctx.putImageData(pixels,0,0);return canvas;
}
