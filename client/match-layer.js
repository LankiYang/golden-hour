import { clearInputState } from './desktop-input.js';
import { contextDiagnostics } from './webgl-context.js';

// A new view never receives an earlier context-loss event. Check both sides
// of the asynchronous stylesheet and mode imports, before changing owners.
export function assertMatchCanvasReady(runtime) {
  const renderer = runtime.gfx?.renderer;
  const status = contextDiagnostics(renderer?.domElement)?.status;
  if (status === 'failed') throw Error('显卡资源恢复失败，请刷新页面重试。');
  if (status === 'lost' || status === 'restoring' || renderer?.getContext?.()?.isContextLost())
    throw Error('显卡连接已中断，请在画面恢复后重试。');
}

// A quick join can attach a hidden input target during the click. Only the
// eventual canvas owner may suspend lobby controls or clear them on return.
export function createMatchLayer(runtime, signal, doc = document) {
  const layer = doc.createElement('div'), target = doc.createElement('div');
  layer.id = 'training-layer';
  layer.hidden = true;
  target.id = 'training-input';
  target.tabIndex = -1;
  const overlay = doc.createElement('div');
  overlay.className = 'training-overlay';
  const root = overlay.attachShadow({ mode: 'open' });
  layer.append(target, overlay);
  let restore;

  function attach() {
    const owner = doc.getElementById(layer.id);
    if (owner && owner !== layer) return false;
    if (!owner) doc.body.append(layer);
    return true;
  }
  function borrow() {
    signal.throwIfAborted();
    if (restore) throw Error('当前画面正在使用中。');
    assertMatchCanvasReady(runtime);
    const release = runtime.borrowCanvas?.();
    if (!release) throw Error('大厅画面尚未就绪，请重试。');
    const owner = doc.getElementById(layer.id);
    if (owner && owner !== layer) {
      release();
      throw Error('当前画面正在使用中。');
    }
    restore = release;
  }
  function bindInput(rotate) {
    runtime.touch?.deactivate();
    clearInputState(runtime.input);
    runtime.touch?.watchMatchOrientation?.(rotate, signal);
  }
  function dispose(beforeReturn) {
    layer.remove();
    if (!restore) return;
    const release = restore;
    restore = null;
    try {
      clearInputState(runtime.input);
      beforeReturn?.();
    } finally { release(); }
  }
  return { layer, target, root, attach, borrow, bindInput, dispose, get borrowed() { return !!restore; } };
}

export function overlayStyles(root, signal, style, message) {
  signal.throwIfAborted();
  const sheets = ['training', 'training-tactics', 'training-layout', 'optic-mark'];
  if (style) sheets.push(style);
  const links = [];
  let abort;
  return new Promise((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    let remaining = sheets.length;
    for (const name of sheets) {
      const link = (root.ownerDocument ?? document).createElement('link');
      links.push(link);
      link.rel = 'stylesheet';
      link.href = new URL('./' + name + '.css', import.meta.url).href;
      link.onload = () => {
        link.onload = link.onerror = null;
        if (--remaining === 0) resolve();
      };
      link.onerror = () => reject(Error(message));
      root.append(link);
    }
  }).finally(() => {
    signal.removeEventListener('abort', abort);
    for (const link of links) link.onload = link.onerror = null;
  });
}
