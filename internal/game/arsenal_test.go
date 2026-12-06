package game

import (
	"math"
	"testing"
)

func TestArsenalV2WeaponAttachmentsAndBallistics(t *testing.T) {
	bases := append([]Weapon(nil), Weapons[6:]...)
	p := &Player{
		WeaponBuilds: normalizeExtendedBuilds(map[string]WeaponBuild{
			"acr":    {Optic: "acrholo", Muzzle: "acrquiet", Underbarrel: "acrangled", Magazine: "acr45", Stock: "acrlight"},
			"vector": {Optic: "vecreflex", Muzzle: "vecquiet", Underbarrel: "veclaser", Magazine: "vec40", Stock: "vecstock"},
			"scar":   {Optic: "scarprism", Muzzle: "scarquiet", Underbarrel: "scarbipod", Magazine: "scar30", Stock: "scarlight"},
			"mk14":   {Optic: "mk14scope", Muzzle: "mk14quiet", Underbarrel: "mk14light", Magazine: "mk14fast", Stock: "mk14compact"},
		}),
	}

	acr := p.weapon(6)
	if acr.Mag != 45 || acr.Reserve != 180 || math.Abs(acr.Range-145*.92) > 1e-6 {
		t.Fatalf("unexpected ACR build stats: %+v", acr)
	}
	vec := p.weapon(7)
	if vec.Mag != 40 || vec.Reserve != 200 || math.Abs(vec.Range-75*.90) > 1e-6 {
		t.Fatalf("unexpected Vector build stats: %+v", vec)
	}
	scar := p.weapon(8)
	if scar.Mag != 30 || scar.Reserve != 120 || math.Abs(scar.Range-155*.92) > 1e-6 {
		t.Fatalf("unexpected SCAR-H build stats: %+v", scar)
	}
	mk14 := p.weapon(9)
	if mk14.Mag != 20 || mk14.Reserve != 100 || math.Abs(mk14.Reload-2.6*.78) > 1e-6 {
		t.Fatalf("unexpected Mk 14 build stats: %+v", mk14)
	}
	// Shared base definitions must never be mutated
	for i, base := range bases {
		if Weapons[6+i] != base {
			t.Fatalf("shared base weapon %s mutated: %+v vs %+v", base.ID, Weapons[6+i], base)
		}
	}

	// Unknown attachment IDs normalize safely back to factory defaults
	bad := normalizeExtendedBuilds(map[string]WeaponBuild{
		"acr": {Optic: "cheat999", Muzzle: "bad", Underbarrel: "bad", Magazine: "bad", Stock: "bad"},
	})
	if bad["acr"] != (WeaponBuild{Optic: "irons", Muzzle: "none", Underbarrel: "none", Magazine: "acr30", Stock: "acrstd"}) {
		t.Fatalf("invalid ACR build did not sanitize: %+v", bad["acr"])
	}

	// ADS ramp and spread convergence for Mk 14 EBR
	p.Weapon = 9
	p.Motion.Ground = true
	p.LastShotAt = -10
	hipSpread := p.extendedSpread(10)
	for i := 0; i < 60; i++ {
		p.updateExtendedAim(ButtonADS)
	}
	adsSpread := p.extendedSpread(10)
	if p.ExtendedADS < .99 || adsSpread >= hipSpread*.1 {
		t.Fatalf("Mk 14 ADS did not tighten spread: ads=%v hip=%v adsSpread=%v", p.ExtendedADS, hipSpread, adsSpread)
	}
}

func TestLegacyWeaponProtocol2ClampsArsenalV2Snapshots(t *testing.T) {
	snapshot := make([]byte, SnapshotHeader+2*SnapshotPlayer)
	snapshot[0], snapshot[1], snapshot[2], snapshot[3] = 0x48, 0x47, 1, 2
	snapshot[13] = 2
	first := SnapshotHeader + 58
	second := SnapshotHeader + SnapshotPlayer + 58
	snapshot[first] = 5  // RPK (valid on weaponProtocol 2)
	snapshot[second] = 8 // SCAR-H (requires weaponProtocol 3)

	p2 := legacyWeaponSnapshotLimit(snapshot, 6)
	if p2[first] != 5 || p2[second] != 0 {
		t.Fatalf("weaponProtocol 2 clamp failed: rpk=%d scar=%d", p2[first], p2[second])
	}
	p1 := legacyWeaponSnapshotLimit(snapshot, 4)
	if p1[first] != 0 || p1[second] != 0 {
		t.Fatalf("weaponProtocol 1 clamp failed: rpk=%d scar=%d", p1[first], p1[second])
	}
	if snapshot[second] != 8 {
		t.Fatal("legacy clamp mutated original snapshot")
	}
}

func TestArsenalV2OnlineEquipAndMk14OneShotHeadshot(t *testing.T) {
	h := NewHub(floorWorld())
	p1 := &testPeer{}
	p2 := &testPeer{}
	b1, err := h.Join(Hello{Name: "Shooter", Create: true, WeaponProtocol: 3, WeaponBuilds: map[string]WeaponBuild{"mk14": {Magazine: "mk1430"}}}, p1)
	if err != nil {
		t.Fatal(err)
	}
	b2, err := h.Join(Hello{Name: "Target", Room: b1.Room, WeaponProtocol: 3}, p2)
	if err != nil {
		t.Fatal(err)
	}
	h.Handle(b1, Command{Type: "equip", Weapon: "mk14"})
	r := h.Rooms[b1.Room]
	live(h, r)

	h.Lock()
	shooter, target := r.Players[b1.ID], r.Players[b2.ID]
	if shooter.Weapon != 9 || shooter.Ammo[9] != 30 {
		h.Unlock()
		t.Fatalf("expected Mk 14 with 30-rd extended mag, got weapon=%d ammo=%d", shooter.Weapon, shooter.Ammo[9])
	}
	shooter.Motion.Pos = Vec{0, 0, 10}
	shooter.Motion.Ground = true
	shooter.ExtendedADS = 1
	shooter.ProtectedUntil = 0
	shooter.FireAt = 0
	target.Motion.Pos = Vec{0, 0, 0}
	target.ProtectedUntil = 0
	target.HP = 100
	target.History = []History{{Tick: h.TickID, Pos: target.Motion.Pos, Alive: true}}
	tick := h.TickID
	h.Unlock()

	// Fire dead-level at target's head (eye=1.62, head center=1.63 at 10m -> pitch ≈ 0.001)
	h.Handle(b1, Command{Type: "shot", Weapon: "mk14", Tick: tick, Yaw: 0, Pitch: .001, ShotSeq: 1})

	h.Lock()
	defer h.Unlock()
	if target.Alive {
		t.Fatalf("Mk 14 headshot at 10m (54 * 1.9 = 102.6) should eliminate full-HP target, remaining HP=%v", target.HP)
	}
	if shooter.Ammo[9] != 29 {
		t.Fatalf("expected ammo 29 after 1 shot, got %d", shooter.Ammo[9])
	}
}
