import { configureRifleGrip } from './first-person-grip.js';
import { createSceneDisposer } from './maps/map-scene.js';
import { fetchAsset } from './packed-assets.js';
import { hydrateGrips } from './startup-geometry.js';
import { bindThree } from './three-runtime.js';
import { createViewArms } from './view-arms.js';

const carbine = {
  optic: 'reflex', muzzle: 'none', underbarrel: 'none', magazine: 'std', stock: 'std', camo: 'factory',
};

async function readAsset(path, type, signal, fetcher) {
  const response = await fetchAsset(new URL(path, import.meta.url), { credentials: 'omit', signal }, fetcher);
  if (!response.ok) throw Error(`武器资源加载失败 (${response.status}) ${path}`);
  return response[type]();
}

export async function createWeaponView({ THREE, id = 'ar', signal, fetcher, ...options }) {
  if (id !== 'ar') throw Error('没有对应的第一人称模型 ' + id);
  signal?.throwIfAborted();
  bindThree(THREE);
  const [{ GLTFLoader }, { MeshoptDecoder }, { mergeGeometries }, buffer, catalog] = await Promise.all([
    import('./vendor/gltf-loader.js'), import('./vendor/meshopt-decoder.js'),
    import('./vendor/buffer-geometry-utils.js'),
    readAsset('../assets/models/hotel-carbine.glb', 'arrayBuffer', signal, fetcher),
    readAsset('../assets/grips.json', 'json', signal, fetcher),
  ]);
  signal?.throwIfAborted();
  const model = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, '');
  let worldGun;
  try {
    signal?.throwIfAborted();
    worldGun = batchCarbine(THREE, model.scene, mergeGeometries);
    return createWeaponRig({ THREE, ...options, worldGun, grips: catalog.grips });
  } catch (error) {
    createSceneDisposer(worldGun || model)();
    throw error;
  }
}

// The six pieces share one PBR atlas. Keep the original magazine and
// trigger vertex sets as two byte weights. The same geometry can then be
// drawn once per actor, with a single motion uniform on the view weapon.
export function batchCarbine(T, scene, mergeGeometries) {
  const parts = [];
  let material;
  scene.updateMatrixWorld(true);
  scene.traverse(node => {
    if (!node.isMesh) return;
    material ??= node.material;
    if (material !== node.material) throw Error('卡宾枪部件材质不一致。');
    const part = node.geometry.clone().applyMatrix4(node.matrixWorld);
    const count = part.attributes.position.count;
    const moving = new T.BufferAttribute(new Uint8Array(count * 2), 2);
    if (node.name === 'Magazine' || node.name === 'IndexPaddle') {
      const isMag = node.name === 'Magazine';
      for (let i = 0; i < count; i++) moving.setXY(i, +isMag, +!isMag);
    }
    part.setAttribute('movingPart', moving);
    parts.push(part);
  });
  const geometry = mergeGeometries(parts);
  if (!geometry) throw Error('卡宾枪几何体不兼容。');
  return new T.Mesh(geometry, material);
}

function newPose(T) {
  return { pos: new T.Vector3(), quat: new T.Quaternion(), pose: new Float32Array(22) };
}

function mixPose(out, from, to, t) {
  out.pos.lerpVectors(from.pos, to.pos, t);
  out.quat.slerpQuaternions(from.quat, to.quat, t);
  for (let i = 0; i < out.pose.length; i++) out.pose[i] = from.pose[i] + (to.pose[i] - from.pose[i]) * t;
}

function muzzleFlash(T) {
  const material = new T.ShaderMaterial({
    depthWrite: false, transparent: true, blending: T.AdditiveBlending,
    vertexShader: `
      varying vec2 p;
      void main() {
        p = uv * 2. - 1.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 p;
      void main() {
        float a = atan(p.y,p.x);
        float d = length(p);
        float rays = pow(abs(sin(3.*a)), 9.) * pow(1.-min(1.,d),1.7);
        float intensity = exp(-7.*d)+.74*rays;
        gl_FragColor = vec4(vec3(2.,1.05,.32)*intensity,1.);
      }`,
  });
  const flash = new T.Mesh(new T.PlaneGeometry(.17, .17), material);
  flash.position.set(0, .046, -.52);
  flash.visible = false;
  return flash;
}

