package game

import "math"

// Only attachment IDs cross the network. The server remains authoritative for
// the RPK's ballistics, ammunition and movement penalties.
type RPKBuild struct {
	Optic       string `json:"optic"`
	Muzzle      string `json:"muzzle"`
	Underbarrel string `json:"underbarrel"`
	Magazine    string `json:"magazine"`
	Stock       string `json:"stock"`
}

func (b RPKBuild) normalized() RPKBuild {
	if b.Optic != "rpkprism" && b.Optic != "rpkscope" {
		b.Optic = "irons"
	}
	if b.Muzzle != "rpkbrake" && b.Muzzle != "rpkquiet" {
		b.Muzzle = "none"
	}
	if b.Underbarrel != "rpkfold" {
		b.Underbarrel = "rpkbipod"
	}
	if b.Magazine != "rpk75" && b.Magazine != "rpkfast" {
		b.Magazine = "rpk40"
	}
	if b.Stock != "rpkfoldstock" {
		b.Stock = "rpkwood"
	}
	return b
}

func (h *Hub) updateRPKBuild(r *Room, p *Player, requested *RPKBuild) {
	if requested == nil {
		return
	}
	build := requested.normalized()
	if r.Phase == "lobby" || r.Phase == "over" {
		p.RPKBuild, p.NextRPKBuild = build, nil
		p.Peer.Send(Event{"type": "loadout", "weapons": p.weapons(), "m200Build": p.M200Build, "rpkBuild": p.RPKBuild})
	} else if build != p.RPKBuild {
		p.NextRPKBuild = &build
	} else {
		p.NextRPKBuild = nil
	}
}

func (p *Player) rpkWeapon(w Weapon) Weapon {
	if w.ID != "rpk" {
		return w
	}
	if p.RPKBuild.Muzzle == "rpkquiet" {
		w.FalloffStart *= .9
		w.FalloffEnd *= .9
	}
	switch p.RPKBuild.Magazine {
	case "rpk75":
		w.Mag, w.Reserve = 75, 150
		w.Reload += 1
	case "rpkfast":
		w.Reload *= .8
	}
	return w
}

func (p *Player) rpkMovement() (float64, float64) {
	mobility, adsMove := .80, .66
	if p.RPKBuild.Underbarrel == "rpkfold" {
		mobility *= 1.04
	}
	if p.RPKBuild.Stock == "rpkfoldstock" {
		mobility *= 1.04
		adsMove *= 1.04
	}
	if p.RPKBuild.Optic == "rpkscope" {
		adsMove *= .85
	}
	return mobility, adsMove
}

func (p *Player) updateRPKAim(_ float64, buttons uint8) {
	if p.Weapon != 5 {
		p.RPKADS = 0
		return
	}
	adsTime := .31
	if p.RPKBuild.Optic == "rpkprism" {
		adsTime *= .88
	} else if p.RPKBuild.Optic == "rpkscope" {
		adsTime *= 1.18
	}
	if p.RPKBuild.Magazine == "rpk75" {
		adsTime *= 1.08
	}
	if p.RPKBuild.Stock == "rpkfoldstock" {
		adsTime *= .93
	}
	rate := 1.0
	if buttons&ButtonADS == 0 {
		rate = -1.6
	}
	p.RPKADS = clamp(p.RPKADS+rate*Step/adsTime, 0, 1)
}

func (p *Player) rpkSpread(now float64) float64 {
	spread := 2.0 + math.Hypot(p.Motion.Vel.X, p.Motion.Vel.Z)/6.9*1.6
	if now-p.LastShotAt < .7 {
		spread += math.Max(0, .7-(now-p.LastShotAt)) * 2.4
	}
	if !p.Motion.Ground {
		spread += 2.8
	}
	if p.Motion.Crouch {
		spread *= .84
	}
	if p.Motion.Sliding {
		spread *= 1.18
	}
	spread = math.Min(spread, 11)
	ads := p.RPKADS * p.RPKADS * (3 - 2*p.RPKADS)
	precision := .10
	if !p.Motion.Ground {
		precision += .7
	}
	return (spread + (precision-spread)*ads) * math.Pi / 180
}
