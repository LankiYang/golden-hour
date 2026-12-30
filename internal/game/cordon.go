package game

import (
	"encoding/json"
	"errors"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
)

const (
	cordonReserveStart = 90
	cordonReserveMax   = 150
	cordonAmmoBox      = 30
)

// Test a swept footprint against rotated barriers, including thin corners between samples.
func cordonWalkable(w *World, a, b Vec) bool {
	d := b.Sub(a)
	radius := .46 + .5*math.Max(math.Abs(d.X), math.Abs(d.Z))
	clear := true
	w.each((a.X+b.X)*.5, (a.Z+b.Z)*.5, radius, func(box Collider) {
		if !clear || box.NoMove || w.standTread(box) || box.Max[1] <= .02 || box.Min[1] >= math.Max(a.Y, b.Y)+1.876 {
			return
		}
		if w.Bounds.MaxX > 30 && box.Max[1] == .15 && box.Min[0] == -21 && box.Max[0] == 9 {
			return
		}
		for _, axis := range [2]int{0, 2} {
			box.Min[axis] -= .319
			box.Max[axis] += .319
		}
		box.Min[1] -= 1.876
		box.Max[1] -= .02
		if rayCollider(a, d, box, 1) >= 0 {
			clear = false
		}
	})
	// The enclosing boxes of the bleachers overlap. Check successive
	// support heights so shortcuts cannot climb over the side or rear.
	if clear && len(w.stands) > 0 && math.Min(a.X, b.X) < w.stands[0].Max[0]+.32 {
		last := cordonGround(w, a)
		steps := max(1, int(math.Ceil(flatDistance(a, b)/.25)))
		for i := 1; i <= steps; i++ {
			p := cordonGround(w, a.Add(d.Mul(float64(i)/float64(steps))))
			if math.Abs(p.Y-last.Y) > .42 || w.blocked(p.Add(Vec{Y: .018}), 1.86) {
				return false
			}
			last = p
		}
	}
	return clear
}

type cordonPickup struct {
	Position [3]float64 `json:"pos"`
	Kind     string     `json:"kind"`
}

type cordonState struct {
	poses           *cordonPoses
	relay           bool
	zone            relayState
	flight, pending *cordonFlight
	supplies        []cordonPickup
	nextSpawn       float64
	scanUntil       float64
	killsSinceAmmo  int
}

func loadCordon(root string) ([]MapDefinition, ModeRegistration, error) {
	return loadCordonMaps(root, false)
}

// NewFieldHub registers only the approved cooperative map. Never enumerate
// the development catalog here, even if it exists on the host.
func NewFieldHub(root string) (*Hub, error) {
	maps, mode, err := loadCordonMaps(root, true)
	if err != nil {
		return nil, err
	}
	catalog, err := bundledCatalog(nil, maps, cordonModes(mode))
	if err != nil {
		return nil, err
	}
	return NewHubWithCatalog(catalog)
}

func cordonModes(mode ModeRegistration) []ModeRegistration {
	relay := func() ModeRuntime { z := mode.New().(*zombieCoop); z.cordon.relay = true; return z }
	return []ModeRegistration{mode, {Info: relay().Info(), New: relay}}
}

func loadCordonMaps(root string, fieldOnly bool) ([]MapDefinition, ModeRegistration, error) {
	files := assetFS{os.DirFS(filepath.Join(root, ".local", "cordon", "assets"))}
	return loadCordonAssets(files, assetFS{os.DirFS(root)}, fieldOnly)
}

