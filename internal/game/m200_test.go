package game

import (
	"fmt"
	"math"
	"testing"
	"time"
)

func TestM200SnapshotKeepsExtendedAndLegacyWeaponIndices(t *testing.T) {
	snapshot := make([]byte, SnapshotHeader+2*SnapshotPlayer)
	snapshot[13] = 2
	first := SnapshotHeader + 58
	second := SnapshotHeader + SnapshotPlayer + 58
	snapshot[first] = 4
	snapshot[second] = 4

	legacy := legacyWeaponSnapshot(snapshot)
	if legacy[first] != 0 || legacy[second] != 0 {
		t.Fatalf("legacy indices were not adapted: %d, %d", legacy[first], legacy[second])
	}
	if snapshot[first] != 4 {
		t.Fatal("legacy adaptation changed the extended snapshot")
	}
}

func TestM200WeaponDefinitionUsesFiveRoundPrecisionRifleStats(t *testing.T) {
	weapon := Weapons[4]
	if weapon.ID != "m200" || weapon.Mag != 5 || weapon.Reserve != 25 || weapon.Pellets != 1 {
		t.Fatalf("unexpected M200 ammunition profile: %+v", weapon)
	}
	if weapon.Damage != 110 || weapon.MinDamage != 100 || weapon.FalloffStart != 70 || weapon.Range != 180 || weapon.Interval < 1.5 {
		t.Fatalf("unexpected M200 ballistic profile: %+v", weapon)
	}
}

func TestM200FalloffPreservesHeadshotAndGlassMultipliers(t *testing.T) {
	for _, distance := range []float64{20, 90, 125, 150, 179} {
		for _, region := range []struct {
			name               string
			height, multiplier float64
		}{{"torso", 1.2, 1}, {"head", 1.63, 2.25}, {"legs", .5, .9}} {
			for _, glass := range []bool{false, true} {
				t.Run(fmt.Sprintf("%sm/glass=%v/%s", fmt.Sprint(distance), glass, region.name), func(t *testing.T) {
					h, a, b, r := pair(t)
					if glass {
						h.World = paneWorld()
					}
					live(h, r)
					p, q := r.Players[a.ID], r.Players[b.ID]
					p.Weapon = 4
					p.Motion = Motion{Ground: true}
					q.Motion = Motion{Pos: Vec{0, 0, -distance}, Ground: true}
					q.HP = 1000
					pitch := math.Atan2(region.height-1.62, distance)
					h.shootWithRules(r, p, Command{Pitch: pitch}, p.weapon(4), nil, 0, 1)
					falloff := clamp((distance-70)/110, 0, 1)
					expected := (110 - 10*falloff*falloff*(3-2*falloff)) * region.multiplier
					if glass {
						expected *= .92
					}
					if damage := 1000 - q.HP; math.Abs(damage-expected) > .15 {
						t.Fatalf("damage=%v want≈%v", damage, expected)
					}
				})
			}
		}
	}
}

func TestM200UpperBodyKillsAndLegsRequireFollowUp(t *testing.T) {
	for _, height := range []float64{.5, 1.0, 1.3, 1.63} {
		for _, distance := range []float64{10, 179} {
			h, a, b, r := pair(t)
			live(h, r)
			p, q := r.Players[a.ID], r.Players[b.ID]
			p.Weapon = 4
			p.Motion = Motion{Ground: true}
			q.Motion = Motion{Pos: Vec{0, 0, -distance}, Ground: true}
			h.shootWithRules(r, p, Command{Pitch: math.Atan2(height-1.62, distance)}, p.weapon(4), nil, 0, 1)
			if q.Alive != (height < .9) {
				t.Fatalf("height=%v distance=%v alive=%v hp=%v", height, distance, q.Alive, q.HP)
			}
		}
	}
}

