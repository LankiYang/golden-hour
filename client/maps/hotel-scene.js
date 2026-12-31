// Native training and online play share the hotel. Only this adapter
// bridges its live physics objects to immutable, server-authored boxes.
const key = (min, max) => [...min, ...max].map(v => v.toFixed(4)).join(",");

function bindColliders(boxes, columns) {
  const byBounds = new Map();
  for (const c of columns) {
    if (!c.pane) byBounds.set(key([c.x0, c.y0, c.z0], [c.x1, c.y1, c.z1]), c);
  }
  return boxes.map(box => {
    const nativeCol = byBounds.get(key(box.min, box.max));
    return nativeCol ? { ...box, surf: nativeCol.surf ?? box.surf, nativeCol } : box;
  });
}

function reset(ctx, { menu = false, quiet = menu } = {}) {
  ctx?.fx?.reset?.();
  if (menu) ctx?.glass?.reset?.();
  ctx?.physics?.reset?.();
  ctx?.resetWorld?.();
  if (quiet) ctx?.audio?.lounge?.kill?.();
}

// Only the baked static subtree owns these uploads. Keep CPU arrays and
// images intact for Three to upload on the first visible frame after return.
// Dynamic props, environment targets and shared actors must remain usable.
function releaseStaticUploads(training) {
  const root = training.hotel?.staticRoot;
  if (!root?.traverse) return;
  const resources = new Set(), shared = new Set();
  function visit(node, add) {
    const track = value => (add ? resources : shared).add(value);
    if (node.geometry?.isBufferGeometry) track(node.geometry);
    if (!node.material) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!material) continue;
      for (const texture of Object.values(material)) {
        if (texture?.isTexture && !texture.isRenderTargetTexture && texture.image && texture !== material.envMap)
          track(texture);
      }
      for (const uniform of Object.values(material.uniforms || {})) {
        if (uniform?.value?.isTexture) shared.add(uniform.value);
      }
    }
  }
  root.traverse(node => visit(node, true));
  for (const child of training.gfx.scene.children) {
    if (child !== root) child.traverse?.(node => visit(node, false));
  }
  training.gfx.vmScene?.traverse?.(node => visit(node, false));
  for (const resource of resources) {
    if (!shared.has(resource)) resource.dispose();
  }
}

function suspend(training) {
  const { hotel, physics } = training;
  if (!hotel || !physics) return;
  const { update, inPool, indoor, pool } = hotel;
  const { bodies, props, _cands } = physics;
  releaseStaticUploads(training);
  // The native loop retains references to both objects. Suspend their
  // map-owned data, leaving shared effects and the player rig running.
  Object.assign(hotel, { update: [], inPool: () => false, indoor: () => 0,
    pool: { x0: Infinity, x1: Infinity, z0: Infinity, z1: Infinity, water: -Infinity } });
  Object.assign(physics, { bodies: [], props: [], _cands: [] });
  return {
    // Restoring a lost context can temporarily re-upload the hidden scene.
    afterCapture() { releaseStaticUploads(training); },
    resume() {
      try { physics.reset?.(); }
      finally {
        Object.assign(physics, { bodies, props, _cands });
        Object.assign(hotel, { update, inPool, indoor, pool });
      }
    },
  };
}

export const hotelScene = {
  sharedActorLayer: true,
  trainingMap: { id: 'hotel', clientScene: 'hotel', name: '暮色酒店' },
  preload(boot, base, options) {
    if (options.has("bake") || options.has("procedural-hotel")) return false;
    if (!options.has("bench") && !options.has("autostart")) {
      boot.loadBakedHotel = env => {
        delete boot.loadBakedHotel;
        return deferHotel(env, base);
      };
      return true;
    }
    const job = import("./hotel-baked.js").then(m => m.preloadBakedHotel(base)).catch(() => null);
    // Keep the legacy renderer hook private to the native scene. Releasing
    // it after the first call also drops the original download promise.
    boot.loadBakedHotel = async env => {
      delete boot.loadBakedHotel;
      const { loadBakedHotel } = await import("./hotel-baked.js");
      return loadBakedHotel(env, job);
    };
    return true;
  },
  async install(runtime) {
    if (bridge) {
      bridge.env.world.cols.length = 0;
    } else {
      const { installHotelWood } = await import("./hotel-wood.js");
      installHotelWood(runtime);
    }
  },
  async benchmark(options) {
    const { runHotelBenchmark } = await import("../bench.js");
    return runHotelBenchmark(options);
  },
  async prepare(context) {
    if (!bridge) return null;
    return prepareHotel(context);
  },
  reset, suspend,
  createRuntime({ ctx, training }) {
    return {
      physics: ctx.physics,
      bindColliders: boxes => bindColliders(boxes, training?.world?.cols ?? []),
      inWater: ({ x, y, z }) => !!ctx.hotel?.inPool(x, z) && y < ctx.hotel.pool.water - .25,
      reset: options => reset(ctx, options),
    };
  },
};

