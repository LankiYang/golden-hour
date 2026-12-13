package game

import (
	"fmt"
	"math"
	"math/rand/v2"
)

// Map-authored pane geometry. Cell topology matches the native glass renderer.
type GlassDefinition struct {
	ID      int     `json:"id"`
	Axis    int     `json:"axis"`
	Pos     float64 `json:"pos"`
	A0      float64 `json:"a0"`
	A1      float64 `json:"a1"`
	Y0      float64 `json:"y0"`
	Y1      float64 `json:"y1"`
	NX      int     `json:"nx"`
	NY      int     `json:"ny"`
	Support string  `json:"support"`
	// Yaw / OX / OZ place the pane in its own rotated frame (three.js
	// rotation.y, the same convention as Collider.Yaw): local = R(yaw) * (world - O),
	// and Axis / Pos / A0 / A1 are then read in that local frame. Zero for the
	// axis-aligned panes the terminal and hotel bake.
	Yaw float64 `json:"yaw,omitempty"`
	OX  float64 `json:"ox,omitempty"`
	OZ  float64 `json:"oz,omitempty"`
}

// toLocal maps a world XZ point into the pane's own frame (identity for the
// axis-aligned default).
func (p GlassDefinition) toLocal(x, z float64) (float64, float64) {
	if p.Yaw == 0 && p.OX == 0 && p.OZ == 0 {
		return x, z
	}
	cs, sn := math.Cos(p.Yaw), math.Sin(p.Yaw)
	dx, dz := x-p.OX, z-p.OZ
	return dx*cs - dz*sn, dx*sn + dz*cs
}

// dirLocal rotates a world XZ direction into the pane's own frame.
func (p GlassDefinition) dirLocal(x, z float64) (float64, float64) {
	if p.Yaw == 0 {
		return x, z
	}
	cs, sn := math.Cos(p.Yaw), math.Sin(p.Yaw)
	return x*cs - z*sn, x*sn + z*cs
}

// toWorld maps a point of the pane's own frame back to world XZ.
func (p GlassDefinition) toWorld(lx, lz float64) (float64, float64) {
	if p.Yaw == 0 && p.OX == 0 && p.OZ == 0 {
		return lx, lz
	}
	cs, sn := math.Cos(p.Yaw), math.Sin(p.Yaw)
	return p.OX + lx*cs + lz*sn, p.OZ - lx*sn + lz*cs
}

type glassPane struct {
	GlassDefinition
	missing []byte
	count   int
	broken  bool
}
type glassWorld struct {
	panes    []*glassPane
	revision uint32
	changed  func(Event)
}

