import { cooperativeRules, hideShotStats } from './round-hud.js';

// The original HUD still owns input and calls onMatchEnd after buildEnd.
// Only replace the contents of its existing page. Do not award or settle here.
export function createNativeReports({ runtime, engine, progression, classic,
  load = () => import('./ui/report-view.js') }) {
  let ready, mount;
  function prepare() {
    if (!ready) ready = load().then(module => { mount = module.mountReport; }, () => {
      // A missing optional chunk must not strand the player in a finished game.
      ready = undefined;
    });
    return ready;
  }

  function show(menus, args, fallback) {
    const [outcome, match, award, stat] = args;
    const { ctx, swatches } = runtime;
    if (menus !== ctx.hud.menus || match !== ctx.match) return fallback(args);
    const ending = engine.active && engine.ending;
    const training = !ending && classic();
    if (!ending && !training) return fallback(args);

    const { player, actors, scores, scoreLimit } = match;
    const stats = ending ? ending.shotStats : player.stats;
    const snapshot = {
      player: {
        team: player.team, kills: player.kills, deaths: player.deaths, score: player.score,
        stats: stats ? { ...stats } : undefined,
      },
      actors, scores, scoreLimit, cooperative: !!ending && engine.roundHud === cooperativeRules,
    };
    if (!mount) {
      const result = fallback([outcome, snapshot, award, stat]);
      if (!stats) hideShotStats(menus.pages.end);
      return result;
    }
    const room = engine.room;
    mount(menus, {
      outcome, match: snapshot, stat: ending?.performance ? { ...stat, ...ending.performance } : stat, award, swatches,
      heading: training ? '单人训练 · ' + training.mapName : [room?.modeName, room?.mapName].filter(Boolean).join(' · '),
      score: ending ? ending.result?.score : undefined,
      primary: (ending && engine.primary) || ctx.settings.primary,
      profile: award ? progression.reportProfile() : undefined,
      confirmedKills: training ? training.confirmedKills : ending.progress?.confirmedKills,
    });
  }
  return { prepare, show };
}
