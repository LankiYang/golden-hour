package game

import "math"

// Frozen scan implementation for exact path and tie-breaking parity.
func (w *World) scanRouteReference(from, to Vec) []int {
	start, goal := w.nearestNode(from), w.nearestNode(to)
	if start < 0 || goal < 0 {
		return nil
	}
	dist, prev, used := make([]float64, len(w.Nodes)), make([]int, len(w.Nodes)), make([]bool, len(w.Nodes))
	for i := range dist {
		dist[i], prev[i] = math.MaxFloat64, -1
	}
	dist[start] = 0
	for range w.Nodes {
		u := -1
		for i := range dist {
			if !used[i] && (u < 0 || dist[i] < dist[u]) {
				u = i
			}
		}
		if u < 0 || dist[u] == math.MaxFloat64 {
			break
		}
		if u == goal {
			break
		}
		used[u] = true
		for _, v := range w.Nodes[u].Links {
			if v < 0 || v >= len(w.Nodes) {
				continue
			}
			d := w.Nodes[u].Vec().Sub(w.Nodes[v].Vec())
			cost := dist[u] + math.Sqrt(d.Dot(d))
			if cost < dist[v] {
				dist[v], prev[v] = cost, u
			}
		}
	}
	if start != goal && prev[goal] < 0 {
		return nil
	}
	path := []int{goal}
	for path[len(path)-1] != start {
		path = append(path, prev[path[len(path)-1]])
	}
	for i, j := 0, len(path)-1; i < j; i, j = i+1, j-1 {
		path[i], path[j] = path[j], path[i]
	}
	return path
}
