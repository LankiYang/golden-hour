package game

import (
	"sync"
	"testing"
	"time"
)

func TestConcurrentQuickJoinCapacityAndResume(t *testing.T) {
	h := NewHub(floorWorld())
	const joins = 11
	bindings := make([]Binding, joins)
	errs := make([]error, joins)
	var wg sync.WaitGroup
	for i := range bindings {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			bindings[i], errs[i] = h.Join(Hello{Quick: true, Name: "quick"}, &testPeer{})
		}(i)
	}
	wg.Wait()
	rooms := map[string]bool{}
	for i, err := range errs {
		if err != nil {
			t.Fatalf("quick join %d failed: %v", i, err)
		}
		rooms[bindings[i].Room] = true
	}
	if len(rooms) != 2 || len(h.Rooms) != 2 {
		t.Fatalf("11 humans should occupy two public rooms, got %d unique / %d rooms", len(rooms), len(h.Rooms))
	}
	for _, r := range h.Rooms {
		if humanCount(r) > 10 || len(r.Players) != 10 {
			t.Fatalf("invalid public room capacity: humans=%d seats=%d", humanCount(r), len(r.Players))
		}
	}
	first := h.Rooms[bindings[0].Room]
	p := first.Players[bindings[0].ID]
	resumePeer := &testPeer{}
	resumed, err := h.Join(Hello{Quick: true, Resume: p.Token}, resumePeer)
	if err != nil || resumed.ID != p.ID || resumed.Room != first.ID {
		t.Fatalf("quick resume did not restore its existing seat: binding=%+v err=%v", resumed, err)
	}
	if _, err := h.Join(Hello{Quick: true, Resume: "stale"}, &testPeer{}); err == nil {
		t.Fatal("stale quick resume fell through to matchmaking")
	}
}

func TestCreatedRoomsAppearInHallAndQuickJoinKeepsLiveRound(t *testing.T) {
	h := NewHub(floorWorld())
	pub, err := h.Join(Hello{Create: true, Name: "Public host"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	second, err := h.Join(Hello{Create: true, Name: "Second host"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[pub.Room]
	listed := h.PublicRooms()
	if len(listed.Rooms) != 2 || h.Rooms[second.Room].Phase != "countdown" {
		t.Fatalf("every created room must appear and auto-start: %+v", listed.Rooms)
	}
	r.Phase = "live"
	r.Scores = [2]int{7, 4}
	r.EndAt = 123.5
	joined, err := h.Join(Hello{Quick: true, Name: "Quick joiner"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	if joined.Room != r.ID || r.Phase != "live" || r.Scores != [2]int{7, 4} || r.EndAt != 123.5 {
		t.Fatalf("midround join changed round state: phase=%s scores=%v end=%v", r.Phase, r.Scores, r.EndAt)
	}
	if humanCount(r) != 2 || len(r.Players) != 10 {
		t.Fatalf("quick join did not replace one bot: humans=%d seats=%d", humanCount(r), len(r.Players))
	}
}

func TestPublicRoomReservesDisconnectedSeatsUntilExpiry(t *testing.T) {
	h := NewHub(floorWorld())
	bindings := make([]Binding, 10)
	for i := range bindings {
		var err error
		bindings[i], err = h.Join(Hello{Quick: true}, &testPeer{})
		if err != nil {
			t.Fatal(err)
		}
	}
	r := h.Rooms[bindings[0].Room]
	token := r.Players[bindings[0].ID].Token
	h.Disconnect(bindings[0])
	listed := h.PublicRooms()
	if len(listed.Rooms) != 1 || listed.Rooms[0].Humans != 10 || listed.Rooms[0].Bots != 0 || listed.Rooms[0].Joinable {
		t.Fatalf("reserved seat must still fill the room: %+v", listed.Rooms)
	}
	if _, err := h.Join(Hello{Room: r.ID}, &testPeer{}); err == nil {
		t.Fatal("explicit join stole a disconnected player's reserved seat")
	}
	r.Players[bindings[0].ID].Disconnected = time.Now().Add(-21 * time.Second)
	if _, err := h.Join(Hello{Room: r.ID, Resume: token}, &testPeer{}); err == nil {
		t.Fatal("expired resume succeeded before the next cleanup tick")
	}
	h.Tick(time.Now())
	listed = h.PublicRooms()
	if len(listed.Rooms) != 1 || listed.Rooms[0].Humans != 9 || listed.Rooms[0].Bots != 1 || !listed.Rooms[0].Joinable {
		t.Fatalf("expired reserved seat must become joinable with a filler bot: %+v", listed.Rooms)
	}
	joined, err := h.Join(Hello{Quick: true}, &testPeer{})
	if err != nil || joined.Room != r.ID || humanCount(r) != 10 {
		t.Fatalf("quick join did not reuse the released seat: %+v, %v", joined, err)
	}
}
