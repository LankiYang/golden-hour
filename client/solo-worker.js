// Run the authoritative simulation off the rendering thread. No sockets,
// remote identity, persistence or shared rooms exist in this worker.
import '../assets/training/wasm_exec.js';

import { loadSoloFiles, fetchSoloResource, unpack } from './solo-map.js';
import { createSoloClock } from './solo-clock.js';

const fail = error => postMessage({ type: 'failed', message: error.message, retryable: error.retryable === true });

async function boot() {
  const params = new URL(import.meta.url).searchParams;
  self.soloMap = params.get('map');
  self.soloVersion = params.get('version');
  const go = new self.Go();
  const [{instance}, files] = await Promise.all([
    fetchSoloResource(new URL('../assets/training/solo.bin', import.meta.url))
      .then(unpack).then(response => response.arrayBuffer())
      .then(bytes => WebAssembly.instantiate(bytes, go.importObject)),
    loadSoloFiles(self.soloMap, self.soloVersion),
  ]);
  self.soloFiles = files;
  void go.run(instance).catch(fail);
  const clock = createSoloClock(() => self.soloStep());
  self.onmessage = ({ data: { kind, value } }) => {
    if (kind === 'pause') {
      clock.setPaused(value);
      return;
    }
    if (kind === 'input' && self.soloInput) {
      const { seq, forward = 0, right = 0, yaw = 0, pitch = 0, buttons = 0 } = value;
      self.soloInput(seq, forward, right, yaw, pitch, buttons);
      return;
    }
    // Older cached builds accept controls through the JSON command path.
    self.soloCommand(kind, JSON.stringify(value));
    if (kind === 'join') clock.join();
  };
}
boot().catch(fail);
