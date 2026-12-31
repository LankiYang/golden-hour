// Optional engine-to-engine direct transport suite for tools/qa-engine-session.mjs.
// Both rounds use native browser networking and the real game UI on loopback.
import assert from 'node:assert/strict';
import { startRoom } from './browser.mjs';
import { WEAPON_BY_ID } from '../../client/weapon-catalog.js';

export function localProtocols() {
  if (location.origin !== 'http://127.0.0.1:18095') return;
  const WT = window.WebTransport, RTC = window.RTCPeerConnection;
  window.WebTransport = window.RTCPeerConnection = window.WebSocket = undefined;
  window.selectProtocol = kind => {
    if (window.qa?.net?.transport) throw Error('Transport still attached');
    window.WebTransport = kind !== 'webtransport' ? undefined : class extends WT {
      constructor(url, options) {
        if (String(url) !== 'https://127.0.0.1:18468/connect') throw Error('Expected loopback WebTransport');
        super(url, options);
      }
    };
    window.RTCPeerConnection = kind !== 'webrtc' ? undefined : class extends RTC {
      constructor(options) {
        if (options?.iceServers?.length) throw Error('Unexpected ICE server');
        super(options);
      }
      setRemoteDescription(answer) {
        const candidates = answer.sdp.split(/\r?\n/).filter(line => line.startsWith('a=candidate:'));
        if (!candidates.length || candidates.some(line => !line.includes(' 127.0.0.1 18469 ')))
          throw Error('Expected loopback WebRTC candidates');
        return super.setRemoteDescription(answer);
      }
    };
  };
}

// The net module exposes no global. Observe the session's existing Connection,
// before the game consumes its first welcome. Never retain a join payload.
export function observeConnection() {
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function(event) {
    if (event.type !== 'event' || event.detail?.type !== 'welcome' || !this.writer || !this.transport)
      return dispatch.call(this, event);
    EventTarget.prototype.dispatchEvent = dispatch;
    qa.net = this;
    const send = this.send;
    this.send = function(command) {
      const { type, shotSeq, round } = command;
      if (['hello', 'scene-ready', 'shot', 'reload', 'leave', 'start'].includes(type))
        qa.link.commands.push({ type, shotSeq, round, generation: this.generation });
      return send.apply(this, arguments);
    };
    this.addEventListener('event', ({ detail: e }) => {
      const l = qa.link;
      if (e.type === 'welcome') {
        l.room = e.room;
        l.id = e.id;
        l.welcomes.push({ room: e.room, id: e.id, generation: this.generation });
        l.rows = [];
      }
      if (e.type === 'room') {
        l.host = e.host;
        if (l.phases.at(-1) !== e.phase) l.phases.push(e.phase);
        l.humans = e.players.filter(p => !p.bot).map(p => p.id);
        for (const row of e.players) {
          if (!row.bot && !row.connected && !l.substitutes.includes(row.id)) l.substitutes.push(row.id);
        }
      }
      if (e.type === 'damage' && l.humans.includes(e.attacker) && l.humans.includes(e.id))
        l.hits.push({ from: e.attacker, to: e.id, amount: e.amount, hp: Math.ceil(e.hp) });
      if (e.type === 'error' || e.type === 'reload-rejected') l.errors.push(e.message || e.type);
      if (e.type === 'left') l.left++;
    });
    this.addEventListener('snapshot', ({ detail: frame }) => {
      const l = qa.link;
      l.frames++;
      l.tick = frame.tick;
      l.rows = frame.players.filter(p => !p.bot).map(({ id, team, hp, ammo, reserve, weapon, shotAck, reload, cooldown, x, y, z }) =>
        ({ id, team, hp, ammo, reserve, weapon, shotAck, reload, cooldown, x, y, z }));
      if (l.welcomes.length > 1) l.restored ??= l.rows.find(row => row.id === l.id);
    });
    for (const event of ['interrupted', 'recovered', 'disconnected']) this.addEventListener(event, () => {
      qa.link.timeline.push({ event, stage: qa.stats().stage, generation: this.generation,
        disabled: document.querySelector('#pg-pause [data-act=resume]').disabled });
    });
    return dispatch.call(this, event);
  };
  qa.choose = kind => {
    selectProtocol(kind);
    qa.link = { kind, phases: [], commands: [], welcomes: [], humans: [], rows: [], hits: [], errors: [],
      substitutes: [], timeline: [], frames: 0, left: 0 };
  };
  qa.row = (id = qa.link.id) => qa.link.rows.find(row => row.id === id);
  qa.valid = () => {
    const { transport: t, metrics } = qa.net;
    if (!qa.net.writer || metrics.transport !== qa.link.kind) return false;
    return metrics.transport === 'webtransport' ? t instanceof WebTransport :
      t.pc instanceof RTCPeerConnection && t.pc.connectionState === 'connected' &&
      t.reliable.readyState === 'open' && t.state.readyState === 'open';
  };
  qa.sync = () => {
    const me = qa.stats()?.me, row = qa.row();
    return row && me?.alive && row.id === me.id && me.ammo === row.ammo && row.shotAck === me.shotAck &&
      me.reserve === row.reserve && me.weapon === row.weapon && me.hp === row.hp &&
      +qa.hud('#ammo').textContent === row.ammo && +qa.hud('#reserve').textContent.replace(/\D/g, '') === row.reserve &&
      +qa.hud('#health').textContent === row.hp && !row.cooldown && !row.reload && !me.reloading &&
      Math.hypot(me.x - row.x, me.z - row.z) < .06;
  };
}

