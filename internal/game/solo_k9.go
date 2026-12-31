package game

import "math"

// A K9 has a targetable body but no seat. Reuse bot vision and aiming with a
// private target id, never including the body in spawn, score or kill lists.
const botK9Target = ^uint32(0)

type k9Unit struct {
	owner                  *Player
	actor                  Player
	expires, planAt        float64
	strikeAt, recoverUntil float64
	target                 uint32
	path                   []int
	history                [13]k9Pose
}

// Match the 12-tick rewind window for rapidly moving targets. Unlike the
// player's upright hitbox the long body also needs its historical heading.
type k9Pose struct {
	tick uint32
	pos  Vec
	yaw  float64
}

func (m *classicTraining) deploy(h *Hub, r *Room, owner *Player) {
	dog := &k9Unit{owner: owner, expires: h.Now + k9Battery}
	dog.actor = Player{ID: botK9Target, Team: owner.Team, Yaw: owner.Yaw, HP: 100, Alive: true,
		Motion: Motion{Pos: owner.Motion.Pos, Ground: owner.Motion.Ground, posture: prone}}
	m.dogs[owner.Team] = dog
	m.chargeTicks[owner.Team] = 0
	h.broadcast(r, k9Event("spawn", owner))
}

func (dog *k9Unit) eligible(p *Player, now float64) bool {
	return p != nil && p.Team != dog.actor.Team && p.Alive && now >= p.ProtectedUntil
}

// Seeing a target does not imply the whole body fits around a corner, or
// that there is a floor along the way (for example, the hotel pool).
func k9Shortcut(w *World, from, to Vec, distance float64) bool {
	if len(w.Nodes) > 0 && distance > 7 || math.Abs(to.Y-from.Y) > .8 ||
		!w.visible(from.Add(Vec{Y: .48}), to.Add(Vec{Y: .48})) {
		return false
	}
	for d := .4; d < distance; d += .4 {
		if !w.spawnClear(from.Add(to.Sub(from).Mul(d / distance))) {
			return false
		}
	}
	return true
}

// Pick the shortest accessible pursuit, not necessarily the nearest target
// through a wall. One search serves all obstructed targets for this plan.
func (dog *k9Unit) plan(w *World, r *Room, now float64) {
	from := dog.actor.Motion.Pos
	dog.planAt = now + .65
	best := math.Inf(1)
	direct := uint32(0)
	for _, p := range r.Players {
		if dog.eligible(p, now) {
			delta := p.Motion.Pos.Sub(from)
			distance := math.Sqrt(delta.Dot(delta))
			if (distance < best || distance == best && p.ID < direct) && k9Shortcut(w, from, p.Motion.Pos, distance) {
				best, direct = distance, p.ID
			}
		}
	}
	if direct != 0 {
		dog.target, dog.path = direct, nil
		return
	}
	start, goal := -1, -1
	if len(dog.path) > 0 {
		// A target still near the same waypoint needs no new graph search.
		previous := w.Nodes[dog.path[len(dog.path)-1]].Vec()
		if p := r.Players[dog.target]; dog.eligible(p, now) && reached(previous, p.Motion.Pos, 2.5) {
			return
		}
		// Begin the new plan at the waypoint already being approached.
		// A nearest-node query halfway along a long edge can turn the dog
		// around on every replan and keep it circling one junction.
		start = dog.path[0]
	} else {
		start = w.nearestNode(from)
	}
	dog.path, dog.target = nil, 0
	if start < 0 {
		return
	}
	w.routes.search(w.Nodes, start, -1)
	for _, p := range r.Players {
		if !dog.eligible(p, now) {
			continue
		}
		end := w.nearestNode(p.Motion.Pos)
		if end < 0 || w.routes.dist[end] == math.MaxFloat64 {
			continue
		}
		distance := w.routes.dist[end] + flatDistance(p.Motion.Pos, w.Nodes[end].Vec())
		if distance < best || distance == best && p.ID < dog.target {
			best, dog.target, goal = distance, p.ID, end
		}
	}
	if goal >= 0 {
		dog.path = w.routes.path(start, goal)
	}
}

