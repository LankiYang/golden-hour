package game

import (
	"encoding/json"
	"math/rand"
	"runtime"
	"sort"
	"sync"
	"testing"
	"time"
)

func TestIndexedNavigationMatchesOriginalScan(t *testing.T) {
	maps, _, _, err := LoadBundledMaps()
	if err != nil {
		t.Fatal(err)
	}
	rng := rand.New(rand.NewSource(803))
	for _, m := range maps {
		w := m.World
		for i := 0; i < 256; i++ {
			p := w.Nodes[rng.Intn(len(w.Nodes))].Vec().Add(Vec{rng.Float64()*10 - 5, rng.Float64()*3 - 1.5, rng.Float64()*10 - 5})
			if got, want := w.nearestNode(p), w.scanNearestReference(p); got != want {
				t.Fatalf("%s at %v: %d != %d", m.ID, p, got, want)
			}
		}
	}
	w := &World{Nodes: []NavNode{{Pos: [3]float64{1, 0, 0}}, {Pos: [3]float64{-1, 0, 0}}, {Pos: [3]float64{0, 1.2, 0}}}}
	w.Build()
	if w.nearestNode(Vec{}) != 0 {
		t.Fatal("equal distance or height cutoff changed")
	}
}

func TestParallelRoomAccess(t *testing.T) {
	h := NewHub(Hotel())
	h.EnableCombatEvidence()
	if err := h.EnableMatchHistory(t.TempDir() + "/history"); err != nil {
		t.Fatal(err)
	}
	defer h.CloseMatchHistory()
	var bindings []Binding
	for i := range 8 {
		mode := "tdm"
		if i%2 == 0 {
			mode = "hardpoint"
		}
		b, err := h.Join(Hello{Create: true, ModeID: mode, MapID: "nuketown", WeaponProtocol: 3, ShotAcks: true}, &benchPeer{})
		if err != nil {
			t.Fatal(err)
		}
		h.Handle(b, Command{Type: "start"})
		bindings = append(bindings, b)
	}
	var wg sync.WaitGroup
	start := make(chan struct{})
	for _, b := range bindings {
		wg.Go(func() {
			<-start
			for seq := 1; seq <= 320; seq++ {
				h.ApplyInput(b, Input{Type: "input", Seq: uint32(seq), Forward: 1})
				if seq%11 == 0 {
					h.Handle(b, Command{Type: "ping"})
				}
				runtime.Gosched()
			}
		})
	}
	wg.Go(func() {
		<-start
		for i := 0; i < 100; i++ {
			if !json.Valid([]byte(h.RoomsJSON())) {
				t.Error("bad directory")
			}
			h.Performance()
			guest, err := h.Join(Hello{Room: bindings[i%len(bindings)].Room}, &benchPeer{})
			if err != nil {
				t.Error(err)
				return
			}
			h.Leave(guest)
		}
	})
	close(start)
	for i := 1; i <= 240; i++ {
		h.Tick(h.Started.Add(time.Duration(i+240) * time.Second / TickRate))
	}
	wg.Wait()
	for _, b := range bindings {
		r, p := h.bound(b)
		if p == nil || p.Ack != 320 || r.Phase != "live" || len(r.Players) != 10 {
			t.Fatal("input, phase or roster lost")
		}
	}
	if len(h.PublicRooms().Rooms) != 8 {
		t.Fatal("lost a room")
	}
	if got := h.Performance()["workers"]; got != min(4, runtime.GOMAXPROCS(0)) {
		t.Fatal(got)
	}
	h.SetRoomWorkers(1)
	h.Tick(h.Started.Add(9 * time.Second))
	if h.Performance()["workers"] != 1 {
		t.Fatal("serial fallback ignored")
	}
}

type barrierMode struct {
	TeamDeathmatch
	entered chan struct{}
	release chan struct{}
}

func (m *barrierMode) Tick(*Hub, *Room) { close(m.entered); <-m.release }

func TestUnrelatedRoomInputDuringSimulation(t *testing.T) {
	h := NewHub(floorWorld())
	a, _ := h.Join(Hello{Create: true}, &benchPeer{})
	b, _ := h.Join(Hello{Create: true}, &benchPeer{})
	m := &barrierMode{entered: make(chan struct{}), release: make(chan struct{})}
	h.Rooms[a.Room].Mode = m
	done := make(chan struct{})
	go func() { h.Tick(h.Started.Add(time.Second)); close(done) }()
	defer func() { close(m.release); <-done }()
	select {
	case <-m.entered:
	case <-time.After(3 * time.Second):
		t.Fatal("simulation never began")
	}
	got := make(chan struct{})
	go func() {
		h.ApplyInput(b, Input{Type: "input", Seq: 1})
		h.Handle(b, Command{Type: "ping"})
		_ = h.RoomsJSON()
		close(got)
	}()
	select {
	case <-got:
	case <-time.After(3 * time.Second):
		t.Fatal("unrelated room blocked input or directory")
	}
}

func TestDirectoryInvalidationAndMetrics(t *testing.T) {
	h := NewHub(floorWorld())
	verify := func() {
		want, err := json.Marshal(h.PublicRooms())
		if err != nil || string(want) != h.RoomsJSON() {
			t.Fatalf("stale cache %s", h.RoomsJSON())
		}
	}
	verify()
	a, _ := h.Join(Hello{Create: true}, &benchPeer{})
	verify()
	h.Handle(a, Command{Type: "start"})
	verify()
	if allocs := testing.AllocsPerRun(100, func() { _ = h.RoomsJSON() }); allocs != 0 {
		t.Fatal(allocs)
	}
	h.Leave(a)
	verify()
	if len(h.PublicRooms().Rooms) != 0 {
		t.Fatal("stale room")
	}
	h.simulation.metrics.record(20*time.Millisecond, 2, 1)
	for i := 0; i < 600; i++ {
		h.simulation.metrics.record(time.Millisecond, 1, 1)
	}
	m := h.Performance()
	if m["overBudgetTicks"] != uint64(1) || m["samples"] != 600 || m["maxMs"] != float64(1) || m["ticks"] != uint64(601) {
		t.Fatal(m)
	}
}

// One visible change followed by 128 subscriptions consuming the same list.
// The scan path is the pre-cache implementation. Network writes are excluded.
func BenchmarkLobbyFanout(b *testing.B) {
	h := NewHub(floorWorld())
	var host *Room
	for range 64 {
		seat, err := h.Join(Hello{Create: true}, &benchPeer{})
		if err != nil {
			b.Fatal(err)
		}
		host = h.Rooms[seat.Room]
	}
	for _, cached := range []bool{false, true} {
		name := "scan"
		if cached {
			name = "shared"
		}
		b.Run(name, func(b *testing.B) {
			b.ReportAllocs()
			for i := 0; i < b.N; i++ {
				if host.Phase == "lobby" {
					host.Phase = "live"
				} else {
					host.Phase = "lobby"
				}
				h.publishRoom(host)
				for range 128 {
					if cached {
						if len(h.RoomsJSON()) == 0 {
							b.Fatal("empty cache")
						}
						continue
					}
					rooms := make([]RoomSummary, 0, len(h.Rooms))
					for _, r := range h.Rooms {
						if summary, visible := roomSummary(r); visible {
							rooms = append(rooms, summary)
						}
					}
					sort.Slice(rooms, func(i, j int) bool { return rooms[i].Room < rooms[j].Room })
					if _, err := json.Marshal(RoomsEvent{Type: "rooms", Rooms: rooms}); err != nil {
						b.Fatal(err)
					}
				}
			}
		})
	}
}
