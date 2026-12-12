package game

import "math"

// Filler bots occupy real seats and use native single-player combat profiles
// through server-authoritative physics and hit detection. Disconnected seats
// use AI during the reconnect grace.
type BotState struct {
	Target                                          uint32
	ThinkAt, RouteAt, StuckAt                       float64
	Path                                            []int
	LastPos, LastSeen, Goal                         Vec
	Seed                                            uint32
	Skill, NoiseSeed, Seen, Settle, ErrorX, ErrorY  float64
	AimYaw, AimPitch, Strafe, StrafeAt, CrouchAt    float64
	HeardAt, HuntUntil, NextShotAt, BurstPauseUntil float64
	Burst                                           int
	Crouch                                          bool
	Mode                                            string
}

func humanCount(r *Room) int {
	n := 0
	for _, p := range r.Players {
		if !p.Bot {
			n++
		}
	}
	return n
}

func (h *Hub) fillBots(r *Room) {
	rules := h.mode(r).Rules()
	if humanCount(r) == 0 || !rules.BotFill || rules.TeamCount < 1 || rules.TeamSize < 1 {
		return
	}
	for team := 0; team < rules.TeamCount; team++ {
		n := 0
		for _, p := range r.Players {
			if p.Team == team {
				n++
			}
		}
		for id, p := range r.Players {
			if n <= rules.TeamSize {
				break
			}
			if p.Bot && p.Team == team {
				delete(r.Players, id)
				n--
			}
		}
	}
	for team := 0; team < rules.TeamCount; team++ {
		n := 0
		for _, p := range r.Players {
			if p.Team == team {
				n++
			}
		}
		for n < rules.TeamSize && len(r.Players) < rules.Capacity {
			h.nextID++
			names := []string{"隼", "回声", "夜枭", "北极星", "游隼", "猎风", "霜刃", "黑曜", "赤狐", "微光"}
			name := ""
			for offset := range names {
				candidate := "人机 · " + names[(int(h.nextID)+offset)%len(names)]
				used := false
				for _, q := range r.Players {
					if q.Bot && q.Name == candidate {
						used = true
						break
					}
				}
				if !used {
					name = candidate
					break
				}
			}
			// Keep native rifle, SMG and shotgun coverage while giving one filler
			// seat the RPK's sustained-fire profile.
			botSlot := 0
			for _, q := range r.Players {
				if q.Bot && q.Team == team {
					botSlot++
				}
			}
			p := &Player{ID: h.nextID, Name: name, Team: team, Bot: true, Ready: true, HP: 100, Weapon: [5]int{0, 1, 0, 2, 5}[botSlot%5]}
			r.Players[p.ID] = p
			if r.Phase == "live" || r.Phase == "countdown" {
				// Roster snapshots carry a newly filled bot's complete state. Avoid
				// emitting spawn ahead of the room update during a live join.
				if !inDefusal(r) {
					h.spawnState(r, p)
				} else {
					p.HP = 0
				}
			}
			n++
		}
	}
}

func (a *BotState) random() float64 {
	a.Seed ^= a.Seed << 13
	a.Seed ^= a.Seed >> 17
	a.Seed ^= a.Seed << 5
	return float64(a.Seed) / float64(math.MaxUint32)
}

func (w *World) visible(from, to Vec) bool {
	d := to.Sub(from)
	length := math.Sqrt(d.Dot(d))
	return length < .01 || w.Ray(from, d.Mul(1/length), length) >= length-.05
}

func (w *World) nearestNode(pos Vec) int {
	best, distance := -1, math.MaxFloat64
	for i, n := range w.Nodes {
		d := n.Vec().Sub(pos)
		cost := d.Dot(d)
		if cost < distance && math.Abs(d.Y) < 1.2 && w.visible(pos.Add(Vec{0, .8, 0}), n.Vec().Add(Vec{0, .8, 0})) {
			best, distance = i, cost
		}
	}
	return best
}

