package game

import (
	"encoding/binary"
	"encoding/json"
	"math"
	"testing"
	"time"

	"github.com/LankiYang/golden-hour/assets"
)

func classicTestRoom(t *testing.T, id, version string) (*Hub, Binding, *Room, *classicTraining) {
	t.Helper()
	h, err := NewSoloHub(assets.Maps, id, version)
	if err != nil {
		t.Fatal(err)
	}
	if !h.ClassicAvailable() {
		t.Fatalf("%s missing classic training", id)
	}
	b, err := h.Join(Hello{Quick: true, ModeID: "tdm", Classic: true, ShotAcks: true, RoundStats: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[b.Room]
	live(h, r)
	return h, b, r, r.Mode.(*classicTraining)
}

func TestClassicTrainingScope(t *testing.T) {
	var hello Hello
	if err := json.Unmarshal([]byte(`{"modeId":"tdm","classic":true,"create":true}`), &hello); err != nil || hello.Classic {
		t.Fatalf("network JSON exposed a local option: %+v (%v)", hello, err)
	}
	online := NewHub(floorWorld())
	hello.Classic = true
	if _, err := online.Join(hello, &testPeer{}); err == nil {
		t.Fatal("online hub accepted classic training")
	}
	registry, err := readRegistry(assets.Maps)
	if err != nil {
		t.Fatal(err)
	}
	for _, ref := range registry.Maps {
		h, err := NewSoloHub(assets.Maps, ref.ID, ref.Version)
		if err != nil {
			t.Fatal(err)
		}
		switch ref.ID {
		case "hotel", "shipment", "terminal", "nuketown", "sublevel-07":
			if !h.ClassicAvailable() {
				t.Fatal("missing classic map", ref.ID)
			}
		default:
			if _, err := h.Join(hello, &testPeer{}); err == nil || h.ClassicAvailable() {
				t.Fatal("unexpected classic map", ref.ID)
			}
		}
		if _, err := h.Join(Hello{Classic: true, Create: true, ModeID: "hardpoint"}, &testPeer{}); err == nil {
			t.Fatal("classic hardpoint accepted")
		}
		b, err := h.Join(Hello{Create: true, ModeID: "tdm"}, &testPeer{})
		if err != nil {
			t.Fatal(err)
		}
		r := h.Rooms[b.Room]
		live(h, r)
		h.Handle(b, Command{Type: "dive"})
		h.Handle(b, Command{Type: "k9"})
		if _, ok := r.Mode.(TeamDeathmatch); !ok || r.Players[b.ID].Motion.posture != standing {
			t.Fatal("classic leaked into normal training")
		}
	}
}

func TestClassicK9MapRoutes(t *testing.T) {
	registry, err := readRegistry(assets.Maps)
	if err != nil {
		t.Fatal(err)
	}
	for _, ref := range registry.Maps {
		if !classicMap(ref.ID) {
			continue
		}
		t.Run(ref.ID, func(t *testing.T) {
			h, b, r, m := classicTestRoom(t, ref.ID, ref.Version)
			owner := r.Players[b.ID]
			q := &Player{ID: 900, Team: 1 - owner.Team, Bot: true}
			r.Players[q.ID] = q
			var origins, goals []Vec
			for _, s := range r.Map.Spawns {
				if !h.world(r).spawnClear(s.feet()) {
					continue
				}
				if s.Team == owner.Team {
					origins = append(origins, s.feet())
				} else {
					goals = append(goals, s.feet())
				}
			}
			if len(origins) == 0 || len(goals) == 0 {
				t.Fatal("no usable spawns")
			}
			r.ScoreLimit = len(origins)*len(goals)*2 + 1
			for range 2 {
				for _, start := range origins {
					for _, goal := range goals {
						owner.Motion = Motion{Ground: true, Pos: start}
						q.Motion = Motion{Ground: true, Pos: goal}
						q.Alive, q.HP = true, 100
						m.deploy(h, r, owner)
						dog := m.dogs[owner.Team]
						for q.Alive && h.Now < dog.expires {
							dog.hunt(h, r)
							h.Now += Step
						}
						if q.Alive {
							t.Errorf("%v to %v stalled at %v", start, goal, dog.actor.Motion.Pos)
						}
					}
				}
				origins, goals = goals, origins
			}
		})
	}
}

func TestClassicDiveMovement(t *testing.T) {
	h, b, r, m := classicTestRoom(t, "hotel", "3")
	p := r.Players[b.ID]
	h.World = paneWorld()
	w := h.world(r)
	p.Motion = Motion{Ground: true}
	dive := Command{Type: "dive", Round: r.Round}
	h.Handle(b, dive)
	if p.Motion.posture != prone || p.Motion.combatEye().Y != .5 || !p.Motion.Crouch {
		t.Fatal("stationary dive should go prone", p.Motion)
	}
	w.Move(&p.Motion, Input{Right: 1})
	if p.Motion.Vel.X > 1.3 || p.Motion.Pos.X <= 0 {
		t.Fatal("prone crawl speed", p.Motion)
	}
	h.Handle(b, dive)
	h.ApplyInput(b, Input{Type: "input", Seq: 1, Forward: 1})
	h.Handle(b, dive)
	if p.Motion.posture != diving || p.Motion.Ground || m.frame(h, r, p)["stance"] != "dive" {
		t.Fatal("missing airborne state", p.Motion)
	}
	seenSlide := false
	for range TickRate {
		w.Move(&p.Motion, Input{Yaw: math.Pi})
		seenSlide = seenSlide || p.Motion.posture == bellySlide
	}
	if !seenSlide || p.Motion.posture != prone || p.Motion.Pos.Z > -5 || !w.glass.panes[0].broken || !p.Motion.Ground {
		t.Fatalf("dive through glass ended at %+v with slide=%v", p.Motion, seenSlide)
	}
	w.Move(&p.Motion, Input{Buttons: ButtonJump})
	if p.Motion.posture != standing || p.Motion.Ground || p.Motion.Vel.Y <= 0 {
		t.Fatal("jump did not exit prone")
	}
}

func TestClassicCrawlOutFromHotelTable(t *testing.T) {
	h, b, r, m := classicTestRoom(t, "hotel", "3")
	p := r.Players[b.ID]
	// Edge of the stone tabletop in the dining room. A prone player fits
	// underneath, a crouching player does not.
	p.Motion = Motion{Ground: true, Pos: Vec{X: -16.5, Z: -10.96}, posture: prone, Crouch: true}
	w := h.world(r)
	if w.blocked(p.Motion.Pos, proneHeight) || m.frame(h, r, p)["riseBlocked"] != true {
		t.Fatal("missing low ceiling hint")
	}
	h.Handle(b, Command{Type: "dive"})
	if p.Motion.posture != prone {
		t.Fatal("stood through a tabletop")
	}
	for range TickRate / 2 {
		w.Move(&p.Motion, Input{Forward: 1})
	}
	if m.frame(h, r, p)["riseBlocked"] != nil || p.Motion.posture != prone {
		t.Fatal("crawl out failed", p.Motion)
	}
	h.Handle(b, Command{Type: "dive"})
	if p.Motion.posture != standing || p.Motion.Crouch {
		t.Fatal("could not stand in the aisle", p.Motion)
	}
}

func TestClassicProneHitboxAndDiveKill(t *testing.T) {
	h, b, r, _ := classicTestRoom(t, "hotel", "3")
	h.World = floorWorld()
	p := r.Players[b.ID]
	p.Motion = Motion{Ground: true}
	q := &Player{ID: 900, Team: 1 - p.Team, Bot: true, Alive: true, HP: 100, Motion: Motion{Pos: Vec{Z: -4}, Ground: true}}
	q.Ammo[0] = 2
	r.Players[q.ID] = q
	h.Handle(b, Command{Type: "dive"})
	h.TickID = 12
	p.recordHistory(p.currentState(h.TickID))
	h.Handle(b, Command{Type: "dive"}) // now standing, rewind to prone
	w := Weapon{ID: "ar", Pellets: 1, Damage: 60, Head: 1, Range: 100}
	h.shootWithRules(r, q, Command{Tick: 12, Yaw: math.Pi}, w, nil, 0, 1)
	if p.HP != 100 {
		t.Fatal("a standing shot hit the prone body")
	}
	h.shootWithRules(r, q, Command{Tick: 12, Yaw: math.Pi, Pitch: math.Atan2(.5-1.62, 4)}, w, nil, 0, 1)
	if p.HP != 40 {
		t.Fatal("prone body did not take damage", p.HP)
	}
	h.ApplyInput(b, Input{Type: "input", Seq: 1, Right: 1})
	h.Handle(b, Command{Type: "dive"})
	w.Damage = 120
	h.shootWithRules(r, p, Command{Tick: 12}, w, nil, 0, 1)
	events := p.Peer.(*testPeer).events
	kill := events[len(events)-1]
	if q.Alive || kill["type"] != "kill" || kill["dive"] != true || kill["killer"] != p.ID {
		t.Fatalf("missing dive credit: %v", kill)
	}
	h.spawn(r, p)
	if p.Motion.posture != standing {
		t.Fatal("respawn inherited dive")
	}
}

func TestClassicK9ChargeAttackAndReset(t *testing.T) {
	h, b, r, m := classicTestRoom(t, "hotel", "3")
	p := r.Players[b.ID]
	peer := p.Peer.(*testPeer)
	h.World = floorWorld()
	p.Motion = Motion{Ground: true}
	q := &Player{ID: 900, Team: 1 - p.Team, Alive: true, HP: 100, Bot: true, Motion: Motion{Ground: true, Pos: Vec{Z: -5}}}
	r.Players[q.ID] = q
	call := Command{Type: "k9", Round: r.Round}
	h.Handle(b, call)
	if m.dogs[p.Team] != nil || peer.events[len(peer.events)-1]["action"] != "charging" {
		t.Fatal("deployed before ready")
	}
	h.kill(r, q, p, false)
	if m.chargeTicks[p.Team] != 0 {
		t.Fatal("kills must not bypass the charge time")
	}
	for range 80 * TickRate {
		h.Now += Step
		m.Tick(h, r)
	}
	if peer.events[len(peer.events)-1]["action"] != "ready" {
		t.Fatal("did not notify the handler")
	}
	h.Handle(b, Command{Type: "k9", Round: r.Round + 1})
	if m.dogs[p.Team] != nil {
		t.Fatal("stale round deployment")
	}
	h.Handle(b, call)
	dog := m.dogs[p.Team]
	h.Handle(b, call)
	if dog == nil || math.Abs(dog.expires-h.Now-40) > 1e-6 || m.chargeTicks[p.Team] != 0 || m.dogs[p.Team] != dog || peer.events[len(peer.events)-1]["action"] != "active" {
		t.Fatal("duplicate deployment")
	}
	h.kill(r, p, nil, false)
	q.Alive, q.HP, q.ProtectedUntil = true, 100, h.Now+1
	for range TickRate {
		m.Tick(h, r)
		h.Now += Step
	}
	if !q.Alive || dog.target != 0 {
		t.Fatal("dog hunted a protected player")
	}
	for range TickRate * 2 {
		m.Tick(h, r)
		h.Now += Step
	}
	kill := peer.events[len(peer.events)-1]
	if q.Alive || p.Kills != 2 || r.Scores[p.Team] != 2 || kill["type"] != "kill" || kill["killer"] != p.ID || kill["weapon"] != "k9" || m.chargeTicks[p.Team] != 0 {
		t.Fatalf("autonomous kill after handler death: %+v", kill)
	}
	h.Now = dog.expires
	m.Tick(h, r)
	if m.dogs[p.Team] != nil || peer.events[len(peer.events)-1]["action"] != "depleted" {
		t.Fatal("battery failed to expire")
	}
	h.startRound(r)
	if m.chargeTicks != [2]int{} || m.dogs != [2]*k9Unit{} {
		t.Fatal("classic state leaked between rounds")
	}
}

func TestClassicK9HitCoverAndCounterplay(t *testing.T) {
	h, b, r, m := classicTestRoom(t, "hotel", "3")
	h.World = floorWorld()
	p := r.Players[b.ID]
	p.Motion = Motion{Ground: true}
	q := &Player{ID: 900, Team: 1 - p.Team, Bot: true, Alive: true, HP: 100, Motion: Motion{Ground: true, Pos: Vec{Z: -4}}}
	r.Players[q.ID] = q
	m.chargeTicks[q.Team] = k9ChargeTicks - 1
	m.Tick(h, r)
	dog := m.dogs[q.Team]
	if dog == nil || dog.target != p.ID {
		t.Fatal("enemy did not deploy")
	}
	q.Motion.Pos.X = 4
	dog.actor.Motion.Pos = Vec{Z: -4}
	m.deploy(h, r, p)
	m.dogs[p.Team].actor.Motion.Pos = Vec{Z: -3}
	w := Weapon{ID: "ar", Pellets: 1, Damage: 60, Head: 1, Range: 100}
	fire := func() {
		h.shootWithRules(r, p, Command{Pitch: math.Atan2(.5-1.62, 4)}, w, nil, 0, 1)
	}
	h.World.Colliders = append(h.World.Colliders, Collider{Min: [3]float64{-1, 0, -2.1}, Max: [3]float64{1, 2, -2}})
	h.World.Build()
	fire()
	if dog.actor.HP != 100 {
		t.Fatal("shot through cover")
	}
	h.World = floorWorld()
	fire()
	if dog.actor.HP != 40 || m.dogs[p.Team].actor.HP != 100 {
		t.Fatal("incorrect enemy or allied dog damage")
	}
	fire()
	events := p.Peer.(*testPeer).events
	e := events[len(events)-1]
	if e["type"] != "k9" || e["action"] != "destroyed" || e["killer"] != p.ID || m.dogs[q.Team] != nil || p.Kills != 0 || r.Scores != [2]int{} {
		t.Fatalf("destroying a unit must not award a player kill: %v", e)
	}
	if p.shotStats.Shots != 3 || p.shotStats.Hits != 2 {
		t.Fatal("shot statistics do not match hit confirmations", p.shotStats)
	}
}

func TestClassicFrameAndInput(t *testing.T) {
	h, b, r, m := classicTestRoom(t, "hotel", "3")
	p := r.Players[b.ID]
	p.Motion = Motion{Ground: true}
	h.World = floorWorld()
	m.chargeTicks[p.Team] = k9ChargeTicks
	h.Handle(b, Command{Type: "k9"})
	h.ApplyInput(b, Input{Type: "input", Seq: 1, Right: -1})
	h.Handle(b, Command{Type: "dive"})
	for i := 1; i <= 2; i++ {
		h.Tick(h.Started.Add(10*time.Second + time.Duration(i)*time.Second/TickRate))
	}
	peer := p.Peer.(*testPeer)
	frame := peer.events[len(peer.events)-1]
	if frame["type"] != "classic" || frame["stance"] != "dive" || frame["eye"] != float32(.5) || frame["tick"] != binary.LittleEndian.Uint32(peer.data[4:]) ||
		peer.data[3] != 4 || peer.data[13] != 1 || peer.data[SnapshotHeader+57]&2 == 0 || p.Motion.Pos.X >= 0 {
		t.Fatalf("state and snapshot did not agree: %+v", frame)
	}
	if dogs := frame["k9"].([]k9Frame); len(dogs) != 1 || dogs[0].Owner != p.ID || dogs[0].Battery <= 0 || dogs[0].Battery >= 1 {
		t.Fatal("invalid K9 frame", dogs)
	}
}

func TestClassicK9RewindAndBotTarget(t *testing.T) {
	h, b, r, m := classicTestRoom(t, "hotel", "3")
	h.World = floorWorld()
	p := r.Players[b.ID]
	p.Motion = Motion{Ground: true}
	q := &Player{ID: 900, Team: 1 - p.Team, Bot: true, Alive: true, HP: 100, AI: &BotState{AimYaw: math.Pi},
		Motion: Motion{Ground: true, Pos: Vec{Z: -8}}}
	r.Players[q.ID] = q
	m.deploy(h, r, p)
	friend := m.dogs[p.Team]
	friend.actor.Motion.Pos.Z = -4
	h.botPerceive(r, q)
	if r.botTarget(q.Team, q.AI.Target) != &friend.actor {
		t.Fatal("a visible attacking K9 was ignored")
	}
	friend.hit(h, r, q, 100, Vec{}, Vec{})
	if r.botTarget(q.Team, q.AI.Target) != nil {
		t.Fatal("destroyed unit is still targetable")
	}
	m.deploy(h, r, q)
	q.Motion.Pos.X = 6
	dog := m.dogs[q.Team]
	h.TickID = 12
	dog.hunt(h, r)
	dog.actor.Motion.Pos.X = 1
	h.TickID = 18
	w := Weapon{ID: "ar", Pellets: 1, Damage: 50, Head: 1, Range: 100}
	cmd := Command{Tick: h.TickID, Pitch: math.Atan2(.5-1.62, 8)}
	h.shootWithRules(r, p, cmd, w, nil, 0, 1)
	if dog.actor.HP != 100 {
		t.Fatal("current position should miss the shot")
	}
	cmd.Tick = 12
	h.shootWithRules(r, p, cmd, w, nil, 0, 1)
	if dog.actor.HP != 50 {
		t.Fatal("shot at the previously rendered K9 did not connect")
	}
}
