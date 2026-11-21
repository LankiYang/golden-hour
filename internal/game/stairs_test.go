package game

import (
	"math"
	"testing"
)

func TestStairsStayGroundedOnActualTreads(t *testing.T) {
	for _, buttons := range []uint8{0, ButtonSprint} {
		w := floorWorld()
		for i := 0; i < 12; i++ {
			w.Colliders = append(w.Colliders, Collider{Min: [3]float64{-2, 0, -25}, Max: [3]float64{2, float64(i+1) * .18, -1 - float64(i)*.5}})
		}
		w.Build()
		m := Motion{Ground: true}
		for i := 0; i < 150; i++ {
			before := m.Pos.Y
			w.Move(&m, Input{Forward: 1, Buttons: buttons})
			if !m.Ground || m.Vel.Y != 0 || m.Pos.Y < before || m.Pos.Y-before > .18+1e-9 {
				t.Fatalf("stair hop/rebound at tick %d: %+v", i, m)
			}
		}
		if math.Abs(m.Pos.Y-2.16) > 1e-9 {
			t.Fatalf("did not reach the same upper tread as JS prediction: %+v", m)
		}
	}
}

func TestStairClearanceAndStepLimit(t *testing.T) {
	for _, tc := range []struct {
		name                  string
		top                   float64
		ceiling, jump, climbs bool
	}{
		{"limit", .42, false, false, true},
		{"too tall", .421, false, false, false},
		{"ceiling", .18, true, false, false},
		{"jump", .18, false, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := floorWorld()
			w.Colliders = append(w.Colliders, Collider{Min: [3]float64{-2, 0, -15}, Max: [3]float64{2, tc.top, -1}})
			if tc.ceiling {
				w.Colliders = append(w.Colliders, Collider{Min: [3]float64{-2, 1.9, -15}, Max: [3]float64{2, 3, -1}})
			}
			w.Build()
			m := Motion{Pos: Vec{Z: -.67}, Vel: Vec{Z: -4.6}, Ground: true}
			in := Input{Forward: 1}
			if tc.jump {
				in.Buttons = ButtonJump
			}
			w.Move(&m, in)
			if tc.climbs {
				if m.Pos.Y != tc.top || !m.Ground {
					t.Fatalf("failed to climb: %+v", m)
				}
			} else if m.Pos.Z != -.67 {
				t.Fatalf("bypassed stair clearance: %+v", m)
			}
		})
	}
}
