package game

// One command may change several build channels. Publish only their final state.
func (p *Player) sendWithLoadout(event Event) {
	if p.Peer == nil {
		return
	}
	event["weapons"] = p.weapons()
	event["m200Build"], event["rpkBuild"], event["weaponBuilds"] = p.M200Build, p.RPKBuild, p.WeaponBuilds
	p.Peer.Send(event)
}

func (p *Player) updateLoadout(phase string, c Command) {
	if c.M200Build == nil && c.RPKBuild == nil && len(c.WeaponBuilds) == 0 {
		return
	}
	immediate := phase == "lobby" || phase == "over"
	if c.M200Build != nil {
		build := c.M200Build.normalized()
		p.NextM200Build = nil
		if immediate {
			p.M200Build = build
		} else if build != p.M200Build {
			p.NextM200Build = &build
		}
	}
	if c.RPKBuild != nil {
		build := c.RPKBuild.normalized()
		p.NextRPKBuild = nil
		if immediate {
			p.RPKBuild = build
		} else if build != p.RPKBuild {
			p.NextRPKBuild = &build
		}
	}
	if len(c.WeaponBuilds) != 0 {
		base := p.WeaponBuilds
		if !immediate && p.NextWeaponBuilds != nil {
			// Successive patches in one life can target different slots.
			base = p.NextWeaponBuilds
		}
		next := mergeExtendedBuilds(base, c.WeaponBuilds)
		p.NextWeaponBuilds = nil
		if immediate {
			p.WeaponBuilds = next
		} else if !equalExtendedBuilds(next, normalizeExtendedBuilds(p.WeaponBuilds)) {
			p.NextWeaponBuilds = next
		}
	}
	if immediate {
		p.sendWithLoadout(Event{"type": "loadout"})
	}
}

func (p *Player) applyPendingLoadout() {
	if p.NextM200Build == nil && p.NextRPKBuild == nil && p.NextWeaponBuilds == nil {
		return
	}
	if p.NextM200Build != nil {
		p.M200Build, p.NextM200Build = *p.NextM200Build, nil
	}
	if p.NextRPKBuild != nil {
		p.RPKBuild, p.NextRPKBuild = *p.NextRPKBuild, nil
	}
	if p.NextWeaponBuilds != nil {
		p.WeaponBuilds, p.NextWeaponBuilds = p.NextWeaponBuilds, nil
	}
	p.sendWithLoadout(Event{"type": "loadout"})
}
