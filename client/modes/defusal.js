import { roundView } from './defusal-view.js';
import { prepareTeamHud } from './teams.js';

export function prepareDefusalHud(context) {
  const { engine, mapData, room } = context;
  const savedMode = document.body.dataset.modeId;
  document.body.dataset.modeId = 'defusal';
  const disposeTeamHud = prepareTeamHud(context, { lobby: defusalLobby, ruleLabel: `先赢 ${room.scoreLimit} 回合` });
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghd-action';
  button.hidden = true;
  button.innerHTML = '<kbd></kbd><span></span>';
  document.querySelector('#cue').after(button);
  const actionLabel = button.querySelector('span');
  const respawnNotice = document.createElement('div');
  respawnNotice.className = 'ghd-next-round';
  respawnNotice.textContent = '下一回合复活';
  document.querySelector('#dresp')?.after(respawnNotice);
  const names = document.querySelectorAll('#score .tm .nm');
  const labels = Array.from(names, node => node.textContent);
  const scoreRule = document.querySelector('#slim');
  const originalRule = scoreRule?.textContent;
  if (names[0]) names[0].textContent = '进攻';
  if (names[1]) names[1].textContent = '防守';
  if (scoreRule) scoreRule.textContent = '先赢 ' + room.scoreLimit + ' 回合';
  const T = engine.gh.three;
  const bomb = new T.Group();
  const casing = new T.Mesh(new T.BoxGeometry(.28, .10, .18), new T.MeshStandardMaterial({ color: 0x3d4642, roughness: .78 }));
  const diode = new T.Mesh(new T.BoxGeometry(.045, .016, .036), new T.MeshBasicMaterial({ color: 0xff9054, toneMapped: false }));
  casing.position.y = .057; diode.position.set(.071, .114, 0);
  bomb.add(casing, diode); bomb.visible = false;
  engine.ctx.gfx.scene.add(bomb);
  let seenState, stateAt = performance.now();
  const send = () => {
    if (button.hidden || engine.phase !== 'live' || engine.gh.G.state !== 'playing') return;
    engine.net.send({ type: 'defusal-interact' }).catch(() => {});
  };
  const controls = new AbortController();
  button.addEventListener('click', send, { signal: controls.signal });
  button.addEventListener('pointerdown', event => event.stopPropagation(), { signal: controls.signal });
  const view = roundView(engine, mapData, button, controls);
  const previousFrame = engine.modeFrame;
  engine.modeFrame = dt => {
    previousFrame?.(dt);
    view.animate(dt);
    if (engine.input.down.has('KeyH') || engine.input.touchDown.has('KeyH')) send();
  };
  const write = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const timer = setInterval(() => {
    const current = engine.room || room;
    const state = current.modeState || {};
    const matchPhase = engine.phase;
    if (engine.gh.G.state !== 'playing' || current.modeId !== 'defusal') {
      button.hidden = true;
      view.hide();
      bomb.visible = false;
      return;
    }
    write(button.querySelector('kbd'), globalThis.GHInput?.effective === 'gamepad' ? 'LB' : globalThis.GHInput?.keyBindings?.label('interact') || 'H');
    const now = performance.now();
    if (state !== seenState) { seenState = state; stateAt = now; }
    const secondsSince = (now - stateAt) / 1000;
    const team = engine.player.team;
    const position = engine.player.pos;
    const planted = state.planted && state.bombPos;
    const target = planted || state.dropPos;
    const carrying = state.carrier === engine.net.id;
    bomb.visible = Boolean(target && matchPhase === 'live');
    if (bomb.visible) {
      const { X, Y, Z } = target;
      bomb.position.set(X, Y, Z);
      diode.visible = now % 650 < 280;
    }
    const site = team === 0 && carrying && !planted ? siteAt(mapData.sites, position) : null;
    const nearBomb = team === 1 && planted && Math.hypot(position.x - state.bombPos.X, position.y - state.bombPos.Y, position.z - state.bombPos.Z) <= 1.8;
    const operating = state.action && state.actionPlayer === engine.net.id;
    const clutch = view.render(current, state, secondsSince, operating, matchPhase, names);
    const canAct = engine.player.alive && matchPhase === 'live' && (operating || !state.action && (site || nearBomb));
    button.hidden = !canAct;
    const remaining = Math.max(0, state.actionRemaining - secondsSince).toFixed(1);
    write(actionLabel, operating ? (state.action === 'plant' ? '安装中' : '拆除中') + ' ' + remaining + 's · 取消'
      : nearBomb ? '拆除 C4' : '安装 C4');
    const round = state.round === room.scoreLimit * 2 - 1 ? '决胜局' : '第 ' + (state.round || 1) + ' 回合';
    const objective = planted ? '已安装' : state.dropped ? 'C4 掉落' : carrying ? '携包' : '';
    write(scoreRule, [clutch || round, objective].filter(Boolean).join(' · '));
  }, 100);
  return () => {
    clearInterval(timer);
    controls.abort();
    view.dispose();
    if (savedMode === undefined) delete document.body.dataset.modeId;
    else document.body.dataset.modeId = savedMode;
    engine.modeFrame = previousFrame;
    button.remove();
    respawnNotice.remove();
    bomb.removeFromParent();
    for (const mesh of [casing,diode]) { mesh.geometry.dispose(); mesh.material.dispose(); }
    names.forEach((node, index) => { node.textContent = labels[index]; });
    if (scoreRule) scoreRule.textContent = originalRule;
    disposeTeamHud();
  };
}

function siteAt(sites, position) {
  for (const [name, hulls] of Object.entries(sites || {})) {
    if (hulls.some(planes => planes.every(([nx,ny,nz,min,max]) => {
      const distance = position.x * nx + position.y * ny + position.z * nz;
      return distance >= min - .01 && distance <= max + .01;
    }))) return name;
  }
  return null;
}

export function defusalLobby(room) {
  return ['进攻方', '防守方'].map((name,id) => ({ name, id, capacity: room.teamSize || 5 }));
}
