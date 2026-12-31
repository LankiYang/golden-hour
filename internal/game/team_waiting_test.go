package game

import (
	"bytes"
	"encoding/binary"
	"testing"
	"time"
)

func checkTeamWaitingPeer(t *testing.T, peer *testPeer, seat Binding) {
	t.Helper()
	if len(peer.events) < 2 || peer.events[0]["type"] != "welcome" || peer.events[0]["id"] != seat.ID || peer.events[1]["type"] != "room" {
		t.Fatalf("seat %d did not receive its welcome and initial roster", seat.ID)
	}
	for _, e := range peer.events {
		switch e["type"] {
		case "welcome":
			if _, ok := e["completedShots"]; ok {
				t.Fatal("waiting seat received another round's shot totals")
			}
		case "room":
			if e["room"] != seat.Room || e["phase"] != "lobby" || e["scores"] != [2]int{} || e["winner"] != -1 {
				t.Fatalf("seat %d saw phase=%v scores=%v winner=%v while waiting", seat.ID, e["phase"], e["scores"], e["winner"])
			}
		case "round-end", "round-start", "live":
			t.Fatalf("waiting seat %d received premature %v", seat.ID, e["type"])
		}
	}
	// The transport watchdog needs regular snapshots even in the lobby.
	// Old clients can also start their outro on a binary over snapshot.
	if data := peer.data; len(data) < SnapshotHeader || data[12] != 0 {
		t.Fatalf("seat %d missing a lobby snapshot while waiting", seat.ID)
	}
}

func TestTeamWaitingSeatDuringResults(t *testing.T) {
	registry := mapRegistry{TeamVariants: []teamVariant{{ID: "blitz", Name: "速战", TimeLimit: 120, ScoreLimit: 12}}}
	yard := MapDefinition{ID: "yard", Name: "Yard", Version: "1", ClientScene: "yard", World: floorWorld(),
		Spawns: Spawns, AllowedModes: []string{"tdm", "blitz", "hardpoint"},
		Anchors: map[string][]Vec{"hp-a": {{X: -8}}, "hp-b": {{}}, "hp-c": {{X: 8}}}}
	catalog, err := NewCatalog([]MapDefinition{yard}, registry.teamModes(), yard.ID, "tdm")
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range yard.AllowedModes {
		for _, policy := range []RoomStartPolicy{StartByHost, StartAutomatic} {
			t.Run(mode+"/"+string(policy), func(t *testing.T) {
				h, err := NewHubWithCatalog(catalog)
				if err != nil {
					t.Fatal(err)
				}
				join := func(hello Hello) (Binding, *testPeer) {
					t.Helper()
					peer := &testPeer{}
					b, err := h.Join(hello, peer)
					if err != nil {
						t.Fatal(err)
					}
					return b, peer
				}
				tick := func(ms int) { h.Tick(h.Started.Add(time.Duration(ms) * time.Millisecond)) }
				host, member := join(Hello{ModeID: mode, Create: policy == StartByHost, Quick: policy == StartAutomatic})
				r := h.Rooms[host.Room]
				if policy == StartByHost {
					h.Handle(host, Command{Type: "start"})
				}
				tick(3000)
				final := [2]int{r.ScoreLimit, 7}
				r.Scores = final
				r.Players[host.ID].Kills, r.Players[host.ID].Score = 3, 300
				h.end(r)
				before := len(member.events)

				// Exercise the initial private roster, later broadcasts and a
				// resume. The second newcomer shares the original host's team.
				first, legacy := join(Hello{Room: r.ID})
				tick(4000)
				checkTeamWaitingPeer(t, legacy, first)
				token, ok := legacy.events[0]["resume"].(string)
				if !ok || token == "" {
					t.Fatal("missing resume token")
				}
				h.Disconnect(first)
				back, resumed := join(Hello{Room: r.ID, Resume: token, RoundStats: true})
				if back.ID != first.ID {
					t.Fatal("resume replaced the waiting seat")
				}
				second, guest := join(Hello{Room: r.ID})
				tick(5000)
				tick(7500)
				if policy == StartByHost {
					tick(8000) // The result window has passed but nobody requested a start.
				}
				checkTeamWaitingPeer(t, resumed, back)
				checkTeamWaitingPeer(t, guest, second)
				list := h.PublicRooms().Rooms
				if len(list) != 1 || list[0].Room != r.ID || list[0].Phase != "over" ||
					r.Phase != "over" || r.Round != 1 || r.Scores != final || r.Winner != 0 {
					t.Fatalf("private waiting view changed the match or directory: %s %v %+v", r.Phase, r.Scores, list)
				}
				updates := 0
				for _, e := range member.events[before:] {
					if e["type"] == "room" {
						updates++
						if e["phase"] != "over" || e["scores"] != final || e["winner"] != 0 {
							t.Fatalf("participant lost final results: phase=%v scores=%v winner=%v", e["phase"], e["scores"], e["winner"])
						}
						found := false
						for _, p := range e["players"].([]Event) {
							if p["id"] == host.ID {
								found = p["kills"] == 3 && p["score"] == 300
							}
						}
						if !found {
							t.Fatal("participant lost personal results")
						}
					}
				}
				if updates == 0 {
					t.Fatal("participant did not receive roster changes")
				}

				if policy == StartByHost {
					h.Handle(host, Command{Type: "start"})
				} else {
					tick(8000) // Both direct joins should produce a single automatic restart.
				}
				tick(8100)
				for _, peer := range []*testPeer{resumed, guest} {
					if len(peer.data) < SnapshotHeader || peer.data[12] != 1 {
						t.Fatal("waiting seat did not start receiving snapshots at countdown")
					}
				}
				tick(11200)
				tick(11300)
				for _, peer := range []*testPeer{member, resumed, guest} {
					starts, countdown, live := 0, false, false
					for _, e := range peer.events {
						if e["round"] != uint64(2) {
							continue
						}
						if e["type"] == "round-start" {
							starts++
						}
						if e["type"] == "room" && e["phase"] == "countdown" && e["scores"] == [2]int{} && e["winner"] == -1 {
							countdown = true
						}
						if e["type"] == "room" && e["phase"] == "live" {
							live = true
						}
					}
					if starts != 1 || !countdown || !live || len(peer.data) < SnapshotHeader || peer.data[12] != 2 {
						t.Fatalf("missing or duplicate rematch delivery: starts=%d countdown=%v live=%v", starts, countdown, live)
					}
				}
			})
		}
	}
}

