package game

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

func TestHitscanUsesSlideEyeUntilStanding(t *testing.T) {
	h, a, b, r := pair(t)
	live(h, r)
	h.World.Colliders = append(h.World.Colliders, Collider{
		Min: [3]float64{-2, 0, -3}, Max: [3]float64{2, 1.1, -2.9},
	})
	h.World.Build()
	p, target := r.Players[a.ID], r.Players[b.ID]
	p.Motion = Motion{Ground: true, Vel: Vec{Z: -7}}
	target.Motion.Pos = Vec{Z: -8}
	for tick := 1; tick <= 90; tick++ {
		h.Now += Step
		input := Input{}
		if tick == 1 {
			input = Input{Forward: 1, Buttons: ButtonSprint | ButtonSlide}
		}
		h.world(r).Move(&p.Motion, input)
		if tick != 1 && tick != 12 && tick != 90 {
			continue
		}
		sliding := tick < 90
		if p.Motion.Sliding != sliding || p.Motion.Crouch {
			t.Fatalf("unexpected stance at tick %d", tick)
		}
		ammo := p.Ammo[p.Weapon]
		h.Handle(a, Command{Type: "shot", Weapon: "ar"})
		if p.Ammo[p.Weapon] != ammo-1 || (target.HP == 100) != sliding {
			t.Fatalf("tick %d: sliding=%v, target HP=%v", tick, sliding, target.HP)
		}
	}
}

func TestShotgunPatternRotatesWithAim(t *testing.T) {
	// A quarter turn also preserves the axis-aligned target hitbox.
	h, a, b, r := pair(t)
	live(h, r)
	p, target := r.Players[a.ID], r.Players[b.ID]
	p.Motion.Pos = Vec{}
	p.Weapon = weaponSlots["shotgun"]
	shot := func(yaw float64) float64 {
		h.Now += 2
		target.HP = 1000 // Measure every pellet, even for an otherwise lethal shot.
		target.Motion.Pos = Vec{-14 * math.Sin(yaw), 0, -14 * math.Cos(yaw)}
		h.Handle(a, Command{Type: "shot", Weapon: "shotgun", Yaw: yaw, Pitch: -math.Atan2(.65, 14)})
		return 1000 - target.HP
	}
	want := shot(0)
	for _, yaw := range []float64{math.Pi / 2, math.Pi, -math.Pi / 2} {
		if got := shot(yaw); got <= 0 || math.Abs(got-want) > 1e-8 {
			t.Fatalf("yaw %v: damage %v, expected %v", yaw, got, want)
		}
	}
}

// The browser tests consume this same fixture for its local impact visuals.
// Keep human shots separate from the random bot pattern.
func TestClientShotPattern(t *testing.T) {
	var samples []struct {
		Yaw, Pitch, Spread, Range float64
		Muzzle, Underbarrel       string
		Rays                      [][3]float64
	}
	data, err := os.ReadFile("testdata/shot-pattern.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &samples); err != nil {
		t.Fatal(err)
	}
	if len(samples) != 4 {
		t.Fatalf("got %d patterns", len(samples))
	}
	for i, s := range samples {
		p := Player{WeaponBuilds: map[string]WeaponBuild{"shotgun": {Muzzle: s.Muzzle, Underbarrel: s.Underbarrel}}}
		w := p.weapon(weaponSlots["shotgun"])
		if w.Spread != s.Spread || w.Range != s.Range || w.Pellets != len(s.Rays) {
			t.Fatalf("pattern %d, spec changed: %+v", i, w)
		}
		aim := newAimFrame(s.Yaw, s.Pitch)
		for j, r := range s.Rays {
			d := aim.pellet(j, w.Pellets, w.Spread, nil)
			if math.Abs(d.X-r[0])+math.Abs(d.Y-r[1])+math.Abs(d.Z-r[2]) > 1e-12 {
				t.Fatalf("pattern %d pellet %d: %+v, expected %v", i, j, d, r)
			}
		}
	}
}

func TestSpreadStaysInAimPlane(t *testing.T) {
	const spread = .045
	for _, pitch := range []float64{-1.5, 0, .7, 1.5} {
		frame := newAimFrame(1.2, pitch)
		for i := range 8 {
			dir := frame.pellet(i, 8, spread, nil)
			want := 1 / math.Sqrt(1+spread*spread*float64(i+1)/8)
			if math.Abs(dir.Dot(dir)-1) > 1e-10 || math.Abs(dir.Dot(frame.forward)-want) > 1e-10 {
				t.Fatalf("pellet %d at pitch %v: %+v", i, pitch, dir)
			}
		}
	}
}

func TestMeleeInterruptRestoresOutstandingFireCooldown(t *testing.T) {
	h, a, _, r := pair(t)
	live(h, r)
	p := r.Players[a.ID]
	p.Weapon = weaponSlots["m200"]
	shot := Command{Type: "shot", Weapon: "m200", Pitch: 1.4}
	h.Handle(a, shot)
	ready, ammo := p.FireAt, p.Ammo[p.Weapon]
	h.Now += .1
	h.Handle(a, Command{Type: "reload", Weapon: shot.Weapon})
	if p.ReloadAt == 0 {
		t.Fatal("expected reload")
	}
	h.Now += .2
	h.Handle(a, Command{Type: "melee"})
	if p.ReloadAt != 0 || p.FireAt != ready {
		t.Fatalf("after melee: reload %v, fire at %v, expected %v", p.ReloadAt, p.FireAt, ready)
	}
	h.Now += meleeRecovery
	h.Handle(a, shot)
	if p.Ammo[p.Weapon] != ammo {
		t.Fatal("melee shortened the rifle's interval")
	}
	h.Now = ready
	h.Handle(a, shot)
	if p.Ammo[p.Weapon] != ammo-1 {
		t.Fatal("an interrupted reload delayed the next shot")
	}
}
