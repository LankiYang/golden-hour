package game

import (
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
	for _, key := range []string{"west-through", "east-through"} {
		p := d.Anchors[key][0]
		for z := -3.6; z <= 3.6; z += .05 {
			if w.blocked(p.Add(Vec{Y: .19, Z: z}), 1.8) {
				t.Fatalf("%s doorway is blocked at %.2f", key, z)
			}
		}
		if w.Ray(p.Add(Vec{Y: 1.6, Z: -3.8}), Vec{Z: 1}, 7.6) < 7.6 {
			t.Fatalf("%s has an invisible rear wall", key)
		}
		if w.Ray(p.Add(Vec{Y: 1.6}), Vec{X: 1}, 2) > 1.3 {
			t.Fatalf("%s side wall does not block shots", key)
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
