package game

import (
	"math"
	"testing"
	"time"
)

func TestTeamSpawnNeedsFiveSupportedPlacesOnEachSide(t *testing.T) {
	w := floorWorld()
	m := MapDefinition{World: w}
	for team := range 2 {
		for i := range 5 {
			m.Spawns = append(m.Spawns, Spawn{Team: team, Pos: Vec{X: float64(i * 3), Z: float64(10 * team)}})
		}
	}
	mode := TeamDeathmatch{}
	if err := mode.ValidateMap(m); err != nil {
		t.Fatal(err)
	}
	for _, pos := range []Vec{m.Spawns[0].Pos, m.Spawns[8].Pos, {Y: 3, Z: 12}} {
		m.Spawns[9].Pos = pos
		if err := mode.ValidateMap(m); err == nil {
			t.Errorf("accepted unusable fifth seat %v", pos)
		}
	}
}

func TestTeamRespawnAvoidsEnemySightAndOccupiedCover(t *testing.T) {
	w := floorWorld()
	w.Colliders = append(w.Colliders, Collider{Min: [3]float64{4, 0, -1}, Max: [3]float64{5, 3, 1}})
	w.Build()
	base := Spawn{Team: 1, Pos: Vec{X: 10}}
	exposed := Spawn{Team: 1, Pos: Vec{Z: 28}}
	m := MapDefinition{World: w, Spawns: []Spawn{{Team: 0}, exposed, base}}
	enemy := &Player{ID: 1, Team: 0, Alive: true}
	p := &Player{ID: 2, Team: 1}
	ally := &Player{ID: 3, Team: 1, Bot: true, Motion: Motion{Pos: base.Pos}}
	r := &Room{Map: &m, Phase: "live", Mode: TeamDeathmatch{}, Players: map[uint32]*Player{1: enemy, 2: p, 3: ally}}
	h := &Hub{}
	choose := func(want Spawn) {
		t.Helper()
		if got, ok := r.Mode.ChooseSpawn(h, r, p); !ok || got != want {
			t.Fatalf("got %v, %v, want %v", got, ok, want)
		}
	}
	choose(base)
	ally.Alive = true
	choose(exposed)
	ally.Alive = false
	// Low cover hides the chest but leaves the head exposed.
	w.Colliders[1].Max[1] = 1.56
	w.Build()
	choose(exposed)
}

func TestTeamOpeningPrefersLanesButRetainsCoveredReserves(t *testing.T) {
	preferred := Spawn{Pos: Vec{X: 3}}
	reserve := Spawn{Pos: Vec{X: 15}, Role: "reserve"}
	m := MapDefinition{World: floorWorld(), Spawns: []Spawn{preferred, reserve}}
	p := &Player{ID: 1}
	mate := &Player{ID: 2, Alive: true, Motion: Motion{Pos: Vec{X: 1}}}
	r := &Room{Map: &m, Phase: "countdown", Mode: TeamDeathmatch{}, Players: map[uint32]*Player{1: p, 2: mate}}
	h := &Hub{}
	choose := func(want Spawn) {
		t.Helper()
		if got, ok := r.Mode.ChooseSpawn(h, r, p); !ok || got != want {
			t.Fatalf("got %v, %v, want %v", got, ok, want)
		}
	}
	choose(preferred)
	mate.Motion.Pos = preferred.Pos
	choose(reserve)
	mate.Motion.Pos = Vec{X: 1}
	r.Phase = "live"
	choose(reserve)
}

func TestTeamSpawnWaitsForFreeHomePoint(t *testing.T) {
	h := &Hub{Now: 10}
	peer := &testPeer{}
	p := &Player{ID: 1, Team: 1, Peer: peer}
	mate := &Player{ID: 2, Team: 1, Alive: true, Motion: Motion{Pos: Vec{X: 14}}}
	home := Spawn{Team: 1, Pos: mate.Motion.Pos}
	m := MapDefinition{World: floorWorld(), Spawns: []Spawn{{Team: 0}, home}}
	r := &Room{Map: &m, Phase: "live", Mode: TeamDeathmatch{}, Players: map[uint32]*Player{1: p, 2: mate}, EndAt: 120, ScoreLimit: 40}
	h.spawn(r, p)
	if p.Alive || p.RespawnAt <= h.Now || len(peer.events) != 0 {
		t.Fatalf("wrong-team or phantom spawn at %v", p.Motion.Pos)
	}
	mate.Motion.Pos.X -= 3
	h.Now = p.RespawnAt
	h.tickRoom(r, time.Now(), false)
	if !p.Alive || p.Motion.Pos != home.feet() || p.RespawnAt != 0 {
		t.Fatalf("failed to retry on free home point: %v", p.Motion.Pos)
	}
}

