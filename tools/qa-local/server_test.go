package main

import (
	"math"
	"testing"

	"github.com/LankiYang/golden-hour/internal/game"
)

func TestRescuePositionRespectsMovementOnlyBarriers(t *testing.T) {
	world := &game.World{Colliders: []game.Collider{
		{Min: [3]float64{-8, -1, -8}, Max: [3]float64{8, 0, 8}},
		{Min: [3]float64{-.95, 0, -3}, Max: [3]float64{-.8, 3, 3}, Yaw: .1, NoRay: true},
	}}
	world.Build()
	start := game.Vec{}
	end, ok := rescuePosition(world, start)
	if d := math.Hypot(end.X, end.Z); !ok || d < 1 || d >= 1.5 || end.X < -.5 {
		t.Fatalf("invalid rescue setup %+v, ok=%v", end, ok)
	}
	guest := game.Motion{Pos: end, Ground: true}
	for range game.TickRate / 3 {
		world.Move(&guest, game.Input{Forward: 1, Yaw: math.Atan2(end.X, end.Z), Buttons: game.ButtonCrouch})
	}
	if math.Hypot(guest.Pos.X, guest.Pos.Z) > .5 {
		t.Fatalf("guest stuck walking back toward host: %+v", guest)
	}
}
