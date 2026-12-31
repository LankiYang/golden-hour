package game

import (
	"math"
	"testing"
	"time"
)

func TestExpandedSublevelRoutesPortalsAndSpawnSightlines(t *testing.T) {
	definition, ok := DefaultCatalog(Hotel()).Map("sublevel-07")
	if !ok || definition.Version != "4" {
		t.Fatal("expanded sublevel is not selected")
	}
	w := definition.World
	// Every nav component and every swept capsule edge must remain traversable,
	// including the original hall's thin walls and the new corner boundaries.
	seen, pending := make(map[int]bool), []int{0}
	for len(pending) > 0 {
		i := pending[0]
		pending = pending[1:]
		if seen[i] {
			continue
		}
		seen[i] = true
		from := w.Nodes[i].Vec()
		if w.blocked(from.Add(Vec{Y: .015}), 1.8) {
			t.Fatalf("blocked nav node %v", from)
		}
		for _, j := range w.Nodes[i].Links {
			to := w.Nodes[j].Vec()
			for step := 1; step <= 16; step++ {
				p := from.Add(to.Sub(from).Mul(float64(step) / 16)).Add(Vec{Y: .015})
				if w.blocked(p, 1.8) {
					t.Fatalf("nav edge clips a wall: %v -> %v", from, to)
				}
			}
			if !seen[j] {
				pending = append(pending, j)
			}
		}
	}
	if len(seen) != len(w.Nodes) {
		t.Fatalf("disconnected navigation: %d/%d", len(seen), len(w.Nodes))
	}
	for _, a := range definition.Spawns {
		if w.blocked(a.Pos.Add(Vec{Y: .015}), 1.8) {
			t.Fatalf("blocked spawn: %v", a)
		}
		for lane, anchors := range definition.Anchors {
			for _, p := range anchors {
				if w.blocked(p.Add(Vec{Y: .015}), 1.8) || len(w.route(a.Pos, p)) < 2 {
					t.Fatalf("spawn %v cannot reach %s at %v", a, lane, p)
				}
			}
		}
		for _, b := range definition.Spawns {
			if a.Team == b.Team {
				continue
			}
			if w.visible(a.Pos.Add(Vec{Y: 1.65}), b.Pos.Add(Vec{Y: 1.65})) {
				t.Fatalf("opposing spawns have an unobstructed sightline: %v -> %v", a.Pos, b.Pos)
			}
		}
	}
	// Walk through all eight apertures, in both directions, at full height.
	for _, side := range []float64{-1, 1} {
		for _, z := range []float64{-7.1, 7.1} {
			for x := 11.5; x <= 14.5; x += .05 {
				if w.blocked(Vec{side * x, .015, z}, 1.8) {
					t.Fatalf("blocked base portal %v", Vec{side * x, 0, z})
				}
			}
		}
		for _, x := range []float64{-8.5, 8.5} {
			for z := 8.; z <= 11; z += .05 {
				if w.blocked(Vec{x, .015, side * z}, 1.8) {
					t.Fatalf("blocked gallery portal %v", Vec{x, 0, side * z})
				}
			}
		}
	}
	// Mirror-equivalent spawns should reach the lane centres at similar cost.
	pathLength := func(from, to Vec) float64 {
		path, length := w.route(from, to), 0.
		p := from
		for _, i := range path {
			d := w.Nodes[i].Vec().Sub(p)
			length += math.Sqrt(d.Dot(d))
			p = w.Nodes[i].Vec()
		}
		d := to.Sub(p)
		return length + math.Sqrt(d.Dot(d))
	}
	for lane, anchors := range definition.Anchors {
		for _, target := range anchors {
			a, b := pathLength(definition.Spawns[0].Pos, target), pathLength(definition.Spawns[8].Pos, target)
			if math.Abs(a-b)/math.Max(a, b) > .1 {
				t.Fatalf("unbalanced %s approach: %.2fm / %.2fm", lane, a, b)
			}
			t.Logf("%s: %.2fm / %.2fm", lane, a, b)
		}
	}
}

