// Export the native bot's data and execute its unchanged aiming block to make
// reference trajectories for the Go port. Does not patch the renderer.
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
const root = new URL("../", import.meta.url);
const source = fs.readFileSync(new URL("dist/game.js", root), "utf8");
const hash = createHash("sha256").update(source).digest("hex");
function literal(pattern) {
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error(`Expected one native data table: ${pattern}`);
  return vm.runInNewContext(`(${matches[0][1]})`, Object.create(null), { timeout: 1000 });
}
const weaponTables = [...source.matchAll(/var Ya=(\{.*?\});(?:Ya\.m200=(\{.*?\});)?(?:Ya\.rpk=(\{.*?\});)?var rZ=new Set/g)];
if (weaponTables.length !== 1) throw Error("Expected one native weapon table");
const weapons = vm.runInNewContext(`(${weaponTables[0][1]})`, Object.create(null), { timeout: 1000 });
if (weaponTables[0][2]) weapons.m200 = vm.runInNewContext(`(${weaponTables[0][2]})`, Object.create(null), { timeout: 1000 });
if (weaponTables[0][3]) weapons.rpk = vm.runInNewContext(`(${weaponTables[0][3]})`, Object.create(null), { timeout: 1000 });
const difficulties = literal(/Ag=(\{.*?\}),_s=/g);
const defaultDifficulty = [...source.matchAll(/difficulty:"([a-z]+)",primary:/g)];
if (defaultDifficulty.length !== 1) throw Error("Missing native default difficulty");
const profiles = { schema: 1, source: hash, defaultDifficulty: defaultDifficulty[0][1], difficulties,
  weapons: Object.fromEntries(Object.entries(weapons).map(([id, w]) => [id,
    Object.fromEntries(["id", "auto", "rpm", "dmg", "range", "head", "mag", "pellets", "hip"].map(key => [key, w[key]]))])),
};
fs.writeFileSync(new URL("internal/game/bot_profiles.json", root), JSON.stringify(profiles, null, 2) + "\n");
const begin = "let O=!1;if(u){this.seen+=t";
if (source.split(begin).length !== 2) throw Error("Missing unique native aim block");
const start = source.indexOf(begin), end = source.indexOf("else A>.6", start);
if (end < 0) throw Error("Missing native aim block end");
const block = source.slice(start, end);
const cases = [];
for (const [name, difficulty, x, z, speed, height, airborne] of [
  ["regular-front", "regular", 0, -20, 0, 1.8, false],
  ["regular-side-moving", "regular", 20, 0, 6.9, 1.8, false],
  ["regular-crouch", "regular", 4, -12, 2.4, 1.2, false],
  ["regular-airborne", "regular", 4, -25, 6.9, 1.8, true],
  ["recruit-front", "recruit", 0, -20, 0, 1.8, false],
  ["veteran-front", "veteran", 0, -20, 0, 1.8, false],
]) {
  const initial = { skill: 1.05, seed: 4.61, aimErrX: 1.2, aimErrY: -.8, aimYaw: -.8, aimPitch: .2, yaw: -.7, hearT: -99 };
  const target = { x, z, speed, height, airborne };
  const sandbox = { Math };
  const step = vm.runInNewContext(`
    const ju={set(x,y,z){this.x=x;this.y=y;this.z=z},distanceTo(v){return Math.hypot(this.x-v.x,this.y-v.y,this.z-v.z)}};
    const E1=(a,b)=>{let d=(b-a)%(2*Math.PI);if(d>Math.PI)d-=2*Math.PI;else if(d< -Math.PI)d+=2*Math.PI;return d};
    const Ee=(a,b,k,dt)=>a+(b-a)*(1-Math.exp(-k*dt)),Fm=(a,b,k,dt)=>a+E1(a,b)*(1-Math.exp(-k*dt));
    const at=(a,b)=>(a+b)/2;
    (function(t,h,u,c){${block};return O})`, sandbox, { timeout: 1000 });
  const bot = { ...initial, aimErr: { x: initial.aimErrX, y: initial.aimErrY }, seen: 0, settle: 0,
    eye: { x: 0, y: 1.6, z: 0 }, def: { auto: true }, burst: 5, burstCool: 0, reload: 0, cool: 0, _shoot() {} };
  const nativeTarget = { isPlayer: true, pos: { x, y: 0, z }, vel: { x: speed, z: 0 }, e: { h: height, onGround: !airborne } };
  const frames = [];
  for (let frame = 1; frame <= 120; frame++) {
    const now = 10 + frame / 60, fire = step.call(bot, 1 / 60, difficulties[difficulty], nativeTarget, now);
    frames.push({ now, seen: bot.seen, settle: bot.settle, aimYaw: bot.aimYaw, aimPitch: bot.aimPitch, yaw: bot.yaw, fire });
  }
  cases.push({ name, difficulty, initial, target, frames });
}
fs.mkdirSync(new URL("internal/game/testdata/", root), { recursive: true });
fs.writeFileSync(new URL("internal/game/testdata/native-bot-aim.json", root), JSON.stringify({ source: hash, cases }) + "\n");
console.log("Exported native difficulty/weapon data and six original aiming trajectories.");
