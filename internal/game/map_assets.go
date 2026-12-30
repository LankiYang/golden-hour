package game

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"path"

	"github.com/LankiYang/golden-hour/assets"
)

// AssetReader supplies individual release files by slash-separated name.
// The browser worker and embedded server assets need no directory operations.
type AssetReader interface {
	ReadFile(name string) ([]byte, error)
}

type assetFS struct{ fs.FS }

func (a assetFS) ReadFile(name string) ([]byte, error) {
	return fs.ReadFile(a.FS, name)
}

type mapRegistry struct {
	Schema       int           `json:"schema"`
	DefaultMap   string        `json:"defaultMap"`
	DefaultMode  string        `json:"defaultMode"`
	Maps         []mapRef      `json:"maps"`
	TeamVariants []teamVariant `json:"teamVariants"`
}

type mapRef struct {
	ID         string       `json:"id"`
	Version    string       `json:"version"`
	Modes      []string     `json:"modes"`
	Hardpoints []hillConfig `json:"hardpoints"`
}

type mapManifest struct {
	Schema        int            `json:"schema"`
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Version       string         `json:"version"`
	ClientScene   string         `json:"clientScene"`
	SceneAsset    string         `json:"sceneAsset"`
	SceneSHA256   string         `json:"sceneSHA256"`
	SceneBytes    int            `json:"sceneBytes"`
	WorldAsset    string         `json:"worldAsset"`
	GameplayAsset string         `json:"gameplayAsset"`
	Environment   MapEnvironment `json:"environment"`
}

type mapGameplay struct {
	Spawns []struct {
		Pos  []float64 `json:"pos"`
		Yaw  float64   `json:"yaw"`
		Team int       `json:"team"`
		Role string    `json:"role"`
	} `json:"spawns"`
	Sites   map[string][][][5]float64 `json:"sites"`
	Anchors map[string][][]float64    `json:"anchors"`
}

// LoadBundledMaps reads one immutable content version per map from assets/maps.
// The registry selects versions explicitly so old room data never silently
// starts using a different scene or collision layout.
func LoadBundledMaps() ([]MapDefinition, string, string, error) {
	return loadMapBundles(assets.Maps)
}

func loadMapBundles(fsys AssetReader) ([]MapDefinition, string, string, error) {
	registry, err := readRegistry(fsys)
	if err != nil {
		return nil, "", "", err
	}
	return loadRegisteredMaps(fsys, registry)
}

func readRegistry(fsys AssetReader) (mapRegistry, error) {
	registryJSON, err := fsys.ReadFile("maps/catalog.json")
	if err != nil {
		return mapRegistry{}, fmt.Errorf("read map registry: %w", err)
	}
	var registry mapRegistry
	if err := json.Unmarshal(registryJSON, &registry); err != nil {
		return mapRegistry{}, fmt.Errorf("decode map registry: %w", err)
	}
	if registry.Schema != 1 || !catalogID.MatchString(registry.DefaultMap) || !catalogID.MatchString(registry.DefaultMode) || len(registry.Maps) == 0 {
		return mapRegistry{}, fmt.Errorf("invalid map registry")
	}

	return registry, nil
}

func loadRegisteredMaps(fsys AssetReader, registry mapRegistry) ([]MapDefinition, string, string, error) {
	definitions := make([]MapDefinition, 0, len(registry.Maps))
	seen := make(map[string]bool, len(registry.Maps))
	for _, ref := range registry.Maps {
		if !catalogID.MatchString(ref.ID) || !catalogVersion.MatchString(ref.Version) || seen[ref.ID] {
			return nil, "", "", fmt.Errorf("invalid or duplicate map registry entry %q", ref.ID)
		}
		seen[ref.ID] = true
		root := path.Join("maps", ref.ID, ref.Version)
		manifestData, err := fsys.ReadFile(path.Join(root, "manifest.json"))
		if err != nil {
			return nil, "", "", fmt.Errorf("read map %q manifest: %w", ref.ID, err)
		}
		var manifest mapManifest
		if err := json.Unmarshal(manifestData, &manifest); err != nil {
			return nil, "", "", fmt.Errorf("decode map %q manifest: %w", ref.ID, err)
		}
		if manifest.Schema != 1 || manifest.ID != ref.ID || manifest.Version != ref.Version || manifest.Name == "" || !catalogID.MatchString(manifest.ClientScene) || manifest.WorldAsset != "world.json" || manifest.GameplayAsset != "gameplay.json" {
			return nil, "", "", fmt.Errorf("invalid map %q manifest", ref.ID)
		}
		if (manifest.ClientScene == "gltf" || manifest.SceneAsset != "") && manifest.SceneAsset != path.Join("assets", "maps", ref.ID, ref.Version, "scene.glb") {
			return nil, "", "", fmt.Errorf("map %q has an invalid scene asset path", ref.ID)
		}
		worldJSON, err := fsys.ReadFile(path.Join(root, manifest.WorldAsset))
		if err != nil {
			return nil, "", "", fmt.Errorf("read map %q world: %w", ref.ID, err)
		}
		gameplayJSON, err := fsys.ReadFile(path.Join(root, manifest.GameplayAsset))
		if err != nil {
			return nil, "", "", fmt.Errorf("read map %q gameplay: %w", ref.ID, err)
		}
		var gameplay mapGameplay
		if err := json.Unmarshal(gameplayJSON, &gameplay); err != nil {
			return nil, "", "", fmt.Errorf("decode map %q gameplay: %w", ref.ID, err)
		}
		spawns := make([]Spawn, 0, len(gameplay.Spawns))
		for _, spawn := range gameplay.Spawns {
			if len(spawn.Pos) != 3 {
				return nil, "", "", fmt.Errorf("map %q has an invalid spawn position", ref.ID)
			}
			spawns = append(spawns, Spawn{Pos: Vec{spawn.Pos[0], spawn.Pos[1], spawn.Pos[2]}, Yaw: spawn.Yaw, Team: spawn.Team, Role: spawn.Role})
		}
		anchors := make(map[string][]Vec, len(gameplay.Anchors))
		for kind, points := range gameplay.Anchors {
			for _, point := range points {
				if len(point) != 3 {
					return nil, "", "", fmt.Errorf("map %q has an invalid gameplay anchor", ref.ID)
				}
				anchors[kind] = append(anchors[kind], Vec{point[0], point[1], point[2]})
			}
		}
		definition, err := LoadMapDefinition(ref.ID, manifest.Name, ref.Version, manifest.ClientScene, worldJSON, spawns, anchors)
		if err != nil {
			return nil, "", "", err
		}
		definition.SceneAsset = manifest.SceneAsset
		definition.SceneSHA256 = manifest.SceneSHA256
		definition.SceneBytes = manifest.SceneBytes
		definition.Environment = manifest.Environment
		definition.Sites = gameplay.Sites
		definition.AllowedModes = ref.Modes
		if err := definition.configureHills(ref.Hardpoints); err != nil {
			return nil, "", "", fmt.Errorf("map %q: %w", ref.ID, err)
		}
		if err := validateMapDefinition(definition); err != nil {
			return nil, "", "", err
		}
		definitions = append(definitions, definition)
	}
	if !seen[registry.DefaultMap] {
		return nil, "", "", fmt.Errorf("default map %q is not registered", registry.DefaultMap)
	}
	return definitions, registry.DefaultMap, registry.DefaultMode, nil
}
