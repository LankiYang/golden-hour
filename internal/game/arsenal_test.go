package game

import (
	"encoding/binary"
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
	if acr.Mag != 45 || acr.Reserve != 180 || math.Abs(acr.FalloffEnd-56*.92) > 1e-6 || acr.Range != 145 {
		t.Fatalf("unexpected ACR build stats: %+v", acr)
	}
	vec := p.weapon(7)
	if vec.Mag != 40 || vec.Reserve != 200 || math.Abs(vec.FalloffEnd-28*.90) > 1e-6 || vec.Range != 140 {
		t.Fatalf("unexpected Vector build stats: %+v", vec)
	}
	scar := p.weapon(8)
	if scar.Mag != 30 || scar.Reserve != 120 || math.Abs(scar.FalloffEnd-52*.92) > 1e-6 || scar.Range != 155 {
		t.Fatalf("unexpected SCAR-H build stats: %+v", scar)
	}
	mk14 := p.weapon(9)
	if mk14.Mag != 20 || mk14.Reserve != 100 || math.Abs(mk14.Reload-2.6*.78) > 1e-6 || math.Abs(mk14.FalloffEnd-68*.92) > 1e-6 {
		t.Fatalf("unexpected Mk 14 build stats: %+v", mk14)
	}
	// Shared base definitions must never be mutated
	for i, base := range bases {
		if Weapons[6+i] != base {
			t.Fatalf("shared base weapon %s mutated: %+v vs %+v", base.ID, Weapons[6+i], base)
		}
	}

	// The selected builds exercise every modifier slot, including combined
	// movement bonuses and penalties. Check the first ADS tick before clamping.
	for _, want := range []struct {
		id                         string
		mobility, adsMove, adsTime float64
	}{
		{"acr", .93 * 1.05, .85 * 1.06, .24 * 1.03 * 1.04 * .93 * 1.05},
		{"vector", 1.03 * 1.06, .96 * 1.08, .16 * .95 * 1.04 * 1.06 * .90},
		{"scar", .86 * .97 * 1.05, .74 * .90 * 1.06, .27 * 1.12 * 1.05 * 1.06 * .94},
		{"mk14", .83 * 1.06 * 1.05, .70 * .84 * 1.07, .29 * 1.16 * 1.05 * .92 * .93},
	} {
		p.Weapon, p.ExtendedADS = weaponSlots[want.id], 0
		mobility, adsMove := p.weaponMovement()
		p.updateExtendedAim(ButtonADS)
		if math.Abs(mobility-want.mobility) > 1e-9 || math.Abs(adsMove-want.adsMove) > 1e-9 ||
			math.Abs(p.ExtendedADS-Step/want.adsTime) > 1e-9 {
			t.Errorf("%s movement %v, ADS movement %v, first ADS tick %v", want.id, mobility, adsMove, p.ExtendedADS)
		}
	}
	p.ExtendedADS = 0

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

func TestArsenalV2OnlineEquipAndMk14TwoTapHeadshotBalance(t *testing.T) {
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

	// Shot 1: dead-level headshot (46 * 1.8 = 82.8) — must NOT 1-tap full HP at 340 RPM
	h.Handle(b1, Command{Type: "shot", Weapon: "mk14", Tick: tick, Yaw: 0, Pitch: .001, ShotSeq: 1})

	h.Lock()
	if !target.Alive || math.Abs(target.HP-(100-46*1.8)) > .2 {
		hp, alive := target.HP, target.Alive
		h.Unlock()
		t.Fatalf("Mk 14 headshot at 10m should deal 82.8 (leaving 17.2 HP, no 1-tap), got alive=%v hp=%.2f", alive, hp)
	}
	// Shot 2: follow-up torso shot (46 dmg) eliminates cleanly -> crisp 2-tap reward for 1HS+1Body
	h.Now += Weapons[9].Interval + .01
	shooter.FireAt = 0
	h.Unlock()
	h.Handle(b1, Command{Type: "shot", Weapon: "mk14", Tick: tick, Yaw: 0, Pitch: -.05, ShotSeq: 2})

	h.Lock()
	defer h.Unlock()
	if target.Alive {
		t.Fatalf("Mk 14 1HS+1Body follow-up should eliminate target, remaining HP=%v", target.HP)
	}
	if shooter.Ammo[9] != 28 {
		t.Fatalf("expected ammo 28 after 2 shots, got %d", shooter.Ammo[9])
	}
}

func TestAll10WeaponsBalanceAndFalloffHierarchy(t *testing.T) {
	byID := map[string]Weapon{}
	for _, w := range Weapons {
		byID[w.ID] = w
	}
	ttk := func(id string, dist float64) float64 {
		w := byID[id]
		stk := math.Ceil(100 / (w.damageAt(dist) * float64(w.Pellets)))
		return (stk - 1) * w.Interval
	}
	if !(ttk("vector", 8) < ttk("smg", 8) && ttk("smg", 10) < ttk("ar", 10)) {
		t.Fatalf("CQB hierarchy violated: vector=%.3fs smg=%.3fs ar=%.3fs", ttk("vector", 8), ttk("smg", 10), ttk("ar", 10))
	}
	if !(ttk("ar", 30) < ttk("smg", 30) && ttk("acr", 40) < ttk("ar", 40) && ttk("acr", 30) < ttk("vector", 30)) {
		t.Fatalf("Mid/long rifle hierarchy violated: ar30=%.3f smg30=%.3f acr40=%.3f ar40=%.3f", ttk("ar", 30), ttk("smg", 30), ttk("acr", 40), ttk("ar", 40))
	}
	if math.Ceil(100/byID["scar"].damageAt(15)) != 3 || math.Ceil(100/byID["scar"].damageAt(40)) != 4 {
		t.Fatalf("SCAR-H must be 3-shot mid and 4-shot long: 15m=%.1f 40m=%.1f", byID["scar"].damageAt(15), byID["scar"].damageAt(40))
	}
	if math.Ceil(100/byID["rpk"].damageAt(20)) != 4 {
		t.Fatalf("RPK must be 4-shot close-mid, dmg@20m=%.1f", byID["rpk"].damageAt(20))
	}
	if byID["mk14"].damageAt(10)*byID["mk14"].Head >= 100 || byID["mk14"].damageAt(70)*(1+byID["mk14"].Head) < 100 {
		t.Fatalf("Mk 14 headshot balance broken: hs@10m=%.1f 1hs+1b@70m=%.1f", byID["mk14"].damageAt(10)*byID["mk14"].Head, byID["mk14"].damageAt(70)*(1+byID["mk14"].Head))
	}
}

func TestFirstSnapshotIncludesSelectedPrimaryAndMagazine(t *testing.T) {
	h := NewHub(floorWorld())
	current := len(weaponProtocolLimits)
	host, err := h.Join(Hello{Quick: true, Name: "test", WeaponProtocol: current, Primary: "scar",
		WeaponBuilds: map[string]WeaponBuild{"scar": {Magazine: "scar30"}}}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	assertSlot := func(binding Binding, id string, mag int) {
		t.Helper()
		p := r.Players[binding.ID]
		if p.Weapon != weaponSlots[id] || p.Ammo[p.Weapon] != mag {
			t.Fatalf("before equip got %s/%d, want %s/%d", Weapons[p.Weapon].ID, p.Ammo[p.Weapon], id, mag)
		}
		packet := h.snapshot(r)
		found := false
		for i := 0; i < int(packet[13]); i++ {
			row := packet[SnapshotHeader+i*SnapshotPlayer:]
			if binary.LittleEndian.Uint32(row) == binding.ID {
				found = true
				if int(row[58]) != p.Weapon || int(binary.LittleEndian.Uint16(row[42:])) != mag {
					t.Fatal("wrong first snapshot")
				}
			}
		}
		if !found {
			t.Fatal("missing player")
		}
	}
	assertSlot(host, "scar", 30)
	r.Phase = "live"
	r.EndAt = 500
	h.Now = 10
	join := func(primary string, protocol int) Binding {
		t.Helper()
		b, err := h.Join(Hello{Room: r.ID, Name: "late", Primary: primary, WeaponProtocol: protocol,
			WeaponBuilds: map[string]WeaponBuild{"vector": {Magazine: "vec40"}}}, &testPeer{})
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	late := join("vector", current)
	assertSlot(late, "vector", 40)
	for _, id := range []string{"", "pistol", "unlisted"} {
		assertSlot(join(id, current), "ar", Weapons[0].Mag)
	}
	assertSlot(join("vector", 1), "ar", Weapons[0].Mag)
	// A fresh hello may describe the menu loadout. A resumed seat instead owns
	// the gun and exact ammunition it had when the transport was interrupted.
	p := r.Players[late.ID]
	p.Weapon = weaponSlots["pistol"]
	p.Ammo[p.Weapon] = 7
	restored, err := h.Join(Hello{Room: r.ID, Resume: p.Token, Primary: "scar", WeaponProtocol: current}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	assertSlot(restored, "pistol", 7)
}
