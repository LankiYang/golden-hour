package game

import (
	"encoding/json"
	"sort"
)

// Room admission/start policy is independent of map content and mode rules.
type RoomStartPolicy string

const (
	StartByHost    RoomStartPolicy = "host"
	StartAutomatic RoomStartPolicy = "automatic"
)

// RoomSummary exposes public lobby fields, never player IDs, credentials or full rosters.
type RoomSummary struct {
	Room        string          `json:"room"`
	HostName    string          `json:"hostName"`
	MapID       string          `json:"mapId"`
	MapName     string          `json:"mapName"`
	ModeID      string          `json:"modeId"`
	ModeName    string          `json:"modeName"`
	Phase       string          `json:"phase"`
	StartPolicy RoomStartPolicy `json:"startPolicy"`
	Humans      int             `json:"humans"`
	Bots        int             `json:"bots"`
	Capacity    int             `json:"capacity"`
	Joinable    bool            `json:"joinable"`
	Difficulty  string          `json:"difficulty"`
}

type RoomsEvent struct {
	Type  string        `json:"type"`
	Rooms []RoomSummary `json:"rooms"`
}

func joinablePhase(phase string) bool {
	return phase == "lobby" || phase == "countdown" || phase == "live" || phase == "over"
}

func roomSummary(r *Room) (RoomSummary, bool) {
	capacity := r.Capacity
	if capacity < 1 {
		capacity = 10
	}
	summary := RoomSummary{Room: r.ID, Phase: r.Phase, StartPolicy: r.StartPolicy, Capacity: capacity, Difficulty: roomDifficulty(r)}
	if r.Map != nil {
		summary.MapID, summary.MapName = r.Map.ID, r.Map.Name
	}
	if r.Mode != nil {
		summary.ModeID, summary.ModeName = r.Mode.Info().ID, r.Mode.Info().Name
	}
	connected := false
	for _, p := range r.Players {
		if p.Bot {
			summary.Bots++
		} else {
			summary.Humans++ // Disconnected seats remain reserved until the normal grace expiry.
			connected = connected || p.Peer != nil
			if p.ID == r.Host {
				summary.HostName = p.Name
			}
		}
	}
	summary.Joinable = connected && summary.Humans < summary.Capacity && joinablePhase(r.Phase)
	return summary, connected
}

// quickRoom is called only while Join holds the hub lock, including room creation.
func (h *Hub) quickRoom(mapID, modeID, difficulty string) *Room {
	var best *Room
	bestHumans := 0
	for _, r := range h.Rooms {
		summary, visible := roomSummary(r)
		if !visible || !summary.Joinable || r.Phase == "over" && h.Now < r.resultUntil {
			continue
		}
		// Quick matchmaking may join a running host-created match, but cannot
		// enter or start a room whose host is still assembling the roster.
		if r.StartPolicy != StartAutomatic && (r.Phase == "lobby" || r.Phase == "over") {
			continue
		}
		if mapID != "" && summary.MapID != mapID || modeID != "" && summary.ModeID != modeID {
			continue
		}
		// Normalize the selection with this mode's rules, just as a new room
		// would. A populated harder room must not override a novice's selection.
		if summary.Difficulty != roomDifficulty(&Room{Mode: r.Mode, Difficulty: difficulty}) {
			continue
		}
		if best == nil || summary.Humans > bestHumans || (summary.Humans == bestHumans && (r.Created.Before(best.Created) || (r.Created.Equal(best.Created) && r.ID < best.ID))) {
			best, bestHumans = r, summary.Humans
		}
	}
	return best
}

func (h *Hub) PublicRooms() RoomsEvent {
	h.directoryMu.Lock()
	defer h.directoryMu.Unlock()
	return h.directoryLocked()
}
func (h *Hub) directoryLocked() RoomsEvent {
	rooms := make([]RoomSummary, 0, len(h.lobby))
	for _, summary := range h.lobby {
		rooms = append(rooms, summary)
	}
	sort.Slice(rooms, func(i, j int) bool { return rooms[i].Room < rooms[j].Room })
	return RoomsEvent{Type: "rooms", Rooms: rooms}
}

// RoomsJSON returns an immutable payload shared by all HTTP and SSE readers.
// The cache holds only public summaries, never private room state.
func (h *Hub) RoomsJSON() string {
	h.directoryMu.Lock()
	defer h.directoryMu.Unlock()
	if h.directoryJSON == "" {
		data, err := json.Marshal(h.directoryLocked())
		if err != nil {
			panic(err)
		} // RoomSummary contains only strings, integers and booleans.
		h.directoryJSON = string(data)
	}
	return h.directoryJSON
}

// publishRoom compares only visible fields, so ready/equip updates and 60 Hz
// simulation ticks never allocate or broadcast lobby snapshots unnecessarily.
// Callers own the room and have at least read access to the Hub.
func (h *Hub) publishRoom(r *Room) {
	summary, visible := roomSummary(r)
	visible = visible && h.Rooms[r.ID] == r
	h.directoryMu.Lock()
	defer h.directoryMu.Unlock()
	previous, existed := h.lobby[r.ID]
	if visible {
		if existed && previous == summary {
			return
		}
		h.lobby[r.ID] = summary
	} else {
		if !existed {
			return
		}
		delete(h.lobby, r.ID)
	}
	h.directoryJSON = ""
	for watcher := range h.watchers {
		select {
		case watcher <- struct{}{}:
		default:
		}
	}
}

// WatchRooms coalesces changes for slow readers. Consumers fetch the current
// PublicRooms snapshot after each signal and must cancel when their request ends.
func (h *Hub) WatchRooms() (<-chan struct{}, func(), bool) {
	h.directoryMu.Lock()
	defer h.directoryMu.Unlock()
	if len(h.watchers) >= 128 {
		return nil, nil, false
	}
	changes := make(chan struct{}, 1)
	h.watchers[changes] = struct{}{}
	cancel := func() {
		h.directoryMu.Lock()
		defer h.directoryMu.Unlock()
		delete(h.watchers, changes)
	}
	return changes, cancel, true
}
