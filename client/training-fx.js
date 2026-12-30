import { createGrenadeFlights } from './solo-grenades.js';

// Short, non-musical transients. Render the envelopes once on the first
// gesture and share the buffers across shots and rounds.
export function createEffectsAudio() {
  let context, output;
  const buffers = {};
  function transient(duration, damping, tail) {
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
    const data = buffer.getChannelData(0);
    let low = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / data.length, noise = Math.random() * 2 - 1;
      low += (noise - low) * damping;
      data[i] = (low * tail + noise * Math.exp(-45 * t)) * (1 - t) ** 4;
    }
    return buffer;
  }
  function enable(on) {
    if (!globalThis.AudioContext || (!context && !on)) return;
    if (!context) {
      context = new AudioContext();
      output = context.createGain();
      output.connect(context.destination);
      buffers.shot = transient(.36, .082, 3);
      buffers.blast = transient(1.7, .022, 6);
      buffers.click = transient(.086, .72, .7);
      buffers.step = transient(.18, .087, 2);
    }
    output.gain.value = on ? .65 : 0;
    if (on) void context.resume().catch(() => {});
  }
  function play(key, level, rate = 1) {
    if (!context || !output.gain.value || context.state !== 'running' || level < .008) return;
    const source = context.createBufferSource(), volume = context.createGain();
    source.buffer = buffers[key];
    source.playbackRate.value = rate * (.96 + .08 * Math.random());
    volume.gain.value = level;
    source.connect(volume).connect(output);
    source.start();
  }
  return { enable, play, dispose() { void context?.close(); } };
}

// One bounded dynamic buffer for all shots, ricochets and blast sparks.
// No scene nodes, materials or GPU allocations per bullet.
function createSparks(T, scene) {
  const count = 256;
  const geometry = new T.BufferGeometry(), position = new T.BufferAttribute(new Float32Array(count * 6), 3);
  position.setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  const lines = new T.LineSegments(geometry, new T.LineBasicMaterial({
    color: 0xffcf79, blending: T.AdditiveBlending, transparent: true, opacity: .72, depthWrite: false,
  }));
  lines.frustumCulled = false;
  lines.visible = false;
  scene.add(lines);
  const pool = Array.from({ length: count }, () => ({ point: new T.Vector3(), velocity: new T.Vector3(), life: 0 }));
  let cursor = 0;
  function emit(point, n, speed, normal) {
    for (let i = 0; i < n; i++) {
      const s = pool[cursor++ % count];
      s.point.copy(point);
      s.velocity.randomDirection().add(normal).multiplyScalar(speed * (.35 + Math.random()));
      s.life = (.06 + .13 * Math.random()) * (speed > 5 ? 3 : 1);
    }
  }
  function update(dt) {
    let n = 0;
    for (const s of pool) {
      if (s.life <= 0) continue;
      const { point: p, velocity: v } = s;
      const step = Math.min(.04, dt);
      p.addScaledVector(v, step);
      v.y -= 9.8 * step;
      position.setXYZ(n++, p.x, p.y, p.z);
      position.setXYZ(n++, p.x - v.x * .014, p.y - v.y * .014, p.z - v.z * .014);
      s.life -= dt;
    }
    lines.visible = n > 0;
    if (!n) return;
    geometry.setDrawRange(0, n);
    position.clearUpdateRanges();
    position.addUpdateRange(0, n * 3);
    position.needsUpdate = true;
  }
  return { emit, update, dispose() { lines.removeFromParent(); geometry.dispose(); lines.material.dispose(); } };
}

export function createTrainingFx({ THREE: T, gfx, world, audio }) {
  const { scene, camera } = gfx;
  const sparks = createSparks(T, scene);
  const point = new T.Vector3(), dir = new T.Vector3(), up = new T.Vector3(0, .7, 0);
  const shell = new T.Mesh(new T.SphereGeometry(.031, 10, 7), new T.MeshStandardMaterial({ color: 0x647244 }));
  const cap = new T.Mesh(new T.BoxGeometry(.024, .016, .047), new T.MeshStandardMaterial({ color: 0x343730 }));
  cap.position.y = .031;
  shell.add(cap);
  // Additive flash avoids shader recompilation from changing scene light counts.
  const flash = new T.Mesh(new T.IcosahedronGeometry(1, 1), new T.MeshBasicMaterial({
    color: 0xffb04e, blending: T.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  flash.visible = false;
  scene.add(flash);
  let blast = 0, step = 0;
  const volume = p => 1 / (1 + .19 * p.distanceTo(camera.position));
  const flights = createGrenadeFlights({
    gfx, buildGrenade: () => shell.clone(),
    onBounce: p => audio.play('click', .46 * volume(p), .62),
    onExplosion(p) {
      audio.play('blast', Math.min(.88, 2 * volume(p)));
      sparks.emit(p, 88, 10, up);
      flash.position.copy(p);
      blast = .23;
    },
  });
  function event(e, me) {
    if (e.type === 'grenade') return flights.event(e);
    if (!me) return;
    if (e.type === 'shot' && (e.local || e.id !== me.id)) {
      point.set(e.x, e.y, e.z);
      dir.set(e.dx, e.dy, e.dz);
      audio.play('shot', e.local ? .46 : .47 * volume(point), e.local ? 1 : .82);
      const wall = world.raycast(point, dir, 100, { ignoreInside: true });
      if (wall) {
        point.addScaledVector(dir, wall.distance - .01);
        if (camera.position.distanceToSquared(point) < 48 ** 2) sparks.emit(point, 6, 2, wall.normal);
      }
    }
    if (e.type === 'damage' && e.attacker === me.id) audio.play('click', .5, 1.6);
    if ((e.type === 'reload' && e.id === me.id) || e.type === 'grenade-stock') audio.play('click', .36, .7);
    if (e.type === 'melee' && e.local) audio.play('step', .45);
  }
  function update(dt, me, speed) {
    flights.update(dt);
    sparks.update(dt);
    flash.visible = blast > 0;
    if (flash.visible) {
      flash.scale.setScalar(.45 + (.23 - blast) * 6);
      flash.material.opacity = blast * 3.7;
      blast -= dt;
    }
    if (me.alive && me.ground && speed > .1 && !me.sliding) {
      step += speed * dt * 3;
      if (step >= 1) { step %= 1; audio.play('step', me.crouch ? .06 : .15, .88); }
    }
  }
  function dispose() {
    flights.reset();
    sparks.dispose();
    flash.removeFromParent();
    for (const mesh of [shell, cap, flash]) { mesh.geometry.dispose(); mesh.material.dispose(); }
  }
  return { update, event, dispose };
}
