package game

import (
	"errors"
	"math"
)

const defusalRoundLimit = 6

type defusal struct {
	carrier, mvp, clutchWinner       uint32
	clutch                           [2]uint32
	dropped                          bool
	lastGround                       Vec
	startScores                      map[uint32]int
	planted, resolved, matchFinished bool
	site, action, label              string
	bombAt, actionAt, syncAt, now    float64
	actionPlayer                     uint32
	actionStart, bombPos             Vec
	matchRound                       int
	matchStartRound                  uint64
}

func (*defusal) Info() ModeInfo {
	return ModeInfo{ID: "defusal", Name: "爆破模式", ClientAdapter: "defusal"}
}
func (*defusal) Rules() ModeRules {
	return ModeRules{Capacity: 10, TeamCount: 2, TeamSize: 5, TimeLimit: 90, ScoreLimit: defusalRoundLimit, BotFill: true}
}
func (*defusal) ValidateMap(m MapDefinition) error {
	if m.World == nil || len(m.Sites["A"]) == 0 || len(m.Sites["B"]) == 0 || len(m.Anchors["A"]) == 0 || len(m.Anchors["B"]) == 0 {
		return errors.New("爆破模式需要双方出生点与 A、B 包区")
	}
	for _, site := range []string{"A", "B"} {
		if len(m.Sites[site]) > 8 {
			return errors.New("包区数量超过预算")
		}
		for _, hull := range m.Sites[site] {
			if len(hull) < 3 || len(hull) > 32 {
				return errors.New("包区凸体无效")
			}
			for _, plane := range hull {
				for _, value := range plane {
					if !finite(value) {
						return errors.New("包区平面必须为有限数")
					}
				}
				if plane[0]*plane[0]+plane[1]*plane[1]+plane[2]*plane[2] < 1e-9 || plane[3] > plane[4] {
					return errors.New("包区平面无效")
				}
			}
		}
		if siteAt(&m, m.Anchors[site][0]) != site {
			return errors.New("包点锚点必须位于对应安放区内")
		}
	}
	spawns := [2]int{}
	for _, p := range m.Spawns {
		if p.Team >= 0 && p.Team < 2 {
			spawns[p.Team]++
		}
	}
	if spawns[0] < 5 || spawns[1] < 5 {
		return errors.New("爆破模式需要每方至少五个出生位")
	}
	return nil
}
func (d *defusal) AssignTeam(counts []int) int {
	if len(counts) < 2 || counts[0] <= counts[1] {
		return 0
	}
	return 1
}
func (*defusal) Friendly(a, b *Player) bool { return a.Team == b.Team }
func (d *defusal) ChooseSpawn(h *Hub, r *Room, p *Player) (Spawn, bool) {
	return (TeamDeathmatch{}).ChooseSpawn(h, r, p)
}
func (*defusal) Active(r *Room) bool { return r.Phase == "live" }
func (d *defusal) OnRoundStart(h *Hub, r *Room) {
	if d.matchRound == 0 || d.matchFinished {
		d.matchStartRound = r.Round
	}
	if d.matchFinished {
		d.matchRound = 0
	}
	d.matchRound++
	d.issue(r)
	d.now, d.matchFinished = h.Now, false
	d.planted, d.resolved = false, false
	d.site, d.action, d.label = "", "", ""
	d.bombAt, d.actionAt, d.actionPlayer = 0, 0, 0
	d.bombPos = Vec{}
}
func (d *defusal) Tick(h *Hub, r *Room) {
	d.now = h.Now
	if r.Phase == "over" {
		if !d.matchFinished && h.Now >= r.EndAt {
			if d.matchRound%3 == 0 {
				r.Scores[0], r.Scores[1] = r.Scores[1], r.Scores[0]
				for _, p := range r.Players {
					p.Team = 1 - p.Team
				}
				h.broadcast(r, Event{"type": "defusal-halftime", "round": r.Round})
			}
			h.startRound(r)
			h.broadcastRoom(r)
		}
		return
	}
	if r.Phase != "live" || d.resolved {
		return
	}
	d.updateCarrier(h, r)
	if !d.planted && h.Now >= r.EndAt && (d.action != "plant" || d.actionAt > r.EndAt) {
		d.resolve(h, r, 1, "时间耗尽")
		return
	}
	if d.planted && h.Now >= d.bombAt && (d.action != "defuse" || d.actionAt >= d.bombAt) {
		d.resolve(h, r, 0, "C4 引爆")
		return
	}
	if d.action != "" {
		p := r.Players[d.actionPlayer]
		valid := p != nil && p.Alive && (p.Bot || p.Peer != nil) && p.Motion.Ground
		if valid {
			delta := p.Motion.Pos.Sub(d.actionStart)
			valid = delta.Dot(delta) < .16*.16
		}
		if valid && d.action == "plant" {
			valid = !d.planted && p.ID == d.carrier && siteAt(r.Map, p.Motion.Pos) == d.site
		}
		if valid && d.action == "defuse" {
			valid = d.canDefuse(h, r, p)
		}
		if !valid {
			d.action, d.actionPlayer = "", 0
			if !d.planted {
				d.site = ""
			}
			h.broadcastRoom(r)
		} else if h.Now >= d.actionAt {
			if d.action == "plant" {
				d.planted, d.bombAt = true, h.Now+40
				d.carrier = 0
				p.Score += 100
				d.bombPos = p.Motion.Pos
				r.EndAt = d.bombAt
				d.site = siteAt(r.Map, p.Motion.Pos)
				h.broadcast(r, Event{"type": "defusal-planted", "site": d.site})
			} else {
				p.Score += 150
				d.resolve(h, r, 1, "C4 已拆除")
				return
			}
			d.action, d.actionPlayer = "", 0
			h.broadcastRoom(r)
		}
	}
	if !d.planted && h.Now >= r.EndAt {
		d.resolve(h, r, 1, "时间耗尽")
		return
	}
	var alive [2]int
	var last [2]uint32
	for _, p := range r.Players {
		if p.Alive && p.Team >= 0 && p.Team < 2 {
			alive[p.Team]++
			last[p.Team] = p.ID
		}
	}
	for team, n := range alive {
		if n == 1 && alive[1-team] >= 2 && d.clutch[team] == 0 {
			d.clutch[team] = last[team]
		}
	}
	if alive[0] == 0 && !d.planted {
		d.resolve(h, r, 1, "进攻方全灭")
		return
	}
	if alive[1] == 0 {
		d.resolve(h, r, 0, "防守方全灭")
		return
	}
	if int(h.Now) != int(d.syncAt) {
		d.syncAt = h.Now
		if d.planted || d.action != "" {
			h.broadcastRoom(r)
		}
	}
}
func siteAt(m *MapDefinition, p Vec) string {
	if m == nil {
		return ""
	}
	for _, name := range []string{"A", "B"} {
		for _, hull := range m.Sites[name] {
			inside := true
			for _, plane := range hull {
				value := plane[0]*p.X + plane[1]*p.Y + plane[2]*p.Z
				if value < plane[3]-.01 || value > plane[4]+.01 {
					inside = false
					break
				}
			}
			if inside {
				return name
			}
		}
	}
	return ""
}
func (d *defusal) HandleCommand(h *Hub, r *Room, p *Player, c Command) bool {
	if c.Type != "defusal-interact" {
		return false
	}
	if !p.Alive || !p.Motion.Ground || r.Phase != "live" || d.resolved {
		return true
	}
	if d.action != "" && d.actionPlayer == p.ID {
		d.action, d.actionPlayer = "", 0
		if !d.planted {
			d.site = ""
		}
		h.broadcastRoom(r)
		return true
	}
	if d.action != "" || p.pendingShot != nil || p.ReloadAt > 0 || p.Motion.Sliding {
		return true
	}
	if p.Team == 0 && !d.planted && d.carrier == p.ID {
		if site := siteAt(r.Map, p.Motion.Pos); site != "" {
			d.site, d.action, d.actionPlayer = site, "plant", p.ID
			d.actionStart, d.actionAt = p.Motion.Pos, h.Now+3.2
			h.broadcastRoom(r)
		}
		return true
	}
	if d.canDefuse(h, r, p) {
		d.action, d.actionPlayer = "defuse", p.ID
		d.actionStart, d.actionAt = p.Motion.Pos, h.Now+5
		h.broadcastRoom(r)
	}
	return true
}
func (d *defusal) canDefuse(h *Hub, r *Room, p *Player) bool {
	delta := p.Motion.Pos.Sub(d.bombPos)
	return p.Team == 1 && d.planted && delta.Dot(delta) <= 1.8*1.8 &&
		h.world(r).visible(p.Motion.Pos.Add(Vec{Y: .48}), d.bombPos.Add(Vec{Y: .14}))
}

