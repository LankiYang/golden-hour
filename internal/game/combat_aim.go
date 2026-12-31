package game

import "math"

// Hitscan and melee share the player's eye, including when a slide clears Crouch.
func (m *Motion) combatEye() Vec {
	height := 1.62
	if m.posture != standing {
		height = proneHeight - .17
	} else if m.Sliding {
		height = .72
	} else if m.Crouch {
		height = 1.04
	}
	return m.Pos.Add(Vec{Y: height})
}

// Build the firing plane once per trigger. Deriving the axes directly from
// yaw keeps the pattern perpendicular to the barrel even at steep pitch.
type aimFrame struct {
	forward, right, up Vec
}

func newAimFrame(yaw, pitch float64) aimFrame {
	sy, cy := math.Sincos(yaw)
	sp, cp := math.Sincos(pitch)
	return aimFrame{
		forward: Vec{-sy * cp, sp, -cy * cp},
		right:   Vec{cy, 0, -sy},
		up:      Vec{sy * sp, cp, cy * sp},
	}
}

func (f aimFrame) pellet(index, count int, spread float64, sample func() float64) Vec {
	if spread <= 0 {
		return f.forward
	}
	var angle, radius float64
	if sample == nil {
		// Golden-angle sequence, equal area per pellet.
		angle = float64(index) * 2.399963
		radius = spread * math.Sqrt(float64(index+1)/float64(count))
	} else {
		angle = sample() * 2 * math.Pi
		radius = spread * math.Sqrt(sample())
	}
	s, c := math.Sincos(angle)
	d := f.forward.Add(f.right.Mul(c * radius)).Add(f.up.Mul(s * radius))
	return d.Mul(1 / math.Sqrt(d.Dot(d)))
}
