package game

import "math"

// WeaponBuild carries catalog IDs only. The server owns all modifiers.
type WeaponBuild struct {
	Optic       string `json:"optic"`
	Muzzle      string `json:"muzzle"`
	Underbarrel string `json:"underbarrel"`
	Magazine    string `json:"magazine"`
	Stock       string `json:"stock"`
}

type attachmentChoices struct {
	optics       []string
	muzzles      []string
	underbarrels []string
	magazines    []string
	stocks       []string
}

// Generated, per-weapon effects keep user-selected IDs separate from trusted
// values. Zero means no change. Mag and reserve override the base capacities.
type attachmentEffect struct {
	mag, reserve               int
	reload, falloff, hip       float64
	mobility, adsMove, adsTime float64
}

type extendedWeaponSpec struct {
	hipBloom float64
	effects  map[string]attachmentEffect
}

func allowedChoice(value string, allowed []string) string {
	for _, candidate := range allowed {
		if value == candidate {
			return value
		}
	}
	if len(allowed) == 0 {
		return ""
	}
	return allowed[0]
}

func (s attachmentChoices) normalize(b WeaponBuild) WeaponBuild {
	return WeaponBuild{
		Optic:       allowedChoice(b.Optic, s.optics),
		Muzzle:      allowedChoice(b.Muzzle, s.muzzles),
		Underbarrel: allowedChoice(b.Underbarrel, s.underbarrels),
		Magazine:    allowedChoice(b.Magazine, s.magazines),
		Stock:       allowedChoice(b.Stock, s.stocks),
	}
}

func normalizeExtendedBuilds(requested map[string]WeaponBuild) map[string]WeaponBuild {
	out := make(map[string]WeaponBuild, len(buildChoices))
	for _, entry := range weaponCatalog {
		if entry.buildField == "weaponBuilds" {
			out[entry.id] = buildChoices[entry.id].normalize(requested[entry.id])
		}
	}
	return out
}

func mergeExtendedBuilds(base, patch map[string]WeaponBuild) map[string]WeaponBuild {
	out := normalizeExtendedBuilds(base)
	for id, build := range patch {
		if _, ok := out[id]; ok {
			out[id] = buildChoices[id].normalize(build)
		}
	}
	return out
}

func equalExtendedBuilds(a, b map[string]WeaponBuild) bool {
	if len(a) != len(b) {
		return false
	}
	for id, v := range a {
		if b[id] != v {
			return false
		}
	}
	return true
}

func isExtendedWeaponID(id string) bool {
	_, ok := extendedSpecs[id]
	return ok
}

func (p *Player) extendedBuild(id string) WeaponBuild {
	spec := buildChoices[id]
	if p.WeaponBuilds == nil {
		return spec.normalize(WeaponBuild{})
	}
	return spec.normalize(p.WeaponBuilds[id])
}

// Standard slots share attachment IDs in the native gunsmith. Match its
// rounding and the pump-action exception without changing global defaults.
func (p *Player) standardWeapon(w Weapon) Weapon {
	b := p.extendedBuild(w.ID)
	switch b.Magazine {
	case "ext":
		if w.ID == "shotgun" {
			w.Mag += 2
		} else {
			w.Mag = int(math.Round(float64(w.Mag) * 1.5))
			w.Reserve = w.Mag * 5
		}
		w.Reload *= 1.1
	case "fast":
		w.Reload *= .8
	}
	if p.shellReload && !p.Bot && w.ID == "shotgun" {
		w.ReloadStep = w.Reload / float64(w.Mag)
	}
	switch b.Muzzle {
	case "suppressor":
		w.FalloffStart *= .92
		w.FalloffEnd *= .92
	case "choke":
		w.Spread *= .72
		w.FalloffStart *= 1.18
		w.FalloffEnd *= 1.18
	}
	if b.Underbarrel == "laser" {
		w.Spread *= .74
	}
	return w
}

func (p *Player) extendedWeapon(w Weapon) Weapon {
	spec, ok := extendedSpecs[w.ID]
	if !ok {
		return w
	}
	b := p.extendedBuild(w.ID)
	if falloff := spec.effects[b.Muzzle].falloff; falloff != 0 {
		w.FalloffStart *= falloff
		w.FalloffEnd *= falloff
	}
	mag := spec.effects[b.Magazine]
	if mag.mag != 0 {
		w.Mag, w.Reserve = mag.mag, mag.reserve
	}
	if mag.reload != 0 {
		w.Reload *= mag.reload
	}
	return w
}

func (p *Player) extendedMovement() (float64, float64) {
	w := Weapons[p.Weapon]
	spec, ok := extendedSpecs[w.ID]
	if !ok {
		if p.WeaponBuilds[w.ID].Stock == "light" {
			return 1.03, 1.12
		}
		return 1, 1
	}
	b := p.extendedBuild(w.ID)
	base := weaponCatalog[p.Weapon]
	mobility, adsMove := base.mobility, base.adsMove
	for _, id := range [...]string{b.Optic, b.Underbarrel, b.Stock} {
		effect := spec.effects[id]
		if effect.mobility != 0 {
			mobility *= effect.mobility
		}
		if effect.adsMove != 0 {
			adsMove *= effect.adsMove
		}
	}
	return mobility, adsMove
}

func (p *Player) updateExtendedAim(buttons uint8) {
	w := Weapons[p.Weapon]
	spec, ok := extendedSpecs[w.ID]
	if !ok {
		p.ExtendedADS = 0
		return
	}
	b := p.extendedBuild(w.ID)
	adsTime := weaponCatalog[p.Weapon].adsTime
	for _, id := range [...]string{b.Optic, b.Muzzle, b.Underbarrel, b.Magazine, b.Stock} {
		if factor := spec.effects[id].adsTime; factor != 0 {
			adsTime *= factor
		}
	}
	rate := 1.0
	if buttons&ButtonADS == 0 {
		rate = -1.6
	}
	p.ExtendedADS = clamp(p.ExtendedADS+rate*Step/adsTime, 0, 1)
}

func (p *Player) extendedSpread(now float64) float64 {
	w := Weapons[p.Weapon]
	spec, ok := extendedSpecs[w.ID]
	if !ok {
		return 0
	}
	b := p.extendedBuild(w.ID)
	base := weaponCatalog[p.Weapon]
	hip := base.hipMin
	if factor := spec.effects[b.Underbarrel].hip; factor != 0 {
		hip *= factor
	}
	spread := hip + math.Hypot(p.Motion.Vel.X, p.Motion.Vel.Z)/6.9*1.4
	if now-p.LastShotAt < .6 {
		spread += math.Max(0, .6-(now-p.LastShotAt)) * spec.hipBloom
	}
	if !p.Motion.Ground {
		spread += 2.4
	}
	if p.Motion.Crouch {
		spread *= .84
	}
	if p.Motion.Sliding {
		spread *= 1.15
	}
	spread = math.Min(spread, 10)
	ads := p.ExtendedADS * p.ExtendedADS * (3 - 2*p.ExtendedADS)
	precision := base.adsPrecision
	if !p.Motion.Ground {
		precision += .55
	}
	return (spread + (precision-spread)*ads) * math.Pi / 180
}
