// Node 24, once against tools/qa-local. Ten WebSocket seats, no renderer.
// Use --baseline only against a server that always sends full lists.
// Compare the server's tick/time stamps and client arrival times separately.
// Byte counts include the JSON line ending and exclude WebSocket framing.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { encodeInput, decodeSnapshot } from '../../client/net.js';
import { joinBuildFields } from '../../client/online-builds.js';
import { readActorGear } from '../../client/actor-gear.js';
import { ATTACHMENT_SLOTS, WEAPON_ATTACHMENT_CHOICES, WEAPON_PROTOCOL_LIMITS } from '../../client/weapon-catalog.js';

const origin = 'http://127.0.0.1:18095';
const endpoint = origin.replace('http:', 'ws:') + '/api/socket';
const control = 'http://127.0.0.1:18096/control';
assert.equal(endpoint, 'ws://127.0.0.1:18095/api/socket');
assert.equal(control, 'http://127.0.0.1:18096/control');
const out = '.local/w18/ten/' + Date.now();
const baseline = process.argv.includes('--baseline');
const report = { endpoint, control, baseline, started: new Date(), steps: [] };
const primaries = ['ar', 'smg', 'shotgun', 'm200', 'rpk', 'acr', 'vector', 'scar', 'mk14', 'ar'];
const peers = [];
let failure, leaving = false;

async function wait(label, test, ms = 5000) {
  const until = performance.now() + ms;
  while (true) {
    if (failure && !leaving) throw failure;
    if (test()) return;
    if (performance.now() > until) throw Error('Timeout: ' + label);
    await sleep(10);
  }
}

function receive(p, data) {
  if (typeof data === 'string') {
    const e = JSON.parse(data);
    switch (e.type) {
      case 'error': throw Error(p.name + ' ' + e.message);
      case 'welcome':
        assert.ok(!p.id);
        p.id = e.id;
        p.room = e.room;
        p.mags = Object.fromEntries(e.weapons.map(w => [w.id, w.mag]));
        assert.deepEqual([e.mapId, e.modeId, e.tickRate, e.snapshotRate], ['killhouse', 'tdm', 60, 30]);
        break;
      case 'room': p.roster = e; break;
      case 'actor-gear': {
        assert.ok(p.optIn, 'Legacy client received actor-gear');
        const size = Buffer.byteLength(data);
        assert.ok(size <= 2048, 'Ten-player gear message exceeded 2 KiB');
        if (Object.hasOwn(e, 'seat')) p.patches++;
        p.applied = readActorGear(e, p.room, 1, p.applied);
        assert.ok(p.applied instanceof Map, p.name + ' rejected a gear message');
        p.lastGearBytes = size;
        p.gearBytes += size;
        p.maxGearBytes = Math.max(size, p.maxGearBytes);
        p.gear = e;
        p.events++;
        break;
      }
      case 'equipped': p.equipped.push(e.weapon); break;
      case 'round-end': p.ended = e.round; break;
      case 'left': p.left = true; break;
    }
    return;
  }
  const bytes = new Uint8Array(data);
  const frame = decodeSnapshot(bytes);
  assert.ok(frame && (!p.frame || frame.tick > p.frame.tick), 'Bad or out-of-order snapshot');
  p.frame = frame;
  if (frame.phase !== 'live' || leaving) return;
  assert.ok(frame.players.length === 10 && frame.players.every(q => q.connected && !q.bot && q.alive && !q.deaths),
    'Lost a live participant');
  assert.equal(frame.players.filter(q => q.team === 0).length, 5);
  assert.equal(bytes[3], p.kind);
  p.live.push({ tick: frame.tick, time: frame.time, received: performance.now() });
  p.snapshotBytes += bytes.length;
}

