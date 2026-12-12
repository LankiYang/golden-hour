// Sample the same bound skeleton and motion code as the native renderer.
// Server poses use local coordinates facing +Z and do not depend on a client.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { bindCordonMotion } from '../../client/modes/cordon-motion.js';
import fs from 'node:fs/promises';

const names =
  'hips chest neck head armL foreL handL armR foreR handR thighL shinL footL thighR shinR footR'.split(' ');
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const poses = [];
for (const type of ['walker', 'runner', 'brute']) {
  const data = await fs.readFile('.local/cordon/assets/maps/cordon-halsey/1/' + type + '-lod2.glb');
  const { scene: copy } = await loader.parseAsync(Uint8Array.from(data).buffer, '');
  copy.updateMatrixWorld();
  const bones = {},
    joints = {};
  copy.traverse((bone) => {
    if (!bone.isBone) return;
    bones[bone.name] = bone;
    joints[bone.name] = bone.getWorldPosition(new THREE.Vector3()).toArray();
  });
  const rig = { bones, joints, copy };
  const motion = bindCordonMotion(THREE, rig, type, 4);
  const actor = { root: new THREE.Group(), strikeAt: 0, state: {}, yaw: -Math.PI, flinch: 0 };
  actor.root.rotation.y = actor.yaw;
  actor.root.add(copy);
  const samples = [];
  for (let i = 0; i <= 150; i++) {
    const time = 10 + i / 60;
    if (i === 60) actor.strikeAt = time;
    motion.drive(rig, actor, time);
    if (i < 60 || i % 6 !== 0) continue;
    actor.root.updateMatrixWorld();
    samples.push(
      names.map((name) => {
        const p = bones[name].getWorldPosition(new THREE.Vector3());
        return { X: p.x, Y: p.y, Z: p.z };
      }),
    );
  }
  poses.push(samples);
}
await fs.writeFile(
  '.local/cordon/poses.json',
  JSON.stringify(poses, (_, v) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v)),
);
