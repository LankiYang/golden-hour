package game

import (
	"math"
	"testing"
)

func TestEquipmentDisabledInOnlineTDM(t *testing.T) {
	h, a, _, r := pair(t)
	live(h, r)
	h.Handle(a, Command{Type: "use-equipment", Equipment: "frag", Round: r.Round})
	h.Handle(a, Command{Type: "throw-grenade", Round: r.Round})
	state, _ := h.roomEvent(r)["modeState"].(Event)
	if r.equipment != nil || r.Players[a.ID].equipment != nil || state["equipment"] != nil || state["grenadesPerLife"] != nil {
		t.Fatal("online TDM granted training equipment")
	}
}

func TestSoloTDMLifeAndRound(t *testing.T) {
	h, err := NewSoloHub(bundleFixture(t), "hotel", "3")
	if err != nil {
		t.Fatal(err)
	}
	a, err := h.Join(Hello{Create: true, ModeID: "tdm"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[a.Room]
	live(h, r)
	p := r.Players[a.ID]
	throw := Command{Type: "use-equipment", Equipment: fragID, Round: r.Round}
	legacy := Command{Type: "throw-grenade", Round: r.Round}
	m := r.equipment
	if h.roomEvent(r)["modeState"].(Event)["grenadesPerLife"] != 2 {
		t.Fatal("missing legacy training allowance")
	}
	p.Motion.Pos = Vec{}
	p.ProtectedUntil = h.Now + 1
	for _, phase := range []string{"countdown", "over", "lobby"} {
		r.Phase = phase
		h.Handle(a, throw)
	}
	r.Phase = "live"
	h.Handle(a, Command{Type: throw.Type, Equipment: fragID, Round: r.Round + 1})
	h.Handle(a, Command{Type: throw.Type, Equipment: fragID, Round: r.Round, Yaw: math.NaN()})
	h.Handle(a, Command{Type: throw.Type, Equipment: "unknown", Round: r.Round})
	p.Bot = true
	h.Handle(a, throw)
	p.Bot = false
	if len(m.flights) != 0 {
		t.Fatal("accepted a stale or invalid release")
	}
	h.Handle(a, throw)
	h.Handle(a, legacy)
	if len(m.flights) != 1 || p.equipment[0].spent != 1 || p.ProtectedUntil > h.Now {
		t.Fatal("duplicate release or throw retained immunity")
	}
	h.Now++
	h.Handle(a, legacy)
	h.Now++
	h.Handle(a, throw)
	if len(m.flights) != 2 || p.equipment[0].spent != 2 {
		t.Fatal("expected exactly two live projectiles")
	}
	h.kill(r, p, nil, false)
	h.Handle(a, throw)
	if len(m.flights) != 2 || p.equipment[0].spent != 0 {
		t.Fatal("a death may not recall or release a grenade")
	}
	for range fragFuseTicks - 1 {
		m.tick(h, r)
	}
	if len(m.flights) != 2 {
		t.Fatal("fuse ended early")
	}
	m.tick(h, r)
	if len(m.flights) != 0 {
		t.Fatal("fuse failed to detonate")
	}
	var blasts int
	for _, e := range p.Peer.(*testPeer).events {
		if e["type"] == "grenade" && e["equipment"] == fragID && e["round"] == r.Round && e["explode"] == true {
			blasts++
		}
	}
	if blasts != 2 {
		t.Fatalf("got %d explosions", blasts)
	}
	h.spawn(r, p)
	h.Handle(a, throw)
	if len(m.flights) != 1 || p.equipment[0].spent != 1 {
		t.Fatal("no refill on respawn")
	}
	h.startRound(r)
	if len(m.flights) != 0 || p.equipment[0] != (equipmentUse{}) {
		t.Fatal("previous round leaked into retry")
	}
}

func TestSoloTDMBlast(t *testing.T) {
	h, a, b, r := pair(t)
	live(h, r)
	p, q := r.Players[a.ID], r.Players[b.ID]
	q.Bot = true
	p.Motion.Pos = Vec{X: 4}
	q.Motion.Pos = Vec{Z: -1.8}
	ally := &Player{ID: 1000, Bot: true, Alive: true, HP: 100, Team: p.Team}
	r.Players[ally.ID] = ally
	h.World.Colliders = append(h.World.Colliders, Collider{Min: [3]float64{-1, 0, -1}, Max: [3]float64{1, 3, -.8}})
	h.World.Build()
	point := Vec{Y: .65}
	fragBlast(h, r, p, point)
	if q.HP != 100 || ally.HP != 100 || math.Abs(p.HP-(100-170.*3/7*.6)) > .001 {
		t.Fatalf("cover, friendly or self damage: %v %v %v", q.HP, ally.HP, p.HP)
	}
	p.Motion.Pos = Vec{X: 8}
	q.Motion.Pos = Vec{X: 1}
	q.ProtectedUntil = h.Now + 1
	fragBlast(h, r, p, point)
	if q.HP != 100 {
		t.Fatal("spawn protection ignored")
	}
	h.Now++
	fragBlast(h, r, p, point)
	if q.Alive || q.Deaths != 1 || q.RespawnAt <= h.Now || p.Kills != 1 || r.Scores[p.Team] != 1 {
		t.Fatal("blast did not follow team elimination rules")
	}
	p.Motion.Pos = Vec{}
	fragBlast(h, r, p, point)
	if p.Alive || p.Kills != 1 || r.Scores[p.Team] != 1 || p.Deaths != 1 {
		t.Fatal("self damage credited a kill")
	}
}

func TestSoloTDMBlastUnderThinFloor(t *testing.T) {
	h, a, b, r := pair(t)
	live(h, r)
	owner, above := r.Players[a.ID], r.Players[b.ID]
	owner.Motion.Pos = Vec{X: 3.5}
	above.Motion.Pos = Vec{Y: .38}
	h.World.Colliders = append(h.World.Colliders, Collider{
		Min: [3]float64{-.5, .30, -2}, Max: [3]float64{.5, .38, 2},
	})
	h.World.Build()
	// A grenade under a low platform can reach the thrower through
	// the side opening, while the player standing directly above is safe.
	fragBlast(h, r, owner, Vec{Y: .06})
	if above.HP != 100 || owner.HP >= 100 {
		t.Fatalf("unexpected health above %v, beside platform %v", above.HP, owner.HP)
	}
}

func TestSoloTDMBlastAtMatchPoint(t *testing.T) {
	h, a, b, r := pair(t)
	// Either side can throw the winning grenade. Both players are in
	// lethal range and the first kill ends the round.
	for _, id := range []uint32{a.ID, b.ID} {
		live(h, r)
		r.Scores[0], r.Scores[1] = r.ScoreLimit-1, r.ScoreLimit-1
		for _, p := range r.Players {
			p.Motion.Pos = Vec{X: float64(2*p.Team - 1)}
			p.HP = 15
		}
		owner := r.Players[id]
		fragBlast(h, r, owner, Vec{Y: .06})
		if r.Phase != "over" || r.Winner != owner.Team || !owner.Alive {
			t.Fatalf("thrower team %d, result %v, winner %d", owner.Team, r.Scores, r.Winner)
		}
	}
}
