package game

import (
	"cmp"
	"fmt"
	"math"
	"slices"
)

func (s Spawn) feet() Vec { return s.Pos.Add(Vec{Y: .01}) }

func spawnOverlap(a, b Vec) bool {
	d := a.Sub(b)
	return math.Abs(d.Y) < 2 && d.X*d.X+d.Z*d.Z < 1.2*1.2
}

// An authored position may be slightly above the surface (e.g. a ramp).
// Require support within one movement step, even if a distant floor exists.
func (w *World) spawnClear(feet Vec) bool {
	if w.blocked(feet, 1.8) {
		return false
	}
	supported := false
	w.each(feet.X, feet.Z, .33, func(c Collider) {
		if !c.NoMove && c.Max[1] <= feet.Y+.002 && c.Max[1] >= feet.Y-.42 && c.overlaps(feet.X, feet.Z, .32) {
			supported = true
		}
	})
	return supported
}

// Catalog checks use private query stamps so the shared map stays immutable.
func validateTeamSpawns(m MapDefinition, size int) error {
	if m.World == nil {
		return fmt.Errorf("团队死斗地图缺少碰撞数据")
	}
	w := *m.World
	if w.grid == nil {
		w.Colliders = slices.Clone(w.Colliders)
		w.buildGrid()
	} else {
		w.seen = make([]uint32, len(w.Colliders))
	}
	var count [2]int
	reserved := make([]Vec, 0, size*2)
next:
	for _, s := range m.Spawns {
		if s.Team < 0 || s.Team >= len(count) || count[s.Team] == size {
			continue
		}
		feet := s.feet()
		if !w.spawnClear(feet) {
			continue
		}
		for _, used := range reserved {
			if spawnOverlap(feet, used) {
				continue next
			}
		}
		reserved = append(reserved, feet)
		count[s.Team]++
	}
	if count[0] < size || count[1] < size {
		return fmt.Errorf("团队死斗每队需要 %d 个可站立且互不重叠的出生点，当前为 %d 和 %d", size, count[0], count[1])
	}
	return nil
}

// ChooseSpawn is shared by TDM, its variants and other modes' base deployments.
// A free point behind cover outranks a distant point in an open firing lane.
func (TeamDeathmatch) ChooseSpawn(h *Hub, r *Room, p *Player) (Spawn, bool) {
	w, mode := h.world(r), h.mode(r)
	if w == nil {
		return Spawn{}, false
	}
	// Rank free points before casting any rays. The first covered point
	// ends the search, even in maps with many alternate team starts.
	type option struct {
		index int
		score float64
	}
	spawns := h.mapSpawns(r)
	options := make([]option, 0, 16)
next:
	for i, s := range spawns {
		if s.Team != p.Team {
			continue
		}
		feet := s.feet()
		enemy, ally := 30., math.Inf(1)
		for _, q := range r.Players {
			if !q.Alive || q.ID == p.ID {
				continue
			}
			if spawnOverlap(feet, q.Motion.Pos) {
				continue next
			}
			d := q.Motion.Pos.Sub(feet)
			gap := math.Hypot(d.X, d.Z)
			if mode.Friendly(p, q) {
				ally = math.Min(ally, gap)
				continue
			}
			enemy = math.Min(enemy, gap)
		}
		// Spread the opening wave across exits. During a fight, give the
		// nearest enemy more weight than extra metres between teammates.
		score := math.Min(ally, 100)
		if r.Phase == "live" {
			score = enemy + math.Min(ally, 6)*.5
		}
		options = append(options, option{i, score})
	}
	if len(options) == 0 {
		return Spawn{}, false
	}
	// Cycle ties through the whole team pool, including the back half of
	// maps with more candidate points than seats.
	start := int((uint64(h.TickID) + uint64(p.ID) + r.Round) % uint64(len(options)))
	for i := range options {
		options[i].score += .05 * float64((i+start)%len(options)) / float64(len(options))
	}
	// A level may keep extra points behind cover for respawns. During
	// deployment prefer a clear route out, still checking occupancy and
	// sightlines before falling back to those points. Live scoring is unchanged.
	slices.SortFunc(options, func(a, b option) int {
		if r.Phase == "countdown" {
			ar, br := spawns[a.index].Role == "reserve", spawns[b.index].Role == "reserve"
			if ar != br {
				if ar {
					return 1
				}
				return -1
			}
		}
		return cmp.Compare(b.score, a.score)
	})
	var fallback Spawn
	var found bool
	var standing Player
search:
	for _, opt := range options {
		s := spawns[opt.index]
		standing.Motion.Pos = s.feet()
		if !w.spawnClear(standing.Motion.Pos) {
			continue
		}
		if !found {
			fallback, found = s, true
		}
		for _, q := range r.Players {
			if q.ID == p.ID || !q.Alive || mode.Friendly(p, q) {
				continue
			}
			eye := q.Motion.combatEye()
			if q.Bot || q.Peer == nil {
				eye = botEye(q)
			}
			if _, visible := w.botSight(eye, &standing); visible {
				continue search
			}
		}
		return s, true
	}
	return fallback, found
}
