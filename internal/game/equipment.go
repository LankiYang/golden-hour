package game

import (
	"fmt"
	"maps"
	"slices"
)

// EquipmentGrant is a mode's server-authorized per-life allowance. The client
// never supplies stock, launch positions, fuse times or damage values.
type EquipmentGrant struct {
	ID      string `json:"id"`
	PerLife int    `json:"perLife"`
}

type equipmentType struct {
	cooldown   float64
	stockEvent string
	use        func(*Hub, *Room, *Player, Vec)
}

var equipmentTypes = map[string]equipmentType{
	fragID: {cooldown: .5, stockEvent: "grenade-stock", use: throwFrag},
}

func validateEquipment(grants []EquipmentGrant) error {
	seen := make(map[string]bool)
	for _, g := range grants {
		if _, ok := equipmentTypes[g.ID]; !ok || seen[g.ID] || g.PerLife <= 0 {
			return fmt.Errorf("invalid or duplicate equipment grant %q (%d per life)", g.ID, g.PerLife)
		}
		seen[g.ID] = true
	}
	return nil
}

// Player slots are allocated on first use and reset per life. Projectiles
// belong to the room so an elimination cannot recall a released item.
type equipmentUse struct {
	spent   int
	readyAt float64
}

type roomEquipment struct {
	grants  []EquipmentGrant
	flights []projectile
	serial  uint32
}

func newRoomEquipment(grants []EquipmentGrant) *roomEquipment {
	if len(grants) == 0 {
		return nil
	}
	return &roomEquipment{grants: grants}
}

func (e *roomEquipment) snapshot(state Event) Event {
	if e == nil {
		return state
	}
	if state == nil {
		state = Event{}
	} else {
		state = maps.Clone(state)
	}
	state["equipment"] = slices.Clone(e.grants)
	for _, grant := range e.grants {
		if grant.ID == fragID {
			state["grenadesPerLife"] = grant.PerLife // Older training clients.
		}
	}
	return state
}

func (e *roomEquipment) handle(h *Hub, r *Room, p *Player, c Command) bool {
	if e == nil {
		return false
	}
	id := c.Equipment
	switch c.Type {
	case "use-equipment":
	case "throw-grenade": // Older training clients.
		id = fragID
	default:
		return false
	}
	for i, grant := range e.grants {
		if grant.ID != id {
			continue
		}
		if !h.mode(r).Active(r) || !p.Alive || p.Bot || c.Round != r.Round {
			return true
		}
		if p.equipment == nil {
			p.equipment = make([]equipmentUse, len(e.grants))
		}
		slot, spec := &p.equipment[i], equipmentTypes[id]
		if slot.spent < grant.PerLife && h.Now >= slot.readyAt && finite(c.Yaw) && finite(c.Pitch) {
			slot.spent++
			slot.readyAt = h.Now + spec.cooldown
			p.ProtectedUntil = h.Now
			spec.use(h, r, p, newAimFrame(c.Yaw, clamp(c.Pitch, -1.5, 1.5)).forward)
		}
		p.Peer.Send(Event{"type": spec.stockEvent, "equipment": id, "round": r.Round, "remaining": grant.PerLife - slot.spent})
		return true
	}
	return false
}