func TestSourceTeamsDeployAndReplaceEliminatedBot(t *testing.T) {
	h, err := NewBundledHub()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"killhouse", "rust", "crash", "favela"} {
		t.Run(id, func(t *testing.T) {
			b, err := h.Join(Hello{Create: true, MapID: id, ModeID: "tdm"}, &benchPeer{})
			if err != nil {
				t.Fatal(err)
			}
			defer h.Leave(b)
			r := h.Rooms[b.Room]
			h.Handle(b, Command{Type: "team", Team: 1})
			h.Handle(b, Command{Type: "start"})
			seats(t, r, 1)
			// Check the entire candidate pool, including the alternate points
			// not occupied on this particular deployment.
			w := h.world(r)
			for _, s := range r.Map.Spawns {
				actor := Player{Motion: Motion{Pos: s.feet()}}
				for _, q := range r.Map.Spawns {
					if q.Team == s.Team {
						continue
					}
					enemy := Motion{Pos: q.feet()}
					if _, seen := w.botSight(enemy.combatEye(), &actor); seen || w.visible(enemy.combatEye(), actor.Motion.combatEye()) {
						t.Fatalf("exposed spawn %v from %v", s.Pos, q.Pos)
					}
				}
			}
			var span [2]float64
			var rightFlank [2]int
			var bot *Player
			checkHome := func(p *Player) {
				t.Helper()
				for _, s := range r.Map.Spawns {
					if p.Team == s.Team && p.Motion.Pos == s.feet() && p.Yaw == s.Yaw && p.Alive {
						return
					}
				}
				t.Fatalf("player %d not facing out from an assigned home point: team %d at %v", p.ID, p.Team, p.Motion.Pos)
			}
			for _, p := range r.Players {
				checkHome(p)
				if p.Motion.Pos.X > 0 {
					rightFlank[p.Team]++
				}
				if p.Team == 0 && p.Bot {
					bot = p
				}
				for _, q := range r.Players {
					if q.ID == p.ID {
						continue
					}
					if spawnOverlap(q.Motion.Pos, p.Motion.Pos) {
						t.Fatalf("stacked at %v / %v", p.Motion.Pos, q.Motion.Pos)
					}
					if p.Team == q.Team {
						d := p.Motion.Pos.Sub(q.Motion.Pos)
						span[p.Team] = math.Max(span[p.Team], math.Hypot(d.X, d.Z))
					}
				}
			}
			if id == "killhouse" {
				for _, n := range rightFlank {
					if n < 2 || n > 3 {
						t.Fatalf("warehouse openings should split each team 2/3 between exits, got %v on right", rightFlank)
					}
				}
			}
			if span[0] < 8 || span[1] < 8 {
				t.Fatalf("opening team clustered %v", span)
			}
			h.Tick(h.Started.Add(time.Duration(h.Now*float64(time.Second)) + 4*time.Second))
			if bot == nil || r.Phase != "live" {
				t.Fatal("missing opponent at live start")
			}
			h.kill(r, bot, r.Players[b.ID], false)
			score, end := r.Scores, r.EndAt
			if bot.RespawnAt <= h.Now {
				t.Fatal("bot not waiting to respawn")
			}
			late, err := h.Join(Hello{Room: r.ID}, &benchPeer{})
			if err != nil {
				t.Fatal(err)
			}
			defer h.Leave(late)
			seats(t, r, 2)
			checkHome(r.Players[late.ID])
			if r.Players[bot.ID] != nil || r.Players[late.ID].Team != 0 || r.Scores != score || r.EndAt != end {
				t.Fatal("late join displaced a live bot or changed the match state")
			}
		})
	}
}
