// Optional weapon art loads after boot. Characters keep the native geometry,
// materials, animation, ragdoll and hit-volume ownership from the game bundle.
const models = new URL('../assets/models/', import.meta.url);
const nativeShell = new Set(['metal', 'poly', 'furn', 'hardware', 'marks']);

function installCarbine(vm, scene) {
  const parts = Object.fromEntries(['Frame', 'Magazine', 'Stock', 'Muzzle'].map(name => [name, scene.getObjectByName(name)]));
  if (Object.values(parts).some(part => !part)) throw Error('卡宾枪模型缺少外观部件。');
  function apply(gun) {
    // Factory-shell replacements need the standard stock. Other stock shapes
    // and purchased camos retain their own authored surfaces.
    if (gun.id !== 'ar' || !gun.parts?.mag || gun.build.camo !== 'factory' || gun.build.stock !== 'std') return gun;
    const clearShell = node => {
      for (const child of [...node.children]) if (child.isMesh && nativeShell.has(child.name)) node.remove(child);
    };
    clearShell(gun.root);
    // Native folded sights were shaped for the old receiver's fixed bases.
    // The active optical mount and the selected iron sight stay on their
    // original sight line.
    if (gun.build.optic !== 'irons') {
      clearShell(gun.parts.buisFrontArm);
      clearShell(gun.parts.buisRearArm);
    }
    const frame = parts.Frame.clone();
    frame.name = 'hotel-carbine-frame';
    gun.root.add(frame, parts.Stock.clone());
    if (gun.build.muzzle === 'none') gun.root.add(parts.Muzzle.clone());
    if (gun.build.magazine === 'std') {
      const mag = parts.Magazine.clone();
      mag.position.set(0, 0, 0);
      clearShell(gun.parts.mag);
      gun.parts.mag.add(mag);
    }
    return gun;
  }
  const build = vm.ctx.buildGun.bind(vm.ctx);
  vm.ctx.buildGun = (...args) => apply(build(...args));
  for (const gun of Object.values(vm.guns)) apply(gun);
}

export function installCombatModels(GH, injected = {}) {
  const loader = injected.load ? null : Promise.all([import('./vendor/gltf-loader.js'), import('./vendor/meshopt-decoder.js')])
    .then(([{GLTFLoader}, {MeshoptDecoder}]) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder));
  const load = injected.load ?? (name => loader.then(value => value.loadAsync(new URL(name, models).href)));
  const report = (name, promise) => promise.then(() => true, error => {
    console.warn(name + '模型未载入，使用原有外观。', error);
    return false;
  });
  GH.combatModels = report('卡宾枪', load('hotel-carbine.glb').then(({scene}) => installCarbine(GH.debug.vm, scene)))
    .then(carbine => ({operator: true, carbine}));
}
