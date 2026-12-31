package game

import (
	"bytes"
	"os"
	"testing"
	"time"
)

func TestCordonNativeRooms(t *testing.T) {
	ids := []string{"cordon-field"}
	newHub := NewFieldHub
	if _, err := os.Stat("../../.local/cordon/assets/maps/catalog.json"); err == nil {
		newHub = NewLocalHub
		ids = append(ids, "cordon-halsey")
	} else if _, err := os.Stat("../../.local/cordon/assets/maps/cordon-field/1/manifest.json"); os.IsNotExist(err) {
		t.Skip("restore stadium assets first")
	}
	h, err := newHub("../..")
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range ids {
		first, second := &testPeer{}, &testPeer{}
		host, err := h.Join(Hello{Create: true, Name: "Host", ModeID: "cordon", MapID: id}, first)
		if err != nil {
			t.Fatal(err)
		}
		guest, err := h.Join(Hello{Room: host.Room, Name: "Guest"}, second)
		if err != nil {
			t.Fatal(err)
		}
		room := h.Rooms[host.Room]
		z := room.Mode.(*zombieCoop)
		h.Handle(host, Command{Type: "start"})
		advance := func(seconds int) {
			for range seconds * 60 {
				h.Tick(h.Started.Add(time.Duration(h.TickID+1) * time.Second / 60))
			}
		}
		advance(8)
		if len(z.roster) != 21 || len(z.actors) < 4 || z.actors[1].kind != 1 || len(z.cordon.supplies) != 4 || len(room.Players) != 2 {
			t.Fatalf("%s: wave=%d actors=%d supplies=%d", id, len(z.roster), len(z.actors), len(z.cordon.supplies))
		}
		for _, p := range room.Players {
			if !p.Alive || p.Motion.Pos.Y < -.1 || room.Map.World.blocked(p.Motion.Pos, 1.8) {
				t.Fatalf("bad spawn %s %+v", id, p.Motion.Pos)
			}
		}
		if len(first.data) < 24 || first.data[23] == 0 || !bytes.Equal(first.data, second.data) {
			t.Fatal("players did not receive the same infected snapshot")
		}
		player, teammate := room.Players[host.ID], room.Players[guest.ID]
		if player.Reserve[0] != cordonReserveStart || player.Reserve[3] != 15 {
			t.Fatal("unexpected starting reserve")
		}
		player.Reserve[3] = 2
		z.Tick(h, room)
		if player.Reserve[3] != 2 {
			t.Fatal("sidearm reserve refilled without a pickup")
		}
		player.HP, teammate.HP = 40, 40
		previous := teammate.Motion.Pos
		teammate.Motion.Pos = player.Motion.Pos
		pos := player.Motion.Pos
		z.cordon.supplies = []cordonPickup{{[3]float64{pos.X, pos.Y, pos.Z}, "med"}}
		z.status = "整备"
		z.Tick(h, room)
		z.status = "抵御尸潮"
		if len(z.cordon.supplies) != 0 || player.HP+teammate.HP != 125 || player.Score+teammate.Score != 25 {
			t.Fatal("one shared pickup should heal and reward exactly one player")
		}
		teammate.Motion.Pos = previous
		seat := z.seats[host.ID]
		if seat.drones != 1 {
			t.Fatal("expected one drone at deployment")
		}
		for range 8 {
			z.cordonKill(seat, &z.actors[0])
		}
		h.Handle(host, Command{Type: "coop-interact"})
		if z.cordon.flight != nil {
			t.Fatal("launch before action")
		}
		advance(1)
		for i := 0; i < 5 && z.cordon.scanUntil == 0; i++ {
			advance(1)
		}
		for _, peer := range []*testPeer{first, second} {
			var scan float64
			for _, event := range peer.events {
				if event["type"] == "coop-state" {
					scan = event["self"].(Event)["scan"].(float64)
				}
			}
			if scan < 23 || scan > 25 || seat.drones != 1 {
				t.Fatalf("team scan failed: %v seconds, %d charges", scan, seat.drones)
			}
		}
		for range 10 {
			z.actors = nil
			z.spawnCount = len(z.roster)
			advance(8)
			if z.status != "抵御尸潮" {
				t.Fatalf("%s wave %d %s", id, z.stage+1, z.status)
			}
		}
		if z.stage != 10 {
			t.Fatal(z.stage)
		}
		h.Leave(guest)
		player.Motion.Sliding = true
		player.Motion.Vel = Vec{X: 4}
		z.actors = []zombieActor{{ID: 900, pos: pos.Add(Vec{X: .4}), hp: 100}, {ID: 901, pos: pos.Add(Vec{X: -.4}), hp: 100}}
		z.slideKick(h, room, player, seat)
		z.slideKick(h, room, player, seat)
		if seat.kicks != 1 || z.actors[0].hp != 80.4 || z.actors[1].hp != 100 {
			t.Fatal("kick must only hit forward once per slide")
		}
		player.Motion.Sliding = false
		z.slideKick(h, room, player, seat)
		player.Motion.Sliding = true
		z.slideKick(h, room, player, seat)
		if seat.kicks != 2 {
			t.Fatal("a new slide should reset hits")
		}
		before := player.Score
		for len(z.actors) > 0 {
			z.hit(h, room, player, 0, 100, "leg", pos, Vec{}, "slide")
		}
		if player.Score-before != 225 || seat.bestChain != 2 {
			t.Fatal("double kill bonus")
		}
		// An interrupted windup must not deal a delayed hit after the stagger.
		z.actors = []zombieActor{{ID: 902, pos: pos.Add(Vec{X: 1}), hp: 100}}
		a := &z.actors[0]
		stats := z.rules.Combat.Enemies["walker"]
		z.cordonApproach(h, room, a, player, true, 1, 1, .1, stats)
		if a.hitAt <= h.Now {
			t.Fatal("missing windup")
		}
		z.hit(h, room, player, 0, 10, "leg", pos, Vec{}, "slide")
		if a.hitAt != 0 || a.staggerUntil <= h.Now {
			t.Fatal("stagger did not interrupt windup")
		}
		z.cordon.relay = true
		z.cordon.setZone(id, 0)
		room.EndAt = h.Now
		z.Tick(h, room)
		if z.result != "限时守点超时" || z.Outcome(room).WinnerTeam == 0 {
			t.Fatal("timeout must end in defeat")
		}
		h.Leave(host)
	}
}

