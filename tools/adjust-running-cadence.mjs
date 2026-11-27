import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runningStepRate } from "../client/locomotion.js";

const MARKER = "/* golden-hour-running-cadence-v1 */";

export function adjustRunningCadence(source) {
  if (source.includes(MARKER)) return source;

  function replaceUnique(before, after) {
    const start = source.indexOf(before);
    if (start < 0 || source.lastIndexOf(before) !== start)
      throw new Error("Could not locate the running cadence code in this renderer build.");
    source = source.slice(0, start) + after + source.slice(start + before.length);
  }

  replaceUnique("function eZ(){", `${MARKER}\n${runningStepRate.toString()}\nfunction eZ(){`);
  replaceUnique(
    'this.stance==="prone"?1.5:1.75+.27*this.speed',
    'this.stance==="prone"?1.5:runningStepRate(this.speed,this.sprinting,this.stance==="stand")',
  );
  replaceUnique("k?(1.75+.27*h.speed)*.5:0", "k?runningStepRate(h.speed,h.sprinting,h.stance===\"stand\")*.5:0");

  // Preserve how far the body travels while a foot is planted.
  replaceUnique(
    "l*=1+.26*n+.45*i,a.duty=r,a.f=l,a.Lc=t*r/l,a.dsw=t*(1-r)/l,a.rk=Fo(.53,.4,r)",
    `l*=1+.26*n+.45*i;
    const runWeight=(1-e)*Fo(2.2,4.9,t)*(1-.65*n)*(1-.5*i);
    const gaitRate=Ht(l,runningStepRate(t,s)*.5,runWeight);
    a.duty=r*gaitRate/l,a.f=gaitRate,a.Lc=t*r/l,a.dsw=t*(1-a.duty)/gaitRate,a.rk=Fo(.53,.4,r)`,
  );

  replaceUnique(
    'f.onGround&&A>1.5&&(this.stride+=A*t,this.stride>(p?1.05:.85)&&(this.stride=0,r.player.pos.distanceToSquared(this.pos)<24*24&&n.footstep(f.groundCol?f.groundCol.surf:"marble",this.pos,{run:p})));',
    'const ghRunningFootsteps=A>=2.2&&!x;if(ghRunningFootsteps)this.stride=0;else if(f.onGround&&A>1.5){this.stride+=A*t;if(this.stride>(p?1.05:.85)){this.stride=0;if(r.player.pos.distanceToSquared(this.pos)<24*24)n.footstep(f.groundCol?f.groundCol.surf:"marble",this.pos,{run:p});}}',
  );
  // Training bots use the character rig's ground contacts for running sounds.
  replaceUnique(
    "this.sprinting=H.sprint,this.char.update(t,H)}_maybeFrag",
    `this.sprinting=H.sprint;
    const feet=this.char.feet,left=feet[0].mode,right=feet[1].mode;
    this.char.update(t,H);
    if(f.onGround&&ghRunningFootsteps&&this.char.gaitOn&&
      ((left!==1&&feet[0].mode===1)||(right!==1&&feet[1].mode===1))&&
      r.player.pos.distanceToSquared(this.pos)<24*24)
      n.footstep(f.groundCol?f.groundCol.surf:"marble",this.pos,{run:p});
    }_maybeFrag`,
  );
  return source;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const bundle = fileURLToPath(new URL("../dist/game.js", import.meta.url));
  const before = readFileSync(bundle, "utf8");
  const after = adjustRunningCadence(before);
  if (before !== after) writeFileSync(bundle, after);
}
