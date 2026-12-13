package transport

import (
	"context"
	"testing"

	"github.com/LankiYang/golden-hour/internal/game"
)

func TestCriticalEventsBypassCosmeticBurst(t *testing.T) {
	ctx := context.Background()
	events := make(chan queuedEvent, 2)
	effects := make(chan queuedEvent, cosmeticEventQueueSize)
	for i := 0; i < cosmeticEventQueueSize*4; i++ {
		if !queuePeerEvent(ctx, events, effects, game.Event{"type": "shot", "id": i}) {
			t.Fatal("cosmetic overflow must not close a healthy peer")
		}
	}
	if len(effects) != cosmeticEventQueueSize || len(events) != 0 {
		t.Fatalf("unexpected queues after burst: critical=%d cosmetic=%d", len(events), len(effects))
	}
	if !queuePeerEvent(ctx, events, effects, game.Event{"type": "damage", "attacker": 1}) {
		t.Fatal("damage confirmation was rejected behind cosmetic traffic")
	}
	snapshots := make(chan []byte, 1)
	snapshots <- []byte{1}
	next, data, ok := nextOutbound(ctx, events, snapshots, effects)
	if !ok || data != nil || next.value["type"] != "damage" {
		t.Fatalf("damage did not bypass pending cosmetic effects and snapshots: %+v, %v", next.value, data)
	}
	if _, data, ok := nextOutbound(ctx, events, snapshots, effects); !ok || len(data) != 1 || data[0] != 1 {
		t.Fatalf("snapshot did not bypass pending cosmetic effects: %v", data)
	}
}

func TestCosmeticShotPacketRoundTripFields(t *testing.T) {
	event := game.Event{"type": "shot", "id": uint32(42), "weapon": "smg",
		"x": 1.0, "y": 1.62, "z": -3.0, "dx": 0.0, "dy": 0.0, "dz": -1.0}
	packet := encodeCosmeticEvent(event)
	if len(packet) != cosmeticShotBytes || packet[3] != 3 || packet[8] != 1 {
		t.Fatalf("invalid cosmetic packet: %v", packet)
	}
}

func TestCriticalQueueOverflowFailsInsteadOfDroppingConfirmation(t *testing.T) {
	ctx := context.Background()
	events := make(chan queuedEvent, 1)
	effects := make(chan queuedEvent, 1)
	if !queuePeerEvent(ctx, events, effects, game.Event{"type": "damage"}) {
		t.Fatal("first critical event was rejected")
	}
	if queuePeerEvent(ctx, events, effects, game.Event{"type": "kill"}) {
		t.Fatal("full critical queue must force transport recovery, not silently drop a kill")
	}
}

func TestLatestSnapshotAcrossTransports(t *testing.T) {
	stats := &snapshotStats{}
	ch := make(chan []byte, 1)
	for _, p := range []game.Peer{&peer{stats: stats, snapshots: ch}, &rtcPeer{stats: stats, snapshots: ch}, &socketPeer{stats: stats, snapshots: ch}} {
		p.Snapshot([]byte{1})
		p.Snapshot([]byte{2})
		if len(ch) != 1 || (<-ch)[0] != 2 {
			t.Fatal("stale snapshot")
		}
	}
	got := stats.report()
	if got["offered"] != uint64(6) || got["replaced"] != uint64(3) || got["skipped"] != uint64(0) {
		t.Fatal(got)
	}
}
