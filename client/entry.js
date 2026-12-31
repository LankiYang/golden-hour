// The server can opt in a local playtest. Renderer selection never controls
// authentication or the address of the multiplayer service.
export function selectRuntime(location, { localDev, runtime } = {}) {
  const params = new URLSearchParams(location.search);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  if (runtime === 'engine') return 'engine';
  if (params.has('bake') || params.has('bench') || params.has('autostart')) return 'legacy';
  if (!loopback) return 'legacy';
  if (params.get('runtime') === 'engine') return 'engine';
  if (params.get('runtime') === 'legacy' || ['actors', 'training', 'online'].some(key => params.has(key)))
    return 'legacy';
  return localDev === '1' ? 'engine' : 'legacy';
}

if (typeof document !== 'undefined') {
  const root = document.documentElement;
  const runtime = root.dataset.runtime = selectRuntime(location, root.dataset);
  try {
    if (runtime === 'engine') await import('./boot-engine.js');
    else {
      // Retain the old parser/download overlap for compatibility builds only.
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'script';
      link.fetchPriority = 'high';
      link.href = new URL('../dist/game.js', import.meta.url).href;
      document.head.append(link);
      await import('./bootstrap.js');
    }
  } catch (error) {
    document.getElementById('startup-error').hidden = false;
    throw error;
  }
}
