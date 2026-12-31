import { prepareTeamHud } from './teams.js';
import { createHardpointView } from './hardpoint-view.js';

export { describeHardpointState } from './hardpoint-view.js';

// The online host owns the team HUD, frame callback and lobby visibility.
// Its low-rate fallback and render callback share a single elapsed clock.
export function prepareHardpointHud(context) {
  const { engine, room } = context;
  const root = typeof document !== 'undefined' ? document.body : null;
  const savedMode = root?.dataset.modeId;
  if (root) root.dataset.modeId = 'hardpoint';
  const disposeTeamHud = prepareTeamHud(context);
  const scoreRule = root?.querySelector('#slim');
  const originalRule = scoreRule?.textContent;
  if (scoreRule) scoreRule.textContent = '热点先到 ' + (room.scoreLimit || 180) + ' 分';

  const view = createHardpointView({ THREE: engine.three, gfx: engine.ctx?.gfx, root });
  let last = performance.now();
  function update() {
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    const player = engine.player;
    view.update(dt, {
      room: engine.room || room,
      phase: engine.game?.state === 'playing' ? engine.phase : 'lobby',
      me: player?.pos && { team: player.team, x: player.pos.x, y: player.pos.y, z: player.pos.z },
    });
  }
  const previousFrame = engine.modeFrame;
  engine.modeFrame = dt => {
    previousFrame?.(dt);
    update();
  };
  const timer = setInterval(update, 150);
  update();

  return () => {
    clearInterval(timer);
    engine.modeFrame = previousFrame;
    if (root) {
      if (savedMode === undefined) delete root.dataset.modeId;
      else root.dataset.modeId = savedMode;
    }
    view.dispose();
    if (scoreRule) scoreRule.textContent = originalRule;
    disposeTeamHud();
  };
}
