package game

import (
	"math"
	"os"
	"testing"
	"time"
)

func TestCordonRoutes(t *testing.T) {
	if os.Getenv("CORDON_ROUTES") == "" {
		t.Skip("set CORDON_ROUTES=1 after baking both maps")
	}
	h, err := NewLocalHub("../..")
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"cordon-halsey", "cordon-field"} {
		host, err := h.Join(Hello{Create: true, Name: "Test", ModeID: "cordon", MapID: id}, &testPeer{})
		if err != nil {
			t.Fatal(err)
		}
		room := h.Rooms[host.Room]
		h.Handle(host, Command{Type: "start"})
		p := room.Players[host.ID]
		w := h.world(room)
		z := room.Mode.(*zombieCoop)
		if id == "cordon-halsey" {
			for _, q := range []Vec{{X: -8.33565, Z: 2.44522}, {X: -8.63006, Z: 2.40751}} {
				if z.nearNode(w, q) < 0 {
					t.Errorf("cannot route to supply %v blocked %v", q, w.blocked(q, 1.86))
				}
			}
		}
		blocked, edges, bad, tries, turns, miss, stack := 0, 0, 0, 0, 0, 0, 0
		for _, n := range w.Nodes {
			if w.blocked(n.Vec().Add(Vec{Y: .018}), 1.86) {
				blocked++
			}
			for _, i := range n.Links {
				edges++
				if !cordonWalkable(w, n.Vec(), w.Nodes[i].Vec()) {
					bad++
				}
			}
		}
		p.ProtectedUntil = 1e8
		start := time.Now()
		for run := 0; run < 300; run++ {
			goalNode := ((run%150)*173 + 64) % len(w.Nodes)
			goal := w.Nodes[goalNode].Vec()
			if len(w.Nodes[goalNode].Links) == 0 {
				continue
			}
			p.Motion.Pos = goal
			flow := z.flow(w, p)
			if flow == nil || len(flow.queue) < 500 {
				continue
			}
			z.actors = nil
			for n := 0; n < 12; n++ {
				idx := flow.queue[(run*123+n*43+105)%len(flow.queue)]
				if flow.distance[idx] > 38 || flow.distance[idx] < 5 {
					continue
				}
				z.actors = append(z.actors, zombieActor{ID: uint32(n + 1), kind: 1, speedScale: 1, node: -1, pos: w.Nodes[idx].Vec(), hp: 100, blockedAt: h.Now})
				tries++
			}
			attempts := len(z.actors)
			reached := map[uint32]bool{}
			for tick := 0; tick < 240; tick++ {
				// Second pass moves the goal along valid links before stopping.
				if run >= 150 && tick < 80 && tick%4 == 0 {
					links := w.Nodes[goalNode].Links
					goalNode = links[(run+tick/4)%len(links)]
					goal = w.Nodes[goalNode].Vec()
					p.Motion.Pos = goal
				}
				h.TickID += 6
				h.Now += .1
				var prev [12]float64
				for i, a := range z.actors {
					prev[i] = a.yaw
				}
				z.moveActors(h, room, .1)
				z.spaceCordon(w)
				for i, a := range z.actors {
					if flatDistance(a.pos, goal) < 1.8 && w.visible(a.pos.Add(Vec{Y: 1.1}), goal.Add(Vec{Y: 1.1})) {
						reached[a.ID] = true
					}
					if tick > 1 && math.Cos(prev[i]-a.yaw) < -.5 {
						turns++
					}
				}
			}
			for _, a := range z.actors {
				if !reached[a.ID] && stack < 4 {
					t.Logf("%s stuck %.2f %.2f -> %.2f %.2f node %d", id, a.pos.X, a.pos.Z, goal.X, goal.Z, a.node)
					stack++
				}
			}
			miss += attempts - len(reached)
		}
		t.Logf("%s nodes %d blocked %d edges %d blocked %d agents %d misses %d flips %d duration %v", id, len(w.Nodes), blocked, edges, bad, tries, miss, turns, time.Since(start))
		if tries < 500 || bad != 0 || turns != 0 || miss != 0 {
			t.Error("navigation regression")
		}
		h.Leave(host)
	}
}