func TestCordonRelayAndSupply(t *testing.T) {
	z := &zombieCoop{cordon: &cordonState{relay: true}}
	room := &Room{Map: &MapDefinition{ID: "cordon-halsey"}, Players: map[uint32]*Player{}}
	z.cordon.setZone(room.Map.ID, 0)
	for i := range 3 {
		zone := &z.cordon.zone
		pos := Vec{zone.Point[0], zone.Point[1], zone.Point[2]}
		for _, id := range []uint32{1, 2} {
			room.Players[id] = &Player{Peer: &testPeer{}, Alive: true, Motion: Motion{Pos: pos}}
		}
		z.updateRelay(room, 1)
		if zone.Seconds != 1 {
			t.Fatal("teammates must not double the upload rate")
		}
		z.actors = []zombieActor{{pos: pos}}
		z.updateRelay(room, 2)
		if zone.Seconds != 1 || zone.Status != "清除圈内感染者" {
			t.Fatal("contested zone advanced")
		}
		z.actors = nil
		z.updateRelay(room, zone.Required-1)
		if i < 2 && zone.Index != i+1 {
			t.Fatal("next zone missing")
		}
	}
	if !z.ShouldEnd(room) || z.Outcome(room).WinnerTeam != 0 {
		t.Fatal("third zone did not award the team win")
	}
	c := cordonState{flight: &cordonFlight{Job: "scan", Phase: "return"}, scanUntil: 25, pending: &cordonFlight{Job: "med"}}
	c.advanceFlight(26)
	if c.flight.Job != "scan" {
		t.Fatal("drop interrupted returning drone")
	}
	c.flight = nil
	c.advanceFlight(27)
	c.advanceFlight(30)
	if len(c.supplies) != 0 {
		t.Fatal("drop available before landing")
	}
	c.advanceFlight(31)
	c.advanceFlight(32)
	c.advanceFlight(33)
	if len(c.supplies) != 1 || c.flight != nil {
		t.Fatal("drop must be delivered once")
	}
}

