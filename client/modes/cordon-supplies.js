import { mapProfile } from '../maps/map-profiles.js';

const angleDelta = (target, source) => Math.atan2(Math.sin(target - source), Math.cos(target - source));

function createRain(THREE, weather) {
  const rainGeo = new THREE.BufferGeometry();
  const drops = new Float32Array(600 * 6);
  for (let i = 0; i < drops.length; i += 6) {
    drops[i] = Math.random() * 26 - 13;
    drops[i+1] = Math.random() * 15;
    drops[i+2] = Math.random() * 26 - 13;
    drops[i+3] = drops[i] + .035;
    drops[i+4] = drops[i+1] - .32;
    drops[i+5] = drops[i+2];
  }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(drops, 3));
  const rainMat = new THREE.LineBasicMaterial({ color: 0xbbddff, transparent: true, opacity: .23, depthWrite: false });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.frustumCulled = false;
  weather.add(rain);
  return {
    update(camera, dt) {
      rain.position.set(camera.position.x, camera.position.y - 3, camera.position.z);
      for (let i = 1; i < drops.length; i += 6) {
        drops[i] = (drops[i] + 15 - Math.min(dt, .1) * 14) % 15;
        drops[i+3] = drops[i] - .32;
      }
      rainGeo.attributes.position.needsUpdate = true;
    },
    dispose() {
      rain.removeFromParent();
      rainGeo.dispose();
      rainMat.dispose();
    },
  };
}