// The native renderer keeps references to the original world and navigation
// objects. Start them empty and populate those same objects on first use.
let bridge;
function deferHotel(env, base) {
  const { world, glass, THREE, NavCtor } = env;
  const nav = new NavCtor(world);
  nav.islands = [];
  glass.build();
  // The HUD constructs its two canvases before the renderer exposes the menu.
  // Supply only a layout extent, never insert it into the collision grid.
  world.cols.push({x0:-1,x1:1,y0:0,y1:1,z0:-1,z1:1,noRay:true,noMove:true});
  const hotel = { sun:new THREE.DirectionalLight(), lights:{}, update:[], stairs:[], zones:[], shafts:[],
    pool:{x0:0,x1:0,z0:0,z1:0,water:-Infinity}, inPool:()=>false, indoor:()=>0, resetDress(){}, ripple(){} };
  const slot = bridge = { env, base, hotel, nav, loaded:null, parked:null };
  return { hotel, nav,
    planar: {
      render(...args) { return slot.loaded?.planar?.render(...args); },
      setSize(...args) { return slot.loaded?.planar?.setSize(...args); },
    },
    restoreEnvironment: async () => slot.loaded?.restoreEnvironment(),
  };
}

async function prepareHotel({engine, signal, onProgress}) {
  const slot = bridge;
  if (!slot.loaded) {
    const { env, base, nav, hotel } = slot;
    const { gfx, glass, world } = env;
    onProgress?.({stage:'download',loaded:0,total:1});
    const [{ preloadBakedHotel, loadBakedHotel }, { installHotelWood }] = await Promise.all([
      import("./hotel-baked.js"), import("./hotel-wood.js"),
    ]);
    signal.throwIfAborted();
    const request = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
    const bundle = await preloadBakedHotel(base, (url, opts) => fetch(url, {...opts, signal: request}), {
      signal: request, onProgress,
    }).catch(error => {
      request.throwIfAborted();
      throw Error('酒店地图下载或校验失败，请重试。', { cause: error });
    });
    signal.throwIfAborted();
    if(!bundle) throw Error('酒店地图资源不可用，请重新加载。');
    onProgress?.({stage:'parse'});
    const emptyGlass = glass.intact;
    const result = await loadBakedHotel({...env,setLoading:undefined},bundle);
    emptyGlass.removeFromParent();
    emptyGlass.geometry.dispose();
    emptyGlass.dispose();
    engine.sceneLayers.forget(emptyGlass);
    Object.assign(hotel, result.hotel);
    Object.assign(nav, result.nav);
    slot.loaded = result;
    engine.sceneLayers.captureMap();
    const { ctx, training: { match } } = engine;
    match.k9._buildNav();
    rebuildRadar(ctx.hud.map, world, hotel);
    installHotelWood(engine.runtime);
    gfx.onQuality(gfx.q);
  }
  slot.parked?.resume();
  slot.parked=null;
  const park = () => {
    if (slot.parked) return;
    // Remove live round props while the solver still owns them. After
    // suspend(), reset would only see the empty replacement arrays.
    engine.training.physics.reset();
    slot.parked = suspend(engine.training);
  };
  try {
    signal.throwIfAborted();
    if (!slot.environmentReady) {
      onProgress?.({stage:'textures'});
      await slot.loaded.restoreEnvironment();
      slot.environmentReady = true;
    }
    signal.throwIfAborted();
    return park;
  } catch (error) {
    park();
    throw error;
  }
}

// Reuse both native canvases and their existing resize listener. Derive
// display bounds from the loaded collision data just like the native HUD.
function rebuildRadar(radar, world, hotel) {
  const [lower, upper] = radar.cv;
  const ppm = Math.round(lower.width / radar.wm);
  const boxes = world.cols.filter(c => c.y1 >= -2 && c.y0 <= 9);
  const min = field => Math.max(-40, Math.min(...boxes.map(c => c[field]))) - 1;
  const max = field => Math.min(40, Math.max(...boxes.map(c => c[field]))) + 1;
  const minx = min("x0"), minz = min("z0");
  Object.assign(radar, { minx, minz, wm: max("x1") - minx, hm: max("z1") - minz, _lay: true });
  for (const cv of radar.cv) {
    cv.width = Math.round(ppm * radar.wm);
    cv.height = Math.round(ppm * radar.hm);
    cv.style.width = `calc(var(--mpm) * ${radar.wm})`;
    cv.style.height = `calc(var(--mpm) * ${radar.hm})`;
  }
  radar._plan(lower, world, hotel, 0, null);
  radar._plan(upper, world, hotel, 3.8, lower);
}
