// Real browser transports and game simulation, independent of WebGL startup.
// Run only against the local QA server. Synthetic IDs never contact Toy.
import assert from "node:assert/strict";
import { WEAPON_IDS } from "../../client/weapon-catalog.js";
const { chromium } = await import(process.env.GH_PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({ headless: true, executablePath: process.env.GH_CHROME_PATH });
const base = "http://127.0.0.1:18095";

async function connect(hello, kind, expected = kind) {
  const page = await browser.newPage();
  await page.goto(base + "/api/health");
  await page.evaluate(async ({ hello, kind }) => {
    const { Connection } = await import("/client/net.js");
    const { loadApiConfig } = await import("/client/api-config.js");
    const config = await loadApiConfig(location.origin, location.href);
    if (kind === "webrtc") config.preferredTransport = kind;
    const net = window.net = new Connection();
    window.eventsSeen = [];
    net.addEventListener("event", ({ detail }) => {
      eventsSeen.push(detail);
      if (detail.type === "room" && detail.deploying) {
        void net.send({ type: "scene-ready", round: detail.round });
      }
    });
    net.addEventListener("snapshot", ({ detail }) => {
      window.phase = detail.phase;
      window.selfPlayer = detail.players.find(p => p.id === net.id);
    });
    net.addEventListener("recovered", () => { window.resumed = true; });
    await net.connect({ ...hello, sceneSync: true, uid: "toid_v1_k01_" + hello.name.repeat(44) }, config);
  }, { hello, kind });
  await page.waitForFunction(() => window.selfPlayer && eventsSeen.some(e => e.type === "room"));
  assert.equal(await page.evaluate(() => net.metrics.transport), expected);
  return page;
}

try {
  const host = await connect({
    name: "X", create: true, mapId: "hotel", modeId: "tdm", primary: "rpk",
    rpkBuild: { magazine: "rpk75" },
  }, "webtransport");
  await host.evaluate(() => net.send({ type: "equip", weapon: "rpk", rpkBuild: { magazine: "rpk75" } }));
  const room = await host.evaluate(() => net.hello.room);
  // The guest always requests WebRTC first. A network without ICE can
  // explicitly verify fallback. Never report a WebSocket as a WebRTC pass.
  const expected = process.env.EXPECT_GUEST_TRANSPORT ?? "webrtc";
  assert.ok(["webrtc", "websocket"].includes(expected));
  const guest = await connect({ name: "Y", room }, "webrtc", expected);
  const [a, b] = await Promise.all([host, guest].map(page => page.evaluate(() => net.id)));
  assert.equal(await guest.evaluate(() => net.hello.room), room);
  await host.evaluate(() => net.send({ type: "start" }));
  await Promise.all([host, guest].map(page => page.waitForFunction(() => window.phase === "live")));
  assert.deepEqual(await host.evaluate(() => [selfPlayer.weapon, selfPlayer.ammo]), ["rpk", 75]);
  console.log("WebTransport and", expected, "entered the same match with a 75-round RPK");
  // A bot covers a disconnected player and can move out of the sight line.
  // Restore the firing lane only after checking the real resumed ammo count.
  const placePlayers = async ammo => {
    const response = await fetch("http://127.0.0.1:18096/control", {
      method: "POST", body: JSON.stringify({
        Room: room, Host: a, Guest: b, Weapon: WEAPON_IDS.indexOf("rpk"), Ammo: ammo,
      }),
    });
    assert.equal(response.status, 200);
    const { host: from, guest: to } = await response.json();
    await host.waitForFunction(() => selfPlayer.hp > 100);
    return { yaw: Math.atan2(from.X - to.X, from.Z - to.Z), pitch: -Math.atan2(.47, 4) };
  };
  const fire = async ammo => {
    const aim = await placePlayers(ammo);
    const start = await host.evaluate(aim => {
      const start = eventsSeen.length;
      return net.send({ type: "shot", weapon: "rpk", shotSeq: 1, ...aim }).then(() => start);
    }, aim);
    await host.waitForFunction(({ start, ammo, a, b }) =>
      selfPlayer.shotAck === 1 && selfPlayer.ammo === ammo - 1 &&
      eventsSeen.slice(start).filter(e => e.type === "damage" && e.attacker === a && e.id === b).length === 1,
    { start, ammo, a, b }, { timeout: 5000 });
  };
  await fire(75);
  console.log("Confirmed RPK damage and ammunition 75 → 74");
  await host.evaluate(() => net.transport.close());
  await host.waitForFunction(() => window.resumed && selfPlayer.shotAck === 0, null, { timeout: 18000 });
  assert.deepEqual(await host.evaluate(() => [net.id, net.hello.room, selfPlayer.weapon]), [a, room, "rpk"]);
  // Covering AI can fire during a disconnect. Check the actual resumed
  // magazine instead of assuming it still contains exactly 74 rounds.
  const remaining = await host.evaluate(() => selfPlayer.ammo);
  assert.ok(remaining > 0 && remaining <= 74);
  await fire(remaining);
  await Promise.all([host, guest].map(page => page.evaluate(() => net.leave())));
  console.log("Same-seat resume, first post-resume shot and ammunition", remaining, "→", remaining - 1);
} finally {
  await browser.close();
}
