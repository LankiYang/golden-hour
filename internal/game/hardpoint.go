package game

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
)

const (
	hardpointHillDuration  = 60.0
	hardpointPreviewWindow = 10.0
	hardpointScoreLimit    = 180
	hardpointTimeLimit     = 480.0
)

type hardpointHill struct {
	Name   string
	Pos    Vec
	Radius float64
}

type hardpoint struct {
	hills      []hardpointHill
	hillIndex  int
	hillEndsAt float64
	owner      int // -1 neutral/contested, 0 team 0, 1 team 1
	contested  bool
	counts     [2]int
	scoreAcc   [2]float64
	lastTick   float64
	syncAt     float64
	now        float64
}

// hillMetaByMap names and sizes the hp-* anchors of each map. Interior zones use a
// radius that stays inside the room; maps without an entry get neutral names.
var hillMetaByMap = map[string]map[string]struct {
	name   string
	radius float64
}{
	"terminal": {
		"hp-1": {name: "中心候机厅", radius: 6.5},
		"hp-2": {name: "下层值机厅", radius: 6.5},
		"hp-3": {name: "客机机舱", radius: 5.5},
		"hp-4": {name: "汉堡快餐区", radius: 6.2},
		"hp-5": {name: "东翼候机廊", radius: 6.2},
	},
	"sublevel-07-defusal": {
		"hp-1": {name: "变电大厅", radius: 4.5},
		"hp-2": {name: "西侧开关场", radius: 4.5},
		"hp-3": {name: "冷却管廊", radius: 3.8},
		"hp-4": {name: "东侧泵房", radius: 4.0},
		"hp-5": {name: "西长廊", radius: 3.5},
	},
	"nuketown": {
		"hp-1": {name: "回车场", radius: 6.0},
		"hp-2": {name: "西屋客厅", radius: 3.4},
		"hp-3": {name: "东屋客厅", radius: 3.6},
		"hp-4": {name: "西屋二层", radius: 3.4},
		"hp-5": {name: "出口道路", radius: 5.0},
	},
}

func hardpointHillsForMap(m MapDefinition) []hardpointHill {
	keys := make([]string, 0, 6)
	for k, pts := range m.Anchors {
		if strings.HasPrefix(k, "hp-") && len(pts) > 0 {
			keys = append(keys, k)
		}
	}
	if len(keys) >= 3 {
		sort.Strings(keys)
		out := make([]hardpointHill, 0, len(keys))
		for i, k := range keys {
			meta := hillMetaByMap[m.ID][k]
			name := meta.name
			if name == "" {
				name = fmt.Sprintf("热点 P%d", i+1)
			}
			radius := meta.radius
			if radius <= 0 {
				radius = 6.0
			}
			out = append(out, hardpointHill{Name: name, Pos: m.Anchors[k][0], Radius: radius})
		}
		return out
	}
	// Built-in 4-hill rotation for Solstice Hotel so Hardpoint works on both large maps.
	if m.ID == "hotel" && m.World != nil {
		return []hardpointHill{
			{Name: "大堂中庭", Pos: Vec{0, 0, 2}, Radius: 5.5},
			{Name: "南侧露台", Pos: Vec{0, 0, 17}, Radius: 5.5},
			{Name: "二楼东廊", Pos: Vec{15, 3.8, -6}, Radius: 5.0},
			{Name: "二楼西厅", Pos: Vec{-15, 3.8, -6}, Radius: 5.0},
		}
	}
	return nil
}

func (*hardpoint) Info() ModeInfo {
	return ModeInfo{ID: "hardpoint", Name: "热点争夺", ClientAdapter: "hardpoint"}
}

func (*hardpoint) Rules() ModeRules {
	return ModeRules{
		Capacity:      10,
		TeamCount:     2,
		TeamSize:      5,
		TimeLimit:     hardpointTimeLimit,
		ScoreLimit:    hardpointScoreLimit,
		BotFill:       true,
		ResultSeconds: 4.6, // 2.6s final replay, then at least 2s for the scoreboard.
	}
}

