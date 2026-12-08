import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adaptWeaponBalance, marker } from './adapt-weapon-balance.mjs';

test('Weapon balance v1 is applied, idempotent, and enforces balanced TTK/range hierarchy', () => {
  const source = fs.readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
  assert.ok(source.includes(marker));
  assert.equal(adaptWeaponBalance(source), source);

  const yaStart = source.indexOf('Ya={ar:');
  const yaEnd = source.indexOf('};', source.indexOf('Ya.mk14=')) + 2;
  const Ya = new Function(`let ${source.slice(yaStart, yaEnd)} return Ya;`)();

  const dmgAt = (w, d) => {
    let t = Math.max(0, Math.min(1, (d - w.range[0]) / (w.range[1] - w.range[0])));
    t = t * t * (3 - 2 * t);
    return (w.dmg[0] + (w.dmg[1] - w.dmg[0]) * t) * w.pellets;
  };
  const ttk = (w, d) => (Math.ceil(100 / dmgAt(w, d)) - 1) * (60000 / w.rpm);

  // 1. No semi-auto DMR 1-shot full HP headshot or sub-200ms 2-shot body spam
  assert.ok(Ya.mk14.dmg[0] * Ya.mk14.head < 100, 'Mk 14 must not 1-tap full-HP headshot');
  assert.ok(Ya.mk14.dmg[0] * Ya.mk14.head + Ya.mk14.dmg[0] >= 100, 'Mk 14 must 2-tap on 1HS+1Body close');
  assert.ok(Ya.mk14.dmg[1] * Ya.mk14.head + Ya.mk14.dmg[1] >= 100, 'Mk 14 must 2-tap on 1HS+1Body at long range');
  assert.equal(Math.ceil(100 / Ya.mk14.dmg[0]), 3, 'Mk 14 body STK should be 3');

  // 2. RPK LMG is viable 4-shot close-mid (not 5-shot 400ms)
  assert.equal(Math.ceil(100 / dmgAt(Ya.rpk, 20)), 4, 'RPK must be 4-shot at 20m');
  assert.ok(Ya.rpk.ads <= 0.12, 'RPK ADS spread must be tight enough for lane holding');

  // 3. CQB hierarchy: Vector fastest close, Vesper beats ARs close, ARs beat SMGs past 25m
  assert.ok(ttk(Ya.vector, 8) < ttk(Ya.smg, 8), 'Vector must beat Vesper at 8m');
  assert.ok(ttk(Ya.smg, 10) < ttk(Ya.ar, 10), 'Vesper must beat KR-7 at 10m');
  assert.ok(ttk(Ya.ar, 30) < ttk(Ya.smg, 30), 'KR-7 must beat Vesper at 30m');
  assert.ok(ttk(Ya.acr, 40) < ttk(Ya.ar, 40), 'ACR 6.8 must hold 4-shot longer than KR-7 at 40m');
  assert.ok(ttk(Ya.acr, 30) < ttk(Ya.vector, 30), 'ACR 6.8 must beat Vector at 30m');

  // 4. SCAR-H loses 3-shot kill at long range (40m+) and does not 2-tap on 1HS+1Body
  assert.equal(Math.ceil(100 / dmgAt(Ya.scar, 15)), 3, 'SCAR-H is 3-shot inside mid-range');
  assert.equal(Math.ceil(100 / dmgAt(Ya.scar, 40)), 4, 'SCAR-H drops to 4-shot at 40m');
  assert.ok(Ya.scar.dmg[0] * Ya.scar.head + Ya.scar.dmg[0] < 100, 'SCAR-H must not 2-tap full-auto on 1HS+1Body');

  // 5. Realistic falloff windows (non-M200 falloffEnd <= 75m so Gunsmith range bars differentiate cleanly)
  for (const id of ['ar', 'smg', 'shotgun', 'pistol', 'rpk', 'acr', 'vector', 'scar', 'mk14']) {
    assert.ok(Ya[id].range[1] <= 75, `${id} falloffEnd (${Ya[id].range[1]}) should be <= 75m`);
  }
});
