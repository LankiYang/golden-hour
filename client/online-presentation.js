// The original room owns transport, input, deployment and the frame clock.
// Only modes with seat-based HUD and spectator support opt into the layer.
const loopback = hostname => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

export function previewOnlineEngine(hostname, renderer) {
  return renderer === 'engine' && loopback(hostname);
}

export function previewOnlineActors(hostname, renderer) {
  return renderer === 'standalone' && loopback(hostname);
}

// RoomScene has already matched the catalog, map files and mode ID. An
// adapter must explicitly support borrowed actor layers and seat-only remotes.
const supported = ({ scene, mode }) => scene?.sharedActorLayer === true && mode?.independentActors === true;
const loadActors = async options => {
  const { createOnlineActorView } = await import('./online-actor-view.js');
  options.signal.throwIfAborted();
  return createOnlineActorView(options);
};
const loadViewmodel = async options => {
  const { createOnlineViewmodel } = await import('./online-viewmodel.js');
  options.signal.throwIfAborted();
  return createOnlineViewmodel(options);
};

export function prepareOnlineActors(context, { create = loadActors, timeout = 5000, loadModel } = {}) {
  return mountView(context, {
    create, timeout, loadModel, key: 'onlineActorView',
    attach: view => context.engine.setOnlineActorView(view),
  });
}

export async function prepareOnlinePresentation(context, {
  actors = loadActors, weapon = loadViewmodel, timeout = 5000,
} = {}) {
  if (!supported(context)) return;
  const { engine, signal } = context;
  // A room owns the GLB source. Concurrent first- and third-person builds
  // share one download and decode, with independently disposable variants.
  const fetcher = (url, init) => fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  const loadModel = async options => {
    const { loadWeaponModel } = await import('./weapon-model.js');
    options.signal.throwIfAborted();
    return loadWeaponModel({ ...options, fetcher, signal });
  };
  const layers = await Promise.all([
    prepareOnlineActors(context, { create: actors, timeout, loadModel }),
    mountView(context, { create: weapon, timeout, loadModel, key: 'onlineViewmodel',
      attach(view) { engine.onlineViewmodel = view; } }),
  ]);
  return () => { while (layers.length) layers.pop()?.(); };
}

async function mountView(context, { create, timeout, key, attach, loadModel }) {
  if (!supported(context)) return;
  const { engine, signal } = context;
  signal.throwIfAborted();
  const { gfx, policy } = engine.runtime;
  const canvas = gfx.renderer.domElement;
  const lifetime = new AbortController();
  let view, timer, ended = false;
  const lost = () => view?.contextLost();
  function release() {
    if (ended) return;
    ended = true;
    signal.removeEventListener('abort', release);
    canvas.removeEventListener('webglcontextlost', lost);
    if (view && engine[key] === view) attach(null);
    lifetime.abort();
    view?.dispose();
  }
  signal.addEventListener('abort', release, { once: true });
  try {
    // A stalled optional download must not hold the room at scene-ready.
    // A late decode cannot own the next room, even if its fetch ignored abort.
    const cancelled = new Promise((_, reject) => {
      lifetime.signal.addEventListener('abort', () => reject(lifetime.signal.reason), { once: true });
      timer = setTimeout(release, timeout);
    });
    const prepared = Promise.resolve().then(() => {
      lifetime.signal.throwIfAborted();
      return create({ engine, THREE: engine.three, gfx, layers: engine.sceneLayers, policy,
        cooperative: !!context.mode.cooperative, signal: lifetime.signal, loadModel });
    }).then(result => {
      if (ended) result.dispose();
      else view = result;
    });
    await Promise.race([prepared, cancelled]);
    lifetime.signal.throwIfAborted();
    attach(view);
    canvas.addEventListener('webglcontextlost', lost);
    return release;
  } catch (error) {
    release();
    signal.throwIfAborted();
    globalThis.GHDiagnostics?.record('online-presentation-fallback', key + ':' + error?.name);
  } finally {
    clearTimeout(timer);
  }
}
