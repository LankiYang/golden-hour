package game

import (
	"encoding/json"
	"fmt"
	"slices"

	"github.com/LankiYang/golden-hour/assets"
)

// NewSoloHub uses the same catalog, balance, collision, and AI as a live room.
// Only the requested map is decoded for each worker.
func NewSoloHub(files AssetReader, id, version string) (*Hub, error) {
	if id != "cordon-field" {
		registry, err := readRegistry(files)
		if err != nil {
			return nil, err
		}
		var selected []mapRef
		for _, ref := range registry.Maps {
			if ref.ID == id && ref.Version == version {
				selected = append(selected, ref)
			}
		}
		if len(selected) != 1 {
			return nil, fmt.Errorf("unknown solo map %q at version %q", id, version)
		}
		registry.Maps, registry.DefaultMap = selected, id
		maps, _, _, err := loadRegisteredMaps(files, registry)
		if err != nil {
			return nil, err
		}
		// A custom training playlist may omit the online default (e.g.
		// hardpoint only). The worker still needs a compatible first mode.
		base := registry.DefaultMode
		if modes := selected[0].Modes; len(modes) > 0 && !slices.Contains(modes, base) {
			base = modes[0]
		} else if modes == nil {
			base = "tdm"
		}
		catalog, err := NewCatalog(maps, registry.soloModes(), id, base)
		if err != nil {
			return nil, err
		}
		h, err := NewHubWithCatalog(catalog)
		if err == nil {
			h.classicAvailable = catalog.Supports(id, "tdm") && classicMap(id)
		}
		return h, err
	}
	maps, mode, err := loadCordonAssets(files, files, true)
	if err != nil {
		return nil, err
	}
	if len(maps) != 1 || maps[0].ID != id || maps[0].Version != version {
		return nil, fmt.Errorf("unknown solo map %q at version %q", id, version)
	}
	catalog, err := NewCatalog(maps, cordonModes(mode), id, mode.Info.ID)
	if err != nil {
		return nil, err
	}
	return NewHubWithCatalog(catalog)
}

// The worker loads one map, and uses the same opt-in as the training picker.
// Online hubs and other solo playlists never grant this capability.
func (h *Hub) ClassicAvailable() bool { return h.classicAvailable }

func classicMap(id string) bool {
	var catalog struct {
		Profiles map[string]struct {
			Maps    []string `json:"maps"`
			Classic bool     `json:"classic"`
		} `json:"profiles"`
	}
	if json.Unmarshal(assets.SoloCatalog, &catalog) != nil {
		return false
	}
	for _, profile := range catalog.Profiles {
		if profile.Classic && slices.Contains(profile.Maps, id) {
			return true
		}
	}
	return false
}

// Training uses the same mode runtimes as online play. Grants are a session
// policy shared by all maps that support the mode.
func (registry mapRegistry) soloModes() []ModeRegistration {
	modes := registry.teamModes()
	for i := range modes {
		if modes[i].Info.ID == "tdm" {
			modes[i].Equipment = []EquipmentGrant{{ID: fragID, PerLife: 2}}
		}
	}
	return modes
}
