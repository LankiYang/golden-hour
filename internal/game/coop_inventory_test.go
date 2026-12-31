package game

import (
	"encoding/binary"
	"testing"
	"time"
)

func TestCoopRespawnMagazineChange(t *testing.T) {
	for _, mode := range []string{"cordon", "cordon-relay"} {
		t.Run(mode, func(t *testing.T) {
			h, err := NewSoloHub(stadiumFiles(t), "cordon-field", "1")
			if err != nil {
				t.Fatal(err)
			}
			peer := &testPeer{}
			host, err := h.Join(Hello{Create: true, MapID: "cordon-field", ModeID: mode, Primary: "rpk",
				RPKBuild: RPKBuild{Magazine: "rpk75"}, WeaponBuilds: map[string]WeaponBuild{"pistol": {Magazine: "ext"}}}, peer)
			if err != nil {
				t.Fatal(err)
			}
			h.Handle(host, Command{Type: "start"})
			h.Tick(h.Started.Add(3 * time.Second))
			r := h.Rooms[host.Room]
			p, z := r.Players[host.ID], r.Mode.(*zombieCoop)
			main, side := weaponSlots["rpk"], weaponSlots["pistol"]
			check := func(slot, ammo, reserve int) {
				t.Helper()
				if p.Ammo[slot] != ammo || p.Reserve[slot] != reserve {
					t.Fatalf("%s has %d/%d, want %d/%d", Weapons[slot].ID, p.Ammo[slot], p.Reserve[slot], ammo, reserve)
				}
				if slot == p.Weapon {
					row := h.snapshot(r)[SnapshotHeader:]
					if int(row[58]) != slot || int(binary.LittleEndian.Uint16(row[42:])) != ammo ||
						int(binary.LittleEndian.Uint16(row[44:])) != reserve {
						t.Fatal("snapshot and seat inventory differ")
					}
				}
			}

			// Spend one round from each gun. A live edit waits through the
			// next wave if the player is still standing.
			h.Handle(host, Command{Type: "shot", Weapon: "rpk"})
			h.Handle(host, Command{Type: "equip", Weapon: "pistol"})
			h.Now = p.FireAt
			h.Handle(host, Command{Type: "shot", Weapon: "pistol"})
			h.Handle(host, Command{Type: "loadout", RPKBuild: &RPKBuild{Magazine: "rpk40", Optic: "rpkscope"},
				WeaponBuilds: map[string]WeaponBuild{"pistol": {Magazine: "std"}}})
			z.prepare(h, r)
			check(main, 74, 90)
			check(side, 22, 7)
			if p.weapon(main).Mag != 75 || p.weapon(side).Mag != 23 {
				t.Fatal("queued parts took effect before respawn")
			}

			before := len(peer.events)
			p.Alive = false
			z.prepare(h, r)
			if !p.Alive || p.Weapon != side || z.seats[p.ID].primary != main {
				t.Fatal("respawn lost the held sidearm or replaced the primary")
			}
			check(main, 40, 124)
			check(side, 15, 14)
			updates := 0
			for _, e := range peer.events[before:] {
				if e["type"] == "loadout" {
					updates++
					spec := e["weapons"].([]Weapon)
					if spec[main].Mag != 40 || spec[side].Mag != 15 || e["rpkBuild"].(RPKBuild).Optic != "rpkscope" {
						t.Fatal("published specs do not match the new magazines and optic")
					}
				}
			}
			if updates != 1 {
				t.Fatalf("expected one loadout update, got %d", updates)
			}

			// Repeated respawns cannot refill larger magazines. Only a
			// completed reload transfers rounds back from the reserve.
			h.Handle(host, Command{Type: "loadout", RPKBuild: &RPKBuild{Magazine: "rpk75"}})
			for range 2 {
				p.Alive = false
				z.prepare(h, r)
				check(main, 40, 124)
				check(side, 15, 14)
			}
			h.Handle(host, Command{Type: "equip", Weapon: "rpk"})
			h.Now = p.FireAt
			h.Handle(host, Command{Type: "shot", Weapon: "rpk"})
			check(main, 39, 124)
			h.Handle(host, Command{Type: "reload", Weapon: "rpk"})
			if p.ReloadAt <= h.Now {
				t.Fatal("could not reload the larger drum")
			}
			h.Now = p.ReloadAt
			p.finishReloadStep(p.weapon(main))
			check(main, 75, 88)
		})
	}
}

func TestCoopRespawnMagazineLimits(t *testing.T) {
	h, r, squad := stadiumRoom(t, "cordon", 1)
	p, z := r.Players[squad[0].ID], r.Mode.(*zombieCoop)
	main := z.seats[p.ID].primary
	for _, tc := range []struct{ loaded, reserve, wantLoaded, wantReserve int }{
		{45, cordonReserveMax - 3, 30, cordonReserveMax},
		{21, 55, 21, 55},
		{0, 0, 30, 30}, // existing 60-round recovery floor
	} {
		p.WeaponBuilds["ar"] = WeaponBuild{Magazine: "ext"}
		h.Handle(squad[0], Command{Type: "loadout", WeaponBuilds: map[string]WeaponBuild{"ar": {Magazine: "std"}}})
		p.Ammo[main], p.Reserve[main], p.Alive = tc.loaded, tc.reserve, false
		z.prepare(h, r)
		if p.Ammo[main] != tc.wantLoaded || p.Reserve[main] != tc.wantReserve {
			t.Errorf("before %d/%d, got %d/%d, want %d/%d", tc.loaded, tc.reserve, p.Ammo[main], p.Reserve[main], tc.wantLoaded, tc.wantReserve)
		}
	}
}

func TestCoopNextRoundPrimaryAfterPistol(t *testing.T) {
	for _, selected := range []string{"", "m200"} {
		t.Run("postgame-"+selected, func(t *testing.T) {
			h, r, squad := stadiumRoom(t, "cordon", 1)
			p, z := r.Players[squad[0].ID], r.Mode.(*zombieCoop)
			// Legacy clients select their primary by equip after joining.
			h.Handle(squad[0], Command{Type: "equip", Weapon: "rpk"})
			h.Handle(squad[0], Command{Type: "equip", Weapon: "pistol"})
			p.Ammo[p.Weapon] = 7
			h.Disconnect(squad[0])
			host, err := h.Join(Hello{Room: r.ID, Resume: p.Token, Primary: "ar"}, &testPeer{})
			if err != nil {
				t.Fatal(err)
			}
			if p.Weapon != weaponSlots["pistol"] || p.Ammo[p.Weapon] != 7 || z.seats[p.ID].primary != weaponSlots["rpk"] {
				t.Fatal("resume changed the held pistol, its ammo or the seat primary")
			}
			h.end(r)
			want := weaponSlots["rpk"]
			if selected != "" {
				h.Handle(host, Command{Type: "equip", Weapon: selected})
				want = weaponSlots[selected]
			}
			h.Handle(host, Command{Type: "start"})
			if r.Phase != "countdown" || p.Weapon != want || z.seats[p.ID].primary != want {
				t.Fatalf("new round held %s, want %s", Weapons[p.Weapon].ID, Weapons[want].ID)
			}
			if p.Ammo[want] != p.weapon(want).Mag || p.Reserve[want] != cordonReserveStart {
				t.Fatal("new round starting ammo missing")
			}
		})
	}
}
