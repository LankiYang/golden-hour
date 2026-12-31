import { compactSockets } from './compact-model.js';

function ease(value, start, end) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

// Both views drive the same batched hardware. Finish each cycle before the
// fastest next shot, including the pause with the M12's action open.
export function compactAction(id, age) {
  if (id === 'shotgun') return ease(age, .12, .32) * (1 - ease(age, .4, .61));
  if (id === 'pistol') return ease(age, 0, .022) * (1 - ease(age, .032, .095));
  return ease(age, 0, .016) * (1 - ease(age, .024, .064));
}

export function installCompactMotion(T, material, original) {
  const motion = new T.Vector4(0, 0, 0, 0), action = { value: 0 };
  material.customProgramCacheKey = () => original.customProgramCacheKey() + ':compact-motion';
  material.onBeforeCompile = (shader, renderer) => {
    original.onBeforeCompile(shader, renderer);
    shader.uniforms.motion = { value: motion };
    shader.uniforms.compactTravel = action;
    shader.vertexShader = `
      attribute vec3 movingPart;
      uniform vec4 motion;
      uniform float compactTravel;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed += motion.xyz * movingPart.x;
      transformed.z += motion.w * movingPart.y + compactTravel * movingPart.z;`);
  };
  return { motion, action };
}

// The model carries one shell hidden in the tube. Bring it into view below
// the loading gate, lift it into the port, then thumb it forward into the tube.
function feedShell(motion, socket, p) {
  if (p < .12 || p >= .74) {
    motion.set(0, 0, 0, motion.w);
    return;
  }
  const reach = 1 - ease(p, .12, .49), push = ease(p, .5, .74);
  const low = ease(reach, .18, 1);
  const gate = socket.port[2] - socket.magazine[2];
  motion.set(.156 * low, -.225 * reach, gate * (1 - push) + .122 * low, motion.w);
}

export function updateCompactMotion({ motion, action }, id, shotAge = Infinity, p = 0) {
  const socket = compactSockets[id];
  const pull = 1 - ease(shotAge, .025, .095);
  action.value = id === 'shotgun' && p > 0 ? 0 : socket.travel * compactAction(id, shotAge);
  motion.w = socket.triggerTravel * pull;
  if (id === 'shotgun') {
    feedShell(motion, socket, p);
  } else {
    const removed = ease(p, .26, .45) * (1 - ease(p, .49, .72));
    const tuck = ease(removed, .38, 1);
    const travel = removed * (id === 'pistol' ? .30 : .33);
    const [, down, back] = socket.magAxis;
    motion.set(-.028 * tuck, down * travel, back * travel + .095 * tuck, motion.w);
  }
  return pull;
}

const gripsByWeapon = {
  smg: ['support', 'mag', 'magPress', 'magSeat'],
  shotgun: ['pump', 'shell', 'roll', 'push'],
  pistol: ['support', 'mag', 'magRel', 'heel'],
};

// The wrist, thumb and three grasping fingers stay in their baked poses.
// Refit only the index joints to the paddles on the standalone receivers.
const triggerAngles = {
  smg: [[1, 20, 75, 46], [2, 20, 78, 50]],
  shotgun: [[-19, 20, 42, 26], [-22, 20, 48, 31]],
  pistol: [[-5, 23, 110, 26], [-3, 25, 110, 32]],
};

