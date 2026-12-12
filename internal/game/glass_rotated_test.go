package game

import (
	"math"
	"testing"
)

// A pane authored in a rotated local frame (the school bus is parked at -74.1
// degrees). Axis 0 in that frame with yaw = 90 deg lands in the world plane
// z = OZ, spanning x in [OX-1, OX+1].
func rotatedPaneWorld() *World {
	w := floorWorld()
	w.Glass = []GlassDefinition{{ID: 0, Axis: 0, Pos: 0, A0: -1, A1: 1, Y0: 0, Y1: 2, NX: 10, NY: 10, Support: "frame", Yaw: math.Pi / 2, OX: 3, OZ: 5}}
	return w
}

func TestRotatedGlassValidationAndCollider(t *testing.T) {
	base := rotatedPaneWorld()
	if err := validateGlass(base.Glass); err != nil {
		t.Fatal(err)
	}
	bad := append([]GlassDefinition(nil), base.Glass...)
	bad[0].Yaw = math.NaN()
	if validateGlass(bad) == nil {
		t.Fatal("non-finite yaw accepted")
	}
	c := base.Glass[0].collider()
	if math.Abs(c.Yaw-math.Pi/2) > 1e-12 || math.Abs((c.Min[0]+c.Max[0])/2-3) > 1e-9 || math.Abs((c.Min[2]+c.Max[2])/2-5) > 1e-9 {
		t.Fatalf("rotated pane collider is not centred on its world position: %+v", c)
	}
	w := base.withGlass(nil)
	for _, tc := range []struct {
		name    string
		pos     Vec
		blocked bool
	}{
		{"in the pane", Vec{3, 0, 5}, true},
		{"beside it along the normal", Vec{3, 0, 4.3}, false},
		{"past the pane end", Vec{5.2, 0, 5}, false},
		{"off the end", Vec{6, 0, 5}, false},
	} {
		if got := w.blocked(tc.pos, 1.8); got != tc.blocked {
			t.Fatalf("%s: blocked=%v", tc.name, got)
		}
	}
}

func TestRotatedGlassBulletsOpenHolesInTheRotatedPlane(t *testing.T) {
	w := rotatedPaneWorld().withGlass(nil)
	// Straight through the middle of the rotated pane.
	if scale := w.shootGlass(Vec{3, 1, 0}, Vec{0, 0, 1}, 10, 1); math.Abs(scale-.92) > 1e-9 {
		t.Fatal(scale)
	}
	if w.glass.panes[0].count >= 100 || w.glass.panes[0].broken {
		t.Fatal("a bullet must open a hole rather than remove the whole pane")
	}
	if scale := w.shootGlass(Vec{3, 1, 0}, Vec{0, 0, 1}, 10, 1); scale != 1 {
		t.Fatal("a second bullet through the hole hit the pane again")
	}
	// A diagonal ray that crosses the same plane away from the first hole.
	dir := Vec{2.5, 0, 5}
	len := math.Sqrt(dir.Dot(dir))
	if scale := w.shootGlass(Vec{0, 1, 0}, dir.Mul(1/len), 20, 1); math.Abs(scale-.92) > 1e-9 {
		t.Fatal("diagonal ray missed the rotated pane", scale)
	}
	// Rays that miss the pane must not touch it.
	for _, tc := range []struct {
		origin, dir Vec
	}{
		{Vec{5, 1, 0}, Vec{0, 0, 1}},  // beyond the pane end
		{Vec{3, 1, 0}, Vec{0, 0, -1}}, // away from it
		{Vec{0, 1, 5}, Vec{1, 0, 0}},  // inside its own plane
	} {
		before := w.glass.revision
		if scale := w.shootGlass(tc.origin, tc.dir, 10, 1); scale != 1 || before != w.glass.revision {
			t.Fatalf("ray %+v %+v touched the pane", tc.origin, tc.dir)
		}
	}
}

func TestRotatedGlassBodyShatter(t *testing.T) {
	w := rotatedPaneWorld().withGlass(nil)
	m := Motion{Pos: Vec{3, 0, 4}, Vel: Vec{0, 0, 7.5}, Ground: true}
	for range 30 {
		w.Move(&m, Input{Forward: 1, Yaw: math.Pi, Buttons: ButtonSprint})
	}
	if m.Pos.Z <= 5 || !w.glass.panes[0].broken {
		t.Fatal("sprinting into a rotated pane did not break and cross it", m.Pos)
	}
	if w.blocked(Vec{3, 0, 5}, 1.8) {
		t.Fatal("broken rotated pane retained collision")
	}
}
