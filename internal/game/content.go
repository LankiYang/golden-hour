package game

import "fmt"

// A data-only variation uses the same scoring, spawning and HUD as TDM.
// New objectives implement ModeRuntime and own their state per room.
type teamVariant struct {
	TeamDeathmatch `json:"-"`
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	TimeLimit      float64 `json:"timeLimit"`
	ScoreLimit     int     `json:"scoreLimit"`
}

func (v teamVariant) Info() ModeInfo {
	return ModeInfo{ID: v.ID, Name: v.Name, ClientAdapter: "teams"}
}
func (v teamVariant) Rules() ModeRules {
	rules := v.TeamDeathmatch.Rules()
	rules.TimeLimit, rules.ScoreLimit = v.TimeLimit, v.ScoreLimit
	return rules
}
func (v teamVariant) ValidateMap(m MapDefinition) error {
	if m.AllowedModes == nil || v.ScoreLimit <= 0 || v.ScoreLimit > 65535 {
		return fmt.Errorf("team variants require an explicit map and a score limit within 1..65535")
	}
	return v.TeamDeathmatch.ValidateMap(m)
}

// The array order is the rotation order. A zone can reference one point
// already baked into gameplay.json or supply a coordinate in map space.
type hillConfig struct {
	Name   string    `json:"name"`
	Anchor string    `json:"anchor"`
	Pos    []float64 `json:"pos"`
	Radius float64   `json:"radius"`
}

func (m *MapDefinition) configureHills(hills []hillConfig) error {
	if hills == nil {
		return nil
	}
	if len(hills) < 3 {
		return fmt.Errorf("need at least three hardpoint zones")
	}
	b := m.World.Bounds
	seen := make(map[Vec]bool)
	for i, h := range hills {
		var p Vec
		switch {
		case h.Anchor != "" && h.Pos == nil && len(m.Anchors[h.Anchor]) == 1:
			p = m.Anchors[h.Anchor][0]
		case h.Anchor == "" && len(h.Pos) == 3:
			p = Vec{h.Pos[0], h.Pos[1], h.Pos[2]}
		default:
			return fmt.Errorf("hardpoint %d must resolve to one position", i+1)
		}
		if h.Name == "" || h.Radius <= 0 || !finite(h.Radius) || seen[p] ||
			!finite(p.X) || !finite(p.Y) || !finite(p.Z) || p.X < b.MinX || p.X > b.MaxX || p.Z < b.MinZ || p.Z > b.MaxZ {
			return fmt.Errorf("invalid hardpoint zone %d", i+1)
		}
		seen[p] = true
		m.hardpoints = append(m.hardpoints, hardpointHill{Name: h.Name, Pos: p, Radius: h.Radius})
	}
	return nil
}
