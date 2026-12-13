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

func TestNuketownWallSlide(t *testing.T) {
	h := NewHub(Hotel())
	host, err := h.Join(Hello{Create: true, MapID: "nuketown", ModeID: "tdm"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	w := h.world(h.Rooms[host.Room])
	// Same tilted ground-floor partition, on the indoor and outdoor sides.
	for _, tc := range []struct {
		start Vec
		sign  float64
	}{
		{Vec{-8.427906, .18, -3.369648}, 1}, {Vec{-7.732494, 0, -3.113752}, -1},
	} {
		for _, buttons := range []uint8{0, ButtonSprint} {
			m := Motion{Pos: tc.start, Ground: true}
			tx, tz := -.345339*tc.sign, .938478*tc.sign
			in := Input{Forward: 1, Yaw: math.Atan2(-.7*tz-tx, .7*tx-tz), Buttons: buttons}
			for range 10 {
				w.Move(&m, in)
				if w.blocked(m.Pos, 1.8) {
					t.Fatalf("entered wall at %v", m.Pos)
				}
			}
			if (m.Pos.X-tc.start.X)*tx+(m.Pos.Z-tc.start.Z)*tz < .25 {
				t.Errorf("stuck at %v from %v", m.Pos, tc.start)
			}
		}
	}
}