export async function matches({ host, guest, both, report, click, wait, hall, create, play, quit,
  stage, checkpoint, control, aimAndTap }) {
  const ready = client => wait(client.p, () => qa.valid() && qa.sync() && qa.stats().stage === 'playing');
  async function fire(a, b) {
    await both(ready);
    const { me, target, hits } = await a.p.evaluate(() => ({
      me: qa.row(), target: qa.link.rows.find(row => row.id !== qa.link.id), hits: qa.link.hits.length,
    }));
    assert.equal(me.shotAck, 0);
    assert.ok(me.ammo > 0 && target.hp > 100 && me.team !== target.team);
    await aimAndTap(a.p, target);
    await both(c => wait(c.p, ({ me, hits }) => {
      const l = qa.link, hit = l.hits.at(-1), shooter = qa.row(me.id);
      return qa.sync() && l.hits.length > hits && hit.from === me.id && qa.row(hit.to)?.hp === hit.hp &&
        shooter?.shotAck === 1 && shooter.ammo === me.ammo - 1 && shooter.reserve === me.reserve &&
        (l.id !== me.id || qa.markers.length);
    }, { me, hits }));
    const hit = await a.p.evaluate(() => qa.link.hits.at(-1));
    assert.deepEqual(hit, await b.p.evaluate(() => qa.link.hits.at(-1)));
    assert.ok(hit.amount > 0 && hit.to === target.id && hit.hp < target.hp);
    assert.deepEqual(await a.p.evaluate(() => qa.markers), ['hit']);
    assert.deepEqual(await a.p.evaluate(() => qa.link.commands.filter(c =>
      c.generation === qa.net.generation && c.type === 'shot').map(c => c.shotSeq)), [1]);
    const views = await checkpoint(a, b);
    (report.shots ??= []).push({ transport: views[0].transport, hit, before: me.ammo, after: views[0].ammo,
      reserve: me.reserve, ack: views[0].ack });
  }

  async function reload(client) {
    const { p } = client;
    const me = await p.evaluate(() => qa.row());
    const reserve = me.reserve - (30 - me.ammo);
    assert.ok(reserve > 0 && me.ammo < 30);
    await p.keyboard.press('r');
    await wait(p, () => qa.row()?.reload > 0 && qa.stats().me.reloading && qa.hud('#reload').checkVisibility());
    await both(c => wait(c.p, ({ id, reserve }) => {
      const row = qa.row(id);
      return qa.sync() && row?.ammo === 30 && !row.reload && row.reserve === reserve;
    }, { id: me.id, reserve }));
    const [after] = await checkpoint(client);
    assert.deepEqual([after.ammo, after.reserve, after.ack], [30, reserve, me.shotAck]);
  }

  async function reconnect() {
    const previous = await host.p.evaluate(() => {
      const row = qa.row();
      qa.net.transport.close();
      return row;
    });
    await wait(host.p, () => qa.link.timeline.at(-1)?.event === 'recovered' && qa.link.restored &&
      qa.stats().stage === 'paused' && qa.visible('#pg-pause [data-act=resume]:enabled') && qa.valid(),
    null, 26000);
    await wait(guest.p, id => qa.link.substitutes.includes(id) && qa.row(id)?.shotAck === 0, previous.id);
    const l = await host.p.evaluate(() => qa.link);
    assert.deepEqual(l.timeline.map(e => [e.event, e.stage, e.disabled]),
      [['interrupted', 'paused', true], ['recovered', 'paused', false]]);
    assert.deepEqual(l.welcomes.map(w => [w.room, w.id]), Array(2).fill([report.seats.Room, previous.id]));
    assert.ok(l.welcomes[1].generation > l.welcomes[0].generation);
    assert.equal(l.host, report.seats.Guest);
    const baseline = l.restored;
    assert.deepEqual([baseline.id, baseline.weapon, baseline.team, baseline.reserve, baseline.shotAck],
      [previous.id, previous.weapon, previous.team, previous.reserve, 0]);
    // Covering AI may fire. Never refill on resume or assume a fixed count.
    assert.ok(baseline.ammo > 0 && baseline.ammo <= previous.ammo);
    await click(host.p, '#pg-pause [data-act=resume]');
    await both(ready);
    const [view] = await checkpoint(host, guest);
    assert.deepEqual([view.id, view.ammo, view.reserve, view.ack], [baseline.id, baseline.ammo, baseline.reserve, 0]);
    assert.equal(await guest.p.evaluate(id => qa.row(id).ammo, baseline.id), baseline.ammo);
  }

  for (const pair of [['webtransport', 'webrtc'], ['webrtc', 'webtransport']]) {
    stage('Direct connection: ' + pair.join(' / '));
    await both((c, i) => c.p.evaluate(kind => qa.choose(kind), pair[i]));
    await both(hall);
    const Room = await create(host);
    await guest.p.locator('#online-list [data-act="online-room:' + Room + '"][data-joinable=true]').click({ timeout: 30000 });
    await both(c => wait(c.p, room => {
      if (qa.visible('#online-error')) throw Error(qa.view().error);
      return qa.link.room === room && qa.link.humans.length === 2 && qa.stats()?.stage === 'lobby' &&
        !qa.visible('#match-loading') && qa.valid();
    }, Room, 60000));
    const [Host, Guest] = await both(c => c.p.evaluate(() => qa.net.id));
    report.seats = { Room, Host, Guest };
    assert.ok(Host && Guest && Host !== Guest);
    await startRoom(host.p);
    await both(c => play(c, 1));
    const spawn = await checkpoint(host, guest);
    assert.deepEqual(spawn.map(v => v.transport), pair);
    for (const v of spawn) assert.deepEqual([v.weapon, v.ammo, v.reserve], ['ar', 30, 150]);
    // One controller call per match while both rifles are full. From here on,
    // inventory, reloads, substitution and damage all come from the server.
    await control({ Weapon: WEAPON_BY_ID.ar.wireId, Ammo: spawn[0].ammo });
    await both(c => wait(c.p, () => qa.link.rows.length === 2 && qa.link.rows.every(r => r.hp === 5000)));
    stage('Opposing rifle hits and full reloads');
    await fire(host, guest);
    await fire(guest, host);
    await reload(host);
    await reload(guest);
    stage('Same-seat recovery over ' + pair[0]);
    await reconnect();
    stage('First confirmed shot and reload after recovery');
    await fire(host, guest);
    await reload(host);
    stage('Leave both connections and release shared canvas');
    for (const client of [host, guest]) {
      await quit(client);
      const link = await client.p.evaluate(() => {
        if (qa.net.writer || qa.net.transport || qa.net.metrics.transport) throw Error('Transport still active');
        return { ...qa.link, closed: true };
      });
      client.trace.push(link);
      assert.equal(link.left, 1);
      assert.deepEqual(link.errors, []);
      assert.deepEqual(link.phases, ['lobby', 'countdown', 'live']);
      assert.deepEqual(link.commands.filter(c => c.type === 'shot').map(c => c.shotSeq), client === host ? [1, 1] : [1]);
      assert.equal(link.commands.filter(c => c.type === 'reload').length, client === host ? 2 : 1);
      assert.equal(link.welcomes.length, client === host ? 2 : 1);
    }
  }
}