func (*hardpoint) ValidateMap(definition MapDefinition) error {
	if len(definition.Sites) > 0 {
		return errors.New("此地图仅支持爆破模式")
	}
	if len(hardpointHillsForMap(definition)) < 3 {
		return errors.New("热点争夺需要至少 3 个轮换热点区域")
	}
	teams := make(map[int]bool, 2)
	for _, spawn := range definition.Spawns {
		if spawn.Team >= 0 && spawn.Team < 2 {
			teams[spawn.Team] = true
		}
	}
	if !teams[0] || !teams[1] {
		return errors.New("热点争夺地图必须有双方出生点")
	}
	return nil
}

func (*hardpoint) AssignTeam(counts []int) int {
	if len(counts) < 2 || counts[0] <= counts[1] {
		return 0
	}
	return 1
}

func (*hardpoint) Friendly(a, b *Player) bool { return a.Team == b.Team }

func (hp *hardpoint) ensureHills(r *Room) {
	if len(hp.hills) == 0 && r != nil && r.Map != nil {
		hp.hills = hardpointHillsForMap(*r.Map)
	}
}

func (hp *hardpoint) activeHill(r *Room) (hardpointHill, bool) {
	hp.ensureHills(r)
	if len(hp.hills) == 0 {
		return hardpointHill{}, false
	}
	return hp.hills[hp.hillIndex%len(hp.hills)], true
}

func (hp *hardpoint) nextHill(r *Room) (hardpointHill, int, bool) {
	hp.ensureHills(r)
	if len(hp.hills) < 2 {
		return hardpointHill{}, 0, false
	}
	idx := (hp.hillIndex + 1) % len(hp.hills)
	return hp.hills[idx], idx, true
}

func insideHill(pos Vec, hill hardpointHill) bool {
	if math.Abs(pos.Y-hill.Pos.Y) > 2.35 {
		return false
	}
	return math.Hypot(pos.X-hill.Pos.X, pos.Z-hill.Pos.Z) <= hill.Radius
}

// A walkable nav node can sit on a stair or against a fence. On Nuketown
// require a ground-level lane facing the hill before scoring a dynamic spawn.
func nuketownSpawnLane(w *World, pos Vec, yaw float64) bool {
	if math.Abs(pos.Y) > .001 {
		return false
	}
	dx, dz := -math.Sin(yaw), -math.Cos(yaw)
	clear := true
	// 3 m corridor, sampled every 25 cm with room for the player and lateral movement.
	w.each(pos.X+1.5*dx, pos.Z+1.5*dz, 2.6, func(c Collider) {
		if !clear || c.NoMove || c.Max[1] <= .002 || c.Min[1] >= 1.9 {
			return
		}
		for i := 0; i <= 12; i++ {
			d := float64(i) * .25
			if c.overlaps(pos.X+d*dx, pos.Z+d*dz, .72) {
				clear = false
				return
			}
		}
	})
	return clear
}