func loadCordonAssets(files, rulesFS AssetReader, fieldOnly bool) ([]MapDefinition, ModeRegistration, error) {
	var maps []MapDefinition
	var err error
	if fieldOnly {
		maps, _, _, err = loadRegisteredMaps(files, mapRegistry{DefaultMap: "cordon-field", DefaultMode: "cordon", Maps: []mapRef{{ID: "cordon-field", Version: "1"}}})
	} else {
		maps, _, _, err = loadMapBundles(files)
	}
	if err != nil {
		return nil, ModeRegistration{}, err
	}
	data, err := rulesFS.ReadFile("docs/design/grayharbor/balance.json")
	if err != nil {
		return nil, ModeRegistration{}, err
	}
	for _, m := range maps {
		prepareCordonRoutes(m.World, m.ID)
	}
	var rules coopBalance
	if err = json.Unmarshal(data, &rules); err != nil {
		return nil, ModeRegistration{}, err
	}
	if err = rules.validate(); err != nil {
		return nil, ModeRegistration{}, err
	}
	rules.Rewards.KillPoints = map[string]int{"walker": 100, "runner": 150, "brute": 300}
	for i, name := range zombieKinds {
		enemy := rules.Combat.Enemies[name]
		enemy.HP = [3]float64{125, 85, 360}[i]
		enemy.SpeedMPS = [3]float64{1.65, 3.8, 1.28}[i]
		enemy.Damage = []float64{20, 15, 36}[i]
		rules.Combat.Enemies[name] = enemy
	}
	rules.Timing.SetupSeconds = 1.5
	rules.Combat.PlayerHitGateSeconds = .34
	rules.Timing.MissionDeadlineSeconds = 86400
	poseData, err := rulesFS.ReadFile(".local/cordon/poses.json")
	if err != nil {
		return nil, ModeRegistration{}, err
	}
	poses := new(cordonPoses)
	if err = json.Unmarshal(poseData, poses); err != nil {
		return nil, ModeRegistration{}, err
	}
	for _, kind := range poses {
		for _, sample := range kind {
			if sample[3].Y < .5 {
				return nil, ModeRegistration{}, errors.New("CORDON 骨骼采样缺失")
			}
		}
	}
	factory := func() ModeRuntime { return &zombieCoop{rules: &rules, cordon: &cordonState{poses: poses}} }
	return maps, ModeRegistration{Info: factory().Info(), New: factory}, nil
}

func validateCordon(m MapDefinition) error {
	if (m.ID != "cordon-field" && m.ID != "cordon-halsey") || len(m.World.Nodes) == 0 || len(m.Spawns) < 4 || len(m.Anchors["entries"]) < 4 || len(m.Anchors["supplies"]) < 3 {
		return errors.New("CORDON 需要原图、导航和补给点")
	}
	return nil
}

func (z *zombieCoop) currentStage() coopStage {
	if z.cordon != nil {
		return coopStage{HPScale: math.Min(1.85, 1+.09*float64(z.stage))}
	}
	return z.rules.Stages[z.stage]
}

// Scale the rate of contact separately from health. Keep snapshots within the
// 22-actor budget even for a full squad on the larger pitch.
type cordonWave struct {
	count, active, runners, brutes int
	interval                       float64
}

func (z *zombieCoop) cordonWave(field bool) cordonWave {
	n := z.stage + 1
	extra := max(0, z.seatsAtStart-1)
	count := 14 + 4*z.stage + z.stage*z.stage/5
	active := 8 + 2*z.stage + 3*extra
	interval := .85 - .06*float64(z.stage)
	if field {
		active += 3
		interval -= .10
	}
	if z.cordon.relay {
		count += 3
		active += 2
		interval -= .15
	}
	count = min(110, int(math.Round(float64(count)*(1+.5*float64(extra))*z.difficulty.RosterScale)))
	active = min(22, max(6, int(math.Round(float64(active)*z.difficulty.RosterScale))))
	pace := math.Max(.26, interval/(1+.24*float64(extra))/z.difficulty.RosterScale)
	runners := int(math.Round(float64(count) * math.Min(.45, .20+.045*float64(n-1)) * z.difficulty.RunnerShareScale))
	brutes := 0
	if n >= 2 {
		brutes = max(1, int(math.Round(float64(count)*math.Min(.16, .04*float64(n-1)))))
	}
	return cordonWave{count, active, runners, brutes, pace}
}

