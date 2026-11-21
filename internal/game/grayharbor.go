package game

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

const grayharborMode = "zombie-coop"
const GrayharborPreviewVersion = "2"

func NewGrayharborHub(root string) (*Hub, error) {
	base := filepath.Join(root, ".local", "grayharbor", "assets")
	maps, id, _, err := loadMapBundles(os.DirFS(base))
	if err != nil {
		return nil, err
	}
	if len(maps) != 1 || id != "grayharbor" || maps[0].Version != GrayharborPreviewVersion {
		return nil, fmt.Errorf("invalid grayharbor preview catalog")
	}
	data, err := fs.ReadFile(os.DirFS(base), "maps/grayharbor/"+GrayharborPreviewVersion+"/balance.json")
	if err != nil {
		return nil, err
	}
	var balance coopBalance
	if err := json.Unmarshal(data, &balance); err != nil {
		return nil, err
	}
	if err := balance.validate(); err != nil {
		return nil, err
	}
	registration := ModeRegistration{Info: (zombieCoop{}).Info(), New: func() ModeRuntime { return &zombieCoop{rules: &balance} }}
	catalog, err := NewCatalog(maps, []ModeRegistration{registration}, id, grayharborMode)
	if err != nil {
		return nil, err
	}
	return NewHubWithCatalog(catalog)
}
