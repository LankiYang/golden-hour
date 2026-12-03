// Hardpoint (热点争夺) client presentation:
// - Compact top-center objective status & rotation countdown bar (#gh-hardpoint)
// - 3D in-world glowing perimeter ring + translucent capture curtain + sky beacon
// - Real-time 3D->2D floating waypoint diamond with distance & elevation indicator (↑/↓)
// - 10-second early-rotation preview for the next hill (both HUD + ghost ring + waypoint)

import { prepareTeamHud } from './teams.js';

const COLOR_NEUTRAL = 0xe8f1fa;
const COLOR_ALLY = 0x3ca4ff;
const COLOR_ENEMY = 0xff4d4d;
const COLOR_CONTEST = 0xffb830;

function formatTimer(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function describeHardpointState(state, myTeam, secondsSince = 0) {
  if (!state || !state.hillPos) {
    return {
      tone: 'neutral',
      badge: 'P1',
      name: '热点准备中',
      status: '等待开局',
      timer: '1:00',
      nextText: '',
      colorHex: COLOR_NEUTRAL,
    };
  }
  const idx = (state.hillIndex ?? 0) + 1;
  const rem = Math.max(0, (state.remaining ?? 60) - secondsSince);
  const contested = Boolean(state.contested);
  const owner = state.owner ?? -1;
  let tone = 'neutral';
  let status = '待占领';
  let colorHex = COLOR_NEUTRAL;
  if (contested) {
    tone = 'contested';
    const c = Array.isArray(state.counts) ? state.counts : [0, 0];
    status = `争夺中 ${c[myTeam] || 0}v${c[1 - myTeam] || 0}`;
    colorHex = COLOR_CONTEST;
  } else if (owner === myTeam) {
    tone = 'ally';
    status = '我方占领 +1/s';
    colorHex = COLOR_ALLY;
  } else if (owner >= 0) {
    tone = 'enemy';
    status = '敌方占领';
    colorHex = COLOR_ENEMY;
  }
  const nextReady = Boolean(state.nextReady) || rem <= 10.2;
  const nextText = nextReady && state.nextName
    ? `下一热点 P${(state.nextIndex ?? idx) + 1} · ${state.nextName}`
    : '';
  return {
    tone,
    badge: `P${idx}`,
    name: state.hillName || `热点 P${idx}`,
    status,
    timer: formatTimer(rem),
    nextText,
    nextReady,
    colorHex,
  };
}

export function prepareHardpointHud(context) {
  const { engine, room } = context;
  const savedMode = typeof document !== 'undefined' ? document.body?.dataset?.modeId : undefined;
  if (typeof document !== 'undefined' && document.body) {
    document.body.dataset.modeId = 'hardpoint';
  }
  const disposeTeamHud = prepareTeamHud(context);

  const scoreRule = typeof document !== 'undefined' ? document.querySelector('#slim') : null;
  const originalRule = scoreRule?.textContent;
  if (scoreRule) scoreRule.textContent = `热点先到 ${room.scoreLimit || 180} 分`;

  const panel = typeof document !== 'undefined' ? document.createElement('section') : null;
  const pin = typeof document !== 'undefined' ? document.createElement('div') : null;
  const nextPin = typeof document !== 'undefined' ? document.createElement('div') : null;

  if (panel) {
    panel.id = 'gh-hardpoint';
    panel.hidden = true;
    panel.innerHTML =
      '<span class="ghhp-badge"></span>' +
      '<span class="ghhp-name"></span>' +
      '<span class="ghhp-status" aria-live="polite"></span>' +
      '<span class="ghhp-timer"></span>' +
      '<span class="ghhp-next" hidden></span>';
    document.body.append(panel);
  }
  if (pin) {
    pin.id = 'gh-hp-pin';
    pin.className = 'ghhp-pin';
    pin.hidden = true;
    pin.innerHTML = '<span class="ghhp-diamond">◆</span><span class="ghhp-pin-tag"></span><span class="ghhp-pin-dist"></span>';
    document.body.append(pin);
  }
  if (nextPin) {
    nextPin.id = 'gh-hp-next';
    nextPin.className = 'ghhp-pin is-next';
    nextPin.hidden = true;
    nextPin.innerHTML = '<span class="ghhp-diamond">◇</span><span class="ghhp-pin-tag"></span><span class="ghhp-pin-dist"></span>';
    document.body.append(nextPin);
  }

  const badgeEl = panel?.querySelector('.ghhp-badge');
  const nameEl = panel?.querySelector('.ghhp-name');
  const statusEl = panel?.querySelector('.ghhp-status');
  const timerEl = panel?.querySelector('.ghhp-timer');
  const nextEl = panel?.querySelector('.ghhp-next');
  const pinTag = pin?.querySelector('.ghhp-pin-tag');
  const pinDist = pin?.querySelector('.ghhp-pin-dist');
  const nextPinTag = nextPin?.querySelector('.ghhp-pin-tag');
  const nextPinDist = nextPin?.querySelector('.ghhp-pin-dist');

  // 3D in-world hill ring, holographic curtain, sky beacon & next-hill ghost ring
  const T = engine.gh?.three;
  const scene = engine.ctx?.gfx?.scene;
  const disposables = [];
  let hillGroup = null, nextGroup = null;
  let ringMat = null, wallMat = null, pillarMat = null, nextRingMat = null;
  let projVec = null;

  if (T && scene) {
    projVec = new T.Vector3();
    ringMat = new T.MeshBasicMaterial({ color: COLOR_NEUTRAL, side: T.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false });
    wallMat = new T.MeshBasicMaterial({ color: COLOR_NEUTRAL, side: T.DoubleSide, transparent: true, opacity: 0.14, depthWrite: false, toneMapped: false });
    pillarMat = new T.MeshBasicMaterial({ color: COLOR_NEUTRAL, transparent: true, opacity: 0.24, depthWrite: false, toneMapped: false });
    nextRingMat = new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide, transparent: true, opacity: 0.45, depthWrite: false, toneMapped: false });

    const ringGeo = new T.RingGeometry(0.955, 1.0, 56);
    ringGeo.rotateX(-Math.PI / 2);
    const wallGeo = new T.CylinderGeometry(1.0, 1.0, 2.1, 48, 1, true);
    wallGeo.translate(0, 1.05, 0);
    const pillarGeo = new T.CylinderGeometry(0.08, 0.18, 22, 10, 1, true);
    pillarGeo.translate(0, 11, 0);
    const nextRingGeo = new T.RingGeometry(0.92, 1.0, 32);
    nextRingGeo.rotateX(-Math.PI / 2);

    const ringMesh = new T.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.08;
    const wallMesh = new T.Mesh(wallGeo, wallMat);
    const pillarMesh = new T.Mesh(pillarGeo, pillarMat);
    hillGroup = new T.Group();
    hillGroup.name = 'gh-hardpoint-hill';
    hillGroup.add(ringMesh, wallMesh, pillarMesh);
    hillGroup.visible = false;
    scene.add(hillGroup);

    const nextRingMesh = new T.Mesh(nextRingGeo, nextRingMat);
    nextRingMesh.position.y = 0.10;
    nextGroup = new T.Group();
    nextGroup.name = 'gh-hardpoint-next';
    nextGroup.add(nextRingMesh);
    nextGroup.visible = false;
    scene.add(nextGroup);

    disposables.push(ringGeo, wallGeo, pillarGeo, nextRingGeo, ringMat, wallMat, pillarMat, nextRingMat);
  }

  let seenState = null;
  let stateAt = performance.now();
  const write = (node, value) => { if (node && node.textContent !== value) node.textContent = value; };

  const projectPin = (el, tagEl, distEl, worldPos, label, playerPos, camera) => {
    if (!el || !camera || !projVec || !worldPos) {
      if (el) el.hidden = true;
      return;
    }
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    projVec.set(worldPos.X, worldPos.Y + 2.0, worldPos.Z);
    projVec.project(camera);
    const behind = projVec.z > 1;
    let sx = (projVec.x * 0.5 + 0.5) * vw;
    let sy = (-projVec.y * 0.5 + 0.5) * vh;
    if (behind) {
      sx = vw - sx;
      sy = vh - 56;
    }
    const padX = 48, padY = 86;
    sx = Math.max(padX, Math.min(vw - padX, sx));
    sy = Math.max(padY, Math.min(vh - 54, sy));
    el.hidden = false;
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
    write(tagEl, label);
    if (playerPos) {
      const d = Math.round(Math.hypot(worldPos.X - playerPos.x, worldPos.Z - playerPos.z));
      const dy = worldPos.Y - playerPos.y;
      const elev = dy > 2.0 ? ' ↑' : dy < -2.0 ? ' ↓' : '';
      write(distEl, `${d}m${elev}`);
    }
  };

  const update = () => {
    const current = engine.room || room;
    const state = current?.modeState || null;
    const playing = engine.gh?.G?.state === 'playing' && current?.modeId === 'hardpoint' && engine.phase !== 'lobby';
    if (panel) panel.hidden = !playing;
    if (!playing || !state || !state.hillPos) {
      if (hillGroup) hillGroup.visible = false;
      if (nextGroup) nextGroup.visible = false;
      if (pin) pin.hidden = true;
      if (nextPin) nextPin.hidden = true;
      return;
    }

    const now = performance.now();
    if (state !== seenState) {
      seenState = state;
      stateAt = now;
    }
    const secondsSince = (now - stateAt) / 1000;
    const myTeam = engine.player?.team ?? 0;
    const desc = describeHardpointState(state, myTeam, secondsSince);

    if (panel) panel.dataset.tone = desc.tone;
    write(badgeEl, desc.badge);
    write(nameEl, desc.name);
    write(statusEl, desc.status);
    write(timerEl, desc.timer);
    if (nextEl) {
      nextEl.hidden = !desc.nextText;
      write(nextEl, desc.nextText);
    }

    if (hillGroup) {
      const hp = state.hillPos;
      const rad = Math.max(2, state.hillRadius || 6);
      hillGroup.visible = true;
      hillGroup.position.set(hp.X, hp.Y, hp.Z);
      hillGroup.scale.set(rad, 1, rad);
      const pulse = desc.tone === 'contested' ? 0.55 + 0.45 * Math.sin(now * 0.014) : 1.0;
      ringMat.color.setHex(desc.colorHex);
      ringMat.opacity = 0.88 * pulse;
      wallMat.color.setHex(desc.colorHex);
      wallMat.opacity = (desc.tone === 'contested' ? 0.22 : 0.13) * pulse;
      pillarMat.color.setHex(desc.colorHex);
      pillarMat.opacity = 0.22 * pulse;
    }

    if (nextGroup) {
      const showNext = Boolean(desc.nextReady && state.nextPos);
      nextGroup.visible = showNext;
      if (showNext) {
        const np = state.nextPos;
        nextGroup.position.set(np.X, np.Y, np.Z);
        nextGroup.scale.set(6, 1, 6);
        nextRingMat.opacity = 0.28 + 0.28 * Math.sin(now * 0.01);
      }
    }

    const camera = engine.ctx?.gfx?.camera;
    const playerPos = engine.player?.pos;
    if (pin) {
      pin.dataset.tone = desc.tone;
      projectPin(pin, pinTag, pinDist, state.hillPos, desc.badge, playerPos, camera);
    }
    if (nextPin) {
      if (desc.nextReady && state.nextPos) {
        projectPin(nextPin, nextPinTag, nextPinDist, state.nextPos, `P${(state.nextIndex ?? 0) + 1}`, playerPos, camera);
      } else {
        nextPin.hidden = true;
      }
    }
  };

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
    if (typeof document !== 'undefined' && document.body) {
      if (savedMode === undefined) delete document.body.dataset.modeId;
      else document.body.dataset.modeId = savedMode;
    }
    panel?.remove();
    pin?.remove();
    nextPin?.remove();
    hillGroup?.removeFromParent();
    nextGroup?.removeFromParent();
    for (const r of disposables) r.dispose?.();
    if (scoreRule) scoreRule.textContent = originalRule;
    disposeTeamHud();
  };
}
