package game

import (
	"encoding/json"
	"maps"
	"reflect"
	"testing"
	"time"
)

// Inspect queued events by their wire field names, including zero counters.
func checkShotResult(t *testing.T, peer *testPeer, round uint64, want map[string]int) Event {
	t.Helper()
	var result Event
	for _, e := range peer.events {
		if _, ok := e["completedShots"]; ok && e["type"] != "welcome" {
			t.Fatalf("recovered totals leaked in %v", e["type"])
		}
		if e["type"] != "round-end" {
			if _, ok := e["shotStats"]; ok {
				t.Fatalf("shot totals leaked in %v", e["type"])
			}
			continue
		}
		if e["round"] != round {
			continue
		}
		if result != nil {
			t.Fatal("duplicate round-end")
		}
		result = e
	}
	if result == nil {
		t.Fatalf("missing round-end for round %d", round)
	}
	checkShotFields(t, result, "shotStats", want)
	return result
}

func checkShotFields(t *testing.T, event Event, field string, want map[string]int) {
	t.Helper()
	stats, ok := event[field]
	if ok != (want != nil) {
		t.Fatalf("unexpected %s presence: %v, want %v", field, ok, want)
	}
	data, err := json.Marshal(stats)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]int
	if err := json.Unmarshal(data, &got); err != nil || !maps.Equal(got, want) {
		t.Fatalf("%s=%s, want %v (%v)", field, data, want, err)
	}
}

func TestRoundStatsPrivateWinningShotAndReset(t *testing.T) {
	h := NewHub(floorWorld())
	var hello Hello
	if err := json.Unmarshal([]byte(`{"create":true,"roundStats":true}`), &hello); err != nil {
		t.Fatal(err)
	}
	a := historyJoin(t, h, hello)
	b := historyJoin(t, h, Hello{Room: a.Room, RoundStats: true})
	legacy := historyJoin(t, h, Hello{Room: a.Room})
	r := h.Rooms[a.Room]
	h.startRound(r)
	live(h, r)
	r.ScoreLimit = 1
	shooter, victim, other := r.Players[a.ID], r.Players[b.ID], r.Players[legacy.ID]
	shooter.Motion.Pos, victim.Motion.Pos, other.Motion.Pos = Vec{}, Vec{Z: -10}, Vec{X: 30}
	victim.HP = 30
	h.Handle(b, Command{Type: "shot", Pitch: 1.4})
	h.Handle(a, Command{Type: "shot", ShotSeq: 1, Yaw: 1})
	h.Handle(a, Command{Type: "shot", ShotSeq: 2}) // Too early for the buffer.
	h.Now++
	h.Handle(a, Command{Type: "shot", ShotSeq: 2}) // Duplicate.
	h.Handle(a, Command{Type: "shot", ShotSeq: 3, Weapon: "pistol"})
	if !victim.Alive || shooter.Ammo[0] != Weapons[0].Mag-1 {
		t.Fatal("test expected exactly one accepted miss")
	}
	h.Handle(a, Command{Type: "shot", ShotSeq: 4})
	if r.Phase != "over" || victim.Alive {
		t.Fatal("last headshot must end the round immediately")
	}
	peer := shooter.Peer.(*testPeer)
	first := map[string]int{"shots": 2, "hits": 1, "head": 1}
	private := checkShotResult(t, peer, 1, first)
	checkShotResult(t, victim.Peer.(*testPeer), 1, map[string]int{"shots": 1, "hits": 0, "head": 0})
	public := checkShotResult(t, other.Peer.(*testPeer), 1, nil)
	common := maps.Clone(private)
	delete(common, "shotStats")
	if !reflect.DeepEqual(common, public) {
		t.Fatal("opt-in changed the shared result")
	}
	h.Now = r.resultUntil + 1
	h.startRound(r)
	live(h, r)
	h.end(r)
	checkShotResult(t, peer, 2, map[string]int{"shots": 0, "hits": 0, "head": 0})
	checkShotResult(t, peer, 1, first) // A queued result must retain its original values.
}

