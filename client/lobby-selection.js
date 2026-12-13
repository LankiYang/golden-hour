// Map clicks keep the chosen map. Mode shortcuts may switch maps only when
// their adapter opts in. Build the same targets for buttons and change events.
export function lobbySelection(catalog, mapId, modeId, selectMode = false) {
  const { maps, modes, defaultMode, defaultMap } = catalog;
  let map = maps.find(entry => entry.id === mapId) || maps.find(entry => entry.id === defaultMap);
  const targetFor = mode => {
    if (map.modes.includes(mode.id)) return map;
    if (mode.switchMap) return maps.find(entry => entry.modes.includes(mode.id));
  };
  const requested = modes.find(mode => mode.id === modeId);
  if (selectMode && requested) map = targetFor(requested) || map;
  const selected = map.modes.includes(modeId) ? modeId :
    map.modes.includes(defaultMode) ? defaultMode : map.modes[0];
  return {
    mapId: map.id,
    modeId: selected,
    enabled: new Set(modes.filter(targetFor).map(mode => mode.id)),
  };
}
