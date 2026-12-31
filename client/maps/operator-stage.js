// Maintain the same apparent size at all render scales. In compact layouts
// where the panels stack, keep the head and rifle in the open centre.
export function frameOperator(camera, aspect, layout) {
  const phone = layout === 'portrait';
  const wide = layout === 'wide';
  const distance = phone ? Math.max(5.45, 2.22/aspect) : wide ? 4.47 : 4.34;
  const centre = phone ? 1.29 : wide ? 1.01 : .991;
  const x = phone ? 0 : -.039 * distance * aspect * Math.tan(camera.fov*Math.PI/360) * 2;
  camera.aspect = aspect;
  camera.position.set(x, 1.04, distance);
  camera.lookAt(x, centre, 0);
  camera.updateProjectionMatrix();
}

// One close shadow frustum in the desktop lobby. Preserve both the match
// quality settings and any pending request to repaint a static map shadow.
export function renderLobbyStage(renderer, stage, camera, castShadows, T) {
  if (!castShadows) return renderer.render(stage, camera);
  const shadows = renderer.shadowMap;
  const { enabled, type, needsUpdate } = shadows;
  try {
    shadows.enabled = true;
    shadows.type = T.PCFShadowMap;
    shadows.needsUpdate = true;
    renderer.render(stage, camera);
  } finally {
    shadows.enabled = enabled;
    shadows.type = type;
    shadows.needsUpdate = needsUpdate;
  }
}

// The host supplies the lit apron and the display actor. Only this stage
// owns the menu camera, and it never changes the logical viewport size.
export function createOperatorStage({ THREE: T, renderer, mobile, getGameScale, installApron, createOperator }) {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(31, 1, .05, 24);
  const castShadows = !mobile;
  const fit = installApron(T, scene, castShadows);
  const { root, pose, syncLoadout } = createOperator(T);
  root.traverse(part => {
    if (!part.isMesh) return;
    part.castShadow = part.receiveShadow = true;
    part.frustumCulled = false;
  });
  scene.add(root);

  const size = new T.Vector2();
  let elapsed = 0, last, width, height, lastLayout, lease;
  let lobbyScale, gameScale;

  // The settings page can choose exactly the lobby's temporary ratio.
  // In that case the host has resized its targets even if the ratio looks unchanged.
  function ownsScale(current) {
    return current === lobbyScale && current !== getGameScale?.();
  }

  // The match composer owns the gameplay resolution. Supersample only
  // the lighter desktop scene, within the original two-megapixel budget.
  function displayScale(pixels) {
    const current = renderer.getPixelRatio();
    const changed = current !== gameScale && !ownsScale(current);
    if (changed) gameScale = current;
    lobbyScale = Math.max(gameScale, Math.min(1.35, Math.sqrt(2e6 / pixels)));
    if (current === lobbyScale) return changed;
    renderer.setPixelRatio(lobbyScale);
    return true;
  }

  function pause() {
    if (last === undefined && lobbyScale === undefined) return;
    if (lobbyScale !== undefined && gameScale !== lobbyScale && ownsScale(renderer.getPixelRatio()))
      renderer.setPixelRatio(gameScale);
    last = lobbyScale = undefined;
    syncLoadout(false);
  }

  function invalidateFrame() {
    last = undefined;
  }

  // The gunsmith can own the next frame after a resize or a GPU restore.
  // Apply the same temporary resolution without submitting a lobby pass.
  function prepareDisplay() {
    if (lease) return;
    renderer.getSize(size);
    return !mobile && size.x > 0 && size.y > 0 && displayScale(size.x * size.y);
  }

  function draw(now, layout, moving) {
    if (lease) return;
    const rescaled = prepareDisplay();
    if (!size.x || !size.y) return pause();
    renderer.getDrawingBufferSize(size);
    if (!size.x || !size.y) return pause();

    // Even an equal-aspect resize clears the buffer. Never throttle its
    // first frame, including a reduced-motion frame at timestamp zero.
    const resize = last === undefined || rescaled || width !== size.x || height !== size.y || lastLayout !== layout;
    if (!resize && now - last < (moving ? 28 : 95)) return;
    if (moving && last !== undefined) elapsed += Math.min(.1, (now - last) / 1000);
    if (resize) {
      width = size.x;
      height = size.y;
      lastLayout = layout;
      frameOperator(camera, width / height, layout);
      fit(camera.aspect);
    }
    syncLoadout(true);
    pose(elapsed);
    renderer.info.reset();
    renderer.setRenderTarget(null);
    renderer.clear();
    renderLobbyStage(renderer, scene, camera, castShadows, T);
    last = now;
  }

  function borrow() {
    if (lease) throw Error('当前画面正在使用中。');
    pause();
    function release() {
      // The borrower restores the latest viewport and quality. An old
      // release must never resume drawing over the next match.
      if (lease === release) lease = undefined;
    }
    lease = release;
    return release;
  }

  return { scene, camera, draw, pause, prepareDisplay, invalidateFrame, borrow, get borrowed() { return !!lease; } };
}