async function join(primary, index) {
  const label = String.fromCharCode(65 + index);
  // Two different ARs, including one sparse build. All pistols are factory.
  const build = index === 9 ? { optic: 'holo' } : Object.fromEntries(
    Object.entries(WEAPON_ATTACHMENT_CHOICES[primary]).map(([slot, options]) => [slot, options[1]]));
  const socket = new WebSocket(endpoint, { protocols: ['gh-pvp-v1'], headers: { Origin: origin } });
  socket.binaryType = 'arraybuffer';
  const p = { name: 'QA-' + label, socket, primary, weapon: primary, build,
    optIn: index < 8, kind: index < 8 ? 5 : index === 8 ? 4 : 2, live: [], equipped: [],
    events: 0, patches: 0, gearBytes: 0, maxGearBytes: 0, snapshotBytes: 0,
    send: cmd => socket.send(JSON.stringify(cmd) + '\n') };
  peers.push(p);
  socket.onmessage = ({ data }) => {
    try { receive(p, data); } catch (error) { failure ??= error; }
  };
  socket.onerror = event => { if (!p.left) failure ??= Error(p.name + ' ' + event.message); };
  socket.onclose = () => { if (!p.left) failure ??= Error(p.name + ' closed before left'); };
  await wait(p.name + ' open', () => socket.readyState === WebSocket.OPEN);
  assert.equal(socket.url, endpoint);
  assert.equal(socket.protocol, 'gh-pvp-v1');
  p.send({ type: 'hello', name: p.name, uid: 'toid_v1_k01_' + label.repeat(44),
    ...(index ? { room: report.room } : { create: true, mapId: 'killhouse', modeId: 'tdm' }),
    primary, weaponProtocol: WEAPON_PROTOCOL_LIMITS.length, shotAcks: p.kind !== 2,
    compactSnapshots: p.kind === 5, ...(p.optIn && { actorGear: true }),
    ...joinBuildFields({ weaponBuild: id => id === primary ? build : undefined }, primary) });
  await wait(p.name + ' welcome', () => p.id && p.roster);
  report.room ??= p.room;
  assert.equal(p.room, report.room);
}

// Rebuild the expected complete view from the ten scripted selections each
// time, independently of both the wire representation and client merge logic.
function expectedView(actors) {
  return new Map(actors.map(({ id, weapon, deaths, build }) => {
    const parts = ATTACHMENT_SLOTS.map(slot => build[slot] ?? WEAPON_ATTACHMENT_CHOICES[weapon][slot][0] ?? '');
    const canonical = Object.fromEntries(ATTACHMENT_SLOTS.map((slot, i) => [slot, parts[i]]));
    return [id, { weapon, deaths, build: { ...canonical, camo: 'factory' }, key: [weapon, ...parts].join(':') }];
  }));
}

// Each equip is separated by several acknowledged snapshots. Exactly one
// seat changes per step after the initial list, with no coalesced changes.
async function checkpoint(changed) {
  const seq = report.steps.length + 1;
  if (changed) {
    changed.weapon = changed.weapon === 'pistol' ? changed.primary : 'pistol';
    changed.send({ type: 'equip', weapon: changed.weapon });
  }
  const actors = peers.filter(p => p.weapon !== 'pistol')
    .map(({ id, weapon, build }) => ({ id, weapon, deaths: 0, build }));
  const full = { type: 'actor-gear', room: report.room, round: 1, actors };
  const patch = !baseline && !!changed && actors.length >= 2;
  const expected = patch ? { ...full, seat: changed.id, actors: actors.filter(a => a.id === changed.id) } : full;
  const view = expectedView(actors);
  const before = peers.map(p => p.live.length);
  const frames = !changed || actors.length === 0 || actors.length === 10 ? 16 : 4;
  peers.forEach((p, i) => p.socket.send(encodeInput({ seq, yaw: i / 10 + seq / 100 })));
  await wait('step ' + seq, () => peers.every((p, i) =>
    p.live.length >= before[i] + frames && p.frame.phase === 'live' &&
    p.frame.players.every(q => q.ack === seq) && (!p.optIn || p.events >= seq)));
  for (const p of peers) {
    assert.equal(p.events, p.optIn ? seq : 0, p.name + ' unexpected gear event count');
    if (p.optIn) {
      assert.deepEqual(p.gear, expected, p.name + ' wire message at step ' + seq);
      assert.deepEqual(p.applied, view, p.name + ' merged client view at step ' + seq);
      assert.equal(p.lastGearBytes, peers[0].lastGearBytes);
    }
    assert.deepEqual(p.frame.players.map(q => [q.id, q.weapon, q.ammo]),
      peers.map(q => [q.id, q.weapon, q.mags[q.weapon]]));
  }
  report.steps.push({ seq, changed: changed?.name, weapon: changed?.weapon, actors: actors.length,
    patch, gearBytesPerSubscriber: peers[0].lastGearBytes, fullListBytes: Buffer.byteLength(JSON.stringify(full) + '\n'),
    minNewFrames: Math.min(...peers.map((p, i) => p.live.length - before[i])) });
}

