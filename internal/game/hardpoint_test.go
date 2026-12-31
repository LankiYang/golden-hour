package game

import (
	"math"
	"testing"
	"time"
)

func TestHardpointCatalogAndScoringRules(t *testing.T) {
	c := DefaultCatalog(Hotel())
	if !c.Supports("terminal", "hardpoint") || !c.Supports("hotel", "hardpoint") {
		t.Fatal("Hardpoint should be compatible with terminal and hotel")
	}
	if c.Supports("shipment", "hardpoint") {
		t.Fatal("Shipment should remain TDM-focused without Hardpoint hills")
	}

	h := NewHub(Hotel())
	host, err := h.Join(Hello{Create: true, MapID: "terminal", ModeID: "hardpoint"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	h.Handle(host, Command{Type: "start"})
	// Advance past 3s countdown into live phase
	for tick := 1; tick <= 60*4; tick++ {
		h.Tick(h.Started.Add(time.Duration(tick) * time.Second / 60))
	}
	if r.Phase != "live" {
		t.Fatalf("expected live phase, got %s", r.Phase)
	}
	hp, ok := r.Mode.(*hardpoint)
	if !ok || len(hp.hills) != 5 {
		t.Fatalf("expected 5 Terminal Hardpoint hills, got %v", len(hp.hills))
	}

	if remaining := hp.Snapshot(r)["remaining"].(float64); math.Abs(remaining-59) > .1 {
		t.Fatalf("first hill lost time to deployment or countdown, %.1fs after one second of play", remaining)
	}
	if next := hp.Snapshot(r)["nextRadius"]; next != hp.hills[1].Radius {
		t.Fatalf("preview radius %v should match next hill (%v)", next, hp.hills[1].Radius)
	}

	// Freeze bots off the hill so we can deterministically verify control, vertical separation, contest & rotation
	for _, p := range r.Players {
		p.Alive = false
	}
	p0 := r.Players[host.ID]
	p0.Alive = true
	p0.Team = 0
	var p1 *Player
	for _, p := range r.Players {
		if p.Team == 1 {
			p1 = p
			break
		}
	}
	hill0 := hp.hills[0]
	// Place Team 0 player inside Hill 0 -> should score ~3 points over 3.2s
	p0.Motion = Motion{Pos: hill0.Pos, Ground: true}
	baseNow := h.Now
	for i := 1; i <= 60*3+15; i++ {
		p0.Motion.Pos = hill0.Pos
		h.Now = baseNow + float64(i)/60.0
		hp.Tick(h, r)
	}
	if r.Scores[0] < 3 || r.Scores[1] != 0 || hp.owner != 0 || hp.contested {
		t.Fatalf("expected Team 0 uncontested control: scores=%v owner=%d contested=%v", r.Scores, hp.owner, hp.contested)
	}

	// Vertical separation check: standing on Tarmac (Y=0) under Plane Cabin (Y=3.15) must NOT count as inside Hill 3!
	if insideHill(Vec{X: hp.hills[2].Pos.X, Y: 0, Z: hp.hills[2].Pos.Z}, hp.hills[2]) {
		t.Fatal("standing on Tarmac below Airliner must not capture cabin hill")
	}

	// Contested check: move Team 1 player into Hill 0 -> scoring MUST pause!
	p1.Alive = true
	p1.Motion = Motion{Pos: hill0.Pos, Ground: true}
	scoreBefore := r.Scores[0]
	for i := 1; i <= 60*2; i++ {
		h.Now += 1.0 / 60.0
		hp.Tick(h, r)
	}
	if !hp.contested || hp.owner != -1 || r.Scores[0] != scoreBefore {
		t.Fatalf("expected contested pause: scores=%v (before %d) owner=%d contested=%v", r.Scores, scoreBefore, hp.owner, hp.contested)
	}

	// Rotation check: jump to hillEndsAt -> must advance to Hill 1!
	h.Now = hp.hillEndsAt + 0.05
	hp.Tick(h, r)
	if hp.hillIndex != 1 {
		t.Fatalf("expected rotation to hill 1, got %d", hp.hillIndex)
	}

	// Dynamic anchor spawn check: respawned player on Terminal should spawn closer to active hill than raw map span
	spawn, ok := hp.ChooseSpawn(h, r, p0)
	if !ok {
		t.Fatal("Hardpoint ChooseSpawn failed")
	}
	dist := math.Hypot(spawn.Pos.X-hp.hills[1].Pos.X, spawn.Pos.Z-hp.hills[1].Pos.Z)
	if dist < 12 || dist > 65 {
		t.Fatalf("unexpected dynamic anchor spawn distance %.1fm from active hill", dist)
	}
}

func TestHardpointTerminalBotMatch(t *testing.T) {
	h := NewHub(Hotel())
	host, err := h.Join(Hello{Create: true, MapID: "terminal", ModeID: "hardpoint"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	h.Handle(host, Command{Type: "start"})
	// Simulate 90 seconds (covers P1 -> P2 hill rotation!)
	for tick := 1; tick <= 60*90; tick++ {
		h.Tick(h.Started.Add(time.Duration(tick) * time.Second / 60))
	}
	totalScore := r.Scores[0] + r.Scores[1]
	kills := 0
	for _, p := range r.Players {
		if p.Bot {
			kills += p.Kills
		}
	}
	hp := r.Mode.(*hardpoint)
	if totalScore < 15 || kills < 5 || hp.hillIndex < 1 {
		t.Fatalf("Hardpoint bots failed to contest/rotate on Terminal: scores=%v kills=%d hill=%d", r.Scores, kills, hp.hillIndex)
	}
	t.Logf("Terminal Hardpoint 90s: scores=%v, bot kills=%d, rotated to hill P%d (%s)", r.Scores, kills, hp.hillIndex+1, hp.hills[hp.hillIndex].Name)
}

func TestHardpointHillsUsePerMapMetadata(t *testing.T) {
	maps, _, _, err := LoadBundledMaps()
	if err != nil {
		t.Fatal(err)
	}
	type hillMeta struct {
		name   string
		radius float64
	}
	want := map[string][]hillMeta{
		"terminal": {{"中心候机厅", 6.5}, {"下层值机厅", 6.5}, {"客机机舱", 5.5}, {"汉堡快餐区", 6.2}, {"东翼候机廊", 6.2}},
		"nuketown": {{"回车场", 6.0}, {"西屋客厅", 3.4}, {"东屋客厅", 3.6}, {"西屋二层", 3.4}, {"出口道路", 5.0}},
	}
	seen := 0
	for _, m := range maps {
		expected, ok := want[m.ID]
		if !ok {
			continue
		}
		seen++
		hills := hardpointHillsForMap(m)
		if len(hills) != len(expected) {
			t.Fatalf("%s: expected %d hills, got %d", m.ID, len(expected), len(hills))
		}
		for i, hill := range hills {
			if hill.Name != expected[i].name || hill.Radius != expected[i].radius {
				t.Fatalf("%s hill %d: got %q r=%.1f, want %q r=%.1f", m.ID, i+1, hill.Name, hill.Radius, expected[i].name, expected[i].radius)
			}
		}
	}
	if seen != len(want) {
		t.Fatalf("expected %d maps with Hardpoint metadata, found %d", len(want), seen)
	}
}

func TestHardpointResultsSurviveEarlyRestart(t *testing.T) {
	h := NewHub(Hotel())
	host, err := h.Join(Hello{Quick: true, MapID: "terminal", ModeID: "hardpoint"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	r.Phase = "live"
	r.Scores = [2]int{180, 73}
	h.end(r)
	if candidate := h.quickRoom("terminal", "hardpoint", r.Difficulty); candidate == r {
		t.Fatal("quick join can restart a room during its replay")
	}
	for range 2 {
		h.Handle(host, Command{Type: "start"})
	}
	h.Now += 3
	h.tickRoom(r, time.Now(), false)
	if r.Phase != "over" || r.Scores[0] != 180 {
		t.Fatal("results lost before scoreboard opens")
	}
	h.Now += 2
	h.tickRoom(r, time.Now(), false)
	if r.Phase != "countdown" || r.Round != 2 || r.Scores[0] != 0 || r.restartQueued {
		t.Fatalf("expected exactly one restart, got %s round %d", r.Phase, r.Round)
	}
}
