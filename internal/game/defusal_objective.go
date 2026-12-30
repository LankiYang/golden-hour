package game

import (
	"math"
	"sort"
)

// Prefer connected humans and rotate the assignment within the attacking team.
func (d *defusal) issue(r *Room) {
	var humans, bots []uint32
	d.startScores = make(map[uint32]int)
	d.clutch = [2]uint32{}
	d.mvp, d.clutchWinner = 0, 0
	d.carrier, d.dropped = 0, false
	for _, p := range r.Players {
		d.startScores[p.ID] = p.Score
		if p.Team != 0 || !p.Alive {
			continue
		}
		if p.Bot {
			bots = append(bots, p.ID)
		} else if p.Peer != nil {
			humans = append(humans, p.ID)
		}
	}
	if len(humans) == 0 {
		humans = bots
	}
	if len(humans) == 0 {
		return
	}
	sort.Slice(humans, func(i, j int) bool { return humans[i] < humans[j] })
	d.carrier = humans[(d.matchRound-1)%len(humans)]
	d.lastGround = r.Players[d.carrier].Motion.Pos
}

func (d *defusal) cancel() {
	d.action, d.actionPlayer, d.actionAt = "", 0, 0
	if !d.planted {
		d.site = ""
	}
}
func (d *defusal) release(p *Player) bool {
	if d.resolved {
		return false
	}
	changed := d.actionPlayer == p.ID
	if changed {
		d.cancel()
	}
	if d.carrier != p.ID {
		return changed
	}
	if p.Motion.Ground {
		d.lastGround = p.Motion.Pos
	}
	d.carrier, d.dropped, d.bombPos = 0, true, d.lastGround
	return true
}
func (d *defusal) updateCarrier(h *Hub, r *Room) {
	if d.planted {
		return
	}
	if d.carrier != 0 {
		p := r.Players[d.carrier]
		if p != nil && p.Alive && (p.Bot || p.Peer != nil) && p.Team == 0 {
			if p.Motion.Ground {
				d.lastGround = p.Motion.Pos
			}
			return
		}
		d.cancel()
		d.carrier, d.dropped, d.bombPos = 0, true, d.lastGround
		h.broadcastRoom(r)
	}
	if !d.dropped {
		return
	}
	var best *Player
	dist := math.Inf(1)
	for _, p := range r.Players {
		if p.Team != 0 || !p.Alive || !p.Motion.Ground || (!p.Bot && p.Peer == nil) {
			continue
		}
		delta := p.Motion.Pos.Sub(d.bombPos)
		n := delta.Dot(delta)
		if n > 1.4*1.4 || !h.world(r).visible(p.Motion.Pos.Add(Vec{Y: .55}), d.bombPos.Add(Vec{Y: .18})) {
			continue
		}
		if best == nil || best.Bot && !p.Bot || best.Bot == p.Bot && (n < dist || n == dist && p.ID < best.ID) {
			best, dist = p, n
		}
	}
	if best != nil {
		d.carrier, d.dropped, d.lastGround = best.ID, false, best.Motion.Pos
		d.bombPos = Vec{}
		h.broadcastRoom(r)
	}
}
func (d *defusal) OnElimination(h *Hub, r *Room, victim, killer *Player, head bool, weapon string) {
	if d.release(victim) {
		h.broadcastRoom(r)
	}
}
func (d *defusal) award(r *Room, winner int) {
	best := 0
	for _, p := range r.Players {
		if p.Team != winner {
			continue
		}
		if p.ID == d.clutch[winner] && p.Alive {
			p.Score += 100
			d.clutchWinner = p.ID
		}
		score := p.Score - d.startScores[p.ID]
		if score > best || score > 0 && score == best && p.ID < d.mvp {
			best, d.mvp = score, p.ID
		}
	}
}

// Only disclose private objectives to their own side. Public summaries never
// contain an in-progress interaction, carrier or dropped objective location.
func (d *defusal) teamState(r *Room, team int) Event {
	s := d.Snapshot(r)
	if !d.resolved && team == 0 && !d.planted {
		s["carrier"], s["dropped"] = d.carrier, d.dropped
		if d.dropped {
			s["dropPos"] = d.bombPos
		}
	}
	if d.action != "" && (d.action == "plant" && team == 0 || d.action == "defuse" && team == 1) {
		s["action"], s["actionPlayer"], s["actionRemaining"] = d.action, d.actionPlayer, math.Max(0, d.actionAt-d.now)
	}
	return s
}
func (h *Hub) roomForTeam(r *Room, team int) Event {
	e := h.roomEvent(r)
	if d, ok := r.Mode.(*defusal); ok {
		e["modeState"] = r.equipment.snapshot(d.teamState(r, team))
	}
	return e
}
