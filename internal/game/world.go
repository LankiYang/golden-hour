package game

import (
	"encoding/json"
	"math"

	"github.com/LankiYang/golden-hour/assets"
)

const TickRate = 60
const Step = 1.0 / TickRate

type Vec struct{ X, Y, Z float64 }

func (a Vec) Add(b Vec) Vec         { return Vec{a.X + b.X, a.Y + b.Y, a.Z + b.Z} }
func (a Vec) Sub(b Vec) Vec         { return Vec{a.X - b.X, a.Y - b.Y, a.Z - b.Z} }
func (a Vec) Mul(n float64) Vec     { return Vec{a.X * n, a.Y * n, a.Z * n} }
func (a Vec) Dot(b Vec) float64     { return a.X*b.X + a.Y*b.Y + a.Z*b.Z }
func clamp(x, a, b float64) float64 { return math.Max(a, math.Min(b, x)) }
func finite(x float64) bool         { return !math.IsNaN(x) && !math.IsInf(x, 0) }

type Collider struct {
	Min    [3]float64 `json:"min"`
	Max    [3]float64 `json:"max"`
	NoMove bool       `json:"noMove"`
	NoRay  bool       `json:"noRay"`
	Ladder bool       `json:"ladder,omitempty"`
	// Yaw (radians, three.js rotation.y) turns the box about its XZ centre.
	// Min/Max stay in the box's own frame, so rotated walls, floors and
	// vehicles collide exactly instead of being approximated by stair-stepped
	// axis-aligned boxes.
	Yaw      float64 `json:"yaw,omitempty"`
	pane     *glassPane
	rotation *boxRotation
}

// Only rotated colliders need a transform. Raw colliders in import tools
// and tests may not have been through World.Build yet.
type boxRotation struct{ yaw, cos, sin float64 }

func (c Collider) axes() (float64, float64) {
	if a := c.rotation; a != nil && a.yaw == c.Yaw {
		return a.cos, a.sin
	}
	return math.Cos(c.Yaw), math.Sin(c.Yaw)
}

// worldBounds returns the axis-aligned XZ envelope used by the broadphase grid.
func (c Collider) worldBounds() (x0, x1, z0, z1 float64) {
	if c.Yaw == 0 {
		return c.Min[0], c.Max[0], c.Min[2], c.Max[2]
	}
	cs, sn := math.Abs(math.Cos(c.Yaw)), math.Abs(math.Sin(c.Yaw))
	hx, hz := (c.Max[0]-c.Min[0])/2, (c.Max[2]-c.Min[2])/2
	cx, cz := (c.Min[0]+c.Max[0])/2, (c.Min[2]+c.Max[2])/2
	ex, ez := cs*hx+sn*hz, sn*hx+cs*hz
	return cx - ex, cx + ex, cz - ez, cz + ez
}

// local maps a world XZ point into the box frame, whose origin is the box
// centre for rotated boxes (identity when Yaw is zero).
func (c Collider) local(x, z float64) (float64, float64) {
	if c.Yaw == 0 {
		return x, z
	}
	cs, sn := c.axes()
	cx, cz := (c.Min[0]+c.Max[0])/2, (c.Min[2]+c.Max[2])/2
	dx, dz := x-cx, z-cz
	return cx + dx*cs - dz*sn, cz + dx*sn + dz*cs
}

// overlaps reports whether a square footprint of half-width r at (x, z)
// touches the box, using the same tolerances as the axis-aligned test.
func (c Collider) overlaps(x, z, r float64) bool {
	lx, lz := c.local(x, z)
	return lx+r > c.Min[0]+.001 && lx-r < c.Max[0]-.001 && lz+r > c.Min[2]+.001 && lz-r < c.Max[2]-.001
}

type NavNode struct {
	Pos   [3]float64 `json:"pos"`
	Links []int      `json:"links"`
}

type WorldBounds struct {
	MinX float64 `json:"minX"`
	MaxX float64 `json:"maxX"`
	MinZ float64 `json:"minZ"`
	MaxZ float64 `json:"maxZ"`
}

func (n NavNode) Vec() Vec { return Vec{n.Pos[0], n.Pos[1], n.Pos[2]} }

type World struct {
	stands         []Collider
	ladders        []Collider
	revision       uint64 // invalidates room-local query buffers on rebuild
	requireSupport bool
	Nodes          []NavNode         `json:"nodes"`
	Colliders      []Collider        `json:"colliders"`
	Bounds         WorldBounds       `json:"bounds,omitempty"`
	Glass          []GlassDefinition `json:"glass,omitempty"`
	glass          *glassWorld
	grid           map[[2]int][]int
	seen           []uint32
	queryID        uint32
	routes         routeSearch
	navOrder       []int
}

