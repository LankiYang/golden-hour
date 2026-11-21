// Render-only changes to the distributed bundle. Fail if upstream moves a
// hook; the native scene, cameras, simulation and effect shaders are retained.
import fs from "node:fs";

const file = new URL("../dist/game.js", import.meta.url);
const marker = "/* golden-hour-frame-cost-v1 */";
let source = fs.readFileSync(file, "utf8");
if (source.includes(marker)) {
  console.log("Frame cost adaptation already applied.");
  process.exit(0);
}
const patches = [
  // Don't update explicitly hidden map roots. Ordinary invisible objects,
  // world-space queries, and the context-recovery capture keep their behavior.
  [
    "let e=this.children;for(let s=0,n=e.length;s<n;s++)e[s].updateMatrixWorld(t)",
    "let e=this.children,ghHidden=this.ghHiddenMapRoots;if(!ghHidden){for(let s=0,n=e.length;s<n;s++)e[s].updateMatrixWorld(t)}else for(let s=0,n=e.length;s<n;s++){let ghChild=e[s];(ghChild.visible||!ghHidden.has(ghChild))&&ghChild.updateMatrixWorld(t)}",
  ],
  // Layer 2/3 contains only the two instanced particles owned by FX. The
  // world pass already updated them. Keep the original scene/target so fog
  // and the original render state are used without reparenting anything.
  [
    "this.render=function(g0,G0){if(G0!==void 0",
    "this.render=function(g0,G0,ghEffect){if(G0!==void 0",
  ],
  [
    "if(g0.matrixWorldAutoUpdate===!0&&g0.updateMatrixWorld(),G0.parent",
    "if(!ghEffect&&g0.matrixWorldAutoUpdate===!0&&g0.updateMatrixWorld(),G0.parent",
  ],
  ["E0(g0,G0,0,y.sortObjects),x.finish()", "E0(ghEffect||g0,G0,0,y.sortObjects),x.finish()"],
  [
    "(i.distort.drawn>0||!this._warm)",
    "(i.distort.geo.instanceCount>0||!this._warm)",
  ],
  [
    "r.layers.set(3),t.render(l,r),r.layers.mask=d,p=!0",
    "r.layers.set(3),t.render(l,r,i.distort.mesh),r.layers.mask=d,p=!0",
  ],
  [
    "r.layers.set(2),t.render(l,r),r.layers.mask=d,t.setClearColor(NM,u)",
    "(l.background||i.p.mesh.visible&&i.p.geo.instanceCount>0)&&(r.layers.set(2),t.render(l,r,i.p.mesh),r.layers.mask=d),t.setClearColor(NM,u)",
  ],
  [
    "render(t){this.time+=t,this.uniforms.uTime.value=this.time;let e=this.renderer,s=this.fx;",
    "render(t){this.time+=t,this.uniforms.uTime.value=this.time,this.mapFrame?.();let e=this.renderer,s=this.fx;",
  ],
  // Exposure changes slowly. In Low, reuse the last result between samples
  // and adapt over the elapsed time. Camera cuts still reset immediately.
  [
    "this.w=2,this.h=2,this.reset=!0}get texture()",
    "this.w=2,this.h=2,this.reset=!0,this.ghMeterDt=0}get texture()",
  ],
  [
    "render(t,e,s,n){let i=this.down.uniforms,a=this.gfx.exposure,r=this.adapt.uniforms;",
    "render(t,e,s,n){this.ghMeterDt+=n;if(this.gfx.quality===\"low\"&&!this.reset&&this.ghMeterDt<1/30-.001)return;n=this.ghMeterDt,this.ghMeterDt=0;let i=this.down.uniforms,a=this.gfx.exposure,r=this.adapt.uniforms;",
  ],
];
for (const [before, after] of patches) {
  if (source.split(before).length !== 2) throw Error(`Expected one frame cost match: ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(file, marker + "\n" + source);
console.log(`Applied ${patches.length} guarded frame cost patches.`);