func TestM200ExtendedMagazineReloadCadenceAndLoadoutAuthority(t *testing.T) {
	h := NewHub(floorWorld())
	build := M200Build{Magazine: "m200ext", Muzzle: "m200quiet"}
	a, err := h.Join(Hello{Create: true, M200Build: build}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[a.Room]
	live(h, r)
	p := r.Players[a.ID]
	h.Handle(a, Command{Type: "equip", Weapon: "m200"})
	w := p.weapon(4)
	if p.Ammo[4] != 8 || p.Reserve[4] != 40 || w.Range != 165.6 {
		t.Fatalf("spawn did not use attachments: %+v %+v", p.Ammo, w)
	}
	h.Now = p.FireAt
	for shot := 0; shot < 8; shot++ {
		h.Handle(a, Command{Type: "shot"})
		if p.Ammo[4] != 7-shot {
			t.Fatalf("shot %d ammo=%d", shot, p.Ammo[4])
		}
		h.Now += w.Interval / 2
		h.Handle(a, Command{Type: "shot"})
		if p.Ammo[4] != 7-shot {
			t.Fatal("fired before the bolt cooldown elapsed")
		}
		h.Now += w.Interval / 2
	}
	h.Handle(a, Command{Type: "reload"})
	if math.Abs(p.ReloadAt-h.Now-2.8*1.13) > 1e-9 {
		t.Fatal("extended magazine reload ignored its penalty")
	}
	h.Tick(h.Started.Add(time.Duration((p.ReloadAt + .01) * float64(time.Second))))
	if p.Ammo[4] != 8 || p.Reserve[4] != 32 {
		t.Fatalf("reload result=%d/%d", p.Ammo[4], p.Reserve[4])
	}
	changed := M200Build{Magazine: "m200fast"}
	h.Handle(a, Command{Type: "equip", Weapon: "m200", M200Build: &changed})
	if p.weapon(4).Mag != 8 {
		t.Fatal("live loadout change was accepted")
	}
	r.Phase = "over"
	h.Handle(a, Command{Type: "equip", Weapon: "m200", M200Build: &changed})
	if w := p.weapon(4); w.Mag != 5 || math.Abs(w.Reload-2.324) > 1e-9 {
		t.Fatalf("between-round loadout failed: %+v", w)
	}
	if Weapons[4].Mag != 5 || Weapons[4].Range != 180 {
		t.Fatal("player build mutated global definitions")
	}
}

func TestDisconnectedM200PlayerCanBeControlledAndReloadedByAI(t *testing.T) {
	h, a, b, r := pair(t)
	live(h, r)
	p, q := r.Players[a.ID], r.Players[b.ID]
	p.Weapon, p.Ammo[4] = 4, 0
	p.M200Build = M200Build{Magazine: "m200ext"}.normalized()
	p.Motion, q.Motion = Motion{Ground: true}, Motion{Pos: Vec{0, 0, -20}, Ground: true}
	h.Disconnect(a)
	p.AI = &BotState{Seed: 123, Skill: 1, Target: q.ID, ThinkAt: h.Now + 10, Mode: "combat", Seen: 10, Settle: 1, HeardAt: -99}
	for tick := 0; tick < 300; tick++ {
		h.Tick(h.Started.Add(time.Duration(10*float64(time.Second)) + time.Duration(tick)*time.Second/60))
	}
	if p.AI == nil || p.Ammo[4] == 0 {
		t.Fatalf("disconnected sniper did not reload: ammo=%d", p.Ammo[4])
	}
}

func TestM200LoadoutChangesApplyOnTheNextSpawn(t *testing.T) {
	h, a, _, r := pair(t)
	live(h, r)
	p := r.Players[a.ID]
	p.Weapon = 4
	build := M200Build{Magazine: "m200ext", Underbarrel: "m200light", Stock: "m200stocklight", Optic: "m200long"}
	h.Handle(a, Command{Type: "loadout", M200Build: &build})
	if p.weapon(4).Mag != 5 || p.Ammo[4] != 5 || p.NextM200Build == nil {
		t.Fatal("live attachment change affected current ammunition")
	}
	h.spawn(r, p)
	if p.weapon(4).Mag != 8 || p.Ammo[4] != 8 || p.Reserve[4] != 40 || p.NextM200Build != nil {
		t.Fatal("next deployment lost its queued attachments")
	}
	mobility, adsMove := p.m200Movement()
	if math.Abs(mobility-.78*1.06*1.05) > 1e-9 || math.Abs(adsMove-.62*1.05*.82) > 1e-9 {
		t.Fatal("movement attachment effects did not stack")
	}
	for tick := 0; tick < 60; tick++ {
		h.world(r).moveWithSpeed(&p.Motion, Input{Forward: 1, Buttons: ButtonADS}, mobility, adsMove)
	}
	if math.Abs(p.Motion.Vel.Z+4.6*.65*mobility*adsMove) > 1e-9 {
		t.Fatal("authoritative movement ignored the configured weapon weight")
	}
}

func TestLegacyWeaponAdaptationPreservesShotAcknowledgements(t *testing.T) {
	snapshot := make([]byte, SnapshotHeader+SnapshotPlayer+4)
	snapshot[3] = 4
	snapshot[13] = 1
	snapshot[SnapshotHeader+58] = 4
	snapshot[len(snapshot)-4] = 7

	legacy := legacyWeaponSnapshot(snapshot)
	if legacy[3] != 4 || legacy[SnapshotHeader+58] != 0 || legacy[len(legacy)-4] != 7 {
		t.Fatalf("legacy weapon adaptation did not preserve shot-ack data: kind=%d weapon=%d ack=%d", legacy[3], legacy[SnapshotHeader+58], legacy[len(legacy)-4])
	}
}
