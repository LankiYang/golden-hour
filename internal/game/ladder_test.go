package game

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

func TestSourceLadderLandings(t *testing.T) {
	data, err := os.ReadFile("testdata/source-ladders.json")
	if err != nil {
		t.Fatal(err)
	}
	var routes []struct {
		Map          string
		Start        [3]float64
		Yaw, Landing float64
	}
	if err := json.Unmarshal(data, &routes); err != nil {
		t.Fatal(err)
	}
	catalog := DefaultCatalog(Hotel())
	for _, route := range routes {
		t.Run(route.Map, func(t *testing.T) {
			m, ok := catalog.Map(route.Map)
			if !ok {
				t.Fatal("missing map")
			}
			p := route.Start
			body := Motion{Pos: Vec{p[0], p[1], p[2]}, Ground: true}
			input := Input{Forward: 1, Yaw: route.Yaw * math.Pi / 180}
			for range 300 {
				m.World.Move(&body, input)
				if m.World.blocked(body.Pos, 1.8) {
					t.Fatalf("clipped at %v", body.Pos)
				}
				if body.Ground && math.Hypot(body.Pos.X-p[0], body.Pos.Z-p[2]) > 2.6 && math.Abs(body.Pos.Y-route.Landing) < .05 {
					return
				}
			}
			t.Fatalf("failed to walk onto landing at %.3f, stopped at %v", route.Landing, body.Pos)
		})
	}
}

func TestLadderRequiresForwardApproachAndHeadroom(t *testing.T) {
	w := &World{Colliders: []Collider{
		{Min: [3]float64{-7, -.1, -7}, Max: [3]float64{7, 0, 7}},
		{Min: [3]float64{-.4, 0, -.05}, Max: [3]float64{.4, 5, 0}, Ladder: true},
		{Min: [3]float64{-1, 3, 0}, Max: [3]float64{1, 3.2, 1}},
	}}
	w.Build()
	for _, test := range []struct {
		pos   Vec
		input Input
	}{
		{Vec{0, 0, .36}, Input{Right: 1}},
		{Vec{.75, 0, -.02}, Input{Forward: 1, Yaw: math.Pi / 2}},
		{Vec{0, 0, .36}, Input{Forward: 1, Yaw: math.Pi}},
	} {
		body := Motion{Pos: test.pos, Ground: true}
		w.Move(&body, test.input)
		if body.Pos.Y > 0 {
			t.Fatalf("grabbed ladder from %v with %+v", test.pos, test.input)
		}
	}
	body := Motion{Pos: Vec{0, 0, .36}, Ground: true}
	for range 60 {
		w.Move(&body, Input{Forward: 1})
	}
	if math.Abs(body.Pos.Y-1.2) > .002 {
		t.Fatalf("headroom ignored at %v", body.Pos)
	}
	for range 60 {
		w.Move(&body, Input{Forward: -1})
	}
	if !body.Ground || body.Pos.Z < 1 {
		t.Fatalf("could not leave ladder at %v", body.Pos)
	}
}