// All sockets and clips are weapon-local. The GLB template stays at its
// authored origin so world actors can share its buffers and textures.
function createWeaponRig({ THREE: T, renderer, camera, scene, arms, worldGun, grips }) {
  const release = createSceneDisposer(worldGun);
  const model = worldGun.clone();
  const motion = new T.Vector4(0, 0, 0, 0);
  model.name = 'carbine';
  model.material = worldGun.material.clone();
  model.material.onBeforeCompile = shader => {
    shader.uniforms.motion = { value: motion };
    shader.vertexShader = 'attribute vec2 movingPart; uniform vec4 motion;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `
        vec3 transformed = position + motion.xyz * movingPart.x;
        transformed.z += motion.w * movingPart.y;`);
  };
  const hip = { pos: new T.Vector3(), rot: new T.Euler() };
  const gun = { build: carbine, hip };
  if (!hydrateGrips('ar', gun, grips, () => new T.Vector3(), () => new T.Quaternion()))
    throw Error('没有匹配卡宾枪的握持动作。');
  const rig = gun.arms = createViewArms(T, arms);
  configureRifleGrip(gun, 'ar', carbine);
  const { support, fire, trigger: ready, press, mag, magRel } = gun.grips;
  rig.rest = { L: support, R: fire };
  rig.clip = { L: newPose(T), R: newPose(T) };
  const { L, R } = rig.clip;
  const extended = newPose(T);
  extended.pose.set([10, -6, 15, 7, 12, -1, 19, 9, 16, 3, 23, 11, 23, 7, 29, 16, 15, 20, -26, 8, 11, 2]);
  const palm = new T.Quaternion().setFromEuler(new T.Euler(-1.54, -.42, -1.84, 'ZYX'));
  const layer = new T.Scene();
  const eye = new T.PerspectiveCamera(56, camera.aspect, .012, 2);
  const key = new T.DirectionalLight(0xfff0d8, 2.3);
  const rim = new T.DirectionalLight(0xddefff, 1.6);
  key.position.set(-2, 4, 2);
  rim.position.set(2, 1, -3);
  const root = new T.Group();
  const flash = muzzleFlash(T);
  root.add(model, rig.L.mesh, rig.R.mesh, flash);
  layer.add(root, key, rim, new T.HemisphereLight(0xf2f8ff, 0xecceb1, 1.45));
  const { lerp, smoothstep } = T.MathUtils;
  let disposed = false, alive = true, shotAge = 1, clock = 0, stride = 0, running = 0, walking = 0;

  function update(dt, state = {}) {
    if (disposed) return;
    alive = state.alive !== false;
    if (!alive) {
      shotAge = 1;
      running = walking = 0;
      return;
    }
    const { ads = 0, move = 0, grenade = 0, reloading = false, reloadProgress = 0 } = state;
    const p = reloading ? reloadProgress : 0;
    const reload = smoothstep(p, 0, .2) * (1 - smoothstep(p, .75, 1));
    const aim = ads * (1 - reload) * (1 - grenade);
    clock += dt;
    walking = lerp(walking, move, 1 - Math.exp(-12 * dt));
    running = lerp(running, state.sprint ? 1 : 0, 1 - Math.exp(-13 * dt));
    stride += dt * (8 + 4 * running) * walking;
    const run = running * (1 - aim) * (1 - reload);
    const sway = (.004 + .006 * run) * walking * (1 - aim);
    const breathe = .0012 * Math.sin(2.65 * clock) * (1 - aim);
    const kick = Math.exp(-21 * shotAge) * Math.cos(22 * shotAge);
    const pull = 1 - smoothstep(shotAge, .025, .095);
    flash.visible = shotAge < .034;
    shotAge += dt;
    root.position.set(
      lerp(hip.pos.x, 0, aim) + sway * Math.sin(stride) + .037 * reload + .08 * grenade,
      lerp(hip.pos.y, -.1075, aim) + sway * Math.cos(stride * 2) + breathe - .033 * run + .047 * reload - .24 * grenade,
      lerp(hip.pos.z, -.088, aim) + kick * .015 - .024 * reload);
    root.rotation.set(
      hip.rot.x * (1 - aim) + kick * (.046 - .033 * aim) - .23 * run + .12 * reload - .35 * grenade,
      hip.rot.y * (1 - aim) + .32 * run - .08 * reload,
      hip.rot.z * (1 - aim) - .34 * run - .62 * reload + sway * Math.sin(stride) - .4 * grenade);

    // Clear the handguard before reaching across to grasp the magazine.
    // Release and insertion follow the same local displacement as the hand.
    const grasp = smoothstep(p, .035, .24) * (1 - smoothstep(p, .72, .95));
    const removed = smoothstep(p, .26, .45) * (1 - smoothstep(p, .49, .72));
    const side = smoothstep(removed, .22, 1);
    motion.set(-side * .068, -removed * .28, side * .045, pull * .003);
    mixPose(L, support, mag, grasp);
    L.pos.x -= .06 * Math.sin(Math.PI * grasp);
    L.pos.add(motion);
    if (grenade > 0) {
      // The server already released the projectile. Let the support hand
      // follow through independently of the rifle as it drops away.
      extended.quat.copy(root.quaternion).invert();
      extended.pos.set(-.11, -.08, -.44).sub(root.position).applyQuaternion(extended.quat);
      extended.quat.multiply(palm);
      mixPose(L, L, extended, grenade);
    }
    mixPose(R, fire, ready, Math.max(aim, pull));
    mixPose(R, R, press, pull);
    mixPose(R, R, magRel, smoothstep(p, .1, .23) * (1 - smoothstep(p, .28, .45)));
    root.updateMatrix();
    rig.update(root.matrix);
  }
  update(0);

  return {
    worldGun, update,
    fire() {
      if (!alive || disposed) return;
      shotAge = 0;
      flash.rotation.z += 1.79;
    },
    render() {
      if (disposed || !alive) return;
      if (eye.aspect !== camera.aspect) {
        eye.aspect = camera.aspect;
        eye.updateProjectionMatrix();
      }
      layer.environment = scene.environment;
      const autoClear = renderer.autoClear;
      try {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(layer, eye);
      } finally {
        renderer.autoClear = autoClear;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      layer.environment = null;
      rig.dispose();
      model.material.dispose();
      flash.material.dispose();
      flash.geometry.dispose();
      release();
    },
  };
}
