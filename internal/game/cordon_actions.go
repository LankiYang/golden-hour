package game

import (
	"math"
	"math/rand/v2"
)

type cordonFlight struct {
	Phase     string     `json:"phase"`
	Position  [3]float64 `json:"position"`
	owner     uint32
	u, level  float64
	pos       Vec
	Job       string     `json:"job"`
	Target    [3]float64 `json:"target"`
	Age       float64    `json:"age"`
	Started   float64    `json:"-"`
	Delivered bool       `json:"-"`
}

type relayState struct {
	Index    int        `json:"index"`
	Point    [3]float64 `json:"point"`
	Seconds  float64    `json:"seconds"`
	Required float64    `json:"required"`
	Status   string     `json:"status"`
}

func (c *cordonState) setZone(mapID string, index int) {
	points := [3][3]float64{{.9, 0, 18.6}, {.2, 0, 1.6}, {.2, 0, -17.6}}
	if mapID == "cordon-field" {
		points = [3][3]float64{{2, 0, -3}, {8, 0, -22}, {-3, 0, 24}}
	}
	c.zone = relayState{Index: index, Point: points[index], Required: [3]float64{12, 16, 20}[index], Status: "前往信标"}
}

func (z *zombieCoop) updateRelay(r *Room, dt float64) {
	zone := &z.cordon.zone
	inside := func(p Vec) bool {
		return math.Abs(p.Y-zone.Point[1]) < 1.25 && math.Hypot(p.X-zone.Point[0], p.Z-zone.Point[2]) <= 3
	}
	zone.Status = "前往信标"
	for _, p := range r.Players {
		if p.Peer != nil && p.Alive && inside(p.Motion.Pos) {
			zone.Status = "上传中"
			break
		}
	}
	if zone.Status != "上传中" {
		return
	}
	for _, a := range z.actors {
		if inside(a.pos) {
			zone.Status = "清除圈内感染者"
			return
		}
	}
	zone.Seconds += dt
	if zone.Seconds+1e-9 < zone.Required {
		return
	}
	if zone.Index == 2 {
		z.result = "限时守点完成"
		zone.Status = z.result
		zone.Seconds = zone.Required
		return
	}
	z.cordon.setZone(r.Map.ID, zone.Index+1)
}

func (z *zombieCoop) slideKick(h *Hub, r *Room, p *Player, s *coopSeat) {
	if !p.Motion.Sliding {
		s.kicked = nil
		return
	}
	if s.kicked == nil {
		s.kicked = make(map[uint32]bool)
	}
	speed := math.Hypot(p.Motion.Vel.X, p.Motion.Vel.Z)
	if speed < .01 {
		return
	}
	dir := Vec{p.Motion.Vel.X / speed, 0, p.Motion.Vel.Z / speed}
	for i := len(z.actors) - 1; i >= 0; i-- {
		a := &z.actors[i]
		delta := a.pos.Sub(p.Motion.Pos)
		if s.kicked[a.ID] || math.Abs(delta.Y) > .8 || math.Hypot(delta.X, delta.Z) > 1.2 || delta.Dot(dir) < .15 {
			continue
		}
		contact := a.pos.Add(Vec{Y: .45})
		if !h.world(r).visible(p.Motion.Pos.Add(Vec{Y: .45}), contact) {
			continue
		}
		s.kicked[a.ID] = true
		s.kicks++
		z.hit(h, r, p, i, 28*.7, "leg", contact, dir, "slide")
	}
}

func (z *zombieCoop) queueDelivery(r *Room) {
	var chosen *Player
	for _, p := range r.Players {
		if z.seats[p.ID] != nil && p.Alive && p.Peer != nil && (chosen == nil || p.HP < chosen.HP || p.HP == chosen.HP && p.ID < chosen.ID) {
			chosen = p
		}
	}
	if chosen == nil {
		return
	}
	kind := "ammo"
	if chosen.HP < 55 || chosen.Reserve[z.seats[chosen.ID].primary] >= cordonReserveStart && rand.IntN(2) == 0 {
		kind = "med"
	}
	target := chosen.Motion.Pos.Add(Vec{-4 * math.Sin(chosen.Yaw), 0, -4 * math.Cos(chosen.Yaw)})
	best := math.Inf(1)
	for _, p := range r.Map.Anchors["supplies"] {
		occupied := false
		for _, item := range z.cordon.supplies {
			if math.Hypot(item.Position[0]-p.X, item.Position[2]-p.Z) < 1.2 {
				occupied = true
				break
			}
		}
		if occupied {
			continue
		}
		d := flatDistance(target, p)
		if d >= best || !r.Map.World.visible(p.Add(Vec{Y: .3}), p.Add(Vec{Y: 9})) {
			continue
		}
		best = d
		z.cordon.pending = &cordonFlight{Job: kind, Target: [3]float64{p.X, p.Y, p.Z}}
	}
}

func (c *cordonState) advanceFlight(now float64) {
	if f := c.flight; f != nil {
		f.Age = now - f.Started
		if f.Job == "scan" {
			if f.Phase == "return" && now >= c.scanUntil+12 || f.Phase == "descend" && now >= c.scanUntil+15 {
				c.flight = nil
			}
		} else {
			if !f.Delivered && f.Age >= 4 {
				c.drop(cordonPickup{Position: f.Target, Kind: f.Job})
				f.Delivered = true
			}
			if f.Age >= 6 {
				c.flight = nil
			}
		}
	}
	if c.flight == nil && c.pending != nil {
		c.flight, c.pending = c.pending, nil
		c.flight.Started = now
	}
}

// Time the windup, contact window and recovery from the original rig.
// The caller applies the resulting motion through the room's collision solver.
func (z *zombieCoop) cordonApproach(h *Hub, r *Room, a *zombieActor, p *Player, visible bool, distance, speed, dt float64, stats coopEnemy) float64 {
	if h.Now < a.staggerUntil {
		return 0
	}
	if visible && distance < 1.85 && h.Now >= a.attackAt {
		cordonTurn(a, math.Atan2(a.pos.X-p.Motion.Pos.X, a.pos.Z-p.Motion.Pos.Z), dt)
		a.attackEnds = h.Now + .70
		a.attackAt = a.attackEnds + .55
		a.hitAt = h.Now + .38
	}
	if h.Now >= a.attackAt {
		return speed
	}
	t := h.Now - a.attackEnds + .42
	switch {
	case t < 0:
		speed *= .25
	case t < .42:
		radius := [3]float64{.3, .28, .38}[a.kind]
		if visible && a.hitAt > 0 && h.Now >= a.hitAt && distance < 1.2+radius && math.Abs(a.pos.Y-p.Motion.Pos.Y) < 1.2 {
			forward := Vec{-math.Sin(a.yaw), 0, -math.Cos(a.yaw)}
			if distance < .001 || forward.Dot(p.Motion.Pos.Sub(a.pos)) > distance*.45 {
				a.hitAt = 0
				z.hurt(h, r, p, a, stats)
			}
		}
		speed += 1.7 * clamp(t/.08, 0, 1) * clamp((.36-t)/.16, 0, 1)
	default:
		speed *= .3
	}
	if visible && dt > 0 {
		speed = math.Min(speed, math.Max(0, distance-.5-[3]float64{.3, .28, .38}[a.kind])/dt)
	}
	return speed
}