func TestRoundStatsHardpointPelletsAndTakeover(t *testing.T) {
	h := NewHub(floorWorld())
	a := historyJoin(t, h, Hello{Create: true, RoundStats: true, MapID: "hotel", ModeID: "hardpoint"})
	r := h.Rooms[a.Room]
	h.startRound(r)
	live(h, r)
	p := r.Players[a.ID]
	p.Motion = Motion{Ground: true}
	p.Weapon = weaponSlots["shotgun"]
	// Supply the existing counters in memory for this connection only.
	p.participation = &matchParticipation{}
	target := &Player{ID: 99, Team: 1 - p.Team, Bot: true, HP: 2000, Alive: true, Motion: Motion{Pos: Vec{Z: -2}}}
	r.Players[target.ID] = target
	h.Handle(a, Command{Type: "shot", ShotSeq: 1, Pitch: -.08})
	heads, body := 0, 0
	for _, e := range p.Peer.(*testPeer).events {
		if e["type"] == "damage" && e["id"] == target.ID {
			if e["head"] == true {
				heads++
			} else {
				body++
			}
		}
	}
	if heads < 2 || body < 1 {
		t.Fatalf("expected one mixed shell, got %d head and %d body contacts", heads, body)
	}
	want := historyWeaponStats{Shots: 1, HitShots: 1, PelletHits: heads + body, HeadHits: heads}
	if got := p.participation.weapons[p.Weapon]; got != want {
		t.Fatalf("existing history must retain per-pellet counts: got %+v, want %+v", got, want)
	}
	h.Disconnect(a)
	h.Now++
	p.AI = &BotState{Seed: 7}
	native := p.botWeapon()
	before := p.Ammo[p.Weapon]
	h.shootWithRules(r, p, Command{}, p.weapon(p.Weapon), &native, 0, 1)
	if p.Ammo[p.Weapon] != before-1 {
		t.Fatal("AI substitute did not fire")
	}
	resumed := historyJoin(t, h, Hello{Room: a.Room, Resume: p.Token, RoundStats: true})
	h.Now++
	h.Handle(resumed, Command{Type: "shot", ShotSeq: 1, Pitch: -.32})
	h.Now++
	baseline := target.HP
	h.Handle(resumed, Command{Type: "melee"})
	if target.HP >= baseline {
		t.Fatal("melee did not connect")
	}
	baseline = target.HP
	fragBlast(h, r, p, target.Motion.Pos.Add(Vec{Y: 1}))
	if target.HP >= baseline {
		t.Fatal("grenade did not connect")
	}
	h.end(r)
	checkShotResult(t, p.Peer.(*testPeer), r.Round, map[string]int{"shots": 2, "hits": 2, "head": 1})
}

func TestRoundStatsBufferedShotAndResumeOptOut(t *testing.T) {
	h := NewHub(floorWorld())
	a := historyJoin(t, h, Hello{Create: true, RoundStats: true})
	r := h.Rooms[a.Room]
	h.startRound(r)
	live(h, r)
	p := r.Players[a.ID]
	p.FireAt = h.Now + 2*Step
	h.Handle(a, Command{Type: "shot", ShotSeq: 1})
	h.Handle(a, Command{Type: "shot", ShotSeq: 2})
	if p.pendingShot == nil || p.shotStats.Shots != 0 {
		t.Fatal("a pending command must not count as a shot")
	}
	h.Tick(h.Started.Add(10*time.Second + 34*time.Millisecond))
	if p.shotStats.Shots != 1 || p.Ammo[0] != Weapons[0].Mag-1 {
		t.Fatal("the one buffered shot must count at discharge")
	}
	h.Disconnect(a)
	historyJoin(t, h, Hello{Room: a.Room, Resume: p.Token})
	h.end(r)
	checkShotResult(t, p.Peer.(*testPeer), r.Round, nil)
}

func TestRoundStatsCoop(t *testing.T) {
	for _, mode := range []string{"grayharbor", "cordon"} {
		t.Run(mode, func(t *testing.T) {
			h := NewHub(floorWorld())
			a := historyJoin(t, h, Hello{Create: true, RoundStats: true})
			r := h.Rooms[a.Room]
			h.startRound(r)
			live(h, r)
			p := r.Players[a.ID]
			p.Motion.Pos = Vec{}
			// A nonlethal infected target exercises both hit paths without
			// requiring a preview map, a running wave or a history writer.
			z := &zombieCoop{rules: &coopBalance{}, seats: map[uint32]*coopSeat{p.ID: {}},
				actors: []zombieActor{{ID: 0x80000001, pos: Vec{Z: -5}, hp: 500}}}
			if mode == "cordon" {
				poses := &cordonPoses{}
				poses[0][0][2], poses[0][0][3] = Vec{Y: 1.3}, Vec{Y: 1.62}
				z.cordon = &cordonState{poses: poses}
			}
			r.Mode = z
			h.Handle(a, Command{Type: "shot"})
			h.Now++
			h.Handle(a, Command{Type: "shot", Yaw: 1})
			h.end(r)
			checkShotResult(t, p.Peer.(*testPeer), r.Round, map[string]int{"shots": 2, "hits": 1, "head": 1})
		})
	}
}