// Both scene hosts own their input listeners and clock. A hidden tab or
// pause must never make a drone teleport or leave its light behind.
export function createCordonSupplies({ gfx, layers, radar }, { THREE, props }, mapId) {
  const root = new THREE.Group();
  const markerRadius = .17, forward = new THREE.Vector3();
  const markerGeo = new THREE.OctahedronGeometry(markerRadius);
  const markerMat = new THREE.MeshBasicMaterial({ color: 0xff633d, depthTest: false, depthWrite: false });
  const markers = new THREE.InstancedMesh(markerGeo, markerMat, 22);
  markers.count = 0;
  markers.frustumCulled = false;
  markers.renderOrder = 100;
  const matrix = new THREE.Matrix4();
  const weather = new THREE.Group();
  const torch = new THREE.SpotLight(0xdbe5ff, 0, 38, .36, .92, 1.1);
  torch.position.set(.07, -.085, -.25);
  torch.target.position.set(.02, -.03, -12);
  gfx.camera.add(torch, torch.target);
  weather.add(markers);
  const rain = mapProfile(mapId).rain ? createRain(THREE, weather) : null;
  gfx.scene.add(weather);
  layers?.share(weather);
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.9, 3, 64),
    new THREE.MeshBasicMaterial({ color: 0x7fc4ff, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  const drone = props.drone.root;
  const yoke = drone.getObjectByName('yoke'), head = drone.getObjectByName('head');
  const aim = new THREE.Vector3(), destination = new THREE.Vector3();
  const search = new THREE.SpotLight(0xc3e5ff, 0, 40, .33, .74, 1.55);
  search.target = new THREE.Object3D();
  weather.add(search, search.target);
  let lastFlight;
  const motors = [0, 1, 2, 3].map(i => drone.getObjectByName('rotor' + i));
  const cargo = new THREE.Group();
  cargo.add(props.ammo.root.clone(), props.med.root.clone());
  ring.visible = drone.visible = cargo.visible = false;
  weather.add(drone, cargo, ring);
  const beam = new THREE.CylinderGeometry(.033, .033, 1.3, 8);
  const colors = { ammo: 0xffab39, med: 0x38ef98 };
  const materials = {};
  for (const [kind, color] of Object.entries(colors)) {
    materials[kind] = new THREE.MeshBasicMaterial({ color });
  }
  gfx.scene.add(root);
  layers?.share(root);
  return {
    toggleTorch() { torch.intensity = torch.intensity ? 0 : 150; },
    reset() {
      torch.intensity = search.intensity = markers.count = 0;
      ring.visible = drone.visible = cargo.visible = false;
      for (const item of root.children) item.visible = false;
      lastFlight = null;
    },
    get drone() { return drone.position; },
    get torch() { return torch.intensity > 0; },
    update(state, dt, enemies = [], elapsed = 0) {
      const items = state?.supplies || [];
      const scan = state?.self?.scan > elapsed;
      const flight = state?.flight;
      const zone = state?.relay;
      ring.visible = !!zone;
      if (zone) {
        ring.position.set(...zone.point);
        ring.position.y += .055;
        ring.material.color.setHex(zone.status === '清除圈内感染者' ? 0xff5035 : 0x7fc4ff);
      }
      drone.visible = !!flight;
      search.intensity = 0;
      cargo.visible = false;
      if (flight) {
        const age = flight.age + elapsed;
        const [x,y,z] = flight.target;
        const patrol = flight.job === 'scan';
        if (patrol) {
          destination.set(...flight.position);
          const fresh = !lastFlight || lastFlight.job !== flight.job || lastFlight.age > flight.age;
          if (fresh) drone.position.copy(destination);
          const dx = destination.x-drone.position.x, dz = destination.z-drone.position.z;
          const blend = 1-Math.exp(-Math.min(dt,.12)*10);
          drone.position.lerp(destination,blend);
          if (Math.hypot(dx,dz)>.04)
            drone.rotation.y += angleDelta(Math.atan2(dx,dz),drone.rotation.y)*blend;
          drone.rotation.x = Math.min(.22, Math.hypot(dx,dz)*.08);
          drone.rotation.z = .04*Math.sin(age*2);
          const observer = gfx.camera.position;
          let closest, best = Infinity;
          for (const enemy of enemies) {
            const d = Math.hypot(enemy.x-observer.x,enemy.z-observer.z);
            if (d < best && Math.hypot(enemy.x-drone.position.x,enemy.z-drone.position.z)<34) {
              closest=enemy;
              best=d;
            }
          }
          if (closest && flight.phase === 'patrol') aim.set(closest.x,closest.y+1,closest.z);
          else aim.set(x+4.5*Math.sin(age*.43),.2,z+4.5*Math.cos(age*.31));
          search.position.copy(drone.position);
          search.target.position.lerp(aim,fresh?1:blend);
          search.intensity = flight.phase === 'patrol' ? 210 : 0;
          aim.copy(search.target.position).sub(drone.position);
          if (yoke && head) {
            yoke.rotation.y += angleDelta(Math.atan2(aim.x,aim.z)-drone.rotation.y,yoke.rotation.y)*blend;
            head.rotation.x = Math.min(1.5, Math.atan2(-aim.y,Math.hypot(aim.x,aim.z)));
          }
        } else {
          const travel = Math.max(0,age-4)-Math.max(0,1-age/3);
          drone.position.set(x+7*travel,y+3+4*Math.abs(travel)+.1*Math.sin(age*4),z);
          drone.rotation.set(.06*Math.sin(age*2),Math.PI/2,-.08);
        }
        motors.forEach((motor, i) => { if (motor) motor.rotation.y += dt * (i === 0 || i === 3 ? 65 : -65); });
        cargo.visible = !patrol && age < 4;
        cargo.children[0].visible = flight.job === 'ammo';
        cargo.children[1].visible = flight.job === 'med';
        cargo.position.copy(drone.position);
        cargo.position.y = y + (drone.position.y - y - .4) * (1 - Math.max(0, age - 3) ** 2);
      }
      lastFlight = flight;
      const camera = gfx.camera;
      rain?.update(camera, dt);
      radar?.update(state, enemies, camera.position, drone.position);
      markers.count = 0;
      // Keep distant diamonds at their original world size. Near the eye,
      // target a diameter of 3% of the shorter screen dimension,
      // including when aiming or following a teammate at a different pitch.
      const projection = camera.projectionMatrix.elements;
      const scalePerMetre = .03 / (markerRadius * Math.max(projection[0], projection[5]));
      forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
      for (const enemy of enemies) {
        if (markers.count >= markers.instanceMatrix.count) break;
        const dx = enemy.x - camera.position.x, dz = enemy.z - camera.position.z;
        if (!scan && dx * dx + dz * dz > 9 * 9) continue;
        const y = enemy.y + 2.15;
        const depth = dx * forward.x + (y - camera.position.y) * forward.y + dz * forward.z;
        if (depth <= camera.near) continue;
        const scale = Math.min(1, depth * scalePerMetre);
        markers.setMatrixAt(markers.count++, matrix.makeScale(scale, scale, scale).setPosition(enemy.x, y, enemy.z));
      }
      markers.instanceMatrix.needsUpdate = true;
      while (root.children.length < items.length) {
        const group = new THREE.Group();
        const base = props.ammo.root.clone();
        const glow = new THREE.Mesh(beam, materials.ammo);
        glow.position.y = .72;
        group.add(base, props.med.root.clone(), glow);
        root.add(group);
      }
      root.children.forEach((group, i) => {
        const item = items[i];
        group.visible = !!item;
        if (!item) return;
        group.position.set(...item.pos);
        group.position.y += .025;
        group.children[0].visible = item.kind === 'ammo';
        group.children[1].visible = item.kind === 'med';
        group.children[2].material = materials[item.kind];
      });
    },
    dispose() {
      layers?.forget(root);
      root.removeFromParent();
      torch.removeFromParent();
      torch.target.removeFromParent();
      torch.dispose();
      search.dispose();
      layers?.forget(weather);
      weather.removeFromParent();
      radar?.dispose();
      markers.dispose();
      markerGeo.dispose();
      markerMat.dispose();
      rain?.dispose();
      ring.geometry.dispose();
      ring.material.dispose();
      beam.dispose();
      for (const material of Object.values(materials)) material.dispose();
    },
  };
}
