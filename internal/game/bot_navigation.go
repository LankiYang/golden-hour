package game

import (
	"fmt"
	"math"
)

func (h *Hub) botPickGoal(r *Room, p *Player) {
	if d, ok := r.Mode.(*defusal); ok {
		goal := d.botObjective(r, p)
		if delta := goal.Sub(p.AI.Goal); delta.Dot(delta) > .01 {
			p.AI.Goal, p.AI.RouteAt = goal, 0
		}
		return
	}
	if hp, ok := r.Mode.(*hardpoint); ok {
		goal := hp.botObjective(r, p)
		if delta := goal.Sub(p.AI.Goal); delta.Dot(delta) > 1.0 {
			p.AI.Goal, p.AI.RouteAt = goal, 0
		}
		return
	}
	a := p.AI
	if r.Map != nil && len(r.Map.lanes) != 0 {
		h.assignLane(r, p)
		return
	}
	var nearest *Player
	distance := math.MaxFloat64
	for _, q := range r.Players {
		if h.mode(r).Friendly(p, q) || !q.Alive {
			continue
		}
		d := q.Motion.Pos.Sub(p.Motion.Pos)
		if v := d.Dot(d); v < distance {
			nearest, distance = q, v
		}
	}
	if nearest != nil && a.random() < .72 {
		a.Goal = nearest.Motion.Pos.Add(Vec{a.random()*18 - 9, 0, a.random()*18 - 9})
	} else if world := h.world(r); len(world.Nodes) > 0 {
		a.Goal = world.Nodes[int(a.random()*float64(len(world.Nodes)))%len(world.Nodes)].Vec()
	} else {
		a.Goal = p.Motion.Pos
	}
	a.RouteAt = 0
}

func reached(pos, dest Vec, radius float64) bool {
	d := dest.Sub(pos)
	return d.X*d.X+d.Z*d.Z < radius*radius && math.Abs(d.Y) < 1.2
}

// All movement still uses ordinary player inputs and the collision solver.
func (h *Hub) botWaypoint(r *Room, p *Player) Vec {
	a := p.AI
	if a.Mode == "hunt" && (h.Now > a.HuntUntil || reached(p.Motion.Pos, a.Goal, .55)) {
		a.Mode, a.Path, a.RouteAt = "patrol", nil, 0
	}
	if d, ok := r.Mode.(*defusal); ok && (d.planted || d.dropped && p.Team == 0) {
		// React immediately to a lost or planted objective, even mid-route.
		a.Mode = "patrol"
		h.botPickGoal(r, p)
	} else if a.Mode == "patrol" && (reached(p.Motion.Pos, a.Goal, .8) || a.Path == nil && h.Now >= a.RouteAt) {
		h.botPickGoal(r, p)
	}
	if h.Now >= a.RouteAt {
		a.RouteAt = h.Now + 4 + a.random()*3
		a.Path = h.world(r).route(p.Motion.Pos, a.Goal)
		if a.Mode == "hunt" && len(a.Path) == 0 && r.Map != nil && len(r.Map.lanes) > 0 {
			// A last sighting may be on a roof or mid-jump, off the walk graph.
			a.Mode = "patrol"
			h.assignLane(r, p)
		}
	}
	goal := a.Goal
	for len(a.Path) > 0 {
		n := h.world(r).Nodes[a.Path[0]].Vec()
		if reached(p.Motion.Pos, n, .55) {
			a.Path = a.Path[1:]
		} else {
			goal = n
			break
		}
	}

	// Arriving at an objective must let velocity settle for planting or
	// defusing. Repath only on the normal timer or an actual goal change.
	if inDefusal(r) && math.Hypot(a.Goal.X-p.Motion.Pos.X, a.Goal.Z-p.Motion.Pos.Z) < .6 && math.Abs(a.Goal.Y-p.Motion.Pos.Y) < .5 {
		return p.Motion.Pos
	}
	return goal
}

// One immutable next-hop table per authored approach. The 10,000 node map
// limit fits int16. Rooms share these tables, never the actors' progress.
type patrolLane struct {
	goal Vec
	next []int16
}

func (m *MapDefinition) prepareLanes() error {
	goals := m.Anchors["tdm-lanes"]
	if len(goals) == 0 {
		return nil
	}
	if len(goals) < 2 || len(goals) > 8 {
		return fmt.Errorf("expected 2 to 8 TDM lanes")
	}
	// Searching backwards from a rally point also respects one-way links.
	w := *m.World
	w.seen = make([]uint32, len(w.Colliders))
	reverse := make([]NavNode, len(w.Nodes))
	for i, n := range w.Nodes {
		reverse[i].Pos = n.Pos
		for _, j := range n.Links {
			reverse[j].Links = append(reverse[j].Links, i)
		}
	}
	var search routeSearch
	m.lanes = make([]patrolLane, 0, len(goals))
	for _, goal := range goals {
		for _, lane := range m.lanes {
			if reached(goal, lane.goal, 1.2) {
				return fmt.Errorf("overlapping TDM lanes at %v", goal)
			}
		}
		end := w.nearestNode(goal)
		if end < 0 || w.Nodes[end].Vec() != goal || !w.spawnClear(goal.Add(Vec{Y: .01})) {
			return fmt.Errorf("TDM lane must use a standing navigation node at %v", goal)
		}
		search.search(reverse, end, -1)
		search.prev[end] = end
		for _, spawn := range m.Spawns {
			if start := w.nearestNode(spawn.Pos); start < 0 || search.prev[start] < 0 {
				return fmt.Errorf("no route from spawn %v to TDM lane %v", spawn.Pos, goal)
			}
		}
		lane := patrolLane{goal: goal, next: make([]int16, len(w.Nodes))}
		for i, step := range search.prev {
			lane.next[i] = int16(step)
		}
		m.lanes = append(m.lanes, lane)
	}
	return nil
}

// Distribute the team across the available lanes, rotating after a patrol.
// The decision uses friendly assignments, never the location of hidden enemies.
func (h *Hub) assignLane(r *Room, p *Player) {
	w, a := h.world(r), p.AI
	start := w.nearestNode(p.Motion.Pos)
	var chosen *patrolLane
	best := math.Inf(1)
	for i := range r.Map.lanes {
		lane := &r.Map.lanes[i]
		if start < 0 || lane.next[start] < 0 || reached(p.Motion.Pos, lane.goal, .8) {
			continue
		}
		cost := a.random()
		if a.Goal == lane.goal {
			cost += 6
		}
		for _, mate := range r.Players {
			if mate != p && mate.Alive && mate.Team == p.Team && mate.AI != nil && mate.AI.Goal == lane.goal {
				cost++
			}
		}
		if cost < best {
			best, chosen = cost, lane
		}
	}
	a.Path = nil
	if chosen == nil {
		// An off-graph actor (e.g. a disconnect on a ledge) can still move
		// toward the arena. Retry once grounded, not on every simulation tick.
		a.Goal = r.Map.lanes[0].goal
		a.RouteAt = h.Now + .5
		return
	}
	a.Goal, a.Path = chosen.goal, chosen.route(start)
	// Keep following this route until arrival, contact or lack of progress.
	a.RouteAt = math.Inf(1)
}

// The path belongs to one actor. Advancing its slice leaves every other
// actor and the shared next-hop table untouched.
func (lane patrolLane) route(start int) []int {
	if start < 0 || lane.next[start] < 0 {
		return nil
	}
	n := 1
	for i := start; int(lane.next[i]) != i; i = int(lane.next[i]) {
		n++
	}
	path := make([]int, n)
	for i := range path {
		path[i] = start
		start = int(lane.next[start])
	}
	return path
}
