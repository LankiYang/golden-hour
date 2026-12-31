package game

import "math"

// An indexed min heap avoids both an O(nodes²) scan and duplicate heap
// entries. No path cache retains destinations, players, rooms or old maps.
type routeSearch struct {
	dist                  []float64
	prev, positions, heap []int
}

func (s *routeSearch) reset(n int) {
	if len(s.dist) != n {
		s.dist, s.prev, s.positions = make([]float64, n), make([]int, n), make([]int, n)
		s.heap = make([]int, 0, n)
	}
	s.heap = s.heap[:0]
	for i := range s.dist {
		s.dist[i], s.prev[i], s.positions[i] = math.MaxFloat64, -1, -1
	}
}
func (s *routeSearch) less(a, b int) bool {
	return s.dist[a] < s.dist[b] || s.dist[a] == s.dist[b] && a < b
}
func (s *routeSearch) offer(node int) {
	i := s.positions[node]
	if i == -2 {
		return
	} // Already settled; all edge weights are nonnegative.
	if i == -1 {
		i = len(s.heap)
		s.heap = append(s.heap, node)
	}
	for i > 0 {
		parent := (i - 1) / 2
		if !s.less(node, s.heap[parent]) {
			break
		}
		s.heap[i] = s.heap[parent]
		s.positions[s.heap[i]] = i
		i = parent
	}
	s.heap[i], s.positions[node] = node, i
}
func (s *routeSearch) pop() int {
	node, last := s.heap[0], s.heap[len(s.heap)-1]
	s.heap = s.heap[:len(s.heap)-1]
	s.positions[node] = -2
	if len(s.heap) == 0 {
		return node
	}
	i := 0
	for {
		child := i*2 + 1
		if child >= len(s.heap) {
			break
		}
		if child+1 < len(s.heap) && s.less(s.heap[child+1], s.heap[child]) {
			child++
		}
		if !s.less(s.heap[child], last) {
			break
		}
		s.heap[i] = s.heap[child]
		s.positions[s.heap[i]] = i
		i = child
	}
	s.heap[i], s.positions[last] = last, i
	return node
}

// Dijkstra visits only the next closest node. Scratch space is bounded by the
// navigation graph and reused within a room, never across concurrent queries.
// Equal distances still visit the lowest node index, as in the original scan.
func (w *World) route(from, to Vec) []int {
	start, goal := w.nearestNode(from), w.nearestNode(to)
	if start < 0 || goal < 0 {
		return nil
	}
	s := &w.routes
	s.search(w.Nodes, start, goal)
	return s.path(start, goal)
}

func (s *routeSearch) path(start, goal int) []int {
	if start != goal && s.prev[goal] < 0 {
		return nil
	}
	n := 1
	for v := goal; v != start; v = s.prev[v] {
		n++
	}
	path := make([]int, n)
	for v, i := goal, n-1; i >= 0; v, i = s.prev[v], i-1 {
		path[i] = v
	}
	return path
}

// Pass -1 as goal to build a complete tree rooted at start.
func (s *routeSearch) search(nodes []NavNode, start, goal int) {
	s.reset(len(nodes))
	s.dist[start] = 0
	s.offer(start)
	for len(s.heap) > 0 {
		u := s.pop()
		if u == goal {
			break
		}
		for _, v := range nodes[u].Links {
			if v < 0 || v >= len(nodes) {
				continue
			}
			d := nodes[u].Vec().Sub(nodes[v].Vec())
			cost := s.dist[u] + math.Sqrt(d.Dot(d))
			if cost < s.dist[v] {
				s.dist[v], s.prev[v] = cost, u
				s.offer(v)
			}
		}
	}
}
