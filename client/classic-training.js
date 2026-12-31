import { nativeScene, mapSceneAdapter } from './content-adapters.js';
import { loadTrainingMap } from './maps/training-catalog.js';
import { prepareTeamHud } from './modes/teams.js';
import { disposeAdapter, queueSceneMount } from './room-scene.js';

// Only this explicit playlist may hand simulation back to the original loop.
// A failed standard deployment must never silently change the rules.
export const classicTraining = Object.freeze({ id:'classic', name:'经典训练' });

export async function prepareClassicTraining({ engine, map, loading, signal }) {
  const adapter = mapSceneAdapter(map.clientScene);
  const mapData = adapter === nativeScene ? null :
    await loadTrainingMap(map, AbortSignal.any([signal, AbortSignal.timeout(12000)]));
  return queueSceneMount(engine, signal, async () => {
    const release = [];
    const dispose = () => { while (release.length) disposeAdapter(release.pop()); };
    try {
      release.push(await adapter.prepare({
        engine, mapData, signal, room: { mapName: map.name },
        onProgress: progress => { if (!signal.aborted) loading.progress(progress); },
      }));
      signal.throwIfAborted();
      loading.update(90, '正在准备人机路线');
      if (adapter.prepareTrainingWorld) {
        release.push(await adapter.prepareTrainingWorld(engine, mapData, signal));
        signal.throwIfAborted();
      }
      const { prepareTrainingFlight } = await import('./maps/training-world.js');
      signal.throwIfAborted();
      release.push(prepareTrainingFlight(engine.training));
      release.push(prepareTeamHud({ engine, room: {
        mapId: map.id, mapName: map.name, modeName: classicTraining.name, scoreLimit: engine.ctx.match.scoreLimit || 40,
      } }, { nativeTraining: true }));
      return { mapName: map.name, dispose };
    } catch (error) {
      dispose();
      throw error;
    }
  });
}
