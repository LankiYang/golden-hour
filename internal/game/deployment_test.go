package game

import (
	"testing"
	"time"
)

func TestSceneCountdown(t *testing.T) {
	h := NewHub(floorWorld())
	host, err := h.Join(Hello{Quick: true, SceneSync: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	tick := func(d time.Duration) { h.Tick(h.Started.Add(d)) }
	h.Handle(host, Command{Type: "scene-ready", Round: r.Round - 1})
	tick(5 * time.Second)
	if r.deploy == nil || len(r.deploy.waiting) != 1 || r.Phase != "countdown" || r.EndAt != 8 {
		t.Fatal("stale ack or bots affected loading")
	}
	h.Handle(host, Command{Type: "scene-ready", Round: r.Round})
	tick(6 * time.Second)
	if r.deploy != nil || r.EndAt != 9 {
		t.Fatal("expected a full countdown after presentation")
	}
	h.Handle(host, Command{Type: "scene-ready", Round: r.Round})
	tick(8999 * time.Millisecond)
	if r.Phase != "countdown" {
		t.Fatal("countdown ended early")
	}
	tick(9 * time.Second)
	if r.Phase != "live" {
		t.Fatal("round not released")
	}
	end := r.EndAt
	if _, err = h.Join(Hello{Room: host.Room, SceneSync: true}, &testPeer{}); err != nil {
		t.Fatal(err)
	}
	tick(10 * time.Second)
	if r.deploy != nil || r.Phase != "live" || r.EndAt != end {
		t.Fatal("late join paused play")
	}
}

func TestSceneWaitLimits(t *testing.T) {
	for _, scenario := range []string{"timeout", "disconnect", "ready", "none", "legacy"} {
		t.Run(scenario, func(t *testing.T) {
			h := NewHub(floorWorld())
			join := func(hello Hello) Binding {
				hello.SceneSync = scenario != "legacy"
				b, err := h.Join(hello, &testPeer{})
				if err != nil {
					t.Fatal(err)
				}
				return b
			}
			a := join(Hello{Create: true})
			b := join(Hello{Room: a.Room})
			r := h.Rooms[a.Room]
			if r.deploy != nil || r.Phase != "lobby" {
				t.Fatal("started before host")
			}
			h.Handle(a, Command{Type: "start"})
			if scenario == "legacy" {
				if r.deploy != nil || r.Phase != "countdown" {
					t.Fatal("old clients must not wait")
				}
				return
			}
			tick := func(s int) { h.Tick(h.Started.Add(time.Duration(s) * time.Second)) }
			tick(1)
			if scenario != "none" {
				h.Handle(a, Command{Type: "scene-ready", Round: r.Round})
			}
			tick(2)
			if r.deploy == nil {
				t.Fatal("second client still loading")
			}
			release := 3
			switch scenario {
			case "timeout":
				release = 13
			case "none":
				release = 45
			case "disconnect":
				h.Leave(b)
			case "ready":
				h.Handle(b, Command{Type: "scene-ready", Round: r.Round})
			}
			if release > 3 {
				tick(release - 1)
				if r.deploy == nil {
					t.Fatal("released early")
				}
			}
			tick(release)
			if r.deploy != nil || r.EndAt != float64(release+3) {
				t.Fatal("room stuck or countdown consumed")
			}
		})
	}
}

type timedTestMode struct {
	TeamDeathmatch
	waits []float64
}

func (m *timedTestMode) onDeploymentReady(seconds float64) { m.waits = append(m.waits, seconds) }

func TestDeploymentClockHook(t *testing.T) {
	h := NewHub(floorWorld())
	host, err := h.Join(Hello{Quick: true, SceneSync: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	mode := &timedTestMode{}
	r.Mode = mode
	h.Now = r.deploy.started + 5
	h.updateDeployment(r)
	if len(mode.waits) != 0 {
		t.Fatal("timer released before first frame")
	}
	h.sceneReady(r, r.Players[host.ID], r.Round)
	h.updateDeployment(r)
	h.updateDeployment(r)
	if len(mode.waits) != 1 || mode.waits[0] != 5 {
		t.Fatalf("expected one five-second delay: %v", mode.waits)
	}
}

func TestModeClockOffsets(t *testing.T) {
	hp := &hardpoint{hillEndsAt: 15}
	z := &zombieCoop{deadline: 100, started: 1, missionStart: 2, notBefore: 3}
	for _, clock := range []deploymentTimer{hp, z} {
		clock.onDeploymentReady(4)
	}
	if hp.hillEndsAt != 19 || z.deadline != 104 || z.started != 5 || z.missionStart != 6 || z.notBefore != 7 {
		t.Fatal("loading changed a mode's playable time")
	}
}
