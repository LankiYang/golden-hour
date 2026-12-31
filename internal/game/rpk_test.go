package game

import (
	"math"
	"testing"
)

func TestRPKWeaponProfileAndMagazineAttachments(t *testing.T) {
	base := Weapons[5]
	if base.ID != "rpk" || base.Damage != 30 || base.MinDamage != 24 || base.FalloffStart != 26 || base.FalloffEnd != 54 || base.Range != 140 || base.Mag != 40 || base.Reserve != 120 || base.Interval != .1 {
		t.Fatalf("unexpected RPK baseline: %+v", base)
	}

	p := &Player{}
	if got := p.weapon(5); got.Mag != 40 || got.Reserve != 120 || got.Reload != 3.2 {
		t.Fatalf("factory ammunition profile is incorrect: %+v", got)
	}
	p.RPKBuild = RPKBuild{Magazine: "rpk75", Muzzle: "rpkquiet"}.normalized()
	if got := p.weapon(5); got.Mag != 75 || got.Reserve != 150 || got.Reload != 4.2 || got.Range != 140 || math.Abs(got.FalloffEnd-48.6) > 1e-9 || math.Abs(got.FalloffStart-23.4) > 1e-9 {
		t.Fatalf("drum and suppressor profile is incorrect: %+v", got)
	}
	p.RPKBuild = RPKBuild{Magazine: "rpkfast"}.normalized()
	if got := p.weapon(5); got.Mag != 40 || got.Reserve != 120 || math.Abs(got.Reload-2.56) > 1e-9 {
		t.Fatalf("fast magazine profile is incorrect: %+v", got)
	}
	if Weapons[5] != base {
		t.Fatalf("attachment handling mutated the shared RPK base: %+v", Weapons[5])
	}
}

