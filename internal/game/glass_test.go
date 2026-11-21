package game

import (
	"encoding/json"
	"math"
	"testing"
)

func paneWorld() *World {
	w := floorWorld()
	w.Glass = []GlassDefinition{{ID: 0, Axis: 2, Pos: -2, A0: -2, A1: 2, Y0: 0, Y1: 3, NX: 20, NY: 15, Support: "frame"}}
	return w
}
func TestGlassBulletHolesPenetrationAndRoomIsolation(t *testing.T) {
	base := paneWorld()
	h := NewHub(base)
	a, _ := h.Join(Hello{Create: true}, &testPeer{})
	b, _ := h.Join(Hello{Create: true}, &testPeer{})
	r, s := h.Rooms[a.Room], h.Rooms[b.Room]
	w, other := h.world(r), h.world(s)
	if w == base || w == other {
		t.Fatal("destructibles must be owned by each room")
	}
	origin, dir := Vec{0, 1.62, 0}, Vec{0, 0, -1}
	if scale := w.shootGlass(origin, dir, 10, 1); math.Abs(scale-.92) > 1e-9 {
		t.Fatal(scale)
	}
	if w.glass.panes[0].count >= 300 || w.glass.panes[0].broken {
		t.Fatal("a bullet must open a hole rather than remove the entire window")
	}
	before := w.glass.revision
	if scale := w.shootGlass(origin, dir, 10, 1); scale != 1 || before != w.glass.revision {
		t.Fatal("bullets through existing holes must not hit twice")
	}
	if other.glass.revision != 0 || other.glass.panes[0].count != 300 || len(base.Colliders) != 1 {
		t.Fatal("glass leaked across rooms / mutated the map")
	}
	state := h.roomEvent(r)["glass"].(Event)
	encoded, err := json.Marshal(state)
	if err != nil || len(encoded) > 300 {
		t.Fatalf("bounded reconnect state: %s %v", encoded, err)
	}
	beforeState := string(encoded)
	w.shatterGlass(w.glass.panes[0], 0, 1.62, dir, 1)
	encoded, _ = json.Marshal(state)
	if string(encoded) != beforeState {
		t.Fatal("a queued state event was mutated")
	}
	peer := &testPeer{}
	h.Join(Hello{Room: r.ID}, peer)
	var joined Event
	for _, e := range peer.events {
		if e["type"] == "room" {
			joined = e
		}
	}
	if !joined["glass"].(Event)["panes"].([]Event)[0]["broken"].(bool) {
		t.Fatal("late join lost destruction")
	}
	h.startRound(r)
	if h.world(r).glass.revision != 0 || h.world(r).glass.panes[0].broken {
		t.Fatal("next round must restore glass")
	}
}
func TestGlassMovementBlocksWalkAndShattersSprintAndSlide(t *testing.T) {
	for _, slide := range []bool{false, true} {
		w := paneWorld().withGlass(nil)
		m := Motion{Pos: Vec{0, 0, -1}, Ground: true}
		for range 60 {
			w.Move(&m, Input{Forward: 1, Buttons: ButtonADS})
		}
		if m.Pos.Z < -1.65 || w.glass.panes[0].broken {
			t.Fatal("slow movement crossed intact glass", m.Pos)
		}
		m = Motion{Pos: Vec{0, 0, -1}, Vel: Vec{0, 0, -7.5}, Ground: true, Sliding: slide, SlideDir: Vec{0, 0, -1}}
		for range 30 {
			w.Move(&m, Input{Forward: 1, Buttons: ButtonSprint})
		}
		if m.Pos.Z >= -2 || !w.glass.panes[0].broken {
			t.Fatal("sprint/slide did not break and cross glass", slide, m.Pos)
		}
		if w.blocked(Vec{0, 0, -2}, 1.8) {
			t.Fatal("broken pane retained collision")
		}
	}
}
func TestGlassAuthorityMeleeAndOcclusion(t *testing.T) {
	h := NewHub(paneWorld())
	a, _ := h.Join(Hello{Create: true}, &testPeer{})
	r := h.Rooms[a.Room]
	live(h, r)
	p := r.Players[a.ID]
	p.Motion = Motion{Pos: Vec{0, 0, -.5}, Ground: true}
	h.melee(r, p, Command{})
	if !h.world(r).glass.panes[0].broken {
		t.Fatal("melee did not shatter glass")
	}
	before := h.world(r).glass.revision
	h.melee(r, p, Command{})
	if before != h.world(r).glass.revision {
		t.Fatal("repeated contact emitted extra effects")
	}
	w := paneWorld().withGlass(nil)
	if scale := w.shootGlass(Vec{0, 1.62, 0}, Vec{0, 0, -1}, 1, 1); scale != 1 || w.glass.revision != 0 {
		t.Fatal("glass behind wall/nearest actor was hit")
	}
	h.Handle(a, Command{Type: "glass"})
	if before != h.world(r).glass.revision {
		t.Fatal("client authored glass state")
	}
}

func TestGlassAuthoritativeShotDamageAndNearestTarget(t *testing.T) {
	for _, test := range []struct {
		z, damage float64
		hits      uint32
	}{{-4, 18.4, 1}, {-1, 20, 0}} {
		h := NewHub(paneWorld())
		a, _ := h.Join(Hello{Create: true}, &testPeer{})
		b, _ := h.Join(Hello{Room: a.Room}, &testPeer{})
		r := h.Rooms[a.Room]
		live(h, r)
		p, q := r.Players[a.ID], r.Players[b.ID]
		p.Motion = Motion{Pos: Vec{}, Ground: true}
		q.Motion = Motion{Pos: Vec{0, 0, test.z}, Ground: true}
		w := Weapons[0]
		w.Damage, w.Head, w.Spread = 20, 1, 0
		h.shootWithRules(r, p, Command{}, w, nil, 0, 1)
		if math.Abs(q.HP-(100-test.damage)) > 1e-9 || h.world(r).glass.revision != test.hits {
			t.Fatalf("target z=%v hp=%v glass=%v", test.z, q.HP, h.world(r).glass.revision)
		}
	}
}
func TestBundledHotelGlassAndValidation(t *testing.T) {
	w := Hotel()
	if len(w.Glass) != 124 {
		t.Fatalf("hotel pane export drifted: %d", len(w.Glass))
	}
	if err := validateGlass(w.Glass); err != nil {
		t.Fatal(err)
	}
	bad := append([]GlassDefinition(nil), w.Glass...)
	bad[0].NX = 1000000
	if validateGlass(bad) == nil {
		t.Fatal("unbounded glass accepted")
	}
	// Full-map destruction is represented by at most one small entry per pane.
	copy := w.withGlass(nil)
	for _, p := range copy.glass.panes {
		p.broken = true
	}
	data, _ := json.Marshal(copy.glassState())
	if len(data) > 4000 {
		t.Fatal("full destruction snapshot too large", len(data))
	}
}