func TestCordonFlightPhases(t *testing.T) {
	w := &World{Bounds: WorldBounds{-10, 10, -22, 21}, Colliders: []Collider{{Min: [3]float64{-6, 3, -6}, Max: [3]float64{6, 4, 6}}}}
	w.Build()
	p := &Player{ID: 1, Alive: true}
	c := &cordonState{}
	if c.launch(w, p, 0) || c.flight != nil {
		t.Fatal("launch through roof")
	}
	w.Colliders = nil
	w.Build()
	if !c.launch(w, p, 0) || c.scanUntil != 0 {
		t.Fatal("scan must wait for ascent")
	}
	r := &Room{Map: &MapDefinition{World: w}, Players: map[uint32]*Player{1: p}}
	phases := map[string]bool{}
	for i := 1; i < 60*45 && c.flight != nil; i++ {
		now := float64(i) * Step
		phases[c.flight.Phase] = true
		c.fly(r, w, now)
		c.advanceFlight(now)
		if c.flight != nil && c.flight.Phase == "patrol" && c.scanUntil-now > 25.001 {
			t.Fatal("scan duration")
		}
	}
	if c.flight != nil || !phases["launch"] || !phases["patrol"] || !phases["return"] || !phases["descend"] {
		t.Fatal(phases)
	}
}

func TestCordonPoseContacts(t *testing.T) {
	if _, err := os.Stat("../../.local/cordon/poses.json"); os.IsNotExist(err) {
		t.Skip("bake CORDON poses first")
	}
	_, mode, err := loadCordonMaps("../..", true)
	if err != nil {
		t.Fatal(err)
	}
	poses := mode.New().(*zombieCoop).cordon.poses
	a := zombieActor{yaw: -3.141592653589793}
	for _, tc := range []struct {
		index int
		want  string
	}{{3, "head"}, {1, "torso"}, {6, "arm"}, {11, "leg"}} {
		joint := poses[0][0][tc.index]
		o := joint.Add(Vec{Z: 2})
		d, got := poses.contact(&a, 0, Vec{}, o, Vec{Z: -1}, 4)
		if got != tc.want || d >= 2 {
			t.Fatalf("%s hit %s at %v", tc.want, got, d)
		}
		if _, blocked := poses.contact(&a, 0, Vec{}, o, Vec{Z: -1}, .2); blocked != "" {
			t.Fatal("hit beyond obstacle")
		}
	}
}

func TestCordonPressure(t *testing.T) {
	z := &zombieCoop{cordon: &cordonState{}, difficulty: coopDifficulty{RosterScale: 1, RunnerShareScale: 1}}
	for i, want := range []int{14, 21, 28, 35} {
		z.seatsAtStart = i + 1
		wave := z.cordonWave(false)
		if wave.count != want || wave.runners < 2 || wave.brutes != 0 {
			t.Fatal(wave)
		}
		field := z.cordonWave(true)
		if field.interval >= wave.interval || field.active <= wave.active {
			t.Fatal("pitch needs faster reinforcement")
		}
		z.cordon.relay = true
		relay := z.cordonWave(false)
		if relay.count <= wave.count || relay.interval >= wave.interval {
			t.Fatal("relay must keep up pressure")
		}
		z.cordon.relay = false
	}
	for z.stage = 1; z.stage <= 80; z.stage++ {
		wave := z.cordonWave(true)
		if wave.active > 22 || wave.count > 110 || wave.brutes < 1 || wave.runners+wave.brutes >= wave.count {
			t.Fatal(wave)
		}
	}
}

func TestCordonAmmoDrought(t *testing.T) {
	z := &zombieCoop{cordon: &cordonState{}}
	seat := &coopSeat{}
	for _, stage := range []int{0, 2, 4, 20} {
		z.stage = stage
		z.cordon.supplies = nil
		limit := max(4, 6-stage/2)
		z.cordon.killsSinceAmmo = limit - 1
		z.cordon.drop(cordonPickup{Kind: "med"})
		z.cordonKill(seat, &zombieActor{})
		if len(z.cordon.supplies) != 1 || z.cordon.killsSinceAmmo != limit {
			t.Fatal("occupied drop should remain due")
		}
		z.cordonKill(seat, &zombieActor{pos: Vec{X: 2}})
		if len(z.cordon.supplies) != 2 || z.cordon.supplies[1].Kind != "ammo" || z.cordon.killsSinceAmmo != 0 {
			t.Fatal("ammo pity drop missing")
		}
	}
}

