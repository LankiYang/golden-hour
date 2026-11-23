package game

import "math"

// Match the native combat.melee reach, aim cone, damage and 450 ms clip.
// The client sends at the clip's 185 ms contact frame; recovery remains 265 ms.
const (
	meleeRange    = 2.2
	meleeAimDot   = .55
	meleeDamage   = 150
	meleeInterval = .45
	meleeRecovery = .265
)

func (h *Hub) melee(r *Room, p *Player, c Command) {
	if !h.mode(r).Active(r) || !p.Alive || !finite(c.Yaw) || !finite(c.Pitch) || h.Now+1e-6 < p.MeleeAt {
		return
	}
	p.MeleeAt = h.Now + meleeInterval
	if z, coop := r.Mode.(*zombieCoop); coop {
		p.MeleeAt = h.Now + z.rules.Combat.PlayerMelee.IntervalSeconds
	}
	// Native melee interrupts a reload and works with an empty magazine.
	p.pendingShot = nil
	if p.ReloadAt > 0 {
		p.ReloadAt = 0
		p.FireAt = h.Now + meleeRecovery
	} else {
		p.FireAt = math.Max(p.FireAt, h.Now+meleeRecovery)
	}
	p.ProtectedUntil = h.Now
	p.Yaw, p.Pitch = math.Remainder(c.Yaw, 2*math.Pi), clamp(c.Pitch, -1.5, 1.5)
	eye := 1.62
	if p.Motion.Sliding {
		eye = .72
	} else if p.Motion.Crouch {
		eye = 1.04
	}
	origin := p.Motion.Pos.Add(Vec{0, eye, 0})
	dir := Vec{-math.Sin(p.Yaw) * math.Cos(p.Pitch), math.Sin(p.Pitch), -math.Cos(p.Yaw) * math.Cos(p.Pitch)}
	if z, coop := r.Mode.(*zombieCoop); coop {
		z.melee(h, r, p, origin, dir)
		return
	}
	tick := h.rewindTick(c.Tick)
	limit := meleeRange
	var victim *Player
	for _, q := range r.Players {
		if q.ID == p.ID || h.mode(r).Friendly(p, q) || !q.Alive || h.Now < q.ProtectedUntil {
			continue
		}
		state := q.atTick(tick)
		if !state.Alive {
			continue
		}
		delta := state.Pos.Add(Vec{0, 1.1, 0}).Sub(origin)
		distance := math.Sqrt(delta.Dot(delta))
		if distance > limit {
			continue
		}
		if distance > 1e-6 {
			toward := delta.Mul(1 / distance)
			if toward.Dot(dir) < meleeAimDot || h.world(r).Ray(origin, toward, distance) < distance {
				continue
			}
		}
		victim, limit = q, distance
	}
	if victim != nil {
		h.damage(r, victim, p, meleeDamage, false, "melee")
	} else {
		w := h.world(r)
		if pane, _, a, y := w.glassRay(origin, dir, math.Min(2, w.Ray(origin, dir, 2))); pane != nil {
			w.shatterGlass(pane, a, y, dir, 1.1)
		}
	}
}

func (h *Hub) rewindTick(tick uint32) uint32 {
	if tick > h.TickID {
		tick = h.TickID
	}
	if h.TickID-tick > 12 {
		tick = h.TickID - min(h.TickID, uint32(12))
	}
	return tick
}

func (p *Player) atTick(tick uint32) History {
	for i := len(p.History) - 1; i >= 0; i-- {
		if p.History[i].Tick <= tick {
			return p.History[i]
		}
	}
	return History{tick, p.Motion.Pos, p.Motion.Crouch, p.Motion.Sliding, p.Alive}
}

// Preserve chronological rewind samples without repeatedly discarding slice
// capacity and allocating a new backing array during every room's 60 Hz loop.
func (p *Player) recordHistory(sample History) {
	if len(p.History) < 16 {
		p.History = append(p.History, sample)
		return
	}
	copy(p.History, p.History[1:])
	p.History[len(p.History)-1] = sample
}

func (h *Hub) damage(r *Room, victim, attacker *Player, amount float64, head bool, weapon string, contact ...Vec) {
	victim.HP = math.Max(0, victim.HP-amount)
	victim.HurtAt = h.Now
	if a := victim.AI; a != nil && attacker.Alive && a.Target != attacker.ID {
		a.HeardAt, a.LastSeen = h.Now, attacker.Motion.Pos
		if a.Target == 0 {
			a.Mode, a.Goal, a.HuntUntil, a.RouteAt = "hunt", a.LastSeen, h.Now+4+a.random()*3, 0
		}
	}
	event := Event{"type": "damage", "id": victim.ID, "attacker": attacker.ID, "hp": victim.HP, "amount": amount, "head": head, "weapon": weapon}
	// Carry the actual (possibly rewound) contact in the existing confirmation;
	// visual feedback must not require a second reliable packet per pellet.
	if len(contact) == 2 {
		event["point"] = [3]float64{contact[0].X, contact[0].Y, contact[0].Z}
		event["dir"] = [3]float64{contact[1].X, contact[1].Y, contact[1].Z}
	}
	h.broadcast(r, event)
	if victim.HP <= 0 {
		h.killWithWeapon(r, victim, attacker, head, weapon)
	}
}