func TestRPKAttachmentIDsNormalizeAndLiveChangesWaitForSpawn(t *testing.T) {
	h := NewHub(floorWorld())
	build := RPKBuild{Optic: "rpkscope", Muzzle: "rpkbrake", Underbarrel: "rpkfold", Magazine: "rpk75", Stock: "rpkfoldstock"}
	a, err := h.Join(Hello{Create: true, RPKBuild: build}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[a.Room]
	p := r.Players[a.ID]
	if p.RPKBuild != build || p.weapon(5).Mag != 75 {
		t.Fatalf("hello loadout was not normalized/applied: %+v %+v", p.RPKBuild, p.weapon(5))
	}
	live(h, r)
	p.Weapon = 5
	p.Ammo[5], p.Reserve[5] = 40, 120
	p.FireAt = h.Now + .4
	change := RPKBuild{Magazine: "rpkfast", Muzzle: "rpkquiet"}
	h.Handle(a, Command{Type: "loadout", RPKBuild: &change})
	if p.NextRPKBuild == nil || p.weapon(5).Mag != 75 || p.Ammo[5] != 40 {
		t.Fatalf("mid-round change applied before spawn: pending=%+v weapon=%+v ammo=%d", p.NextRPKBuild, p.weapon(5), p.Ammo[5])
	}
	h.spawnState(r, p)
	if p.NextRPKBuild != nil || p.weapon(5).Mag != 40 || math.Abs(p.weapon(5).FalloffEnd-48.6) > 1e-9 || p.Ammo[5] != 40 || p.Reserve[5] != 120 {
		t.Fatalf("spawn did not apply the queued loadout: pending=%+v weapon=%+v ammo=%d/%d", p.NextRPKBuild, p.weapon(5), p.Ammo[5], p.Reserve[5])
	}
	bad := RPKBuild{Optic: "imaginary", Muzzle: "flash", Underbarrel: "none", Magazine: "rpk75", Stock: "foam"}.normalized()
	if bad != (RPKBuild{Optic: "irons", Muzzle: "none", Underbarrel: "rpkbipod", Magazine: "rpk75", Stock: "rpkwood"}) {
		t.Fatalf("unknown IDs did not resolve to factory choices: %+v", bad)
	}
}

func TestRPKAimingAndMovementMatchHeavyWeaponHandling(t *testing.T) {
	p := &Player{Weapon: 5, Motion: Motion{Ground: true}}
	hip := p.rpkSpread(10)
	p.updateRPKAim(10, ButtonADS)
	if p.RPKADS <= 0 {
		t.Fatal("ADS input did not raise the RPK sight")
	}
	for i := 0; i < 100; i++ {
		p.updateRPKAim(10+float64(i)*Step, ButtonADS)
	}
	ads := p.rpkSpread(12)
	if ads >= hip {
		t.Fatalf("ADS should tighten the RPK spread: hip=%v ads=%v", hip, ads)
	}
	mobility, adsMove := p.weaponMovement()
	if mobility != .80 || adsMove != .66 {
		t.Fatalf("RPK baseline weight is missing: mobility=%v adsMove=%v", mobility, adsMove)
	}
	p.RPKBuild = RPKBuild{Optic: "rpkscope", Underbarrel: "rpkfold", Stock: "rpkfoldstock"}.normalized()
	mobility, adsMove = p.weaponMovement()
	if mobility <= .80 || adsMove >= .66 {
		t.Fatalf("RPK attachment handling is missing: mobility=%v adsMove=%v", mobility, adsMove)
	}
}

func TestRPKKillEventsCarryAuthoritativeChallengeTraits(t *testing.T) {
	h, a, b, r := pair(t)
	live(h, r)
	p, q := r.Players[a.ID], r.Players[b.ID]
	p.Motion.Pos, q.Motion.Pos = Vec{}, Vec{Z: -40}
	p.RPKADS = .8
	h.Now = 10
	h.killWithWeapon(r, q, p, true, "rpk")
	events := p.Peer.(*testPeer).events
	first := events[len(events)-1]
	if first["type"] != "kill" || first["range"] != float64(40) || first["ads"] != true || first["multikill"] != false {
		t.Fatalf("first RPK kill challenge metadata is incorrect: %+v", first)
	}
	q.Alive, q.HP = true, 100
	h.Now = 13
	h.killWithWeapon(r, q, p, false, "rpk")
	second := p.Peer.(*testPeer).events[len(p.Peer.(*testPeer).events)-1]
	if second["multikill"] != true || second["head"] != false {
		t.Fatalf("short-time RPK multi-kill was not confirmed: %+v", second)
	}
}

func TestAllWeaponKillEventsCarryAuthoritativeChallengeTraits(t *testing.T) {
	for _, weapon := range []string{"ar", "smg", "shotgun", "pistol", "m200"} {
		t.Run(weapon, func(t *testing.T) {
			h, a, b, r := pair(t)
			live(h, r)
			p, q := r.Players[a.ID], r.Players[b.ID]
			p.Motion.Pos, q.Motion.Pos = Vec{}, Vec{Z: -42}
			p.Input.Buttons = ButtonADS
			if weapon == "m200" {
				p.M200ADS = .8
			}
			p.Peer.(*testPeer).events = nil
			h.Now = 2
			h.killWithWeapon(r, q, p, true, weapon)
			first := p.Peer.(*testPeer).events[len(p.Peer.(*testPeer).events)-1]
			if first["type"] != "kill" || first["weapon"] != weapon || first["range"] != float64(42) || first["ads"] != true || first["multikill"] != false {
				t.Fatalf("first %s kill challenge metadata is incorrect: %+v", weapon, first)
			}
			q.Alive, q.HP = true, 100
			h.Now = 4
			h.killWithWeapon(r, q, p, false, weapon)
			second := p.Peer.(*testPeer).events[len(p.Peer.(*testPeer).events)-1]
			if second["multikill"] != true {
				t.Fatalf("short-time %s multi-kill was not confirmed: %+v", weapon, second)
			}
		})
	}
}

func TestWeaponKillStreakAcrossResume(t *testing.T) {
	for _, tc := range []struct {
		name          string
		firstHuman    bool
		substitute    string
		elapsed       float64
		wantMultikill bool
	}{
		{"substitute opened the streak", false, "rpk", 3, false},
		{"substitute took over the same weapon", true, "rpk", 3, false},
		{"substitute used a different weapon", true, "ar", 3, false},
		{"substitute killed without a gun", true, "melee", 3, false},
		{"no substitute kill at the time limit", true, "", 4, true},
		{"no substitute kill after the time limit", true, "", 4 + Step, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, a, b, r := pair(t)
			h.startRound(r)
			live(h, r)
			p, q := r.Players[a.ID], r.Players[b.ID]
			start := h.Now
			kills := 0
			kill := func(weapon string, wantMulti bool) {
				t.Helper()
				q.Alive, q.HP = true, 100
				h.killWithWeapon(r, q, p, false, weapon)
				kills++
				peer := p.Peer
				if peer == nil {
					peer = q.Peer
				}
				events := peer.(*testPeer).events
				event := events[len(events)-1]
				if event["type"] != "kill" || event["kills"] != kills || event["multikill"] != wantMulti {
					t.Fatalf("kill %d (connected=%v): want multikill=%v, got %+v", kills, p.Peer != nil, wantMulti, event)
				}
			}
			if tc.firstHuman {
				kill("rpk", false)
			}
			h.Disconnect(a)
			if tc.substitute != "" {
				h.Now++
				kill(tc.substitute, false)
				if tc.firstHuman && tc.substitute == "rpk" {
					h.Now++
					kill("rpk", true)
				}
			}
			historyJoin(t, h, Hello{Room: r.ID, Resume: p.Token})
			h.Now = start + tc.elapsed
			kill("rpk", tc.wantMultikill)
			h.Now++
			kill("rpk", true)
		})
	}
}
