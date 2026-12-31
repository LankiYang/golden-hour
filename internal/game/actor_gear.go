package game

import (
	"cmp"
	"slices"
)

// Viewing other actors is negotiated per connection. An actor's own visible
// weapon belongs to the seat, even when its client doesn't request this feed.
type actorGearState struct {
	enabled bool
	sent    *actorGearFrame
	visible actorGearRow
}

type actorGearFrame struct {
	round uint64
	rows  []actorGearRow
	event Event
}

// Only the current snapshot cycle needs the previous baseline. Never link
// saved frames together through either a room or a slow recipient.
type actorGearBatch struct {
	current, previous *actorGearFrame
	patch             Event
}

type actorGearRow struct {
	ID     uint32         `json:"id"`
	Weapon string         `json:"weapon"`
	Deaths int            `json:"deaths"`
	Build  actorGearBuild `json:"build"`
}

// The public view omits each weapon's defaults. Keep the loadout and welcome
// wire format unchanged, including slots whose stock selection is nonempty.
type actorGearBuild struct {
	Optic       string `json:"optic,omitempty"`
	Muzzle      string `json:"muzzle,omitempty"`
	Underbarrel string `json:"underbarrel,omitempty"`
	Magazine    string `json:"magazine,omitempty"`
	Stock       string `json:"stock,omitempty"`
}

var stockGear = func() (stock [numWeapons]WeaponBuild) {
	for i, w := range weaponCatalog {
		stock[i] = buildChoices[w.id].normalize(WeaponBuild{})
	}
	return stock
}()

func nonStockPart(id, stock string) string {
	if id == stock {
		return ""
	}
	return id
}

func (p *Player) visibleActorGear() actorGearRow {
	if p.Bot || p.Peer == nil || !p.Alive || p.waitingNext {
		return actorGearRow{}
	}
	// Join and loadout application already own normalization. Read only the
	// wielded slot, never the next life or either holstered build channel.
	w := weaponCatalog[p.Weapon]
	var b WeaponBuild
	switch w.buildField {
	case "m200Build":
		b = WeaponBuild(p.M200Build)
	case "rpkBuild":
		b = WeaponBuild(p.RPKBuild)
	case "weaponBuilds":
		b = p.WeaponBuilds[w.id]
	}
	stock := stockGear[p.Weapon]
	parts := actorGearBuild{
		Optic:       nonStockPart(b.Optic, stock.Optic),
		Muzzle:      nonStockPart(b.Muzzle, stock.Muzzle),
		Underbarrel: nonStockPart(b.Underbarrel, stock.Underbarrel),
		Magazine:    nonStockPart(b.Magazine, stock.Magazine),
		Stock:       nonStockPart(b.Stock, stock.Stock),
	}
	if parts == (actorGearBuild{}) {
		return actorGearRow{}
	}
	return actorGearRow{ID: p.ID, Weapon: w.id, Deaths: p.Deaths, Build: parts}
}

// Called once at the first opted-in receiver of a snapshot. Comparing the
// public rows also coalesces changes between snapshots. A seat that left
// cannot report its own removal, so compare the visible count as well.
func (r *Room) currentActorGear() actorGearBatch {
	changed := r.gear == nil || r.gear.round != r.Round
	count := 0
	for _, p := range r.Players {
		row := p.visibleActorGear()
		if row != p.gear.visible {
			p.gear.visible, changed = row, true
		}
		if row.ID != 0 {
			count++
		}
	}
	if !changed && count == len(r.gear.rows) {
		return actorGearBatch{current: r.gear}
	}

	// Transports may still be serializing the previous frame. Publish a
	// fresh slice of values for all viewers, including [] for the last removal.
	rows := make([]actorGearRow, 0, count)
	for _, p := range r.Players {
		if p.gear.visible.ID != 0 {
			rows = append(rows, p.gear.visible)
		}
	}
	slices.SortFunc(rows, func(a, b actorGearRow) int { return cmp.Compare(a.ID, b.ID) })
	previous := r.gear
	r.gear = &actorGearFrame{round: r.Round, rows: rows, event: Event{
		"type": "actor-gear", "room": r.ID, "round": r.Round, "actors": rows,
	}}
	batch := actorGearBatch{current: r.gear}
	if previous != nil && previous.round == r.Round && len(rows) >= 2 {
		if id, change := singleActorGearChange(previous.rows, rows); id != 0 {
			batch.previous = previous
			batch.patch = Event{"type": "actor-gear", "room": r.ID, "round": r.Round, "seat": id, "actors": change}
		}
	}
	return batch
}

// Strip matching ends of the sorted lists. Replacing a departing player
// with a different ID is two changes, even when both lists have equal size.
func singleActorGearChange(before, after []actorGearRow) (uint32, []actorGearRow) {
	for len(before) > 0 && len(after) > 0 && before[0] == after[0] {
		before, after = before[1:], after[1:]
	}
	for len(before) > 0 && len(after) > 0 && before[len(before)-1] == after[len(after)-1] {
		before, after = before[:len(before)-1], after[:len(after)-1]
	}
	switch {
	case len(before) == 1 && len(after) == 0:
		return before[0].ID, []actorGearRow{}
	case len(after) == 1 && (len(before) == 0 || len(before) == 1 && before[0].ID == after[0].ID):
		return after[0].ID, after[:1:1]
	}
	return 0, nil
}

func (p *Player) sendActorGear(batch actorGearBatch) {
	frame, sent := batch.current, p.gear.sent
	if sent == frame || len(frame.rows) == 0 && (sent == nil || len(sent.rows) == 0) {
		return
	}
	event := frame.event
	if sent != nil && sent == batch.previous {
		event = batch.patch
	}
	if p.Peer.Send(event) {
		p.gear.sent = frame
	}
}