function summary(p) {
  const first = p.live[0], last = p.live.at(-1);
  const result = { name: p.name, id: p.id, optIn: p.optIn, primary: p.primary, kind: p.kind,
    equipped: p.equipped, gearMessages: p.events, patches: p.patches, fullLists: p.events - p.patches,
    gearBytes: p.gearBytes, maxGearBytes: p.maxGearBytes,
    liveSnapshots: p.live.length, snapshotBytes: p.snapshotBytes, left: !!p.left,
    closed: p.socket.readyState === WebSocket.CLOSED };
  if (p.live.length < 2) return result;
  const intervals = (last.tick - first.tick) / 2;
  const rate = (count, ms) => +(1000 * count / ms).toFixed(2);
  const maxGap = field => Math.round(Math.max(...p.live.slice(1).map((x, i) => x[field] - p.live[i][field])));
  return { ...result, firstTick: first.tick, lastTick: last.tick, missedSnapshots: intervals + 1 - p.live.length,
    serverHz: rate(intervals, last.time - first.time), maxServerGapMs: maxGap('time'),
    receivedHz: rate(p.live.length - 1, last.received - first.received), maxArrivalGapMs: maxGap('received') };
}

async function run() {
  for (const [index, primary] of primaries.entries()) await join(primary, index);
  assert.equal(new Set(peers.map(p => p.id)).size, 10);
  await wait('ten lobby seats', () => peers.every(p => p.roster.phase === 'lobby' &&
    p.roster.players.length === 10 && p.roster.players.every(q => q.connected && !q.bot)));
  const [host] = peers;
  host.send({ type: 'start' });
  await wait('live', () => peers.every(p => p.live.length && p.roster.phase === 'live'), 10000);
  await checkpoint();
  for (let pass = 0; pass < 4; pass++) {
    for (const p of peers) await checkpoint(p);
  }
  for (const p of peers) {
    assert.deepEqual(p.equipped, ['pistol', p.primary, 'pistol', p.primary]);
    assert.equal(p.roster.round, 1);
    assert.equal(p.patches > 0, p.optIn && !baseline, p.name + ' unexpected patch usage');
  }
  report.fullListBytesPerSubscriber = report.steps.reduce((sum, step) => sum + step.fullListBytes, 0);
  report.savedBytesPerSubscriber = report.fullListBytesPerSubscriber - host.gearBytes;
  assert.ok(baseline ? report.savedBytesPerSubscriber === 0 : report.savedBytesPerSubscriber > 0);
  // Only end our own new room after all observations have finished.
  const res = await fetch(control, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
    body: JSON.stringify({ Action: 'timeout', Room: report.room, Host: host.id }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
  await wait('results', () => peers.every(p => p.ended === 1 && p.frame.phase === 'over'));
  for (const p of peers) {
    assert.equal(p.events, p.optIn ? report.steps.length : 0, p.name + ' stale gear at settlement');
  }
}

async function leave() {
  leaving = true;
  for (const p of peers) {
    if (p.socket.readyState === WebSocket.OPEN && p.id) p.send({ type: 'leave' });
    else p.socket.close();
  }
  try {
    await wait('closed sockets', () => peers.every(p => p.socket.readyState === WebSocket.CLOSED), 3000);
  } finally {
    for (const p of peers) p.socket.close();
  }
  assert.ok(peers.every(p => p.left), 'Missing leave acknowledgement');
}

await mkdir(out, { recursive: true });
console.log(out);
try {
  await run();
} catch (error) {
  failure ??= error;
} finally {
  try { await leave(); } catch (error) { failure ??= error; }
  report.peers = peers.map(summary);
  report.ok = !failure;
  report.failure = failure?.stack;
  await writeFile(out + '/report.json', JSON.stringify(report, null, 2));
}
if (failure) throw failure;
console.table(report.peers.map(({ name, kind, patches, fullLists, gearBytes, maxGearBytes, liveSnapshots,
  missedSnapshots, serverHz, receivedHz, left, closed }) => ({ name, kind, patches, fullLists,
  gearBytes, maxGearBytes, liveSnapshots, missedSnapshots, serverHz, receivedHz, left, closed })));
