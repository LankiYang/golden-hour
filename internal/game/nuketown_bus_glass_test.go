package game

import (
	"math"
	"testing"
)

// The school bus on Nuketown is parked at the official -74.1 degrees, so its
// windows are panes authored in the bus frame. These tests run against the
// baked map in the Nuketown bundle, not a synthetic fixture.

func nuketownGlass(t *testing.T) []GlassDefinition {
	t.Helper()
	maps, _, _, err := LoadBundledMaps()
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range maps {
		if m.ID == "nuketown" {
			return m.World.Glass
		}
	}
	t.Fatal("nuketown is missing from the bundled map registry")
	return nil
}

func nuketownBusWorld(t *testing.T) *World {
	t.Helper()
	maps, _, _, err := LoadBundledMaps()
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range maps {
		if m.ID == "nuketown" {
			return m.World.withGlass(nil)
		}
	}
	t.Fatal("nuketown is missing from the bundled map registry")
	return nil
}

// busPoint / busDir convert bus-frame coordinates (x along the bus, z across
// it, origin at the pane frame origin) into world space.
func busPoint(def GlassDefinition, lx, y, lz float64) Vec {
	x, z := def.toWorld(lx, lz)
	return Vec{x, y, z}
}

func busDir(def GlassDefinition, lx, lz float64) Vec {
	x, z := def.toWorld(lx, lz)
	ox, oz := def.toWorld(0, 0)
	return Vec{x - ox, 0, z - oz}
}

// collidersAt lists the colliders a body of height h would touch at p.
func collidersAt(w *World, p Vec, h float64) []Collider {
	var out []Collider
	w.each(p.X, p.Z, .33, func(c Collider) {
		if c.overlaps(p.X, p.Z, .32) && p.Y+h > c.Min[1]+.002 && p.Y < c.Max[1]-.002 {
			out = append(out, c)
		}
	})
	return out
}

func TestNuketownBusGlassSharesTheOfficialParkingAngle(t *testing.T) {
	defs := nuketownGlass(t)
	if len(defs) != 11 {
		t.Fatalf("expected 11 bus panes, got %d", len(defs))
	}
	if err := validateGlass(defs); err != nil {
		t.Fatal(err)
	}
	first := defs[0]
	for _, p := range defs {
		if p.Yaw == 0 || p.OX == 0 || p.OZ == 0 {
			t.Fatalf("pane %d is axis-aligned; the bus must keep its rotated frame", p.ID)
		}
		if p.Yaw != first.Yaw || p.OX != first.OX || p.OZ != first.OZ {
			t.Fatalf("pane %d does not share the bus transform: %+v", p.ID, p)
		}
	}
	if deg := first.Yaw * 180 / math.Pi; math.Abs(deg - -74.1) > 0.05 {
		t.Fatalf("bus parking angle is %.2f degrees, want -74.1", deg)
	}
}

func TestNuketownBusGlassStreetShotCrossesTwoIntactWindows(t *testing.T) {
	w := nuketownBusWorld(t)
	def := w.Glass[0]
	// Bus-frame x = -0.28 sits in the middle of the fourth window on both sides.
	origin := busPoint(def, -0.28, 2.1, -3)
	dir := busDir(def, 0, 1)
	// Production caps the glass ray at the nearest wall, so the shot must not
	// meet one before the far window (4.22 m away along the bus frame's z).
	limit := w.Ray(origin, dir, 200)
	if limit < 4.3 {
		t.Fatalf("a wall blocks the cross-bus shot at %.2f m", limit)
	}
	if scale := w.shootGlass(origin, dir, limit, 1); math.Abs(scale-.92*.92) > 1e-9 {
		t.Fatalf("a street shot across the bus must cross two intact panes, got scale %v", scale)
	}
	for _, id := range []int{4, 10} {
		p := w.glass.panes[id]
		if p.broken || p.count >= p.NX*p.NY {
			t.Fatalf("pane %d was not holed: broken=%v count=%d", id, p.broken, p.count)
		}
	}
	for _, id := range []int{0, 1, 2, 3, 5, 6, 7, 8, 9} {
		p := w.glass.panes[id]
		if p.broken || p.count != p.NX*p.NY {
			t.Fatalf("pane %d was touched by a shot that does not cross it", id)
		}
	}
}

