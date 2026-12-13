package game

import (
	"cmp"
	"math"
	"slices"
)

// A balanced k-d tree stored in median order. Split only on X/Z so
// grounding a map's nodes does not invalidate its spatial partition.
func (w *World) indexNavigation() {
	w.navOrder = make([]int, len(w.Nodes))
	for i := range w.navOrder {
		w.navOrder[i] = i
	}
	w.partitionNodes(w.navOrder, 0)
}

func (w *World) partitionNodes(ids []int, axis int) {
	if len(ids) < 2 {
		return
	}
	slices.SortFunc(ids, func(a, b int) int {
		return cmp.Or(cmp.Compare(w.Nodes[a].Pos[axis], w.Nodes[b].Pos[axis]), cmp.Compare(a, b))
	})
	mid := len(ids) / 2
	w.partitionNodes(ids[:mid], 2-axis)
	w.partitionNodes(ids[mid+1:], 2-axis)
}

func (w *World) nearestNode(pos Vec) int {
	if len(w.navOrder) != len(w.Nodes) {
		w.indexNavigation()
	}
	best, _ := w.searchNodes(w.navOrder, 0, pos, -1, math.MaxFloat64)
	return best
}

// Prune only against an already visible candidate. Obstacles can change
// during a round, so visibility is never cached. Visit ties on both sides
// and prefer the lowest original ID, exactly as in the linear scan.
func (w *World) searchNodes(ids []int, axis int, pos Vec, best int, dist float64) (int, float64) {
	if len(ids) == 0 {
		return best, dist
	}
	mid := len(ids) / 2
	id := ids[mid]
	p := w.Nodes[id].Vec()
	d := p.Sub(pos)
	delta := d.X
	if axis == 2 {
		delta = d.Z
	}
	near, far := ids[:mid], ids[mid+1:]
	if delta < 0 {
		near, far = far, near
	}
	best, dist = w.searchNodes(near, 2-axis, pos, best, dist)
	if delta*delta > dist {
		return best, dist
	}
	if cost := d.Dot(d); (cost < dist || cost == dist && id < best) && math.Abs(d.Y) < 1.2 && w.visible(pos.Add(Vec{Y: .8}), p.Add(Vec{Y: .8})) {
		best, dist = id, cost
	}
	if delta*delta <= dist {
		return w.searchNodes(far, 2-axis, pos, best, dist)
	}
	return best, dist
}
