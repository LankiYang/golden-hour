// The GLTF loader and renderer must share constructors AND object id counters.
// Resolve the namespace once, before dynamically importing any loader.
let current;
let pending;

export function bindThree(three) {
  if (three?.REVISION !== '180' || !three.Object3D || !three.WebGLRenderer)
    throw Error('地图渲染需要完整的 Three.js r180。');
  if (current && current !== three) throw Error('同一页面不能混用两份 Three.js。');
  return current = three;
}

export function getThree() {
  if (!current) throw Error('请先初始化渲染器，再加载地图或模型。');
  return current;
}

export function loadStandaloneThree() {
  if (current) return Promise.resolve(current);
  return pending ??= import('./vendor/three-module-180.js').then(bindThree);
}
