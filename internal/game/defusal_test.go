package game

import "testing"

func TestNorthlineDefusalRound(t *testing.T) {
	h, err := NewDefusalPreviewHub()
	if err != nil {
		t.Fatal(err)
	}
	first, err := h.Join(Hello{Create: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	second, err := h.Join(Hello{Room: first.Room}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[first.Room]
	d := r.Mode.(*defusal)
	h.Handle(first, Command{Type: "start"})
	attacker, defender := r.Players[first.ID], r.Players[second.ID]
	if !attacker.Alive || !defender.Alive || attacker.Team == defender.Team || len(r.Players) != 10 {
		t.Fatal("expected a full match with both teams alive")
	}
	r.Phase, r.EndAt = "live", 120
	h.Now = 4
	command := Command{Type: "defusal-interact"}
	plant := r.Map.Anchors["A"][0]
	if route := h.world(r).route(attacker.Motion.Pos, plant); len(route) < 2 {
		t.Fatal("missing navigation from the attacking spawn to A")
	}
	if route := h.world(r).route(plant, r.Map.Anchors["B"][0]); len(route) < 2 {
		t.Fatal("missing navigation between bombsites")
	}
	h.Handle(first, command)
	if d.action != "" {
		t.Fatal("accepted planting from spawn")
	}
	attacker.Motion.Pos = plant
	h.Handle(first, command)
	if d.action != "plant" || d.site != "A" {
		t.Fatal("rejected planting inside A")
	}
	attacker.Motion.Pos.X += 1
	h.Now++
	d.Tick(h, r)
	if d.action != "" || d.planted {
		t.Fatal("plant persisted after moving")
	}
	attacker.Motion.Pos = plant
	h.Handle(first, command)
	h.Now = d.actionAt + .01
	d.Tick(h, r)
	if !d.planted || d.site != "A" || r.EndAt != d.bombAt {
		t.Fatal("plant did not start the bomb countdown")
	}
	h.Handle(second, command)
	if d.action != "" {
		t.Fatal("accepted remote defuse")
	}
	defender.Motion.Pos = plant.Add(Vec{X: 1})
	h.Handle(second, command)
	if d.action != "defuse" {
		t.Fatal("rejected defuse within reach")
	}
	h.Now = d.actionAt + .01
	d.Tick(h, r)
	if r.Phase != "over" || r.Scores != [2]int{0, 1} || d.matchFinished {
		t.Fatalf("defuse did not resolve the round: phase %s, score %v", r.Phase, r.Scores)
	}
	h.Now = r.EndAt + .01
	d.Tick(h, r)
	if r.Phase != "countdown" || d.planted || r.Scores != [2]int{0, 1} || d.matchRound != 2 {
		t.Fatal("next round did not respawn players and carry the match score")
	}
	r.Phase, r.EndAt = "live", 120
	attacker.Motion.Pos = r.Map.Anchors["B"][0]
	h.Handle(first, command)
	h.Now = d.actionAt + .01
	d.Tick(h, r)
	if !d.planted || d.site != "B" {
		t.Fatal("rejected planting inside B")
	}
	h.Now = d.bombAt
	d.Tick(h, r)
	if r.Scores != [2]int{1, 1} || d.label != "C4 引爆" {
		t.Fatalf("bomb timer did not resolve the round: score %v, label %s", r.Scores, d.label)
	}
}

func TestDefusalMatchLifecycleAndLateJoin(t *testing.T) {
	h, err := NewDust2PreviewHub()
	if err != nil {
		t.Fatal(err)
	}
	host, err := h.Join(Hello{Create: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[host.Room]
	d := r.Mode.(*defusal)
	h.Handle(host, Command{Type: "start"})
	p := r.Players[host.ID]
	p.Kills, p.Deaths, p.Score = 3, 2, 300
	firstTeam := p.Team
	for round := 1; round <= 12; round++ {
		r.Phase = "live"
		d.resolve(h, r, round%2, "test round")
		if r.Phase != "over" || d.matchFinished {
			t.Fatalf("round %d ended match", round)
		}
		before := r.Round
		h.Handle(host, Command{Type: "start"})
		h.Handle(host, Command{Type: "team", Team: 1 - p.Team})
		if r.Round != before || p.Team != firstTeam {
			t.Fatal("host skipped intermission or changed side")
		}
		if round == 1 {
			late, err := h.Join(Hello{Room: r.ID}, &testPeer{})
			if err != nil {
				t.Fatal(err)
			}
			if r.Round != before || r.Phase != "over" || r.Players[late.ID].Alive {
				t.Fatal("listed join restarted intermediate round")
			}
		}
		h.Now = r.EndAt + .01
		d.Tick(h, r)
	}
	if d.matchRound != 13 || p.Team != 1-firstTeam || r.Scores != [2]int{6, 6} {
		t.Fatalf("halftime mismatch: %d %d %v", d.matchRound, p.Team, r.Scores)
	}
	if p.Kills != 3 || p.Deaths != 2 || p.Score != 300 || progressionRound(r) != 1 {
		t.Fatal("cumulative stats or progress identity reset")
	}
	r.Phase = "live"
	late, err := h.Join(Hello{Room: r.ID}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	if r.Players[late.ID].Alive {
		t.Fatal("live join spawned before next round")
	}
	h.killWithWeapon(r, p, nil, false, "ar")
	if p.RespawnAt != 0 {
		t.Fatal("defusal player scheduled a mid-round respawn")
	}
	// Finish a full 24-round match with a draw, then verify a clean rematch.
	for d.matchRound <= 24 {
		r.Phase = "live"
		d.resolve(h, r, d.matchRound%2, "test round")
		if d.matchFinished {
			break
		}
		h.Now = r.EndAt + .01
		d.Tick(h, r)
	}
	if !dMatchFinished(r.Mode) || r.Winner != -1 || r.Scores != [2]int{12, 12} {
		t.Fatalf("final result mismatch: %v %d", r.Scores, r.Winner)
	}
	h.Handle(host, Command{Type: "start"})
	if d.matchRound != 1 || d.matchFinished || r.Scores != [2]int{} || p.Kills != 0 || p.Deaths != 0 || progressionRound(r) != 25 {
		t.Fatal("rematch did not reset match ledger")
	}
}

func TestDefusalRejectsEmptyOrNonFiniteSites(t *testing.T) {
	h, err := NewDust2PreviewHub()
	if err != nil {
		t.Fatal(err)
	}
	m, _ := h.Catalog.Map("dust2")
	m.Sites = map[string][][][5]float64{"A": {{}}, "B": m.Sites["B"]}
	if err := (&defusal{}).ValidateMap(m); err == nil {
		t.Fatal("accepted empty A hull")
	}
}

func TestDefusalBotKeepsRouteAtUnchangedObjective(t *testing.T) {
	h, err := NewDust2PreviewHub()
	if err != nil {
		t.Fatal(err)
	}
	binding, err := h.Join(Hello{Create: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[binding.Room]
	h.Handle(binding, Command{Type: "start"})
	d := r.Mode.(*defusal)
	for _, p := range r.Players {
		if !p.Bot {
			continue
		}
		goal := d.botObjective(r, p)
		p.AI = &BotState{Goal: goal, RouteAt: 9, Path: []int{1, 2}}
		h.botPickGoal(r, p)
		if p.AI.RouteAt != 9 || len(p.AI.Path) != 2 {
			t.Fatal("unchanged objective rebuilt navigation")
		}
		d.planted = true
		d.bombPos = goal.Add(Vec{X: 3})
		h.botPickGoal(r, p)
		if p.AI.RouteAt != 0 || p.AI.Goal != d.bombPos {
			t.Fatal("new planted bomb did not invalidate route")
		}
		return
	}
	t.Fatal("no bot")
}