func (dog *k9Unit) hunt(h *Hub, r *Room) {
	w := h.world(r)
	body := &dog.actor.Motion
	q := r.Players[dog.target]
	if dog.target != 0 && !dog.eligible(q, h.Now) {
		dog.strikeAt, dog.planAt = 0, 0
	}
	if h.Now >= dog.planAt && dog.strikeAt == 0 {
		dog.plan(w, r, h.Now)
		q = r.Players[dog.target]
	}
	body.Vel.X, body.Vel.Z = 0, 0
	if q != nil && h.Now >= dog.recoverUntil {
		goal := q.Motion.Pos
		for len(dog.path) > 0 {
			next := w.Nodes[dog.path[0]].Vec()
			if !reached(body.Pos, next, .24) {
				goal = next
				break
			}
			dog.path = dog.path[1:]
		}
		if dog.strikeAt == 0 && body.Ground && reached(body.Pos, q.Motion.Pos, 2.45) && w.visible(body.combatEye(), botAimPoint(q, false)) {
			dog.path, goal = nil, q.Motion.Pos
			dog.strikeAt = h.Now + .22
			body.Ground, body.Vel.Y = false, 2.8
		}
		delta := goal.Sub(body.Pos)
		if length := math.Hypot(delta.X, delta.Z); length > .05 {
			speed := 10.5
			if dog.strikeAt != 0 {
				speed, length = 11, math.Max(0, length-.45)
			}
			speed = math.Min(speed, length/Step)
			dog.actor.Yaw = math.Atan2(-delta.X, -delta.Z)
			s, c := math.Sincos(dog.actor.Yaw)
			body.Vel.X, body.Vel.Z = -s*speed, -c*speed
		}
	}
	body.Vel.Y -= 22 * Step
	before := body.Pos
	w.moveBody(body, .8)
	dog.history[h.TickID%uint32(len(dog.history))] = k9Pose{h.TickID, body.Pos, dog.actor.Yaw}
	if body.Ground && dog.strikeAt == 0 && math.Hypot(body.Vel.X, body.Vel.Z) > 5 && flatDistance(before, body.Pos) < .03 {
		// A map link can skim a low planter that clears vision but catches
		// the leading edge of the footprint. Hop only with headroom ahead.
		ahead := before.Add(body.Vel.Mul(Step)).Add(Vec{Y: .6})
		if !w.blocked(ahead, .8) {
			body.Ground, body.Vel.Y = false, 5.5
		}
	}
	if dog.strikeAt != 0 && h.Now >= dog.strikeAt {
		dog.strikeAt, dog.recoverUntil, dog.planAt = 0, h.Now+.9, h.Now+.9
		if !dog.eligible(q, h.Now) || !reached(body.Pos, q.Motion.Pos, 1.35) {
			return
		}
		// Recheck the actual contact after the leap. Walls, intact glass
		// and a missed or dodged target must not award a takedown.
		origin, point := body.combatEye(), botAimPoint(q, false)
		delta := point.Sub(origin)
		distance := math.Sqrt(delta.Dot(delta))
		dir := delta.Mul(1 / math.Max(distance, 1e-6))
		if w.Ray(origin, dir, distance) < distance {
			return
		}
		if pane, _, _, _ := w.glassRay(origin, dir, distance); pane == nil {
			h.damage(r, q, dog.owner, 100, false, "k9", point, dir)
		}
	}
}

func (dog *k9Unit) ray(origin, dir Vec, limit float64, tick uint32) float64 {
	pos, yaw := dog.actor.Motion.Pos, dog.actor.Yaw
	if pose := dog.history[tick%uint32(len(dog.history))]; tick != 0 && pose.tick == tick {
		pos, yaw = pose.pos, pose.yaw
	}
	return rayCollider(origin, dir, Collider{
		Min: [3]float64{pos.X - .24, pos.Y + .08, pos.Z - .55},
		Max: [3]float64{pos.X + .24, pos.Y + .8, pos.Z + .55},
		Yaw: yaw,
	}, limit)
}

func (dog *k9Unit) hit(h *Hub, r *Room, attacker *Player, amount float64, point, dir Vec) {
	dog.actor.HP = math.Max(0, dog.actor.HP-amount)
	e := k9Event("hit", dog.owner)
	e["killer"], e["damage"] = attacker.ID, amount
	e["point"], e["dir"] = [3]float64{point.X, point.Y, point.Z}, [3]float64{dir.X, dir.Y, dir.Z}
	h.broadcast(r, e)
	if dog.actor.HP == 0 {
		r.Mode.(*classicTraining).dogs[dog.actor.Team] = nil
		e = k9Event("destroyed", dog.owner)
		e["killer"] = attacker.ID
		h.broadcast(r, e)
	}
}
