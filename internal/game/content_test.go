package game

import (
	"encoding/json"
	"reflect"
	"testing"
	"testing/fstest"
)

// A new map and ruleset use existing geometry and HUD resources with new IDs.
// No production content or game loop branch is added by the test.
func TestCatalogTeamVariantAndMapOptIn(t *testing.T) {
	files := bundleFixture(t)
	registry, err := readRegistry(files)
	if err != nil {
		t.Fatal(err)
	}
	registry.TeamVariants = []teamVariant{{ID: "blitz", Name: "速战", TimeLimit: 120, ScoreLimit: 12}}
	registry.Maps[0].Modes = []string{"tdm", "blitz"}
	data, err := json.Marshal(registry)
	if err != nil {
		t.Fatal(err)
	}
	files["maps/catalog.json"] = &fstest.MapFile{Data: data}
	loaded, err := readRegistry(files)
	if err != nil {
		t.Fatal(err)
	}
	maps, _, _, err := loadMapBundles(files)
	if err != nil {
		t.Fatal(err)
	}
	arena := maps[0]
	arena.ID, arena.Name, arena.SceneAsset = "arena", "Arena", "assets/maps/arena/3/scene.glb"
	arena.AllowedModes = []string{"blitz"}
	catalog, err := NewCatalog(append(maps, arena), loaded.teamModes(), "hotel", "tdm")
	if err != nil {
		t.Fatal(err)
	}
	h, err := NewHubWithCatalog(catalog)
	if err != nil {
		t.Fatal(err)
	}
	if catalog.Supports("arena", "tdm") || catalog.Supports("nuketown", "blitz") || !catalog.Supports("arena", "blitz") {
		t.Fatal("explicit catalog compatibility was ignored")
	}
	for _, pair := range [][2]string{{"arena", "tdm"}, {"nuketown", "blitz"}, {"hotel", "hardpoint"}} {
		if _, err := h.Join(Hello{Create: true, MapID: pair[0], ModeID: pair[1]}, &testPeer{}); err == nil {
			t.Fatalf("accepted hidden map/mode %v", pair)
		}
	}
	b, err := h.Join(Hello{Quick: true, MapID: "arena", ModeID: "blitz"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[b.Room]
	if r.Mode.Info().ClientAdapter != "teams" || r.TimeLimit != 120 || r.ScoreLimit != 12 || len(r.Players) != 10 {
		t.Fatalf("bad variant rules %+v", r.Mode.Rules())
	}
	r.Scores[0] = 11
	if r.Mode.ShouldEnd(r) {
		t.Fatal("variant ended early")
	}
	r.Scores[0]++
	if !r.Mode.ShouldEnd(r) {
		t.Fatal("variant ignored score limit")
	}
}

func TestCatalogRejectsInvalidPlaylistOrZones(t *testing.T) {
	maps, _, _, err := LoadBundledMaps()
	if err != nil {
		t.Fatal(err)
	}
	for _, ids := range [][]string{{}, {"tdm", "tdm"}, {"tdm", "missing"}, {"tdm", "hardpoint"}} {
		m := maps[1] // sublevel has no hills
		m.AllowedModes = ids
		if _, err := NewCatalog([]MapDefinition{m}, mapRegistry{}.teamModes(), m.ID, "tdm"); err == nil {
			t.Fatalf("accepted invalid modes %v", ids)
		}
	}
	valid := hillConfig{Name: "zone", Pos: []float64{1, 0, 1}, Radius: 3}
	next := hillConfig{Name: "zone 2", Pos: []float64{2, 0, 1}, Radius: 3}
	for _, bad := range []hillConfig{valid, {Name: "empty", Radius: 2}, {Name: "bad", Pos: []float64{1, 2}, Radius: 2},
		{Name: "missing", Anchor: "nowhere", Radius: 2}, {Name: "outside", Pos: []float64{9999, 0, 0}, Radius: 1},
		{Name: "zero radius", Pos: []float64{0, 0, 2}}} {
		m := maps[1]
		if err := m.configureHills([]hillConfig{valid, next, bad}); err == nil {
			t.Fatalf("accepted invalid zone %+v", bad)
		}
	}
}

func TestSoloVariantDoesNotRequireTeamDeathmatch(t *testing.T) {
	files := bundleFixture(t)
	files["maps/catalog.json"] = &fstest.MapFile{Data: []byte(`{
      "schema":1,"defaultMap":"shipment","defaultMode":"tdm",
      "teamVariants":[{"id":"blitz","name":"速战","timeLimit":120,"scoreLimit":12}],
      "maps":[{"id":"shipment","version":"3","modes":["tdm"]},{"id":"hotel","version":"3","modes":["blitz"]}]
    }`)}
	h, err := NewSoloHub(files, "hotel", "3")
	if err != nil {
		t.Fatal(err)
	}
	if h.Catalog.DefaultMode != "blitz" || h.Catalog.Supports("hotel", "tdm") {
		t.Fatal("unexpected solo playlist")
	}
	if _, err := NewSoloHub(files, "hotel", "wrong"); err == nil {
		t.Fatal("accepted a different map version")
	}
}

func TestHotelAndDefaultUseRegisteredWorld(t *testing.T) {
	h, err := NewBundledHub()
	if err != nil {
		t.Fatal(err)
	}
	m, ok := h.Catalog.Map("hotel")
	if !ok || !reflect.DeepEqual(Hotel(), m.World) {
		t.Fatal("legacy hotel colliders differ from the registered version")
	}
	selected, ok := h.Catalog.Map(h.Catalog.DefaultMap)
	if !ok || h.World != selected.World {
		t.Fatal("default world mismatch")
	}
	h.Catalog.DefaultMap = "shipment"
	changed, err := NewHubWithCatalog(h.Catalog)
	if err != nil {
		t.Fatal(err)
	}
	binding, err := changed.Join(Hello{Create: true}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	room := changed.Rooms[binding.Room]
	if room.Map.ID != "shipment" || changed.baseWorld(room) != room.Map.World {
		t.Fatal("collision geometry did not follow default map")
	}
}
