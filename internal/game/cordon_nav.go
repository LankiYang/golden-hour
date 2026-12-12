package game

import "math"

// The raised parking slab overlaps the character footprint before its centre crosses the edge.
func cordonGround(w *World, p Vec) Vec {
	if w.Bounds.MaxX > 30 {
		p.Y = 0
		if p.X > -21.32 && p.X < 9.32 && p.Z < -31.18 {
			p.Y = .15
		}
	}
	return p
}

func prepareCordonRoutes(w *World) {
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
