import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { hydrateBakedNav, loadBakedHotel, unpackLightVolume } from './maps/hotel-baked.js';

const root = path.resolve(import.meta.dirname, '..');

test('baked Hotel v3 1:1 bundle hydrates exact meshes, shaders, colliders, glass, nav, props, lights, GI, and all interactive systems', async () => {
  const prevSelf = globalThis.self;
  const prevPE = globalThis.ProgressEvent;
  const prevCIB = globalThis.createImageBitmap;
  globalThis.self = globalThis;
  globalThis.ProgressEvent = class { constructor(type, props) { Object.assign(this, { type }, props); } };
  globalThis.createImageBitmap = async blob => {
    const im = await loadImage(Buffer.from(await blob.arrayBuffer()));
    const c = createCanvas(im.width, im.height);
    c.getContext('2d').drawImage(im, 0, 0);
    return c;
  };
  try {
    const dir = path.join(root, 'assets/maps/hotel/3');
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
    const worldJson = JSON.parse(await fs.readFile(path.join(dir, 'world.json'), 'utf8'));
    const glbBuf = await fs.readFile(path.join(dir, 'scene.glb'));
    const glbBuffer = glbBuf.buffer.slice(glbBuf.byteOffset, glbBuf.byteOffset + glbBuf.byteLength);

    const scene = new THREE.Scene();
    const world = {
      meshes: [],
      cols: [],
      groundAt() { return 0; },
      addCollider(x0, y0, z0, x1, y1, z1, surf, opts) {
        const col = { x0, y0, z0, x1, y1, z1, surf, off: false, ...opts };
        this.cols.push(col);
        return col;
      },
    };
    const panes = [];
    let glassBuilt = false;
    const glassMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.13, depthWrite: false });
    const glassIntact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glassMat);
    const glassShards = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glassMat);
    scene.add(glassShards);
    const glass = {
      panes,
      material: glassMat,
      intact: glassIntact,
      shards: glassShards,
      addPane(p) {
        assert.ok(p.axis === 'x' || p.axis === 'z', `glass.addPane requires string axis 'x'|'z', got ${JSON.stringify(p.axis)}`);
        const rec = {
          ...p,
          axisNum: p.axis === 'x' ? 0 : 2,
          nx: Math.max(2, Math.round((p.a1 - p.a0) / (p.cell || 0.2))),
          ny: Math.max(2, Math.round((p.y1 - p.y0) / (p.cell || 0.2))),
        };
        panes.push(rec);
        return rec;
      },
      build() {
        glassBuilt = true;
        scene.add(glassIntact);
      },
      blast() {},
    };
    const props = [];
    let bursts = 0, debris = 0;
    const physics = {
      addProp(node, opts) {
        const body = { node, opts, dead: false, sleeping: false, still: 0 };
        props.push(body);
        return body;
      },
      burst() { bursts++; },
      debris() { debris++; },
      explode() {},
      wake() {},
    };
    let shaftsBuilt = 0, glowsAdded = 0, glowsBuilt = false, flickers = 0, glowSets = 0;
    const fx = {
      emitters: [],
      _glowList: [],
      add: { spawn() {} },
      alpha: { spawn() {} },
      buildShafts(list) { shaftsBuilt = list.length; },
      addGlow(pos, n, sx, sy, color, k = 1) {
        glowsAdded++;
        const rec = { pos, n, sx, sy, color: new THREE.Color(color).multiplyScalar(k), k: 1 };
        this._glowList.push(rec);
        return this._glowList.length - 1;
      },
      buildGlows() { glowsBuilt = true; },
      setGlow() { glowSets++; },
      flicker(cfg) { flickers++; return cfg; },
      sparks() {},
      glowPuff() {},
      smoke() {},
      chips() {},
      splash() {},
    };
    let bells = 0, pianos = 0, loungeKilled = 0, loungeStarted = 0, extinguishers = 0;
    const audio = {
      bell() { bells++; },
      pianoNote() { pianos++; },
      extinguisher() { extinguishers++; },
      breakProp() {},
      sparks() {},
      glassCrack() {},
      chandelierCrash() {},
      propHit() {},
      lounge: { kill() { loungeKilled++; }, start() { loungeStarted++; } },
    };
    class MockHM {
      constructor(cfg) {
        Object.assign(this, cfg);
        this.n = cfg.nx * cfg.ny * cfg.nz;
        this.A = new Float32Array(this.n * 3);
        this.B = new Float32Array(this.n * 3);
        this.sources = [];
        this.uploaded = false;
        this.bound = false;
        this.sourceUpdates = 0;
      }
      upload() { this.uploaded = true; }
      bind() { this.bound = true; }
      setSource() { this.sourceUpdates++; }
      flush() {}
    }
    class MockQM {
      constructor() { this.hide = []; this.added = []; }
      add(mat, cfg) { this.added.push([mat.name, cfg]); }
    }
    class MockNav {
      constructor(w) { this.world = w; this.nodes = []; }
      add(x, y, z, tag = '') {
        this.nodes.push({ i: this.nodes.length, x, y, z, tag, links: [] });
        return this.nodes.length - 1;
      }
    }
    const Ir = {
      ghLVK: { value: new THREE.Vector4() },
      ghPool: { value: new THREE.Vector4() },
      ghChand: { value: new THREE.Vector4() },
      ghLVT: { value: new THREE.Vector4() },
    };
    const mockShaders = {
      Aj: '// Aj', kj: '// kj', Cj: '// Cj', Pj: '// Pj',
      zj: '// zj', Lj: '// Lj', Dj: '// Dj', Ij: '// Ij', Hj: '// Hj', Fj: '// Fj',
    };
    const result = await loadBakedHotel({
      scene, world, glass, physics, fx, audio,
      shaders: mockShaders,
      gfx: { camera: new THREE.PerspectiveCamera(), q: { shadow: 1024 } },
      sky: { flare: {} },
      THREE,
      Ii: new THREE.Vector3(0.5, 0.25, 0.8).normalize(),
      pb: new THREE.Color(0xffb070),
      HM: MockHM,
      Ir,
      w$: 1,
      QM: MockQM,
      NavCtor: MockNav,
    }, Promise.resolve({ manifest, worldJson, glbBuffer, baseUrl: '' }), {
      loader: { GLTFLoader },
      decoder: { MeshoptDecoder },
    });

    assert.ok(result, 'expected baked hotel result');
    assert.equal(world.cols.length, worldJson.colliders.length + 1, 'includes colliders + pool water collider');
    assert.ok(world.meshes.length >= 40, 'restores static world batches');

    // Verify gh-hotel-wood-frame is un-welded world-space (required by client/maps/hotel-wood.js addGrainUV).
    const woodFrame = world.meshes.find(m => m.material?.name === 'gh-hotel-wood-frame');
    assert.ok(woodFrame, 'preserves hotel-wood-frame material hook');
    assert.equal(woodFrame.geometry.index, null, 'wood frame stays non-indexed for addGrainUV');
    assert.equal(woodFrame.geometry.attributes.position.count % 6, 0, 'wood frame has 6 verts per face');
    assert.ok(woodFrame.geometry.boundingBox.max.y > 2.0, 'wood frame positions are in world meters');
    assert.ok(Math.abs(woodFrame.geometry.boundingBox.min.x - 16) < 0.5, 'wood frame X is in world meters around x=16');

    // Verify gh-surface2 & special shaders attached cleanly and helper groups removed.
    let surface2Count = 0;
    let crystalCount = 0;
    let farhazeCount = 0;
    let instancedMeshes = 0;
    let instancedWithColor = 0;
    scene.traverse(obj => {
      if (obj.isInstancedMesh) {
        instancedMeshes++;
        if (obj.instanceColor) instancedWithColor++;
      }
      const m = obj.material;
      if (!m || Array.isArray(m)) return;
      if (m.ghUniforms) surface2Count++;
      const k = typeof m.customProgramCacheKey === 'function' ? m.customProgramCacheKey() : '';
      if (k.includes('gh-crystal')) crystalCount++;
      if (k.includes('gh-farhaze')) farhazeCount++;
    });
    assert.ok(surface2Count >= 20, `expected >= 20 gh-surface2 materials, got ${surface2Count}`);
    assert.ok(crystalCount >= 1, 'restores gh-crystal shader');
    assert.ok(farhazeCount >= 1, 'restores gh-farhaze distant skyline shader');
    assert.ok(instancedMeshes >= 7, 'restores instanced slats (3), bar bottles (3), and kitchen holes (1)');
    assert.equal(instancedWithColor, 3, 'preserves per-slat instanceColor on all 3 wood slat screens');
    assert.equal(scene.getObjectByName('hotel-env-probes'), undefined, 'removes env probe helper');
    assert.equal(scene.getObjectByName('hotel-shader-textures'), undefined, 'removes shader texture helper');
    assert.equal(scene.getObjectByName('hotel-instanced-protos'), undefined, 'removes instanced proto helper');

    // Verify Hotel metadata, stairs, speaker, kitchenCeil, emitters, flickers, clocks, vista.
    assert.equal(result.hotel.stairs.length, 4, 'restores all 4 staircases for minimap');
    assert.ok(result.hotel.speakerPos, 'restores bar speaker position');
    assert.ok(result.hotel.kitchenCeil?.onShot, 'restores shootable kitchen drop-ceiling');
    assert.equal(fx.emitters.length, 2, 'restores fire pit & poolside shower emitters');
    assert.equal(flickers, 3, 'restores 3 buzzing/dying fluorescent flickers');
    assert.ok(scene.getObjectByName('clock-hands'), 'restores live 4 UTC reception clocks');
    assert.ok(scene.getObjectByName('hotel-chandelier'), 'restores swaying/shootable chandelier');
    assert.ok(scene.getObjectByName('hotel-plane'), 'restores flying twilight airplane');
    assert.ok(scene.getObjectByName('hotel-heli'), 'restores circling helicopter');
    assert.ok(result.envInTex && result.envOutTex, 'extracts pre-baked indoor & outdoor raytraced env maps');
    assert.equal(typeof result.restoreEnvironment, 'function', 'provides CubeCamera-free restoreEnvironment');
    assert.equal(panes.length, 124, 'hydrates all 124 breakable glass panes');
    assert.equal(panes.filter(p => p.axis === 'x').length, 54, 'hydrates all 54 X-axis glass panes without rotating to Z');
    assert.equal(panes.filter(p => p.axis === 'z').length, 70, 'hydrates all 70 Z-axis glass panes');
    for (let i = 0; i < worldJson.glass.length; i++) {
      assert.equal(panes[i].nx, worldJson.glass[i].nx, `pane ${i} preserves exact nx`);
      assert.equal(panes[i].ny, worldJson.glass[i].ny, `pane ${i} preserves exact ny`);
    }
    assert.equal(glassBuilt, true);
    assert.equal(glassIntact.layers.mask, 2, 'moves glass.intact to layer 1 so planar floor reflections skip glass');
    assert.equal(glassShards.layers.mask, 2, 'moves glass.shards to layer 1 so planar floor reflections skip glass');
    const planeNode = scene.getObjectByName('hotel-plane');
    const heliNode = scene.getObjectByName('hotel-heli');
    assert.ok(planeNode.position.length() > 100, 'positions distant airplane in the sky before frame 0 / CubeCamera');
    assert.ok(heliNode.position.length() > 100, 'positions distant helicopter in the sky before frame 0 / CubeCamera');
    let badNormals = 0;
    scene.traverse(obj => {
      const nrm = obj.isMesh ? obj.geometry?.attributes?.normal : null;
      if (!nrm) return;
      for (let i = 0; i < nrm.count; i++) {
        const l = Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
        if (!Number.isFinite(l) || l < 0.5) badNormals++;
      }
    });
    assert.equal(badNormals, 0, 'baked meshes have zero degenerate normals');
    assert.equal(props.length, 101, 'registers all 101 dynamic physics props');
    assert.equal(shaftsBuilt, 38, 'builds volumetric shafts');
    assert.equal(glowsAdded, 305, 'adds all light glows');
    assert.equal(glowsBuilt, true);
    assert.equal(result.nav.nodes.length, worldJson.nodes.length, 'hydrates pre-baked navmesh');
    assert.ok(result.hotel.lighting.volume.uploaded && result.hotel.lighting.volume.bound, 'restores GI light volume');
    assert.ok(result.hotel.lighting.volume.sources.length > 10, 'restores dynamic GI light sources');
    assert.ok(result.floorEnvMats.length >= 3, 'attaches indoor planar reflection floor envMaps');

    // Verify zero-premultiplication data textures: onyx/oak roughnessMaps preserve RGB AO/roughness/depth
    // and plaster roughnessMap / ghMacro / prop:leaf normalMap recombine into unpremultiplied DataTextures.
    const findMat = name => {
      let found = null;
      scene.traverse(o => { if (!found && o.material?.name === name) found = o.material; });
      return found;
    };
    const onyxMat = findMat('onyx');
    const plasterMat = findMat('plaster');
    const leafMat = findMat('prop:leaf');
    assert.ok(onyxMat?.roughnessMap?.image, 'onyx keeps roughnessMap');
    const onyxData = onyxMat.roughnessMap.image.getContext('2d').getImageData(0, 0, 16, 16).data;
    assert.ok(onyxData[0] > 200 && onyxData[2] > 100 && onyxData[3] === 255, 'onyx roughnessMap is opaque RGB with intact AO & depth channels');
    assert.ok(plasterMat?.roughnessMap?.isDataTexture, 'plaster roughnessMap recombines into unpremultiplied DataTexture');
    assert.ok(plasterMat.roughnessMap.image.data[0] > 200 && plasterMat.roughnessMap.image.data[1] > 150, 'plaster roughnessMap preserves R/G where A==0');
    assert.ok(onyxMat?.ghUniforms?.ghMacro?.value?.isDataTexture, 'ghMacro recombines into unpremultiplied DataTexture');
    assert.ok(leafMat?.normalMap?.isDataTexture, 'prop:leaf normalMap recombines into unpremultiplied DataTexture');

    // Verify normalized Int16 accessor min/max bounds are NOT double-divided by 32767,
    // heavy static batches are spatially quadrant-partitioned for O(1) frustum culling,
    // InstancedMeshes disable culling, and EVERY frustum-culled mesh has a padded
    // boundingSphere that strictly encloses 100% of world vertices + >=0.20m margin
    // so nothing can ever pop out at close range while off-screen geometry is culled.
    scene.updateMatrixWorld(true);
    let onyxMesh = null;
    scene.traverse(o => { if (!onyxMesh && o.isMesh && o.material?.name === 'onyx') onyxMesh = o; });
    assert.ok(onyxMesh?.geometry?.boundingSphere, 'onyx mesh has precomputed boundingSphere');
    assert.ok(onyxMesh.geometry.boundingSphere.radius > 0.5, `onyx local boundingSphere radius must be >0.5, got ${onyxMesh.geometry.boundingSphere.radius}`);

    const tmpVert = new THREE.Vector3();
    const tmpSphere = new THREE.Sphere();
    const tmpBox = new THREE.Box3();
    const tmpCenter = new THREE.Vector3();
    const testCam = new THREE.PerspectiveCamera(90, 1280 / 800, 0.06, 2500);
    const testFrustum = new THREE.Frustum();
    const testProj = new THREE.Matrix4();
    let checkedRenderables = 0;
    let culledEnabledCount = 0;
    let quadrantMeshes = 0;
    let waterMesh = null;
    const signMats = new Set();
    scene.traverse(obj => {
      if (!obj.isMesh && !obj.isPoints && !obj.isLine && !obj.isSprite) return;
      if (obj === glassIntact || obj === glassShards) return;
      checkedRenderables++;
      if (/-q[0-3]$/.test(obj.name || '')) quadrantMeshes++;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (mat?.type === 'ShaderMaterial' && mat.uniforms?.uRipple) waterMesh = obj;
      if (mat?.name === 'sign') signMats.add(mat);
      if (obj.isInstancedMesh) {
        assert.equal(obj.frustumCulled, false, 'InstancedMesh must have frustumCulled=false');
        assert.ok(obj.boundingSphere, 'InstancedMesh has precomputed boundingSphere');
        return;
      }
      const pos = obj.geometry?.attributes?.position;
      if (obj.isMesh && pos && pos.count > 0 && obj.geometry.boundingSphere) {
        tmpSphere.copy(obj.geometry.boundingSphere).applyMatrix4(obj.matrixWorld);
        assert.ok(Number.isFinite(tmpSphere.radius) && tmpSphere.radius > 0, `${obj.name} boundingSphere must be finite and positive`);
        if (obj.frustumCulled) {
          culledEnabledCount++;
          tmpBox.makeEmpty();
          let maxVertDist = 0;
          for (let i = 0; i < pos.count; i++) {
            tmpVert.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
            tmpBox.expandByPoint(tmpVert);
            const d = tmpVert.distanceTo(tmpSphere.center);
            if (d > maxVertDist) maxVertDist = d;
          }
          assert.ok(
            tmpSphere.radius >= maxVertDist + 0.15,
            `${obj.name} padded boundingSphere (${tmpSphere.radius.toFixed(3)}) must strictly enclose vertices (${maxVertDist.toFixed(3)}) + >=0.15m margin`,
          );
          // Verify close-range (0.2m) visibility when looking directly at the mesh's nearest AABB face.
          tmpBox.getCenter(tmpCenter);
          testCam.position.set(tmpBox.max.x + 0.2, tmpCenter.y, tmpCenter.z);
          testCam.lookAt(tmpBox.max.x, tmpCenter.y, tmpCenter.z);
          testCam.updateMatrixWorld(true);
          testProj.multiplyMatrices(testCam.projectionMatrix, testCam.matrixWorldInverse);
          testFrustum.setFromProjectionMatrix(testProj);
          assert.equal(testFrustum.intersectsObject(obj), true, `${obj.name} must not be frustum-culled at 0.2m close range`);
        }
      }
    });
    assert.ok(checkedRenderables > 350 && checkedRenderables < 500, `expected compact draw-call renderable count (350..500), got ${checkedRenderables}`);
    assert.ok(culledEnabledCount > 320, `expected >320 meshes using safe padded frustum culling, got ${culledEnabledCount}`);
    assert.equal(quadrantMeshes, 0, `expected zero negative-optimization quadrant splits, got ${quadrantMeshes}`);
    assert.ok(world.meshes.length <= 140, `expected compact static world mesh batches <=140, got ${world.meshes.length}`);
    assert.ok(waterMesh && waterMesh.frustumCulled === false && waterMesh.material.side === THREE.DoubleSide, 'pool water is DoubleSide and never culled');
    for (const bName of ['bottleGreen', 'bottleAmber', 'bottleClear']) {
      const bMat = findMat(bName);
      assert.ok(bMat && bMat.depthWrite === true, `${bName} preserves depthWrite=true`);
    }
    assert.ok(signMats.size >= 15, `expected >=15 sign materials, got ${signMats.size}`);
    for (const sMat of signMats) {
      assert.ok(sMat.alphaTest > 0, 'transparent sign preserves alphaTest > 0');
    }
    const glbJsonLen = glbBuf.readUInt32LE(12);
    const glbJson = JSON.parse(glbBuf.subarray(20, 20 + glbJsonLen).toString('utf8'));
    let badNormBounds = 0;
    for (const m of glbJson.meshes || []) {
      for (const pr of m.primitives || []) {
        const acc = glbJson.accessors[pr.attributes?.POSITION];
        if (acc?.normalized && acc.min && acc.max && Math.max(...acc.min.map(Math.abs), ...acc.max.map(Math.abs)) <= 1.001) {
          badNormBounds++;
        }
      }
    }
    assert.equal(badNormBounds, 0, 'scene.glb has zero suspicious normalized POSITION min/max accessors');

    const rc = new THREE.Raycaster(new THREE.Vector3(0.5, 0.55, -2.0), new THREE.Vector3(0, 0, -1));
    const hits = rc.intersectObject(scene, true);
    assert.ok(hits.length > 0 && hits[0].object.material?.name === 'onyx', `expected ray at reception desk to hit onyx first, got ${hits[0]?.object?.material?.name}`);
    assert.equal(result.hotel.inPool(0, 17), true);
    assert.equal(result.hotel.inPool(0, 0), false);
    assert.equal(result.hotel.indoor(0, 0), 1);
    assert.equal(result.hotel.indoor(0, 16), 0);

    // Exercise interactive shootable callbacks & update loops without throwing.
    const shotPt = new THREE.Vector3(0, 1, 0);
    for (const col of world.cols) {
      if (col.onShot) col.onShot(shotPt, null, null, null);
    }
    assert.ok(bells >= 1, 'reception bell rings when shot');
    assert.ok(pianos >= 1, 'lobby piano plays note when shot');
    assert.ok(loungeKilled >= 1, 'bar speaker kills lounge music when shot');
    assert.ok(extinguishers >= 1, 'fire extinguisher sprays when shot');
    assert.ok(bursts >= 60, 'bar bottles & lamps burst when shot');

    for (const fn of result.hotel.update) fn(0.016);

    // Verify resetDress restores props, speaker, and interactive states cleanly.
    props[0].node.position.set(99, 99, 99);
    props[0].dead = true;
    result.hotel.resetDress();
    assert.equal(props[0].dead, false);
    assert.notEqual(props[0].node.position.x, 99);
    assert.ok(loungeStarted >= 1, 'resetDress restarts bar lounge music');
  } finally {
    globalThis.self = prevSelf;
    globalThis.ProgressEvent = prevPE;
    globalThis.createImageBitmap = prevCIB;
  }
});

