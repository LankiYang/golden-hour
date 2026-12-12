package game

import (
	"math"
	"os"
	"path/filepath"
	"testing"
)

func newTestDefusalHub(t *testing.T) *Hub {
	t.Helper()
	w := &World{
		Bounds: WorldBounds{MinX: -24, MaxX: 24, MinZ: -24, MaxZ: 24},
		Colliders: []Collider{
			{Min: [3]float64{-24, -1, -24}, Max: [3]float64{24, 0, 24}},
		},
		Nodes: []NavNode{
			{Pos: [3]float64{0, 0, -14}, Links: []int{1}},
			{Pos: [3]float64{0, 0, 0}, Links: []int{0, 2, 3, 4}},
			{Pos: [3]float64{10, 0, 8}, Links: []int{1, 3, 4}},
			{Pos: [3]float64{-10, 0, 8}, Links: []int{1, 2, 4}},
			{Pos: [3]float64{0, 0, 14}, Links: []int{1, 2, 3}},
		},
	}
	w.Build()
	var spawns []Spawn
	for i := 0; i < 5; i++ {
		x := float64(i-2) * 2
		spawns = append(spawns,
			Spawn{Pos: Vec{X: x, Y: 0, Z: -14}, Yaw: 0, Team: 0},
			Spawn{Pos: Vec{X: x, Y: 0, Z: 14}, Yaw: 3.14, Team: 1},
		)
	}
	m := MapDefinition{
		ID:          "defusal-test",
		Name:        "爆破测试图",
		Version:     "1",
		ClientScene: "hotel",
		World:       w,
		Spawns:      spawns,
		Anchors: map[string][]Vec{
			"A": {{X: 10, Y: 0, Z: 8}},
			"B": {{X: -10, Y: 0, Z: 8}},
		},
		Sites: map[string][][][5]float64{
			"A": {{{1, 0, 0, 7, 13}, {0, 1, 0, -1, 3}, {0, 0, 1, 5, 11}}},
			"B": {{{1, 0, 0, -13, -7}, {0, 1, 0, -1, 3}, {0, 0, 1, 5, 11}}},
		},
	}
	catalog, err := NewCatalog([]MapDefinition{m}, []ModeRegistration{defusalRegistration()}, m.ID, "defusal")
	if err != nil {
		t.Fatal(err)
	}
	h, err := NewHubWithCatalog(catalog)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func TestDefusalRound(t *testing.T) {
	runDefusalRoundSuite(t, newTestDefusalHub(t), "defusal-test")
}

func TestNorthlineUnavailable(t *testing.T) {
	h := NewHub(Hotel())
	const mapID = "sublevel-07-defusal"
	if _, ok := h.Catalog.Map(mapID); ok {
		t.Fatal("retired Northline map is still registered")
	}
	for _, mode := range []string{"tdm", "hardpoint", "defusal"} {
		if _, err := h.Join(Hello{Create: true, MapID: mapID, ModeID: mode}, &testPeer{}); err == nil {
			t.Fatalf("accepted retired map for %s", mode)
		}
	}
}

func TestLocalDustDefusalRound(t *testing.T) {
	root := filepath.Join("..", "..")
	if _, err := os.Stat(filepath.Join(LocalDustRoot(root), "assets/maps/dust2/17/manifest.json")); os.IsNotExist(err) {
		t.Skip("local Dust playtest is not installed")
	}
	h, err := NewLocalHub(root)
	if err != nil {
		t.Fatal(err)
	}
	for id := range h.Catalog.maps {
		if h.Catalog.Supports(id, "defusal") != (id == "dust2") {
			t.Fatalf("unexpected defusal availability on %s", id)
		}
	}
	runDefusalRoundSuite(t, h, "dust2")
}

func runDefusalRoundSuite(t *testing.T, h *Hub, mapID string) {
	t.Helper()
	first, err := h.Join(Hello{Create: true, MapID: mapID, ModeID: "defusal"}, &testPeer{})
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
	h.kill(r, attacker, defender, false)
	if attacker.Alive || attacker.HP != 0 || attacker.RespawnAt != 0 {
		t.Fatal("eliminated player should stay down until the next round")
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
	spawnYaw := attacker.Yaw
	input := Input{Type: "input", Seq: attacker.Ack + 1, Yaw: spawnYaw + math.Pi, Pitch: .5}
	h.ApplyInput(first, input)
	if attacker.Yaw != spawnYaw || attacker.Pitch != 0 || attacker.Ack != input.Seq {
		t.Fatal("countdown input changed the authoritative spawn view")
	}
	r.Phase, r.EndAt = "live", 120
	input.Seq++
	h.ApplyInput(first, input)
	if math.Abs(math.Remainder(attacker.Yaw-input.Yaw, 2*math.Pi)) > 1e-6 {
		t.Fatal("live input did not update the view")
	}
	if !attacker.Alive || attacker.HP != 100 || h.world(r).blocked(attacker.Motion.Pos, 1.8) {
		t.Fatal("eliminated player did not return at a clear spawn")
	}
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
	h := newTestDefusalHub(t)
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
	for round := 1; round <= 3; round++ {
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
	if d.matchRound != 4 || p.Team != 1-firstTeam || r.Scores != [2]int{2, 1} {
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
	// Finish a tied match in the deciding round, then verify a clean rematch.
	for d.matchRound <= 11 {
		r.Phase = "live"
		if d.matchRound == 11 && r.Scores != [2]int{5, 5} {
			t.Fatal("missing deciding round")
		}
		winner := 0
		if r.Scores[0] > r.Scores[1] {
			winner = 1
		}
		d.resolve(h, r, winner, "test round")
		if d.matchFinished {
			break
		}
		h.Now = r.EndAt + .01
		d.Tick(h, r)
	}
	if !dMatchFinished(r.Mode) || r.Winner != 0 || r.Scores != [2]int{6, 5} {
		t.Fatalf("final result mismatch: %v %d", r.Scores, r.Winner)
	}
	h.Handle(host, Command{Type: "start"})
	if d.matchRound != 1 || d.matchFinished || r.Scores != [2]int{} || p.Kills != 0 || p.Deaths != 0 || progressionRound(r) != 12 {
		t.Fatal("rematch did not reset match ledger")
	}
}

func TestDefusalRejectsEmptyOrNonFiniteSites(t *testing.T) {
	h := newTestDefusalHub(t)
	m, _ := h.Catalog.Map("defusal-test")
	m.Sites = map[string][][][5]float64{"A": {{}}, "B": m.Sites["B"]}
	if err := (&defusal{}).ValidateMap(m); err == nil {
		t.Fatal("accepted empty A hull")
	}
}

func TestDefusalBotKeepsRouteAtUnchangedObjective(t *testing.T) {
	h := newTestDefusalHub(t)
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

func TestDefusalCarrierAndTeamPrivacy(t *testing.T) {
	h := newTestDefusalHub(t)
	join := func(hello Hello) Binding {
		b, err := h.Join(hello, &testPeer{})
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	host := join(Hello{Create: true})
	guard := join(Hello{Room: host.Room})
	buddy := join(Hello{Room: host.Room})
	r := h.Rooms[host.Room]
	h.Handle(host, Command{Type: "start"})
	r.Phase, r.EndAt = "live", 90
	d := r.Mode.(*defusal)
	a, b, c := r.Players[host.ID], r.Players[buddy.ID], r.Players[guard.ID]
	if d.carrier != a.ID || b.Team != 0 || c.Team != 1 {
		t.Fatal("carrier assignment")
	}
	checkPrivate := func(team int) {
		t.Helper()
		state := h.roomForTeam(r, team)["modeState"].(Event)
		for _, k := range []string{"carrier", "dropPos", "dropped", "action", "actionRemaining", "actionPlayer"} {
			if _, ok := state[k]; ok {
				t.Fatalf("private field %s disclosed: %+v", k, state)
			}
		}
		if !d.planted && (state["bombPos"] != nil || state["site"] != nil) {
			t.Fatal("premature disclosure")
		}
	}
	cmd := Command{Type: "defusal-interact"}
	pos := r.Map.Anchors["A"][0]
	a.Motion.Pos, b.Motion.Pos, c.Motion.Pos = pos, pos, pos
	h.Handle(buddy, cmd)
	if d.action != "" {
		t.Fatal("non-carrier accepted")
	}
	h.Handle(host, cmd)
	checkPrivate(1)
	if d.action != "plant" {
		t.Fatal("did not start")
	}
	h.Handle(host, Command{Type: "reload"})
	if d.action != "" {
		t.Fatal("interaction persisted through reload")
	}
	h.kill(r, a, c, false)
	if !d.dropped || d.carrier != 0 || d.bombPos != pos {
		t.Fatal("lost objective")
	}
	checkPrivate(1)
	b.Motion.Pos = pos.Add(Vec{X: 2})
	d.Tick(h, r)
	if !d.dropped {
		t.Fatal("remote pickup or defender pickup")
	}
	b.Motion.Pos = pos
	d.Tick(h, r)
	if d.carrier != b.ID || d.dropped {
		t.Fatal("failed pickup")
	}
	h.Handle(buddy, cmd)
	h.Now = d.actionAt + .01
	d.Tick(h, r)
	if !d.planted || b.Score != 100 || d.carrier != 0 {
		t.Fatal("plant credit")
	}
	h.Handle(guard, cmd)
	if d.action != "defuse" {
		t.Fatal("defuse not started")
	}
	checkPrivate(0)
	h.Now = d.actionAt + .01
	d.Tick(h, r)
	if c.Score != 250 || d.mvp != c.ID {
		t.Fatalf("score %d mvp %d", c.Score, d.mvp)
	}
	h.Now = r.EndAt + .1
	d.Tick(h, r)
	if d.carrier != b.ID {
		t.Fatal("human assignment did not rotate")
	}
	h.Disconnect(buddy)
	if !d.dropped || d.carrier != 0 {
		t.Fatal("disconnect retained objective")
	}
}

func TestDefusalClutchAndRoundDeadline(t *testing.T) {
	h := newTestDefusalHub(t)
	host, err := h.Join(Hello{Create: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	h.Handle(host, Command{Type: "start"})
	r := h.Rooms[host.Room]
	d := r.Mode.(*defusal)
	r.Phase, r.EndAt = "live", 90
	for _, p := range r.Players {
		if p.Team == 0 && p.ID != host.ID {
			p.Alive = false
		}
	}
	d.Tick(h, r)
	for _, p := range r.Players {
		if p.Team == 1 {
			p.Alive = false
		}
	}
	d.Tick(h, r)
	if d.clutchWinner != host.ID || r.Players[host.ID].Score != 100 {
		t.Fatal("clutch award")
	}
	h.Now = r.EndAt + .1
	d.Tick(h, r)
	r.Phase, r.EndAt = "live", 90
	h.Now = 89
	r.Players[host.ID].Motion.Pos = r.Map.Anchors["A"][0]
	h.Handle(host, Command{Type: "defusal-interact"})
	h.Now = 94
	d.Tick(h, r)
	if d.planted || r.Winner != 1 {
		t.Fatal("plant past deadline")
	}
}
