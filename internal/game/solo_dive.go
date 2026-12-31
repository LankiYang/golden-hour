package game

import "math"

// Only classicTraining can put a body in one of these postures. Keeping the
// posture on Motion resets it on every spawn, including a round restart.
type classicPosture uint8

const (
	standing classicPosture = iota
	diving
	bellySlide
	prone
	proneHeight = .67
)

func (s classicPosture) inDive() bool { return s == diving || s == bellySlide }

func (s classicPosture) name() string {
	return [...]string{"stand", "dive", "bellyslide", "prone"}[s]
}

// A crouch is enough to get up from prone. Keep the HUD and movement on
// the same clearance check, including rotated cover and breakable panes.
func (w *World) canRise(m *Motion) bool { return !w.blocked(m.Pos, 1.2) }

func (w *World) rise(m *Motion) bool {
	if !w.canRise(m) {
		return false
	}
	m.posture, m.Crouch = standing, w.blocked(m.Pos, 1.8)
	return true
}

func (w *World) dive(m *Motion, in Input) {
	if m.posture == prone {
		w.rise(m)
		return
	}
	if m.posture != standing || !m.Ground || m.Sliding || m.SlideCooldown > 0 {
		return
	}
	m.Crouch, m.JumpHeld = true, in.Buttons&ButtonJump != 0
	m.Vel = Vec{}
	length := math.Hypot(in.Forward, in.Right)
	if length < .1 {
		m.posture = prone
		return
	}
	// Commit to the movement direction, leaving look and aim independent.
	aim := newAimFrame(in.Yaw, 0)
	m.Vel = aim.forward.Mul(in.Forward).Add(aim.right.Mul(in.Right)).Mul(8.8 / length)
	m.Vel.Y = 6.9
	m.posture, m.Ground = diving, false
}

// The launch is ballistic. On contact, friction slows the belly slide to a
// crawl. Sprint/jump can get up from prone only with sufficient headroom.
func (w *World) moveLow(m *Motion, in Input, mobility, adsMove float64) bool {
	jump := in.Buttons&ButtonJump != 0
	if m.posture == prone {
		length := math.Hypot(in.Forward, in.Right)
		if (jump && !m.JumpHeld || in.Buttons&ButtonSprint != 0 && length > .1) && w.rise(m) {
			return false
		}
		speed := 1.25 * mobility / math.Max(1, length)
		if in.Buttons&ButtonADS != 0 {
			speed *= .65 * adsMove
		}
		s, c := math.Sincos(in.Yaw)
		m.Vel.X = (c*in.Right - s*in.Forward) * speed
		m.Vel.Z = (-s*in.Right - c*in.Forward) * speed
	} else if m.posture == bellySlide {
		m.Vel.X *= math.Exp(-6 * Step)
		m.Vel.Z *= math.Exp(-6 * Step)
		if math.Hypot(m.Vel.X, m.Vel.Z) < 1.3 {
			m.posture = prone
		}
	}
	m.JumpHeld = jump
	m.Vel.Y -= 22 * Step
	w.moveBody(m, proneHeight)
	if m.posture == diving && m.Ground {
		m.posture = bellySlide
	}
	return true
}