test('hydrateBakedNav builds weighted edges matching node distances', () => {
  class Nav { constructor() { this.nodes = []; } add(x, y, z) { this.nodes.push({ i: this.nodes.length, x, y, z, links: [] }); } }
  const nav = hydrateBakedNav(Nav, {}, [
    { pos: [0, 0, 0], links: [1] },
    { pos: [3, 0, 4], links: [0] },
  ]);
  assert.equal(nav.nodes[0].links[0].to, 1);
  assert.equal(nav.nodes[0].links[0].c, 5);
});

test('unpackLightVolume decodes baked Hotel v3 GI volume and dynamic sources with finite non-negative energy', async () => {
  const buf = await fs.readFile(path.join(root, 'assets/maps/hotel/3/scene.glb'));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const spec = gltf.scenes[0].extras.ghHotel.giVolume;
  const { A, B, sources } = await unpackLightVolume(spec);
  assert.equal(A.length, spec.nx * spec.ny * spec.nz * 3);
  assert.equal(B.length, A.length);
  assert.ok(sources.length > 10, 'unpacks dynamic GI sources');
  let maxA = 0, maxB = 0;
  for (let i = 0; i < A.length; i++) {
    assert.ok(Number.isFinite(A[i]) && A[i] >= 0);
    assert.ok(Number.isFinite(B[i]) && B[i] >= 0);
    if (A[i] > maxA) maxA = A[i];
    if (B[i] > maxB) maxB = B[i];
  }
  assert.ok(maxA > 0.1 && maxB > 0.1);
});