func (d *defusal) botObjective(r *Room, p *Player) Vec {
	if d.planted {
		return d.bombPos
	}
	if p.Team == 0 && d.dropped {
		return d.bombPos
	}
	// Attack together. Follow the human carrier's choice once they approach a site.
	if p.Team == 0 {
		if carrier := r.Players[d.carrier]; carrier != nil && !carrier.Bot {
			a, b := r.Map.Anchors["A"][0], r.Map.Anchors["B"][0]
			da, db := carrier.Motion.Pos.Sub(a), carrier.Motion.Pos.Sub(b)
			if da.Dot(da) < 18*18 || db.Dot(db) < 18*18 {
				if da.Dot(da) < db.Dot(db) {
					return a
				}
				return b
			}
		}
	}
	site := "A"
	if p.Team == 1 && (uint64(p.ID)+r.Round)%2 == 0 || p.Team == 0 && d.matchRound%2 == 0 {
		site = "B"
	}
	return r.Map.Anchors[site][0]
}

func (d *defusal) botInteract(h *Hub, r *Room, p *Player) bool {
	if d.actionPlayer == p.ID {
		return true
	}
	if !p.Motion.Ground || d.action != "" || math.Hypot(p.Motion.Vel.X, p.Motion.Vel.Z) > .35 || h.Now-p.LastShotAt < 1 {
		return false
	}
	if d.canDefuse(h, r, p) || p.Team == 0 && d.carrier == p.ID && !d.planted && siteAt(r.Map, p.Motion.Pos) != "" {
		d.HandleCommand(h, r, p, Command{Type: "defusal-interact"})
		return d.actionPlayer == p.ID
	}
	return false
}
func (d *defusal) resolve(h *Hub, r *Room, winner int, label string) {
	if d.resolved {
		return
	}
	d.resolved, d.label = true, label
	d.award(r, winner)
	d.action, d.actionPlayer = "", 0
	r.Scores[winner]++
	r.Winner = winner
	r.Phase, r.EndAt = "over", h.Now+4
	if r.Scores[winner] >= defusalRoundLimit {
		d.matchFinished = true
		h.end(r)
		return
	}
	h.broadcastRoom(r)
}
func (*defusal) RespawnDelay(*Hub, *Room, *Player) (float64, bool) { return 0, false }
func (*defusal) ShouldEnd(*Room) bool                              { return false }
func (d *defusal) Outcome(r *Room) ModeOutcome {
	if r.Scores[0] == r.Scores[1] {
		return ModeOutcome{WinnerTeam: -1, Label: "平局"}
	}
	winner := 0
	if r.Scores[1] > r.Scores[0] {
		winner = 1
	}
	return ModeOutcome{WinnerTeam: winner, Label: d.label}
}
func (d *defusal) Snapshot(r *Room) Event {
	state := Event{"attackingTeam": 0, "planted": d.planted, "round": d.matchRound,
		"sideSwap":      d.matchRound > 0 && d.matchRound%3 == 0 && !d.matchFinished,
		"matchFinished": d.matchFinished, "lastLabel": d.label, "mvp": d.mvp, "clutch": d.clutchWinner}
	if d.planted {
		state["bombPos"], state["site"], state["bombRemaining"] = d.bombPos, d.site, math.Max(0, d.bombAt-d.now)
	}
	return state
}

func inDefusal(room *Room) bool {
	_, ok := room.Mode.(*defusal)
	return ok
}

func dMatchFinished(mode ModeRuntime) bool {
	d, ok := mode.(*defusal)
	return ok && d.matchFinished && d.resolved
}

// Cumulative defusal stats share one growth ledger across its sub-rounds.
func progressionRound(r *Room) uint64 {
	if d, ok := r.Mode.(*defusal); ok {
		return d.matchStartRound
	}
	return r.Round
}

func defusalRegistration() ModeRegistration {
	return ModeRegistration{Info: (&defusal{}).Info(), New: func() ModeRuntime { return &defusal{} }}
}
