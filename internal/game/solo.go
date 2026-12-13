package game

import "io/fs"

// NewSoloHub uses the same catalog, balance, collision, and AI as a live room.
// Only the requested map is decoded for each worker.
func NewSoloHub(files fs.FS, id, version string) (*Hub, error) {
	if id != "cordon-field" {
		maps, _, _, err := loadRegisteredMaps(files, mapRegistry{DefaultMap: id, DefaultMode: "tdm", Maps: []mapRef{{ID: id, Version: version}}})
		if err != nil {
			return nil, err
		}
		catalog, err := NewCatalog(maps, teamModes(), id, "tdm")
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
