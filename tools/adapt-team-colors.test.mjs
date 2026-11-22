import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);

test('native character assets and bot fixtures share the blue/red renderer build', () => {
  const renderer = fs.readFileSync(new URL('dist/game.js', root), 'utf8');
  const source = createHash('sha256').update(renderer).digest('hex');
  assert.match(renderer, /golden-hour-team-colors-v1/);
  assert.ok(renderer.includes('vec3 cloth = vec3(0.82, 0.07, 0.06);'));
  assert.ok(renderer.includes('vec3 cloth = vec3(0.10, 0.42, 0.82);'));
  assert.ok(!renderer.includes('vec3 cloth = vec3(0.69, 0.38, 0.18);'));
  assert.equal(renderer.split('GH_OPPONENT:o===1?1:0').length, 2);
  for (const name of ['armoury.json', 'grips.json'])
    assert.equal(JSON.parse(fs.readFileSync(new URL('assets/' + name, root))).source, source, name);
  const operators = fs.readFileSync(new URL('assets/operators.bin', root));
  const length = operators.readUInt32LE(0);
  assert.equal(JSON.parse(operators.subarray(8, 8 + length)).source, source, 'operators.bin');
  for (const name of ['internal/game/bot_profiles.json', 'internal/game/testdata/native-bot-aim.json'])
    assert.equal(JSON.parse(fs.readFileSync(new URL(name, root))).source, source, name);
});
