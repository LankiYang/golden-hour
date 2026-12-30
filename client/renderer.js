import { loadStandaloneThree } from './three-runtime.js';
import { createSceneViewer, validCamera, qualityLevels } from './scene-viewer.js';
import { startupPolicy } from './performance-policy.js';
import { loadMapRegistry, readMapManifest, readJSON, mapCamera } from './maps/map-registry.js';

const query = new URL(location.href).searchParams;
const select = document.querySelector('#maps');
const panel = document.querySelector('section');
const progress = document.querySelector('progress');
const retry = document.querySelector('#retry');
const labels = { verify: '正在校验地图', parse: '正在解析模型', geometry: '正在解码几何体',
  textures: '正在准备材质', lighting: '正在准备光照', mount: '正在绘制场景' };

function status(text, ratio, error = false) {
  panel.hidden = !text;
  panel.querySelector('output').textContent = text || '';
  retry.hidden = !error;
  progress.hidden = error;
  if (Number.isFinite(ratio)) progress.value = ratio;
  else progress.removeAttribute('value');
}

function onProgress({ stage, loaded, total, ratio }) {
  if (stage === 'download') status('正在下载地图  ' + Math.round(loaded * 100 / total) + '%', loaded / total);
  else status(labels[stage] || '正在加载场景', ratio);
}

async function initialCamera(map, specified) {
  if (specified !== null) {
    const pose = specified.split(',').map(n => n.trim() ? Number(n) : NaN);
    if (!validCamera(pose)) throw Error('相机参数无效。');
    return pose;
  }
  const camera = mapCamera(map);
  if (camera) return camera;
  // Other maps use a real spawn, with no world collision or navigation download.
  const url = new URL('../assets/maps/' + map.id + '/' + map.version + '/gameplay.json', import.meta.url);
  const { spawns } = await readJSON(url, AbortSignal.timeout(8000), fetch);
  return mapCamera(map, spawns);
}

async function main() {
  const policy = startupPolicy({ coarse: matchMedia('(pointer:coarse)').matches, userAgent: navigator.userAgent,
    platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints, devicePixelRatio });
  const signal = AbortSignal.timeout(12000);
  const catalog = loadMapRegistry(signal).then(async registry => {
    const all = await Promise.all(registry.maps.map(ref => readMapManifest(registry, ref, signal)));
    const team = new Set(registry.maps.filter(ref => ref.modes?.includes('tdm')).map(ref => ref.id));
    for (const map of all) map.team = team.has(map.id);
    return all.filter(map => map.clientScene === 'gltf');
  });
  const [THREE, maps] = await Promise.all([loadStandaloneThree(), catalog]);
  const map = maps.find(m => m.id === (query.get('map') || 'favela'));
  if (!map) throw Error('当前版本不支持该独立场景。');
  select.replaceChildren(...maps.map(m => new Option(m.name, m.id)));
  select.value = map.id;
  const quality = query.get('quality') || 'high';
  const dpr = Number(query.get('dpr'));
  if (!qualityLevels.includes(quality) || (query.has('dpr') && !(dpr >= .5 && dpr <= 2)))
    throw Error('画质或分辨率参数无效。');
  const viewer = createSceneViewer({ THREE, canvas: document.querySelector('canvas'), policy, quality, dpr, onProgress,
    onStatus: state => status(state === 'lost' ? '等待显卡恢复' : '') });
  window.addEventListener('pagehide', event => { if (!event.persisted) viewer.dispose(); });
  window.addEventListener('pageshow', event => { if (event.persisted) viewer.render(); });
  document.querySelector('#reset').onclick = viewer.reset;
  const preset = document.querySelector('#quality');
  const training = document.querySelector('#training');
  function linkTraining() {
    training.hidden = !maps.find(m => m.id === select.value)?.team;
    training.href = './training.html?map=' + select.value + '&quality=' + preset.value;
  }
  preset.value = quality;
  preset.onchange = () => {
    viewer.setQuality(preset.value);
    preset.blur();
    linkTraining();
    const url = new URL(location.href);
    url.searchParams.set('quality', preset.value);
    history.replaceState(null, '', url);
  };
  async function show(selected, camera = null) {
    preset.disabled = select.disabled = true;
    status('正在加载 ' + selected.name);
    await viewer.load(selected, await initialCamera(selected, camera));
    document.title = selected.name + ' · Golden Hour';
    if (!viewer.stats().lost) status('');
    preset.disabled = select.disabled = false;
    linkTraining();
  }
  select.onchange = async () => {
    const selected = maps.find(m => m.id === select.value);
    const url = new URL(location.href);
    url.searchParams.set('map', selected.id);
    url.searchParams.delete('camera');
    history.replaceState(null, '', url);
    select.blur();
    try { await show(selected); } catch (error) { fail(error); }
  };
  await show(map, query.get('camera'));
  window.mapViewer = viewer;
}

function fail(error) {
  console.error(error);
  status(error.message || '无法载入场景。', undefined, true);
}

retry.onclick = () => location.reload();
const toggle = () => document.body.classList.toggle('clean');
document.querySelector('#hide').onclick = toggle;
window.addEventListener('keydown', e => { if (e.code === 'KeyH' && !e.repeat && !e.ctrlKey && !e.metaKey) toggle(); });
document.querySelector('canvas').ondblclick = () => document.body.classList.remove('clean');
if (query.get('ui') === '0') toggle();
const expand = document.querySelector('#expand');
expand.hidden = !document.fullscreenEnabled;
expand.onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
main().catch(fail);