// Queries reuse scratch stamps. Each live room owns these buffers;
// callbacks passed to each must not issue a nested World query.

// Legacy helpers and tests must select the same version as the catalog.
func registeredMapJSON(id, file string) []byte {
	registry, err := readRegistry(assets.Maps)
	if err != nil {
		panic(err)
	}
	if id == "" {
		id = registry.DefaultMap
	}
	for _, ref := range registry.Maps {
		if ref.ID == id && catalogID.MatchString(id) && catalogVersion.MatchString(ref.Version) {
			data, err := assets.Maps.ReadFile("maps/" + id + "/" + ref.Version + "/" + file)
			if err != nil {
				panic(err)
			}
			return data
		}
	}
	panic("missing bundled map: " + id)
}

func Hotel() *World {
	data := registeredMapJSON("hotel", "world.json")
	w := new(World)
	if err := json.Unmarshal(data, w); err != nil {
		panic(err)
	}
	w.Build()
	return w
}
func (w *World) defaultBounds() {
	if w.Bounds.MinX == 0 && w.Bounds.MaxX == 0 && w.Bounds.MinZ == 0 && w.Bounds.MaxZ == 0 {
		w.Bounds = WorldBounds{MinX: -31, MaxX: 31, MinZ: -24, MaxZ: 25}
	}
}
func (w *World) Build() {
	w.revision++
	w.defaultBounds()
	w.indexNavigation()
	w.buildGrid()
}

func (w *World) buildGrid() {
	w.grid = make(map[[2]int][]int)
	w.ladders = nil
	for i, c := range w.Colliders {
		w.Colliders[i].rotation = nil
		if c.Ladder && !c.NoMove && c.Yaw == 0 {
			w.ladders = append(w.ladders, c)
		}
		if c.Yaw != 0 {
			cs, sn := c.axes()
			w.Colliders[i].rotation = &boxRotation{c.Yaw, cs, sn}
		}
		x0, x1, z0, z1 := c.worldBounds()
		for x := int(math.Floor(x0 / 4)); x <= int(math.Floor(x1/4)); x++ {
			for z := int(math.Floor(z0 / 4)); z <= int(math.Floor(z1/4)); z++ {
				k := [2]int{x, z}
				w.grid[k] = append(w.grid[k], i)
			}
		}
	}
	w.seen = make([]uint32, len(w.Colliders))
	w.queryID = 0
	w.routes = routeSearch{}
}
func (w *World) each(x, z, r float64, fn func(Collider)) {
	w.queryID++
	if w.queryID == 0 {
		clear(w.seen)
		w.queryID = 1
	}
	for i := int(math.Floor((x - r) / 4)); i <= int(math.Floor((x+r)/4)); i++ {
		for j := int(math.Floor((z - r) / 4)); j <= int(math.Floor((z+r)/4)); j++ {
			for _, n := range w.grid[[2]int{i, j}] {
				if w.seen[n] != w.queryID && (w.Colliders[n].pane == nil || !w.Colliders[n].pane.broken) {
					w.seen[n] = w.queryID
					fn(w.Colliders[n])
				}
			}
		}
	}
}
func (w *World) blocked(p Vec, h float64) bool {
	return w.blocker(p, h, nil)
}
func (w *World) blocker(p Vec, h float64, wall *Collider) bool {
	hit := false
	w.each(p.X, p.Z, .33, func(c Collider) {
		if !c.NoMove && (c.pane == nil || !c.pane.broken) && c.overlaps(p.X, p.Z, .32) && p.Y+h > c.Min[1]+.002 && p.Y < c.Max[1]-.002 {
			if !hit && wall != nil && c.Yaw != 0 {
				*wall = c
			}
			hit = true
		}
	})
	return hit
}

// An airborne player may cross a ledge only if there is a landing below.
// Test each horizontal axis separately so movement slides along the edge.
func (w *World) hasLanding(p Vec) bool {
	found := false
	w.each(p.X, p.Z, .33, func(c Collider) {
		if !found && !c.NoMove && c.Max[1] <= p.Y+.002 && c.overlaps(p.X, p.Z, .32) {
			found = true
		}
	})
	return found
}