// Dynamic anchor spawning: during live play on large maps, prefer safe spawns
// 20-44m from the active hill near teammates and clear of enemy sightlines,
// falling back to base team spawns at round start / countdown.
func (hp *hardpoint) ChooseSpawn(h *Hub, r *Room, p *Player) (Spawn, bool) {
	world := h.world(r)
	if world == nil {
		return Spawn{}, false
	}
	hill, hasHill := hp.activeHill(r)
	if r.Phase != "live" || !hasHill || len(world.Nodes) < 32 {
		return (TeamDeathmatch{}).ChooseSpawn(h, r, p)
	}
	// Evaluate both map team spawns and a strided sample of nav nodes so spawn
	// selection stays O(60) while covering every flank around the active hill.
	candidates := make([]Spawn, 0, 72)
	for _, s := range h.mapSpawns(r) {
		if s.Team == p.Team {
			candidates = append(candidates, s)
		}
	}
	stride := max(1, len(world.Nodes)/56)
	for i := int((uint64(h.TickID) + uint64(p.ID)) % uint64(stride)); i < len(world.Nodes); i += stride {
		pos := world.Nodes[i].Vec()
		distHill := math.Hypot(pos.X-hill.Pos.X, pos.Z-hill.Pos.Z)
		if distHill < 16 || distHill > 58 {
			continue
		}
		if world.blocked(pos.Add(Vec{0, .02, 0}), 1.8) {
			continue
		}
		// Face smoothly toward the active hill!
		yaw := math.Atan2(-(hill.Pos.X - pos.X), -(hill.Pos.Z - pos.Z))
		if r.Map.ID == "nuketown" && !nuketownSpawnLane(world, pos, yaw) {
			continue
		}
		candidates = append(candidates, Spawn{Pos: pos, Yaw: yaw, Team: p.Team})
	}
	if len(candidates) == 0 {
		return (TeamDeathmatch{}).ChooseSpawn(h, r, p)
	}
	best, bestScore := candidates[0], -1e9
	for i, cand := range candidates {
		if world.blocked(cand.Pos.Add(Vec{0, .02, 0}), 1.8) {
			continue
		}
		distHill := math.Hypot(cand.Pos.X-hill.Pos.X, cand.Pos.Z-hill.Pos.Z)
		// Ideal running distance to hill: ~26m (~3.5s sprint on big maps)
		score := -math.Abs(distHill-26.0) * 1.15
		if distHill < 14 {
			score -= 60
		}
		minEnemy := 100.0
		allyNear := 0.0
		occupied := false
		enemyVisible := false
		for _, other := range r.Players {
			if other.ID == p.ID || !other.Alive {
				continue
			}
			sep := math.Hypot(other.Motion.Pos.X-cand.Pos.X, other.Motion.Pos.Z-cand.Pos.Z)
			if sep < 1.6 && math.Abs(other.Motion.Pos.Y-cand.Pos.Y) < 2.2 {
				occupied = true
			}
			if other.Team == p.Team {
				if sep >= 4 && sep <= 28 {
					allyNear += 1.0
				}
			} else {
				if sep < minEnemy {
					minEnemy = sep
				}
				if sep < 42 && world.visible(other.Motion.Pos.Add(Vec{0, 1.5, 0}), cand.Pos.Add(Vec{0, 1.5, 0})) {
					enemyVisible = true
				}
			}
		}
		if occupied {
			score -= 120
		}
		if enemyVisible {
			score -= 85
		}
		if minEnemy < 16 {
			score -= (16 - minEnemy) * 6.0
		} else {
			score += math.Min(minEnemy, 45) * 0.55
		}
		score += math.Min(allyNear, 3) * 4.5
		score += float64((int(h.TickID)+int(p.ID)*3+i)%11) * 0.12
		if score > bestScore {
			best, bestScore = cand, score
		}
	}
	return best, bestScore > -1e8
}

func (*hardpoint) Active(r *Room) bool { return r.Phase == "live" }

func (hp *hardpoint) onDeploymentReady(elapsed float64) {
	hp.hillEndsAt += elapsed
}

func (hp *hardpoint) OnRoundStart(h *Hub, r *Room) {
	hp.hills = hardpointHillsForMap(*r.Map)
	hp.hillIndex = 0
	hp.hillEndsAt = h.Now + hardpointHillDuration
	hp.owner = -1
	hp.contested = false
	hp.counts = [2]int{}
	hp.scoreAcc = [2]float64{}
	hp.lastTick = h.Now
	hp.syncAt = 0
	hp.now = h.Now
}

func (hp *hardpoint) Tick(h *Hub, r *Room) {
	hp.now = h.Now
	if r.Phase != "live" {
		hp.lastTick = h.Now
		return
	}
	hp.ensureHills(r)
	if len(hp.hills) == 0 {
		return
	}
	dt := h.Now - hp.lastTick
	if dt < 0 || dt > 1 {
		dt = 1.0 / TickRate
	}
	hp.lastTick = h.Now

	dirty := false
	// Rotate hill every 60 seconds
	if h.Now >= hp.hillEndsAt {
		hp.hillIndex = (hp.hillIndex + 1) % len(hp.hills)
		hp.hillEndsAt = h.Now + hardpointHillDuration
		hp.scoreAcc = [2]float64{}
		dirty = true
	}

	hill := hp.hills[hp.hillIndex]
	var counts [2]int
	for _, p := range r.Players {
		if !p.Alive || p.Team < 0 || p.Team > 1 {
			continue
		}
		if insideHill(p.Motion.Pos, hill) {
			counts[p.Team]++
		}
	}
	owner := -1
	contested := false
	if counts[0] > 0 && counts[1] > 0 {
		contested = true
	} else if counts[0] > 0 {
		owner = 0
	} else if counts[1] > 0 {
		owner = 1
	}

	if owner != hp.owner || contested != hp.contested || counts != hp.counts {
		hp.owner, hp.contested, hp.counts = owner, contested, counts
		dirty = true
	}

	// Accumulate 1 point per second for the controlling uncontested team
	if owner >= 0 && !contested {
		hp.scoreAcc[owner] += dt
		if hp.scoreAcc[owner] >= 1.0 {
			gained := int(hp.scoreAcc[owner])
			hp.scoreAcc[owner] -= float64(gained)
			r.Scores[owner] += gained
			// Reward objective score to players actively holding the hill
			for _, p := range r.Players {
				if p.Alive && p.Team == owner && insideHill(p.Motion.Pos, hill) {
					p.Score += 15 * gained
				}
			}
			dirty = true
		}
	}

	if dirty || h.Now >= hp.syncAt {
		hp.syncAt = h.Now + 1.0
		h.broadcastRoom(r)
	}
}