// Dijkstra visits only the next closest node. Scratch space is bounded by the
// navigation graph and reused under the Hub lock, including across rooms.
// Equal distances still visit the lowest node index, as in the original scan.
func (w *World) route(from, to Vec) []int {
	start, goal := w.nearestNode(from), w.nearestNode(to)
	if start < 0 || goal < 0 {
		return nil
	}
	s := &w.routes
	s.reset(len(w.Nodes))
	s.dist[start] = 0
	s.offer(start)
	for len(s.heap) > 0 {
		u := s.pop()
		if u == goal {
			break
		}
		for _, v := range w.Nodes[u].Links {
			if v < 0 || v >= len(w.Nodes) {
				continue
			}
			d := w.Nodes[u].Vec().Sub(w.Nodes[v].Vec())
			cost := s.dist[u] + math.Sqrt(d.Dot(d))
			if cost < s.dist[v] {
				s.dist[v], s.prev[v] = cost, u
				s.offer(v)
			}
		}
	}
	if start != goal && s.prev[goal] < 0 {
		return nil
	}
	n := 1
	for v := goal; v != start; v = s.prev[v] {
		n++
	}
	path := make([]int, n)
	for v, i := goal, n-1; i >= 0; v, i = s.prev[v], i-1 {
		path[i] = v
	}
	return path
}

func botHeight(p *Player) float64 {
	if p.Motion.Sliding {
		return .95
	}
	if p.Motion.Crouch {
		return 1.2
	}
	return 1.8
}
func botEye(p *Player) Vec {
	y := 1.6
	if p.Motion.Sliding {
		y = .72
	} else if p.Motion.Crouch {
		y = 1.05
	}
	return p.Motion.Pos.Add(Vec{0, y, 0})
}
func angleDelta(from, to float64) float64 {
	d := math.Mod(to-from, 2*math.Pi)
	if d > math.Pi {
		d -= 2 * math.Pi
	} else if d < -math.Pi {
		d += 2 * math.Pi
	}
	return d
}
func turnAngle(from, to, rate float64) float64 {
	return from + angleDelta(from, to)*(1-math.Exp(-rate*Step))
}

// _perceive from the native i7: vision cone, audible threats, two visibility
// samples, target preference, and fresh reaction/aim error after reacquisition.
func (h *Hub) botPerceive(r *Room, p *Player) {
	a, eye := p.AI, botEye(p)
	best, cost := uint32(0), math.MaxFloat64
	for _, q := range r.Players {
		if q == p || h.mode(r).Friendly(p, q) || !q.Alive || (q.Bot && h.Now-q.SpawnAt < 1.2) {
			continue
		}
		d := q.Motion.Pos.Sub(p.Motion.Pos)
		distance := math.Hypot(d.X, d.Z)
		if distance > 60 || math.Abs(d.Y) > 9 {
			continue
		}
		heard := h.Now-q.LastShotAt < .6 && distance < 34 || !q.Bot && q.Input.Buttons&ButtonSprint != 0 && distance < 9
		forward := (-d.X*math.Sin(a.AimYaw) - d.Z*math.Cos(a.AimYaw)) / math.Max(distance, 1e-9)
		if forward < .25 && distance > 3.5 && !heard && q.ID != a.Target {
			continue
		}
		height := botHeight(q)
		chest := 1.25
		if height <= 1.3 {
			chest = height * .6
		}
		world := h.world(r)
		if !world.visible(eye, q.Motion.Pos.Add(Vec{0, chest, 0})) && !world.visible(eye, q.Motion.Pos.Add(Vec{0, height - .12, 0})) {
			continue
		}
		score := distance
		if q.ID == a.Target {
			score -= 6
		}
		if heard {
			score -= 4
		}
		if score < cost || score == cost && (best == 0 || q.ID < best) {
			best, cost = q.ID, score
		}
	}
	if best != 0 {
		if a.Target != best {
			a.Seen, a.Settle = 0, 0
			a.ErrorX, a.ErrorY = (a.random()*2-1)*1.6, (a.random()*2-1)*1.6
		}
		a.Target, a.LastSeen, a.Mode = best, r.Players[best].Motion.Pos, "engage"
	} else if a.Target != 0 {
		a.Target, a.Mode, a.HuntUntil, a.RouteAt = 0, "hunt", h.Now+4+a.random()*3, 0
		a.Seen, a.Settle = 0, 0
		a.Goal = a.LastSeen
	}
}

