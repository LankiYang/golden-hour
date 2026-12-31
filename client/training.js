import { loadStandaloneThree } from './three-runtime.js';
import { startupPolicy } from './performance-policy.js';
import { standaloneMaps, defaultScene } from './maps/standalone.js';
import { createRenderSurface, qualityLevels } from './render-surface.js';
import { selectedPair, writePair } from './training-loadouts.js';
import { mountLoadouts } from './training-loadout-menu.js';
import { createTrainingSession } from './training-session.js';
import { createStandaloneMatch } from './standalone-match.js';
import { createTrainingScene } from './training-scene.js';
import { createControls } from './training-controls.js';
import { mountTrainingOverlay } from './training-overlay.js';
import { createTrainingHud } from './training-hud.js';
import { withTacticalDisplay } from './training-tactics.js';
import { mountControlSettings } from './training-settings.js';
import { createEffectsAudio } from './training-fx.js';

mountTrainingOverlay(document.body);
const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), start = $('#start'), exit = $('#exit'), sound = $('#sound');
const select = $('#map'), difficulty = $('#difficulty'), quality = $('#quality');
const title = $('h1'), rule = $('#rule'), intro = rule.textContent;
const query = new URL(location.href).searchParams;
const loadouts = $('#loadouts');
let loadout = selectedPair(query);
const policy = startupPolicy({ coarse: matchMedia('(pointer:coarse)').matches, userAgent: navigator.userAgent,
  platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints, devicePixelRatio });
const controller = new AbortController(), { signal } = controller;
const controls = createControls(canvas, () => session?.pause(), signal, () => {
  if (session?.stage === 'paused' && !lost) session.play(false).catch(fail);
});
const audio = createEffectsAudio();
const hud = withTacticalDisplay(createTrainingHud(), signal);
const settings = mountControlSettings(controls, signal);
const labels = { loading: '正在准备', ready: '开始训练', starting: '正在部署', paused: '继续对战', over: '再来一局', error: '重试' };
let maps, scene, session, workshop, lost = false, muted = false;

function status(message = '', ratio = 0) {
  $('#loading output').textContent = message;
  $('#loading i').style.transform = 'scaleX(' + ratio + ')';
}
function screen(next, message) {
  const playing = next === 'playing', inRound = next === 'paused' || next === 'over';
  $('main').hidden = playing;
  $('#hud').hidden = !playing;
  if (next === 'loading') controls.disable();
  audio.setActive(playing);
  hud.screen(next, session?.state);
  settings.screen(next);
  if (playing) return;
  exit.hidden = !inRound;
  exit.disabled = lost;
  select.disabled = difficulty.disabled = quality.disabled = next !== 'ready' || lost;
  loadouts.disabled = select.disabled;
  start.disabled = next === 'loading' || next === 'starting' || lost;
  start.querySelector('span').textContent = labels[next];
  title.textContent = next === 'paused' ? '训练暂停' : '团队死斗';
  rule.classList.toggle('result', next === 'over');
  rule.textContent = intro;
  if (next === 'over') {
    const { me, scores, winner } = session.state;
    title.textContent = winner < 0 ? '平局' : winner === me.team ? '胜利' : '战败';
    rule.textContent = '我方 ' + scores[me.team] + '　对方 ' + scores[1 - me.team] +
      '　　 击杀 ' + me.kills + '　阵亡 ' + me.deaths;
  }
  status(lost ? '等待显卡恢复' : message);
}
function stop() {
  session?.dispose();
  scene?.dispose();
  scene = null;
  audio.dispose();
}
function fail(error) {
  if (signal.aborted) return;
  console.error(error);
  controller.abort();
  lost = false;
  screen('error', error.message || '无法启动训练。');
  stop();
}
function progress({ stage: phase, loaded, total }) {
  if (signal.aborted) return;
  const steps = { verify: ['校验地图', .52], parse: ['解析模型', .61], geometry: ['解码场景', .7],
    textures: ['准备材质', .81], lighting: ['准备光照', .87], mount: ['准备对战', .94] };
  if (phase === 'download') status('下载地图　' + Math.round(loaded / total * 100) + '%', .5 * loaded / total);
  else if (steps[phase]) status(...steps[phase]);
}
function syncLinks(map) {
  const url = new URL(location.href);
  url.searchParams.set('map', map.id);
  url.searchParams.set('quality', quality.value);
  url.searchParams.set('difficulty', difficulty.value);
  writePair(url.searchParams, loadout);
  history.replaceState(null, '', url);
  $('#viewer').href = './renderer.html?map=' + map.id + '&quality=' + quality.value;
}

