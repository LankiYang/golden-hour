package game

import (
	"math"
	"slices"
)

const (
	fragID        = "frag"
	fragFuseTicks = 23 * TickRate / 10
	fragRadius    = 7.
)

var fragProjectile = projectileType{
	equipment: fragID, event: "grenade", fuseTicks: fragFuseTicks,
	step: grenadeStep, detonate: fragBlast,
}

func throwFrag(h *Hub, r *Room, p *Player, dir Vec) {
	pos, vel := grenadeLaunch(h.world(r), p.Motion.combatEye(), dir, p.Motion.Vel)
	p.interruptWeaponUntil(h.Now + .25)
	r.equipment.launch(h, r, p, &fragProjectile, pos, vel)
}

// Match native training's radial falloff, friendly immunity, reduced self
// damage and two exposure rays. Use the current room's collision grid.
func fragBlast(h *Hub, r *Room, owner *Player, point Vec) {
	w, mode := h.world(r), h.mode(r)
	// Lift the exposure rays clear of ground clutter only in open space.
	// Under a floor or beam, cast from the grenade itself to keep both
	// the shielding above it and the clear paths out from underneath.
	origin := point
	const lift = .35
	if w.Ray(point, Vec{Y: 1}, lift+.001) > lift {
		origin.Y += lift
	}

	// A kill can end TDM immediately. Resolve enemies in stable order, then
	// self damage, so a simultaneous lethal blast cannot flip the winner.
	targets := make([]uint32, 0, len(r.Players))
	for id, p := range r.Players {
		if p != owner && !mode.Friendly(owner, p) {
			targets = append(targets, id)
		}
	}
	slices.Sort(targets)
	for _, id := range append(targets, owner.ID) {
		target := r.Players[id]
		if !target.Alive || h.Now < target.ProtectedUntil {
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
			h.damage(r, target, owner, amount, false, fragID, sample, dir)
			if !mode.Active(r) {
				return
			}
			break
		}
	}
}
