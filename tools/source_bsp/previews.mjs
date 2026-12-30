// Render lobby thumbnails from the actual GLBs with the client loader and local WebGL.
// Uses the same optional Playwright/Chromium paths as tools/qa-local.
import fs from 'node:fs/promises';
import path from 'node:path';
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(import.meta.dirname, '../..');
// The optional comparison uses one warmed renderer and alternates render
// order. It never writes thumbnails or changes any production settings.
const compare = process.argv[2] === '--compare';
if (compare && !process.argv[3]) throw Error('Supply the previous project root after --compare');
const cameras = {
  killhouse: [[0, 13.9, -38.9], [0, -2, -5], 75],
  rust: [[-18.2, 2.13, 21.85], [-7, 1.5, 17.35], 61],
  favela: [[-43.146, 5.886, 38.575], [-32.985, 4.12, 21.439], 64.845],
  crash: [[-18, 8, 3], [-5, 5.8, -3], 60],
};
const browser = await chromium.launch({ executablePath: process.env.GH_CHROME_PATH, args: ['--enable-unsafe-swiftshader'] });

async function preview(id) {
  const dirs = (compare ? [path.resolve(process.argv[3]), root] : [root])
    .map(base => path.join(base, 'assets/maps', id, '1'));
  const environments = await Promise.all(dirs.map(async dir =>
    JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'))).environment));
  const page = await browser.newPage();
  await page.route('**/*', async route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (!file) return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    const dir = dirs.find((_, index) => file === index + '.glb');
    if (dir) return route.fulfill({ path: path.join(dir, 'scene.glb'), contentType: 'model/gltf-binary' });
    if (!/^(node_modules\/three\/build\/three\.(core|module)|client\/three-runtime|client\/vendor\/[a-z-]+)\.js$/.test(file)) return route.abort();
    return route.fulfill({ path: path.join(root, file), contentType: 'text/javascript' });
  });
  await page.goto('http://localhost/');
  const result = await page.evaluate(async ({ environments, camera, compare }) => {
    const T = await import('/node_modules/three/build/three.module.js');
    (await import('/client/three-runtime.js')).bindThree(T);
    const { GLTFLoader } = await import('/client/vendor/gltf-loader.js');
    const { MeshoptDecoder } = await import('/client/vendor/meshopt-decoder.js');
    const renderer = new T.WebGLRenderer({ antialias: !compare });
    renderer.setSize(compare ? 640 : 960, compare ? 360 : 540);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = compare ? T.PCFShadowMap : T.PCFSoftShadowMap;
    const [position, target, fov] = camera;
    const view = new T.PerspectiveCamera(fov, 16 / 9, .05, 1000);
    view.position.set(...position);
    view.lookAt(...target);
    const scenes = [];
    for (const [index, environment] of environments.entries()) {
      const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/' + index + '.glb');
      const { ghLighting: lights, ghHemisphere: hemi } = scene.userData;
      scene.add(new T.HemisphereLight(new T.Color(...hemi.sky), new T.Color(...hemi.ground), hemi.intensity));
      scene.fog = new T.FogExp2('#' + environment.fogColor, environment.fogDensity);
      const sky = scene.getObjectByName(lights.sky);
      const sun = scene.getObjectByName(lights.sun);
      Object.assign(sun.shadow.camera, sun.userData.ghLight.shadowCamera);
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.mapSize.setScalar(compare ? 1024 : 2048);
      Object.assign(sun.shadow, sun.userData.ghLight.shadow);
      scene.traverse(node => {
        Object.assign(node, node.userData.ghRender);
        if (node.material) Object.assign(node.material, node.material.userData.ghRender);
        const shader = node.userData.ghShader;
        if (shader) node.material = new T.ShaderMaterial({
          vertexShader: shader.vertex, fragmentShader: shader.fragment,
          uniforms: Object.fromEntries(Object.entries(shader.uniforms).map(([k, value]) => [k, { value }])),
          transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide,
        });
      });
      const panorama = sky.material.map.clone();
      panorama.mapping = T.EquirectangularReflectionMapping;
      scene.environment = panorama;
      scene.environmentIntensity = lights.environmentIntensity;
      sky.position.copy(view.position);
      scenes.push(scene);
    }
    if (!compare) {
      renderer.render(scenes[0], view);
      return renderer.domElement.toDataURL('image/webp', .91).split(',')[1];
    }

    // Force completion so asynchronous GPU submissions are not mistaken for
    // finished frames. Counts include the shadow pass. No game logic or HUD.
    const gl = renderer.getContext(), pixel = new Uint8Array(4);
    renderer.info.autoReset = false;
    const samples = [[], []], counters = [];
    for (let round = -4; round < 24; round++) {
      for (const i of round % 2 ? [1, 0] : [0, 1]) {
        renderer.info.reset();
        const start = performance.now();
        renderer.render(scenes[i], view);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (round < 0) continue;
        samples[i].push(performance.now() - start);
        const { calls, triangles } = renderer.info.render;
        counters[i] = { calls, triangles };
      }
    }
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('WebGL measurement failed');
    return samples.map((times, i) => {
      times.sort((a, b) => a - b);
      return { ...counters[i], frames: times.length, medianMs: (times[11] + times[12]) / 2,
        meanMs: times.reduce((sum, v) => sum + v, 0) / times.length };
    });
  }, { environments, camera: cameras[id], compare });
  if (compare) {
    const [before, after] = result;
    console.log(JSON.stringify({ id, before, after }));
    if (after.calls > before.calls || after.triangles > before.triangles || !after.triangles)
      throw Error('Draw budget failed for ' + id);
  } else {
    await fs.writeFile(path.join(root, 'client/maps/previews', id + '.webp'), Buffer.from(result, 'base64'));
  }
  await page.close();
}
try {
  const ids = process.argv.slice(compare ? 4 : 2);
  for (const id of ids.length ? ids : Object.keys(cameras)) {
    if (!Object.hasOwn(cameras, id)) throw Error('Unknown BSP map: ' + id);
    await preview(id);
  }
} finally {
  await browser.close();
}
