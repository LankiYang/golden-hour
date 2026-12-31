// The packaged engine build enters here directly. Never fall through to
// the legacy engine if a resource, graphics context or account fails.
document.documentElement.dataset.runtime = 'engine';
try {
  // Resolve the large, independent import trees together. The menu and the
  // match share the same Three instance. Let the backdrop decode off-path.
  const [{ bootEngine }] = await Promise.all([
    import('./shell-runtime.js'),
    import('./three-runtime.js').then(m => m.loadStandaloneThree()),
    import('./online-game.js'),
    import('./maps/lobby-apron.js').then(m => { m.preloadApron(); }),
  ]);
  await bootEngine();
} catch (error) {
  document.getElementById('startup-error').hidden = false;
  throw error;
}