async function selectLoadout(choice) {
  if (session.stage !== 'ready' || lost) return false;
  const switching = session.selectLoadout(choice);
  status('正在准备 ' + choice.label);
  try {
    if (!await switching) return false;
  } catch (error) {
    console.warn('无法切换配装', error);
    status(choice.label + ' 加载失败，已保留 ' + loadout.label + '。请重试。');
    return false;
  }
  loadout = choice;
  syncLinks(maps.find(m => m.id === select.value));
  return true;
}
function prepare() {
  const map = maps.find(m => m.id === select.value);
  syncLinks(map);
  return session.prepare({ map, difficulty: difficulty.value, weapon: loadout.weapon, build: loadout.build, partner: loadout.partner });
}
async function play(event) {
  if (signal.aborted) return location.reload();
  if (!session || lost) return;
  workshop.close();
  audio.enable(!muted);
  return session.play(event.pointerType === 'touch' || (policy.mobile && event.pointerType !== 'mouse'));
}

async function main() {
  screen('loading', '初始化渲染器');
  workshop = mountLoadouts(loadouts, loadout, selectLoadout, signal, view => scene.inspect(view));
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  const [THREE, available] = await Promise.all([
    loadStandaloneThree(), standaloneMaps(timeout, { trainingOnly: true }),
  ]);
  signal.throwIfAborted();
  maps = available;
  if (!maps.length) throw Error('未找到可用的训练地图。');
  const map = maps.find(m => m.id === query.get('map')) || defaultScene(maps);
  select.replaceChildren(...maps.map(m => new Option(m.name, m.id)));
  select.value = map.id;
  if (qualityLevels.includes(query.get('quality'))) quality.value = query.get('quality');
  if (Array.from(difficulty.options).some(o => o.value === query.get('difficulty')))
    difficulty.value = query.get('difficulty');
  const dpr = Number(query.get('dpr'));
  const surface = createRenderSurface({ THREE, canvas, quality: quality.value,
    policy, dpr: dpr >= .5 && dpr <= 2 ? dpr : undefined });
  scene = createTrainingScene({ THREE, surface, policy, audio, signal, onProgress: progress });
  session = createTrainingSession({
    openMatch: createStandaloneMatch, scene, controls, hud,
    clock: { request: t => requestAnimationFrame(t), cancel: id => cancelAnimationFrame(id), now: () => performance.now() },
    suspended: () => lost || document.hidden,
    onScreen: (stage, map) => screen(stage, stage === 'loading' ? '正在准备 ' + map.name : ''),
    onError: fail,
  });
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    lost = true;
    scene.contextLost();
    session.pause();
    screen(session.stage);
  }, { signal });
  canvas.addEventListener('webglcontextrestored', () => {
    try {
      lost = false;
      scene.recover(session.inGame);
      screen(session.stage);
    } catch (error) { fail(error); }
  }, { signal });
  const resized = () => scene.redraw(session.inGame);
  window.addEventListener('resize', resized, { signal });
  window.addEventListener('pageshow', e => { if (e.persisted) resized(); }, { signal });
  exit.onclick = select.onchange = difficulty.onchange = () => prepare().catch(fail);
  quality.onchange = () => {
    syncLinks(maps.find(m => m.id === select.value));
    scene.quality(quality.value);
    quality.blur();
  };
  sound.onclick = () => {
    muted = !muted;
    sound.setAttribute('aria-pressed', String(!muted));
    sound.textContent = muted ? '音效关闭' : '音效开启';
    audio.enable(!muted);
  };
  window.trainingGame = {
    stats() {
      const s = session.state;
      return { stage: session.stage, device: controls.device, ...scene?.stats(),
        snapshotWeapons: s && Object.fromEntries(s.players.map(p => [p.id, p.weapon])),
        draw: s?.draw, shotAge: s?.shotAge, reloadQueued: s?.reloadQueued, phase: s?.phase, tick: s?.tick, scores: s?.scores.slice(),
        me: s?.me && { ...s.me }, difficulty: s?.room?.difficulty, ads: s?.ads };
    },
  };
  await prepare();
  if (query.get('gunsmith') === '1' && session.stage === 'ready') workshop.open();
}
start.onclick = event => play(event).catch(fail);
window.addEventListener('pagehide', e => {
  session?.pause();
  if (!e.persisted && !signal.aborted) { controller.abort(); stop(); }
});
main().catch(fail);
