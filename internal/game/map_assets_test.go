package game

import (
	"encoding/json"
	"io/fs"
	"testing"
	"testing/fstest"

	"github.com/LankiYang/golden-hour/assets"
)

func bundleFixture(t *testing.T) fstest.MapFS {
	t.Helper()
	fixture := fstest.MapFS{}
	err := fs.WalkDir(assets.Maps, "maps", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := assets.Maps.ReadFile(name)
		if err == nil {
			fixture[name] = &fstest.MapFile{Data: data}
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return fixture
}

func TestMapBundlesRejectMixedIdentityAndMalformedGameplay(t *testing.T) {
	for _, test := range []struct{ file, data string }{
		{"manifest.json", `{"schema":1,"id":"hotel","version":"2","name":"wrong map","clientScene":"gltf","worldAsset":"world.json","gameplayAsset":"gameplay.json"}`},
		{"gameplay.json", `{"spawns":[{"pos":[1,2],"team":0}],"anchors":{}}`},
		{"gameplay.json", `{"spawns":[{"pos":[1,0,2],"team":0}],"anchors":{"site-a":[[1,2]]}}`},
		{"gameplay.json", `{"spawns":[{"pos":[999,0,0],"team":0}],"anchors":{}}`},
	} {
		t.Run(test.file+test.data, func(t *testing.T) {
			fixture := bundleFixture(t)
			var registry mapRegistry
			if err := json.Unmarshal(fixture["maps/catalog.json"].Data, &registry); err != nil {
				t.Fatal(err)
			}
			for _, ref := range registry.Maps {
				if ref.ID == "sublevel-07" {
					fixture["maps/"+ref.ID+"/"+ref.Version+"/"+test.file].Data = []byte(test.data)
				}
			}
			if _, _, _, err := loadMapBundles(fixture); err == nil {
				t.Fatal("accepted malformed map bundle")
			}
		})
	}
}

func TestMapValidationPrecedesCollisionGridAllocation(t *testing.T) {
	data, err := json.Marshal(World{Bounds: WorldBounds{-10, 10, -10, 10}, Colliders: []Collider{{Min: [3]float64{-1000000, -1, -1000000}, Max: [3]float64{1000000, 0, 1000000}}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := LoadMapDefinition("oversized", "Oversized", "1", "hotel", data, []Spawn{{}}, nil); err == nil {
		t.Fatal("accepted a collision box that would allocate an unbounded grid")
	}
}

func TestArchivedPortTeamDeathmatchHasConnectedSpawnsAndAuthoritativeOcclusion(t *testing.T) {
	// Retain authoring coverage without putting this retired map in the live catalog.
	fixture := bundleFixture(t)
	fixture["maps/catalog.json"].Data = []byte("{\"schema\":1,\"defaultMap\":\"port\",\"defaultMode\":\"tdm\",\"maps\":[{\"id\":\"port\",\"version\":\"2\"}]}")
	maps, defaultMap, defaultMode, err := loadMapBundles(fixture)
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := NewCatalog(maps, []ModeRegistration{{Info: TeamDeathmatch{}.Info(), New: func() ModeRuntime { return TeamDeathmatch{} }}}, defaultMap, defaultMode)
	if err != nil {
		t.Fatal(err)
	}
	h, err := NewHubWithCatalog(catalog)
	if err != nil {
		t.Fatal(err)
	}
	binding, err := h.Join(Hello{Create: true, MapID: "port", ModeID: "tdm"}, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	r := h.Rooms[binding.Room]
	if r.Phase != "lobby" || r.Map.ClientScene != "gltf" || len(r.Players) != 10 {
		t.Fatal("port must retain host-start room preparation and bot fill")
	}
	w := h.world(r)
	for _, spawn := range r.Map.Spawns {
		if w.blocked(spawn.Pos.Add(Vec{Y: .015}), 1.8) {
			t.Fatalf("port spawn is blocked: %v", spawn.Pos)
		}
		if len(w.route(r.Map.Spawns[0].Pos, spawn.Pos)) < 1 {
			t.Fatalf("port spawn is unreachable: %v", spawn.Pos)
		}
	}
	// The source's first container blocks both movement and shots, while
	// player-only boundary boxes are kept out of bullet occlusion.
	box := w.Colliders[0]
	center := Vec{(box.Min[0] + box.Max[0]) / 2, 1, (box.Min[2] + box.Max[2]) / 2}
	if !w.blocked(center, 1.8) || w.Ray(center.Add(Vec{X: -10}), Vec{X: 1}, 20) >= 20 {
		t.Fatal("port container must block walking and gunfire")
	}
	h.Handle(binding, Command{Type: "start"})
	if r.Phase != "countdown" || !r.Players[binding.ID].Alive {
		t.Fatal("port host cannot deploy into team deathmatch")
	}
}
