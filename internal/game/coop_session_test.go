package game

import (
	"os"
	"testing"
	"testing/fstest"
	"time"
)

// Use the tracked simulation data so these regressions run on a clean checkout,
// without restoring the full client asset package or depending on local maps.
func stadiumFiles(t *testing.T) fstest.MapFS {
	t.Helper()
	files := fstest.MapFS{}
	read := func(dst, src string) {
		data, err := os.ReadFile("../../" + src)
		if err != nil {
			t.Fatal(err)
		}
		files[dst] = &fstest.MapFile{Data: data}
	}
	const field = "content/cordon-field/1/"
	const balance = "docs/design/grayharbor/balance.json"
	read(balance, balance)
	read(".local/cordon/poses.json", field+"poses.json")
	for _, file := range []string{"manifest.json", "world.json", "gameplay.json"} {
		read("maps/cordon-field/1/"+file, field+file)
	}
	return files
}

func TestSoloCordonRequiresRequestedVersion(t *testing.T) {
	if _, err := NewSoloHub(stadiumFiles(t), "cordon-field", "wrong"); err == nil {
		t.Fatal("accepted a different field version")
	}
}

func stadiumRoom(t *testing.T, mode string, members int) (*Hub, *Room, []Binding) {
	t.Helper()
	h, err := NewSoloHub(stadiumFiles(t), "cordon-field", "1")
	if err != nil {
		t.Fatal(err)
	}
	squad := make([]Binding, members)
	hello := Hello{Create: true, MapID: "cordon-field", ModeID: mode}
	for i := range squad {
		squad[i], err = h.Join(hello, &testPeer{})
		if err != nil {
			t.Fatal(err)
		}
		hello = Hello{Room: squad[i].Room}
	}
	h.Handle(squad[0], Command{Type: "start"})
	h.Tick(h.Started.Add(3 * time.Second))
	return h, h.Rooms[squad[0].Room], squad
}

func TestCordonSpectatorsDoNotSustainAbandonedWave(t *testing.T) {
	for _, transition := range []string{"leave", "resume", "expire"} {
		t.Run(transition, func(t *testing.T) {
			h, r, squad := stadiumRoom(t, "cordon", 1)
			for tick := 3*TickRate + 1; tick <= 8*TickRate; tick++ {
				h.Tick(h.Started.Add(time.Duration(tick) * time.Second / TickRate))
			}
			z := r.Mode.(*zombieCoop)
			quick := Hello{Quick: true, MapID: r.Map.ID, ModeID: z.Info().ID}
			late, err := h.Join(quick, &testPeer{})
			if err != nil || late.Room != r.ID || z.seats[late.ID] != nil || len(z.actors) == 0 {
				t.Fatalf("expected admission as spectator during a wave: %v", err)
			}
			host := squad[0]
			p := r.Players[host.ID]
			if transition == "leave" {
				h.Leave(host)
			} else {
				h.Disconnect(host)
			}
			if h.PublicRooms().Rooms[0].Joinable || h.quickRoom(r.Map.ID, z.Info().ID, "") != nil {
				t.Fatal("room with only spectators still offers new seats")
			}
			if _, err := h.Join(Hello{Room: r.ID}, &testPeer{}); err == nil {
				t.Fatal("stale lobby selection joined a room without active seats")
			}
			if transition != "leave" {
				h.Tick(p.Disconnected.Add(25 * time.Second))
				if r.Phase != "live" || r.Players[host.ID] != p {
					t.Fatal("recoverable disconnect ended the round")
				}
				if transition == "resume" {
					b, err := h.Join(Hello{Room: r.ID, Resume: p.Token}, &testPeer{})
					if err != nil || b.ID != p.ID || !p.Alive || !h.PublicRooms().Rooms[0].Joinable {
						t.Fatalf("resume did not reopen the room: %v", err)
					}
					return
				}
			}
			h.Tick(h.Started.Add(65 * time.Second))
			if r.Phase != "over" || r.Winner == 0 || r.Players[host.ID] != nil {
				t.Fatalf("abandoned match did not end: phase=%s, winner=%d", r.Phase, r.Winner)
			}
			h.Handle(late, Command{Type: "start"})
			if r.Phase != "countdown" || !r.Players[late.ID].Alive || z.seats[late.ID] == nil {
				t.Fatal("the remaining spectator could not start a new round")
			}
		})
	}
}

