package game

import (
	"math"
	"slices"
	"testing"
	"time"
)

func TestTDMLaneGraphRespectsDirectedEdges(t *testing.T) {
	world := floorWorld()
	world.Nodes = []NavNode{
		{Pos: [3]float64{0, 0, 0}, Links: []int{1}},
		{Pos: [3]float64{2, 0, 0}, Links: []int{2}},
		{Pos: [3]float64{4, 0, 0}},
	}
	world.Build()
	goals := []Vec{{X: 2}, {X: 4}}
	m := MapDefinition{World: world, Spawns: []Spawn{{Pos: Vec{}}}, Anchors: map[string][]Vec{"tdm-lanes": goals}}
	if err := m.prepareLanes(); err != nil {
		t.Fatal(err)
	}
	if got := m.lanes[1].route(0); !slices.Equal(got, []int{0, 1, 2}) {
		t.Fatal(got)
	}
	if m.lanes[0].route(2) != nil {
		t.Fatal("backwards route over one-way link")
	}
	m.Spawns[0].Pos.X = 4
	if m.prepareLanes() == nil {
		t.Fatal("unreachable approach accepted")
	}
	m.Spawns[0].Pos.X = 0
	goals[1].Y = 1
	if m.prepareLanes() == nil {
		t.Fatal("midair approach accepted")
	}
}

func TestSourcePatrolLandings(t *testing.T) {
	h, err := NewBundledHub()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"killhouse", "rust", "crash", "favela"} {
		t.Run(id, func(t *testing.T) {
			m, ok := h.Catalog.Map(id)
			if !ok || len(m.lanes) != 3 {
				t.Fatal("missing lane assignments")
			}
			w := m.World
			for _, lane := range m.lanes {
				best := [2]float64{math.Inf(1), math.Inf(1)}
				for _, start := range m.Spawns {
					path := lane.route(w.nearestNode(start.Pos))
					if len(path) < 2 || w.Nodes[path[len(path)-1]].Vec() != lane.goal {
						t.Fatal("missing approach", start, lane.goal)
					}
					length := 0.
					for i, u := range path[1:] {
						if !slices.Contains(w.Nodes[path[i]].Links, u) {
							t.Fatal("crossed disconnected geometry")
						}
						d := w.Nodes[path[i]].Vec().Sub(w.Nodes[u].Vec())
						length += math.Sqrt(d.Dot(d))
					}
					best[start.Team] = math.Min(best[start.Team], length)
					if !testing.Short() {
						checkSpawnRoute(t, w, start.feet(), path)
					}
				}
				// Keep first contact fair within roughly one second at walking speed.
				if math.Abs(best[0]-best[1]) > 4.6 {
					t.Fatalf("unbalanced approaches to %v: %v metres", lane.goal, best)
				}
				t.Logf("%v: shortest team approaches %.1fm / %.1fm", lane.goal, best[0], best[1])
			}
		})
	}
}

func TestSourceLiveTeamDeathmatch(t *testing.T) {
	if testing.Short() {
		t.Skip("plays full 40-point rounds")
	}
	h, err := NewBundledHub()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"killhouse", "rust", "crash", "favela"} {
		t.Run(id, func(t *testing.T) {
			// One idle local player. No artificial damage, kills, score or deadline changes.
			peer := &testPeer{}
			b, err := h.Join(Hello{Quick: true, MapID: id, ModeID: "tdm"}, peer)
			if err != nil {
				t.Fatal(err)
			}
			defer h.Leave(b)
			r := h.Rooms[b.Room]
			seats(t, r, 1)
			start := h.Started.Add(time.Duration(h.Now * float64(time.Second)))
			respawns := [2]int{}
			opening := false
			elapsed := 0
			for i := 1; i <= TickRate*int(r.TimeLimit+5) && r.Phase != "over"; i++ {
				h.Tick(start.Add(time.Duration(i) * time.Second / TickRate))
				if r.Phase != "live" {
					continue
				}
				elapsed = i/TickRate - 3
				lanes := [2]map[Vec]int{{}, {}}
				for _, p := range r.Players {
					if !p.Bot {
						continue
					}
					if !opening {
						if p.AI == nil || len(p.AI.Path) == 0 {
							t.Fatal("idle bot on deployment", p.ID)
						}
						lanes[p.Team][p.AI.Goal]++
					}
					if p.Alive && p.SpawnAt == h.Now && p.Deaths > 0 {
						if !slices.ContainsFunc(r.Map.Spawns, func(s Spawn) bool { return s.Team == p.Team && s.feet() == p.Motion.Pos && s.Yaw == p.Yaw }) {
							t.Fatal("respawn outside team starts", p.ID, p.Motion.Pos)
						}
						respawns[p.Team]++
					}
				}
				if !opening {
					if len(lanes[0]) != 3 || len(lanes[1]) != 3 {
						t.Fatalf("uncovered opening: %v", lanes)
					}
					opening = true
				}
			}
			if !opening || r.Phase != "over" || r.Winner < 0 || r.Scores[r.Winner] != 40 || respawns[0] == 0 || respawns[1] == 0 {
				t.Fatalf("phase=%s score=%v winner=%d respawns=%v", r.Phase, r.Scores, r.Winner, respawns)
			}
			scores, ends := [2]int{}, 0
			for _, e := range peer.events {
				switch e["type"] {
				case "kill":
					k, v := r.Players[e["killer"].(uint32)], r.Players[e["victim"].(uint32)]
					if k == nil || !k.Bot || v == nil || k.Team == v.Team {
						t.Fatal("invalid elimination", e)
					}
					scores[k.Team]++
					if e["scores"] != scores {
						t.Fatal("stale score", e, scores)
					}
				case "round-end":
					ends++
				}
			}
			if ends != 1 || scores != r.Scores || min(scores[0], scores[1]) == 0 {
				t.Fatal("incorrect team settlement", scores, ends)
			}
			t.Logf("%ds, kills %v, bot respawns %v", elapsed, scores, respawns)
		})
	}
}

func TestBotCanSeeExposedTower(t *testing.T) {
	h, r, p, q := botDuel()
	p.AI = &BotState{Seed: 7, Skill: 1}
	q.Motion.Pos = Vec{Y: 12, Z: -25}
	h.botPerceive(r, p)
	if p.AI.Target != q.ID {
		t.Fatal("visible enemy above nine metres was ignored")
	}
	h.World.Colliders = append(h.World.Colliders, Collider{Min: [3]float64{-1, 0, -13}, Max: [3]float64{1, 14, -12}})
	h.World.Build()
	h.botPerceive(r, p)
	if p.AI.Target != 0 {
		t.Fatal("tracked through tower wall")
	}
}
