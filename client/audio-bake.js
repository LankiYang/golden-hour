// Work is optional. Playback can populate the same cache before its batch arrives.
export function bakeAudio(rate, queue, cache, fallback) {
  if (!queue.length) return true;
  let worker, timer;
  function stop() {
    clearTimeout(timer);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
  }
  function failed() {
    stop();
    fallback(queue.filter(key => !cache[key]));
  }
  try {
    worker = new Worker(new URL('./audio-bake-worker.js', import.meta.url));
    worker.onerror = worker.onmessageerror = failed;
    worker.onmessage = ({ data }) => {
      if (!data) return stop();
      cache[data.key] ??= data.pcm;
    };
    timer = setTimeout(failed, 15000);
    worker.postMessage({ rate, queue });
    return true;
  } catch {
    if (worker) stop();
    return false;
  }
}
