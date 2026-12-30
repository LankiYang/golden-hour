package game

import (
	"slices"
	"testing"
)

func TestEquipmentTrainingPolicy(t *testing.T) {
	registry := mapRegistry{TeamVariants: []teamVariant{{ID: "blitz"}}}
	for _, mode := range registry.soloModes() {
		if mode.Info.ID != "tdm" {
			if len(mode.Equipment) != 0 {
				t.Fatalf("%s inherited TDM training equipment", mode.Info.ID)
			}
			continue
		}
		if _, ok := mode.New().(TeamDeathmatch); !ok || !slices.Equal(mode.Equipment, []EquipmentGrant{{ID: "frag", PerLife: 2}}) {
			t.Fatal("training must use standard TDM with two frag grenades")
		}
	}
	for _, mode := range registry.teamModes() {
		if len(mode.Equipment) != 0 {
			t.Fatalf("online %s inherited training equipment", mode.Info.ID)
		}
	}
}

func TestEquipmentRegistration(t *testing.T) {
	// A different mode can opt in without wrapping its runtime. Its own
	// lifecycle and snapshot must survive composition with the loadout.
	maps := []MapDefinition{{ID: "yard", Name: "Yard", Version: "1", ClientScene: "yard",
		World: floorWorld(), Spawns: Spawns, Anchors: map[string][]Vec{"hill": {{}}}}}
	mode := ModeRegistration{Info: (&objectiveTestMode{}).Info(), New: func() ModeRuntime { return &objectiveTestMode{} }}
	for _, grants := range [][]EquipmentGrant{
		{{ID: "unknown", PerLife: 1}},
		{{ID: "frag", PerLife: 0}},
		{{ID: "frag", PerLife: 2}, {ID: "frag", PerLife: 1}},
	} {
		mode.Equipment = grants
		if _, err := NewCatalog(maps, []ModeRegistration{mode}, "yard", "objective"); err == nil {
			t.Fatalf("accepted invalid grants %v", grants)
		}
	}
	mode.Equipment = []EquipmentGrant{{ID: "frag", PerLife: 1}}
	catalog, err := NewCatalog(maps, []ModeRegistration{mode}, "yard", "objective")
	if err != nil {
		t.Fatal(err)
	}
	mode.Equipment[0].PerLife = 99
	h, err := NewHubWithCatalog(catalog)
	if err != nil {
		t.Fatal(err)
	}
	start := func() (*Room, Binding) {
		t.Helper()
		b, err := h.Join(Hello{Create: true}, &testPeer{})
		if err != nil {
			t.Fatal(err)
		}
		r := h.Rooms[b.Room]
		h.startRound(r)
		live(h, r)
		state := h.roomEvent(r)["modeState"].(Event)
		grants, ok := state["equipment"].([]EquipmentGrant)
		if !ok || !slices.Equal(grants, []EquipmentGrant{{ID: "frag", PerLife: 1}}) || state["roundStarts"] != 1 {
			t.Fatalf("mode snapshot or immutable grant lost: %v", state)
		}
		grants[0].PerLife = 100
		return r, b
	}
	first, b := start()
	second, _ := start()
	use := Command{Type: "use-equipment", Equipment: "frag", Round: first.Round}
	h.Handle(b, use)
	h.Now++
	h.Handle(b, use)
	if len(first.equipment.flights) != 1 || len(second.equipment.flights) != 0 {
		t.Fatal("equipment stock or projectile state leaked between rooms")
	}
	events := first.Players[b.ID].Peer.(*testPeer).events
	if last := events[len(events)-1]; last["type"] != "grenade-stock" || last["equipment"] != "frag" || last["round"] != first.Round || last["remaining"] != 0 {
		t.Fatalf("wrong stock receipt: %v", last)
	}
	h.end(first)
	if len(first.equipment.flights) != 0 {
		t.Fatal("projectile outlived its round")
	}
}