func TestExpandedSublevelSpawnExits(t *testing.T) {
	definition, ok := DefaultCatalog(Hotel()).Map("sublevel-07")
	if !ok || len(definition.Spawns) != 16 {
		t.Fatal("expected eight base spawns per team")
	}
	w := definition.World
	var opening, reserve [2]int
	for _, s := range definition.Spawns {
		m := Motion{Pos: s.feet(), Ground: true}
		forward := newAimFrame(s.Yaw, 0).forward
		minSight := 12.
		if s.Role == "reserve" {
			minSight = 5
			reserve[s.Team]++
		} else {
			opening[s.Team]++
		}
		if sight := w.Ray(m.combatEye(), forward, 20); sight < minSight {
			t.Errorf("spawn %v faces an obstacle %.2fm away", s.Pos, sight)
		}
		// A clear sightline can still clip the cabinet with the player's body.
		for range TickRate {
			w.Move(&m, Input{Forward: 1, Yaw: s.Yaw})
		}
		if d := m.Pos.Sub(s.Pos).Dot(forward); d < 4 {
			t.Errorf("spawn %v advanced only %.2fm in one second", s.Pos, d)
		}
	}
	if opening != [2]int{6, 6} || reserve != [2]int{2, 2} {
		t.Fatalf("unexpected deployment slots %v or covered reserves %v", opening, reserve)
	}
}

func TestExpandedSublevelHostStartsTenDistinctPlayers(t *testing.T) {
	h := NewHub(Hotel())
	b, err := h.Join(Hello{Create: true, MapID: "sublevel-07", ModeID: "tdm"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[b.Room]
	if r.Phase != "lobby" || len(r.Players) != 10 {
		t.Fatal("must wait for host with bot fill")
	}
	h.Handle(b, Command{Type: "start"})
	if r.Phase != "countdown" {
		t.Fatal("host cannot start")
	}
	for _, a := range r.Players {
		if d := r.Map.World.Ray(a.Motion.combatEye(), newAimFrame(a.Yaw, 0).forward, 20); d < 12 {
			t.Errorf("initial deployment faces a wall after %.2fm at %v", d, a.Motion.Pos)
		}
		for _, other := range r.Players {
			if a.ID == other.ID {
				continue
			}
			d := a.Motion.Pos.Sub(other.Motion.Pos)
			if d.Dot(d) < 1 {
				t.Fatalf("stacked players: %v / %v", a.Motion.Pos, other.Motion.Pos)
			}
		}
	}
}

func TestExpandedSublevelBotsNavigateFightAndRespawn(t *testing.T) {
	h := NewHub(Hotel())
	b, err := h.Join(Hello{Create: true, MapID: "sublevel-07", ModeID: "tdm"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[b.Room]
	h.Handle(b, Command{Type: "start"})
	r.ScoreLimit = 1000
	initial := make(map[uint32]Vec)
	for id, p := range r.Players {
		initial[id] = p.Motion.Pos
	}
	for tick := 1; tick <= 60*60; tick++ {
		h.Tick(h.Started.Add(time.Duration(tick) * time.Second / 60))
	}
	moved, kills, deaths := 0, 0, 0
	for id, p := range r.Players {
		if !p.Bot {
			continue
		}
		d := p.Motion.Pos.Sub(initial[id])
		if d.Dot(d) > 9 {
			moved++
		}
		kills += p.Kills
		deaths += p.Deaths
	}
	if moved < 5 || kills < 2 || deaths < 2 {
		t.Fatalf("inactive bots: moved=%d kills=%d deaths=%d", moved, kills, deaths)
	}
	t.Logf("sublevel 60s: %d bots moved, %d kills, %d deaths; score=%v", moved, kills, deaths, r.Scores)
}
