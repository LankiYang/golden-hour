package game

import "math"

const grenadeRadius = .05

// Match the native throw's view clearance and hand offset. The second sweep
// starts at hand height and sees physical fences even when bullets ignore them.
func grenadeLaunch(w *World, origin, dir, velocity Vec) (pos, vel Vec) {
	reach := clamp(w.Ray(origin, dir, .62)-.15, .03, .45)
	origin.Y -= .12
	travel := dir.Mul(reach)
	fraction, normal := grenadeSweep(w, origin, travel)
	pos = origin.Add(travel.Mul(fraction)).Add(normal.Mul(.001))
	vel = velocity.Add(dir.Mul(15.5))
	vel.Y += 3.4
	return
}

// Sweep the centre against radius-expanded boxes. The bullet ray skips NoRay
// and cannot return a contact normal. Use the room's grid directly so a thin
// fence still blocks a fast throw without scanning the whole map.
func grenadeSweep(w *World, pos, travel Vec) (fraction float64, normal Vec) {
	fraction = 1
	mid := pos.Add(travel.Mul(.5))
	extent := .5*math.Max(math.Abs(travel.X), math.Abs(travel.Z)) + grenadeRadius
	y0, y1 := min(pos.Y, pos.Y+travel.Y)-grenadeRadius, max(pos.Y, pos.Y+travel.Y)+grenadeRadius
	w.each(mid.X, mid.Z, extent, func(c Collider) {
		if c.NoMove || c.Min[1] > y1 || c.Max[1] < y0 {
			return
		}
		x, z := c.local(pos.X, pos.Z)
		cs, sn := 1., 0.
		if c.Yaw != 0 {
			cs, sn = c.axes()
		}
		start := [3]float64{x, pos.Y, z}
		delta := [3]float64{travel.X*cs - travel.Z*sn, travel.Y, travel.X*sn + travel.Z*cs}
		near, far, face := -1e-8, fraction, -1
		for axis, d := range delta {
			lo, hi := c.Min[axis]-grenadeRadius, c.Max[axis]+grenadeRadius
			if math.Abs(d) < 1e-12 {
				if start[axis] <= lo || start[axis] >= hi {
					return
				}
				continue
			}
			a, b := (lo-start[axis])/d, (hi-start[axis])/d
			if a > b {
				a, b = b, a
			}
			if a > near {
				near, face = a, axis
			}
			far = min(far, b)
			if near > far {
				return
			}
		}
		// A departure from a touching face has no entry in this segment.
		if face < 0 || far < 0 {
			return
		}
		fraction = max(0, near)
		sign := math.Copysign(1, -delta[face])
		switch face {
		case 0:
			normal = Vec{X: cs * sign, Z: -sn * sign}
		case 1:
			normal = Vec{Y: sign}
		case 2:
			normal = Vec{X: sn * sign, Z: cs * sign}
		}
	})
	return
}

// Use the native flight clock (two substeps per room tick). A contact can
// redirect the remaining motion into a second surface, e.g. a wall and floor.
// Bound that work and only report impacts above the native audio threshold.
func grenadeStep(w *World, pos, vel Vec, dt float64) (nextPos, nextVel Vec, bounced bool) {
	for dt > 1e-10 {
		h := min(dt, 1./120)
		dt -= h
		vel = vel.Mul(1 - .12*h)
		vel.Y -= 9.81 * h
		for contact := 0; contact < 3 && h > 1e-10; contact++ {
			travel := vel.Mul(h)
			fraction, normal := grenadeSweep(w, pos, travel)
			pos = pos.Add(travel.Mul(fraction))
			if normal == (Vec{}) {
				break
			}
			pos = pos.Add(normal.Mul(.00001))
			impact := -vel.Dot(normal)
			bounced = bounced || impact > 1.2
			if impact < .25 {
				// Bleed off sliding speed without re-launching at rest.
				vel = vel.Add(normal.Mul(impact)).Mul(.88)
				if vel.Dot(vel) < .01 {
					return pos, Vec{}, bounced
				}
			} else {
				vel = vel.Add(normal.Mul(1.42 * impact)).Mul(.72)
			}
			h *= 1 - fraction
		}
	}
	return pos, vel, bounced
}
