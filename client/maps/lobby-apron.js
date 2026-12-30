// The distant airfield is a single sRGB plate. Cases, the operator and their
// footprints share a metre-scale ground plane in the lobby scene.
let plate, decoded;
export function preloadApron() {
  if (!plate) {
    const photo = new Image();
    photo.decoding = 'async';
    photo.src = new URL('../../assets/lobby-apron.webp', import.meta.url).href;
    plate = photo.decode().then(() => { decoded = photo; }, () => {});
  }
  return plate;
}

function skylight(T, stage, castShadows) {
  stage.add(new T.HemisphereLight(0xd5e1ff, 0x929bb9, 1.86));
  function sun(tint, strength, x, y, z) {
    const light = new T.DirectionalLight(tint, strength);
    light.position.set(x, y, z);
    stage.add(light);
    return light;
  }
  const key = sun(0xffead8, 3.75, -3.6, 5.9, 2.35);
  key.target.position.y = 1;
  stage.add(key.target);
  key.castShadow = castShadows;
  Object.assign(key.shadow.camera, {left: -1.04, right: 1.04, bottom: -1.04, top: 1.04, near: 4, far: 9});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.normalBias = .003;
  key.shadow.bias = -.00035;
  key.shadow.radius = 2.5;
  key.shadow.intensity = .78;
  sun(0xffbf81, 5.3, -3, 2.1, -4.3);
  sun(0xc3dcff, 5.7, 3, 2.7, -3.0);
}

