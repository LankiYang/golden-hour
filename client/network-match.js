import { createMatchCore } from './match-core.js';
import { ONLINE_TIMING } from './session-timing.js';

// RoomSession owns the transport across rounds. Only its ordered events and
// RoomScene's accepted frames may enter this round's private event target.
export function createNetworkMatch({
  net, mapData, room, welcome, loadout, signal, onEvent, onError = () => {},
  cooperative = room.modeAdapter === 'zombies',
}) {
  let disposed = false;
  const writable = () => !disposed && !signal?.aborted && !net.intentional && !net.handshake &&
    (!('writer' in net) || !!net.writer);
  const connection = Object.assign(new EventTarget(), {
    id: net.id ?? welcome.id, timing: net.timing ?? ONLINE_TIMING, metrics: net.metrics,
    input(command) {
      if (writable()) net.input(command);
    },
    async send(command) {
      if (!writable()) return;
      // Connection owns write failures and recovery. An outstanding command
      // from a lost transport can reject after the next welcome has arrived.
      try { await net.send(command); return performance.now(); } catch {}
    },
    leave() {},
  });
  function event(e) {
    connection.dispatchEvent(new CustomEvent('event', { detail: e }));
  }
  function snapshot(frame) {
    connection.dispatchEvent(new CustomEvent('snapshot', { detail: frame }));
  }
  const match = createMatchCore({
    connection, mapData, modeId: room.modeId, cooperative, networked: true, signal,
    onEvent, onError, onDeployment() {},
    connect() {
      event(welcome);
      event(room);
    },
  });
  const started = match.start({ slots: loadout.slots, handling: loadout.handling, waitForShotAck: false });
  started.catch(error => {
    if (!disposed && !signal?.aborted) onError(error);
  });
  return {
    ...match, event, snapshot,
    start: () => started,
    // Skip local prediction too while there is no way to submit the input.
    update: (dt, input) => writable() ? match.update(dt, input) : match.state,
    equip: weapon => writable() && match.equip(weapon),
    interact: () => writable() && match.interact(),
    dispose(reason) {
      disposed = true;
      match.dispose(reason);
    },
  };
}
