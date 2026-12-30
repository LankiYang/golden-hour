import { loadStandaloneThree } from './three-runtime.js';
import { startupPolicy } from './performance-policy.js';
import { loadMapRegistry, readMapManifest } from './maps/map-registry.js';
import { createRenderSurface, qualityLevels } from './render-surface.js';
import { createStandaloneMatch } from './standalone-match.js';
import { createTrainingScene } from './training-scene.js';
import { createControls } from './training-controls.js';
import { createTrainingHud } from './training-hud.js';
import { createEffectsAudio } from './training-fx.js';

const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), start = $('#start'), exit = $('#exit'), sound = $('#sound');
const select = $('#map'), difficulty = $('#difficulty'), quality = $('#quality');
const title = $('h1'), rule = $('#rule'), intro = rule.textContent;
const query = new URL(location.href).searchParams;
const policy = startupPolicy({ coarse: matchMedia('(pointer:coarse)').matches, userAgent: navigator.userAgent,
  platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints, devicePixelRatio });
const controller = new AbortController(), { signal } = controller;
const controls = createControls(canvas, pause, signal), audio = createEffectsAudio();
const labels = { loading: '正在准备', ready: '开始训练', starting: '正在部署', paused: '继续对战', over: '再来一局', error: '重试' };
let maps, scene, match, stage, raf, last, lost = false, pendingPause = false, muted = false;

function status(message = '', ratio = 0) {
  $('#loading output').textContent = message;
  $('#loading i').style.transform = 'scaleX(' + ratio + ')';
}
function screen(next, message) {
  stage = next;
  const playing = next === 'playing', inRound = next === 'paused' || next === 'over';
  $('main').hidden = playing;
  $('#hud').hidden = !playing;
  if (playing) return;
  cancelAnimationFrame(raf);
  exit.hidden = !inRound;
  exit.disabled = lost;
  select.disabled = difficulty.disabled = quality.disabled = next !== 'ready' || lost;
  start.disabled = next === 'loading' || next === 'starting' || lost;
  start.querySelector('span').textContent = labels[next];
  title.textContent = next === 'paused' ? '训练暂停' : '团队死斗';
  rule.textContent = intro;
  if (next === 'over') {
    const { me, scores, winner } = match.state;
    title.textContent = winner < 0 ? '平局' : winner === me.team ? '胜利' : '战败';
    rule.textContent = '我方 ' + scores[me.team] + '　对方 ' + scores[1 - me.team] +
      '　　 击杀 ' + me.kills + '　阵亡 ' + me.deaths;
  }
  status(lost ? '等待显卡恢复' : message);
}
function stop() {
  match?.dispose();
  match = null;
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
  history.replaceState(null, '', url);
  $('#viewer').href = './renderer.html?map=' + map.id + '&quality=' + quality.value;
}

async function prepare(replay = false) {
  const map = maps.find(m => m.id === select.value);
  syncLinks(map);
  screen(replay ? 'starting' : 'loading', '正在准备 ' + map.name);
  match?.dispose();
  match = null;
  scene.reset();
  const connection = createStandaloneMatch({ map, difficulty: difficulty.value, signal,
    onEvent: e => scene.event(e, match?.state.me), onError: fail });
  const [ready] = await Promise.all([connection, scene.load(map), scene.models()]);
  signal.throwIfAborted();
  match = ready;
  scene.prepare(map, match);
  if (!replay) screen('ready');
}
function frame(now) {
  if (stage !== 'playing') return;
  try {
    const dt = Math.min(.1, Math.max(0, (now - last) / 1000));
    last = now;
    const input = controls.read(match.state.ads);
    const state = match.update(dt, input);
    scene.update(dt, state, input);
    if (state.phase === 'over') {
      screen('over');
      controls.disable();
      return;
    }
    raf = requestAnimationFrame(frame);
  } catch (error) { fail(error); }
}
function pause() {
  if (stage === 'starting') pendingPause = true;
  if (stage !== 'playing') return;
  match.setPaused(true);
  screen('paused');
  controls.disable();
}
async function play(event) {
  if (stage === 'error') return location.reload();
  if (lost || !['ready', 'paused', 'over'].includes(stage)) return;
  const replay = stage === 'over';
  pendingPause = false;
  // User activation expires on await. Request audio and pointer access now.
  controls.enable(event.pointerType === 'touch' || (policy.mobile && event.pointerType !== 'mouse'));
  audio.enable(!muted);
  if (replay) await prepare(true);
  screen('starting');
  await match.start();
  signal.throwIfAborted();
  screen('playing');
  if (lost || pendingPause || document.hidden) return pause();
  match.setPaused(false);
  last = performance.now();
  raf = requestAnimationFrame(frame);
}
async function main() {
  screen('loading', '初始化渲染器');
  const timeout = AbortSignal.timeout(15000);
  const registry = await loadMapRegistry(timeout);
  const team = registry.maps.filter(m => m.modes?.includes('tdm'));
  const [THREE, available] = await Promise.all([loadStandaloneThree(),
    Promise.all(team.map(ref => readMapManifest(registry, ref, timeout)))]);
  signal.throwIfAborted();
  maps = available.filter(m => m.clientScene === 'gltf');
  if (!maps.length) throw Error('未找到可用的训练地图。');
  const map = maps.find(m => m.id === query.get('map')) || maps.find(m => m.id === 'favela') || maps[0];
  select.replaceChildren(...maps.map(m => new Option(m.name, m.id)));
  select.value = map.id;
  if (qualityLevels.includes(query.get('quality'))) quality.value = query.get('quality');
  if (Array.from(difficulty.options).some(o => o.value === query.get('difficulty')))
    difficulty.value = query.get('difficulty');
  const dpr = Number(query.get('dpr'));
  const surface = createRenderSurface({ THREE, canvas, quality: quality.value,
    policy, dpr: dpr >= .5 && dpr <= 2 ? dpr : undefined });
  scene = createTrainingScene({ THREE, surface, policy, audio, hud: createTrainingHud(), signal, onProgress: progress });
  const inGame = () => ['playing', 'paused', 'over'].includes(stage);
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    lost = true;
    scene.contextLost();
    pause();
    screen(stage);
  }, { signal });
  canvas.addEventListener('webglcontextrestored', () => {
    try {
      lost = false;
      scene.recover(inGame());
      screen(stage);
    } catch (error) { fail(error); }
  }, { signal });
  const resized = () => scene.redraw(inGame());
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
      const s = match?.state;
      return { stage, ...scene?.stats(), phase: s?.phase, tick: s?.tick, scores: s?.scores.slice(),
        me: s?.me && { ...s.me }, difficulty: s?.room?.difficulty, ads: s?.ads };
    },
  };
  await prepare();
}
start.onclick = event => play(event).catch(fail);
window.addEventListener('pagehide', e => {
  pause();
  if (!e.persisted && !signal.aborted) { controller.abort(); stop(); }
});
main().catch(fail);