func TestFieldCatalogIsolated(t *testing.T) {
	if _, err := os.Stat("../../.local/cordon/assets/maps/cordon-field/1/manifest.json"); os.IsNotExist(err) {
		t.Skip("requires baked field")
	}
	h, err := NewFieldHub("../..")
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"cordon-halsey", "dust2", "grayharbor", "sublevel-07-defusal"} {
		if _, ok := h.Catalog.Map(id); ok {
			t.Fatalf("unexpected preview map: %s", id)
		}
	}
	for _, mode := range []string{"cordon", "cordon-relay"} {
		if !h.Catalog.Supports("cordon-field", mode) || h.Catalog.Supports("hotel", mode) {
			t.Fatal(mode)
		}
	}
	if h.Catalog.Supports("cordon-field", "tdm") || !h.Catalog.Supports("hotel", "tdm") {
		t.Fatal("bad team queue")
	}
}

// After ten randomized waves the native-room host may be dead. Exercise pickup
// eligibility explicitly so the reserve assertions always cover a live player.
func TestCordonReservePickup(t *testing.T) {
	p := &Player{ID: 1, Peer: &testPeer{}}
	room := &Room{Players: map[uint32]*Player{p.ID: p}}
	z := &zombieCoop{cordon: &cordonState{}, seats: map[uint32]*coopSeat{p.ID: {primary: 0}}}
	p.Reserve[0] = cordonReserveMax - 5
	z.cordon.supplies = []cordonPickup{{Kind: "ammo"}}
	z.collectCordon(room)
	if len(z.cordon.supplies) != 1 || p.Reserve[0] != cordonReserveMax-5 {
		t.Fatal("dead player collected pickup")
	}
	p.Alive, p.HP = true, 100
	z.collectCordon(room)
	if p.Reserve[0] != cordonReserveMax || len(z.cordon.supplies) != 0 {
		t.Fatal("reserve cap")
	}
	z.cordon.supplies = []cordonPickup{{Kind: "ammo"}}
	z.collectCordon(room)
	if len(z.cordon.supplies) != 1 {
		t.Fatal("full reserve consumed pickup")
	}
	// A crate left beneath a player at the cap is still eligible after
	// reloading. Keep the reload cost distinct from the next pickup tick.
	score := p.Score
	w := p.weapon(p.Weapon)
	p.Ammo[p.Weapon] = w.Mag - 1
	p.finishReloadStep(w)
	if p.Ammo[p.Weapon] != w.Mag || p.Reserve[p.Weapon] != cordonReserveMax-1 || p.Score != score {
		t.Fatal("one round must move from reserve to magazine before collection")
	}
	z.collectCordon(room)
	if len(z.cordon.supplies) != 0 || p.Reserve[p.Weapon] != cordonReserveMax || p.Score != score+25 {
		t.Fatal("reload did not allow one capped pickup")
	}
	p.Ammo[p.Weapon]--
	p.finishReloadStep(w)
	z.collectCordon(room)
	if p.Reserve[p.Weapon] != cordonReserveMax-1 || p.Score != score+25 {
		t.Fatal("consumed pickup was awarded twice")
	}
}

func TestParallelStadiumRooms(t *testing.T) {
	if _, err := os.Stat("../../.local/cordon/assets/maps/cordon-field/1/manifest.json"); os.IsNotExist(err) {
		t.Skip("restore stadium assets first")
	}
	h, err := NewFieldHub("../..")
	if err != nil {
		t.Fatal(err)
	}
	worlds := map[*World]bool{}
	for _, mode := range []string{"cordon", "cordon-relay", "cordon", "cordon-relay"} {
		b, err := h.Join(Hello{Create: true, MapID: "cordon-field", ModeID: mode}, &benchPeer{})
		if err != nil {
			t.Fatal(err)
		}
		h.Handle(b, Command{Type: "start"})
		r := h.Rooms[b.Room]
		w := h.world(r)
		if w == r.Map.World || worlds[w] {
			t.Fatal("shared collision scratch in co-op")
		}
		worlds[w] = true
	}
	for i := 1; i <= 480; i++ {
		h.Tick(h.Started.Add(time.Duration(i) * time.Second / TickRate))
	}
	for _, r := range h.Rooms {
		if r.Phase != "live" || len(r.Mode.(*zombieCoop).actors) == 0 {
			t.Fatal("co-op room failed to deploy")
		}
	}
}
