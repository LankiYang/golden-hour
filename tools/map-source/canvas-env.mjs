import { createCanvas, CanvasElement, ImageData } from '@napi-rs/canvas';

export function installCanvasEnvironment() {
  globalThis.document = { createElement(tag) {
    if (tag !== 'canvas') throw Error(`Unsupported authoring element: ${tag}`);
    return createCanvas(1, 1);
  } };
  globalThis.window = {};
  globalThis.HTMLCanvasElement = CanvasElement;
  globalThis.ImageData = ImageData;
  // GLTFExporter interprets any image.data as DataTexture pixels. Browser
  // canvases have no data property; napi's data() otherwise exports all zeros.
  delete CanvasElement.prototype.data;
  CanvasElement.prototype.toBlob = function(callback, type = 'image/png') {
    // Bound encoding memory instead of queueing every large canvas on libuv.
    callback(new Blob([this.encodeSync(type === 'image/jpeg' ? 'jpeg' : 'png')], { type }));
  };
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); }); }
    readAsDataURL(blob) { blob.arrayBuffer().then(result => {
      this.result = `data:${blob.type};base64,${Buffer.from(result).toString('base64')}`;
      this.onloadend?.();
    }); }
  };
}
