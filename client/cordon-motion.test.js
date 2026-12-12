import { batchInfected } from './modes/cordon-surface.js';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { bindCordonMotion } from './modes/cordon-motion.js';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
const available = existsSync('.local/cordon/assets/maps/cordon-field/1/manifest.json');
for (const type of ['walker', 'runner', 'brute'])
  test('CORDON ' + type + ' stays finite through LOD switches and falls', { skip: !available }, async () => {
    const variants = [];
    for (const lod of [1, 2, 3]) {
      const buf = await fs.readFile(
        '.local/cordon/assets/maps/cordon-field/1/' + type + '-lod' + lod + '.glb',
      );
      const { scene: copy } = await new GLTFLoader()
        .setMeshoptDecoder(MeshoptDecoder)
        .parseAsync(Uint8Array.from(buf).buffer, '');
      let count = 0;
      copy.traverse((n) => {
        if (n.isSkinnedMesh) count += n.geometry.index.count;
      });
      batchInfected(T, copy, lod);
      const meshes = [];
      copy.traverse((n) => {
        if (n.isSkinnedMesh) meshes.push(n);
      });
      assert.equal(meshes.length, 1);
      const g = meshes[0].geometry;
      assert.equal(g.index.count, count);
      assert.equal(g.attributes.finish.count, g.attributes.position.count);
      assert.ok(
        g.attributes.finish.array.some((v, i) => i % 4 === 1 && v === 2),
        'eyes',
      );
      assert.ok(
        g.attributes.finish.array.some((v, i) => i % 4 === 2 && v > 0),
        'mask',
      );
      if (lod === 3) assert.ok(count < 36000);
      copy.updateMatrixWorld();
      const bones = {},
        joints = {};
      copy.traverse((b) => {
        if (b.isBone) {
          bones[b.name] = b;
          joints[b.name] = b.getWorldPosition(new T.Vector3()).toArray();
        }
      });
      variants.push({ bones, joints, copy });
    }
    const actor = { root: new T.Group(), strikeAt: 0, state: {}, yaw: 0.2, flinch: 0 },
      motion = bindCordonMotion(T, variants[0], type, 4);
    for (let i = 0; i < 210; i++) {
      const rig = variants[Math.floor(i / 20) % variants.length],
        time = 10 + i / 45;
      actor.yaw = Math.atan2(Math.sin(i * 0.09), Math.cos(i * 0.09));
      if (i < 50) actor.root.position.z -= 0.031;
      if (i === 50) actor.strikeAt = time;
      if (i === 90 || i === 120) {
        actor.impact = { dir: [0, 0, 1], kill: i === 120, head: true };
        actor.flinch = time;
        actor.death = i === 120 ? time : 0;
      }
      motion.drive(rig, actor, time);
      rig.copy.updateMatrixWorld();
      for (const bone of Object.values(rig.bones)) assert(bone.matrixWorld.elements.every(Number.isFinite));
    }
    assert.equal(motion.state, 'dead');
    assert(motion.fall.t >= 1.7);
  });
