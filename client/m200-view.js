import { m200BoltPose } from './m200-profile.js';

// Both views borrow the same batched geometry. Only the private material
// sees the bolt transform, centred on the GLB's bore 40 mm above the origin.
export function createM200Bolt(T, material, original) {
  const motion = new T.Vector3(1, 0, 0);
  const pose = m200BoltPose(0);
  material.customProgramCacheKey = () => original.customProgramCacheKey() + ':m200-bolt';
  material.onBeforeCompile = (shader, renderer) => {
    original.onBeforeCompile(shader, renderer);
    shader.uniforms.m200Bolt = { value: motion };
    shader.vertexShader = `
      attribute vec3 movingPart;
      uniform vec3 m200Bolt;
      vec2 turnBolt(vec2 p) {
        return movingPart.z * ((m200Bolt.x - 1.) * p + m200Bolt.y * vec2(-p.y, p.x));
      }
    ` + shader.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal.xy += turnBolt(objectNormal.xy);')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.xy += turnBolt(position.xy - vec2(0., .04));
        transformed.z += movingPart.z * m200Bolt.z;`);
  };
  function update(time) {
    const { lift, pull, hand } = m200BoltPose(time, pose);
    const angle = .85 * lift;
    motion.set(Math.cos(angle), Math.sin(angle), .075 * pull);
    return hand;
  }
  return { update, motion, pose };
}