func TestTeamWaitingSnapshotViews(t *testing.T) {
	h, room, host := teamResultRoom(t, "tdm", false)
	player := room.Players[host.ID]
	player.Kills, player.Deaths, player.Score = 8, 3, 825
	player.shotReceived = 17
	viewer := player.Peer.(*testPeer)
	guest := func(acks, compact bool) *testPeer {
		t.Helper()
		peer := &testPeer{}
		_, err := h.Join(Hello{Room: room.ID, WeaponProtocol: len(weaponProtocolLimits), ShotAcks: acks, CompactSnapshots: compact}, peer)
		if err != nil {
			t.Fatal(err)
		}
		return peer
	}
	raw, withAck, compact := guest(false, false), guest(true, false), guest(true, true)
	h.Tick(h.Started.Add(4 * time.Second))
	if len(raw.data) < SnapshotHeader || len(viewer.data) != len(raw.data) {
		t.Fatal("waiting and participating seats need heartbeats with the same roster")
	}
	if viewer.data[12] != 3 || viewer.data[22] != 0 || binary.LittleEndian.Uint16(viewer.data[14:]) != uint16(room.ScoreLimit) {
		t.Fatal("waiting view changed the participant's result")
	}
	if raw.data[12] != 0 || raw.data[22] != 255 || binary.LittleEndian.Uint64(raw.data[14:]) != 0 {
		t.Fatal("waiting view contains a phase, winner, score or countdown from the previous match")
	}
	found := false
	for i := 0; i < int(raw.data[13]); i++ {
		at := SnapshotHeader + i*SnapshotPlayer
		if !bytes.Equal(raw.data[at:at+8], viewer.data[at:at+8]) || !bytes.Equal(raw.data[at+46:at+52], make([]byte, 6)) {
			t.Fatal("waiting packet lost seat or input identity, or kept previous player stats")
		}
		if binary.LittleEndian.Uint32(viewer.data[at:]) == host.ID {
			found = true
			if binary.LittleEndian.Uint16(viewer.data[at+46:]) != 8 || binary.LittleEndian.Uint16(viewer.data[at+50:]) != 825 {
				t.Fatal("waiting packet overwrote the host's own results")
			}
		}
	}
	if !found || !bytes.Equal(withAck.data, snapshotWithShotAcks(room, raw.data)) || !bytes.Equal(compact.data, compactSnapshot(withAck.data)) {
		t.Fatal("mixed waiting clients did not receive the same roster and negotiated packet layout")
	}
	for _, event := range raw.events {
		if event["type"] == "room" {
			for _, row := range event["players"].([]Event) {
				if row["kills"] != 0 || row["deaths"] != 0 || row["score"] != 0 {
					t.Fatal("waiting roster kept previous match statistics")
				}
			}
		}
	}
}
