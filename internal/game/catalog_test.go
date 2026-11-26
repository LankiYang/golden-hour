package game

import (
	"encoding/json"
	"math"
	"testing"
)

type objectiveTestMode struct {
	TeamDeathmatch
	roundStarts int
}

func (*objectiveTestMode) Info() ModeInfo {
	return ModeInfo{ID: "objective", Name: "目标控制", ClientAdapter: "teams"}
}
func (*objectiveTestMode) Rules() ModeRules {
	return ModeRules{Capacity: 10, TeamCount: 2, TeamSize: 5, TimeLimit: 600, ScoreLimit: 100, BotFill: true}
}
func (*objectiveTestMode) ValidateMap(definition MapDefinition) error {
	if len(definition.Anchors["hill"]) == 0 {
		return errMissingHill
	}
	return nil
}
func (m *objectiveTestMode) OnRoundStart(*Hub, *Room) { m.roundStarts++ }
func (m *objectiveTestMode) Snapshot(*Room) Event     { return Event{"roundStarts": m.roundStarts} }

var errMissingHill = testingError("map needs a hill anchor")

type testingError string

func (e testingError) Error() string { return string(e) }

func TestCatalogBindsRoomWorldAndModeRuntimeAndFiltersCompatibility(t *testing.T) {
	spawns := append([]Spawn(nil), Spawns...)
	catalog, err := NewCatalog(
		[]MapDefinition{
			{ID: "hotel", Name: "Hotel", Version: "1", ClientScene: "hotel", World: floorWorld(), Spawns: spawns},
			{ID: "warehouse", Name: "Warehouse", Version: "a", ClientScene: "warehouse", World: floorWorld(), Spawns: spawns,
				Anchors: map[string][]Vec{"hill": {{X: 2, Z: 3}}}},
			{ID: "yard", Name: "Yard", Version: "1", ClientScene: "yard", World: floorWorld(), Spawns: spawns},
		},
		[]ModeRegistration{
			{Info: TeamDeathmatch{}.Info(), New: func() ModeRuntime { return TeamDeathmatch{} }},
			{Info: (&objectiveTestMode{}).Info(), New: func() ModeRuntime { return &objectiveTestMode{} }},
		},
		"hotel", "tdm",
	)
	if err != nil {
		t.Fatal(err)
	}
	if !catalog.Supports("warehouse", "objective") || catalog.Supports("yard", "objective") {
		t.Fatal("map and mode compatibility was not applied")
	}
	public := catalog.Public()
	maps := public["maps"].([]MapInfo)
	for _, mapInfo := range maps {
		if mapInfo.ID == "yard" && len(mapInfo.Modes) != 1 {
			t.Fatalf("incompatible mode leaked into map catalog: %+v", mapInfo)
		}
	}
	h, err := NewHubWithCatalog(catalog)
	if err != nil {
		t.Fatal(err)
	}
	defaultBinding, err := h.Join(Hello{Create: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	one, err := h.Join(Hello{Create: true, MapID: "warehouse", ModeID: "objective"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	two, err := h.Join(Hello{Create: true, MapID: "warehouse", ModeID: "objective"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	hotelRoom, first, second := h.Rooms[defaultBinding.Room], h.Rooms[one.Room], h.Rooms[two.Room]
	if hotelRoom.Map.ID != "hotel" || hotelRoom.Mode.Info().ID != "tdm" || first.Map.ID != "warehouse" || first.Mode.Info().ID != "objective" {
		t.Fatalf("room config was not bound: hotel=%+v objective=%+v", hotelRoom, first)
	}
	if hotelRoom.Map.World == first.Map.World || first.Map.World != second.Map.World {
		t.Fatal("rooms do not retain their selected world resources")
	}
	firstMode, ok := first.Mode.(*objectiveTestMode)
	secondMode, ok2 := second.Mode.(*objectiveTestMode)
	h.Handle(one, Command{Type: "start"})
	h.Handle(two, Command{Type: "start"})
	if !ok || !ok2 || firstMode == secondMode || firstMode.roundStarts != 1 || secondMode.roundStarts != 1 {
		t.Fatal("each room must own a fresh mode runtime and lifecycle state")
	}
	firstMode.roundStarts++
	if secondMode.roundStarts != 1 {
		t.Fatal("mode state leaked between rooms")
	}
	if _, err := h.Join(Hello{Create: true, MapID: "yard", ModeID: "objective"}, &testPeer{}); err == nil {
		t.Fatal("incompatible map/mode combination created a room")
	}
}

func TestCatalogRejectsInvalidMapAndModeRegistrations(t *testing.T) {
	for _, unshipped := range []string{"port", "dust2", "sublevel-07-defusal"} {
		if _, err := NewHub(Hotel()).Join(Hello{Create: true, MapID: unshipped, ModeID: "tdm"}, &testPeer{}); err == nil {
			t.Fatalf("unshipped map %s accepted by the public catalog", unshipped)
		}
	}
	if _, err := NewHub(Hotel()).Join(Hello{Create: true, MapID: "hotel", ModeID: "defusal"}, &testPeer{}); err == nil {
		t.Fatal("unshipped defusal mode accepted by the public catalog")
	}
	if _, err := NewCatalog(nil, nil, "hotel", "tdm"); err == nil {
		t.Fatal("missing default registrations accepted")
	}
	if _, err := NewCatalog(
		[]MapDefinition{{ID: "../hotel", Name: "Hotel", Version: "1", ClientScene: "hotel", World: floorWorld(), Spawns: Spawns}},
		[]ModeRegistration{{Info: TeamDeathmatch{}.Info(), New: func() ModeRuntime { return TeamDeathmatch{} }}}, "hotel", "tdm"); err == nil {
		t.Fatal("unsafe map ID accepted")
	}
}

func TestDefaultCatalogRunsTeamDeathmatchOnSublevel07(t *testing.T) {
	catalog := DefaultCatalog(Hotel())
	definition, ok := catalog.Map("sublevel-07")
	if !ok || !catalog.Supports("sublevel-07", "tdm") {
		t.Fatal("SUBLEVEL 07 is not registered for team deathmatch")
	}
	if definition.ClientScene != "gltf" || len(definition.Spawns) < 10 || len(definition.World.Nodes) < 10 {
		t.Fatalf("SUBLEVEL 07 metadata is incomplete: scene=%q spawns=%d nodes=%d", definition.ClientScene, len(definition.Spawns), len(definition.World.Nodes))
	}
	teamSpawns := [2]int{}
	for _, spawn := range definition.Spawns {
		teamSpawns[spawn.Team]++
		if definition.World.blocked(spawn.Pos.Add(Vec{Y: .015}), 1.8) {
			t.Fatalf("team %d spawn is blocked: %+v", spawn.Team, spawn.Pos)
		}
	}
	if teamSpawns[0] < 5 || teamSpawns[1] < 5 {
		t.Fatalf("TDM needs at least five safe spawn points per team, got %v", teamSpawns)
	}
	if route := definition.World.route(definition.Spawns[0].Pos, definition.Spawns[5].Pos); len(route) < 2 {
		t.Fatalf("bots cannot route between teams: %v", route)
	}

	peer := &testPeer{}
	hub := NewHub(Hotel())
	binding, err := hub.Join(Hello{Create: true, MapID: "sublevel-07", ModeID: "tdm"}, peer)
	if err != nil {
		t.Fatal(err)
	}
	room := hub.Rooms[binding.Room]
	if room.Map.ID != "sublevel-07" || room.Mode.Info().ID != "tdm" {
		t.Fatalf("room did not bind the requested map and mode: %+v", room)
	}
	var roomEvent Event
	for _, event := range peer.events {
		if event["type"] == "room" {
			roomEvent = event
			break
		}
	}
	if roomEvent["clientScene"] != "gltf" || roomEvent["modeId"] != "tdm" || roomEvent["mapVersion"] != definition.Version {
		t.Fatalf("room event omitted the selected map contract: %+v", roomEvent)
	}
}

func TestTeamSpawnsDoNotStackAtCountdownOrLateJoin(t *testing.T) {
	for _, mapID := range []string{"hotel", "sublevel-07", "shipment"} {
		t.Run(mapID, func(t *testing.T) {
			h := NewHub(Hotel())
			host, err := h.Join(Hello{Create: true, MapID: mapID}, &testPeer{})
			if err != nil {
				t.Fatal(err)
			}
			r := h.Rooms[host.Room]
			check := func() {
				t.Helper()
				for _, a := range r.Players {
					for _, b := range r.Players {
						if a.ID < b.ID && a.Alive && b.Alive &&
							math.Abs(a.Motion.Pos.Y-b.Motion.Pos.Y) < 2 &&
							math.Hypot(a.Motion.Pos.X-b.Motion.Pos.X, a.Motion.Pos.Z-b.Motion.Pos.Z) < 1.2 {
							t.Fatalf("players %d and %d overlap at %v / %v", a.ID, b.ID, a.Motion.Pos, b.Motion.Pos)
						}
					}
				}
			}
			for round := 0; round < 3; round++ {
				r.Phase = "over"
				h.Handle(host, Command{Type: "start"})
				if r.Phase != "countdown" || len(r.Players) != 10 {
					t.Fatal("host did not start a filled countdown")
				}
				check()
			}
			if _, err := h.Join(Hello{Room: host.Room}, &testPeer{}); err != nil {
				t.Fatal(err)
			}
			check()
		})
	}
}

func TestLoadMapDefinitionBuildsWorldAndValidatesSpawnAndNavigationData(t *testing.T) {
	worldData, err := json.Marshal(floorWorld())
	if err != nil {
		t.Fatal(err)
	}
	definition, err := LoadMapDefinition("warehouse", "Warehouse", "2", "warehouse", worldData,
		[]Spawn{{Pos: Vec{}, Team: 0}}, map[string][]Vec{"site": {{X: 2, Z: 3}}})
	if err != nil {
		t.Fatal(err)
	}
	if definition.World.grid == nil || len(definition.World.Colliders) != 1 || len(definition.Anchors["site"]) != 1 {
		t.Fatal("loaded map did not build collision data and anchors")
	}
	if _, err := LoadMapDefinition("../bad", "Bad", "1", "bad", worldData, []Spawn{{Team: 0}}, nil); err == nil {
		t.Fatal("unsafe map ID was accepted")
	}
	if _, err := LoadMapDefinition("badspawn", "Bad", "1", "badspawn", worldData, []Spawn{{Pos: Vec{X: 200}, Team: 0}}, nil); err == nil {
		t.Fatal("out-of-bounds spawn was accepted")
	}
}