func validateGlass(defs []GlassDefinition) error {
	cells := 0
	if len(defs) > 512 {
		return fmt.Errorf("too many glass panes")
	}
	for i, p := range defs {
		if p.ID != i || (p.Axis != 0 && p.Axis != 2) || p.NX < 2 || p.NY < 2 || p.NX > 128 || p.NY > 128 || p.NX*p.NY > 4096 || (p.Support != "frame" && p.Support != "bottom") {
			return fmt.Errorf("invalid glass pane %d", i)
		}
		for _, v := range []float64{p.Pos, p.A0, p.A1, p.Y0, p.Y1, p.Yaw, p.OX, p.OZ} {
			if !finite(v) || math.Abs(v) > 10000 {
				return fmt.Errorf("invalid glass geometry %d", i)
			}
		}
		if p.A1 <= p.A0 || p.Y1 <= p.Y0 {
			return fmt.Errorf("empty glass pane %d", i)
		}
		cells += p.NX * p.NY
	}
	if cells > 65536 {
		return fmt.Errorf("glass exceeds cell budget")
	}
	return nil
}
func (p GlassDefinition) collider() Collider {
	if p.Yaw == 0 && p.OX == 0 && p.OZ == 0 {
		if p.Axis == 0 {
			return Collider{Min: [3]float64{p.Pos - .035, p.Y0, p.A0}, Max: [3]float64{p.Pos + .035, p.Y1, p.A1}, NoRay: true}
		}
		return Collider{Min: [3]float64{p.A0, p.Y0, p.Pos - .035}, Max: [3]float64{p.A1, p.Y1, p.Pos + .035}, NoRay: true}
	}
	// A rotated pane keeps its extents in its own frame and turns about its
	// world-space centre, exactly like the yawed colliders the bakers emit.
	half := (p.A1 - p.A0) / 2
	var clx, clz, hx, hz float64
	if p.Axis == 0 {
		clx, clz, hx, hz = p.Pos, (p.A0+p.A1)/2, .035, half
	} else {
		clx, clz, hx, hz = (p.A0+p.A1)/2, p.Pos, half, .035
	}
	cx, cz := p.toWorld(clx, clz)
	return Collider{Min: [3]float64{cx - hx, p.Y0, cz - hz}, Max: [3]float64{cx + hx, p.Y1, cz + hz}, NoRay: true, Yaw: p.Yaw}
}
func (w *World) withGlass(changed func(Event)) *World {
	out := &World{requireSupport: w.requireSupport, Nodes: w.Nodes, Bounds: w.Bounds, Glass: w.Glass, Colliders: append([]Collider(nil), w.Colliders...), glass: &glassWorld{changed: changed}}
	for _, def := range w.Glass {
		pane := &glassPane{GlassDefinition: def, count: def.NX * def.NY, missing: make([]byte, (def.NX*def.NY+7)/8)}
		out.glass.panes = append(out.glass.panes, pane)
		box := def.collider()
		box.pane = pane
		out.Colliders = append(out.Colliders, box)
	}
	out.revision = w.revision
	out.navOrder = w.navOrder
	out.buildGrid()
	return out
}
func (p *glassPane) alive(i int) bool { return p.missing[i/8]&(1<<uint(i%8)) == 0 }
func (p *glassPane) remove(i int) {
	if p.alive(i) {
		p.missing[i/8] |= 1 << uint(i%8)
		p.count--
	}
}
func (p *glassPane) state() Event {
	s := Event{"id": p.ID, "broken": p.broken}
	if !p.broken {
		s["mask"] = append([]byte(nil), p.missing...)
	}
	return s
}
func (w *World) glassState() Event {
	revision := uint32(0)
	panes := []Event{}
	if w.glass != nil {
		revision = w.glass.revision
		for _, p := range w.glass.panes {
			if p.broken || p.count < p.NX*p.NY {
				panes = append(panes, p.state())
			}
		}
	}
	return Event{"revision": revision, "panes": panes}
}
func (w *World) glassChange(p *glassPane, a, y float64, dir Vec, power, radius float64) {
	w.glass.revision++
	if w.glass.changed != nil {
		w.glass.changed(Event{"revision": w.glass.revision, "pane": p.state(), "a": a, "y": y, "dir": [3]float64{dir.X, dir.Y, dir.Z}, "power": power, "radius": radius})
	}
}
func (w *World) shatterGlass(p *glassPane, a, y float64, dir Vec, power float64) {
	if p.broken {
		return
	}
	p.broken = true
	p.count = 0
	w.glassChange(p, a, y, dir, power, 0)
}

// Walk/aim into intact glass is blocked. Sprint, slide and airborne impacts
// use the same speed thresholds as native Player._hitPane.
func (w *World) bodyGlass(pos Vec, height float64, m *Motion) {
	if w.glass == nil {
		return
	}
	w.each(pos.X, pos.Z, .33, func(c Collider) {
		p := c.pane
		if p == nil || p.broken || !c.overlaps(pos.X, pos.Z, .32) || pos.Y+height <= c.Min[1]+.002 || pos.Y >= c.Max[1]-.002 {
			return
		}
		lx, lz := p.toLocal(pos.X, pos.Z)
		vx, vz := p.dirLocal(m.Vel.X, m.Vel.Z)
		speed := math.Abs(vz)
		a := lx
		if p.Axis == 0 {
			speed = math.Abs(vx)
			a = lz
		}
		force := (m.Sliding || !m.Ground) && math.Hypot(m.Vel.X, m.Vel.Z) > 3.2
		if !force && speed < 4.6 && float64(p.count) >= float64(p.NX*p.NY)*.8 {
			return
		}
		dir := m.Vel
		length := math.Sqrt(dir.Dot(dir))
		if length > 0 {
			dir = dir.Mul(1 / length)
		}
		w.shatterGlass(p, clamp(a, p.A0, p.A1), clamp(pos.Y+height*.55, p.Y0, p.Y1), dir, math.Max(.6, speed/6))
	})
}
func (w *World) glassRay(o, d Vec, limit float64) (*glassPane, float64, float64, float64) {
	var pane *glassPane
	var a, y float64
	if w.glass == nil {
		return nil, limit, 0, 0
	}
	for _, p := range w.glass.panes {
		if p.broken {
			continue
		}
		ox, oz := p.toLocal(o.X, o.Z)
		dx, dz := p.dirLocal(d.X, d.Z)
		axis, origin := dz, oz
		if p.Axis == 0 {
			axis, origin = dx, ox
		}
		if math.Abs(axis) < 1e-6 {
			continue
		}
		t := (p.Pos - origin) / axis
		if t <= .001 || t >= limit {
			continue
		}
		ay, aa := o.Y+d.Y*t, ox+dx*t
		if p.Axis == 0 {
			aa = oz + dz*t
		}
		if ay < p.Y0 || ay > p.Y1 || aa < p.A0 || aa > p.A1 {
			continue
		}
		ix := min(p.NX-1, int((aa-p.A0)/(p.A1-p.A0)*float64(p.NX)))
		iy := min(p.NY-1, int((ay-p.Y0)/(p.Y1-p.Y0)*float64(p.NY)))
		if !p.alive(iy*p.NX + ix) {
			continue
		}
		pane, limit, a, y = p, t, aa, ay
	}
	return pane, limit, a, y
}

