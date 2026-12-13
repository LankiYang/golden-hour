// Run the authoritative simulation off the rendering thread. No sockets,
// remote identity, persistence or shared rooms exist in this worker.
import '../assets/training/wasm_exec.js';

const fail = error => postMessage({ type: 'failed', message: error.message });
let paused = false, last = 0, elapsed = 0;
const step = 1000 / 60;
function advance() {
  const now = performance.now();
  if (!paused) elapsed += Math.min(now - last, 100);
  last = now;
  while (elapsed >= step) {
    self.soloStep();
    elapsed -= step;
  }
}

async function boot() {
  const response = await fetch(new URL('../assets/training/solo.bin', import.meta.url));
  if (!response.ok) throw Error('无法加载单人模拟器');
  const bytes = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const params = new URL(import.meta.url).searchParams;
  self.soloMap = params.get('map');
  self.soloVersion = params.get('version');
  const go = new self.Go();
  const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
  void go.run(instance).catch(fail);
  self.onmessage = ({ data: { kind, value } }) => {
    if (kind === 'pause') {
      last = performance.now();
      paused = value;
      return;
    }
    self.soloCommand(kind, JSON.stringify(value));
    if (kind === 'join') {
      last = performance.now();
      setInterval(advance, step);
    }
  };
}
boot().catch(fail);