// Inspect only the new connection. Recovery must not replay a settlement,
// even if the seat changes clients several times while results are visible.
func checkCompletedShots(t *testing.T, peer *testPeer, want map[string]int) {
	t.Helper()
	welcomes := 0
	for _, e := range peer.events {
		if e["type"] == "round-end" {
			t.Fatal("resume replayed round-end")
		}
		if e["type"] != "welcome" {
			if _, present := e["completedShots"]; present {
				t.Fatalf("private statistics leaked via %v", e["type"])
			}
			continue
		}
		welcomes++
		checkShotFields(t, e, "completedShots", want)
	}
	if welcomes != 1 {
		t.Fatalf("got %d welcomes for one join", welcomes)
	}
}

func TestRoundStatsRecoverMissedResult(t *testing.T) {
	h := NewHub(floorWorld())
	a := historyJoin(t, h, Hello{Create: true, RoundStats: true})
	b := historyJoin(t, h, Hello{Room: a.Room, RoundStats: true})
	legacy := historyJoin(t, h, Hello{Room: a.Room})
	r := h.Rooms[a.Room]
	h.startRound(r)
	live(h, r)
	shooter, bystander, old := r.Players[a.ID], r.Players[b.ID], r.Players[legacy.ID]
	shooter.Motion.Pos, bystander.Motion.Pos, old.Motion.Pos = Vec{}, Vec{Z: -8}, Vec{X: 20}
	h.Handle(a, Command{Type: "shot", ShotSeq: 1})
	h.Now++
	h.Handle(a, Command{Type: "shot", ShotSeq: 2, Yaw: 1})
	h.Disconnect(a)
	h.end(r)

	// Both opt-ins are necessary. Changing the current client's capability
	// must not rewrite whether the finished match had counters.
	resume := func(p *Player, enabled bool, want map[string]int) Binding {
		t.Helper()
		binding := historyJoin(t, h, Hello{Room: r.ID, Resume: p.Token, RoundStats: enabled})
		if binding.ID != p.ID {
			t.Fatal("restored the wrong seat")
		}
		checkCompletedShots(t, p.Peer.(*testPeer), want)
		return binding
	}
	first := map[string]int{"round": 1, "shots": 2, "hits": 1, "head": 1}
	resume(shooter, true, first)
	saved := shooter.Peer.(*testPeer)
	resume(shooter, false, nil)
	current := resume(shooter, true, first)
	checkShotResult(t, bystander.Peer.(*testPeer), r.Round, map[string]int{"shots": 0, "hits": 0, "head": 0})
	resume(old, true, nil)
	resume(old, true, nil)
	resume(bystander, true, map[string]int{"round": 1, "shots": 0, "hits": 0, "head": 0})

	// An opted-in newcomer in an already settled room has no results,
	// including after another handshake on the new seat.
	late := historyJoin(t, h, Hello{Room: r.ID, RoundStats: true})
	checkCompletedShots(t, r.Players[late.ID].Peer.(*testPeer), nil)
	resume(r.Players[late.ID], true, nil)
	checkCompletedShots(t, shooter.Peer.(*testPeer), first)

	// The substitute alone played the next match. Neither the old counters
	// nor a made-up zero for the substitute belong to the disconnected user.
	h.Disconnect(current)
	h.Now = r.resultUntil
	h.startRound(r)
	r.Phase = "live"
	resume(bystander, true, nil)
	h.end(r)
	resume(shooter, true, nil)
	checkCompletedShots(t, saved, first)
}

func TestRoundStatsDefusalIntermissionIsNotAResult(t *testing.T) {
	h := newTestDefusalHub(t)
	a := historyJoin(t, h, Hello{Create: true, RoundStats: true})
	r := h.Rooms[a.Room]
	h.startRound(r)
	r.Phase = "live"
	r.Mode.(*defusal).resolve(h, r, 0, "sub-round")
	p := r.Players[a.ID]
	h.Disconnect(a)
	historyJoin(t, h, Hello{Room: r.ID, Resume: p.Token, RoundStats: true})
	checkCompletedShots(t, p.Peer.(*testPeer), nil)
}
