package game

import (
	"math"
	"testing"
	"time"
)

// Exercise the actual imported bundles. A spawn on an isolated roof can be
// collision-free but still make a team deathmatch unwinnable.
func TestSourceTeamDeathmatchMaps(t *testing.T) {
	h, err := NewBundledHub()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		id     string
		starts [2]int
	}{
		{"killhouse", [2]int{10, 10}},
		{"rust", [2]int{16, 16}},
		{"crash", [2]int{12, 14}},
		{"favela", [2]int{32, 32}},
	} {
		t.Run(tc.id, func(t *testing.T) {
			if !h.Catalog.Supports(tc.id, "tdm") || h.Catalog.Supports(tc.id, "hardpoint") || h.Catalog.Supports(tc.id, "defusal") {
				t.Fatal("incorrect mode registration")
			}
			b, err := h.Join(Hello{Quick: true, MapID: tc.id, ModeID: "tdm"}, &benchPeer{})
			if err != nil {
				t.Fatal(err)
			}
			defer h.Leave(b)
			r := h.Rooms[b.Room]
			if r.Map.ID != tc.id || r.Map.ClientScene != "gltf" || r.Phase != "countdown" || len(r.Players) != 10 {
				t.Fatal("quick match did not deploy a full roster on the requested map")
			}
			w := h.world(r)
			var starts [2]int
			for _, spawn := range r.Map.Spawns {
				starts[spawn.Team]++
				if w.blocked(spawn.Pos, 1.8) || !w.hasLanding(spawn.Pos) {
					t.Errorf("blocked or unsupported spawn at %v", spawn.Pos)
				}
				for _, enemy := range r.Map.Spawns {
					if enemy.Team == spawn.Team {
						continue
					}
					observer := Motion{Pos: spawn.feet(), Ground: true}
					target := Player{Motion: Motion{Pos: enemy.feet(), Ground: true}}
					eye := observer.combatEye()
					if _, visible := w.botSight(eye, &target); visible || w.visible(eye, target.Motion.combatEye()) {
						t.Errorf("exposed spawns %v to %v", spawn.Pos, enemy.Pos)
					}
					path := w.route(spawn.Pos, enemy.Pos)
					if len(path) == 0 {
						t.Fatalf("isolated spawn at %v", spawn.Pos)
					}
					if !testing.Short() {
						checkSpawnRoute(t, w, spawn.Pos, path)
					}
				}
				m := Motion{Pos: spawn.Pos, Ground: true}
				for range 32 {
					w.Move(&m, Input{Forward: 1, Yaw: spawn.Yaw, Buttons: ButtonSprint})
				}
				delta := m.Pos.Sub(spawn.Pos)
				if math.Hypot(delta.X, delta.Z) < 2 || math.Abs(delta.Y) > 2 {
					t.Errorf("blocked exit from %v to %v", spawn.Pos, m.Pos)
				}
			}
			if starts != tc.starts {
				t.Fatalf("starts by team %v, want %v", starts, tc.starts)
			}
			for i, n := range w.Nodes {
				if w.blocked(n.Vec(), 1.8) || !w.hasLanding(n.Vec()) || len(n.Links) == 0 {
					t.Fatalf("inaccessible bot node %d at %v", i, n.Pos)
				}
			}
			before := map[uint32]Vec{}
			for id, p := range r.Players {
				before[id] = p.Motion.Pos
			}
			now := h.Started.Add(time.Duration(h.Now*float64(time.Second)) + 4*time.Second)
			for i := 1; i <= 180; i++ {
				h.Tick(now.Add(time.Duration(i) * time.Second / TickRate))
			}
			var moved [2]int
			for id, p := range r.Players {
				delta := p.Motion.Pos.Sub(before[id])
				if p.Bot && math.Hypot(delta.X, delta.Z) > 1 {
					moved[p.Team]++
				}
			}
			if r.Phase != "live" || moved[0] == 0 || moved[1] == 0 {
				t.Errorf("phase %s, mobile bots by team %v", r.Phase, moved)
			}
		})
	}
}

// A link in the navigation graph can still be too narrow for a standing player.
// Follow it with the same waypoint tolerance and collision solver as the bots.
func checkSpawnRoute(t *testing.T, w *World, start Vec, path []int) {
	t.Helper()
	body := Motion{Pos: start, Ground: true}
	for tick := 0; tick < 2500; tick++ {
		target := w.Nodes[path[0]].Vec()
		d := target.Sub(body.Pos)
		if math.Hypot(d.X, d.Z) < .55 && math.Abs(d.Y) < 1.2 {
			path = path[1:]
			if len(path) == 0 {
				return
			}
			continue
		}
		w.Move(&body, Input{Forward: 1, Yaw: math.Atan2(-d.X, -d.Z)})
	}
	t.Fatalf("route from %v stalled at %v on way to %v", start, body.Pos, w.Nodes[path[0]].Pos)
}
