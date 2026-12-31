package game

import (
	"slices"
	"testing"
)

func TestCoopStateDownedTeammates(t *testing.T) {
	for _, mode := range []string{"cordon", "cordon-relay"} {
		t.Run(mode, func(t *testing.T) {
			var rules coopBalance
			rules.Timing.MissionDeadlineSeconds = 600
			rules.Recovery.ReviveRange = 1.5
			rules.Recovery.ReviveHP = 40
			z := &zombieCoop{
				rules: &rules, status: "整备", deadline: 300,
				cordon:  &cordonState{relay: mode == "cordon-relay"},
				seats:   map[uint32]*coopSeat{1: {}, 8: {downUntil: 80}, 3: {downUntil: 20}},
				actions: make(map[uint32]coopAction),
			}
			z.cordon.setZone("cordon-field", 0)
			z.difficulty.ReviveSeconds = 1
			h := &Hub{Now: 5, TickID: 6}
			r := &Room{Phase: "live", Round: 2, EndAt: 300, Mode: z,
				Map: &MapDefinition{ID: "cordon-field", World: floorWorld()}, Players: make(map[uint32]*Player)}
			for _, id := range []uint32{1, 8, 3, 12} {
				r.Players[id] = &Player{ID: id, Peer: &testPeer{}, Alive: id == 1}
			}
			r.Players[1].HP = 100
			r.Players[8].Motion.Pos.X = 1
			r.Players[3].Motion.Pos.X = .5
			check := func(id uint32, want ...uint32) {
				t.Helper()
				events := r.Players[id].Peer.(*testPeer).events
				if len(events) == 0 || events[len(events)-1]["type"] != "coop-state" {
					t.Fatalf("player %d missing coop-state: %v", id, events)
				}
				state := events[len(events)-1]
				_, present := state["downed"]
				got, _ := state["downed"].([]uint32)
				if present != (len(want) != 0) || !slices.Equal(got, want) {
					t.Fatalf("player %d got %v, want downed %v (omit if empty)", id, state, want)
				}
			}

			z.Tick(h, r)
			check(1, 3, 8)
			check(3, 8)
			check(8, 3)
			check(12, 3, 8) // Joining spectator without a seat or a damage event.
			if _, exists := z.Snapshot(r)["downed"]; exists {
				t.Fatal("per-player list leaked into the room snapshot")
			}
			h.Now += .1
			z.Tick(h, r)
			for id, p := range r.Players {
				if len(p.Peer.(*testPeer).events) != 1 {
					t.Fatalf("extra message to player %d", id)
				}
			}

			r.Players[8].Peer = nil
			r.Players[12].Team = 1
			h.Now += .3
			z.Tick(h, r)
			check(1, 3)
			check(3)
			check(12)
			r.Players[8].Peer = &testPeer{}
			h.Now += .3
			z.Tick(h, r)
			check(8, 3)
			check(1, 3, 8)

			z.HandleCommand(h, r, r.Players[1], Command{Type: "coop-interact"})
			h.Now += 1.1
			z.Tick(h, r)
			if !r.Players[3].Alive {
				t.Fatal("expected the nearest teammate to be revived")
			}
			check(1, 8)
			h.Now = 80
			z.Tick(h, r)
			if r.Players[8].Deaths != 1 {
				t.Fatal("expected the second teammate to bleed out")
			}
			check(1)
		})
	}
}
