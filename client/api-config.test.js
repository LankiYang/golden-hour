import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { apiOrigin, loadApiConfig, rtcSignalingURL, socketURL } from "./api-config.js";

const toyPage = "https://www.bilibilitoy.com/toy/golden-hour/version-7/index.html?api-origin=https://evil.test";
const backend = "https://203.0.113.10:8008";

async function server(t, handler) {
  const instance = http.createServer(handler);
  await new Promise(resolve => instance.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { instance.close(resolve); instance.closeAllConnections(); }));
  return `http://127.0.0.1:${instance.address().port}`;
}

test("native pages and localhost development resolve API and RTC at their origin, not the page subpath", async t => {
  const origin = await server(t, (req, res) => {
    if (req.url !== "/api/config") { res.writeHead(404).end(); return; }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ rtc: { url: "/api/rtc/offer" } }));
  });
  const page = origin + "/deep/index.html?api-origin=https://evil.test";
  assert.equal(apiOrigin(undefined, page), origin);
  const config = await loadApiConfig(undefined, page);
  assert.equal(rtcSignalingURL(config.rtc, page).href, origin + "/api/rtc/offer");
  assert.equal(apiOrigin("http://localhost:8080", page), "http://localhost:8080");
});

test("an explicitly disabled backend never falls back to the Toy host or a query-supplied server", async t => {
  let requests = 0;
  const origin = await server(t, (_req, res) => { requests++; res.end("{}"); });
  await assert.rejects(loadApiConfig("", origin + "/toy/golden-hour/v1/index.html?api-origin=" + backend), /联机功能暂未开放/);
  assert.equal(requests, 0);
});

test("Toy config approves only its HTML-selected backend and ignores JSON origin grants", async () => {
  const config = await loadApiConfig(backend, toyPage, async () => ({
    ok: true,
    json: async () => ({ rtc: { url: "/api/rtc/offer", apiOrigin: "https://evil.test", origin: "https://evil.test" } }),
  }));
  assert.equal(rtcSignalingURL(config.rtc, toyPage).href, backend + "/api/rtc/offer");
  config.rtc.url = "https://evil.test/api/rtc/offer";
  assert.throws(() => rtcSignalingURL(config.rtc, toyPage), /批准/);
  assert.throws(() => rtcSignalingURL({ url: backend + "/api/rtc/offer", origin: backend }, toyPage), /批准/);
  for (const target of ["https://evil.test/api/rtc/offer", "//evil.test/api/rtc/offer", "https://user:pass@203.0.113.10:8008/api/rtc/offer"]) {
    await assert.rejects(loadApiConfig(backend, toyPage, async () => ({ ok: true, json: async () => ({ rtc: { url: target, origin: "https://evil.test" } }) })), /批准/);
  }
});

test("backend approval refuses paths, credentials and insecure remote HTTP", () => {
  for (const value of ["http://203.0.113.10:8008", "https://host.test/api", "https://user:pass@host.test", "https://host.test/?api=x", "https://host.test/#x", "javascript:alert(1)"])
    assert.throws(() => apiOrigin(value, toyPage));
});

test("the WebSocket fallback is only offered by the approved API origin", async () => {
  const config = await loadApiConfig(backend, toyPage, async () => ({ ok: true,
    json: async () => ({ websocket: true, socketUrl: "wss://evil.test/socket" }),
  }));
  assert.equal(socketURL(config).href, "wss://203.0.113.10:8008/api/socket");
  assert.equal(socketURL({ ...config }), null);
});

test("config HTTP redirects cannot grant a different backend", async t => {
  let leaked = 0;
  const other = await server(t, (_req, res) => { leaked++; res.end("{}"); });
  const origin = await server(t, (_req, res) => res.writeHead(302, { Location: other + "/api/config" }).end());
  await assert.rejects(loadApiConfig(origin, origin + "/index.html"));
  assert.equal(leaked, 0);
});

test("cross-origin request failures expose a real health trust entry, remain truthful, and allow retry", async () => {
  let attempts = 0;
  const request = async () => {
    if (++attempts === 1) throw new TypeError("Failed to fetch");
    return { ok: true, json: async () => ({ rtc: { url: "/api/rtc/offer" } }) };
  };
  await assert.rejects(loadApiConfig(backend, toyPage, request), error => {
    assert.equal(error.message, "Failed to fetch");
    assert.equal(error.trustURL, backend + "/api/health");
    return true;
  });
  const retry = await loadApiConfig(backend, toyPage, request);
  assert.equal(rtcSignalingURL(retry.rtc, toyPage).origin, backend);
  await assert.rejects(loadApiConfig(undefined, backend + "/", async () => { throw Error("offline"); }), error => {
    assert.equal(error.trustURL, undefined);
    return true;
  });
});
