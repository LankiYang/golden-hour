package game

// The wire slot is also the index into per-player state and history arrays.
type weaponRegistration struct {
	id, model, buildField        string
	adsTime, mobility, adsMove   float64
	hipMin, hipMax, adsPrecision float64
	botDistance                  float64
}

const numWeapons = len(weaponCatalog)

var weaponSlots = func() map[string]int {
	slots := make(map[string]int, numWeapons)
	for slot, entry := range weaponCatalog {
		slots[entry.id] = slot
	}
	return slots
}()

func isPrimarySlot(slot int) bool {
	return slot >= 0 && slot < numWeapons && slot != weaponSlots["pistol"]
}

// Bind server-owned definitions by ID, independently of declaration order.
func registerWeapons(definitions []Weapon) []Weapon {
	if len(definitions) != numWeapons {
		panic("weapon definitions and catalog have different lengths")
	}
	ordered := make([]Weapon, numWeapons)
	for _, definition := range definitions {
		slot, ok := weaponSlots[definition.ID]
		if !ok || ordered[slot].ID != "" {
			panic("unknown or duplicate weapon definition: " + definition.ID)
		}
		ordered[slot] = definition
	}
	return ordered
}

func WeaponWireID(id string) (byte, bool) {
	slot, ok := weaponSlots[id]
	return byte(slot), ok
}

// WeaponModelFiles lists only public runtime models, never the whole art directory.
func WeaponModelFiles() []string {
	var files []string
	for _, entry := range weaponCatalog {
		if entry.model != "" {
			files = append(files, entry.model)
		}
	}
	return files
}

func (p *Player) weaponBuildField() string {
	if p.Weapon < 0 || p.Weapon >= numWeapons {
		return ""
	}
	return weaponCatalog[p.Weapon].buildField
}