// Native update's aiming block. Keep its equations intact; the test fixture
// executes the original JavaScript block and compares each 60 Hz Go step.
func (h *Hub) botAim(p, target *Player, difficulty botDifficulty) bool {
	a := p.AI
	a.Seen += Step
	a.Settle = math.Min(1, a.Settle+Step*.9)
	height := botHeight(target)
	aimHeight := 1.28
	if height <= 1.3 {
		aimHeight = height * .62
	}
	d := target.Motion.Pos.Add(Vec{0, aimHeight, 0}).Sub(botEye(p))
	distance := math.Sqrt(d.Dot(d))
	speed := math.Hypot(target.Motion.Vel.X, target.Motion.Vel.Z)
	air := 1.0
	if !target.Bot && !target.Motion.Ground {
		air = 1.8
	}
	errorScale := difficulty.Aim / a.Skill * (.45 + .9*(1-a.Settle)) * (1 + speed*.16) * air
	phase := h.Now*1.7 + a.NoiseSeed*9
	errorYaw := (a.ErrorX*(1-a.Settle*.7) + math.Sin(phase)*.5 + math.Sin(phase*2.3)*.3) * .022 * errorScale
	errorPitch := (a.ErrorY*(1-a.Settle*.7) + math.Cos(phase*1.3)*.5) * .016 * errorScale
	wantYaw := math.Atan2(-d.X, -d.Z) + errorYaw
	wantPitch := math.Atan2(d.Y, math.Hypot(d.X, d.Z)) + errorPitch
	rate := 9.5 / (1 + difficulty.Aim*.5)
	a.AimYaw = turnAngle(a.AimYaw, wantYaw, rate)
	a.AimPitch += (wantPitch - a.AimPitch) * (1 - math.Exp(-rate*Step))
	p.Yaw = turnAngle(p.Yaw, a.AimYaw, 10)
	p.Pitch = a.AimPitch
	alignment := math.Abs(angleDelta(a.AimYaw, wantYaw)) + math.Abs(a.AimPitch-wantPitch)
	reaction := difficulty.React / a.Skill
	if h.Now-a.HeardAt < 2 {
		reaction *= .6
	}
	return a.Seen > reaction && alignment < .09+2.2/(distance+3)*.05 && p.ReloadAt <= 0 && distance < 55
}

func (h *Hub) botReload(r *Room, p *Player) {
	if p.ReloadAt > 0 {
		return
	}
	w := p.botWeapon()
	duration := 2.2
	if w.ID == "shotgun" {
		duration = 2.6
	} else if w.ID == "m200" {
		duration = p.weapon(p.Weapon).Reload
	} else if w.ID == "rpk" {
		duration = p.weapon(p.Weapon).Reload
	}
	p.Reserve[p.Weapon] = max(p.Reserve[p.Weapon], w.Mag)
	p.ReloadAt, p.FireAt = h.Now+duration, h.Now+duration
	p.AI.Burst = 0
	h.broadcast(r, Event{"type": "reload", "id": p.ID, "duration": duration})
}

func (h *Hub) botFire(r *Room, p *Player, difficulty botDifficulty) {
	a, w := p.AI, p.botWeapon()
	if p.Ammo[p.Weapon] <= 0 {
		h.botReload(r, p)
		return
	}
	if a.Burst <= 0 && h.Now >= a.BurstPauseUntil {
		a.Burst = 1
		if w.Auto {
			a.Burst = int(math.Floor((3+a.random()*5)*difficulty.Burst + .5))
		}
	}
	if a.Burst <= 0 || h.Now+1e-6 < a.NextShotAt || h.Now+1e-6 < p.FireAt || p.ReloadAt > 0 {
		return
	}
	spread := .9 + difficulty.Aim*.9
	if w.Pellets > 1 {
		spread = w.Hip[0]
	}
	spread *= 1.25 - a.Settle*.5
	weapon := Weapons[p.Weapon]
	weapon.Damage, weapon.Head, weapon.Range = w.Damage[0], w.Head, 140
	if w.ID == "m200" || w.ID == "rpk" {
		weapon.Range = w.Range[1]
	}
	weapon.Interval, weapon.Pellets = 60/w.RPM, w.Pellets
	before := p.Ammo[p.Weapon]
	h.shootWithRules(r, p, Command{Tick: h.TickID, Yaw: a.AimYaw, Pitch: a.AimPitch}, weapon, &w, spread*math.Pi/180, difficulty.Damage)
	if p.Ammo[p.Weapon] == before {
		return
	}
	a.Burst--
	interval := 60 / w.RPM
	if !w.Auto {
		interval *= 1.3 + a.random()*.9
	}
	a.NextShotAt, p.FireAt = h.Now+interval, h.Now+interval
	if a.Burst <= 0 {
		a.BurstPauseUntil = h.Now + (.25+a.random()*.45)/difficulty.Burst
	}
}

