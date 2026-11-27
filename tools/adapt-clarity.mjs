import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { decodeOperators } from '../client/startup-geometry.js';

// The upstream renderer is available only as a bundle. Keep edits replayable.
const root = new URL('../', import.meta.url);
const target = new URL('dist/game.js', root);
const original = await fs.readFile(target, 'utf8');
const marker = '/* golden-hour-clarity-v3 */';
const frameMarker = '/* golden-hour-frame-pacing-v1 */';
if (original.includes(frameMarker)) process.exit(0);

const desktopScale = 'globalThis.GHBoot?.policy.mobile?1:1.25';
const rows = [
  '{k:"antialias",label:"抗锯齿",type:"seg",opts:[["auto","自动"],["enhanced","增强"],["off","关闭"]],desc:"自动平滑画面边缘，高和极高档同时使用几何多重采样。增强档在显卡支持时为所有特效档开启几何多重采样，细线更稳定。"}',
  '{k:"filmGrain",label:"胶片颗粒",type:"seg",opts:[["off","关闭"],["on","开启"]],desc:"胶片颗粒在暗部最明显。"}',
  '{k:"adsEdgeBlur",label:"瞄准边缘模糊",type:"seg",opts:[["off","关闭"],["on","开启"]],desc:"高和极高特效下，开镜时柔化画面边缘。"}',
  '{k:"hotelWood",label:"酒店木门框",type:"seg",opts:[["original","原版"],["hd","高清"]],desc:"切换酒店大厅东侧 4712 号房入口的木门框材质。首次开启时加载高清贴图。"}',
].join(',');
// Filter only contrast edges in the resolved scene. Reuse the final shader
// instead of adding a fullscreen pass or increasing the render resolution.
const edgeFilter = `
    float edgeLuma(vec3 rgb) {
      return sqrt(max(0.0, dot(rgb, vec3(0.2126, 0.7152, 0.0722))));
    }
    vec3 smoothEdges(vec2 uv, vec3 center) {
      vec2 px = 1.0 / uRes;
      float nw = edgeLuma(texture2D(tDiffuse, uv + vec2(-1.0, -1.0) * px).rgb);
      float ne = edgeLuma(texture2D(tDiffuse, uv + vec2( 1.0, -1.0) * px).rgb);
      float sw = edgeLuma(texture2D(tDiffuse, uv + vec2(-1.0,  1.0) * px).rgb);
      float se = edgeLuma(texture2D(tDiffuse, uv + vec2( 1.0,  1.0) * px).rgb);
      float middle = edgeLuma(center);
      float lo = min(middle, min(min(nw, ne), min(sw, se)));
      float hi = max(middle, max(max(nw, ne), max(sw, se)));
      if (hi - lo < max(0.031, hi * 0.12)) return center;

      vec2 tangent = vec2(sw + se - nw - ne, nw + sw - ne - se);
      float reduce = max((nw + ne + sw + se) * 0.03125, 0.0078);
      tangent = clamp(tangent / (min(abs(tangent.x), abs(tangent.y)) + reduce), -5.0, 5.0) * px;
      vec3 inner = 0.5 * (texture2D(tDiffuse, uv - tangent / 6.0).rgb + texture2D(tDiffuse, uv + tangent / 6.0).rgb);
      vec3 outer = 0.5 * inner + 0.25 * (texture2D(tDiffuse, uv - tangent * 0.5).rgb + texture2D(tDiffuse, uv + tangent * 0.5).rgb);
      float outerLuma = edgeLuma(outer);
      return outerLuma < lo || outerLuma > hi ? inner : outer;
    }
`;
// Tint the upper body in bind-pose coordinates so the cue stays on the
// clothing during animation. Preserve the existing gear texture and shading.
const teamPalette = `
        #if !defined( GH_FP ) && defined( GH_OPPONENT )
          float upper = smoothstep(1.03, 1.25, ghUniformPosition.y);
          float fabric = 1.0 - 0.28 * smoothstep(0.1, 0.7, vAux.z);
          float detail = clamp(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) * 2.6, 0.18, 0.95);
          #if GH_OPPONENT == 1
            vec3 cloth = vec3(0.69, 0.38, 0.18);
            float stripePhase = abs(ghUniformPosition.x) * 3.0 + ghUniformPosition.y * 6.5;
            float band = fract(stripePhase);
            float stripe = smoothstep(0.16, 0.22, band) * (1.0 - smoothstep(0.54, 0.60, band));
            stripe = mix(stripe, 0.38, smoothstep(0.18, 0.48, fwidth(stripePhase)));
            cloth *= mix(1.0, 0.56, stripe);
          #else
            vec3 cloth = vec3(0.29, 0.53, 0.72);
          #endif
          float ghTeamMask = 0.93 * upper * fabric;
          vec3 ghTeamCloth = cloth * (0.60 + detail * 0.40);
          diffuseColor.rgb = mix(diffuseColor.rgb, ghTeamCloth, ghTeamMask);
        #endif`;
