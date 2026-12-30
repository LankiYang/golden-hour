import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Quaternion, Vector3 } from 'three';
import { configureRifleGrip } from './first-person-grip.js';
import { WEAPON_ATTACHMENT_CHOICES } from './weapon-catalog.js';

function template() {
  const names = ['fire', 'trigger', 'press', 'thumbSel', 'magRel', 'support', 'mag', 'magPush'];
  const grips = Object.fromEntries(names.map((name, i) => [name, {
    name, pos: new Vector3(), quat: new Quaternion(), pose: new Float32Array(22).fill(i),
  }]));
  const cfg = { up: new Vector3(), pole: new Vector3(), shoulderL: new Vector3() };
  const arms = { cfg, L: { material: { userData: {} } } };
  return { grips, arms, hip: { pos: new Vector3(), rot: new Euler() } };
}

test('imported rifles isolate baked grips and retain the individual firing and selector poses', () => {
  const { grips, arms: { cfg } } = template();
  const original = JSON.stringify({ grips, cfg });
  for (const id of ['m200', 'rpk', 'acr', 'vector', 'scar', 'mk14']) {
    const { underbarrel, magazine } = WEAPON_ATTACHMENT_CHOICES[id];
    for (const mount of underbarrel) {
      for (const mag of magazine) {
        const gun = { ...template(), grips };
        gun.arms.cfg = cfg;
        configureRifleGrip(gun, id, { underbarrel: mount, magazine: mag });
        const { support, fire, magPush } = gun.grips;
        assert.equal(support.pose.length, 22);
        assert.ok(support.pose.every(Number.isFinite));
        assert.ok(support.pos.x < 0 && support.pos.z < -.12);
        assert.ok(Math.abs(support.quat.length() - 1) < 1e-6);
        assert.ok(Math.abs(support.n.length() - 1) < 1e-6);
        assert.equal(support.nk > 1, mount.endsWith('vgrip'));
        assert.equal(!!gun.arms.L.material.userData.thenar, !mount.endsWith('vgrip'));
        assert.ok(magPush.pos.y < -.14);
        assert.ok(fire.pos.z > .19);
        for (const key of ['trigger', 'press', 'magRel', 'thumbSel']) {
          assert.ok(gun.grips[key].pos.equals(fire.pos));
          assert.deepEqual(gun.grips[key].pose, grips[key].pose);
        }
      }
    }
  }
  assert.equal(JSON.stringify({ grips, cfg }), original);
});

test('factory carbine keeps native grips for procedural furniture and other weapons', () => {
  const gun = template();
  const before = JSON.stringify(gun);
  const base = { stock: 'std', camo: 'factory', underbarrel: 'none' };
  configureRifleGrip(gun, 'pistol', base);
  configureRifleGrip(gun, 'ar', { ...base, camo: 'field' });
  configureRifleGrip(gun, 'ar', { ...base, underbarrel: 'angled' });
  configureRifleGrip(gun, 'ar', { ...base, underbarrel: 'vgrip' });
  assert.equal(JSON.stringify(gun), before);
  configureRifleGrip(gun, 'ar', base);
  assert.ok(gun.grips.support.pos.z < -.15);
  assert.ok(gun.grips.fire.pos.equals(new Vector3()));
});
