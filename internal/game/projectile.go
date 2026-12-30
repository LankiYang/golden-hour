package game

type projectileType struct {
	equipment, event string
	fuseTicks        int
	step             func(*World, Vec, Vec, float64) (Vec, Vec, bool)
	detonate         func(*Hub, *Room, *Player, Vec)
}

type projectile struct {
	spec      *projectileType
	id, owner uint32
	pos, vel  Vec
	ticks     int
}

func (e *roomEquipment) launch(h *Hub, r *Room, owner *Player, spec *projectileType, pos, vel Vec) {
	e.serial++
	f := projectile{spec: spec, id: e.serial, owner: owner.ID, pos: pos, vel: vel}
	e.flights = append(e.flights, f)
	h.broadcast(r, f.event(r.Round, false, false))
}

func (f projectile) event(round uint64, bounce, explode bool) Event {
	e := Event{"type": f.spec.event, "equipment": f.spec.equipment, "round": round, "id": f.id, "pos": [3]float64{f.pos.X, f.pos.Y, f.pos.Z}}
	if explode {
		e["explode"] = true
	} else if bounce {
		e["bounce"] = true
	}
	return e
}

func (e *roomEquipment) reset() {
	if e != nil {
		e.flights = e.flights[:0]
	}
}

func (e *roomEquipment) tick(h *Hub, r *Room) {
	if e == nil || len(e.flights) == 0 || !h.mode(r).Active(r) {
		return
	}
	w := h.world(r)
	kept := e.flights[:0]
	for _, f := range e.flights {
		var bounced bool
		f.pos, f.vel, bounced = f.spec.step(w, f.pos, f.vel, Step)
		f.ticks++
		explode := f.ticks >= f.spec.fuseTicks
		if f.ticks%2 == 0 || bounced || explode {
			h.broadcast(r, f.event(r.Round, bounced, explode))
		}
		if !explode {
			kept = append(kept, f)
			continue
		}
		if owner := r.Players[f.owner]; owner != nil {
			f.spec.detonate(h, r, owner, f.pos)
		}
		if !h.mode(r).Active(r) {
			e.reset()
			return
		}
	}
	e.flights = kept
}