const patches = [
  ['motionBlur:"off",renderScale:1,', 'motionBlur:"off",antialias:"enhanced",filmGrain:"off",adsEdgeBlur:"off",hotelWood:"original",renderScale:1,'],
  ['if(!ghSaved.renderVersion){_s.quality=', '["auto","enhanced","off"].includes(_s.antialias)||(_s.antialias=Ib.antialias);if(!ghSaved.renderVersion){_s.quality='],
  ['Math.min(1,_s.renderScale)', `Math.min(${desktopScale},_s.renderScale)`],
  ['Math.min(1,Number(t))):1;if(t===this._renderScale)', `Math.min(${desktopScale},Number(t))):1;if(t===this._renderScale)`],
  ['type:"range",min:.5,max:1,step:.05,fmt:o=>Math.round(o*100)+"%"', `type:"range",min:.5,max:(${desktopScale}),step:.05,fmt:o=>Math.round(o*100)+"%"`],
  ['{k:"motionBlur",label:"MOTION BLUR"', `${rows},{k:"motionBlur",label:"MOTION BLUR"`],
  ['samples:t.samples,depthBuffer:!0', 'samples:this.antialiasSamples(),depthBuffer:!0'],
  ['uSharpen:{value:.25},uRes:', 'uSharpen:{value:.25},uEdgeAA:{value:0},uRes:'],
  ['uFlash, uFade, uSharpen;', 'uFlash, uFade, uSharpen, uEdgeAA;'],
  ['    void main() {\n      vec2 uv = vUv;\n      vec2 c = uv - 0.5;', `${edgeFilter}\n    void main() {\n      vec2 uv = vUv;\n      vec2 c = uv - 0.5;`],
  ['float ca = uCA * (1.0 + uDamage', 'float ca = uCA * (1.0 - uEdgeAA + uDamage'],
  ['col.r = texture2D(tDiffuse, uv + c * ca).r;\n      col.g = texture2D(tDiffuse, uv).g;\n      col.b = texture2D(tDiffuse, uv - c * ca).b;',
    'col = texture2D(tDiffuse, uv).rgb;\n      if (ca > 0.00001) {\n        col.r = texture2D(tDiffuse, uv + c * ca).r;\n        col.b = texture2D(tDiffuse, uv - c * ca).b;\n      }'],
  ['} else if (uSharpen > 0.0) {', '} else if (uEdgeAA > 0.0) {\n        vec3 sceneColor = texture2D(tDiffuse, uv).rgb;\n        col += smoothEdges(uv, sceneColor) - sceneColor;\n      } else if (uSharpen > 0.0) {'],
  ['this.uniforms.uSharpen.value=t.sharpen,a(this.worldPass)', 'this.uniforms.uSharpen.value=t.sharpen,this.uniforms.uEdgeAA.value=_s.antialias==="off"?0:1,a(this.worldPass)'],
  ['setMotionBlur(t){let e=t===', 'antialiasSamples(){const gl=this.renderer.getContext();if(_s.antialias==="off"||this.renderer.extensions.has("EXT_color_buffer_float")===!1)return 0;const target=_s.antialias==="enhanced"?4:this.q.samples;return target?Math.max(0,...gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES).filter(samples=>samples<=target)):0}setAntialias(){if(this.composer.renderTarget1.samples!==this.antialiasSamples()){this._build();this.onQuality?.(this.q)}else this.uniforms.uEdgeAA.value=_s.antialias==="off"?0:1}setMotionBlur(t){let e=t==='],
  ['h.uDof.value=t.dof,', 'this.setClarity(_s.filmGrain,_s.adsEdgeBlur),'],
  ['setMotionBlur(t){let e=t===', 'setClarity(grain,ads){this.uniforms.uGrain.value=grain==="on"?.03:0;this.uniforms.uDof.value=ads==="on"?this.q.dof:0}setMotionBlur(t){let e=t==='],
  ['f0==="renderScale"&&n.setRenderScale(_s.renderScale),', 'f0==="renderScale"&&n.setRenderScale(_s.renderScale),f0==="antialias"&&n.setAntialias(),(f0==="filmGrain"||f0==="adsEdgeBlur")&&n.setClarity(_s.filmGrain,_s.adsEdgeBlur),f0==="hotelWood"&&window.GH.setHotelWood?.(_s.hotelWood),'],
  ['float gt = floor(uTime * 24.0);', 'if (uGrain > 0.0) {\n      float gt = floor(uTime * 24.0);'],
  ['resp * 0.22;\n      col = mix', 'resp * 0.22;\n      }\n      col = mix'],
  // Keep existing lighting passes and geometry while lowering the backlight
  // haze and improving fill at the hotel entrance and in the corridors.
  ['t.sun.intensity=8.6,t.hemi.intensity=.06,t.hemi.color.setRGB(.42,.56,.74),t.hemi.groundColor.setRGB(.2,.13,.09)',
    't.sun.intensity=6.5,t.hemi.intensity=.34,t.hemi.color.setRGB(.68,.76,.88),t.hemi.groundColor.setRGB(.46,.39,.34)'],
  ['e.fog.density=.0062', 'e.fog.density=.0048'],
  ['y.uVolK.value=m?1:0', 'y.uVolK.value=m?.30:0'],
  ['this.shaftMat.uniforms.uK.value=t.soft&&t.vol>0?0:.055', 'this.shaftMat.uniforms.uK.value=t.soft&&t.vol>0?0:.022'],
  ['this.bloom.strength=.3*(1-.42*n)', 'this.bloom.strength=.14*(1-.42*n)'],
  ['i.uK.value=this.rayK*.7', 'i.uK.value=this.rayK*.26'],
  ['uVignette:{value:.46}', 'uVignette:{value:.20}'],
  ['uContrast:{value:1.13}', 'uContrast:{value:1.04}'],
  ['uShadowTint:{value:new a0(.78,.99,1.17)}', 'uShadowTint:{value:new a0(.92,1,1.1)}'],
  ['vAux = aux; vAux2 = aux2;', 'vAux = aux; vAux2 = aux2; ghUniformPosition = position;'],
  ['varying vec3 vAux2;\x60).replace("#include <begin_vertex>"', 'varying vec3 vAux2;\nvarying vec3 ghUniformPosition;\x60).replace("#include <begin_vertex>"'],
  ['varying vec3 vAux2;\nuniform vec4 ghRim;', 'varying vec3 vAux2;\nvarying vec3 ghUniformPosition;\nuniform vec4 ghRim;'],
  ['mix( 0.9, 1.08, ghGrime );\x60).replace("#include <roughnessmap_fragment>"', `mix( 0.9, 1.08, ghGrime );${teamPalette}\x60).replace("#include <roughnessmap_fragment>"`],
  ['vAux.w );\x60)},o.customProgramCacheKey=()=>"gh-operator-5"',
    'vAux.w );\n        #if !defined( GH_FP ) && defined( GH_OPPONENT )\n          reflectedLight.indirectDiffuse += ghTeamCloth * ghTeamMask * vAux.w * 0.17;\n        #endif\x60)},o.customProgramCacheKey=()=>"gh-operator-5"'],
  ['e.userData.rim=Kk,e.userData.fill=qk,Vk[o]=Wk(e)', 'e.userData.rim=Kk,e.userData.fill=qk,e.defines={...e.defines,GH_OPPONENT:o===1?1:0},Vk[o]=Wk(e)'],
  ['o.customProgramCacheKey=()=>"gh-operator-5"', 'o.customProgramCacheKey=()=>"gh-operator-6"'],
  ['u.value.multiplyScalar(.32)', 'u.value.multiplyScalar(.67)'],
  ['Kk={value:new me(.05,.064,.078,2.8)}', 'Kk={value:new me(.08,.098,.12,2.8)}'],
  ['else if(p0>60)continue;if(Rr.project(r)', 'else{if(p0>60||!e.world.clear(r.position,Rr.set(e0.pos.x,e0.pos.y+Math.max(.32,e0.e.h-.07),e0.pos.z)))continue;Rr.y=e0.pos.y+e0.e.h+.18}if(Rr.project(r)'],
  ['M0._n!==e0.name&&(M0._n=e0.name,M0.textContent=e0.name)', 'M0._n!==(t0?e0.name:"")&&(M0._n=t0?e0.name:"",M0.textContent=M0._n)'],
  ['let f0=t0?20:Math.round(Math.max(.35,.9-p0/70)*20)', 'let f0=t0?20:Math.round(Math.max(.72,1-p0/180)*20)'],
  ['u("x",16,-8,10,0,Ye,i.plaster,i.plaster,[{a0:-7.4,a1:-.6,y1:2.8},{a0:4,a1:5.1,y1:2.3,frame:i.walnut}])',
    '(()=>{const frame=i.walnut.clone();frame.name="gh-hotel-wood-frame";frame.onBeforeCompile=i.walnut.onBeforeCompile;frame.customProgramCacheKey=i.walnut.customProgramCacheKey.bind(i.walnut);u("x",16,-8,10,0,Ye,i.plaster,i.plaster,[{a0:-7.4,a1:-.6,y1:2.8},{a0:4,a1:5.1,y1:2.3,frame}])})()'],
];
const framePatches = [
  // Refresh secondary views less often. Keep the main render at the selected
  // scale and preserve enhanced antialiasing on the main target.
  ['high:{scale:1,samples:4,shadow:4096,bloom:!0,sharpen:.22,maxDpr:1.25,ao:!0,refl:.5',
    'high:{scale:1,samples:4,shadow:2048,shadowHz:20,reflectionHz:20,bloom:!0,sharpen:.22,maxDpr:1.25,ao:!1,refl:.35'],
  ['ultra:{scale:1,samples:4,shadow:4096,bloom:!0,sharpen:.15,maxDpr:2,ao:!0,refl:.75',
    'ultra:{scale:1,samples:4,shadow:4096,shadowHz:30,reflectionHz:30,bloom:!0,sharpen:.15,maxDpr:2,ao:!0,refl:.5'],
  ['(this.quality!=="medium"||!this._reflectAt||this.time-this._reflectAt>=1/30)',
    '(!this._reflectAt||this.time-this._reflectAt>=1/(this.q.reflectionHz||30))'],
  // Gameplay is driven by actual elapsed time. On displays such as 165 Hz a
  // 60 Hz schedule alternates numbers of skipped refreshes, even on fast GPUs.
  ['let ghInterval=1000/(document.hidden?5:Je.state==="playing"?60:Je.state==="paused"||Je.state==="over"?20:30);if(ghNow+.5<ghNextFrame)return;ghNextFrame=Math.max(ghNextFrame+ghInterval,ghNow+ghInterval*.2);',
    'if(!document.hidden&&Je.state==="playing"&&!globalThis.GHBoot?.policy.mobile){ghNextFrame=ghNow}else{let ghInterval=1000/(document.hidden?5:Je.state==="playing"?60:Je.state==="paused"||Je.state==="over"?20:30);if(ghNow+.5<ghNextFrame)return;ghNextFrame=Math.max(ghNextFrame+ghInterval,ghNow+ghInterval*.2)}'],
  ['high:"Full resolution, 4\\xD7 MSAA, ambient occlusion and 4K sun shadows. Recommended.",ultra:"High, plus sharper reflections, denser light shafts and up to 2\\xD7 pixel density on high-DPI displays."',
    'high:"高档特效：2K 阴影、地面反射和体积光束。阴影和反射每秒更新 20 次。",ultra:"极高特效：4K 阴影、环境光遮蔽和更高精度的反射。阴影和反射每秒更新 30 次。"'],
  ['512px阴影、5Hz刷新、保留重点照明；关闭MSAA、泛光、反射和光束/体积光。',
    '512px 阴影、每秒更新 5 次，保留重点照明。关闭泛光、反射和体积光。'],
  ['1024px阴影、10Hz刷新、保留重点照明；关闭MSAA、泛光、反射和光束/体积光。',
    '1024px 阴影、每秒更新 10 次，保留重点照明。关闭泛光、反射和体积光。'],
];
function applyPatches(source, edits) {
  for (const [before, after] of edits) {
    if (source.split(before).length !== 2) throw Error(`Expected one renderer patch match: ${before}`);
    source = source.replace(before, after);
  }
  return source;
}
const clarity = original.includes(marker) ? original : marker + '\n' + applyPatches(original, patches);
const source = frameMarker + '\n' + applyPatches(clarity, framePatches);

// These changes do not affect the prebaked thumbnail, grip, or actor data.
const hash = value => createHash('sha256').update(value).digest('hex');
const previousHash = hash(original);
const nextHash = hash(source);
const updates = [];
for (const name of ['armoury.json', 'grips.json']) {
  const url = new URL(`assets/${name}`, root);
  const pack = JSON.parse(await fs.readFile(url, 'utf8'));
  if (pack.source !== previousHash) throw Error(`Prebaked ${name} does not match the input renderer.`);
  pack.source = nextHash;
  updates.push([url, JSON.stringify(pack)]);
}
const operatorURL = new URL('assets/operators.bin', root);
const operators = await fs.readFile(operatorURL);
decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previousHash);
const len = operators.readUInt32LE(0);
const header = JSON.parse(operators.subarray(8, 8 + len));
header.source = nextHash;
const packed = Buffer.from(JSON.stringify(header));
if (packed.length !== len) throw Error('Operator header changed size.');
packed.copy(operators, 8);
updates.push([operatorURL, operators], [target, source]);
for (const [url, data] of updates) await fs.writeFile(url, data);
console.log('Applied graphics clarity and frame pacing patches.');
