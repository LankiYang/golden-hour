package game

import (
	"math"
	"sort"
)

// The raised parking slab overlaps the character footprint before its centre crosses the edge.
func cordonGround(w *World, p Vec) Vec {
	if w.Bounds.MaxX > 30 {
		p.Y = 0
		if len(w.stands) > 0 && p.X < w.stands[0].Max[0]+.32 {
			for _, c := range w.stands {
				if !c.overlaps(p.X, p.Z, .32) {
					break
				}
				p.Y = c.Max[1]
			}
		}
		if p.X > -21.32 && p.X < 9.32 && p.Z < -31.18 {
			p.Y = .15
		}
	}
	return p
}

// Only the field has this nested bank of concrete slabs. Read the actual
// tread depths and heights from its collision mesh, including the top deck.
func (w *World) standTread(c Collider) bool {
	if len(w.stands) == 0 || c.Yaw != 0 {
		return false
	}
	base := w.stands[0]
	return c.Min == base.Min && c.Max[2] == base.Max[2]
}

func addStandNodes(w *World) {
	// Look for nested slabs with a common rear edge and a walkable first rise.
	// Do this once at map load, never as part of an actor's route search.
	for _, base := range w.Colliders {
		if base.NoMove || base.Yaw != 0 || base.Min[1] != 0 || base.Max[1] <= 0 || base.Max[1] > .42 || base.Max[2]-base.Min[2] < 4 {
			continue
		}
		var rows []Collider
		for _, c := range w.Colliders {
			if !c.NoMove && c.Yaw == 0 && c.Min == base.Min && c.Max[2] == base.Max[2] {
				rows = append(rows, c)
			}
		}
		if len(rows) < 3 {
			continue
		}
		sort.Slice(rows, func(i, j int) bool { return rows[i].Max[0] > rows[j].Max[0] })
		valid := true
		for i := 1; i < len(rows); i++ {
			rise := rows[i].Max[1] - rows[i-1].Max[1]
			if rise <= 0 || rise > .42 || rows[i-1].Max[0]-rows[i].Max[0] < .5 {
				valid = false
				break
			}
		}
		if valid && rows[0].Max[1] <= .42 {
			w.stands = rows
			break
		}
	}
	if len(w.stands) == 0 {
		return
	}
	grid := map[[2]int][]int{}
	for i, n := range w.Nodes {
		k := coopCell(n.Vec())
		grid[k] = append(grid[k], i)
	}
	for row, c := range w.stands {
		back := c.Min[0]
		if row+1 < len(w.stands) {
			back = w.stands[row+1].Max[0]
		}
		// A step starts when the leading edge of the .32 m footprint touches it.
		width := c.Max[0] - back
		spacing := width / math.Ceil(width/1.01)
		for x := c.Max[0] + .32 - spacing/2; x > back+.31; x -= spacing {
			for z := c.Min[2] + 1; z < c.Max[2]-.32; z++ {
				p := cordonGround(w, Vec{X: x, Z: z})
				if w.blocked(p.Add(Vec{Y: .018}), 1.86) {
					continue
				}
				n := NavNode{Pos: [3]float64{x, p.Y, z}, Links: []int{}}
				k := coopCell(p)
				for dx := -1; dx <= 1; dx++ {
					for dz := -1; dz <= 1; dz++ {
						for _, j := range grid[[2]int{k[0] + dx, k[1] + dz}] {
							q := w.Nodes[j].Vec()
							if flatDistance(p, q) > 1.55 || math.Abs(p.Y-q.Y) > .42 {
								continue
							}
							n.Links = append(n.Links, j)
							w.Nodes[j].Links = append(w.Nodes[j].Links, len(w.Nodes))
						}
					}
				}
				grid[k] = append(grid[k], len(w.Nodes))
				w.Nodes = append(w.Nodes, n)
			}
		}
	}
}

func prepareCordonRoutes(w *World, id string) {
	if id == "cordon-field" {
		w.Build()
		addStandNodes(w)
	}
	w.Build()
	for i := range w.Nodes {
		p := cordonGround(w, w.Nodes[i].Vec())
		w.Nodes[i].Pos[1] = p.Y
	}
	// Validate the entire swept link on the same collision grid used for movement.
	for i := range w.Nodes {
		a := &w.Nodes[i]
		keep := a.Links[:0]
		for _, j := range a.Links {
			b := w.Nodes[j].Vec()
			if cordonWalkable(w, a.Vec(), b) && cordonWalkable(w, b, a.Vec()) {
				keep = append(keep, j)
			}
		}
		a.Links = keep
	}
}

// Rejoin the route at a reachable downstream point after a shove or a change of target.
func (z *zombieCoop) joinRoute(w *World, f *coopFlow, p Vec) int {
	cell := coopCell(p)
	best, score := -1, math.Inf(1)
	for x := -1; x <= 1; x++ {
		for y := -1; y <= 1; y++ {
			for _, i := range z.navGrid[[2]int{cell[0] + x, cell[1] + y}] {
				if f.next[i] < 0 {
					continue
				}
				dest := w.Nodes[i].Vec()
				dist := flatDistance(p, dest)
				cost := dist + f.distance[i]
				if dist > 2.6 || cost >= score || !cordonWalkable(w, p, dest) {
					continue
				}
				best, score = i, cost
			}
		}
	}
	return best
}

func cordonTurn(a *zombieActor, yaw, dt float64) {
	delta := math.Atan2(math.Sin(yaw-a.yaw), math.Cos(yaw-a.yaw))
	a.yaw = math.Remainder(a.yaw+clamp(delta, -dt*7, dt*7), 2*math.Pi)
}
