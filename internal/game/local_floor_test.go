package game

import (
	"math"
	"os"
	"path/filepath"
	"testing"
)

func TestLandingGuardAllowsLowerFloors(t *testing.T) {
	w := &World{requireSupport: true, Colliders: []Collider{
		{Min: [3]float64{-2, -.2, -2}, Max: [3]float64{2, 0, 2}},
		{Min: [3]float64{2, -2.2, -2}, Max: [3]float64{6, -2, 2}},
	}}
	w.Build()
	m := Motion{Ground: true}
	for i := 0; i < 150; i++ {
		w.Move(&m, Input{Forward: 1, Yaw: -math.Pi / 2, Buttons: ButtonSprint})
	}
	if !m.Ground || m.Pos.Y != -2 || m.Pos.X < 6 || m.Pos.X > 6.32 {
		t.Fatalf("expected lower landing at far edge: %+v", m)
	}
}

func TestLocalDustLandingRoutes(t *testing.T) {
	root := filepath.Join("..", "..")
	if _, err := os.Stat(filepath.Join(LocalDustRoot(root), "assets/maps/dust2/17/manifest.json")); os.IsNotExist(err) {
		t.Skip("local Dust playtest unavailable")
	}
	h, err := NewLocalHub(root)
	if err != nil {
		t.Fatal(err)
	}
	def, ok := h.Catalog.Map("dust2")
	if !ok {
		t.Fatal("missing Dust")
	}
	w := def.World.withGlass(nil)
	if !w.requireSupport {
		t.Fatal("room lost its landing guard")
	}
	total := 0
	for _, n := range w.Nodes {
		a := Motion{Pos: n.Vec().Add(Vec{0, .08, 0})}
		for i := 0; i < 24; i++ {
			w.Move(&a, Input{})
		}
		if !a.Ground || w.blocked(a.Pos, 1.8) {
			continue
		}
		for j := 0; j < 8; j++ {
			m := a
			total++
			for i := 0; i < 110; i++ {
				in := Input{Forward: 1, Yaw: float64(j) * math.Pi / 4, Buttons: ButtonSprint}
				if i == 19 && j%2 != 0 {
					in.Buttons |= ButtonJump
				}
				w.Move(&m, in)
				if m.Pos.Y < -5.5 {
					t.Fatalf("fell from %+v toward %d at %+v", a.Pos, j, m.Pos)
				}
			}
		}
	}
	if total < 17000 {
		t.Fatalf("insufficient coverage: %d", total)
	}
	t.Logf("%d routes", total)
}
