package game

import (
	"testing"
	"time"
)

// Exercise the shared rules with an explicitly registered team variant.
// The host uses the original hello without scene or statistics options.
func teamResultRoom(t *testing.T, mode string, quick bool) (*Hub, *Room, Binding) {
	t.Helper()
	registry := mapRegistry{TeamVariants: []teamVariant{{ID: "blitz", Name: "速战", TimeLimit: 120, ScoreLimit: 12}}}
	yard := MapDefinition{ID: "yard", Name: "Yard", Version: "1", ClientScene: "yard", World: floorWorld(),
		Spawns: Spawns, AllowedModes: []string{"tdm", "blitz"}}
	catalog, err := NewCatalog([]MapDefinition{yard}, registry.teamModes(), yard.ID, "tdm")
	if err != nil {
		t.Fatal(err)
	}
	h, err := NewHubWithCatalog(catalog)
	if err != nil {
		t.Fatal(err)
	}
	host, err := h.Join(Hello{Create: !quick, Quick: quick, ModeID: mode}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	if !quick {
		if r.Phase != "lobby" || r.Round != 0 {
			t.Fatal("manual room started without its host")
		}
		h.Handle(host, Command{Type: "start"})
	}
	if r.Phase != "countdown" || r.Round != 1 || r.EndAt != 3 || r.restartQueued {
		t.Fatal("result window delayed the first countdown")
	}
	h.Tick(h.Started.Add(3 * time.Second))
	if r.Phase != "live" {
		t.Fatal("first countdown failed to reach live play")
	}
	r.Scores = [2]int{r.ScoreLimit, 7}
	h.end(r)
	return h, r, host
}

func TestTeamResultsQueueOneRestart(t *testing.T) {
	for _, mode := range []string{"tdm", "blitz"} {
		t.Run(mode, func(t *testing.T) {
			h, r, host := teamResultRoom(t, mode, false)
			guest, err := h.Join(Hello{Room: r.ID}, &testPeer{})
			if err != nil {
				t.Fatal(err)
			}
			h.Handle(guest, Command{Type: "start"})
			if r.restartQueued {
				t.Fatal("guest queued a restart in a host room")
			}
			for _, ms := range []int{0, 2600, 4599} {
				h.Tick(h.Started.Add(3*time.Second + time.Duration(ms)*time.Millisecond))
				h.Handle(host, Command{Type: "start"})
				if r.Phase != "over" || r.Round != 1 || !r.restartQueued || r.Scores != [2]int{r.ScoreLimit, 7} || r.Winner != 0 {
					t.Fatalf("lost the result or pending restart at %d ms: phase=%s round=%d scores=%v", ms, r.Phase, r.Round, r.Scores)
				}
			}
			h.Tick(h.Started.Add(7600 * time.Millisecond))
			if r.Phase != "countdown" || r.Round != 2 || r.restartQueued {
				t.Fatalf("the queued restart did not run at 4.6 seconds: %s round %d", r.Phase, r.Round)
			}
			h.Handle(host, Command{Type: "start"})
			h.Tick(h.Started.Add(8 * time.Second))
			if r.Phase != "countdown" || r.Round != 2 || r.restartQueued || r.Scores != [2]int{} || r.Winner != -1 {
				t.Fatalf("expected one rematch, got %s round %d", r.Phase, r.Round)
			}
			starts := 0
			for _, event := range r.Players[host.ID].Peer.(*testPeer).events {
				if event["type"] == "round-start" && event["round"] == uint64(2) {
					starts++
				}
			}
			if starts != 1 {
				t.Fatalf("got %d round-start messages for the rematch", starts)
			}
		})
	}
}

func TestTeamResultsQuickJoinSkipsReplayAndScoreboard(t *testing.T) {
	for _, mode := range []string{"tdm", "blitz"} {
		t.Run(mode, func(t *testing.T) {
			h, r, _ := teamResultRoom(t, mode, true)
			for _, ms := range []int{1000, 4599} {
				h.Tick(h.Started.Add(3*time.Second + time.Duration(ms)*time.Millisecond))
				joined, err := h.Join(Hello{Quick: true, ModeID: mode}, &testPeer{})
				if err != nil {
					t.Fatal(err)
				}
				if joined.Room == r.ID || h.Rooms[joined.Room].Phase != "countdown" ||
					r.Phase != "over" || r.Round != 1 || r.restartQueued || r.Scores != [2]int{r.ScoreLimit, 7} {
					t.Fatalf("quick join interrupted results at %d ms", ms)
				}
				h.Leave(joined)
			}
			h.Tick(h.Started.Add(7600 * time.Millisecond))
			if r.Phase != "over" {
				t.Fatal("room restarted without a request")
			}
			joined, err := h.Join(Hello{Quick: true, ModeID: mode}, &testPeer{})
			if err != nil || joined.Room != r.ID || r.Phase != "countdown" || r.Round != 2 {
				t.Fatalf("quick join failed to reuse the settled room: %v", err)
			}
		})
	}
}

func TestTeamResultsDirectJoinsShareQueuedRestart(t *testing.T) {
	h, r, host := teamResultRoom(t, "tdm", true)
	// Players selecting this specific automatic room may still join it.
	// Their starts and the host's request should share one countdown.
	for range 2 {
		if _, err := h.Join(Hello{Room: r.ID, SceneSync: true}, &testPeer{}); err != nil {
			t.Fatal(err)
		}
	}
	if !r.restartQueued || r.Round != 1 || r.Phase != "over" {
		t.Fatal("direct joins bypassed the result window or lost their restart")
	}
	h.Handle(host, Command{Type: "start"})
	h.Tick(h.Started.Add(7600 * time.Millisecond))
	if r.Round != 2 || r.restartQueued || r.Phase != "countdown" || r.deploy == nil || len(r.deploy.waiting) != 2 {
		t.Fatal("expected one countdown waiting for both scene-synced guests")
	}
}
