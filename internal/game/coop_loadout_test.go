package game

import (
	"math"
	"os"
	"testing"
	"time"
)

func TestFieldPrimaryLifecycle(t *testing.T) {
	if _, err := os.Stat("../../.local/cordon/poses.json"); os.IsNotExist(err) {
		t.Skip("bake CORDON poses first")
	}
	h, err := NewFieldHub("../..")
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"cordon", "cordon-relay"} {
		for slot, entry := range weaponCatalog {
			if entry.id == "pistol" {
				continue
			}
			t.Run(mode+"/"+entry.id, func(t *testing.T) {
				host, err := h.Join(Hello{Create: true, MapID: "cordon-field", ModeID: mode, Name: "QA", Primary: entry.id, WeaponProtocol: 3, RPKBuild: RPKBuild{Magazine: "rpk75"}}, &testPeer{})
				if err != nil {
					t.Fatal(err)
				}
				r := h.Rooms[host.Room]
				h.Handle(host, Command{Type: "start"})
				z := r.Mode.(*zombieCoop)
				p := r.Players[host.ID]
				w := p.weapon(slot)
				if p.Weapon != slot || z.seats[p.ID].primary != slot || p.Ammo[slot] != w.Mag || p.Reserve[slot] != cordonReserveStart || entry.id == "rpk" && w.Mag != 75 {
					t.Fatalf("start weapon=%d ammo=%d/%d expected %d/%d", p.Weapon, p.Ammo[slot], p.Reserve[slot], w.Mag, cordonReserveStart)
				}
				r.Phase = "live"
				r.EndAt = h.Now + 100
				p.FireAt = 0
				h.Handle(host, Command{Type: "shot", Weapon: entry.id, Pitch: .7})
				if p.Ammo[slot] != w.Mag-1 {
					t.Fatal("server rejected first shot")
				}
				z.actors = []zombieActor{{hp: 1000, yaw: -math.Pi}}
				joint := z.cordon.poses[0][0][1]
				hit, _ := z.shot(h, r, p, w, joint.Add(Vec{Z: 2}), Vec{Z: -1}, 4, 1, h.TickID)
				if !hit || z.actors[0].hp >= 1000 {
					t.Fatal("no damage")
				}
				z.actors = nil
				h.Handle(host, Command{Type: "reload"})
				if p.ReloadAt <= h.Now {
					t.Fatal("reload not accepted")
				}
				h.Now = p.ReloadAt + .01
				h.tickRoom(r, time.Now(), false)
				if p.ReloadAt != 0 || p.Ammo[slot] != w.Mag || p.Reserve[slot] != cordonReserveStart-1 {
					t.Fatalf("refill %d/%d", p.Ammo[slot], p.Reserve[slot])
				}
				h.Handle(host, Command{Type: "shot", Weapon: entry.id})
				if p.Ammo[slot] != w.Mag-1 {
					t.Fatal("cannot fire after reload")
				}
				earliest := math.Max(p.FireAt, h.Now+.35)
				h.Handle(host, Command{Type: "reload"})
				h.Handle(host, Command{Type: "equip", Weapon: "pistol"})
				if p.FireAt != earliest || p.ReloadAt != 0 || p.Weapon != weaponSlots["pistol"] {
					t.Fatal("switch inherited the interrupted reload")
				}
				h.Handle(host, Command{Type: "equip", Weapon: entry.id})
				if p.Weapon != slot || p.Ammo[slot] != w.Mag-1 {
					t.Fatal("switch lost primary or refilled magazine")
				}
				peer := p.Peer.(*testPeer)
				h.Handle(host, Command{Type: "reload", Weapon: "pistol", Nonce: 42})
				if event := peer.events[len(peer.events)-1]; p.ReloadAt != 0 || event["type"] != "reload-rejected" || event["nonce"] != float64(42) {
					t.Fatal("stale reload command was applied to a different slot")
				}
				z.stage = 1
				wrong := "ar"
				if entry.id == wrong {
					wrong = "vector"
				}
				h.Handle(host, Command{Type: "equip", Weapon: wrong})
				if event := peer.events[len(peer.events)-1]; p.Weapon != slot || event["type"] != "equip-rejected" || event["primary"] != entry.id {
					t.Fatal("locked seat failed to report the authoritative primary")
				}
				before := p.FireAt
				h.Handle(host, Command{Type: "reload", Weapon: entry.id, Nonce: 43})
				if p.ReloadAt == 0 {
					t.Fatal("expected reload to begin")
				}
				p.ProtectedUntil, p.HurtAt, p.HP = 0, -100, 1
				z.hurt(h, r, p, &zombieActor{}, coopEnemy{Damage: 100})
				if p.Alive || p.ReloadAt != 0 || p.FireAt != before || p.Ammo[slot] != w.Mag-1 {
					t.Fatal("downing a player should abort only the reload")
				}
			})
		}
	}
}

// Older clients send the primary in equip after joining an automatic room.
func TestCoopLateSelectionAndWaveLock(t *testing.T) {
	p := &Player{ID: 1, RPKBuild: RPKBuild{Magazine: "rpk75"}}
	seat := &coopSeat{primary: weaponSlots["ar"]}
	z := &zombieCoop{status: "整备", cordon: &cordonState{}, rules: &coopBalance{}, seats: map[uint32]*coopSeat{p.ID: seat}}
	r := &Room{Phase: "countdown"}
	slot := weaponSlots["rpk"]
	p.Ammo[seat.primary], p.Reserve[seat.primary] = 30, 90
	if !z.equip(r, p, slot) || seat.primary != slot || p.Ammo[slot] != 75 || p.Reserve[slot] != cordonReserveStart || p.Ammo[weaponSlots["ar"]] != 0 {
		t.Fatal("late equipment selection did not replace the default loadout")
	}
	r.Phase, z.stage = "live", 1
	p.Ammo[slot] = 17
	if z.equip(r, p, weaponSlots["vector"]) || !z.equip(r, p, weaponSlots["pistol"]) || !z.equip(r, p, slot) || p.Ammo[slot] != 17 {
		t.Fatal("wave lock must permit the sidearm without replacing or refilling the primary")
	}
}
