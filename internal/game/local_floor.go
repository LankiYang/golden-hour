package game

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

// Dust's local v17 export derives its original floors from bot navigation.
// Keep the optional mesh-derived correction separate from the source geometry.
func installLocalFloors(root string, dust fs.FS, m *MapDefinition) error {
	w := m.World
	w.requireSupport = true
	data, err := os.ReadFile(filepath.Join(root, ".local", "dust2-floor-patch.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var patch struct {
		WorldHash string
		Colliders []Collider
	}
	if err = json.Unmarshal(data, &patch); err != nil {
		return err
	}
	raw, err := fs.ReadFile(dust, "maps/dust2/17/world.json")
	if err != nil {
		return err
	}
	if fmt.Sprintf("%x", sha256.Sum256(raw)) != patch.WorldHash {
		return fmt.Errorf("Dust collision source changed, run node tools/repair-local-floors.mjs")
	}
	w.Colliders = append(w.Colliders, patch.Colliders...)
	if err := validateMapDefinition(*m); err != nil {
		return err
	}
	w.Build()
	return nil
}