export function configureCompactGrip(T, gun, id) {
  const { hip, grips, arms, build } = gun;
  if (!gripsByWeapon[id].every(name => grips[name])) throw Error('没有匹配武器的握持动作 ' + id);
  const socket = compactSockets[id];
  hip.pos.fromArray(socket.hip.pos);
  hip.rot.set(...socket.hip.rot);
  grips.support ??= grips.pump;
  grips.trigger.pose.set(triggerAngles[id][0]);
  grips.press.pose.set(triggerAngles[id][1]);
  // Turn the palm into the narrow fore-end without moving the fingertips
  // off its far side. On the VESPER curl them under the cocking tube.
  if (id !== 'pistol') {
    const { pos, quat, pose } = grips.support;
    pos.x += .011;
    quat.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), .1));
    if (id === 'smg') {
      pos.y -= .003;
      // Curl the extended index finger behind the laser clamp, keeping
      // enough room for the heel of the hand in front of the magazine.
      if (build.underbarrel === 'laser') {
        pos.z += .018;
        pose.set([18, -12, 94, 14]);
      }
      pose[16] += 4;
      for (const i of [4, 8, 12]) {
        pose[i] += 4;
        pose[i + 2] += 8;
      }
    }
  }
  // Move the palm that seats an extended floorplate, preserving the grasp
  // around the top of the VESPER magazine where the release is located.
  if (build.magazine === 'ext') {
    if (id === 'smg') {
      grips.magSeat.pos.y -= .060;
      grips.magSeat.pos.z -= .0269;
    }
    if (id === 'pistol') {
      grips.mag.pos.y -= .0105;
      grips.mag.pos.z += .0031;
      grips.heel.pos.y -= .0224;
      grips.heel.pos.z += .0055;
    }
  } else if (build.magazine === 'fast') grips.magSeat.pos.y -= .018;
  arms.cfg.reach = .93;
  arms.cfg.pole.set(id === 'pistol' ? .32 : .55, -1, .06);
  arms.cfg.up.set(-.5, 1, .3).normalize();
}

// Follow the magazine down its own axis. The VESPER thumb depresses the
// release before the draw. Both weapons finish with a separate palm strike.
function boxReload(id, grips, mixPose, mixSupport) {
  const pistol = id === 'pistol';
  const { support, mag, magPress, magSeat, heel } = grips;
  function update(p, left, grasp, motion) {
    if (p <= .72) {
      const arc = mixSupport(left, support, mag, grasp);
      if (!pistol) mixPose(left, left, magPress, ease(p, .19, .25) * (1 - ease(p, .26, .34)));
      left.pos.x -= (pistol ? .076 : .064) * arc;
      left.pos.y -= (pistol ? .064 : .035) * arc;
      left.pos.add(motion);
      return;
    }
    const seat = pistol ? heel : magSeat;
    if (p <= .82) {
      const strike = ease(p, .72, .82);
      mixPose(left, mag, seat, strike);
      left.pos.y -= .039 * Math.sin(Math.PI * strike);
      return;
    }
    const arc = mixSupport(left, support, seat, 1 - ease(p, .82, .985));
    left.pos.x -= .078 * arc;
    left.pos.y -= .046 * arc;
  }
  return pistol ? { depth: .025, pitch: .12, roll: .68, update }
    : { depth: .03, pitch: .11, roll: .76, update };
}

function pumpReload(grips, mixPose) {
  const { pump, shell, roll, push } = grips;
  const socket = compactSockets.shotgun;
  const gate = socket.port[2] - socket.magazine[2];
  function update(p, left, grasp, motion, reload, slide) {
    if (!reload) {
      mixPose(left, pump, pump, 0);
      left.pos.z += slide;
      return;
    }
    const thumb = ease(p, .46, .59), out = ease(p, .74, 1);
    mixPose(left, shell, roll, ease(p, .34, .49));
    mixPose(left, left, push, thumb);
    mixPose(left, left, shell, out);
    if (p >= .12 && p < .74) {
      left.pos.add(motion);
      left.pos.z -= gate;
    } else {
      // Keep the offscreen pickup identical on both sides of a shell boundary.
      const down = p < .12 ? 1 : out;
      left.pos.x += .156 * down;
      left.pos.y -= .225 * down;
      left.pos.z += (.122 + gate) * down - gate;
    }
    mixPose(left, left, pump, 1 - reload);
    left.pos.z += slide * (1 - reload);
  }
  return { depth: .046, pitch: -.075, roll: 1.28, yaw: .42, update };
}

export function compactReload(id, grips, mixPose, mixSupport) {
  return id === 'shotgun' ? pumpReload(grips, mixPose) : boxReload(id, grips, mixPose, mixSupport);
}