// Stacked, ribbed transport cases. The entire consignment shares one draw
// and geometry. Mouldings, recessed catches and recessed handles are in
// local case coordinates.
function freight(T) {
  const pieces = [];
  const transform = new T.Matrix4(), block = new T.Matrix4();
  function part(x, y, z, w, h, d, color) {
    block.makeScale(w, h, d).setPosition(x, y, z);
    pieces.push([block.clone().premultiply(transform), color]);
  }
  function crate(x, y, z, yaw, w, h, d, shell) {
    transform.makeRotationY(yaw).setPosition(x, y, z);
    const seam = 0x080d17, rubber = 0x10161e, metal = 0x35393c;
    part(0, (h-.074)/2, 0, w, h-.074, d, shell);
    part(0, h-.075, 0, w+.008, .022, d+.008, seam);
    part(0, h-.036, 0, w+.014, .062, d+.015, shell);
    part(0, .027, 0, w+.008, .035, d+.008, rubber);
    for (const t of [-.45,-.23,.23,.45]) part(w*t, h-.003, 0, .038, .015, d, shell);
    for (const side of [-1, 1]) {
      // side rails, lid ribs, corners and feet
      for (const t of [-.42,-.29,.29,.42]) {
        part(side*w*.5, h*.5, d*t, .024, h-.024, .034, shell);
        part(w*t, h*.5, side*d*.5, .042, h-.03, .028, shell);
      }
      for (const t of [-.45, .45]) {
        part(w*t, .024, side*d*.46, .066, .046, .064, rubber);
        part(w*t, h-.03, side*d*.46, .071, .078, .063, shell);
      }
      const latch = w*side*.355;
      part(latch, h-.085, d*.5+.008, .060, .117, .021, seam);
      part(latch, h-.09, d*.5+.018, .043, .067, .016, metal);
      part(latch, h-.096, d*.5+.027, .033, .040, .010, rubber);
      part(latch, h-.056, d*.5+.026, .048, .009, .008, 0x747773);
      part(side*w*.5, h*.51, 0, .016, .09, d*.4, seam);
      part(side*(w*.5+.012), h*.5, 0, .019, .025, d*.34, metal);
    }
    part(0, h*.51, d*.5, w*.29, .093, .007, seam);
    part(0, h*.51, d*.5+.012, w*.26, .028, .019, metal);
    part(0, h*.51, d*.5+.019, w*.19, .029, .021, rubber);
    part(-.19*w, h*.32, d*.5+.002, w*.1, .035, .005, 0x686b6d);
    part(-.19*w, h*.32, d*.5+.005, w*.084, .019, .003, rubber);
    part(.19*w, h-.036, d*.5+.01, .025, .059, .006, 0xb48448);
  }
  // Keep both aircraft silhouettes clear of the equipment.
  crate(-1.11, 0, -.53, -.21, .96, .375, .54, 0x1d2833);
  crate(-.95, .383, -.54, -.32, .56, .235, .37, 0x242e38);
  crate(1.25, 0, -.77, .27, 1.03, .345, .51, 0x1e2838);
  crate(1.07, .355, -.75, .23, .74, .29, .465, 0x212e3e);
  crate(.92, 0, -.23, -.22, .92, .29, .44, 0x1a2431);

  // Narrow chamfers pick up the rim light along the rounded mouldings.
  const shape = new T.BoxGeometry(1, 1, 1, 3, 3, 3);
  const { position, normal } = shape.attributes;
  const v = new T.Vector3(), n = new T.Vector3();
  const edge = x => Math.abs(x) > .45 ? Math.sign(x) : 0;
  for (let i = 0; i < position.count; ++i) {
    v.fromBufferAttribute(position, i);
    n.set(edge(v.x), edge(v.y), edge(v.z)).normalize();
    v.set(Math.sign(v.x), Math.sign(v.y), Math.sign(v.z)).multiplyScalar(.466).addScaledVector(n, .034);
    position.setXYZ(i, v.x, v.y, v.z);
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  const material = new T.MeshStandardMaterial({ color: 0xadbfda, roughness: .5, metalness: .48 });
  const cases = new T.InstancedMesh(shape, material, pieces.length);
  pieces.forEach(([matrix, tint], i) => {
    cases.setMatrixAt(i, matrix);
    cases.setColorAt(i, new T.Color(tint));
  });
  cases.name = 'Flight cases';
  cases.scale.y = .81;
  return cases;
}

// Soft contact and low-angle shadows on the tarmac, with a denser umbra
// directly below each boot. Bake once, without enabling a shadow pass.
function shadows(T) {
  const surface = document.createElement('canvas');
  surface.width = 768;
  surface.height = 384;
  const ctx = surface.getContext('2d');
  ctx.scale(160, 160);
  ctx.translate(2.4, 1.2);
  function patch(x, z, w, d, rotation, strength) {
    ctx.save();
    ctx.translate(x,z); ctx.rotate(rotation); ctx.scale(w,d);
    const ink = ctx.createRadialGradient(0,0,0,0,0,1);
    ink.addColorStop(0, 'rgba(3,6,12,' + strength + ')');
    ink.addColorStop(.47, 'rgba(3,6,12,' + strength*.72 + ')');
    ink.addColorStop(1, 'rgba(3,6,12,0)');
    ctx.fillStyle = ink;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  }
  patch(0, .13, .6, .37, 0, .72);
  for (const s of [-1,1]) {
    patch(s*.204, .05+s*.051, .136, .257, -.29*s, 1);
    patch(s*.204+.26, .19+s*.051, .52, .125, .46, .56);
    patch(s*1.1, -.28, .91, .59, 0, .96);
    patch(s*.93, -.07, .75, .34, 0, .85);
  }
  const map = new T.CanvasTexture(surface);
  map.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshBasicMaterial({ map, transparent: true,
    depthWrite: false, toneMapped: false });
  const plane = new T.Mesh(new T.PlaneGeometry(4.8, 2.4), mat);
  plane.rotation.x = -Math.PI/2;
  plane.position.y = -.005;
  return plane;
}

export function installApron(T, stage, castShadows) {
  skylight(T, stage, castShadows);
  stage.add(freight(T), shadows(T));
  stage.background = new T.Color(0x627488);
  let aspect = 16 / 9, texture;
  function fit(next) {
    aspect = next;
    if (!texture) return;
    const ratio = texture.image.width / texture.image.height;
    const w = Math.min(1, aspect / ratio), h = Math.min(1, ratio / aspect);
    texture.repeat.set(w, h);
    texture.offset.set((1-w)*.5, (1-h)*.4);
  }
  // A missing optional backdrop must never block a player from the menu.
  function display() {
    if (!decoded) return;
    texture = new T.Texture(decoded);
    texture.colorSpace = T.SRGBColorSpace;
    texture.needsUpdate = true;
    stage.background = texture;
    fit(aspect);
  }
  if (decoded) display();
  else preloadApron().then(display);
  return fit;
}
