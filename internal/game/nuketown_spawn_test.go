package game

import (
	"math"
	"testing"
)

func TestNuketownSpawnExits(t *testing.T) {
	h := NewHub(Hotel())
	host, err := h.Join(Hello{Create: true, MapID: "nuketown", ModeID: "hardpoint"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	h.Handle(host, Command{Type: "start"})
	w := h.world(r)
	check := func(pos Vec, yaw, required float64) {
		if w.blocked(pos, 1.8) {
			t.Fatalf("blocked spawn %+v", pos)
		}
		m := Motion{Pos: pos, Ground: true}
		for i := 0; i < 42; i++ {
			w.Move(&m, Input{Forward: 1, Yaw: yaw, Buttons: ButtonSprint})
		}
		d := m.Pos.Sub(pos).Dot(Vec{-math.Sin(yaw), 0, -math.Cos(yaw)})
		if d < required {
			t.Fatalf("spawn %+v yaw %.2f only moved %.2f", pos, yaw, d)
		}
	}
	bases := h.mapSpawns(r)
	if len(bases) != 16 {
		t.Fatal(len(bases))
	}
	for _, s := range bases {
		// Training jitters both axes independently.
		for _, dx := range []float64{-.4, 0, .4} {
			for _, dz := range []float64{-.4, 0, .4} {
				check(s.Pos.Add(Vec{dx, .01, dz}), s.Yaw, 4)
			}
		}
	}
	r.Phase = "live"
	hp := r.Mode.(*hardpoint)
	if len(hp.hills) != 5 {
		t.Fatal(len(hp.hills))
	}
	for i := range hp.hills {
		hp.hillIndex = i
		dynamic := 0
		for tick := 0; tick < max(1, len(w.Nodes)/56); tick++ {
			h.TickID = uint32(tick)
			for _, p := range r.Players {
				h.spawnState(r, p)
				check(p.Motion.Pos, p.Yaw, 3)
				base := false
				for _, s := range bases {
					if s.Pos.Add(Vec{0, .01, 0}) == p.Motion.Pos && s.Yaw == p.Yaw {
						base = true
						break
					}
				}
				if !base {
					dynamic++
				}
			}
		}
		if dynamic == 0 {
			t.Fatalf("hill %d never used a dynamic spawn", i)
		}
		t.Logf("hill %d: %d dynamic spawns", i, dynamic)
	}
}
