// These adapters describe what the independent client can present. The
// release catalog and the Go worker must also accept the map/mode pair.
export const defaultTrainingMode = 'tdm';
const teams = Object.freeze({ clientAdapter: 'teams', name: '团队死斗', teamProgress: true });
// Classic is an explicit solo option on an existing team map. It never
// registers a room mode or becomes selectable in an online catalog.
export const classicTraining = Object.freeze({ id: 'classic', name: '经典训练' });
const classic = Object.freeze({
  ...teams, name: classicTraining.name, classic: true, workerMode: defaultTrainingMode, style: 'modes/classic-view',
  view: () => import('./modes/classic-view.js').then(module => module.createClassicView),
});
const survival = Object.freeze({
  clientAdapter: 'zombies', cooperative: true, teamProgress: false, actorSet: 'cordon', style: 'modes/cordon-training-hud',
  view: () => import('./modes/cordon-training.js').then(module => module.createCordonTrainingView),
});
const adapters = new Map([
  ['cordon', Object.freeze({ ...survival, name: '无尽尸潮', pauseRule: '清场后整备 5 秒' })],
  ['cordon-relay', Object.freeze({ ...survival, name: '限时守点', pauseRule: '3 分钟 · 依次上传三处信标' })],
  [defaultTrainingMode, teams],
  ['hardpoint', Object.freeze({
    clientAdapter: 'hardpoint', name: '热点争夺', teamProgress: true, style: 'modes/hardpoint-view',
    view: () => import('./modes/hardpoint-view.js').then(module => module.createHardpointView),
  })],
]);

// A team variant belongs to this release's playlist, never to the process.
// JSON entries cannot opt into team progression by claiming a client adapter.
const variantAdapter = Symbol('registered team variant');
export function trainingAdapter(modeId, profile) {
  if (modeId === 'classic') {
    if (profile?.classic === true && !profile.cooperative && profile.modes?.some(mode => mode.id === defaultTrainingMode))
      return classic;
    return;
  }
  const entry = profile?.modes?.find(mode => mode.id === modeId);
  const adapter = adapters.get(modeId) ?? entry?.[variantAdapter];
  if (profile && (!entry || !!profile.cooperative !== !!adapter?.cooperative)) return;
  return adapter;
}

export const teamTraining = {
  modes: [{ id: defaultTrainingMode, name: teams.name }],
  difficulties: ['recruit', 'regular', 'hardened', 'veteran'],
  difficultyLabel: '人机难度', defaultDifficulty: 'regular',
};

const key = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(id);

function teamAdapters(variants) {
  const result = new Map();
  if (!Array.isArray(variants)) throw Error('团队模式配置无效。');
  for (const variant of variants) {
    if (!key(variant?.id) || variant.id === 'classic' || adapters.has(variant.id) || result.has(variant.id) ||
        typeof variant.name !== 'string' || !variant.name || !Number.isFinite(variant.timeLimit) || variant.timeLimit <= 0 ||
        !Number.isInteger(variant.scoreLimit) || variant.scoreLimit < 1 || variant.scoreLimit > 65535)
      throw Error('团队模式配置无效。');
    result.set(variant.id, Object.freeze({ ...teams, name: variant.name }));
  }
  return result;
}

function allowsTraining(ref, profile) {
  if (ref.modes !== undefined)
    return Array.isArray(ref.modes) && profile.modes.every(mode => ref.modes.includes(mode.id));
  // Older team maps and the optional co-op simulation both omitted modes.
  // Only ordinary maps inherit TDM. Variants always need explicit opt-in.
  if (ref.simulation !== undefined && !profile.cooperative) return false;
  return !profile.modes.some(mode => mode[variantAdapter]);
}

// Menu, viewer and release checks share the same playlist rules. The original
// client can still handle modes without an independent presentation adapter.
export function trainingByMap(profiles, maps, teamVariants = []) {
  const index = new Map(), variants = teamAdapters(teamVariants);
  for (const profile of Object.values(profiles ?? {})) {
    if (!profile || !Array.isArray(profile.maps) || !profile.maps.length ||
        !Array.isArray(profile.modes) || !profile.modes.length ||
        !profile.modes.every(mode => key(mode?.id) && typeof mode.name === 'string' && mode.name &&
          mode.id !== 'classic' && mode.native === undefined) ||
        (profile.classic !== undefined && typeof profile.classic !== 'boolean') ||
        (profile.cooperative !== undefined && typeof profile.cooperative !== 'boolean') ||
        (profile.classic && (profile.cooperative || !profile.modes.some(mode => mode.id === defaultTrainingMode))) ||
        new Set(profile.modes.map(mode => mode.id)).size !== profile.modes.length ||
        !Array.isArray(profile.difficulties) || !profile.difficulties.includes(profile.defaultDifficulty) ||
        !profile.difficulties.every(key) || !profile.difficultyLabel)
      throw Error('单人训练模式配置无效。');
    const modes = profile.modes.map(mode => {
      const variant = variants.get(mode.id);
      const adapter = variant ?? adapters.get(mode.id);
      if ((adapter && !!adapter.cooperative !== !!profile.cooperative) || (variant && variant.name !== mode.name))
        throw Error('单人训练模式配置无效。');
      return variant ? { ...mode, [variantAdapter]: variant } : mode;
    });
    const resolved = { ...profile, modes };
    for (const id of profile.maps) {
      if (!maps.has(id) || index.has(id)) throw Error('单人训练地图缺失或重复 ' + id);
      if (!allowsTraining(maps.get(id), resolved)) throw Error('单人训练模式与地图不兼容 ' + id);
      index.set(id, resolved);
    }
  }
  for (const [id, ref] of maps) {
    if (!index.has(id) && allowsTraining(ref, teamTraining)) index.set(id, teamTraining);
  }
  return index;
}
