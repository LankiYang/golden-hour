package game

import (
	"math"
	"testing"
)

func TestGrenadeLaunchClearance(t *testing.T) {
	w := &World{}
	w.Build()
	eye, dir := Vec{Y: 1.62}, Vec{X: 1}
	pos, vel := grenadeLaunch(w, eye, dir, Vec{X: 2, Y: 1, Z: -3})
	if pos != (Vec{.45, 1.5, 0}) || vel != (Vec{17.5, 4.4, -3}) {
		t.Fatalf("launch %v, velocity %v", pos, vel)
	}
	w.Colliders = []Collider{{Min: [3]float64{.32, 0, -2}, Max: [3]float64{.33, 3, 2}}}
	w.Build()
	pos, _ = grenadeLaunch(w, eye, dir, Vec{})
	if math.Abs(pos.X-.17) > 1e-8 {
		t.Fatalf("lost view clearance at wall: %v", pos)
	}
	// A fence below the eye blocks the hand even though it is invisible
	// to both the aim ray and bullet queries.
	w.Colliders[0].Max[1] = 1.55
	w.Colliders[0].NoRay = true
	pos, vel = grenadeLaunch(w, eye, dir, Vec{})
	if pos.X > .32-grenadeRadius || pos.X < .25 {
		t.Fatalf("hand released through physical boundary: %v", pos)
	}
	pos, vel, hit := grenadeStep(w, pos, vel, Step)
	if !hit || vel.X >= 0 || pos.X > .32-grenadeRadius {
		t.Fatalf("contact did not reflect: %v %v", pos, vel)
	}
}

func TestGrenadeFlightThinRotatedWall(t *testing.T) {
	// Cross a cell boundary, a decorative surface and a 1 cm physical
	// wall in one tick. At 45 degrees a head-on +X throw turns toward +Z.
	for _, yaw := range []float64{0, math.Pi / 4} {
		w := &World{Colliders: []Collider{
			{Min: [3]float64{3.9, 0, -2}, Max: [3]float64{3.95, 2, 2}, NoMove: true},
			{Min: [3]float64{4.01, 0, -2}, Max: [3]float64{4.02, 2, 2}, Yaw: yaw, NoRay: true},
		}}
		w.Build()
		pos, vel, hit := grenadeStep(w, Vec{X: 3.8, Y: 1}, Vec{X: 26}, Step)
		x, _ := w.Colliders[1].local(pos.X, pos.Z)
		if !hit || x > 4.01-grenadeRadius || yaw == 0 && vel.X >= 0 ||
			yaw != 0 && (vel.X <= 0 || vel.Z <= 0) {
			t.Fatalf("yaw %g: wrong bounce %v, velocity %v", yaw, pos, vel)
		}
	}
}

func TestGrenadeFlightSettlesOnFloor(t *testing.T) {
	w := &World{Colliders: []Collider{{Min: [3]float64{-50, 2, -50}, Max: [3]float64{50, 2.01, 50}}}}
	w.Build()
	pos, vel := grenadeLaunch(w, Vec{Y: 3.63}, Vec{Z: -1}, Vec{})
	heard := false
	for tick := range 2 * TickRate {
		var hit bool
		pos, vel, hit = grenadeStep(w, pos, vel, Step)
		heard = heard || hit
		if pos.Y < 2.01+grenadeRadius || tick > 110 && hit {
			t.Fatalf("floor penetration or repeated impact at tick %d: %v", tick, pos)
		}
	}
	if !heard || vel != (Vec{}) || pos.Z > -10 || math.Abs(pos.Y-2.06) > .001 {
		t.Fatalf("expected travel, bounce and rest: %v, velocity %v, audible %t", pos, vel, heard)
	}
	if allocs := testing.AllocsPerRun(100, func() { grenadeStep(w, pos, vel, Step) }); allocs != 0 {
		t.Errorf("resting flight step allocated %g times", allocs)
	}
}

func TestGrenadeFlightSourceSpawns(t *testing.T) {
	h, err := NewBundledHub()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"killhouse", "rust", "crash", "favela"} {
		m, ok := h.Catalog.Map(id)
		if !ok {
			t.Fatal(id)
		}
		for _, spawn := range m.Spawns {
			body := Motion{Pos: spawn.feet(), Ground: true}
			dir := newAimFrame(spawn.Yaw, -math.Pi/3).forward
			pos, vel := grenadeLaunch(m.World, body.combatEye(), dir, Vec{})
			heard := false
			for range TickRate {
				var hit bool
				pos, vel, hit = grenadeStep(m.World, pos, vel, Step)
				heard = heard || hit
			}
			if !heard || !finite(pos.Dot(pos)) || pos.Y < -2 {
				t.Errorf("%s dropped through map from %v to %v", id, spawn.Pos, pos)
			}
		}
	}
}
