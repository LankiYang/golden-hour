package game

import "math"

func patrolPoint(b WorldBounds, u float64) Vec {
	return Vec{(b.MinX+b.MaxX)/2 + math.Max(1.5, (b.MaxX-b.MinX)/2-4.5)*math.Sin(2*u), 0, (b.MinZ+b.MaxZ)/2 + math.Max(4, (b.MaxZ-b.MinZ)/2-4)*math.Sin(u)}
}

func openShaft(w *World, p Vec, ceiling float64) bool {
	for _, offset := range []Vec{{}, {X: .5}, {X: -.5}, {Z: .5}, {Z: -.5}} {
		a := p.Add(offset)
		if !w.visible(a, Vec{a.X, ceiling, a.Z}) {
			return false
		}
	}
	return true
}

func (c *cordonState) launch(w *World, p *Player, now float64) bool {
	origin := p.Motion.Pos.Add(Vec{Y: 1.2})
	b := w.Bounds
	f := &cordonFlight{Job: "scan", Started: now, owner: p.ID, Phase: "launch"}
	best := math.Inf(1)
	// Select the nearest point on the original figure-eight. Raise the route over scenery.
	level := 7.5
	for i := range 160 {
		u := 2 * math.Pi * float64(i) / 160
		v := patrolPoint(b, u)
		if d := flatDistance(v, origin); d < best {
			best = d
			f.u = u
		}
		w.each(v.X, v.Z, 2, func(box Collider) {
			if !box.NoRay && box.overlaps(v.X, v.Z, 1.5) {
				level = math.Max(level, box.Max[1]+1.5)
			}
		})
	}
	f.level = math.Min(level, 30)
	for _, radius := range []float64{.7, 1.4, 2.1, 0} {
		for i := range 8 {
			angle := p.Yaw + float64(i)*math.Pi/4
			col := origin.Add(Vec{-radius * math.Sin(angle), 0, -radius * math.Cos(angle)})
			if !w.visible(origin, col) || !openShaft(w, col, f.level+1) {
				continue
			}
			f.pos = col
			f.Target = [3]float64{col.X, col.Y, col.Z}
			c.flight = f
			c.scanUntil = 0
			return true
		}
	}
	return false
}

func (c *cordonState) fly(r *Room, now float64) {
	f := c.flight
	if f == nil || f.Job != "scan" {
		return
	}
	dest := f.pos
	speed := 8.
	switch f.Phase {
	case "launch":
		dest.Y = f.level
		if f.pos.Y >= f.level-.2 {
			f.Phase = "patrol"
			c.scanUntil = now + 25
		}
	case "patrol":
		b := r.Map.World.Bounds
		a := patrolPoint(b, f.u)
		if flatDistance(a, f.pos) < 1.2 {
			speed = 4.4
			f.u += Step * speed * .01 / math.Max(.02, flatDistance(a, patrolPoint(b, f.u+.01)))
		}
		dest = patrolPoint(b, f.u)
		dest.Y = f.level + .35*math.Sin(f.Age*.4)
		if now >= c.scanUntil {
			f.Phase = "return"
		}
	case "return":
		speed = 12
		dest = Vec{f.Target[0], f.level, f.Target[2]}
		if p := r.Players[f.owner]; p != nil && p.Alive {
			at := p.Motion.Pos.Add(Vec{Y: 1.3})
			if openShaft(r.Map.World, at, f.level+1) {
				dest.X, dest.Z = at.X, at.Z
			}
		}
		if flatDistance(dest, f.pos) < .4 {
			f.Phase = "descend"
		}
	case "descend":
		dest.Y = 1.3
		if f.pos.Y <= 1.5 {
			c.flight = nil
			return
		}
	}
	delta := dest.Sub(f.pos)
	f.pos = f.pos.Add(delta.Mul(math.Min(1, speed*Step/math.Max(.001, math.Sqrt(delta.Dot(delta))))))
	f.Position = [3]float64{f.pos.X, f.pos.Y, f.pos.Z}
}