func (z *zombieCoop) beginCordon(h *Hub, r *Room) {
	wave := z.cordonWave(r.Map.ID == "cordon-field")
	z.roster = make([]int, wave.count)
	// Spread fast enemies across the wave, including the first group.
	for i := 0; i < wave.runners; i++ {
		z.roster[(1+i*wave.count/wave.runners)%wave.count] = 1
	}
	for i := 0; i < wave.brutes; i++ {
		j := (2*i + 1) * wave.count / (2 * wave.brutes)
		for z.roster[j] != 0 {
			j = (j + 1) % wave.count
		}
		z.roster[j] = 2
	}
	z.cordon.nextSpawn = h.Now + .35
	z.status = "抵御尸潮"
	z.deadline = r.EndAt
	spots := r.Map.Anchors["supplies"]
	ammo, med := 0, 0
	for _, item := range z.cordon.supplies {
		if item.Kind == "ammo" {
			ammo++
		} else {
			med++
		}
	}
	wantAmmo := min(4, 1+z.seatsAtStart+z.stage/2)
	wantMed := 1
	for _, p := range r.Players {
		if p.Peer != nil && p.Alive && p.HP < 60 {
			wantMed = 2
		}
	}
	for _, i := range rand.Perm(len(spots)) {
		if ammo >= wantAmmo && med >= wantMed {
			break
		}
		point := spots[i]
		close := false
		for _, p := range r.Players {
			if p.Alive && flatDistance(point, p.Motion.Pos) < 5 {
				close = true
			}
		}
		for _, item := range z.cordon.supplies {
			if math.Hypot(point.X-item.Position[0], point.Z-item.Position[2]) < 1.2 {
				close = true
			}
		}
		if close {
			continue
		}
		kind := "ammo"
		if ammo >= wantAmmo {
			kind = "med"
			med++
		} else {
			ammo++
		}
		z.cordon.supplies = append(z.cordon.supplies, cordonPickup{[3]float64{point.X, point.Y, point.Z}, kind})

	}
}

func (z *zombieCoop) collectCordon(r *Room) {
	c := z.cordon
	for i := len(c.supplies) - 1; i >= 0; i-- {
		item := c.supplies[i]
		for id, seat := range z.seats {
			p := r.Players[id]
			if p == nil || p.Peer == nil || !p.Alive || flatDistance(p.Motion.Pos, Vec{item.Position[0], item.Position[1], item.Position[2]}) > 1.05 || math.Abs(p.Motion.Pos.Y-item.Position[1]) > 1.5 {
				continue
			}
			if item.Kind == "med" {
				if p.HP >= 100 {
					continue
				}
				p.HP = math.Min(100, p.HP+45)
			} else {
				if p.Reserve[seat.primary] >= cordonReserveMax {
					continue
				}
				p.Reserve[seat.primary] = min(cordonReserveMax, p.Reserve[seat.primary]+cordonAmmoBox)
			}
			p.Score += 25
			c.supplies = append(c.supplies[:i], c.supplies[i+1:]...)
			break
		}
	}
}

