import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const client = name => new URL('../client/' + name + '.js', import.meta.url).href;
const rules = ['rank-progress', 'combat-progress', 'camo-catalog', 'weapon-challenges'].map(client);
const code = url => readFileSync(new URL(url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');

test('the native adapter loads progression rules independent of the renderer, accounts and saves', async t => {
  // Follow actual ESM imports and re-exports, including those of the shared catalogs.
  const allowed = new Set([...rules, client('weapon-catalog')]);
  const seen = new Set();
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      if (allowed.has(context.parentURL)) {
        assert.ok(allowed.has(result.url), `${context.parentURL} imports ${specifier}`);
      }
      seen.add(result.url);
      return result;
    },
  });
  t.after(() => hooks.deregister());
  await import('../client/native-progress.js');
  for (const url of rules) assert.ok(seen.has(url), 'Adapter missing ' + url);
});

test('progression rules cannot reach browser globals or install the challenge UI', () => {
  for (const url of rules) {
    const source = code(url);
    assert.doesNotMatch(source, /\b(?:window|globalThis|global|self|document|HTMLElement|navigator|location|process)\b/, url);
    assert.doesNotMatch(source, /\b(?:localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest|WebSocket|Worker)\b/, url);
    assert.doesNotMatch(source, /\bimport\s*\(|\bdist\/|\b(?:installWeaponChallenges|installRPKChallenges|progressBridge|bridge|account|persist)\b/, url);
  }
});

test('even fallback paths in the native adapter cannot delegate awards to the renderer', () => {
  assert.doesNotMatch(code(client('native-progress')), /\b(?:bridge|progressBridge)[\s?.\["'`]+(?:recordKill|awardMatch|rank)\b/);
});