func TestNuketownBusGlassShotsFromInsideOpenHoles(t *testing.T) {
	w := nuketownBusWorld(t)
	def := w.Glass[0]
	origin := busPoint(def, -0.28, 2.1, 0)
	dir := busDir(def, 0, -1)
	if scale := w.shootGlass(origin, dir, 20, 1); math.Abs(scale-.92) > 1e-9 {
		t.Fatalf("first shot from inside must lose 8%%, got %v", scale)
	}
	if scale := w.shootGlass(origin, dir, 20, 1); scale != 1 {
		t.Fatalf("second shot through the hole must pass, got %v", scale)
	}
	if p := w.glass.panes[4]; p.broken || p.count >= p.NX*p.NY {
		t.Fatalf("the near window was not holed: broken=%v count=%d", p.broken, p.count)
	}
	if p := w.glass.panes[10]; p.broken || p.count != p.NX*p.NY {
		t.Fatalf("the far window was touched from inside")
	}
}

// A standing player's eyes are at 1.62 m and the bus windows span 1.75..2.55 m
// above the street, so the production shot path only crosses glass when the
// shooter aims into the window band (for example at someone standing inside).
func TestNuketownBusGlassProductionShotPath(t *testing.T) {
	w := nuketownBusWorld(t)
	def := w.Glass[0]
	origin := busPoint(def, -0.28, 1.62, 4.5)
	target := busPoint(def, -0.28, 2.2, 0) // head of a player standing on the bus floor
	dir := target.Sub(origin)
	length := math.Sqrt(dir.Dot(dir))
	dir = dir.Mul(1 / length)
	if wall := w.Ray(origin, dir, 200); wall < length {
		t.Fatalf("a wall blocks the shot at %.2f m, before the target at %.2f m", wall, length)
	}
	if scale := w.shootGlass(origin, dir, length, 1); math.Abs(scale-.92) > 1e-9 {
		t.Fatalf("a shot at a player inside the bus must cross one window, got %v", scale)
	}
	// A level shot from the same eye height stays under the window band.
	flat := busDir(def, 0, -1)
	if wall := w.Ray(origin, flat, 200); wall > 3.4 {
		t.Fatalf("the wall panel under the windows must stop a level shot, got %.2f m", wall)
	}
	if scale := w.shootGlass(origin, flat, w.Ray(origin, flat, 200), 1); scale != 1 {
		t.Fatalf("a level shot at eye height must not touch the glass, got %v", scale)
	}
}

func TestNuketownBusGlassIgnoresRaysThatMissTheWindows(t *testing.T) {
	w := nuketownBusWorld(t)
	def := w.Glass[0]
	for _, tc := range []struct {
		name   string
		origin Vec
		dir    Vec
	}{
		{"over the roof", busPoint(def, -0.28, 3.1, -3), busDir(def, 0, 1)},
		{"past the tail", busPoint(def, -4.6, 2.1, -3), busDir(def, 0, 1)},
		{"away from the bus", busPoint(def, -0.28, 2.1, -3), busDir(def, 0, -1)},
		{"over the roof along the bus", busPoint(def, -6, 3.1, 0), busDir(def, 1, 0)},
		{"outside the side wall", busPoint(def, -6, 2.1, 1.3), busDir(def, 1, 0)},
	} {
		before := w.glass.revision
		if scale := w.shootGlass(tc.origin, tc.dir, 20, 1); scale != 1 || before != w.glass.revision {
			t.Fatalf("%s: ray touched glass (scale %v)", tc.name, scale)
		}
	}
}

func TestNuketownBusGlassIsTheOnlyThingClosingTheWindow(t *testing.T) {
	w := nuketownBusWorld(t)
	def := w.Glass[0]
	// The window band is y 1.75..2.55; probe with a body that only spans it.
	probe := busPoint(def, -0.28, 1.8, -1.22)
	before := collidersAt(w, probe, .7)
	if len(before) != 1 || before[0].pane != w.glass.panes[4] {
		t.Fatalf("the window opening must be closed by its pane alone, got %d colliders", len(before))
	}
	if !w.blocked(probe, .7) {
		t.Fatal("an intact window must block a body")
	}
	w.shatterGlass(w.glass.panes[4], -0.28, 2.1, busDir(def, 0, -1), 1)
	if after := collidersAt(w, probe, .7); len(after) != 0 {
		t.Fatalf("the window opening must be free once the pane breaks, got %d colliders", len(after))
	}
	if w.blocked(probe, .7) {
		t.Fatal("a broken window still blocks a body")
	}
}
