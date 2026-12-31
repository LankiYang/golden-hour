import { createSceneDisposer } from '../scene-disposer.js';
import { k9Icon } from '../k9-icon.js';

// The two mechanical dogs each use one moving armour batch and one set of
// unlit team lights. Joints are local transforms, never individual draws.
function dogRig(T, friendly) {
  const shell = 0x766f5e, dark = 0x23272b, steel = 0xb2ada0, rubber = 0x13191d;
  const light = friendly ? 0x5ae9ff : 0xff4525;
  const root = new T.Group(), bones = new T.Group(), parts = [[], []], legs = [];
  root.name = friendly ? 'K9 ally' : 'K9 hostile';
  root.visible = false;
  function joint(parent, x, y, z) {
    const node = new T.Object3D();
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  }
  function plate(parent, color, x, y, z, w, h, d, pitch = 0) {
    const node = joint(parent, x, y, z);
    node.scale.set(w, h, d);
    node.rotation.x = pitch;
    parts[Number(color === light)].push({ node, color });
    return node;
  }

  const body = joint(bones, 0, .46, 0), head = joint(body, 0, .19, -.34);
  plate(body, dark, 0, .02, 0, .285, .22, .65);
  plate(body, shell, 0, .04, -.18, .34, .32, .31, -.12);
  plate(body, shell, 0, .02, .235, .31, .26, .22, .12);
  plate(body, dark, 0, .15, .045, .23, .095, .34, .08);
  for (let i = 0; i < 3; i++) plate(body, light, 0, .208 - i * .006, -.07 + i * .07, .15, .012, .026, .08);
  plate(body, dark, 0, .13, -.275, .19, .19, .27, .55);
  plate(head, shell, 0, 0, 0, .25, .215, .23);
  plate(head, rubber, 0, .012, -.088, .256, .083, .092);
  plate(head, light, 0, .02, -.136, .2, .028, .012);
  plate(head, steel, 0, -.05, -.15, .15, .073, .15, -.18);
  plate(head, rubber, 0, -.045, -.219, .093, .058, .04);
  const jaw = plate(head, dark, 0, -.105, -.126, .128, .042, .162);
  const tail = joint(body, 0, .048, .306);
  plate(tail, dark, 0, 0, .118, .056, .062, .273);
  plate(tail, steel, 0, -.038, .282, .04, .045, .12, .68);
  for (const side of [-1, 1]) {
    plate(head, dark, side * .081, .136, .043, .072, .138, .067, .23).rotation.z = -.28 * side;
    plate(head, shell, side * .083, .19, .05, .048, .089, .044, .23).rotation.z = -.28 * side;
    for (const end of [-1, 1]) {
      const thigh = joint(body, side * .165, 0, end * .224);
      const shin = joint(thigh, 0, -.24, 0), paw = joint(shin, 0, -.24, 0);
      plate(thigh, dark, 0, 0, 0, .12, .156, .165);
      plate(thigh, shell, 0, -.099, 0, .099, .207, .132);
      plate(thigh, light, side * .062, 0, 0, .008, .042, .095);
      plate(shin, rubber, 0, 0, 0, .083, .09, .093);
      plate(shin, steel, 0, -.104, 0, .05, .182, .055);
      plate(shin, dark, 0, -.185, 0, .068, .097, .071);
      plate(paw, rubber, 0, 0, -.024, .095, .069, .137);
      legs.push({ thigh, shin, paw, side, end });
    }
  }

  // Round the edges of one unit plate before instancing all the pieces.
  const shape = new T.BoxGeometry(1, 1, 1, 3, 3, 3);
  const { position, normal } = shape.attributes;
  const p = new T.Vector3(), n = new T.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    n.copy(p).clampScalar(-.34, .34);
    p.sub(n).normalize();
    normal.setXYZ(i, p.x, p.y, p.z);
    n.addScaledVector(p, .16);
    position.setXYZ(i, n.x, n.y, n.z);
  }
  const meshes = parts.map((batch, index) => {
    const material = index ? new T.MeshBasicMaterial({ toneMapped: false }) :
      new T.MeshStandardMaterial({ metalness: .29, roughness: .64 });
    const mesh = new T.InstancedMesh(shape, material, batch.length);
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.castShadow = mesh.receiveShadow = !index;
    mesh.boundingSphere = new T.Sphere(new T.Vector3(0, .45, 0), 1.2);
    batch.forEach(({ color }, i) => mesh.setColorAt(i, new T.Color(color)));
    root.add(mesh);
    return mesh;
  });
  let stride = 0, bite = 0, run = 0;
  function update(dt, dog, time, frame) {
    if (!dog) { root.visible = false; stride = bite = run = 0; return; }
    const blend = root.visible ? 1 - Math.exp(-42 * dt) : 1;
    root.visible = true;
    // On the first frame of a deployment the interpolation history may
    // still predate the dog. Never interpolate across a spawn or removal.
    const b = frame?.b.classic?.k9.find(unit => unit.owner === dog.owner) ?? dog;
    const a = frame?.a.classic?.k9.find(unit => unit.owner === dog.owner) ?? b;
    const t = frame?.t ?? 1, angle = b.yaw - a.yaw;
    root.position.lerpVectors(a, b, t);
    root.rotation.y = a.yaw + Math.atan2(Math.sin(angle), Math.cos(angle)) * t;
    run += (Number(dog.moving) - run) * blend;
    bite += (Number(dog.attacking) - bite) * blend;
    stride += 22 * dt * run;
    body.position.y = .452 + .018 * run * Math.cos(2 * stride) + .038 * bite;
    head.rotation.x = .06 * Math.sin(time * 3) - .11 * run - .37 * bite;
    head.position.z = -.34 - .053 * bite;
    jaw.rotation.x = -.44 * bite;
    tail.rotation.set(-.48 + .37 * run, .32 * Math.sin(time * 6), 0);
    // Solve two equal links to keep each paw level in the stance phase.
    // Diagonal pairs move together, with elbows and hocks bending oppositely.
    for (const { thigh, shin, paw, side, end } of legs) {
      const phase = stride + (side === end ? Math.PI : 0);
      const lift = Math.max(0, Math.sin(phase)) * .108 * run + (end < 0 ? .14 * bite : 0);
      const drop = body.position.y - .035 - lift;
      const reach = .161 * Math.cos(phase) * run + (end < 0 ? .235 * bite : 0);
      const aim = Math.atan2(reach, drop), bend = end * Math.acos(Math.min(1, Math.hypot(reach, drop) / .48));
      thigh.rotation.x = aim + bend;
      shin.rotation.x = -2 * bend;
      paw.rotation.x = bend - aim;
    }
    bones.updateMatrixWorld();
    for (let j = 0; j < meshes.length; j++) {
      const mesh = meshes[j], batch = parts[j];
      for (let i = 0; i < batch.length; i++) mesh.setMatrixAt(i, batch[i].node.matrixWorld);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  return { root, update };
}

function text(element, next) {
  if (element.textContent !== next) element.textContent = next;
}
const percent = value => Math.floor(value * 100) + '%';
const stances = { stand: '卧倒 / 移动飞扑', dive: '飞扑', bellyslide: '滑行', prone: '起身' };

export function createClassicView({ THREE: T, gfx, root, device, bindingLabel }) {
  const doc = root.ownerDocument, { camera, scene } = gfx, group = new T.Group();
  const dogs = [dogRig(T, true), dogRig(T, false)];
  group.add(dogs[0].root, dogs[1].root);
  const release = createSceneDisposer(group);
  const point = new T.Vector3(), dir = new T.Vector3();
  const layer = doc.createElement('div');
  layer.id = 'classic-hud';
  function add(parent, tag, cls) {
    const e = doc.createElement(tag);
    e.className = cls;
    parent.append(e);
    return e;
  }
  const panel = add(layer, 'div', 'classic-panel');
  panel.append(k9Icon(doc));
  const key = add(panel, 'kbd', ''), status = add(panel, 'b', ''), meter = add(panel, 'i', '');
  const dive = add(panel, 'kbd', ''), hint = add(panel, 'span', '');
  const prompt = add(layer, 'div', 'classic-prompt');
  prompt.setAttribute('role', 'status');
  const arrow = add(prompt, 'i', ''), message = add(prompt, 'span', '');
  arrow.textContent = '↑';
  const callTouch = root.querySelector('[data-key=k9]'), diveTouch = root.querySelector('[data-key=dive]');
  for (const [index, dog] of dogs.entries()) {
    dog.tag = add(layer, 'div', 'classic-tag ' + (index ? 'enemy' : 'friend'));
    dog.tag.append(k9Icon(doc));
    dog.hp = add(dog.tag, 'i', '');
    dog.tag.hidden = true;
  }
  const edge = add(layer, 'div', 'classic-edge');
  root.append(layer);
  scene.add(group);
  let world, seconds, remaining, cue, danger, roll;
  function event(e, me) {
    if (e.type !== 'k9' || !me) return;
    const foe = e.team !== me.team;
    const notice = foe ? ({ spawn: '敌方 K9 出动', destroyed: '敌方 K9 已击毁', depleted: '敌方 K9 已撤离' }) :
      ({ ready: 'K9 可呼叫', charging: 'K9 充能中', active: 'K9 正在作战', spawn: '我方 K9 出动',
        destroyed: '我方 K9 被击毁', depleted: 'K9 电量耗尽' });
    if (!notice[e.action]) return;
    cue = notice[e.action];
    danger = foe && e.action === 'spawn';
    remaining = 2;
  }
  function marker(dog, enemy, alive) {
    const { root: model, tag, hp } = dogs[Number(enemy)];
    if (!alive || !dog) { if (!tag.hidden) tag.hidden = true; return; }
    point.copy(model.position);
    point.y += .46;
    dir.subVectors(point, camera.position);
    const distance = dir.length();
    point.y += .56;
    point.project(camera);
    // Projected labels belong inside the play field. Never paint over the
    // minimap, team scores, health, ammo or the charge strip. The radar
    // and nearby warning still track dogs outside this rectangle.
    const inHud = point.y < -.68 || point.y > .72 || (point.x < -.56 && point.y > .30);
    if (distance < .5 || distance > 45 || Math.abs(point.x) > .94 || inHud ||
        Math.abs(point.z) > 1 || (enemy && world?.raycast(camera.position, dir.normalize(), distance))) {
      if (!tag.hidden) tag.hidden = true;
      return;
    }
    if (tag.hidden) tag.hidden = false;
    tag.style.left = (50 + 50 * point.x).toFixed(2) + '%';
    tag.style.top = (50 - 50 * point.y).toFixed(2) + '%';
    hp.style.transform = 'scaleX(' + dog.hp / 100 + ')';
  }
  function update(dt, state) {
    const { me, classic } = state;
    const live = state.phase === 'live' && !!classic;
    layer.hidden = !classic || state.phase === 'over';
    if (!classic) return;
    seconds += dt;
    const own = live && classic.k9?.find(dog => dog.team === me.team);
    const foe = live && classic.k9?.find(dog => dog.team !== me.team);
    const { k9Charge, stance } = classic;
    const moving = stance === 'dive' || stance === 'bellyslide';
    roll = me.alive ? T.MathUtils.damp(roll, moving ? -.085 : 0, 16, dt) : 0;
    camera.rotation.z += roll;
    camera.updateMatrixWorld();
    dogs[0].update(dt, own, seconds, state.snapshots);
    dogs[1].update(dt, foe, seconds, state.snapshots);
    marker(own, false, me.alive);
    marker(foe, true, me.alive);

    const pad = device() === 'gamepad';
    text(key, pad ? '←' : bindingLabel('k9') ?? 'B');
    text(dive, pad ? '↓' : bindingLabel('dive') ?? 'X');
    text(hint, stances[stance]);
    const charge = own ? own.battery : k9Charge, ready = !own && charge >= 1;
    text(status, own ? 'K9 电量 ' + percent(charge) : ready ? '呼叫 K9' : 'K9 ' + percent(charge));
    meter.style.transform = 'scaleX(' + charge + ')';
    panel.classList.toggle('ready', ready);
    if (callTouch) {
      text(callTouch, ready ? '呼叫' : 'K9\n' + percent(charge));
      callTouch.classList.toggle('ready', ready);
      text(diveTouch, stance === 'prone' ? '起身' : '飞扑');
    }
    remaining -= dt;
    const distance = foe ? Math.hypot(foe.x - me.x, foe.y - me.y, foe.z - me.z) : Infinity;
    const near = distance < 12 && me.alive;
    const obstructed = live && me.alive && stance === 'prone' && classic.riseBlocked;
    prompt.hidden = !near && !obstructed && remaining <= 0;
    prompt.classList.toggle('danger', near || (remaining > 0 && danger));
    arrow.hidden = !near;
    edge.hidden = !near;
    if (near) {
      const bearing = Math.atan2(foe.x - me.x, me.z - foe.z) + me.yaw;
      const x = Math.sin(bearing), y = -Math.cos(bearing), scale = 50 / Math.max(Math.abs(x), Math.abs(y));
      edge.style.setProperty('--x', (50 + x * scale).toFixed(1) + '%');
      edge.style.setProperty('--y', (50 + y * scale).toFixed(1) + '%');
      arrow.style.transform = 'rotate(' + bearing + 'rad)';
    }
    text(message, near ? '敌方 K9 · ' + Math.ceil(distance) + ' 米' :
      obstructed && remaining <= 0 ? '上方有遮挡，爬出后起身' : cue);
  }
  function reset() {
    seconds = remaining = roll = 0;
    cue = '';
    danger = false;
    layer.hidden = true;
    for (const dog of dogs) dog.update(0, null);
  }
  reset();
  return {
    event, update, reset, prepare(value) { world = value; },
    radar(state, mark, me) {
      for (const dog of state.classic.k9 ?? []) {
        const friend = dog.team === me.team;
        if (friend || Math.hypot(dog.x - me.x, dog.z - me.z) < 12)
          mark(dog.x, dog.z, 1.1, friend ? '#67e5ff' : '#ff5740', true);
      }
    },
    stats() { return { k9Actors: dogs.filter(dog => dog.root.visible).length }; },
    dispose() { group.removeFromParent(); layer.remove(); release(); },
  };
}
