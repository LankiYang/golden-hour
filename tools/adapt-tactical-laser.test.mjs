import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);

test('tactical laser keeps a compact angular dot on nearby walls', () => {
  const renderer = fs.readFileSync(new URL('dist/game.js', root), 'utf8');
  assert.match(renderer, /golden-hour-tactical-laser-v1/);
  assert.ok(renderer.includes('Math.min(.012+B0*.0016,B0*.008)'));
  assert.ok(!renderer.includes('let ot=.012+B0*.0016;this.laserDot.scale'));

  const scale = distance => Math.min(.012 + distance * .0016, distance * .008);
  assert.equal(scale(.1) / .1, .008);
  assert.equal(scale(.5) / .5, .008);
  assert.equal(scale(2), .0152);
  assert.equal(scale(10), .028);
});

test('tactical laser patch updates every renderer-linked startup asset', () => {
  const renderer = fs.readFileSync(new URL('dist/game.js', root));
  const source = createHash('sha256').update(renderer).digest('hex');
  for (const name of ['armoury.json', 'grips.json'])
    assert.equal(JSON.parse(fs.readFileSync(new URL('assets/' + name, root))).source, source, name);
  const operators = fs.readFileSync(new URL('assets/operators.bin', root));
  const length = operators.readUInt32LE(0);
  assert.equal(JSON.parse(operators.subarray(8, 8 + length)).source, source, 'operators.bin');
  for (const name of ['internal/game/bot_profiles.json', 'internal/game/testdata/native-bot-aim.json'])
    assert.equal(JSON.parse(fs.readFileSync(new URL(name, root))).source, source, name);
});
