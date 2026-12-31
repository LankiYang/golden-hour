package game

import (
	"bytes"
	"encoding/json"
	"maps"
	"testing"
	"time"
)

func TestActorGearUsesAppliedCatalogSelections(t *testing.T) {
	// Include nonstandard defaults (the AR optic and Vector grip), the
	// pistol's missing stock and the two dedicated loadout channels.
	for slot, weapon := range weaponCatalog {
		t.Run(weapon.id, func(t *testing.T) {
			p := &Player{ID: 91, Alive: true, Peer: &testPeer{}, Weapon: slot, Deaths: 2}
			apply := func(b WeaponBuild) {
				p.updateLoadout("lobby", Command{
					M200Build:    &M200Build{Muzzle: "m200quiet"},
					RPKBuild:     &RPKBuild{Magazine: "rpk75"},
					WeaponBuilds: map[string]WeaponBuild{"ar": {Optic: "holo"}},
				})
				switch weapon.id {
				case "m200":
					build := M200Build(b)
					p.updateLoadout("lobby", Command{M200Build: &build})
				case "rpk":
					build := RPKBuild(b)
					p.updateLoadout("lobby", Command{RPKBuild: &build})
				default:
					p.updateLoadout("lobby", Command{WeaponBuilds: map[string]WeaponBuild{weapon.id: b}})
				}
			}
			apply(WeaponBuild{Muzzle: "not-a-part"})
			if row := p.visibleActorGear(); row.ID != 0 {
				t.Fatalf("default or holstered parts visible: %+v", row)
			}
			spec := buildChoices[weapon.id]
			want := map[string]string{}
			pick := func(slot string, options []string) string {
				if len(options) < 2 {
					return "not-a-part"
				}
				want[slot] = options[1]
				return options[1]
			}
			apply(WeaponBuild{
				Optic: pick("optic", spec.optics), Muzzle: pick("muzzle", spec.muzzles),
				Underbarrel: pick("underbarrel", spec.underbarrels),
				Magazine:    pick("magazine", spec.magazines), Stock: pick("stock", spec.stocks),
			})
			row := p.visibleActorGear()
			if row.ID != p.ID || row.Weapon != weapon.id || row.Deaths != p.Deaths {
				t.Fatalf("wrong actor or life: %+v", row)
			}
			data, err := json.Marshal(row.Build)
			if err != nil {
				t.Fatal(err)
			}
			var got map[string]string
			if err := json.Unmarshal(data, &got); err != nil || !maps.Equal(got, want) {
				t.Fatalf("public parts %s, want %v (%v)", data, want, err)
			}
		})
	}
}

func TestActorGearSnapshotBatch(t *testing.T) {
	h := NewHub(floorWorld())
	a := historyJoin(t, h, Hello{Create: true, WeaponBuilds: map[string]WeaponBuild{"ar": {Magazine: "ext"}}})
	b := historyJoin(t, h, Hello{Room: a.Room, WeaponBuilds: map[string]WeaponBuild{"ar": {Muzzle: "comp"}}})
	r := h.Rooms[a.Room]
	h.startRound(r)
	step := func() {
		h.TickID += 2
		h.tickRoom(r, h.Started, false)
	}
	step()
	if r.gear != nil {
		t.Fatal("built gear for legacy clients")
	}

	joinViewer := func() *Player {
		t.Helper()
		binding := historyJoin(t, h, Hello{Room: r.ID, ActorGear: true})
		return r.Players[binding.ID]
	}
	first, second := joinViewer(), joinViewer()
	step()
	original := r.gear
	if original == nil || first.gear.sent != original || second.gear.sent != original {
		t.Fatal("receivers did not share the initial frame")
	}
	peer := first.Peer.(*testPeer)
	if !bytes.Equal(peer.data, r.Players[a.ID].Peer.(*testPeer).data) || len(peer.data) == 0 {
		t.Fatal("opting in changed the binary snapshot")
	}
	queued := original.event["actors"].([]actorGearRow)
	if len(queued) != 2 || queued[0].ID != a.ID || queued[1].ID != b.ID ||
		queued[0].Build != (actorGearBuild{Magazine: "ext"}) || queued[1].Build != (actorGearBuild{Muzzle: "comp"}) {
		t.Fatalf("expected ordered, sparse rows, got %+v", queued)
	}
	events := len(peer.events)
	h.Handle(a, Command{Type: "loadout", WeaponBuilds: map[string]WeaponBuild{"ar": {Optic: "irons"}}})
	h.Handle(a, Command{Type: "equip", Weapon: "pistol"})
	h.Handle(a, Command{Type: "equip", Weapon: "ar"})
	step()
	if r.gear != original || len(peer.events) != events {
		t.Fatal("published pending parts or an intermediate slot")
	}
	if allocs := testing.AllocsPerRun(100, func() { first.sendActorGear(r.currentActorGear()) }); allocs != 0 {
		t.Fatalf("unchanged gear allocated %v times", allocs)
	}

	// A previous frame may still be queued for asynchronous encoding.
	h.Handle(a, Command{Type: "equip", Weapon: "pistol"})
	step()
	rows := r.gear.event["actors"].([]actorGearRow)
	if len(rows) != 1 || rows[0].ID != b.ID || queued[0].ID != a.ID || queued[0].Build.Magazine != "ext" {
		t.Fatalf("replacement mutated the queued frame: old %+v, new %+v", queued, rows)
	}
	h.Handle(b, Command{Type: "equip", Weapon: "pistol"})
	step()
	last := peer.events[len(peer.events)-1]
	if data, err := json.Marshal(last["actors"]); last["type"] != "actor-gear" || err != nil || string(data) != "[]" {
		t.Fatalf("missing explicit clear after last switch to stock: %+v", last)
	}
	third := joinViewer()
	step()
	if third.gear.sent != nil {
		t.Fatal("sent an initial replacement for an all-stock room")
	}
}

