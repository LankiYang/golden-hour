package game

import (
	"encoding/json"
	"testing"
	"time"
)

// Count all ten recipients together. Include per-recipient JSON encoding and
// the reliable stream's trailing newline, but no network or queue operations.
type actorGearBenchPeer struct {
	benchPeer
	b                            *testing.B
	gearBytes, events, snapshots int
}

func (p *actorGearBenchPeer) Send(e Event) bool {
	if e["type"] == "actor-gear" {
		data, err := json.Marshal(e)
		if err != nil {
			p.b.Fatal(err)
		}
		p.gearBytes += len(data) + 1
		p.events++
	}
	return true
}

func (p *actorGearBenchPeer) Snapshot([]byte) { p.snapshots++ }

// One operation is a live room tick that emits compact snapshots. In switch
// cases a single player alternates between a custom rifle and sidearm.
func BenchmarkActorGear(b *testing.B) {
	const seats = 10
	builds := map[string]WeaponBuild{
		"ar":     {Optic: "holo", Muzzle: "suppressor", Underbarrel: "angled", Magazine: "ext", Stock: "light"},
		"pistol": {Optic: "reflex", Muzzle: "suppressor", Underbarrel: "laser", Magazine: "ext"},
	}
	for _, tc := range []struct {
		name      string
		optIn     bool
		custom    int
		switchGun bool
	}{
		{"Factory/Off", false, 0, false},
		{"Factory/On", true, 0, false},
		{"Custom/Off", false, seats, false},
		{"Custom/On", true, seats, false},
		{"Switch/Off", false, seats, true},
		{"Switch/OneCustom", true, 1, true},
		{"Switch/AllCustom", true, seats, true},
	} {
		b.Run(tc.name, func(b *testing.B) {
			h := NewHub(floorWorld())
			peer := &actorGearBenchPeer{b: b}
			hello := Hello{Create: true, ActorGear: tc.optIn, WeaponProtocol: len(weaponProtocolLimits),
				ShotAcks: true, CompactSnapshots: true}
			var shooter Binding
			for i := range seats {
				if i >= seats-tc.custom {
					hello.WeaponBuilds = builds
				}
				seat, err := h.Join(hello, peer)
				if err != nil {
					b.Fatal(err)
				}
				shooter = seat
				hello.Create, hello.Room = false, seat.Room
			}
			r := h.Rooms[shooter.Room]
			h.startRound(r)
			h.Now = r.EndAt
			now := h.Started.Add(time.Duration(h.Now * float64(time.Second)))
			for range 16 { // Prime rewind history and the initial reliable view.
				h.TickID += 2
				h.tickRoom(r, now, false)
			}
			for _, p := range r.Players {
				if !p.Alive || p.Bot {
					b.Fatal("expected ten living humans")
				}
			}
			*peer = actorGearBenchPeer{b: b}
			b.ReportAllocs()
			next, other := "pistol", "ar"
			for b.Loop() {
				if tc.switchGun {
					h.Handle(shooter, Command{Type: "equip", Weapon: next})
					next, other = other, next
				}
				h.TickID += 2
				h.tickRoom(r, now, false)
			}
			want := 0
			if tc.switchGun && tc.optIn {
				want = seats * b.N
			}
			if peer.snapshots != seats*b.N || peer.events != want {
				b.Fatalf("got %d snapshots and %d gear events, want %d and %d", peer.snapshots, peer.events, seats*b.N, want)
			}
			b.ReportMetric(float64(peer.gearBytes)/float64(b.N), "gear-B/op")
			b.ReportMetric(float64(peer.gearBytes)/float64(peer.snapshots), "gear-B/peer")
		})
	}
}