func (*hardpoint) HandleCommand(*Hub, *Room, *Player, Command) bool { return false }

func (*hardpoint) RespawnDelay(*Hub, *Room, *Player) (float64, bool) { return 3.0, true }

func (hp *hardpoint) OnElimination(h *Hub, r *Room, victim, killer *Player, _ bool, _ string) {
	// Team score comes from Hardpoint hill control; kills grant personal objective bonuses.
	if killer == nil {
		return
	}
	if hill, ok := hp.activeHill(r); ok {
		if insideHill(killer.Motion.Pos, hill) || (victim != nil && insideHill(victim.Motion.Pos, hill)) {
			killer.Score += 50
		}
	}
}

func (*hardpoint) ShouldEnd(r *Room) bool {
	return r.Scores[0] >= r.ScoreLimit || r.Scores[1] >= r.ScoreLimit
}

func (*hardpoint) Outcome(r *Room) ModeOutcome {
	winner := -1
	if r.Scores[0] > r.Scores[1] {
		winner = 0
	} else if r.Scores[1] > r.Scores[0] {
		winner = 1
	}
	return ModeOutcome{WinnerTeam: winner}
}

func (hp *hardpoint) Snapshot(r *Room) Event {
	hill, ok := hp.activeHill(r)
	if !ok {
		return nil
	}
	rem := math.Max(0, hp.hillEndsAt-hp.now)
	if r.Phase != "live" {
		rem = hardpointHillDuration
	}
	state := Event{
		"hillIndex":  hp.hillIndex,
		"hillCount":  len(hp.hills),
		"hillName":   hill.Name,
		"hillPos":    hill.Pos,
		"hillRadius": hill.Radius,
		"remaining":  math.Round(rem*10) / 10,
		"owner":      hp.owner,
		"contested":  hp.contested,
		"counts":     hp.counts,
		"nextReady":  r.Phase == "live" && rem <= hardpointPreviewWindow,
	}
	if next, nextIdx, hasNext := hp.nextHill(r); hasNext {
		state["nextIndex"] = nextIdx
		state["nextName"] = next.Name
		state["nextPos"] = next.Pos
	}
	return state
}

// Objective routing for bots: rush & hold the active hill with perimeter spread,
// and early-rotate 1-2 anchor bots to the next hill during the final 10 seconds.
func (hp *hardpoint) botObjective(r *Room, p *Player) Vec {
	hill, ok := hp.activeHill(r)
	if !ok {
		return p.Motion.Pos
	}
	rem := hp.hillEndsAt - hp.now
	target := hill
	// Early-rotate anchor bots (p.ID % 3 == 0) in final 10 seconds
	if rem <= hardpointPreviewWindow && p.ID%3 == 0 {
		if next, _, hasNext := hp.nextHill(r); hasNext {
			target = next
		}
	}
	angle := float64((p.ID*53)%360) * math.Pi / 180.0
	spread := math.Min(target.Radius*0.55, 2.8)
	// Let 2 bots per team guard near perimeter while others hold inside core
	if p.ID%5 == 0 {
		spread = target.Radius * 0.85
	}
	return Vec{
		X: target.Pos.X + math.Cos(angle)*spread,
		Y: target.Pos.Y,
		Z: target.Pos.Z + math.Sin(angle)*spread,
	}
}
