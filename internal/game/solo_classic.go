package game

import "math"

// Classic is a private training option on the solo TDM runtime. It never
// registers a multiplayer mode or adds entities to the team roster.
type classicTraining struct {
	TeamDeathmatch
	chargeTicks [2]int
	dogs        [2]*k9Unit
}

const (
	// Timings displayed by the original field-upgrade tile.
	k9ChargeTicks = 80 * TickRate
	k9Battery     = 40.
)

func (m *classicTraining) OnRoundStart(*Hub, *Room) {
	*m = classicTraining{}
}

func k9Event(action string, owner *Player) Event {
	return Event{"type": "k9", "action": action, "team": owner.Team, "owner": owner.ID}
}

func (m *classicTraining) HandleCommand(h *Hub, r *Room, p *Player, c Command) bool {
	if c.Type != "k9" && c.Type != "dive" {
		return false
	}
	if !m.Active(r) || !p.Alive || p.Bot || p.ID != r.Host || c.Round != 0 && c.Round != r.Round {
		return true
	}
	switch {
	case c.Type == "dive":
		h.world(r).dive(&p.Motion, p.Input)
	case m.dogs[p.Team] != nil:
		p.Peer.Send(k9Event("active", p))
	case m.chargeTicks[p.Team] < k9ChargeTicks:
		p.Peer.Send(k9Event("charging", p))
	default:
		m.deploy(h, r, p)
	}
	return true
}

func (m *classicTraining) Tick(h *Hub, r *Room) {
	host := r.Players[r.Host]
	if !m.Active(r) || host == nil {
		return
	}
	for team := range m.dogs {
		if m.dogs[team] == nil && m.chargeTicks[team] < k9ChargeTicks {
			m.chargeTicks[team]++
			if team == host.Team && m.chargeTicks[team] == k9ChargeTicks {
				h.broadcast(r, k9Event("ready", host))
			}
		}
	}
	if m.chargeTicks[1-host.Team] == k9ChargeTicks {
		var handler *Player
		for _, p := range r.Players {
			if p.Team != host.Team && p.Bot && p.Alive && (handler == nil || p.Score > handler.Score || p.Score == handler.Score && p.ID < handler.ID) {
				handler = p
			}
		}
		if handler != nil {
			m.deploy(h, r, handler)
		}
	}
	for team, dog := range m.dogs {
		if dog == nil {
			continue
		}
		if h.Now >= dog.expires || dog.actor.Motion.Pos.Y < -7 {
			h.broadcast(r, k9Event("depleted", dog.owner))
			m.dogs[team] = nil
			continue
		}
		dog.hunt(h, r)
		if !m.Active(r) {
			return // the winning strike ends combat immediately
		}
	}
}

// Only the worker receives this companion event immediately before its
// binary frame. No changes to the network snapshot layout or shot acks.
type k9Frame struct {
	ID        int     `json:"id"`
	Owner     uint32  `json:"owner"`
	Team      int     `json:"team"`
	X         float32 `json:"x"`
	Y         float32 `json:"y"`
	Z         float32 `json:"z"`
	Yaw       float32 `json:"yaw"`
	HP        float32 `json:"hp"`
	Battery   float32 `json:"battery"`
	Moving    bool    `json:"moving"`
	Attacking bool    `json:"attacking"`
}

func (m *classicTraining) frame(h *Hub, r *Room, p *Player) Event {
	dogs := make([]k9Frame, 0, len(m.dogs))
	if m.Active(r) {
		for team, dog := range m.dogs {
			if dog == nil {
				continue
			}
			body := &dog.actor.Motion
			dogs = append(dogs, k9Frame{
				ID: team + 1, Owner: dog.owner.ID, Team: team,
				X: float32(body.Pos.X), Y: float32(body.Pos.Y), Z: float32(body.Pos.Z), Yaw: float32(dog.actor.Yaw),
				HP: float32(dog.actor.HP), Battery: float32(clamp((dog.expires-h.Now)/k9Battery, 0, 1)),
				Moving: math.Hypot(body.Vel.X, body.Vel.Z) > .1, Attacking: dog.strikeAt > 0,
			})
		}
	}
	frame := Event{"type": "classic", "tick": h.TickID, "stance": p.Motion.posture.name(),
		"eye":      float32(p.Motion.combatEye().Y - p.Motion.Pos.Y),
		"k9Charge": float32(m.chargeTicks[p.Team]) / k9ChargeTicks, "k9": dogs}
	if p.Alive && p.Motion.posture == prone && !h.world(r).canRise(&p.Motion) {
		frame["riseBlocked"] = true
	}
	return frame
}
