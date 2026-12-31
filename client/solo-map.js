// Resolved relative to the versioned client module, both on Go and on Toy.
const assets = new URL('../assets/', import.meta.url);
const utf8 = new TextEncoder();
const mismatch = () => Error('单人地图版本不一致，请刷新游戏。');

// Restrict startup retry to transport failures. Never retry invalid
// manifests, unsupported modes, decompression failures or a mismatched WASM.
export async function fetchSoloResource(url, fetcher = fetch) {
  let response;
  try { response = await fetcher(url, { credentials: 'omit' }); }
  catch (error) {
    if (error?.name !== 'TypeError') throw error;
    throw Object.assign(Error('读取单人模拟资源时网络中断，请重试。'), { retryable: true });
  }
  if (response.status === 408 || response.status === 429 || response.status >= 500)
    throw Object.assign(Error('单人模拟资源暂不可用，请重试。'), { retryable: true });
  return response;
}

export async function unpack(response) {
  if (!response.ok) throw Error('无法加载单人模拟资源。');
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
}

// Only fetch fixed filenames from the selected release. Go validates the
// manifest, collision, routes and mode compatibility using its live loaders.
export async function loadSoloFiles(id, version, fetcher = fetch) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id) ||
      typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(version)) throw mismatch();
  const read = async path => {
    const response = await fetchSoloResource(new URL(path, assets), fetcher);
    if (!response.ok) throw Error('无法读取单人地图资源，请重试。');
    return response;
  };
  const {manifests, ...catalog} = await (await read('maps/catalog.json')).json();
  const refs = catalog.maps?.filter(ref => ref.id === id);
  if (catalog.schema !== 1 || refs?.length !== 1 || refs[0].version !== version) throw mismatch();
  const root = 'maps/' + id + '/' + version + '/';
  const files = {'maps/catalog.json': utf8.encode(JSON.stringify(catalog))};
  const load = async name => {
    if (name === 'manifest.json' && manifests?.[id]) {
      files[root + name] = utf8.encode(JSON.stringify(manifests[id]));
      return;
    }
    files[root + name] = new Uint8Array(await (await read(root + name)).arrayBuffer());
  };
  if (refs[0].simulation === undefined) {
    await Promise.all(['manifest.json', 'world.json', 'gameplay.json'].map(load));
  } else {
    if (refs[0].simulation !== 'field.bin') throw mismatch();
    const [data] = await Promise.all([
      read('training/field.bin').then(unpack).then(response => response.json()), load('manifest.json'),
    ]);
    if (data.id !== id || data.version !== version) throw mismatch();
    files[root + 'world.json'] = utf8.encode(data.world);
    files[root + 'gameplay.json'] = utf8.encode(data.gameplay);
    files['.local/cordon/poses.json'] = utf8.encode(data.poses);
    files['docs/design/grayharbor/balance.json'] = utf8.encode(data.balance);
  }
  return files;
}
