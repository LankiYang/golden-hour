package game

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
)

func TestGrayharborRoutesAndOpeningSightline(t *testing.T) {
	root := filepath.Join("..", "..")
	if _, err := os.Stat(filepath.Join(root, ".local", "grayharbor", "assets", "maps", "catalog.json")); os.IsNotExist(err) {
		t.Skip("generate local Grayharbor assets with node tools/bake-grayharbor.mjs")
	}
	hub, err := NewGrayharborHub(root)
	if err != nil {
		t.Fatal(err)
	}
	level, ok := hub.Catalog.Map("grayharbor")
	if !ok || len(level.Anchors["P3"]) != 1 {
		t.Fatal("expected Grayharbor to have a landing pad")
	}

	// Tall cover at dispatch must hide the landing pad from each player spawn.
	eye := Vec{Y: 1.62}
	landingPad := level.Anchors["P3"][0].Add(eye)
	for _, spawn := range level.Spawns {
		if level.World.visible(spawn.Pos.Add(eye), landingPad) {
			t.Errorf("opening sightline runs from spawn %v to the landing pad", spawn.Pos)
		}
	}

	data, err := os.ReadFile(filepath.Join(root, "docs", "design", "grayharbor", "layout.json"))
	if err != nil {
		t.Fatal(err)
	}
	var layout struct {
		Routes map[string][][2]float64
	}
	if err := json.Unmarshal(data, &layout); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"dispatch-west", "dispatch-east", "west-loop", "east-loop", "mission", "medical-flank", "ammo-flank", "cargo-shortcut"} {
		t.Run(name, func(t *testing.T) {
			route := layout.Routes[name]
			if len(route) < 2 {
				t.Fatal("missing route")
			}
			motion := Motion{Pos: Vec{X: route[0][0], Z: route[0][1]}, Ground: true}
			for _, waypoint := range route[1:] {
				target := Vec{X: waypoint[0], Z: waypoint[1]}
				seconds := 2 + flatDistance(motion.Pos, target)/3
				for elapsed := 0.0; flatDistance(motion.Pos, target) > .18; elapsed += Step {
					if elapsed > seconds {
						t.Fatalf("walking toward %v got stuck at %v", target, motion.Pos)
					}
					delta := target.Sub(motion.Pos)
					scale := math.Max(.75, math.Hypot(delta.X, delta.Z))
					level.World.Move(&motion, Input{Right: delta.X / scale, Forward: -delta.Z / scale})
					if motion.Pos.Y > .08 || motion.Pos.Y < -.08 {
						t.Fatalf("ground route left the floor at %v", motion.Pos)
					}
				}
			}
		})
	}
}
