package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
)

const grayharborMode = "zombie-coop"
const GrayharborPreviewVersion = "2"

func loadGrayharborBundle(root string) ([]MapDefinition, ModeRegistration, error) {
	base := filepath.Join(root, ".local", "grayharbor", "assets")
	bundle := assetFS{os.DirFS(base)}
	maps, id, mode, err := loadMapBundles(bundle)
	if err != nil {
		return nil, ModeRegistration{}, err
	}
	if len(maps) != 1 || id != "grayharbor" || mode != grayharborMode || maps[0].Version != GrayharborPreviewVersion {
		return nil, ModeRegistration{}, fmt.Errorf("invalid Grayharbor catalog")
	}
	data, err := bundle.ReadFile("maps/grayharbor/" + GrayharborPreviewVersion + "/balance.json")
	if err != nil {
		return nil, ModeRegistration{}, err
	}
	var balance coopBalance
	if err := json.Unmarshal(data, &balance); err != nil {
		return nil, ModeRegistration{}, err
	}
	if err := balance.validate(); err != nil {
		return nil, ModeRegistration{}, err
	}
	registration := ModeRegistration{Info: (zombieCoop{}).Info(), New: func() ModeRuntime { return &zombieCoop{rules: &balance} }}
	return maps, registration, nil
}

// LocalDustRoot points at the existing playtest checkout, outside the release bundle.
func LocalDustRoot(root string) string {
	return filepath.Join(root, ".local", "dust2-v17-playtest")
}

// NewLocalHub lists optional baked development content in the normal multiplayer lobby.
func NewLocalHub(root string) (*Hub, error) {
	var maps []MapDefinition
	var modes []ModeRegistration
	dust := os.DirFS(filepath.Join(LocalDustRoot(root), "assets"))
	if _, err := fs.Stat(dust, "maps/dust2/17/manifest.json"); err == nil {
		local, _, _, err := loadRegisteredMaps(assetFS{dust}, mapRegistry{
			DefaultMap: "dust2", DefaultMode: "defusal", Maps: []mapRef{{ID: "dust2", Version: "17"}},
		})
		if err != nil {
			return nil, err
		}
		if err := installLocalFloors(root, dust, &local[0]); err != nil {
			return nil, err
		}
		for i := range local[0].Spawns {
			spawn := &local[0].Spawns[i]
			spawn.Yaw = -math.Pi / 2
			if spawn.Team == 1 {
				spawn.Yaw = math.Atan2(spawn.Pos.X-14.5, spawn.Pos.Z+53)
			}
		}
		maps = append(maps, local...)
		modes = append(modes, defusalRegistration())
	} else if !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if _, err := os.Stat(filepath.Join(root, ".local", "cordon", "assets", "maps", "catalog.json")); err == nil {
		local, mode, err := loadCordon(root)
		if err != nil {
			return nil, err
		}
		maps = append(maps, local...)
		modes = append(modes, cordonModes(mode)...)
	} else if !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	catalog, err := bundledCatalog(nil, maps, modes)
	if err != nil {
		return nil, err
	}
	return NewHubWithCatalog(catalog)
}

func NewGrayharborHub(root string) (*Hub, error) {
	maps, mode, err := loadGrayharborBundle(root)
	if err != nil {
		return nil, err
	}
	catalog, err := NewCatalog(maps, []ModeRegistration{mode}, "grayharbor", grayharborMode)
	if err != nil {
		return nil, err
	}
	return NewHubWithCatalog(catalog)
}
