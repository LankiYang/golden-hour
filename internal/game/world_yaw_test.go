package game

import (
	"math"
	"testing"
)

func yawWorld() *World {
	w := &World{
		Colliders: []Collider{
			{Min: [3]float64{-20, -0.5, -20}, Max: [3]float64{20, 0, 20}},
			{Min: [3]float64{-4, 0, -0.1}, Max: [3]float64{4, 3, 0.1}, Yaw: -20 * math.Pi / 180},
			{Min: [3]float64{6, 0, -2}, Max: [3]float64{9, 0.18, 2}, Yaw: 35 * math.Pi / 180},
		},
		Bounds: WorldBounds{MinX: -30, MaxX: 30, MinZ: -30, MaxZ: 30},
	}
	w.Build()
	return w
}

func TestYawColliderBlocksAndSlides(t *testing.T) {
	w := yawWorld()
	ry := -20 * math.Pi / 180
	along := [2]float64{math.Cos(ry), -math.Sin(ry)}
	normal := [2]float64{math.Sin(ry), math.Cos(ry)}
	at := func(lx, lz float64) Vec {
		return Vec{X: lx*math.Cos(ry) + lz*math.Sin(ry), Y: 0, Z: -lx*math.Sin(ry) + lz*math.Cos(ry)}
	}
	// Head-on into the long face: stops 0.32 m from it.
	m := &Motion{Pos: at(-3, 1.2), Ground: true}
	for i := 0; i < 120; i++ {
		w.Move(m, Input{Forward: 1, Yaw: math.Atan2(normal[0], normal[1])})
	}
	if d := (m.Pos.X-0)*normal[0] + m.Pos.Z*normal[1]; d < 0.419 || d > 0.43 {
		t.Fatalf("stopped %.4f m from the rotated wall face, want ~0.42", d)
	}
	// Strafe parallel to the wall: full speed, no drift away from the face.
	m = &Motion{Pos: at(-3, 0.43), Ground: true}
	for i := 0; i < 60; i++ {
		w.Move(m, Input{Forward: 1, Yaw: math.Atan2(-along[0], -along[1])})
	}
	progress := m.Pos.X*along[0] + m.Pos.Z*along[1]
	// Same walk along an axis-aligned wall: the rotated wall must not cost speed.
	flat := &World{Colliders: []Collider{{Min: [3]float64{-20, -0.5, -20}, Max: [3]float64{20, 0, 20}}, {Min: [3]float64{-4, 0, -0.1}, Max: [3]float64{4, 3, 0.1}}}, Bounds: WorldBounds{MinX: -30, MaxX: 30, MinZ: -30, MaxZ: 30}}
	flat.Build()
	ref := &Motion{Pos: Vec{X: -3, Y: 0, Z: 0.43}, Ground: true}
	for i := 0; i < 60; i++ {
		flat.Move(ref, Input{Forward: 1, Yaw: math.Atan2(-1, 0)})
	}
	if progress < ref.Pos.X-0.15 {
		t.Fatalf("slid %.3f m along the rotated wall in 1 s, axis-aligned wall gives %.3f", progress+3, ref.Pos.X+3)
	}
	if d := m.Pos.X*normal[0] + m.Pos.Z*normal[1]; d < 0.41 || d > 0.5 {
		t.Fatalf("drifted to %.4f m from the wall while sliding", d)
	}
}

func TestYawColliderRayAndStep(t *testing.T) {
	w := yawWorld()
	ry := 35 * math.Pi / 180
	// Ray from 2 m above the low rotated slab straight down hits its top.
	cx, cz := 7.5, 0.0
	n := w.Ray(Vec{X: cx + 0.5, Y: 2, Z: cz}, Vec{X: 0, Y: -1, Z: 0}, 10)
	if math.Abs(n-(2-0.18)) > 1e-6 {
		t.Fatalf("downward ray hit at %.6f, want %.6f", n, 2-0.18)
	}
	// Ray along local x of the rotated wall hits at the box face.
	dir := Vec{X: math.Cos(ry), Z: -math.Sin(ry)}
	o := Vec{X: cx - 6*dir.X, Y: 0.09, Z: cz - 6*dir.Z}
	if n := w.Ray(o, dir, 20); math.Abs(n-4.5) > 1e-6 {
		t.Fatalf("rotated ray hit at %.6f, want 4.5", n)
	}
	// Walking onto the 18 cm rotated slab steps up and stays grounded on it.
	m := &Motion{Pos: Vec{X: cx - 2.5*dir.X - 0.6*math.Sin(ry), Y: 0, Z: cz - 2.5*dir.Z - 0.6*math.Cos(ry)}, Ground: true}
	for i := 0; i < 45; i++ {
		w.Move(m, Input{Forward: 1, Yaw: math.Atan2(-dir.X, -dir.Z)})
	}
	if math.Abs(m.Pos.Y-0.18) > 1e-6 || !m.Ground {
		t.Fatalf("standing at y=%.4f ground=%v on the rotated slab, want y=0.18 grounded", m.Pos.Y, m.Ground)
	}
}
