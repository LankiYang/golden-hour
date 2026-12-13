package transport

import (
	"context"
	"encoding/binary"
	"math"
	"sync/atomic"

	"github.com/LankiYang/golden-hour/internal/game"
)

const cosmeticEventQueueSize = 32
const cosmeticShotBytes = 36

func cosmeticEvent(event game.Event) bool {
	return event["type"] == "shot"
}

func encodeCosmeticEvent(event game.Event) []byte {
	if !cosmeticEvent(event) {
		return nil
	}
	id, ok := event["id"].(uint32)
	if !ok {
		return nil
	}
	weapon, ok := event["weapon"].(string)
	if !ok {
		return nil
	}
	weaponIndex, ok := game.WeaponWireID(weapon)
	if !ok {
		return nil
	}
	values := [6]float64{}
	for i, key := range [...]string{"x", "y", "z", "dx", "dy", "dz"} {
		value, ok := event[key].(float64)
		if !ok || math.IsNaN(value) || math.IsInf(value, 0) {
			return nil
		}
		values[i] = value
	}
	packet := make([]byte, cosmeticShotBytes)
	binary.LittleEndian.PutUint16(packet, 0x4748)
	packet[2], packet[3] = 1, 3
	binary.LittleEndian.PutUint32(packet[4:], id)
	packet[8] = weaponIndex
	for i, value := range values {
		binary.LittleEndian.PutUint32(packet[12+i*4:], math.Float32bits(float32(value)))
	}
	return packet
}

// Gun flashes and tracers are disposable under load. Damage, kills and room
// state must never wait behind a full-auto burst from every player in a room.
func queuePeerEvent(ctx context.Context, events, effects chan queuedEvent, event game.Event) bool {
	select {
	case <-ctx.Done():
		return false
	default:
	}
	item := queuedEvent{value: event}
	if !cosmeticEvent(event) {
		select {
		case <-ctx.Done():
			return false
		case events <- item:
			return true
		default:
			return false
		}
	}
	select {
	case effects <- item:
		return true
	default:
	}
	select {
	case <-effects:
	default:
	}
	select {
	case effects <- item:
	default:
	}
	return true
}

// Give waiting reliable events first choice, then the freshest snapshot.
// A nil lane is disabled (for example, the WT reliable stream has no snapshots).
func nextOutbound(ctx context.Context, events <-chan queuedEvent, snapshots <-chan []byte, effects <-chan queuedEvent) (queuedEvent, []byte, bool) {
	if ctx.Err() != nil {
		return queuedEvent{}, nil, false
	}
	select {
	case event := <-events:
		return event, nil, true
	default:
	}
	select {
	case data := <-snapshots:
		return queuedEvent{}, data, true
	default:
	}
	select {
	case <-ctx.Done():
		return queuedEvent{}, nil, false
	case event := <-events:
		return event, nil, true
	case data := <-snapshots:
		return queuedEvent{}, data, true
	case effect := <-effects:
		return effect, nil, true
	}
}

// One producer per peer (its room). Replacing a pending snapshot is
// intentional local backpressure, not a measurement of network packet loss.
type snapshotStats struct {
	offered  atomic.Uint64
	replaced atomic.Uint64
	skipped  atomic.Uint64
}

func (s *snapshotStats) enqueue(ch chan []byte, data []byte) {
	s.offered.Add(1)
	select {
	case ch <- data:
		return
	default:
	}
	select {
	case <-ch:
		s.replaced.Add(1)
	default:
	}
	select {
	case ch <- data:
	default:
		s.skipped.Add(1)
	}
}
func (s *snapshotStats) report() game.Event {
	return game.Event{"offered": s.offered.Load(), "replaced": s.replaced.Load(), "skipped": s.skipped.Load()}
}
