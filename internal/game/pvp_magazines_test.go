package game

import (
	"encoding/json"
	"testing"
	"time"
)

func TestPvPMagazinesThroughSpawnAndReload(t *testing.T) {
	const request = `{
		"type":"hello", "name":"Armorer", "create":true, "weaponProtocol":3,
		"weaponBuilds":{
			"ar":{"magazine":"ext"}, "smg":{"magazine":"ext"},
			"shotgun":{"magazine":"ext"}, "pistol":{"magazine":"ext"},
			"acr":{"magazine":"acr45"}, "vector":{"magazine":"vec40"},
			"scar":{"magazine":"scar30","optic":"scarholo"}, "mk14":{"magazine":"mk1430"}
		},
		"m200Build":{"magazine":"m200ext"}, "rpkBuild":{"magazine":"rpk75"}
	}`
	want := map[string]int{"ar": 45, "smg": 48, "shotgun": 8, "pistol": 23, "m200": 8, "rpk": 75, "acr": 45, "vector": 40, "scar": 30, "mk14": 30}
	for slot, base := range Weapons {
		t.Run(base.ID, func(t *testing.T) {
			var hello Hello
			if err := json.Unmarshal([]byte(request), &hello); err != nil {
				t.Fatal(err)
			}
			h := NewHub(floorWorld())
			peer := &testPeer{}
			b, err := h.Join(hello, peer)
			if err != nil {
				t.Fatal(err)
			}
			if len(peer.events) == 0 || peer.events[0]["type"] != "welcome" {
				t.Fatal("missing welcome")
			}
			capacity := peer.events[0]["weapons"].([]Weapon)[slot].Mag
			h.Handle(b, Command{Type: "equip", Weapon: base.ID})
			r := h.Rooms[b.Room]
			live(h, r)
			player := r.Players[b.ID]
			if player.Weapon != slot {
				t.Fatalf("wrong weapon %d", player.Weapon)
			}
			spawned := player.Ammo[slot]
			player.Ammo[slot] = 0
			h.Handle(b, Command{Type: "reload", Weapon: base.ID})
			if player.ReloadAt == 0 {
				t.Fatal("reload rejected")
			}
			h.Tick(h.Started.Add(time.Duration((player.ReloadAt + .1) * float64(time.Second))))
			reloaded := player.Ammo[slot]
			expected := want[base.ID]
			if capacity != expected || spawned != expected || reloaded != expected {
				t.Errorf("welcome=%d spawn=%d reload=%d want=%d", capacity, spawned, reloaded, expected)
			}
		})
	}
}

func TestPvPMidroundMagazineTiming(t *testing.T) {
	h, _, _, r := pair(t)
	live(h, r)
	slot := weaponSlots["smg"]
	ext := map[string]WeaponBuild{"smg": {Magazine: "ext"}}
	b, err := h.Join(Hello{Room: r.ID, Name: "Late", WeaponProtocol: 3, WeaponBuilds: ext}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	p := r.Players[b.ID]
	if p.Ammo[slot] != 48 {
		t.Fatalf("late join ignored extended magazine: %d", p.Ammo[slot])
	}
	p.Ammo[slot] = 7
	h.Handle(b, Command{Type: "loadout", WeaponBuilds: map[string]WeaponBuild{"smg": {Magazine: "std"}}})
	if p.Ammo[slot] != 7 || p.weapon(slot).Mag != 48 {
		t.Fatal("mid-life change modified current ammunition")
	}
	h.spawn(r, p)
	if p.Ammo[slot] != 32 {
		t.Fatalf("standard magazine not restored on spawn: %d", p.Ammo[slot])
	}
	h.Handle(b, Command{Type: "loadout", WeaponBuilds: ext})
	h.spawn(r, p)
	if p.Ammo[slot] != 48 {
		t.Fatalf("extended magazine not restored on spawn: %d", p.Ammo[slot])
	}
}
