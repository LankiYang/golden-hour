import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { observeSettingsBoot, settingsResource, settingsURL } from './network-settings.mjs';

test('network settings keeps the legacy lobby by default and can start the independent lobby', () => {
  assert.equal(settingsURL(), 'http://127.0.0.1:18095/?online=engine&transport=webrtc');
  assert.equal(settingsURL(true), 'http://127.0.0.1:18095/?runtime=engine&transport=webrtc');
  for (const engine of [false, true]) {
    const resource = path => settingsResource(new URL(path, settingsURL(engine)), engine);
    for (const path of ['/dist/game.js', '/rev/17/dist%2Fgame%2Ejs?v=6', '/rev/17/client/bootstrap.js'])
      assert.equal(resource(path), engine ? 'blocked' : 'allow');
    assert.equal(resource('/rev/17/client/boot-engine.js'), engine ? 'boot' : 'allow');
    assert.equal(resource('/rev/17/client/webgl-context.js?v=3'), 'context');
    assert.equal(resource('/client/online-game.js'), 'allow');
    assert.equal(resource('https://example.invalid/client/boot-engine.js'), 'blocked');
  }
});

test('independent settings fixture observes one existing boot and rejects ambiguous entry points', async () => {
  const source = await readFile(new URL('../../client/boot-engine.js', import.meta.url), 'utf8');
  const observed = observeSettingsBoot(source);
  assert.equal(observed.replace('window.qa.runtime = ', ''), source);
  assert.match(observed, /window\.qa\.runtime = await bootEngine\(\);/);
  assert.throws(() => observeSettingsBoot(''), /single call/);
  assert.throws(() => observeSettingsBoot(source + source), /single call/);
});
