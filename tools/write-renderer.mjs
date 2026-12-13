import fs from 'node:fs';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url);

// Only for runtime changes that leave the baked assets and fixtures valid.
export function writeRenderer(file, original, source) {
  const hash = data => createHash('sha256').update(data).digest('hex');
  const previous = hash(original), next = hash(source);
  // Only the renderer fingerprint changes. Preserve every payload byte.
  const updates = ['assets/armoury.json','assets/grips.json','assets/operators.bin','assets/startup-pack.bin',
    'internal/game/bot_profiles.json','internal/game/testdata/native-bot-aim.json'].map(name => {
    const url = new URL(name, root), data = fs.readFileSync(url);
    const offset = data.indexOf(previous);
    if (offset < 0 || offset !== data.lastIndexOf(previous)) throw Error('Invalid source hash in ' + name);
    data.write(next, offset, 'ascii');
    return [url, data];
  });
  for (const [url, data] of updates) fs.writeFileSync(url, data);
  fs.writeFileSync(file, source);
}
