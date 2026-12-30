package game

import (
	"fmt"
	"io/fs"
	"slices"
)

// NewSoloHub uses the same catalog, balance, collision, and AI as a live room.
// Only the requested map is decoded for each worker.
func NewSoloHub(files fs.FS, id, version string) (*Hub, error) {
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
		modes := registry.teamModes()
		for i := range modes {
			if modes[i].Info.ID == "tdm" {
				modes[i].New = func() ModeRuntime { return &soloTDM{} }
			}
		}
		catalog, err := NewCatalog(maps, modes, id, base)
		if err != nil {
			return nil, err
		}
		return NewHubWithCatalog(catalog)
	}
	maps, mode, err := loadCordonAssets(files, files, true)
	if err != nil {
		return nil, err
	}
	catalog, err := NewCatalog(maps, cordonModes(mode), "cordon-field", mode.Info.ID)
	if err != nil {
		return nil, err
	}
	return NewHubWithCatalog(catalog)
}
