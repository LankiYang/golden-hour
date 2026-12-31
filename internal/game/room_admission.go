package game

import "time"

// Modes may reserve seats longer than ordinary PvP, or restrict new joins
// while a round is in progress. A resume never needs a newly available seat.
type reconnectPolicy interface{ reconnectGrace() time.Duration }
type lateJoinPolicy interface{ acceptsLateJoin(*Room) bool }

func (r *Room) seatExpired(p *Player, now time.Time) bool {
	if p.Bot || p.Peer != nil {
		return false
	}
	grace := 20 * time.Second
	if mode, ok := r.Mode.(reconnectPolicy); ok {
		grace = mode.reconnectGrace()
	}
	return now.Sub(p.Disconnected) > grace
}

// Shared by the lobby, quick matchmaking and direct joins from stale listings.
func (r *Room) acceptsJoin() bool {
	if r.Phase == "countdown" || r.Phase == "live" {
		if mode, ok := r.Mode.(lateJoinPolicy); ok {
			return mode.acceptsLateJoin(r)
		}
	}
	return joinablePhase(r.Phase)
}

// Keep the real result and public directory intact. A seat that joined only
// for the next game should see the roster, never the previous team's result.
func (h *Hub) waitingRoom(r *Room) Event {
	view := h.roomEvent(r)
	view["phase"], view["scores"], view["winner"] = "lobby", [2]int{}, -1
	view["modeState"] = r.equipment.snapshot(nil)
	for _, member := range view["players"].([]Event) {
		member["kills"], member["deaths"], member["score"] = 0, 0, 0
	}
	return view
}
