package game

import (
	"math"
	"math/rand"
	"slices"
	"testing"
)

func TestOptimizedRoutesPreservePaths(t *testing.T) {
	maps, _, _, err := LoadBundledMaps()
	if err != nil {
		t.Fatal(err)
	}
	rng := rand.New(rand.NewSource(4123))
	for _, m := range maps {
		t.Run(m.ID, func(t *testing.T) {
			for i := 0; i < 64; i++ {
				from, to := m.World.Nodes[rng.Intn(len(m.World.Nodes))].Vec(), m.World.Nodes[rng.Intn(len(m.World.Nodes))].Vec()
				// Include off-node actor positions and unreachable/outside endpoints.
				if i%3 == 0 {
					from.X += .23
					to.Z -= .31
				}
				if i == 0 {
					from.Y = 100
				}
				want := m.World.scanRouteReference(from, to)
				got := m.World.route(from, to)
				if !slices.Equal(got, want) {
					t.Fatalf("route %d: got %v, want %v", i, got, want)
				}
			}
		})
	}
}

func TestRouteEqualCostsAndScratchLifetime(t *testing.T) {
	w := &World{Nodes: []NavNode{
		{Pos: [3]float64{0, 0, 0}, Links: []int{2, 1}},
		{Pos: [3]float64{-1, 0, 1}, Links: []int{3}},
		{Pos: [3]float64{1, 0, 1}, Links: []int{3}},
		{Pos: [3]float64{0, 0, 2}},
		{Pos: [3]float64{20, 0, 0}},
	}}
	w.Build()
	from, to := w.Nodes[0].Vec(), w.Nodes[3].Vec()
	path := w.route(from, to)
	if !slices.Equal(path, []int{0, 1, 3}) {
		t.Fatal(path)
	}
	for i := 0; i < 100; i++ {
		w.route(to, from) // Directed and disconnected paths must not use stale state.
		w.route(from, w.Nodes[4].Vec())
		w.route(from, to)
	}
	if !slices.Equal(path, []int{0, 1, 3}) {
		t.Fatal("returned path shares scratch")
	}
	if allocs := testing.AllocsPerRun(100, func() { w.route(from, to) }); allocs != 1 {
		t.Fatalf("allocs = %v", allocs)
	}
	w.Build()
	if len(w.routes.dist) != 0 {
		t.Fatal("rebuild retains old graph scratch")
	}
}

func fullScanRay(w *World, o, d Vec, limit float64) float64 {
	for _, c := range w.Colliders {
		if !c.NoRay {
			if n := rayBox(o, d, c.Min, c.Max, limit); n >= 0 && n < limit {
				limit = n
			}
		}
	}
	return limit
}

func TestRayTraversalMatchesFullScan(t *testing.T) {
	maps, _, _, err := LoadBundledMaps()
	if err != nil {
		t.Fatal(err)
	}
	rng := rand.New(rand.NewSource(1451))
	for _, m := range maps {
		t.Run(m.ID, func(t *testing.T) {
			w := m.World
			for i := 0; i < 12000; i++ {
				o := Vec{w.Bounds.MinX + rng.Float64()*(w.Bounds.MaxX-w.Bounds.MinX), rng.Float64()*15 - 3, w.Bounds.MinZ + rng.Float64()*(w.Bounds.MaxZ-w.Bounds.MinZ)}
				d := Vec{rng.Float64()*2 - 1, rng.Float64()*2 - 1, rng.Float64()*2 - 1}
				switch i % 10 {
				case 0:
					d.X = 0
				case 1:
					d.Z = 0
				case 2:
					d.X, d.Z = 0, 0
				case 3:
					o.X, o.Z, d.X, d.Z = math.Floor(o.X/4)*4, math.Floor(o.Z/4)*4, 1, -1
				case 4:
					d.X, d.Z = -1, 1
				case 5:
					o.X = math.Floor(o.X/4)*4 - 1e-10
					d.X = 1e-10
				case 6:
					o.Z = math.Floor(o.Z/4)*4 + 1e-10
					d.Z = -1e-10
				}
				d = d.Mul(1 / math.Sqrt(d.Dot(d)))
				limit := rng.Float64() * 140
				got, want := w.Ray(o, d, limit), fullScanRay(w, o, d, limit)
				if got != want {
					t.Fatalf("ray %d o=%v d=%v: %g != %g", i, o, d, got, want)
				}
			}
			w.queryID = math.MaxUint32
			w.Ray(Vec{}, Vec{X: 1}, 50)
			if w.queryID != 1 {
				t.Fatal("stamp rollover")
			}
		})
	}
}

func TestRayExactCornerContacts(t *testing.T) {
	for _, d := range []Vec{{X: 1, Z: 1}, {X: -1, Z: 1}, {X: 1, Z: -1}, {X: -1, Z: -1}} {
		// A zero-area collider at the corner can occupy a side cell.
		w := &World{Colliders: []Collider{{Min: [3]float64{4, 0, 4}, Max: [3]float64{4, 3, 4}}}}
		w.Build()
		o := Vec{4 - d.X*2, 1, 4 - d.Z*2}
		if got := w.Ray(o, d, 10); got != 2 {
			t.Fatalf("direction %v: %v", d, got)
		}
	}
}

func TestRewindHistoryReusesStorageAndKeepsSamples(t *testing.T) {
	p := &Player{}
	for tick := uint32(1); tick <= 100; tick++ {
		p.recordHistory(History{Tick: tick, Pos: Vec{X: float64(tick)}, Alive: true})
	}
	if len(p.History) != 16 || p.History[0].Tick != 85 || p.History[15].Tick != 100 {
		t.Fatal(p.History)
	}
	for tick := uint32(85); tick <= 100; tick++ {
		if p.atTick(tick).Pos.X != float64(tick) {
			t.Fatal("rewind sample changed")
		}
	}
	if n := testing.AllocsPerRun(100, func() { p.recordHistory(History{Tick: 101}) }); n != 0 {
		t.Fatalf("allocs = %v", n)
	}
}
