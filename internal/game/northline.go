package game

import "errors"

func defusalRegistration() ModeRegistration {
	return ModeRegistration{Info: (&defusal{}).Info(), New: func() ModeRuntime { return &defusal{} }}
}

func NewDefusalPreviewHub() (*Hub, error) {
	return newDefusalPreviewHub("sublevel-07-defusal", "Northline map missing from bundled catalog")
}

func NewDust2PreviewHub() (*Hub, error) {
	return newDefusalPreviewHub("dust2", "Dust II map missing from bundled catalog")
}

func newDefusalPreviewHub(mapID, missingMessage string) (*Hub, error) {
	maps, _, _, err := LoadBundledMaps()
	if err != nil {
		return nil, err
	}
	for _, m := range maps {
		if m.ID == mapID {
			catalog, err := NewCatalog([]MapDefinition{m}, []ModeRegistration{defusalRegistration()}, m.ID, "defusal")
			if err != nil {
				return nil, err
			}
			return NewHubWithCatalog(catalog)
		}
	}
	return nil, errors.New(missingMessage)
}
