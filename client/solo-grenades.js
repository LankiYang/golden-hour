import { STEP, clamp } from './simulation.js';

// The worker sends a position every two simulation ticks, plus contacts.
// Never extrapolate through a wall or start a second fuse on the render thread.
const sampleTime = STEP * 2;
const modelRadius = .031, collisionRadius = .05;

function fitGrenade(model, { camera, renderer }) {
  // Match native training: help the silhouette at low resolution without
  // exceeding the collision radius or drawing the model through scenery.
  const distance = camera.position.distanceTo(model.position);
  const projected = modelRadius * renderer.domElement.height * camera.projectionMatrix.elements[5];
  if (projected > 0) model.scale.setScalar(clamp(5 * distance / projected, 1, collisionRadius / modelRadius));
}

function explosion({ ctx, world, player }, point) {
  // Native combat.explode also applies damage and operates on the hotel.
  // Here the worker owns damage and only the active map supplies the ground.
  const floor = world.groundAt(point.x, point.z, point.y + .3);
  ctx.fx.explosion(point, Number.isFinite(floor) ? floor : point.y);
  ctx.audio.explosion(point);
  const distance = player.eye.distanceTo(point);
  if (distance < 22) player.addShake(clamp(1.25 - distance / 18, 0, 1));
  if (distance < 6) ctx.audio.tinnitus(clamp(1.1 - distance / 6, 0, 1));
}

export function createGrenadeView(engine) {
  const { gfx, buildGrenade, audio } = engine.ctx;
  return createGrenadeFlights({
    gfx, buildGrenade: () => buildGrenade.call(engine.ctx), sceneLayers: engine.sceneLayers,
    onExplosion: point => explosion(engine, point),
    onBounce: point => audio.grenadeBounce(point),
  });
}

export function createGrenadeFlights({ gfx, buildGrenade, sceneLayers, onExplosion, onBounce }) {
  const flights = new Map();
  const hudBodies = [];
  let hudPhysics;

  // Native HUD reads type and x from physics.bodies for the nearby warning.
  // Overlay just that list for the HUD. Never register a second simulation
  // body, and preserve the native physics object and any unrelated props.
  function hudState(state) {
    if (!flights.size) return state;
    const source = state.physics ?? null;
    if (!hudPhysics || Object.getPrototypeOf(hudPhysics) !== source)
      hudPhysics = Object.create(source, { bodies: { value: hudBodies } });
    let n = 0;
    for (const { model, marker } of flights.values()) {
      model.position.toArray(marker.x);
      hudBodies[n++] = marker;
    }
    const bodies = source?.bodies;
    if (bodies) for (let i = 0; i < bodies.length; i++) hudBodies[n++] = bodies[i];
    hudBodies.length = n;
    return { ...state, physics: hudPhysics };
  }

  function remove({ model }) {
    // buildGrenade clones an existing model. Geometry and materials are shared.
    sceneLayers?.forget(model);
    model.removeFromParent();
    hudBodies.length = 0;
    hudPhysics = null;
  }

  function event({ type, id, pos, bounce, explode }) {
    if (type !== 'grenade' || !Number.isSafeInteger(id) ||
        !Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isFinite)) return;
    let flight = flights.get(id);
    if (explode) {
      if (flight) {
        remove(flight);
        flights.delete(id);
      }
      onExplosion(gfx.camera.position.clone().fromArray(pos));
      return;
    }
    if (!flight) {
      const model = buildGrenade();
      model.position.fromArray(pos);
      model.visible = true;
      fitGrenade(model, gfx);
      gfx.scene.add(model);
      sceneLayers?.share(model);
      flight = {
        model, start: model.position.clone(), end: model.position.clone(), elapsed: 0,
        marker: { type: 'nade', x: [0, 0, 0] },
      };
      flights.set(id, flight);
    }
    if (bounce) {
      // Hit the actual point of contact before interpolating the rebound.
      flight.model.position.fromArray(pos);
      onBounce(flight.model.position.clone());
    }
    flight.start.copy(flight.model.position);
    flight.end.fromArray(pos);
    flight.elapsed = 0;
  }

  function update(dt) {
    for (const flight of flights.values()) {
      const { model, start, end } = flight;
      flight.elapsed = Math.min(sampleTime, flight.elapsed + dt);
      model.position.lerpVectors(start, end, flight.elapsed / sampleTime);
      model.rotation.x += dt * 9;
      model.rotation.z += dt * 6;
      fitGrenade(model, gfx);
    }
  }

  function reset() {
    for (const flight of flights.values()) remove(flight);
    flights.clear();
  }

  return { event, update, hudState, reset };
}
