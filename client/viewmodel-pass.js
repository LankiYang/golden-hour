// The host sets vmPass.enabled before the HUD update. Borrow only the colour
// pass inputs. Its velocity pass reads gfx.vmScene directly and would still
// sample the native arms, so suspend that pass for the same interval.
export function createViewmodelPass(gfx) {
  let pass, blur, originalScene, originalCamera, blurEnabled, current;

  function restore() {
    if (!pass) return;
    if (pass.scene === current.scene) pass.scene = originalScene;
    if (pass.camera === current.camera) pass.camera = originalCamera;
    if (blur && !blur.enabled) blur.enabled = blurEnabled;
    pass = blur = originalScene = originalCamera = current = null;
  }

  function present(view) {
    // Quality changes and context restoration can replace the composer.
    const next = gfx.vmPass;
    if (pass && (pass !== next || blur !== gfx.vmBlurPass)) restore();
    let layer;
    if (next?.scene && next.camera && next.enabled !== false) {
      try {
        layer = view?.preparePass?.();
      } catch (error) {
        globalThis.GHDiagnostics?.record('viewmodel-pass-fallback', error?.name);
      }
    }
    if (!layer?.scene || !layer.camera) {
      restore();
      return false;
    }
    if (!pass) {
      pass = next;
      originalScene = pass.scene;
      originalCamera = pass.camera;
      blur = gfx.vmBlurPass;
      blurEnabled = blur?.enabled;
    }
    current = layer;
    pass.scene = layer.scene;
    pass.camera = layer.camera;
    if (blur) blur.enabled = false;
    return true;
  }

  return { present, restore };
}
