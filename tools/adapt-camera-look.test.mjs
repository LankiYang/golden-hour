import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { PerspectiveCamera, Vector3 } from 'three';

// Run the shipped camera method with real Three transforms, without booting WebGL.
const source = readFileSync(new URL('../dist/game.js', import.meta.url), 'utf8');
const cameraStart = source.indexOf('_camera(t,e){');
const cameraEnd = source.indexOf('getHit(t){', cameraStart);
assert.ok(cameraStart >= 0 && cameraEnd > cameraStart, 'native camera method missing');
const helper = /^function ghCameraPitch\(.*?\n\}/ms.exec(source)?.[0] || '';
const cameraUpdate = vm.runInNewContext(`${helper}\n({${source.slice(cameraStart, cameraEnd)}})._camera`, {
  Zt: (n, low, high) => Math.max(low, Math.min(n, high)),
  Ee: (from, to, rate, dt) => to + (from - to) * Math.exp(-rate * dt),
  Ht: (from, to, t) => from + (to - from) * t,
  ns: n => Math.min(1, Math.max(n, 0)), Bb: 6, lI: 2,
  kg: fov => fov, _s: { fov: 90 }, jn: Math.PI / 180,
  aZ: { pitch: 0, yaw: 0, roll: 0, back: 0, up: 0, fov: 0 },
});

function makePlayer({ mode, pitch, diveBack = false }) {
  const camera = new PerspectiveCamera();
  camera.rotation.order = 'YXZ';
  return {
    ctx: { camera, time: () => 0 }, shape: () => ({ eye: 1.6 }), e: { x: 0, y: 0, z: 0, onGround: false },
    mode, pitch, diveBack, yaw: 0, stance: 'stand', speed: 6, sprinting: false,
    eye: new Vector3(), viewDir: new Vector3(), eyeH: 1.6, stepOff: 0, landVel: 0, landDip: 0,
    bobAmt: 0, stepPhase: 0, adsK: 0, crawlK: 0, breath: 0, accF: 0, accR: 0, tiltA: 0,
    tiltR: 0, tiltPitch: 0, moveX: 0, moveZ: 1, kickRoll: 0, kickPitch: 0,
    kickRS: 0, kickPS: 0, roll: 0, shake: 0, recoilPitch: 0, recoilYaw: 0, fovKick: 0, wideK: 0, zoom: 1,
  };
}

test('native dive keeps looking forward relative to yaw at both pitch limits', () => {
  for (const sign of [-1, 1]) {
    const player = makePlayer({ mode: 'dive', pitch: sign * 1.5, diveBack: sign === 1 });
    // Steer in both directions across the yaw seam while the dive tilt develops.
    for (const yaw of [0, Math.PI - .1, Math.PI + .1, 0, -Math.PI - .1, -Math.PI + .1]) {
      player.yaw = yaw;
      for (let frame = 0; frame < 4; frame++) {
        cameraUpdate.call(player, 1 / 60);
        const forward = new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
        assert.ok(player.viewDir.dot(forward) >= Math.cos(1.5) - 1e-9, 'camera lost or reversed horizontal steering');
        assert.equal(player.pitch, sign * 1.5);
      }
    }
  }
});

test('native dive keeps its tilt at ordinary angles, and looking off the limit responds immediately', () => {
  const player = makePlayer({ mode: 'dive', pitch: 0, diveBack: true });
  for (let frame = 0; frame < 30; frame++) cameraUpdate.call(player, 1 / 60);
  const camera = player.ctx.camera;
  assert.ok(camera.rotation.x > .15 && camera.rotation.x < .17, 'normal dive tilt should stay visible');
  player.pitch = 1.5;
  cameraUpdate.call(player, 1 / 60);
  const up = camera.rotation.x;
  player.pitch = 1.49;
  cameraUpdate.call(player, 1 / 60);
  assert.ok(up - camera.rotation.x >= .0025 - 1e-9, 'a small motion away from the limit should respond immediately');
});
