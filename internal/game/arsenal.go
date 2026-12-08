package game

import "math"

// WeaponBuild carries attachment IDs for Arsenal v2 weapons (ACR 6.8, KRISS Vector .45,
// FN SCAR-H, Mk 14 EBR). All ballistics, capacities, and handling remain server-authoritative.
type WeaponBuild struct {
	Optic       string `json:"optic"`
	Muzzle      string `json:"muzzle"`
	Underbarrel string `json:"underbarrel"`
	Magazine    string `json:"magazine"`
	Stock       string `json:"stock"`
}

type extendedWeaponSpec struct {
	index        int
	id           string
	optics       []string
	muzzles      []string
	underbarrels []string
	magazines    []string
	stocks       []string
	baseMobility float64
	baseADSMove  float64
	baseADSTime  float64
	hipMin       float64
	hipBloom     float64
	adsPrecision float64
	extMagID     string
	extMag       int
	extReserve   int
	extReloadMul float64
	fastMagID    string
	fastReload   float64
	quietID      string
	quietRange   float64
}

var extendedSpecs = map[string]extendedWeaponSpec{
	"acr": {
		index: 6, id: "acr",
		optics:       []string{"irons", "acrreflex", "acrholo", "acrprism"},
		muzzles:      []string{"none", "acrbrake", "acrquiet"},
		underbarrels: []string{"none", "acrvgrip", "acrangled"},
		magazines:    []string{"acr30", "acr45", "acrfast"},
		stocks:       []string{"acrstd", "acrlight"},
		baseMobility: .93, baseADSMove: .85, baseADSTime: .24,
		hipMin: 1.4, hipBloom: 2.1, adsPrecision: .04,
		extMagID: "acr45", extMag: 45, extReserve: 180, extReloadMul: 1.15,
		fastMagID: "acrfast", fastReload: .78,
		quietID: "acrquiet", quietRange: .92,
	},
	"vector": {
		index: 7, id: "vector",
		optics:       []string{"irons", "vecreflex", "vecholo"},
		muzzles:      []string{"none", "veccomp", "vecquiet"},
		underbarrels: []string{"vecvgrip", "vecangled", "veclaser"},
		magazines:    []string{"vec25", "vec40", "vecfast"},
		stocks:       []string{"vecfold", "vecstock"},
		baseMobility: 1.03, baseADSMove: .96, baseADSTime: .16,
		hipMin: 1.0, hipBloom: 1.8, adsPrecision: .08,
		extMagID: "vec40", extMag: 40, extReserve: 200, extReloadMul: 1.18,
		fastMagID: "vecfast", fastReload: .76,
		quietID: "vecquiet", quietRange: .90,
	},
	"scar": {
		index: 8, id: "scar",
		optics:       []string{"irons", "scarholo", "scarprism", "scarscope"},
		muzzles:      []string{"none", "scarbrake", "scarquiet"},
		underbarrels: []string{"none", "scarvgrip", "scarbipod"},
		magazines:    []string{"scar20", "scar30", "scarfast"},
		stocks:       []string{"scarboot", "scarlight"},
		baseMobility: .86, baseADSMove: .74, baseADSTime: .27,
		hipMin: 1.8, hipBloom: 2.6, adsPrecision: .045,
		extMagID: "scar30", extMag: 30, extReserve: 120, extReloadMul: 1.16,
		fastMagID: "scarfast", fastReload: .78,
		quietID: "scarquiet", quietRange: .92,
	},
	"mk14": {
		index: 9, id: "mk14",
		optics:       []string{"irons", "mk14prism", "mk14scope"},
		muzzles:      []string{"none", "mk14brake", "mk14quiet"},
		underbarrels: []string{"mk14bipod", "mk14vgrip", "mk14light"},
		magazines:    []string{"mk1420", "mk1430", "mk14fast"},
		stocks:       []string{"mk14ebr", "mk14compact"},
		baseMobility: .83, baseADSMove: .70, baseADSTime: .29,
		hipMin: 2.2, hipBloom: 2.8, adsPrecision: .025,
		extMagID: "mk1430", extMag: 30, extReserve: 120, extReloadMul: 1.16,
		fastMagID: "mk14fast", fastReload: .78,
		quietID: "mk14quiet", quietRange: .92,
	},
}

func allowedChoice(value string, allowed []string) string {
	for _, candidate := range allowed {
		if value == candidate {
			return value
		}
	}
	return allowed[0]
}

func (s extendedWeaponSpec) normalize(b WeaponBuild) WeaponBuild {
	return WeaponBuild{
		Optic:       allowedChoice(b.Optic, s.optics),
		Muzzle:      allowedChoice(b.Muzzle, s.muzzles),
		Underbarrel: allowedChoice(b.Underbarrel, s.underbarrels),
		Magazine:    allowedChoice(b.Magazine, s.magazines),
		Stock:       allowedChoice(b.Stock, s.stocks),
	}
}

