package game

import "math"

const (
	fragsPerLife  = 2
	fragFuseTicks = 23 * TickRate / 10
	fragRadius    = 7.
)

// Only the local TDM registration grants throwables. Inventory belongs to
// a life, but released projectiles belong to the round and outlive the owner.
type soloTDM struct {
	TeamDeathmatch
	belts   map[uint32]fragBelt
	flights []fragFlight
	serial  uint32
}

type fragBelt struct {
	spent   int
	readyAt float64
}

type fragFlight struct {
	id, owner uint32
	pos, vel  Vec
	ticks     int
}

func (*soloTDM) Snapshot(*Room) Event {
	return Event{"grenadesPerLife": fragsPerLife}
}

func (m *soloTDM) OnRoundStart(*Hub, *Room) {
	m.belts = make(map[uint32]fragBelt)
	m.flights = m.flights[:0]
}

func (m *soloTDM) OnElimination(h *Hub, r *Room, victim, killer *Player, head bool, weapon string) {
	delete(m.belts, victim.ID)
	m.TeamDeathmatch.OnElimination(h, r, victim, killer, head, weapon)
}

// The release frame sends only aim. Neither damage, launch position nor
// the fuse can be selected by the renderer.
func (m *soloTDM) HandleCommand(h *Hub, r *Room, p *Player, c Command) bool {
	if c.Type != "throw-grenade" {
		return false
	}
	if !m.Active(r) || !p.Alive || p.Bot || c.Round != r.Round {
		return true
	}
	belt := m.belts[p.ID]
	if belt.spent < fragsPerLife && h.Now >= belt.readyAt && finite(c.Yaw) && finite(c.Pitch) {
		dir := newAimFrame(c.Yaw, clamp(c.Pitch, -1.5, 1.5)).forward
		pos, vel := grenadeLaunch(h.world(r), p.Motion.combatEye(), dir, p.Motion.Vel)
		belt.spent++
		belt.readyAt = h.Now + .5
		m.belts[p.ID] = belt
		p.ProtectedUntil = h.Now
		p.interruptWeaponUntil(h.Now + .25)
		m.serial++
		flight := fragFlight{id: m.serial, owner: p.ID, pos: pos, vel: vel}
		m.flights = append(m.flights, flight)
		h.broadcast(r, flight.event(false, false))
	}
	p.Peer.Send(Event{"type": "grenade-stock", "remaining": fragsPerLife - belt.spent})
	return true
}

func (f fragFlight) event(bounce, explode bool) Event {
	e := Event{"type": "grenade", "id": f.id, "pos": [3]float64{f.pos.X, f.pos.Y, f.pos.Z}}
	if explode {
		e["explode"] = true
	} else if bounce {
		e["bounce"] = true
	}
	return e
}

func (m *soloTDM) Tick(h *Hub, r *Room) {
	if len(m.flights) == 0 || !m.Active(r) {
		return
	}
	w := h.world(r)
	kept := m.flights[:0]
	for _, f := range m.flights {
		var bounced bool
		f.pos, f.vel, bounced = grenadeStep(w, f.pos, f.vel, Step)
		f.ticks++
		explode := f.ticks >= fragFuseTicks
		if f.ticks%2 == 0 || bounced || explode {
			h.broadcast(r, f.event(bounced, explode))
		}
		if !explode {
			kept = append(kept, f)
			continue
		}
		if owner := r.Players[f.owner]; owner != nil {
			m.blast(h, r, owner, f.pos)
		}
		if !m.Active(r) {
			break
		}
	}
	m.flights = kept
}

// Match native training's radial falloff, friendly immunity, reduced self
// damage and two exposure rays. Use the current room's collision grid.
func (m *soloTDM) blast(h *Hub, r *Room, owner *Player, point Vec) {
	w := h.world(r)
	origin := point.Add(Vec{Y: .35})
	for _, target := range r.Players {
		if !target.Alive || h.Now < target.ProtectedUntil || target != owner && m.Friendly(owner, target) {
			continue
		}
		body := target.Motion.Pos.Add(Vec{Y: 1})
		delta := body.Sub(origin)
		distance := math.Sqrt(delta.Dot(delta))
		if distance >= fragRadius {
			continue
		}
		amount := 170 * (1 - distance/fragRadius)
		if target == owner {
			amount *= .6
		}
		// A head peeking over cover is exposed even if the torso is hidden.
		for _, sample := range [...]Vec{body, target.Motion.combatEye()} {
			dir := sample.Sub(origin)
			length := math.Sqrt(dir.Dot(dir))
			if length > 1e-6 {
				dir = dir.Mul(1 / length)
				if w.Ray(origin, dir, length) < length {
					continue
				}
			}
			h.damage(r, target, owner, amount, false, "frag", sample, dir)
			if !m.Active(r) {
				return
			}
			break
		}
	}
}
