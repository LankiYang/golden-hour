import { batchInfected } from './cordon-surface.js';
import { bindCordonMotion } from './cordon-motion.js';
import { mapProfile } from '../maps/map-profiles.js';
import { createSceneDisposer, releaseLostContext } from '../scene-disposer.js';
import { downloadSceneBuffer } from '../maps/scene-download.js';
import { fetchAsset } from '../packed-assets.js';
import { bindThree, getThree } from '../three-runtime.js';

const kinds = ['walker', 'runner', 'brute'];
const poolLimits = [16, 4, 2];
const maxShadows = 22;
const angleDelta = (target, source) => Math.atan2(Math.sin(target - source), Math.cos(target - source));

function prepareRig(THREE, root, cordon, lod) {
  if (cordon) batchInfected(THREE, root, lod);
  root.traverse(node => {
    if (!node.isMesh) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (material.vertexColors) material.color.setRGB(1, 1, 1);
      material.roughness = Math.max(.68, material.roughness || 0);
    }
  });
}

export async function loadInfectedAssets({ THREE = getThree(), mapData, signal, onProgress, fetcher = fetch }, low) {
  signal?.throwIfAborted();
  // The vendored loader resolves its constructors when the module is imported.
  bindThree(THREE);
  const base = new URL('../../' + mapData.sceneAsset, import.meta.url);
  const [{ GLTFLoader }, { MeshoptDecoder }, response] = await Promise.all([
    import('../vendor/gltf-loader.js'),
    import('../vendor/meshopt-decoder.js'),
    fetchAsset(new URL('actors.json', base), { signal, cache: 'no-cache' }, fetcher),
  ]);
  if (!response.ok) throw Error('无法读取感染者资源。');
  const manifest = await response.json();
  signal?.throwIfAborted();
  onProgress?.({ stage: 'actors' });
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const rigs = kinds.map(() => ({})), props = {};
  const cordon = mapProfile(mapData.mapId ?? mapData.id, mapData.version).actorSet === 'cordon';
  const pending = new AbortController();
  const loading = signal ? AbortSignal.any([signal, pending.signal]) : pending.signal;

  async function load(entry, file, lod) {
    loading.throwIfAborted();
    if (entry?.file !== file || !Number.isSafeInteger(entry.bytes) ||
        entry.bytes < 20 || entry.bytes > 2000000 || !/^[a-f0-9]{64}$/.test(entry.sha256))
      throw Error(lod ? '感染者资源清单无效。' : 'CORDON 道具清单无效。');
    const url = new URL(file, base);
    if (cordon && lod) url.searchParams.set('v', entry.sha256);
    const bytes = await downloadSceneBuffer(url, entry.bytes, loading, undefined, { fetcher });
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    if (entry.sha256 !== hash || bytes.byteLength !== entry.bytes)
      throw Error(lod ? '感染者资源版本不匹配。' : 'CORDON 道具版本不匹配。');
    loading.throwIfAborted();
    const gltf = await loader.parseAsync(bytes, new URL('.', base).href);
    try {
      loading.throwIfAborted();
      if (lod) prepareRig(THREE, gltf.scene, cordon, lod);
      return { root: gltf.scene, dispose: createSceneDisposer(gltf) };
    } catch (failure) {
      createSceneDisposer(gltf)();
      throw failure;
    }
  }

  const levels = kind => cordon ? (!low && manifest[kind]?.[1] ? [3, 2, 1] : [3, 2]) : low ? [3] : [3, 2];
  const tasks = kinds.flatMap((kind, index) => levels(kind).map(async lod => {
    rigs[index][lod] = await load(manifest[kind]?.[lod], `${kind}-lod${lod}.glb`, lod);
  }));
  if (cordon) {
    for (const kind of ['drone', 'med', 'ammo']) {
      tasks.push(load(manifest.props?.[kind], kind + '.glb').then(prop => { props[kind] = prop; }));
    }
  }
  function dispose() {
    const errors = [];
    for (const group of [...rigs, props]) for (const asset of Object.values(group)) {
      try { asset.dispose(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, '感染者资源释放失败。');
  }
  try {
    await Promise.all(tasks);
    signal?.throwIfAborted();
    return { THREE, rigs, props, dispose };
  } catch (failure) {
    // Stop sibling downloads, then drain any uncancellable GLB parses before releasing their templates.
    pending.abort(failure);
    await Promise.allSettled(tasks);
    try { dispose(); } finally { throw failure; }
  }
}

function cloneRig(template) {
  const copy = template.clone(true);
  const copiedNodes = new Map(), originals = [];
  template.traverse(node => originals.push(node));
  let index = 0;
  copy.traverse(node => copiedNodes.set(originals[index++], node));
  const bones = {}, rest = {}, skeletons = new Set();
  for (const [source, node] of copiedNodes) {
    if (node.isBone) {
      bones[node.name] = node;
      rest[node.name] = node.quaternion.clone();
    }
    if (node.isSkinnedMesh) {
      const { skeleton } = source;
      node.skeleton = skeleton.clone();
      node.skeleton.bones = skeleton.bones.map(bone => copiedNodes.get(bone));
      node.bind(node.skeleton, source.bindMatrix);
      skeletons.add(node.skeleton);
      node.frustumCulled = false;
      node.castShadow = false;
    }
  }
  copy.updateMatrixWorld(true);
  const joints = Object.fromEntries(Object.entries(bones).map(([name, bone]) => {
    const matrix = bone.matrixWorld.elements;
    return [name, [matrix[12], matrix[13], matrix[14]]];
  }));
  return { copy, bones, rest, skeletons, joints };
}

// The view owns the cloned skeletons and shadows. Hosts release the shared
// model templates after detaching both this view and the supply props.
export function createInfectedView({ gfx, policy, timing, layers, now = () => performance.now() / 1000 }, assets) {
  const { THREE, rigs } = assets;
  const scene = gfx.scene;
  const root = new THREE.Group();
  const cordon = !!assets.props.drone;
  root.name = cordon ? 'cordon-infected' : 'grayharbor-infected';
  scene.add(root);
  layers?.share(root);
  const pools = kinds.map(() => []);
  const active = new Map(), killed = new Map();
  const offset = new THREE.Vector3(), quaternion = new THREE.Quaternion(), euler = new THREE.Euler();
  const frustum = new THREE.Frustum(), projection = new THREE.Matrix4();
  const camera = gfx.camera;
  const shadowGeometry = new THREE.PlaneGeometry(1.45, 1.45);
  shadowGeometry.rotateX(-Math.PI / 2);
  const shadowMaterial = new THREE.ShaderMaterial({
    uniforms: {}, transparent: true, depthWrite: false,
    vertexShader: 'varying vec2 p;void main(){p=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0);}',
    fragmentShader: 'varying vec2 p;void main(){gl_FragColor=vec4(0.015,0.018,0.024,0.24*(1.0-smoothstep(0.08,1.0,length(p*vec2(1.1,0.9)))));}',
  });
  const shadows = new THREE.InstancedMesh(shadowGeometry, shadowMaterial, maxShadows);
  const matrix = new THREE.Matrix4();
  shadows.count = 0;
  shadows.frustumCulled = false;
  root.add(shadows);
  let frameTime = 0, lastTick = -1, nextLod = 0, disposed = false;
  const highDetail = new Set(), closeDetail = new Set(), candidates = [];
  const seen = new Set();

  function destroy(actor) {
    for (const rig of Object.values(actor.variants)) {
      for (const skeleton of rig.skeletons) skeleton.dispose();
    }
  }

  function release(actor) {
    active.delete(actor.id);
    actor.root.visible = false;
    actor.root.removeFromParent().clear();
    const pool = pools[actor.kind];
    if (pool.length < poolLimits[actor.kind]) pool.push(actor);
    else destroy(actor);
  }

  function acquire(state) {
    const pool = pools[state.kind], reuse = pool.pop();
    const actor = reuse || { root: new THREE.Group(), variants: {} };
    root.add(actor.root);
    Object.assign(actor, { id: state.id, kind: state.kind, state, motion: null, impact: null, lostAt: 0, death: 0, flinch: 0,
      step: (state.id % 11) * .57, poseAt: 0, strikeAt: state.attacking ? frameTime : 0,
      stride: 0, yaw: state.yaw, lod: 0 });
    actor.clipped = false;
    actor.root.position.set(state.x, state.y, state.z);
    actor.from = actor.root.position.clone();
    actor.fromYaw = state.yaw;
    actor.changeAt = frameTime;
    actor.root.rotation.set(0, state.yaw, 0);
    active.set(state.id, actor);
    nextLod = 0;
    return actor;
  }

  function reset() {
    for (const actor of active.values()) release(actor);
    killed.clear();
    seen.clear();
    highDetail.clear();
    closeDetail.clear();
    candidates.length = 0;
    nextLod = 0;
    shadows.count = 0;
    lastTick = -1;
  }

  function applySnapshot(s) {
    if (s.tick === lastTick) return;
    lastTick = s.tick;
    if (s.phase !== 'live') {
      if (active.size || killed.size) reset();
      return;
    }
    seen.clear();
    for (const state of s.zombies || []) {
      if (killed.has(state.id)) continue;
      seen.add(state.id);
      const actor = active.get(state.id) || acquire(state);
      if (state.attacking && !actor.state.attacking) actor.strikeAt = frameTime;
      if (cordon && (state.x !== actor.state.x || state.z !== actor.state.z ||
          state.y !== actor.state.y || state.yaw !== actor.state.yaw)) {
        actor.from.copy(actor.root.position);
        actor.fromYaw = actor.yaw;
        actor.changeAt = frameTime;
      }
      actor.state = state;
      actor.lostAt = 0;
    }
    for (const actor of active.values()) {
      if (!seen.has(actor.id) && !actor.death && !actor.lostAt) actor.lostAt = frameTime + .16;
    }
  }

  function pose(actor, rig, time) {
    const { bones, rest } = rig;
    const rotate = (name, x = 0, y = 0, z = 0) => {
      if (bones[name]) bones[name].quaternion.copy(rest[name]).multiply(quaternion.setFromEuler(euler.set(x, y, z)));
    };
    const fast = actor.kind === 1, heavy = actor.kind === 2;
    const osc = Math.sin(actor.step), stride = actor.stride;
    const attackAge = actor.state.attacking ? time - actor.strikeAt : 1;
    const swing = attackAge < .27 ? Math.sin(attackAge / .27 * Math.PI / 2) * -.48 :
      attackAge < .73 ? Math.sin((attackAge - .27) / .46 * Math.PI) : 0;
    const flinch = Math.max(0, 1 - (time - actor.flinch) * 7) * (actor.flinch > 0 ? 1 : 0);
    if (bones.hips) {
      bones.hips.position.y = actor.hipRest + (.012 + .032 * stride) * Math.abs(osc) - .035 * stride;
      rotate('hips', 0, osc * stride * .05, osc * stride * .045);
    }
    rotate('spine', (fast ? .20 : .11) - swing * .28 + flinch * .24);
    rotate('chest', swing * -.19, osc * stride * .12, Math.sin(actor.step * .5) * .07);
    rotate('head', -.06 + Math.cos(actor.step * .5) * .065, osc * .055);
    rotate('jaw', -.06 - Math.abs(swing) * .25);
    rotate('thighL', osc * stride * (fast ? .7 : .46));
    rotate('thighR', -osc * stride * (fast ? .7 : .46));
    rotate('shinL', -Math.max(0, -osc) * stride * .72);
    rotate('shinR', -Math.max(0, osc) * stride * .72);
    rotate('armL', .27 - osc * stride * .34 + swing * 1.10, 0, -.51 + swing * .16);
    rotate('armR', (heavy ? .36 : .13) + osc * stride * .37 + swing * 1.29, 0, .53 - swing * .17);
    rotate('foreL', -.47 + swing * .8, 0, -.20);
    rotate('foreR', -.43 + swing * .83, 0, .19);
  }

  // The camera follows an interpolated teammate, but the crowd moves on a
  // different clock. Only clip a body enclosing the spectator's eye. Use
  // the posed skeleton so lunges and a crouched observer work at any height.
  function insideObserver(actor, bones) {
    const { head, chest, hips } = bones;
    if (!head || !chest || !hips) return false;
    head.updateWorldMatrix(true, false);
    const eye = camera.position;
    const pad = actor.clipped ? .055 : 0;
    return offset.set(0, .09, 0).applyMatrix4(head.matrixWorld).distanceToSquared(eye) < (.245 + pad) ** 2 ||
      offset.setFromMatrixPosition(chest.matrixWorld).distanceToSquared(eye) < (.285 + pad) ** 2 ||
      offset.setFromMatrixPosition(hips.matrixWorld).distanceToSquared(eye) < (.255 + pad) ** 2;
  }

  function update(dt, snapshot, watching = false) {
    if (disposed) return;
    const time = now();
    frameTime = time;
    for (const [id, until] of killed) if (until < time) killed.delete(id);
    if (snapshot) applySnapshot(snapshot);
    if (!active.size) { shadows.count = 0; return; }
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    if (time >= nextLod) {
      nextLod = time + .18;
      candidates.length = 0;
      const quality = gfx.quality;
      const light = quality === 'low' || !!policy?.mobile;
      const budget = cordon ? (light ? 2 : quality === 'medium' ? 3 : 4) : quality === 'low' ? 0 : quality === 'medium' ? 4 : 6;
      if (budget) {
        for (const actor of active.values()) {
          if (!rigs[actor.kind][2]) continue;
          const distance = actor.root.position.distanceToSquared(camera.position);
          if (distance >= (cordon ? light ? 8 : 15 : 29) ** 2) continue;
          offset.copy(actor.root.position).y += .95;
          if (frustum.planes.some(plane => plane.distanceToPoint(offset) < -1.4)) continue;
          actor.lodPriority = distance * (highDetail.has(actor.id) ? .9 : 1);
          candidates.push(actor);
        }
        candidates.sort((a, b) => a.lodPriority - b.lodPriority || a.id - b.id);
      }
      highDetail.clear();
      closeDetail.clear();
      for (let index = 0; index < Math.min(budget, candidates.length); index++) {
        const actor = candidates[index];
        highDetail.add(actor.id);
        if (index === 0 && rigs[actor.kind][1] && actor.lodPriority < (actor.lod === 1 ? 4.5 : 3.6) ** 2)
          closeDetail.add(actor.id);
      }
    }
    let shadowCount = 0;
    for (const actor of active.values()) {
      if ((actor.lostAt && time >= actor.lostAt) || (actor.death && time - actor.death >= (cordon ? 2.4 : 1.15))) {
        release(actor);
        continue;
      }
      const state = actor.state, position = actor.root.position;
      const blend = 1 - Math.exp(-Math.min(dt, .08) * 19);
      if (!actor.death) {
        offset.set(state.x, state.y, state.z);
        if (cordon) {
          // Server motion advances at 10 Hz even when packets arrive at a higher rate.
          // Local updates have a stable cadence. Use the whole interval
          // instead of reaching the target early and holding for a frame.
          const lead = timing?.actorLeadSeconds ?? 0;
          const t = offset.distanceToSquared(actor.from)>20 ? 1 : Math.min(1,(time-actor.changeAt+lead)*10);
          position.lerpVectors(actor.from,offset,t);
          actor.yaw = actor.fromYaw + angleDelta(state.yaw,actor.fromYaw)*t;
        } else {
          if (offset.distanceToSquared(position)>20) position.copy(offset);
          else position.lerp(offset,blend);
          actor.yaw+=angleDelta(state.yaw,actor.yaw)*blend;
        }
      }
      const distance = position.distanceToSquared(camera.position);
      offset.copy(position).y += .95;
      // Expanded boundary keeps limbs visible at the edge of the screen.
      actor.root.visible = distance < 125 ** 2 && frustum.planes.every(plane => plane.distanceToPoint(offset) > -1.4);
      // Three updates world matrices even under invisible nodes. Keep the
      // clones for reuse but attach only the skeleton that will be drawn.
      if (!actor.root.visible) {
        if (actor.root.children.length) actor.root.clear();
        continue;
      }
      const lod = closeDetail.has(actor.id) ? 1 : highDetail.has(actor.id) ? 2 : 3;
      let variant = actor.variants[lod];
      if (!variant) {
        variant = actor.variants[lod] = cloneRig(rigs[actor.kind][lod].root);
        variant.copy.rotation.y = Math.PI;
        variant.hipRest = variant.bones.hips?.position.y || 0;
      }
      if (!variant.copy.parent) actor.root.clear().add(variant.copy);
      const fall = !cordon && actor.death ? Math.min(1, (time - actor.death) / .37) : 0;
      actor.root.rotation.set(-Math.sin(fall * Math.PI / 2) * 1.48, actor.yaw, 0, 'YXZ');
      if (!cordon && actor.death && fall < 1) position.y = state.y + fall * .09;
      actor.stride += ((state.moving && !actor.death ? 1 : 0) - actor.stride) * blend;
      actor.step += Math.min(dt, .1) * (1.4 + actor.stride * (actor.kind === 1 ? 11.8 : 7.1));
      if (time >= actor.poseAt || actor.lod !== lod) {
        actor.poseAt = time + (cordon && distance < 6 ** 2 ? .015 : distance < 20 ** 2 ? .032 : distance < 45 ** 2 ? .060 : .125);
        actor.lod = lod;
        actor.hipRest = variant.hipRest;
        if (cordon) {
          actor.motion ??= bindCordonMotion(THREE, variant, kinds[actor.kind], actor.id % 233280);
          actor.motion.drive(variant, actor, time);
        } else pose(actor, variant, time);
      }
      actor.clipped = watching && cordon && distance < 3 ** 2 &&
        insideObserver(actor, variant.bones);
      if (actor.clipped) {
        actor.root.visible = false;
        continue;
      }
      if (shadowCount < maxShadows && distance < 48 ** 2) {
        matrix.makeTranslation(position.x, state.y + .022, position.z);
        shadows.setMatrixAt(shadowCount++, matrix);
      }
    }
    shadows.count = shadowCount;
    if (shadowCount) shadows.instanceMatrix.needsUpdate = true;
  }

  function hit(event) {
    if (disposed) return;
    const time = now() || Number.EPSILON;
    const actor = active.get(event.id);
    if (actor) {
      actor.flinch = time;
      if (cordon) actor.impact = event;
      if (event.kill) {
        actor.death = time;
        actor.lostAt = 0;
      }
    }
    if (event.kill) killed.set(event.id, time + 1.5);
  }

  function stats() {
    let visible = 0, dying = 0;
    const lods = [0, 0, 0];
    for (const actor of active.values()) {
      if (actor.death) dying++;
      if (!actor.root.visible) continue;
      visible++;
      lods[actor.lod - 1]++;
    }
    const pooled = pools.reduce((count, pool) => count + pool.length, 0);
    return { active: active.size, visible, dying, pooled, shadows: shadows.count, lods };
  }

  function contextLost() {
    if (disposed) return;
    // The host covers mounted meshes. Detached clones own their bone
    // textures, but share geometry and materials with the rest of this LOD.
    const detached = new Set();
    for (const group of rigs) for (const rig of Object.values(group)) detached.add(rig.root);
    function collect(actor) {
      for (const [lod, variant] of Object.entries(actor.variants)) {
        if (variant.copy.parent) {
          detached.delete(rigs[actor.kind][lod].root);
        } else {
          for (const skeleton of variant.skeletons) if (skeleton.boneTexture) detached.add(skeleton.boneTexture);
        }
      }
    }
    active.forEach(collect);
    for (const pool of pools) pool.forEach(collect);
    if (detached.size) releaseLostContext(...detached);
  }

  // Training calls contextLost directly. A native room walks its shared
  // scene only, so also handle the resources outside that scene on loss.
  const canvas = layers && gfx.renderer?.domElement;
  canvas?.addEventListener('webglcontextlost', contextLost);
  return {
    update, hit, reset, stats, contextLost,
    dispose() {
      if (disposed) return;
      disposed = true;
      canvas?.removeEventListener('webglcontextlost', contextLost);
      reset();
      for (const pool of pools) while (pool.length) destroy(pool.pop());
      layers?.forget(root);
      root.removeFromParent();
      shadows.dispose();
      shadowGeometry.dispose();
      shadowMaterial.dispose();
    },
  };
}
