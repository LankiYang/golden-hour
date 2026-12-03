package game

import (
	"math"
	"testing"
	"time"
)

func TestTerminalMultiLevelRoutesAndLandmarks(t *testing.T) {
	d, ok := DefaultCatalog(Hotel()).Map("terminal")
	if !ok || d.ClientScene != "gltf" {
		t.Fatal("Terminal map is unavailable")
	}
	w := d.World
	if w.Bounds.MaxX-w.Bounds.MinX < 100 || w.Bounds.MaxZ-w.Bounds.MinZ < 120 {
		t.Fatalf("Terminal must be a large map, got bounds %+v", w.Bounds)
	}
	for _, s := range d.Spawns {
		if w.blocked(s.Pos.Add(Vec{Y: .02}), 1.8) {
			t.Fatalf("spawn blocked: %v", s.Pos)
		}
		if len(w.route(d.Spawns[0].Pos, s.Pos)) == 0 {
			t.Fatalf("spawn unreachable from spawn 0: %v", s.Pos)
		}
	}
	required := []string{
		"security", "atrium", "bookstore", "burger-town", "glass-hallway",
		"jetbridge", "plane-cockpit", "plane-cabin", "plane-rear", "plane-wing-east",
		"tarmac-west", "tarmac-south", "shed-roof", "lower-checkin", "east-wing", "south-courtyard",
	}
	for _, key := range required {
		pts := d.Anchors[key]
		if len(pts) == 0 {
			t.Fatalf("missing Terminal anchor %q", key)
		}
		if len(w.route(d.Spawns[0].Pos, pts[0])) == 0 {
			t.Fatalf("Terminal anchor %q at %v unreachable from security spawn", key, pts[0])
		}
	}
}

func TestTerminalBotNavigationAndCombat(t *testing.T) {
	h := NewHub(Hotel())
	b, err := h.Join(Hello{Create: true, MapID: "terminal", ModeID: "tdm"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[b.Room]
	h.Handle(b, Command{Type: "start"})
	if r.Phase != "countdown" {
		t.Fatalf("expected countdown, got %s", r.Phase)
	}
	r.ScoreLimit = 1000
	startPos := map[uint32]Vec{}
	for id, p := range r.Players {
		startPos[id] = p.Motion.Pos
	}
	for tick := 1; tick <= 60*75; tick++ {
		h.Tick(h.Started.Add(time.Duration(tick) * time.Second / 60))
	}
	moved, kills := 0, 0
	for id, p := range r.Players {
		if p.Bot {
			if math.Hypot(p.Motion.Pos.X-startPos[id].X, p.Motion.Pos.Z-startPos[id].Z) > 5 {
				moved++
			}
			kills += p.Kills
		}
	}
	if moved < 6 || kills < 1 {
		t.Fatalf("Terminal bots stalled or failed to engage: moved=%d kills=%d scores=%v", moved, kills, r.Scores)
	}
	t.Logf("Terminal 75s: %d bots moved >5m, %d kills, score=%v", moved, kills, r.Scores)
}
