// Keep the physical-to-action bridge reproducible in the shipped prototype.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { decodeOperators } from "../client/startup-geometry.js";
const file = new URL("../dist/game.js", import.meta.url);
let source = fs.readFileSync(file, "utf8");
const marker = "/* golden-hour-key-bindings-v1 */";
const original = source;
const patches = [
  [
    'let e=i=>{if(!this.acceptKeyboard?.(i)||i.repeat)return;this.keys.add(i.code),this.down.add(i.code)},s=i=>{this.keys.delete(i.code),this.acceptKeyboard?.(i)&&this.up.add(i.code)};',
    'let e=i=>{if(this.handleKeyboard){this.handleKeyboard(i,!0);return}if(!this.acceptKeyboard?.(i)||i.repeat)return;this.keys.add(i.code),this.down.add(i.code)},s=i=>{if(this.handleKeyboard){this.handleKeyboard(i,!1);return}this.keys.delete(i.code),this.acceptKeyboard?.(i)&&this.up.add(i.code)};',
  ],
  [
    'this.locked&&(this.keys.add(n(i.button)),this.down.add(n(i.button)),i.preventDefault())',
    'this.locked&&(this.handleMouse?this.handleMouse(i,!0):(this.keys.add(n(i.button)),this.down.add(n(i.button))),i.preventDefault())',
  ],
  [
    'this.keys.delete(n(i.button)),this.up.add(n(i.button)),this.locked&&i.button>=3&&i.preventDefault()',
    '(this.handleMouse?this.handleMouse(i,!1):(this.keys.delete(n(i.button)),this.up.add(n(i.button)))),this.locked&&i.button>=3&&i.preventDefault()',
  ],
  [
    'this.locked&&(this.wheel+=Math.sign(i.deltaY))',
    'this.locked&&(this.handleWheel?this.handleWheel(i):this.wheel+=Math.sign(i.deltaY))',
  ],
  [
    'endFrame(){globalThis.GHTouch?.update();this.down.clear()',
    'endFrame(){globalThis.GHTouch?.update();this.finishBindings?.();this.down.clear()',
  ],
  [
    '"<kbd>R</kbd>RELOAD"',
    '"<kbd>"+(globalThis.GHInput?.keyBindings?.label("reload")||"R")+"</kbd>RELOAD"',
  ],
];
const previousHash = createHash("sha256").update(source).digest("hex");
for (const [before, after] of patches) {
  if (source.split(before).length === 2) source = source.replace(before, after);
  else if (source.split(after).length !== 2) throw Error('Expected one key binding bridge match: ' + before);
}
if (!source.includes(marker)) source = marker + "\n" + source;
if (source === original) {
  console.log("Custom key bindings bridge already applied.");
  process.exit(0);
}
const nextHash = createHash("sha256").update(source).digest("hex");
// This bridge changes input only. Validate the old source contract, then rekey
// the identical prebaked pixels/geometry so startup never falls back to baking.
const updates = [];
for (const name of ["armoury.json", "grips.json"]) {
  const url = new URL("../assets/" + name, import.meta.url);
  const pack = JSON.parse(fs.readFileSync(url, "utf8"));
  if (pack.source !== previousHash) throw Error("Obsolete startup pack: " + name);
  pack.source = nextHash;
  updates.push([url, JSON.stringify(pack)]);
}
const operatorURL = new URL("../assets/operators.bin", import.meta.url);
const operators = fs.readFileSync(operatorURL);
decodeOperators(operators.buffer.slice(operators.byteOffset, operators.byteOffset + operators.length), previousHash);
const length = operators.readUInt32LE(0), header = JSON.parse(operators.subarray(8, 8 + length));
header.source = nextHash;
const bytes = Buffer.from(JSON.stringify(header));
if (bytes.length !== length) throw Error("Operator header changed size");
bytes.copy(operators, 8);
updates.push([operatorURL, operators], [file, source]);
for (const [url, data] of updates) fs.writeFileSync(url, data);
console.log('Applied ' + patches.length + ' guarded custom key binding patches.');
