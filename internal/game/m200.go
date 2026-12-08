package game

import "math"

// Only attachment IDs cross the network. Their effects are owned by the server.
type M200Build struct {
	Optic       string `json:"optic"`
	Muzzle      string `json:"muzzle"`
	Underbarrel string `json:"underbarrel"`
	Magazine    string `json:"magazine"`
	Stock       string `json:"stock"`
}

func (b M200Build) normalized() M200Build {
	if b.Optic != "m200prism" && b.Optic != "m200long" {
		b.Optic = "m200scope"
	}
	if b.Muzzle != "m200quiet" && b.Muzzle != "m200brake" {
		b.Muzzle = "none"
	}
	if b.Underbarrel != "m200fold" && b.Underbarrel != "m200light" {
		b.Underbarrel = "m200bipod"
	}
	if b.Magazine != "m200ext" && b.Magazine != "m200fast" {
		b.Magazine = "std"
	}
	if b.Stock != "m200stocklight" && b.Stock != "m200padded" {
		b.Stock = "std"
	}
	return b
}

func (h *Hub) updateM200Build(r *Room, p *Player, requested *M200Build) {
	if requested == nil {
		return
	}
	build := requested.normalized()
	if r.Phase == "lobby" || r.Phase == "over" {
		p.M200Build, p.NextM200Build = build, nil
		p.Peer.Send(Event{"type": "loadout", "weapons": p.weapons(), "m200Build": p.M200Build})
	} else if build != p.M200Build {
		p.NextM200Build = &build
	} else {
		p.NextM200Build = nil
	}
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
		return w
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
	if p.Weapon == 5 {
		return p.rpkMovement()
	}
	if p.Weapon >= 6 && p.Weapon < len(Weapons) {
		return p.extendedMovement()
	}
	return p.m200Movement()
}

func (p *Player) weapons() []Weapon {
	weapons := append([]Weapon(nil), Weapons...)
	for i := 4; i < len(weapons); i++ {
		weapons[i] = p.weapon(i)
	}
	return weapons
}

func (p *Player) m200Movement() (float64, float64) {
	if p.Weapon != 4 {
		return 1, 1
	}
	mobility, adsMove := .78, .62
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
	if p.Weapon != 4 {
		p.M200ADS = 0
		return
	}
	adsTime := .42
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
	spread := 3.2 + math.Max(0, (6.5-3.2)*.24-(now-p.LastShotAt)*(6.5-3.2)*3.2)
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
	precision := .1
	if !p.Motion.Ground {
		precision += .6
	}
	return (spread + (precision-spread)*ads) * math.Pi / 180
}
