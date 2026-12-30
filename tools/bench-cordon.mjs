import { chromium } from '../../cordon-local/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [, , port = '19081', tag = 'sample', policy] = process.argv;
const b = await chromium.launch({
  executablePath: existsSync(chrome) ? chrome : undefined,
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const p = await b.newPage({ viewport: { width: 800, height: 500 } });
  p.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(-1300));
  });
  await p.route('**/bench', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<body style="margin:0"></body>' }),
  );
  await p.route('**/three.*.js', (route) =>
    route.fulfill({
      path: 'node_modules/three/build/' + route.request().url().split('/').pop(),
      contentType: 'text/javascript',
    }),
  );
  await p.route('**/client/modes/zombies.js', async (r) => {
    let res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()) + '\nexport {loadRigs, createActors};' });
  });
  await p.goto('http://127.0.0.1:' + port + '/bench');
  await p.evaluate(async (mobile) => {
    const T = await import('/three.module.js');
    (await import('/client/three-runtime.js')).bindThree(T);
    const { loadRigs, createActors } = await import('/client/modes/zombies.js');
    const assets = await loadRigs(
      { mapData: { sceneAsset: 'assets/maps/cordon-halsey/1/scene.glb', mapId: 'cordon-halsey' } },
      mobile,
    );
    const scene = new T.Scene(),
      camera = new T.PerspectiveCamera(48, 1.6, 0.02, 150),
      r = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setSize(800, 500);
    document.body.appendChild(r.domElement);
    scene.background = new T.Color(0x34404c);
    const light = new T.DirectionalLight(0xffedd7, 2.5);
    light.position.set(-4, 6, 5);
    scene.add(light, new T.HemisphereLight(0xddeaff, 0x756961, 1.6));
    const gfx = { scene, camera, quality: mobile ? 'low' : 'high', renderer: r };
    const e = { runtime: { policy: { mobile } }, ctx: { gfx }, lastSnapshot: { phase: 'live', tick: 0, zombies: [] } };
    const actors = createActors(e, assets);
    window.run = async (count) => {
      actors.reset();
      camera.position.set(0, count === 1 ? 1.48 : 1.2, 0);
      camera.updateMatrixWorld();
      e.lastSnapshot.zombies = Array.from({ length: count }, (_, i) => ({
        kind: i % 3,
        id: i + 1,
        x: count === 1 ? 0 : ((i % 5) - 2) * 1.1,
        y: 0,
        z: count === 1 ? -0.84 : -4 - 4 * Math.floor(i / 5),
        yaw: Math.PI,
      }));
      let times = [],
        cpu = [];
      for (let i = 0; i < 45; i++) {
        await new Promise(requestAnimationFrame);
        let start = performance.now();
        e.lastSnapshot.tick++;
        actors.update(1 / 60);
        let mid = performance.now();
        r.render(scene, camera);
        const gl = r.getContext();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        if (i >= 10) {
          times.push(performance.now() - start);
          cpu.push(mid - start);
        }
      }
      const median = (a) => a.sort((a, b) => a - b)[Math.floor(a.length / 2)];
      return {
        count,
        ms: median(times),
        cpu: median(cpu),
        calls: r.info.render.calls,
        tri: r.info.render.triangles,
      };
    };
  }, policy === 'mobile');
  for (const n of [1, 15, 22]) {
    console.log(await p.evaluate((n) => run(n), n));
    await p.screenshot({ path: '.local/cordon/' + tag + n + '.png' });
  }
} finally {
  await b.close();
}