func (h *Hub) botPickGoal(r *Room, p *Player) {
	if d, ok := r.Mode.(*defusal); ok {
		goal := d.botObjective(r, p)
		if delta := goal.Sub(p.AI.Goal); delta.Dot(delta) > .01 {
			p.AI.Goal, p.AI.RouteAt = goal, 0
		}
		return
	}
	if hp, ok := r.Mode.(*hardpoint); ok {
		goal := hp.botObjective(r, p)
		if delta := goal.Sub(p.AI.Goal); delta.Dot(delta) > 1.0 {
			p.AI.Goal, p.AI.RouteAt = goal, 0
		}
		return
	}
	a := p.AI
	var nearest *Player
	distance := math.MaxFloat64
	for _, q := range r.Players {
		if h.mode(r).Friendly(p, q) || !q.Alive {
			continue
		}
		d := q.Motion.Pos.Sub(p.Motion.Pos)
		if v := d.Dot(d); v < distance {
			nearest, distance = q, v
		}
	}
	if nearest != nil && a.random() < .72 {
		a.Goal = nearest.Motion.Pos.Add(Vec{a.random()*18 - 9, 0, a.random()*18 - 9})
	} else if world := h.world(r); len(world.Nodes) > 0 {
		a.Goal = world.Nodes[int(a.random()*float64(len(world.Nodes)))%len(world.Nodes)].Vec()
	} else {
		a.Goal = p.Motion.Pos
	}
	a.RouteAt = 0
}