// Climb only from the broad face of an upright ladder, with the actor
// centred between the rails. The reach includes one sprint tick and the
// slight gap above the lower landing on Crash. Mirror canClimb in simulation.js.
func (w *World) canClimb(p Vec, yaw float64) bool {
	for i := range w.ladders {
		c := &w.ladders[i]
		if p.Y+1.9 < c.Min[1] || p.Y >= c.Max[1] {
			continue
		}
		axis, side := 0, 2
		depth, across, forward := p.X, p.Z, -math.Sin(yaw)
		if c.Max[0]-c.Min[0] > c.Max[2]-c.Min[2] {
			axis, side, depth, across, forward = 2, 0, p.Z, p.X, -math.Cos(yaw)
		}
		if across < c.Min[side] || across > c.Max[side] || math.Abs(forward) < .75 {
			continue
		}
		gap := c.Min[axis] - depth
		if forward < 0 {
			gap = depth - c.Max[axis]
		}
		if gap >= .318 && gap <= .46 {
			return true
		}
	}
	return false
}

type Motion struct {
	Pos, Vel                       Vec
	SlideDir                       Vec
	Ground, Crouch, JumpHeld       bool
	CrouchHeld, SlideHeld, Sliding bool
	SlideTime, SlideCooldown       float64
}
type Input struct {
	Type    string  `json:"type"`
	Seq     uint32  `json:"seq"`
	Forward float64 `json:"forward"`
	Right   float64 `json:"right"`
	Yaw     float64 `json:"yaw"`
	Pitch   float64 `json:"pitch"`
	Buttons uint8   `json:"buttons"`
}

const (
	ButtonJump   = 1
	ButtonSprint = 2
	ButtonCrouch = 4
	ButtonADS    = 8
	ButtonSlide  = 16
)

// Move is fixed-step and takes intent only. Clients never submit positions.
func (w *World) Move(m *Motion, in Input) {
	w.moveWithSpeed(m, in, 1, 1)
}

