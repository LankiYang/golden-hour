package game

import (
	"math"
	"testing"
	"time"
)

func TestShipmentAuthoritativePortalsAndRoutes(t *testing.T) {
	d, ok := DefaultCatalog(Hotel()).Map("shipment")
	if !ok || d.ClientScene != "gltf" {
		t.Fatal("Shipment map is unavailable")
	}
	w := d.World
	for _, s := range d.Spawns {
		if w.blocked(s.Pos.Add(Vec{Y: .015}), 1.8) || len(w.route(d.Spawns[0].Pos, s.Pos)) == 0 {
			t.Fatalf("unsafe/unreachable spawn: %v", s.Pos)
		}
	}
	for _, portal := range []struct {
		key string
		yaw float64
	}{
		{key: "west-through", yaw: math.Pi / 2},
		{key: "east-through", yaw: math.Pi / 2},
	} {
		p := d.Anchors[portal.key][0]
		forward := Vec{X: math.Cos(portal.yaw), Z: -math.Sin(portal.yaw)}
		for x := -2.4; x <= 2.4; x += .05 {
			q := p.Add(Vec{X: forward.X * x, Y: .19, Z: forward.Z * x})
			if w.blocked(q, 1.8) {
				t.Fatalf("%s interior is blocked at %.2f", portal.key, x)
			}
		}
		// The open end admits a ray, while the opposite end remains a real
		// container wall. The anchor names stay stable for gameplay callers.
		open := p.Add(Vec{X: forward.X * 3.8, Y: 1.6, Z: forward.Z * 3.8})
		into := Vec{X: -forward.X, Z: -forward.Z}
		if w.Ray(open, into, 1.5) < 1.5 {
			t.Fatalf("%s open end is blocked", portal.key)
		}
		inside := p.Add(Vec{X: -forward.X * 2.45, Y: 1.6, Z: -forward.Z * 2.45})
		if w.Ray(inside, into, 1.5) >= 1.5 {
			t.Fatalf("%s closed end does not block shots", portal.key)
		}
		if w.Ray(p.Add(Vec{Y: 1.6}), Vec{X: -forward.Z, Z: forward.X}, 2) >= 2 {
			t.Fatalf("%s side wall does not block shots", portal.key)
		}
	}
	for _, n := range w.Nodes {
		for _, j := range n.Links {
			from, to := n.Vec(), w.Nodes[j].Vec()
			for step := 0; step <= 32; step++ {
				p := from.Add(to.Sub(from).Mul(float64(step) / 32)).Add(Vec{Y: .015})
				if w.blocked(p, 1.8) {
					t.Fatalf("route crosses collision: %v -> %v", from, to)
				}
			}
		}
	}
}

func TestShipmentHostStartQuickJoinAndBotCombat(t *testing.T) {
	h := NewHub(Hotel())
	b, err := h.Join(Hello{Create: true, MapID: "shipment", ModeID: "tdm"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[b.Room]
	if r.Phase != "lobby" || len(r.Players) != 10 {
		t.Fatal("host room must wait for start and fill bots")
	}
	guest, err := h.Join(Hello{Room: b.Room}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	h.Handle(guest, Command{Type: "start"})
	if r.Phase != "lobby" {
		t.Fatal("guest started host room")
	}
	h.Handle(b, Command{Type: "start"})
	if r.Phase != "countdown" {
		t.Fatal("host failed to start Shipment")
	}
	r.ScoreLimit = 1000
	for tick := 1; tick <= 60*60; tick++ {
		h.Tick(h.Started.Add(time.Duration(tick) * time.Second / 60))
	}
	kills, deaths := 0, 0
	for _, p := range r.Players {
		if p.Bot {
			kills += p.Kills
			deaths += p.Deaths
		}
	}
	if kills < 2 || deaths < 2 {
		t.Fatalf("bots failed to fight/respawn: %d kills / %d deaths", kills, deaths)
	}
	t.Logf("Shipment 60s: %d bot kills / %d bot deaths, score=%v", kills, deaths, r.Scores)
	quick, err := h.Join(Hello{Quick: true, MapID: "shipment", ModeID: "tdm"}, &testPeer{})
	if err != nil || quick.Room != b.Room {
		t.Fatalf("quick join missed live Shipment room: %v", err)
	}
	fresh := NewHub(Hotel())
	q, err := fresh.Join(Hello{Quick: true, MapID: "shipment", ModeID: "tdm"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	if fresh.Rooms[q.Room].Phase != "countdown" {
		t.Fatal("quick-created Shipment should start automatically")
	}
}