func TestModeSeatExpiryMatchesResume(t *testing.T) {
	for _, mode := range []string{"tdm", "cordon", "cordon-relay"} {
		t.Run(mode, func(t *testing.T) {
			var h *Hub
			var r *Room
			var guest Binding
			grace := 20 * time.Second
			if mode == "tdm" {
				h, _, guest, r = pair(t)
			} else {
				var squad []Binding
				h, r, squad = stadiumRoom(t, mode, 2)
				guest = squad[1]
				grace = 60 * time.Second
			}
			p := r.Players[guest.ID]
			resume := Hello{Room: r.ID, Resume: p.Token}
			for _, age := range []time.Duration{19 * time.Second, 21 * time.Second, 61 * time.Second} {
				h.Disconnect(guest)
				p.Disconnected = time.Now().Add(-age)
				restored, err := h.Join(resume, &testPeer{})
				if age > grace {
					if err == nil {
						t.Fatalf("expired resume accepted at %v", age)
					}
					h.prepareTick(time.Now())
					if r.Players[p.ID] != nil {
						t.Fatalf("expired seat still held at %v", age)
					}
					break
				}
				if err != nil || restored.ID != guest.ID {
					t.Fatalf("resume at %v: %v", age, err)
				}
				guest = restored
			}
		})
	}
}

func TestCordonEmptyRoomExpiresIndependentlyOfReservedSeat(t *testing.T) {
	h, r, squad := stadiumRoom(t, "cordon", 1)
	h.Disconnect(squad[0])
	p := r.Players[squad[0].ID]
	h.Tick(p.Disconnected.Add(5 * time.Second))
	h.Tick(p.Disconnected.Add(34 * time.Second))
	if h.Rooms[r.ID] == nil {
		t.Fatal("room expired before the empty-room grace elapsed")
	}
	h.Tick(p.Disconnected.Add(36 * time.Second))
	if h.Rooms[r.ID] != nil {
		t.Fatal("empty room kept for the full seat reservation period")
	}
}

func TestCordonReviveKeepsOriginalTeammate(t *testing.T) {
	for _, change := range []string{"closer teammate", "out of range", "disconnect", "already rescued"} {
		t.Run(change, func(t *testing.T) {
			h, r, squad := stadiumRoom(t, "cordon", 3)
			z := r.Mode.(*zombieCoop)
			rescuer, first, second := r.Players[squad[0].ID], r.Players[squad[1].ID], r.Players[squad[2].ID]
			for _, p := range []*Player{first, second} {
				p.Alive, p.HP = false, 0
				z.seats[p.ID].downUntil = h.Now + 30
			}
			first.Motion.Pos = rescuer.Motion.Pos.Add(Vec{X: -.5})
			second.Motion.Pos = rescuer.Motion.Pos.Add(Vec{X: .5})
			if id := z.reviveTarget(h, r, rescuer); id != first.ID {
				t.Fatalf("equidistant targets should prefer lower ID, got %d", id)
			}
			first.Motion.Pos = rescuer.Motion.Pos.Add(Vec{X: -1})
			h.Handle(squad[0], Command{Type: "coop-interact"})
			action := z.actions[rescuer.ID]
			if action.target != second.ID {
				t.Fatal("the nearest teammate was not selected")
			}
			switch change {
			case "closer teammate":
				first.Motion.Pos = rescuer.Motion.Pos.Add(Vec{X: -.25})
			case "out of range":
				second.Motion.Pos.X += 3
			case "disconnect":
				h.Disconnect(squad[2])
			case "already rescued":
				z.seats[second.ID].downUntil = 0
				second.Alive = true
			}
			for h.Now <= action.until {
				h.Now += Step
				z.tickActions(h, r)
			}
			if first.Alive || z.actions[rescuer.ID].key != "" {
				t.Fatal("revive leaked to the other teammate or remained pending")
			}
			if change == "closer teammate" {
				if !second.Alive || z.seats[rescuer.ID].rescued != 1 {
					t.Fatal("a closer teammate interrupted the rescue")
				}
			} else if z.seats[rescuer.ID].rescued != 0 {
				t.Fatal("invalid target granted a rescue")
			}
		})
	}
}
