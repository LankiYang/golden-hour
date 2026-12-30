package game

import "math"

// Only attachment IDs cross the network. Their effects are owned by the server.
type M200Build WeaponBuild

func (b M200Build) normalized() M200Build {
	return M200Build(buildChoices["m200"].normalize(WeaponBuild(b)))
}

func (p *Player) weapon(index int) Weapon {
	w := Weapons[index]
	if w.ID == "rpk" {
		return p.rpkWeapon(w)
	}
	if isExtendedWeaponID(w.ID) {
		return p.extendedWeapon(w)
	}
	if w.ID != "m200" {
		return p.standardWeapon(w)
	}
	if p.M200Build.Muzzle == "m200quiet" {
		w.FalloffStart *= .92
		w.FalloffEnd *= .92
		w.Range *= .92
	}
	switch p.M200Build.Magazine {
	case "m200ext":
		w.Mag, w.Reserve = 8, 40
		w.Reload *= 1.13
	case "m200fast":
		w.Reload *= .83
	}
	return w
}

func (p *Player) weaponMovement() (float64, float64) {
	switch p.weaponBuildField() {
	case "rpkBuild":
		return p.rpkMovement()
	case "weaponBuilds":
		return p.extendedMovement()
	case "m200Build":
		return p.m200Movement()
	default:
		return 1, 1
	}
}

func (p *Player) weapons() []Weapon {
	weapons := append([]Weapon(nil), Weapons...)
	for i, registration := range weaponCatalog {
		if registration.buildField != "" {
			weapons[i] = p.weapon(i)
		}
	}
	return weapons
}

func (p *Player) m200Movement() (float64, float64) {
	if p.weaponBuildField() != "m200Build" {
		return 1, 1
	}
	base := weaponCatalog[p.Weapon]
	mobility, adsMove := base.mobility, base.adsMove
	if p.M200Build.Underbarrel == "m200light" {
		mobility *= 1.06
		adsMove *= 1.05
	}
	if p.M200Build.Stock == "m200stocklight" {
		mobility *= 1.05
	}
	switch p.M200Build.Optic {
	case "m200prism":
		adsMove *= 1.09
	case "m200long":
		adsMove *= .82
	}
	return mobility, adsMove
}

func (p *Player) updateM200Aim(now float64, buttons uint8) {
	if p.weaponBuildField() != "m200Build" {
		p.M200ADS = 0
		return
	}
	adsTime := weaponCatalog[p.Weapon].adsTime
	switch p.M200Build.Optic {
	case "m200prism":
		adsTime *= .84
	case "m200long":
		adsTime *= 1.11
	default:
		adsTime *= .93
	}
	if p.M200Build.Muzzle == "m200quiet" {
		adsTime *= 1.05
	}
	if p.M200Build.Muzzle == "m200brake" {
		adsTime *= 1.03
	}
	if p.M200Build.Underbarrel == "m200fold" {
		adsTime *= .94
	}
	if p.M200Build.Magazine == "m200ext" {
		adsTime *= 1.04
	}
	if p.M200Build.Stock == "m200padded" {
		adsTime *= 1.08
	}
	rate := -1.25
	cycling := now-p.LastShotAt >= .1 && now-p.LastShotAt < 1.1
	if buttons&ButtonADS != 0 && p.ReloadAt == 0 && !cycling {
		rate = 1
	}
	p.M200ADS = clamp(p.M200ADS+rate*Step/adsTime, 0, 1)
}

func (p *Player) m200Spread(now float64) float64 {
	base := weaponCatalog[p.Weapon]
	bloom := base.hipMax - base.hipMin
	spread := base.hipMin + math.Max(0, bloom*.24-(now-p.LastShotAt)*bloom*3.2)
	spread += math.Hypot(p.Motion.Vel.X, p.Motion.Vel.Z) / 6.9 * 1.3
	if !p.Motion.Ground {
		spread += 2.2
	}
	if p.Motion.Crouch {
		spread *= .82
	}
	if p.Motion.Sliding {
		spread *= 1.1
	}
	spread = math.Min(spread, 9)
	ads := p.M200ADS * p.M200ADS * (3 - 2*p.M200ADS)
	precision := base.adsPrecision
	if !p.Motion.Ground {
		precision += .6
	}
	return (spread + (precision-spread)*ads) * math.Pi / 180
}