func normalizeExtendedBuilds(requested map[string]WeaponBuild) map[string]WeaponBuild {
	out := make(map[string]WeaponBuild, len(extendedSpecs))
	for id, spec := range extendedSpecs {
		out[id] = spec.normalize(requested[id])
	}
	return out
}

func mergeExtendedBuilds(base, patch map[string]WeaponBuild) map[string]WeaponBuild {
	out := normalizeExtendedBuilds(base)
	for id, build := range patch {
		if spec, ok := extendedSpecs[id]; ok {
			out[id] = spec.normalize(build)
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

func (h *Hub) updateExtendedBuilds(r *Room, p *Player, requested map[string]WeaponBuild) {
	if len(requested) == 0 {
		return
	}
	current := normalizeExtendedBuilds(p.WeaponBuilds)
	next := mergeExtendedBuilds(current, requested)
	if r.Phase == "lobby" || r.Phase == "over" {
		p.WeaponBuilds, p.NextWeaponBuilds = next, nil
		p.Peer.Send(Event{
			"type": "loadout", "weapons": p.weapons(),
			"m200Build": p.M200Build, "rpkBuild": p.RPKBuild, "weaponBuilds": p.WeaponBuilds,
		})
	} else if !equalExtendedBuilds(next, current) {
		p.NextWeaponBuilds = next
	} else {
		p.NextWeaponBuilds = nil
	}
}

func (p *Player) extendedBuild(id string) WeaponBuild {
	spec := extendedSpecs[id]
	if p.WeaponBuilds == nil {
		return spec.normalize(WeaponBuild{})
	}
	return spec.normalize(p.WeaponBuilds[id])
}

func (p *Player) extendedWeapon(w Weapon) Weapon {
	spec, ok := extendedSpecs[w.ID]
	if !ok {
		return w
	}
	b := p.extendedBuild(w.ID)
	if b.Muzzle == spec.quietID {
		w.FalloffStart *= spec.quietRange
		w.FalloffEnd *= spec.quietRange
	}
	if b.Magazine == spec.extMagID {
		w.Mag, w.Reserve = spec.extMag, spec.extReserve
		w.Reload *= spec.extReloadMul
	} else if b.Magazine == spec.fastMagID {
		w.Reload *= spec.fastReload
	}
	return w
}

func (p *Player) extendedMovement() (float64, float64) {
	w := Weapons[p.Weapon]
	spec, ok := extendedSpecs[w.ID]
	if !ok {
		return 1, 1
	}
	b := p.extendedBuild(w.ID)
	mobility, adsMove := spec.baseMobility, spec.baseADSMove
	switch b.Optic {
	case "acrprism":
		adsMove *= .92
	case "scarprism":
		adsMove *= .90
	case "scarscope", "mk14scope":
		adsMove *= .84
	case "mk14prism":
		adsMove *= .96
	}
	switch b.Underbarrel {
	case "scarbipod":
		mobility *= .97
	case "mk14light":
		mobility *= 1.06
	}
	switch b.Stock {
	case "acrlight", "scarlight":
		mobility *= 1.05
		adsMove *= 1.06
	case "vecstock":
		mobility *= 1.06
		adsMove *= 1.08
	case "mk14compact":
		mobility *= 1.05
		adsMove *= 1.07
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
	adsTime := spec.baseADSTime
	switch b.Optic {
	case "acrreflex", "mk14prism":
		adsTime *= .96
	case "vecreflex":
		adsTime *= .95
	case "acrholo":
		adsTime *= 1.03
	case "vecholo":
		adsTime *= 1.04
	case "scarholo":
		adsTime *= 1.02
	case "acrprism", "scarprism":
		adsTime *= 1.12
	case "mk14scope":
		adsTime *= 1.16
	case "scarscope":
		adsTime *= 1.20
	}
	switch b.Muzzle {
	case "acrquiet", "vecquiet":
		adsTime *= 1.04
	case "scarquiet", "mk14quiet":
		adsTime *= 1.05
	case "scarbrake", "mk14brake":
		adsTime *= 1.03
	}
	switch b.Underbarrel {
	case "acrvgrip":
		adsTime *= 1.03
	case "acrangled":
		adsTime *= .93
	case "vecangled", "mk14light":
		adsTime *= .92
	case "scarvgrip":
		adsTime *= 1.04
	case "mk14vgrip":
		adsTime *= .97
	}
	switch b.Magazine {
	case "acr45":
		adsTime *= 1.05
	case "vec40", "scar30", "mk1430":
		adsTime *= 1.06
	}
	switch b.Stock {
	case "vecstock":
		adsTime *= .90
	case "scarlight":
		adsTime *= .94
	case "mk14compact":
		adsTime *= .93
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
	hip := spec.hipMin
	if b.Underbarrel == "veclaser" {
		hip *= .74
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
	precision := spec.adsPrecision
	if !p.Motion.Ground {
		precision += .55
	}
	return (spread + (precision-spread)*ads) * math.Pi / 180
}
