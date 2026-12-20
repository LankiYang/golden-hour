package game

import (
	"reflect"
	"testing"
)

func TestWeaponCatalogSlots(t *testing.T) {
	reversed := make([]Weapon, numWeapons)
	for i, w := range Weapons {
		reversed[numWeapons-1-i] = w
		slot, ok := WeaponWireID(w.ID)
		if !ok || int(slot) != i {
			t.Fatalf("%s: snapshot slot %d, event slot %d (found %t)", w.ID, i, slot, ok)
		}
		if _, registered := buildChoices[w.ID]; !registered || weaponCatalog[i].buildField == "" {
			t.Fatalf("%s: inconsistent build channel", w.ID)
		}
	}
	if !reflect.DeepEqual(registerWeapons(reversed), Weapons) {
		t.Fatal("changing server declaration order changed wire order")
	}
	if _, ok := WeaponWireID("unknown"); ok {
		t.Fatal("unknown weapon mapped to a valid slot")
	}
}

func TestWeaponCatalogRejectsDrift(t *testing.T) {
	for _, bad := range []string{"unknown", Weapons[0].ID} {
		t.Run(bad, func(t *testing.T) {
			defs := append([]Weapon(nil), Weapons...)
			defs[1].ID = bad
			defer func() {
				if recover() == nil {
					t.Fatal("inconsistent weapon catalog accepted")
				}
			}()
			registerWeapons(defs)
		})
	}
}

func TestProtocolCompatibilityBoundaries(t *testing.T) {
	for version, limit := range map[int]int{-1: 4, 0: 4, 1: 4, 2: 6, 3: 10, 100: numWeapons} {
		packet := make([]byte, SnapshotHeader+SnapshotPlayer)
		packet[13] = 1
		for slot := range weaponCatalog {
			packet[SnapshotHeader+58] = byte(slot)
			got := snapshotForWeaponProtocol(packet, version)[SnapshotHeader+58]
			want := byte(slot)
			if slot >= limit {
				want = 0
			}
			if got != want || packet[SnapshotHeader+58] != byte(slot) {
				t.Fatalf("protocol %d, slot %d: got %d, want %d", version, slot, got, want)
			}
		}
	}
}

func TestLoadoutPublishesOneConsistentState(t *testing.T) {
	for _, phase := range []string{"lobby", "over", "live"} {
		t.Run(phase, func(t *testing.T) {
			peer := &testPeer{}
			p := &Player{Peer: peer, WeaponBuilds: normalizeExtendedBuilds(nil)}
			cmd := Command{M200Build: &M200Build{Optic: "m200long"}, RPKBuild: &RPKBuild{Optic: "rpkscope"},
				WeaponBuilds: map[string]WeaponBuild{"acr": {Optic: "acrreflex"}}}
			if phase != "live" {
				cmd.WeaponBuilds["vector"] = WeaponBuild{Optic: "vecholo"}
			}
			p.updateLoadout(phase, cmd)
			if phase == "live" {
				p.updateLoadout(phase, Command{WeaponBuilds: map[string]WeaponBuild{"vector": {Optic: "vecholo"}}})
				if len(peer.events) != 0 || p.WeaponBuilds["acr"].Optic == "acrreflex" {
					t.Fatal("queued changes visible before spawn")
				}
				p.applyPendingLoadout()
			}
			p.applyPendingLoadout()
			if len(peer.events) != 1 {
				t.Fatalf("loadout events = %d, want 1", len(peer.events))
			}
			e := peer.events[0]
			builds := e["weaponBuilds"].(map[string]WeaponBuild)
			if e["type"] != "loadout" || e["m200Build"] != cmd.M200Build.normalized() ||
				e["rpkBuild"] != cmd.RPKBuild.normalized() || builds["acr"].Optic != "acrreflex" ||
				builds["vector"].Optic != "vecholo" || !reflect.DeepEqual(e["weapons"], p.weapons()) {
				t.Fatal("missing or stale build in loadout")
			}
		})
	}
}
