package game

import (
	"encoding/json"
	"testing"
	"time"
)

func TestIndividualReloadIsLocalOptIn(t *testing.T) {
	var req Hello
	if err := json.Unmarshal([]byte(`{"create":true,"individualReload":true,"ShellReload":true}`), &req); err != nil || req.ShellReload {
		t.Fatal("the online hello cannot select a different reload rule")
	}
	for _, player := range []*Player{{}, {Bot: true, shellReload: true}} {
		if player.weapon(weaponSlots["shotgun"]).ReloadStep != 0 {
			t.Fatal("legacy player and bot must retain full magazine reloads")
		}
	}
}

func TestShellReloadInterruptions(t *testing.T) {
	for _, action := range []string{"shot", "equip", "melee", "finish", "limited"} {
		t.Run(action, func(t *testing.T) {
			h := NewHub(floorWorld())
			b, err := h.Join(Hello{Create: true, ShellReload: true, WeaponBuilds: map[string]WeaponBuild{"shotgun": {Magazine: "ext"}}}, &testPeer{})
			if err != nil {
				t.Fatal(err)
			}
			h.Handle(b, Command{Type: "equip", Weapon: "shotgun"})
			r := h.Rooms[b.Room]
			live(h, r)
			p := r.Players[b.ID]
			slot := p.Weapon
			p.Ammo[slot] = 0
			if action == "limited" {
				p.Reserve[slot] = 2
			}
			reserve := p.Reserve[slot]
			tick := func(at float64) { h.Tick(h.Started.Add(time.Duration(at * float64(time.Second)))) }
			start := h.Now
			h.Handle(b, Command{Type: "reload", Weapon: "shotgun"})
			tick(start + .30)
			h.Handle(b, Command{Type: "shot", Weapon: "shotgun"})
			if p.Ammo[slot] != 0 || p.Reserve[slot] != reserve || p.ReloadAt == 0 {
				t.Fatal("empty trigger cancelled first insert")
			}
			tick(start + .34)
			if p.Ammo[slot] != 1 || p.Reserve[slot] != reserve-1 || p.ReloadAt == 0 {
				t.Fatal("first shell not inserted independently")
			}
			want, spent := 1, 1
			switch action {
			case "shot":
				h.Handle(b, Command{Type: "shot", Weapon: "shotgun"})
				want = 0
			case "equip":
				h.Handle(b, Command{Type: "equip", Weapon: "pistol"})
			case "melee":
				h.Handle(b, Command{Type: "melee"})
			default:
				want = min(8, reserve)
				spent = want
				for i := 2; i <= want; i++ {
					tick(start + .33*float64(i) + .005)
				}
			}
			tick(start + 3)
			if p.Ammo[slot] != want || p.Reserve[slot] != reserve-spent || p.ReloadAt != 0 {
				t.Fatalf("ammo %d, reserve %d, due %f", p.Ammo[slot], p.Reserve[slot], p.ReloadAt)
			}
		})
	}
}
