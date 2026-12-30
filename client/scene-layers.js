// Asset ownership, independent of map IDs and gameplay modes. A map adapter
// can replace scenery without changing the visibility of actors or effects.
export class SceneLayers {
  constructor(scene, suspend) { this.scene = scene; this.suspend = suspend; this.owners = new Map(); }
  share(...objects) {
    for (let object of objects) {
      if (!object) continue;
      while (object.parent && object.parent !== this.scene) object = object.parent;
      if (object !== this.scene && this.scene.children.includes(object)) this.owners.set(object, 'shared');
    }
    return this;
  }
  captureMap() {
    for (const object of this.scene.children)
      if (!this.owners.has(object)) this.owners.set(object, 'map');
    return this;
  }
  forget(object) { this.owners.delete(object); }
  hideMap() {
    const { scene } = this;
    const saved = [...this.owners].filter(([, owner]) => owner === 'map').map(([object]) => [object, object.visible]);
    const suspended = this.suspend?.();
    const previous = scene.ghHiddenMapRoots;
    scene.ghHiddenMapRoots = new Set(saved.map(([object]) => object));
    const enforce = () => { for (const [object] of saved) object.visible = false; };
    const show = () => { for (const [object, visible] of saved) object.visible = visible; };
    enforce();
    let restored = false;
    return { enforce, show, afterCapture() {
      if (restored) return;
      enforce();
      suspended?.afterCapture?.();
    }, restore() {
      if (restored) return;
      restored = true;
      try { suspended?.resume(); }
      finally {
        show();
        scene.ghHiddenMapRoots = previous;
      }
    } };
  }
}

export function nativeSceneLayers(training, nativeScene, { vm, fpbody } = {}) {
  const { gfx, glass, fx, match } = training;
  const layers = new SceneLayers(gfx.scene, () => nativeScene?.suspend?.(training));
  layers.share(gfx.camera, fpbody?.op?.root, fpbody?.view, fpbody?.rest, fpbody?.pud,
    vm?.laserDot, glass?.shards,
    fx?.p?.mesh, fx?.distort?.mesh, fx?.decals?.mesh, ...(fx?.lights || []).map(entry => entry.l));
  for (const bot of match.bots)
    for (const rig of bot.rigs) layers.share(rig.root);
  for (const rig of match.k9?.rigs?.() || []) layers.share(rig.root);
  return layers.captureMap();
}
