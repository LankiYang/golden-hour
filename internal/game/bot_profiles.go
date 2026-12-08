package game

import (
	_ "embed"
	"encoding/json"
)

type botDifficulty struct {
	React  float64 `json:"react"`
	Aim    float64 `json:"aim"`
	Damage float64 `json:"dmg"`
	Burst  float64 `json:"burst"`
}
type botWeapon struct {
	ID      string     `json:"id"`
	Auto    bool       `json:"auto"`
	RPM     float64    `json:"rpm"`
	Damage  [2]float64 `json:"dmg"`
	Range   [2]float64 `json:"range"`
	Head    float64    `json:"head"`
	Mag     int        `json:"mag"`
	Pellets int        `json:"pellets"`
	Hip     [2]float64 `json:"hip"`
}

//go:embed bot_profiles.json
var botProfileJSON []byte

type botProfiles struct {
	Source            string                   `json:"source"`
	DefaultDifficulty string                   `json:"defaultDifficulty"`
	Difficulties      map[string]botDifficulty `json:"difficulties"`
	Weapons           map[string]botWeapon     `json:"weapons"`
}

var nativeBots = func() botProfiles {
	var profiles botProfiles
	if err := json.Unmarshal(botProfileJSON, &profiles); err != nil {
		panic(err)
	}
	return profiles
}()

func botDifficultyName(name string) string {
	if _, ok := nativeBots.Difficulties[name]; ok {
		return name
	}
	return nativeBots.DefaultDifficulty
}

func (r *Room) botDifficulty() botDifficulty {
	return nativeBots.Difficulties[botDifficultyName(r.Difficulty)]
}

func (p *Player) botWeapon() botWeapon {
	w := nativeBots.Weapons[Weapons[p.Weapon].ID]
	if w.ID == "m200" || w.ID == "rpk" || isExtendedWeaponID(w.ID) {
		spec := p.weapon(p.Weapon)
		w.Mag, w.Range = spec.Mag, [2]float64{spec.FalloffStart, spec.falloffEnd()}
	}
	return w
}
