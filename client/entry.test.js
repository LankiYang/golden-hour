import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { selectRuntime } from './entry.js';

test('a dual build uses the new home automatically only on a loopback development server', () => {
  for (const host of ['localhost', '[::1]', '127.0.0.1']) {
    const page = new URL('http://' + host + ':19081/');
    assert.equal(selectRuntime(page), 'legacy');
    assert.equal(selectRuntime(page, { localDev: '1' }), 'engine');
    page.search = 'runtime=engine';
    assert.equal(selectRuntime(page), 'engine');
    for (const query of ['runtime=legacy', 'online=engine', 'training=native', 'actors']) {
      page.search = query;
      assert.equal(selectRuntime(page, { localDev: '1' }), 'legacy', query);
    }
  }
  for (const host of ['game.invalid', '127.0.0.1.example', 'localhost.example']) {
    const page = new URL('https://' + host + '/?runtime=engine&localDev=1');
    assert.equal(selectRuntime(page, { localDev: '1' }), 'legacy');
  }
});

test('legacy tooling stays available in dual builds, independent packages never fall back', () => {
  const page = new URL('http://localhost:19081/');
  for (const arg of ['autostart', 'bench', 'bake']) {
    page.search = '?runtime=engine&' + arg;
    assert.equal(selectRuntime(page, { localDev: '1' }), 'legacy');
    assert.equal(selectRuntime(page, { runtime: 'engine' }), 'engine');
  }
  assert.equal(selectRuntime(new URL('https://game.invalid/?runtime=legacy'), { runtime: 'engine' }), 'engine');
});

test('the original menu starts behind one entry without unconditional legacy downloads', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<title>随时随地COD/);
  assert.equal(html.match(/src="\.\/client\/entry\.js"/g)?.length, 1);
  assert.doesNotMatch(html, /dist\/game\.js|client\/bootstrap\.js/);
  assert.equal(html.match(/id="ui"/g)?.length, 1);
  assert.equal(html.match(/id="c"/g)?.length, 1);
});
