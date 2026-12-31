// A turntable on the existing training surface. The kit remains the only
// owner of the mesh resources. No second context, map pass or idle loop.
export function createGunsmithPreview(T, renderer, { background = 0x172630, light = 1 } = {}) {
  const scene = new T.Scene(), camera = new T.OrthographicCamera(-1, 1, 1, -1, .01, 20);
  const pivot = new T.Group(), size = new T.Vector3(), center = new T.Vector3();
  scene.background = new T.Color(background);
  const key = new T.DirectionalLight(0xffedd5, 2.75 * light);
  const edge = new T.DirectionalLight(0xb6ddff, 3.6 * light);
  const fill = new T.DirectionalLight(0xc5e4ff, 1.4 * light);
  key.position.set(-3, 5, 3);
  edge.position.set(1, 3, -3);
  fill.position.set(3, -1, 4);
  camera.position.z = 8;
  scene.add(pivot, key, edge, fill, new T.HemisphereLight(0xd6e8ff, 0xe7d7cb, 1.85 * light));
  let mesh;
  function clear() {
    pivot.clear();
    mesh = null;
  }
  function render(model, { element, yaw, roll, tilt = 0, rect = element.getBoundingClientRect() }) {
    // While the shell loads a new weapon, never show the previous one under
    // the new name. Rendering the empty scene also evicts its last draw list.
    if (!model) {
      clear();
      renderer.info.reset();
      renderer.render(scene, camera);
      return;
    }
    if (mesh?.geometry !== model.mesh.geometry) {
      pivot.clear();
      mesh = new T.Mesh(model.mesh.geometry, model.mesh.material);
      const g = mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      g.boundingBox.getSize(size);
      g.boundingBox.getCenter(center);
      mesh.position.copy(center).negate();
      pivot.add(mesh);
    }
    // Yaw around the receiver. Rolling around the bore exposes the top rail
    // and magazine without letting a long barrel cut through the control panel.
    pivot.rotation.set(0, Math.PI / 2 + yaw, roll, 'YXZ');
    const { clientWidth: w, clientHeight: h } = renderer.domElement;
    if (!rect.width || !rect.height || !w || !h) return;
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const width = Math.hypot(size.z, size.x);
    const height = Math.hypot(size.y, size.x);
    const pixels = .91 * Math.min(rect.width / width, rect.height / height);
    camera.rotation.z = -tilt;
    camera.left = -x / pixels;
    camera.right = (w - x) / pixels;
    camera.top = y / pixels;
    camera.bottom = (y - h) / pixels;
    camera.updateProjectionMatrix();
    renderer.info.reset();
    renderer.render(scene, camera);
    return { mesh, camera };
  }
  return { render, clear };
}
