// Replay the native minimap fix when replacing the distributed game bundle.
// Actor array slots can change allegiance between rooms, teams and game modes.
import fs from "node:fs";
const path = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(path, "utf8");
const marker = "/* golden-hour-minimap-v1 */";
if (source.includes(marker)) {
  console.log("Minimap lifecycle fix already applied.");
  process.exit(0);
}
const patches = [
  [
    '_blip(t,e){let s=document.createElement("div");',
    '_blip(t,e){let ghBlip=this.blips[t];if(ghBlip){if(ghBlip.friendly===e)return ghBlip;ghBlip.anim&&ghBlip.anim.cancel();ghBlip.ring&&ghBlip.ring.cancel();ghBlip.el.remove()}let s=document.createElement("div");',
  ],
  ["v=this.blips[x]||this._blip(x,b)", "v=this._blip(x,b)"],
];
for (const [before, after] of patches) {
  if (source.split(before).length !== 2)
    throw Error(`Expected one match: ${before}`);
  source = source.replace(before, after);
}
fs.writeFileSync(path, marker + "\n" + source);
console.log("Applied native minimap allegiance lifecycle fix.");