// Record attempts, including an occasional refusal by the outbound queue.
type actorGearRetryPeer struct {
	testPeer
	blocked bool
}

func (p *actorGearRetryPeer) Send(e Event) bool {
	if e["type"] != "actor-gear" {
		return true
	}
	p.testPeer.Send(e)
	return !p.blocked
}

func TestActorGearPatchRequiresDeliveredBaseline(t *testing.T) {
	h := NewHub(floorWorld())
	peer := &actorGearRetryPeer{}
	viewer, err := h.Join(Hello{Create: true, ActorGear: true}, peer)
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[viewer.Room]
	join := func() Binding {
		t.Helper()
		return historyJoin(t, h, Hello{Room: r.ID, WeaponBuilds: map[string]WeaponBuild{"ar": {Magazine: "ext"}}})
	}
	a, b, c, d := join(), join(), join(), join()
	h.startRound(r)
	now := h.Started
	expect := func(seat uint32, count int) {
		t.Helper()
		for range 2 {
			h.Tick(now)
			now = now.Add(time.Second / TickRate)
		}
		if len(peer.events) != 1 {
			t.Fatalf("expected one gear attempt, got %v", peer.events)
		}
		e := peer.events[0]
		peer.events = nil
		rows := e["actors"].([]actorGearRow)
		id, patch := e["seat"]
		if patch != (seat != 0) || patch && id != seat || len(rows) != count || patch && count == 1 && rows[0].ID != seat {
			t.Fatalf("want seat %d with %d rows, got %+v", seat, count, e)
		}
	}

	expect(0, 4)
	peer.blocked = true
	r.Players[b.ID].Deaths++
	expect(b.ID, 1)
	peer.blocked = false
	expect(0, 4) // Retry without further changes.
	peer.blocked = true
	r.Players[a.ID].Deaths++
	expect(a.ID, 1)
	peer.blocked = false
	r.Players[d.ID].Deaths++
	expect(0, 4) // The next change cannot depend on the missed patch.

	r.Players[b.ID].Bot = true
	expect(b.ID, 0)
	r.Players[b.ID].Bot = false
	expect(b.ID, 1)
	h.Disconnect(c)
	now = r.Players[c.ID].Disconnected.Add(21 * time.Second)
	expect(c.ID, 0)
	if r.Players[c.ID] != nil {
		t.Fatal("seat did not expire before the next snapshot")
	}
	h.Leave(a)
	join()
	expect(0, 3) // A new seat replaced an old one between snapshots.
	r.Round++
	r.Players[d.ID].Deaths++
	expect(0, 3) // Even a single change must start the round with a full list.
}