func (h *Hub) botInput(r *Room, p *Player) {
	if p.AI == nil {
		a := &BotState{Seed: p.ID*747796405 + 2891336453, LastPos: p.Motion.Pos, StuckAt: h.Now,
			AimYaw: p.Yaw, AimPitch: p.Pitch, NoiseSeed: float64(p.ID)*1.37 + .5, HeardAt: -99, Mode: "patrol", Goal: p.Motion.Pos}
		a.Skill = .85 + a.random()*.35
		a.ThinkAt, a.BurstPauseUntil = h.Now+a.random()*.2, p.SpawnAt+.2+a.random()*.4
		p.AI = a
	}
	a, difficulty := p.AI, r.botDifficulty()
	if d, ok := r.Mode.(*defusal); ok && p.Bot && d.botInteract(h, r, p) {
		p.Input = Input{Yaw: p.Yaw, Pitch: p.Pitch}
		return
	}
	if h.Now >= a.ThinkAt {
		a.ThinkAt = h.Now + .14 + a.random()*.06
		h.botPerceive(r, p)
	}
	p.Input = Input{Yaw: p.Yaw, Pitch: p.Pitch}
	q := r.Players[a.Target]
	if q != nil && !q.Alive {
		a.Target, q = 0, nil
		a.Seen, a.Settle = 0, 0
		a.Mode, a.Goal, a.HuntUntil, a.RouteAt = "hunt", a.LastSeen, h.Now+4+a.random()*3, 0
	}
	worldX, worldZ := 0.0, 0.0
	if q != nil {
		d := q.Motion.Pos.Sub(p.Motion.Pos)
		distance := math.Hypot(d.X, d.Z)
		preferred := [numWeapons]float64{17, 11, 6, 17, 35, 18, 22, 9, 25, 30}[p.Weapon]
		if h.Now >= a.StrafeAt {
			a.Strafe, a.StrafeAt = 0, h.Now+.5+a.random()
			if a.random() >= .2 {
				a.Strafe = -1
				if a.random() >= .5 {
					a.Strafe = 1
				}
			}
			if h.Now >= a.CrouchAt {
				a.Crouch = a.random() < .22 && distance > 7
				a.CrouchAt = h.Now + 1.2 + a.random()*1.4
			}
		}
		advance := 0.0
		if distance > preferred*1.25 {
			advance = 1
		} else if distance < preferred*.5 {
			advance = -.8
		}
		if p.HP < 38 || p.ReloadAt > 0 {
			advance = -1
		}
		if distance > 1e-6 {
			worldX, worldZ = d.X/distance*advance-d.Z/distance*a.Strafe*.9, d.Z/distance*advance+d.X/distance*a.Strafe*.9
		}
		if a.Crouch && advance == 0 {
			p.Input.Buttons |= ButtonCrouch
		}
		p.Input.Buttons |= ButtonADS
		if h.botAim(p, q, difficulty) {
			h.botFire(r, p, difficulty)
		}
	} else {
		a.Seen, a.Settle = 0, 0
		if a.Mode == "hunt" && (h.Now > a.HuntUntil || math.Hypot(a.Goal.X-p.Motion.Pos.X, a.Goal.Z-p.Motion.Pos.Z) < .55 && math.Abs(a.Goal.Y-p.Motion.Pos.Y) < 1.2) {
			a.Mode, a.Path = "patrol", nil
		}
		if d, ok := r.Mode.(*defusal); ok && (d.planted || d.dropped && p.Team == 0) {
			// React immediately to a lost or planted objective, even mid-route.
			a.Mode = "patrol"
			h.botPickGoal(r, p)
		} else if a.Mode == "patrol" && (math.Hypot(a.Goal.X-p.Motion.Pos.X, a.Goal.Z-p.Motion.Pos.Z) < .8 || a.Path == nil && h.Now >= a.RouteAt) {
			h.botPickGoal(r, p)
		}
		if h.Now >= a.RouteAt {
			a.RouteAt = h.Now + 4 + a.random()*3
			a.Path = h.world(r).route(p.Motion.Pos, a.Goal)
		}
		goal := a.Goal
		for len(a.Path) > 0 {
			n := h.world(r).Nodes[a.Path[0]].Vec()
			if math.Hypot(n.X-p.Motion.Pos.X, n.Z-p.Motion.Pos.Z) < .55 && math.Abs(n.Y-p.Motion.Pos.Y) < 1.2 {
				a.Path = a.Path[1:]
			} else {
				goal = n
				break
			}
		}
		d := goal.Sub(p.Motion.Pos)
		// Arriving at an objective must let velocity settle for planting or
		// defusing. Repath only on the normal timer or an actual goal change.
		if inDefusal(r) && math.Hypot(a.Goal.X-p.Motion.Pos.X, a.Goal.Z-p.Motion.Pos.Z) < .6 && math.Abs(a.Goal.Y-p.Motion.Pos.Y) < .5 {
			d = Vec{}
		}
		if length := math.Hypot(d.X, d.Z); length > .1 {
			worldX, worldZ = d.X/length, d.Z/length
			a.AimYaw = turnAngle(a.AimYaw, math.Atan2(-worldX, -worldZ), 6)
			p.Yaw = turnAngle(p.Yaw, a.AimYaw, 9)
			if a.Mode == "hunt" {
				p.Input.Buttons |= ButtonSprint
			}
		}
		a.AimPitch *= math.Exp(-5 * Step)
		p.Pitch = a.AimPitch
		if float64(p.Ammo[p.Weapon]) < float64(p.botWeapon().Mag)*.45 {
			h.botReload(r, p)
		}
	}
	p.Input.Yaw, p.Input.Pitch = p.Yaw, p.Pitch
	p.Input.Forward = -worldX*math.Sin(p.Yaw) - worldZ*math.Cos(p.Yaw)
	p.Input.Right = worldX*math.Cos(p.Yaw) - worldZ*math.Sin(p.Yaw)
	if p.Ammo[p.Weapon] <= 0 {
		h.botReload(r, p)
	}
	if h.Now-a.StuckAt > 1 {
		if math.Hypot(p.Motion.Pos.X-a.LastPos.X, p.Motion.Pos.Z-a.LastPos.Z) < .45 && math.Hypot(worldX, worldZ) > .1 {
			p.Input.Buttons |= ButtonJump
			a.RouteAt = 0
		}
		a.LastPos, a.StuckAt = p.Motion.Pos, h.Now
	}
}
