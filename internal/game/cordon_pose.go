package game

import "math"

// See tools/map-source/cordon-poses.mjs for the order of the sampled joints.
type cordonPoses [3][16][16]Vec

func (poses *cordonPoses) contact(actor *zombieActor, time float64, pos, origin, direction Vec, limit float64) (float64, string) {
	sample := 0
	if actor.attackAt > time {
		sample = int(clamp(math.Round((time-actor.attackEnds+.7)*10), 0, 15))
	}
	joints := poses[actor.kind][sample]
	sin, cos := math.Sincos(actor.yaw + math.Pi)
	for i, j := range joints {
		joints[i] = pos.Add(Vec{cos*j.X + sin*j.Z, j.Y, cos*j.Z - sin*j.X})
	}
	scale := [3]float64{1, .92, 1.25}[actor.kind]
	zone := ""
	test := func(a, b Vec, r float64, part string) {
		ab, ao := b.Sub(a), origin.Sub(a)
		along, offset := direction.Dot(ab), direction.Dot(ao)
		divisor := ab.Dot(ab) - along*along
		f := 0.
		if divisor > 1e-9 {
			f = clamp((ab.Dot(ao)-along*offset)/divisor, 0, 1)
		}
		t := along*f - offset
		if t < 0 {
			return
		}
		delta := ab.Mul(f).Sub(ao).Sub(direction.Mul(t))
		inside := r*r*scale*scale - delta.Dot(delta)
		if inside < 0 {
			return
		}
		if d := math.Max(0, t-math.Sqrt(inside)); d < limit {
			limit, zone = d, part
		}
	}
	axis := joints[3].Sub(joints[2])
	test(joints[3], joints[3].Add(axis.Mul(.105*scale/math.Max(.001, math.Sqrt(axis.Dot(axis))))), .118, "head")
	test(joints[0], joints[1], .175, "torso")
	test(joints[1], joints[2], .16, "torso")
	for _, i := range [2]int{4, 7} {
		test(joints[i], joints[i+1], .062, "arm")
		test(joints[i+1], joints[i+2], .055, "arm")
		test(joints[i+6], joints[i+7], .088, "leg")
		test(joints[i+7], joints[i+8], .066, "leg")
	}
	return limit, zone
}
