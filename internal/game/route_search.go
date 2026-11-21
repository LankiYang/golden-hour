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