func (w *World) moveWithSpeed(m *Motion, in Input, mobility, adsMove float64) {
	crouch := in.Buttons&ButtonCrouch != 0
	slideInput := in.Buttons&ButtonSlide != 0
	slidePressed := slideInput && !m.SlideHeld || crouch && !m.CrouchHeld
	m.SlideHeld = slideInput
	m.CrouchHeld = crouch
	m.SlideCooldown = math.Max(0, m.SlideCooldown-Step)
	wasCrouched := m.Crouch
	preSlideSpeed := math.Hypot(m.Vel.X, m.Vel.Z)
	wantsSprint := in.Buttons&ButtonSprint != 0 && in.Buttons&ButtonADS == 0 && math.Hypot(in.Forward, in.Right) > .01
	if (slidePressed || slideInput) && wantsSprint && !m.Sliding && !wasCrouched && m.Ground && preSlideSpeed > 5.2 && m.SlideCooldown <= 0 {
		m.Sliding = true
		m.SlideTime = 0
		m.Crouch = false
		m.SlideDir = Vec{X: m.Vel.X / preSlideSpeed, Z: m.Vel.Z / preSlideSpeed}
		speed := clamp(preSlideSpeed*1.3, 8.6, 11)
		m.Vel.X, m.Vel.Z = m.SlideDir.X*speed, m.SlideDir.Z*speed
	}
	sliding := m.Sliding
	h := 1.8
	if sliding {
		m.Crouch = false
		h = .95
		m.SlideTime += Step
		speed := math.Hypot(m.Vel.X, m.Vel.Z)
		speed = math.Max(0, speed*math.Exp(-.75*Step)-(1.2+m.SlideTime*3.2)*Step)
		m.Vel.X, m.Vel.Z = m.SlideDir.X*speed, m.SlideDir.Z*speed
	} else {
		waitingForSlideSpeed := slideInput && wantsSprint && !wasCrouched
		if crouch && !waitingForSlideSpeed {
			m.Crouch = true
		} else if !w.blocked(m.Pos, 1.8) {
			m.Crouch = false
		}
		if m.Crouch {
			h = 1.2
		}
		speed := 4.6
		if wantsSprint && !m.Crouch {
			speed = 7.5
		}
		if m.Crouch {
			speed = 2.7
		}
		if in.Buttons&ButtonADS != 0 {
			speed *= .65 * adsMove
		}
		speed *= mobility
		f, r := in.Forward, in.Right
		if length := math.Hypot(f, r); length > 1 {
			f /= length
			r /= length
		}
		sy, cy := math.Sin(in.Yaw), math.Cos(in.Yaw)
		tx, tz := (-sy*f+cy*r)*speed, (-cy*f-sy*r)*speed
		ax, az := tx-m.Vel.X, tz-m.Vel.Z
		if length := math.Hypot(ax, az); length > 36*Step {
			ax *= 36 * Step / length
			az *= 36 * Step / length
		}
		m.Vel.X += ax
		m.Vel.Z += az
	}
	jump := in.Buttons&ButtonJump != 0
	if jump && !m.JumpHeld && m.Ground {
		m.Vel.Y = 7
		m.Ground = false
	}
	m.JumpHeld = jump
	m.Vel.Y -= 22 * Step
	if !sliding && !m.Crouch && in.Forward > .25 && math.Abs(in.Right) < .5 && w.canClimb(m.Pos, in.Yaw) {
		// Reuse the vertical collision pass for headroom. At the top the
		// remaining upward speed clears the lip and forward movement resumes.
		m.Vel = Vec{Y: 4}
	}
	start := m.Pos
	var wall Collider
	for axis := 0; axis < 2; axis++ {
		n := m.Pos
		if axis == 0 {
			n.X += m.Vel.X * Step
		} else {
			n.Z += m.Vel.Z * Step
		}
		w.bodyGlass(n, h, m)
		if !w.blocker(n, h, &wall) {
			if !w.requireSupport || w.hasLanding(n) {
				m.Pos = n
			}
		} else if m.Ground {
			// Match client prediction: land on the tread, without a small
			// airborne hop on every stair. The maximum step remains 42 cm.
			top := n.Y
			w.each(n.X, n.Z, .33, func(c Collider) {
				if !c.NoMove && c.overlaps(n.X, n.Z, .32) && c.Max[1] > top && c.Max[1] <= n.Y+.42 {
					top = c.Max[1]
				}
			})
			n.Y = top
			if top > m.Pos.Y && !w.blocked(n, h) {
				m.Pos = n
			}
		}
	}
	// Match client wallSlide. Resolve in wall space only when this makes
	// more progress and the whole footprint is clear at the destination.
	if wall.Yaw != 0 && start.Y == m.Pos.Y {
		u, v := wall.local(start.X, start.Z)
		cs, sn := wall.axes()
		nx, nz := 0., 0.
		if u <= wall.Min[0]-.318 || u >= wall.Max[0]+.318 {
			nx, nz = cs, -sn
		} else if v <= wall.Min[2]-.318 || v >= wall.Max[2]+.318 {
			nx, nz = sn, cs
		}
		if nx != 0 || nz != 0 {
			dx, dz := m.Vel.X*Step, m.Vel.Z*Step
			inward := dx*nx + dz*nz
			dx -= inward * nx
			dz -= inward * nz
			delta := m.Pos.Sub(start)
			next := start.Add(Vec{X: dx, Z: dz})
			if dx*dx+dz*dz > delta.Dot(delta)+1e-9 && !w.blocked(next, h) && (!w.requireSupport || w.hasLanding(next)) {
				m.Pos = next
			}
		}
	}
	dy := m.Vel.Y * Step
	oldY := m.Pos.Y
	m.Ground = false
	w.each(m.Pos.X, m.Pos.Z, .33, func(c Collider) {
		if c.NoMove || !c.overlaps(m.Pos.X, m.Pos.Z, .32) {
			return
		}
		if dy <= 0 && oldY >= c.Max[1]-.02 && oldY+dy <= c.Max[1] {
			dy = math.Max(dy, c.Max[1]-oldY)
			m.Ground = true
		}
		if dy > 0 && oldY+h <= c.Min[1]+.002 && oldY+h+dy >= c.Min[1] {
			dy = math.Min(dy, c.Min[1]-h-oldY)
		}
	})
	m.Pos.Y += dy
	if m.Ground || math.Abs(dy-m.Vel.Y*Step) > .00001 {
		m.Vel.Y = 0
	}
	if sliding {
		speed := math.Hypot(m.Vel.X, m.Vel.Z)
		if speed < 3.6 || m.SlideTime > 1.25 || m.SlideTime > .28 && crouch {
			m.Sliding = false
			m.SlideTime = 0
			m.SlideCooldown = .4
			m.Crouch = crouch || w.blocked(m.Pos, 1.8)
		}
	}
	// Keep malformed/unstable simulations from leaving the finite hotel domain.
	m.Pos.X = clamp(m.Pos.X, w.Bounds.MinX, w.Bounds.MaxX)
	m.Pos.Z = clamp(m.Pos.Z, w.Bounds.MinZ, w.Bounds.MaxZ)
}
func rayBox(o, d Vec, min, max [3]float64, limit float64) float64 {
	near, far := 0.0, limit
	orig := [3]float64{o.X, o.Y, o.Z}
	dir := [3]float64{d.X, d.Y, d.Z}
	for i := 0; i < 3; i++ {
		if math.Abs(dir[i]) < 1e-9 {
			if orig[i] < min[i] || orig[i] > max[i] {
				return -1
			}
			continue
		}
		a, b := (min[i]-orig[i])/dir[i], (max[i]-orig[i])/dir[i]
		if a > b {
			a, b = b, a
		}
		near = math.Max(near, a)
		far = math.Min(far, b)
		if near > far {
			return -1
		}
	}
	if far < 0 {
		return -1
	}
	return near
}
func (w *World) Ray(o, d Vec, limit float64) float64 {
	// Walk the cells crossed by the ray, rather than its entire XZ rectangle.
	// Stop at the closest hit, but include cells touched at an exact corner.
	// The narrow phase and all hit/visibility thresholds remain unchanged.
	w.queryID++
	if w.queryID == 0 {
		clear(w.seen)
		w.queryID = 1
	}
	x, z := int(math.Floor(o.X/4)), int(math.Floor(o.Z/4))
	sx, sz := 0, 0
	tx, tz, dx, dz := math.Inf(1), math.Inf(1), math.Inf(1), math.Inf(1)
	if math.Abs(d.X) >= 1e-9 {
		sx = 1
		boundary := x + 1
		if d.X < 0 {
			sx, boundary = -1, x
		}
		tx, dx = (float64(boundary)*4-o.X)/d.X, math.Abs(4/d.X)
	}
	if math.Abs(d.Z) >= 1e-9 {
		sz = 1
		boundary := z + 1
		if d.Z < 0 {
			sz, boundary = -1, z
		}
		tz, dz = (float64(boundary)*4-o.Z)/d.Z, math.Abs(4/d.Z)
	}
	for {
		limit = w.rayCell(x, z, o, d, limit)
		if math.Min(tx, tz) > limit || sx == 0 && sz == 0 {
			break
		}
		if math.Abs(tx-tz) <= 1e-10 {
			limit = w.rayCell(x+sx, z, o, d, limit)
			limit = w.rayCell(x, z+sz, o, d, limit)
			x, z, tx, tz = x+sx, z+sz, tx+dx, tz+dz
		} else if tx < tz {
			x, tx = x+sx, tx+dx
		} else {
			z, tz = z+sz, tz+dz
		}
	}
	return limit
}
func (w *World) rayCell(x, z int, o, d Vec, limit float64) float64 {
	for _, i := range w.grid[[2]int{x, z}] {
		if w.seen[i] == w.queryID {
			continue
		}
		w.seen[i] = w.queryID
		c := w.Colliders[i]
		if !c.NoRay {
			if n := rayCollider(o, d, c, limit); n >= 0 && n < limit {
				limit = n
			}
		}
	}
	return limit
}

