package game

import "testing"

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

func TestM200WeaponDefinitionUsesFiveRoundPrecisionRifleStats(t *testing.T) {
	weapon := Weapons[4]
	if weapon.ID != "m200" || weapon.Mag != 5 || weapon.Reserve != 25 || weapon.Pellets != 1 {
		t.Fatalf("unexpected M200 ammunition profile: %+v", weapon)
	}
	if weapon.Damage != 86 || weapon.MinDamage != 64 || weapon.FalloffStart != 70 || weapon.Range != 180 || weapon.Interval < 1.5 {
		t.Fatalf("unexpected M200 ballistic profile: %+v", weapon)
	}
}

func TestM200BodyAndHeadDamageAtCloseRange(t *testing.T) {
	h, shooterBinding, victimBinding, room := pair(t)
	live(h, room)
	shooter, victim := room.Players[shooterBinding.ID], room.Players[victimBinding.ID]
	shooter.Motion = Motion{Pos: Vec{}, Ground: true}
	victim.Motion = Motion{Pos: Vec{Z: -20}, Ground: true}
	shooter.Weapon = 4
	shooter.Ammo[4] = Weapons[4].Mag
	shooter.ProtectedUntil, victim.ProtectedUntil = 0, 0
	shooter.History, victim.History = nil, nil

	h.shoot(room, shooter, Command{Type: "shot", Weapon: "m200", Pitch: -.04})
	if victim.HP != 14 || shooter.Ammo[4] != 4 {
		t.Fatalf("M200 body shot should deal 86 damage and spend one round: hp=%v ammo=%d", victim.HP, shooter.Ammo[4])
	}

	h.Now += Weapons[4].Interval
	shooter.FireAt = h.Now
	h.shoot(room, shooter, Command{Type: "shot", Weapon: "m200", Pitch: 0})
	if victim.Alive || shooter.Ammo[4] != 3 {
		t.Fatalf("M200 head shot should finish the target: alive=%v ammo=%d", victim.Alive, shooter.Ammo[4])
	}
}
