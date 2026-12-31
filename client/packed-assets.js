// Toy builds populate this table. Other hosts keep the native GLB paths.
const packed = /* toy-assets */ {};
const base = new URL('../', import.meta.url).href;
export const packedBuild = Object.keys(packed).length > 0;

// Track the actual gzip output stream, never a URL or a response header.
// Response.clone() replaces the body with a tee branch whose chunks may be
// shared. Neither branch can claim the original stream.
const decodedBodies = new WeakSet();
export function claimPackedBody(body) {
  return decodedBodies.delete(body);
}

export async function fetchAsset(url, options, fetcher = fetch) {
  // Actor URLs may carry ?v=SHA. Packed filenames already contain the hash.
  const key = url.href?.split(/[?#]/, 1)[0];
  const file = key?.startsWith(base) && packed[key.slice(base.length)];
  if (!file) return fetcher(url, options);
  const response = await fetcher(new URL(file, base), options);
  if (!response.ok) return response;
  // Stream directly into the existing GLB reader, preserving its cancellation,
  // decoded-byte progress and SHA checks. The CDN only needs to serve .bin.
  const gzip = new DecompressionStream('gzip');
  const decoded = new Response(response.body.pipeThrough(gzip));
  if (decoded.body === gzip.readable) decodedBodies.add(decoded.body);
  return decoded;
}