// rayCollider tests the ray against one box in the box's own frame (yaw-aware)
// and returns the entry distance, or -1. Full-scan references share it so the
// rotated-box math cannot drift between the grid traversal and its test.
func rayCollider(o, d Vec, c Collider, limit float64) float64 {
	lo, ld := o, d
	if c.Yaw != 0 {
		cs, sn := c.axes()
		lx, lz := c.local(o.X, o.Z)
		lo, ld = Vec{lx, o.Y, lz}, Vec{d.X*cs - d.Z*sn, d.Y, d.X*sn + d.Z*cs}
	}
	return rayBox(lo, ld, c.Min, c.Max, limit)
}
func raySphere(o, d, center Vec, r float64) float64 {
	v := o.Sub(center)
	b := v.Dot(d)
	disc := b*b - v.Dot(v) + r*r
	if disc < 0 {
		return -1
	}
	n := -b - math.Sqrt(disc)
	if n < 0 {
		return -1
	}
	return n
}

type Spawn struct {
	Pos  Vec     `json:"pos"`
	Yaw  float64 `json:"yaw"`
	Team int     `json:"team"`
	Role string  `json:"role,omitempty"`
}

var Spawns = defaultSpawns()

func defaultSpawns() []Spawn {
	data := registeredMapJSON("", "gameplay.json")
	var gameplay mapGameplay
	if err := json.Unmarshal(data, &gameplay); err != nil {
		panic(err)
	}
	spawns := make([]Spawn, 0, len(gameplay.Spawns))
	for _, spawn := range gameplay.Spawns {
		spawns = append(spawns, Spawn{Pos: Vec{spawn.Pos[0], spawn.Pos[1], spawn.Pos[2]}, Yaw: spawn.Yaw, Team: spawn.Team, Role: spawn.Role})
	}
	return spawns
}