func (z *zombieCoop) tickCordon(h *Hub, r *Room) {
	c := z.cordon
	wave := z.cordonWave(r.Map.ID == "cordon-field")
	limit := wave.active
	if h.Now < c.nextSpawn || len(z.actors) >= limit || z.spawnCount >= len(z.roster) {
		return
	}
	entries := r.Map.Anchors["entries"]
	var pos Vec
	best := math.Inf(-1)
	world := h.world(r)
	consider := func(point Vec, fromEdge bool, route float64) {
		distance := math.Inf(1)
		for _, p := range r.Players {
			if p.Alive && p.Peer != nil {
				distance = math.Min(distance, flatDistance(point, p.Motion.Pos))
			}
		}
		if world.blocked(point.Add(Vec{Y: .018}), 1.86) || distance < 8 || !fromEdge && (distance > 19 || route > 24) {
			return
		}
		for _, a := range z.actors {
			if flatDistance(a.pos, point) < 1.6 {
				return
			}
		}
		visible := z.visibleToTeam(world, r, point)
		if visible && !fromEdge {
			return
		}
		quality := rand.Float64()*4 - math.Abs(distance-11)*.7 - 1.2*math.Max(0, route-distance)
		if !visible {
			quality += 5
		}
		if fromEdge {
			quality -= 2
		}
		if quality > best {
			pos, best = point, quality
		}
	}
	for _, point := range entries {
		consider(point, true, 0)
	}
	// Interior flanks must be reachable and hidden from every living player.
	for _, p := range r.Players {
		if !p.Alive || p.Peer == nil {
			continue
		}
		flow := z.flow(world, p)
		if flow == nil || len(flow.queue) == 0 {
			continue
		}
		for range 96 {
			index := flow.queue[rand.IntN(min(len(flow.queue), 1400))]
			consider(world.Nodes[index].Vec(), false, flow.distance[index])
		}
	}
	if math.IsInf(best, -1) {
		return
	}
	kind := z.roster[z.spawnCount]
	z.nextID++
	z.spawnCount++
	hp := math.Round(z.rules.Combat.Enemies[zombieKinds[kind]].HP * z.currentStage().HPScale)
	z.actors = append(z.actors, zombieActor{ID: 0x80000000 | z.nextID, kind: kind, speedScale: .94 + .12*rand.Float64(), node: -1, pos: pos, hp: hp, blockedAt: h.Now})
	interval := wave.interval
	if z.spawnCount <= 3 {
		interval = .18
	}
	if c.relay && c.zone.Status == "上传中" {
		interval *= .72
	}
	c.nextSpawn = h.Now + interval*(.85+.30*rand.Float64())
}

func (z *zombieCoop) cordonKill(seat *coopSeat, actor *zombieActor) {
	if seat.drones < 3 {
		seat.scanProgress++
		if seat.scanProgress == 8 {
			seat.drones++
			seat.scanProgress = 0
		}
	}
	// Count successful drops, not rolls. If a position was occupied, retry on the next kill.
	c := z.cordon
	c.killsSinceAmmo++
	roll := rand.Float64()
	kind := "ammo"
	if c.killsSinceAmmo < max(4, 6-z.stage/2) && actor.kind != 2 {
		if roll >= .15 {
			return
		}
		if roll >= .12 {
			kind = "med"
		}
	}
	before := len(c.supplies)
	c.drop(cordonPickup{[3]float64{actor.pos.X, actor.pos.Y, actor.pos.Z}, kind})
	if kind == "ammo" && len(c.supplies) > before {
		c.killsSinceAmmo = 0
	}
}

func (c *cordonState) drop(item cordonPickup) {
	available := 4
	if item.Kind == "med" {
		available = 3
	}
	for _, other := range c.supplies {
		if other.Kind == item.Kind {
			available--
		}
		if math.Hypot(other.Position[0]-item.Position[0], other.Position[2]-item.Position[2]) < 1.2 {
			return
		}
	}
	if available > 0 {
		c.supplies = append(c.supplies, item)
	}
}

// Give the front rank room to surround the player without pushing through scenery.
func (z *zombieCoop) spaceCordon(w *World) {
	for i := range z.actors {
		a := &z.actors[i]
		for j := 0; j < i; j++ {
			b := &z.actors[j]
			delta := a.pos.Sub(b.pos)
			if math.Abs(delta.Y) > .5 {
				continue
			}
			delta.Y = 0
			d := math.Hypot(delta.X, delta.Z)
			if d >= .62 {
				continue
			}
			if d < .001 {
				d = 1e-3
				delta = Vec{X: d}
			}
			offset := delta.Mul(math.Min(.08, (.62-d)/2) / d)
			if cordonWalkable(w, a.pos, a.pos.Add(offset)) {
				a.pos = cordonGround(w, a.pos.Add(offset))
			}
			if cordonWalkable(w, b.pos, b.pos.Sub(offset)) {
				b.pos = cordonGround(w, b.pos.Sub(offset))
			}
		}
	}
}