// Native bullets pass through glass, losing 8% damage per pane. Only panes
// before the nearest wall/actor can be struck, and one bullet crosses at most 5.
func (w *World) shootGlass(o, d Vec, limit, power float64) float64 {
	scale := 1.0
	travel := 0.0
	for range 5 {
		p, t, a, y := w.glassRay(o.Add(d.Mul(travel)), d, limit-travel)
		if p == nil {
			break
		}
		w.hitGlass(p, a, y, d, power)
		scale *= .92
		travel += t + .02
	}
	return scale
}
func (w *World) hitGlass(p *glassPane, a, y float64, dir Vec, power float64) {
	radius := (.13 + rand.Float64()*.11) * power
	cw, ch := (p.A1-p.A0)/float64(p.NX), (p.Y1-p.Y0)/float64(p.NY)
	bx, by := min(p.NX-1, max(0, int((a-p.A0)/cw))), min(p.NY-1, max(0, int((y-p.Y0)/ch)))
	for j := max(0, int(math.Floor((y-radius*3.5-p.Y0)/ch))); j <= min(p.NY-1, int(math.Floor((y+radius*3.5-p.Y0)/ch))); j++ {
		for i := max(0, int(math.Floor((a-radius*3.5-p.A0)/cw))); i <= min(p.NX-1, int(math.Floor((a+radius*3.5-p.A0)/cw))); i++ {
			cell := j*p.NX + i
			noise := math.Mod(math.Abs(math.Sin(float64(cell)*12.9898)*43758.5453), 1)
			if math.Hypot(p.A0+(float64(i)+.5)*cw-a, p.Y0+(float64(j)+.5)*ch-y) < radius*(.7+.6*noise) || (i == bx && j == by) {
				p.remove(cell)
			}
		}
	}
	// Drop cells no longer connected to the authored frame / bottom edge.
	supported := make([]bool, p.NX*p.NY)
	stack := make([]int, 0, p.NX*p.NY)
	visit := func(i int) {
		if p.alive(i) && !supported[i] {
			supported[i] = true
			stack = append(stack, i)
		}
	}
	for i := 0; i < p.NX; i++ {
		visit(i)
		if p.Support == "frame" {
			visit((p.NY-1)*p.NX + i)
		}
	}
	if p.Support == "frame" {
		for j := 0; j < p.NY; j++ {
			visit(j * p.NX)
			visit(j*p.NX + p.NX - 1)
		}
	}
	for len(stack) > 0 {
		i := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		x, z := i%p.NX, i/p.NX
		if x > 0 {
			visit(i - 1)
		}
		if x < p.NX-1 {
			visit(i + 1)
		}
		if z > 0 {
			visit(i - p.NX)
		}
		if z < p.NY-1 {
			visit(i + p.NX)
		}
	}
	for i, yes := range supported {
		if !yes {
			p.remove(i)
		}
	}
	if float64(p.count) < float64(p.NX*p.NY)*.42 {
		p.broken = true
		p.count = 0
	}
	w.glassChange(p, a, y, dir, power, radius)
}
