package game

import (
	"errors"
	"math"
	"slices"
	"sort"
	"time"
)

var zombieKinds = [3]string{"walker", "runner", "brute"}

type coopDifficulty struct {
	RosterScale, RunnerShareScale, AidScale, StartingAmmoScale, NPCDamageScale, EnemyHPScaleCap, RunnerSpeedScale       float64
	ReleaseWindowScale, CueSeconds, IntermissionSeconds, BleedoutSeconds, ReviveSeconds, ReliefSeconds, ReliefSpawnRate float64
	SidearmAidFloor, IntermissionHealHP, PrimaryApproaches                                                              int
	ExtraBrutes                                                                                                         map[string]int
	SpawnProfile                                                                                                        [][2]float64
	MinorFlank                                                                                                          struct {
		FromWave int
		MaxShare float64
	}
	CooperativeThirdApproach struct {
		MinimumPlayers, FromWave int
		ReleaseWindowFraction    [2]float64
		PeakWaveShare            float64
	}
}
type coopStage struct {
	ID, Objective                    string
	Solo                             [3]int
	HPScale, ReleaseSeconds          float64
	AidRounds, ExtraBruteFromPlayers int
}
type coopEnemy struct {
	HP, SpeedMPS, Damage, ArmLengthMeters, WindupSeconds, AttackIntervalSeconds float64
}
type coopBalance struct {
	Schema            int
	Difficulties      map[string]coopDifficulty
	DefaultDifficulty string
	Team              struct {
		SpawnScale, AliveCap, RunnerCap [4]float64
		BruteCap                        int
	}
	Timing struct {
		SetupSeconds, MissionDeadlineSeconds, EarlyReadyMinimumSeconds, InteractRadius, ObjectiveRadius          float64
		ObjectiveHoldSeconds, ObjectiveInteractSeconds, ObjectiveDeadlineSeconds, ObjectiveTravelDeadlineSeconds float64
		WaveDeadlineExtraSeconds, WaveSpawnGraceSeconds, ExfilCallSeconds, ExfilTravelDeadlineSeconds            float64
		ExfilSeconds, ExfilEarlyFinishLastSeconds                                                                float64
	}
	Combat struct {
		PlayerMaxHP, PlayerHitGateSeconds float64
		PlayerMelee                       struct{ BodyDamage, BruteDamage, Range, IntervalSeconds float64 }
		Enemies                           map[string]coopEnemy
		Director                          struct {
			MinPlayerDistance, MinFastEnemyDistance, MinArrivalSeconds, ReclaimUnreachableSeconds float64
			HurtWindowSeconds, HurtTriggerHP, ReliefCooldownSeconds                               float64
		}
	}
	Stages  []coopStage
	Economy struct {
		PrimaryAidScaleByWeapon                                                           map[string]float64
		PrimaryCarryCap                                                                   map[string]int
		SidearmStartingRounds, SidearmAidFloor, SidearmCarryCap, SidearmEmergencyRoundCap int
		OptionalA2Rounds, OptionalA3Rounds, ObjectiveBonusRounds, FieldKitHeal            int
		SidearmEmergencyIntervalSeconds, OptionalAmmoInteractSeconds, HealUseSeconds      float64
	}
	Recovery struct {
		ReviveRange, ReviveHP, ReviveProtectionSeconds, SoloSelfReviveSeconds, RespawnHP float64
		SoloSelfRevives, PersonalRespawnRoundsFloor                                      int
	}
	Room    struct{ ReconnectGraceSeconds, EmptyRoomGraceSeconds float64 }
	Rewards struct {
		WavePoints, ObjectivePoints, RevivePoints, ReviveRewardCapPerWave, ExfilPoints                               int
		KillPoints, AssistPoints                                                                                     map[string]int
		ParticipationMinimumSeconds, ObjectiveParticipationSeconds, AssistSeconds, ContributionDamageMinimumFraction float64
	}
}

func (b *coopBalance) validate() error {
	if b.Schema != 1 || len(b.Stages) != 9 || b.Stages[8].ID != "exfil" || b.Timing.MissionDeadlineSeconds <= 0 {
		return errors.New("invalid Grayharbor balance")
	}
	for _, key := range []string{"recruit", "normal", "veteran"} {
		d, ok := b.Difficulties[key]
		if !ok || len(d.SpawnProfile) < 2 || d.RosterScale <= 0 || d.ReleaseWindowScale <= 0 {
			return errors.New("invalid Grayharbor difficulty: " + key)
		}
	}
	if _, ok := b.Difficulties[b.DefaultDifficulty]; !ok {
		return errors.New("invalid Grayharbor default difficulty")
	}
	for _, kind := range zombieKinds {
		a := b.Combat.Enemies[kind]
		if a.HP <= 0 || a.SpeedMPS <= 0 || a.Damage <= 0 || a.AttackIntervalSeconds <= 0 {
			return errors.New("invalid Grayharbor enemy: " + kind)
		}
	}
	return nil
}

type zombieActor struct {
	speedScale, staggerUntil                        float64
	ID                                              uint32
	kind, node                                      int
	pos                                             Vec
	hp, yaw, blockedAt, hitAt, attackAt, attackEnds float64
	target                                          uint32
	moving                                          bool
	history                                         [4]History
	historyIndex                                    int
	damage                                          [4]float64
	damageAt                                        [4]float64
}

type coopSeat struct {
	kicked                                                          map[uint32]bool
	kicks, chain, bestChain                                         int
	chainUntil, roofUntil                                           float64
	drones, scanProgress                                            int
	index, primary, selfRevives, kits, reviveCount                  int
	credit                                                          bool
	downUntil, nextAmmo, inZone, damageStart, damageTotal, joinedAt float64
	assist, rescued, objectives                                     int
	taskStarted                                                     bool
	extracted                                                       bool
}

type coopAction struct {
	key    string
	target uint32
	until  float64
}

type coopFlow struct {
	lastGoal    Vec
	goal        int
	next, queue []int
	distance    []float64
}

type zombieCoop struct {
	cordon                                                                     *cordonState
	rules                                                                      *coopBalance
	difficulty                                                                 coopDifficulty
	stage, seatsAtStart, spawnCount, killed, excused                           int
	status, result                                                             string
	emptySince                                                                 float64
	deadline, started, missionStart, notBefore, progress, lastTick, nextStatus float64
	reliefUntil, nextRelief, releaseClock, lastRelease                         float64
	nextID                                                                     uint32
	roster                                                                     []int
	tickets                                                                    [3]int
	actors                                                                     []zombieActor
	seats                                                                      map[uint32]*coopSeat
	actions                                                                    map[uint32]coopAction
	claims                                                                     map[string]uint8
	flows                                                                      map[uint32]*coopFlow
	entryPoints                                                                [8]Vec
	navGrid                                                                    map[[2]int][]int
	laneUses                                                                   [8]int
	laneRole                                                                   [8]uint8
	laneReady                                                                  [8]float64
}

func (z zombieCoop) Info() ModeInfo {
	if z.cordon != nil {
		if z.cordon.relay {
			return ModeInfo{ID: "cordon-relay", Name: "限时守点", ClientAdapter: "zombies"}
		}
		return ModeInfo{ID: "cordon", Name: "无尽尸潮", ClientAdapter: "zombies"}
	}
	return ModeInfo{ID: grayharborMode, Name: "合作僵尸", ClientAdapter: "zombies"}
}
func (z zombieCoop) Rules() ModeRules {
	if z.cordon != nil {
		limit := 86400.0
		if z.cordon.relay {
			limit = 180
		}
		return ModeRules{Capacity: 4, TeamCount: 1, TeamSize: 4, TimeLimit: limit}
	}
	return ModeRules{Capacity: 4, TeamCount: 1, TeamSize: 4, TimeLimit: 1920}
}
func (z zombieCoop) ValidateMap(m MapDefinition) error {
	if z.cordon != nil {
		return validateCordon(m)
	}
	if m.ID != "grayharbor" || len(m.World.Nodes) == 0 || len(m.Spawns) < 4 {
		return errors.New("合作僵尸需要灰港场景及导航")
	}
	for _, key := range []string{"S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "P1", "P2", "P3", "A2", "A3", "M1", "M2"} {
		if len(m.Anchors[key]) != 1 {
			return errors.New("灰港缺少地图标记 " + key)
		}
	}
	return nil
}
func (zombieCoop) AssignTeam([]int) int                              { return 0 }
func (zombieCoop) Friendly(_, _ *Player) bool                        { return true }
func (zombieCoop) Active(r *Room) bool                               { return r.Phase == "live" }
func (zombieCoop) RespawnDelay(*Hub, *Room, *Player) (float64, bool) { return 0, false }
func (zombieCoop) ChooseSpawn(h *Hub, r *Room, p *Player) (Spawn, bool) {
	return r.Map.Spawns[int(p.ID)%len(r.Map.Spawns)], true
}
func (z *zombieCoop) OnElimination(_ *Hub, _ *Room, victim, _ *Player, _ bool, _ string) {
	if seat := z.seats[victim.ID]; seat != nil {
		seat.downUntil = 0
	}
}
func (z *zombieCoop) ShouldEnd(*Room) bool { return z.result != "" }
func (z *zombieCoop) Outcome(_ *Room) ModeOutcome {
	if z.result == "撤离成功" || z.result == "限时守点完成" {
		return ModeOutcome{WinnerTeam: 0, Label: z.result}
	}
	label := z.result
	if label == "" {
		label = "任务超时"
	}
	return ModeOutcome{WinnerTeam: 1, Label: label}
}

func (z *zombieCoop) normalizeDifficulty(name string) string {
	if _, ok := z.rules.Difficulties[name]; ok {
		return name
	}
	return z.rules.DefaultDifficulty
}
func roomDifficulty(r *Room) string {
	if z, ok := r.Mode.(*zombieCoop); ok {
		return z.normalizeDifficulty(r.Difficulty)
	}
	return botDifficultyName(r.Difficulty)
}

func (z *zombieCoop) startingRounds(p *Player, slot int) int {
	w := p.weapon(slot)
	if z.cordon != nil {
		return w.Mag + cordonReserveStart
	}
	return int(math.Round(float64(w.Mag+w.Reserve) * z.difficulty.StartingAmmoScale))
}

func (z *zombieCoop) addSeat(h *Hub, r *Room, p *Player) {
	if z.seats[p.ID] != nil {
		return
	}
	used := 0
	for id, s := range z.seats {
		if r.Players[id] != nil {
			used |= 1 << s.index
		}
	}
	index := 0
	for used&(1<<index) != 0 {
		index++
	}
	if index >= 4 {
		return
	}
	initial := z.status == "整备" && z.stage == 0
	if !initial {
		h.spawnState(r, p)
	}
	primary := p.Weapon
	if !isPrimarySlot(primary) {
		primary = weaponSlots["ar"]
	}
	p.Weapon = primary
	for slot := range p.Ammo {
		p.Ammo[slot], p.Reserve[slot] = 0, 0
	}
	start := z.startingRounds(p, primary)
	if z.claims["initial"]&(1<<index) != 0 {
		start = z.rules.Recovery.PersonalRespawnRoundsFloor
	}
	z.claims["initial"] |= 1 << index
	z.grantAmmo(p, primary, start)
	if z.cordon != nil {
		z.grantAmmo(p, weaponSlots["pistol"], 30)
	} else {
		z.grantAmmo(p, weaponSlots["pistol"], z.rules.Economy.SidearmStartingRounds)
	}
	z.seats[p.ID] = &coopSeat{index: index, primary: primary, joinedAt: h.Now}
	if z.cordon != nil && z.claims["drone"]&(1<<index) == 0 {
		z.seats[p.ID].drones = 1
		z.claims["drone"] |= 1 << index
	}
}
func (z *zombieCoop) onDeploymentReady(elapsed float64) {
	z.deadline += elapsed
	z.started += elapsed
	z.missionStart += elapsed
	z.notBefore += elapsed
}

func (z *zombieCoop) OnRoundStart(h *Hub, r *Room) {
	// The last held slot can be the sidearm. Keep that seat's primary
	// unless the player selected a different one in the postgame lobby.
	for id, seat := range z.seats {
		if p := r.Players[id]; p != nil && p.Weapon == weaponSlots["pistol"] && isPrimarySlot(seat.primary) {
			p.Weapon = seat.primary
		}
	}
	rules := z.rules
	difficulty := rules.Difficulties[z.normalizeDifficulty(r.Difficulty)]
	*z = zombieCoop{rules: rules, cordon: z.cordon, difficulty: difficulty, stage: 0, status: "整备", deadline: h.Now + 3 + rules.Timing.SetupSeconds,
		started: h.Now + 3, missionStart: h.Now + 3, notBefore: h.Now + 3 + rules.Timing.EarlyReadyMinimumSeconds,
		seats: make(map[uint32]*coopSeat), actors: make([]zombieActor, 0, 16), actions: make(map[uint32]coopAction), claims: make(map[string]uint8), flows: make(map[uint32]*coopFlow),
		navGrid: make(map[[2]int][]int)}
	if z.cordon != nil {
		*z.cordon = cordonState{relay: z.cordon.relay, poses: z.cordon.poses}
		if z.cordon.relay {
			z.cordon.setZone(r.Map.ID, 0)
		}
		z.difficulty.IntermissionSeconds = 5
		if z.cordon.relay {
			z.difficulty.IntermissionSeconds = 3
		}
		z.difficulty.IntermissionHealHP = 0
		z.difficulty.EnemyHPScaleCap = math.Inf(1)
	}
	for _, p := range r.Players {
		if p.Peer != nil {
			z.addSeat(h, r, p)
		} else {
			p.Alive = false
		}
	}
	if len(z.seats) == 1 {
		for _, s := range z.seats {
			s.selfRevives = rules.Recovery.SoloSelfRevives
		}
	}
	for i, key := range []string{"S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"} {
		if z.cordon == nil {
			z.entryPoints[i] = r.Map.Anchors[key][0]
		}
	}
	for index, node := range r.Map.World.Nodes {
		key := coopCell(node.Vec())
		z.navGrid[key] = append(z.navGrid[key], index)
	}
}
func (z *zombieCoop) primaryCarryCap(slot int) int {
	if cap := z.rules.Economy.PrimaryCarryCap[Weapons[slot].ID]; cap > 0 {
		return cap
	}
	return Weapons[slot].Mag + Weapons[slot].Reserve
}
func (z *zombieCoop) primaryAidScale(slot int) float64 {
	if scale := z.rules.Economy.PrimaryAidScaleByWeapon[Weapons[slot].ID]; scale > 0 {
		return scale
	}
	return 1
}
func (z *zombieCoop) grantAmmo(p *Player, slot, count int) int {
	capacity := z.primaryCarryCap(slot)
	if z.cordon != nil {
		// The reserve cap is separate from the magazine, including on
		// initial issue of a large drum.
		capacity = cordonReserveMax + p.Ammo[slot]
		if p.Ammo[slot] == 0 && p.Reserve[slot] == 0 {
			capacity += p.weapon(slot).Mag
		}
	}
	if slot == weaponSlots["pistol"] {
		capacity = z.rules.Economy.SidearmCarryCap
	}
	take := max(0, min(count, capacity-p.Ammo[slot]-p.Reserve[slot]))
	if p.Ammo[slot] == 0 && p.Reserve[slot] == 0 {
		p.Ammo[slot] = min(take, p.weapon(slot).Mag)
		p.Reserve[slot] += take - p.Ammo[slot]
	} else {
		p.Reserve[slot] += take
	}
	return take
}
func (z *zombieCoop) prepare(h *Hub, r *Room) {
	z.stage++
	z.started = h.Now
	z.notBefore = h.Now + z.rules.Timing.EarlyReadyMinimumSeconds
	z.status = "整备"
	z.deadline = h.Now + z.difficulty.IntermissionSeconds
	z.progress = 0
	if z.cordon == nil && z.stage == 8 {
		z.status = "前往撤离点"
		z.deadline = h.Now + z.rules.Timing.ExfilTravelDeadlineSeconds
	}
	stage := z.currentStage()
	if stage.Objective != "" {
		z.status = "前往设备"
		z.deadline = h.Now + z.rules.Timing.ObjectiveTravelDeadlineSeconds
	}
	for id := range z.seats {
		if r.Players[id] == nil {
			delete(z.seats, id)
			delete(z.flows, id)
			delete(z.actions, id)
		}
	}
	ids := make([]int, 0, 4)
	for id, p := range r.Players {
		if p.Peer != nil {
			ids = append(ids, int(id))
		}
	}
	sort.Ints(ids)
	for _, raw := range ids {
		p := r.Players[uint32(raw)]
		z.addSeat(h, r, p)
		seat := z.seats[p.ID]
		if seat == nil {
			continue
		}
		if !p.Alive {
			if seat.downUntil > 0 {
				p.Deaths++
			}
			ammo, reserve, weapon := p.Ammo, p.Reserve, p.Weapon
			statsKills, statsDeaths, statsScore := p.Kills, p.Deaths, p.Score
			h.spawnState(r, p)
			p.Ammo, p.Reserve, p.Weapon = ammo, reserve, weapon
			// spawnState applies queued parts. Return any displaced rounds
			// to the same gun's reserve within its existing carry limit.
			// A larger magazine still needs a reload, even when holstered.
			for _, slot := range [...]int{seat.primary, weaponSlots["pistol"]} {
				if capacity := p.weapon(slot).Mag; p.Ammo[slot] > capacity {
					excess := p.Ammo[slot] - capacity
					p.Ammo[slot] = capacity
					z.grantAmmo(p, slot, excess)
				}
			}
			p.Kills, p.Deaths, p.Score = statsKills, statsDeaths, statsScore
			p.HP = z.rules.Recovery.RespawnHP
			seat.downUntil = 0
			z.grantAmmo(p, seat.primary, max(0, z.rules.Recovery.PersonalRespawnRoundsFloor-p.Ammo[seat.primary]-p.Reserve[seat.primary]))
			h.broadcastSpawn(r, p)
		} else {
			p.HP = math.Min(z.rules.Combat.PlayerMaxHP, p.HP+float64(z.difficulty.IntermissionHealHP))
		}
		p.Ready = false
	}
	z.seatsAtStart = len(ids)
	if len(ids) > 0 {
		scale := z.rules.Team.SpawnScale[len(ids)-1] * z.difficulty.AidScale / float64(len(ids))
		for _, raw := range ids {
			p := r.Players[uint32(raw)]
			seat := z.seats[p.ID]
			if seat == nil {
				continue
			}
			z.grantAmmo(p, seat.primary, int(math.Round(float64(stage.AidRounds)*scale*z.primaryAidScale(seat.primary))))
			if z.cordon == nil {
				z.grantAmmo(p, weaponSlots["pistol"], max(0, z.difficulty.SidearmAidFloor-p.Ammo[weaponSlots["pistol"]]-p.Reserve[weaponSlots["pistol"]]))
			}
		}
	}
	z.nextStatus = 0
}
func (z *zombieCoop) startWave(h *Hub, r *Room) {
	if z.seatsAtStart == 0 {
		for id := range z.seats {
			if r.Players[id] != nil && r.Players[id].Peer != nil {
				z.seatsAtStart++
			}
		}
	}
	if z.seatsAtStart < 1 {
		return
	}
	stage := z.currentStage()
	z.status = "清理尸潮"
	if stage.Objective != "" {
		z.status = "防守设备"
	}
	if z.cordon == nil && z.stage == 8 {
		z.status = "等待撤离"
	}
	z.started = h.Now
	z.lastTick = h.Now
	z.progress = 0
	z.releaseClock = 0
	z.lastRelease = h.Now
	z.spawnCount = 0
	z.killed = 0
	z.excused = 0
	z.reliefUntil = 0
	z.nextRelief = 0
	clear(z.laneUses[:])
	clear(z.laneRole[:])
	clear(z.laneReady[:])
	z.nextStatus = 0
	z.actors = z.actors[:0]
	for _, seat := range z.seats {
		seat.credit = false
		seat.reviveCount = 0
		seat.inZone = 0
	}
	if z.cordon != nil {
		z.beginCordon(h, r)
		return
	}
	scale := z.rules.Team.SpawnScale[z.seatsAtStart-1] * z.difficulty.RosterScale
	basic := int(math.Round(float64(stage.Solo[0]+stage.Solo[1]) * scale))
	runner := min(basic, int(math.Round(float64(stage.Solo[1])*scale*z.difficulty.RunnerShareScale)))
	brutes := stage.Solo[2] + z.difficulty.ExtraBrutes[stage.ID]
	if stage.ExtraBruteFromPlayers != 0 && z.seatsAtStart >= stage.ExtraBruteFromPlayers {
		brutes++
	}
	z.tickets = [3]int{basic - runner, runner, brutes}
	type entry struct {
		kind  int
		order float64
	}
	entries := make([]entry, 0, basic+brutes)
	for kind, n := range z.tickets {
		for i := 0; i < n; i++ {
			at := (float64(i) + .5) / float64(n)
			if kind == 2 {
				at = .38 + .5*at
			}
			entries = append(entries, entry{kind, at})
		}
	}
	sort.SliceStable(entries, func(i, j int) bool { return entries[i].order < entries[j].order })
	z.roster = z.roster[:0]
	for _, item := range entries {
		z.roster = append(z.roster, item.kind)
	}
	z.deadline = h.Now + stage.ReleaseSeconds*z.difficulty.ReleaseWindowScale + z.rules.Timing.WaveDeadlineExtraSeconds
	if z.cordon == nil && z.stage == 8 {
		z.deadline = h.Now + z.rules.Timing.ExfilSeconds
	}
}
func (z *zombieCoop) reconnectGrace() time.Duration {
	return time.Duration(z.rules.Room.ReconnectGraceSeconds * float64(time.Second))
}

// Late arrivals have no seat until the next wave. They cannot clear the
// current one. Only a disconnected squad member can return to finish it.
func (z *zombieCoop) squadPresence(r *Room) (online, reserved bool) {
	for id := range z.seats {
		if p := r.Players[id]; p != nil {
			if p.Peer != nil {
				online = true
			} else {
				reserved = true
			}
		}
	}
	return
}

func (z *zombieCoop) acceptsLateJoin(r *Room) bool {
	online, _ := z.squadPresence(r)
	return online
}

func (z *zombieCoop) Tick(h *Hub, r *Room) {
	connected := false
	for _, p := range r.Players {
		connected = connected || p.Peer != nil
	}
	if !connected {
		if z.emptySince == 0 {
			z.emptySince = h.Now
		}
		return
	}
	z.emptySince = 0
	if r.Phase != "live" || z.result != "" {
		return
	}
	if online, reserved := z.squadPresence(r); !online {
		if !reserved {
			z.result = "小队已离场"
		}
		return
	}
	if h.Now >= z.missionStart+z.rules.Timing.MissionDeadlineSeconds {
		z.result = "任务超时"
		return
	}
	z.tickActions(h, r)
	if z.result != "" {
		return
	}
	if z.cordon != nil {
		z.cordon.fly(r, h.world(r), h.Now)
		z.cordon.advanceFlight(h.Now)
		z.collectCordon(r)
		if z.cordon.relay {
			z.updateRelay(r, clamp(r.EndAt-h.Now+Step, 0, Step))
			if h.Now >= r.EndAt && z.result == "" {
				z.result = "限时守点超时"
			}
			if z.result != "" {
				return
			}
		}
	}
	standing, canRevive := 0, false
	for id, seat := range z.seats {
		p := r.Players[id]
		if p == nil || p.Peer == nil {
			continue
		}
		if seat.downUntil > 0 && h.Now >= seat.downUntil {
			seat.downUntil = 0
			p.Deaths++
		}
		if p.Alive {
			standing++
			if z.cordon != nil {
				if p.HP < 40 && h.Now-p.HurtAt > 6 {
					p.HP = math.Min(40, p.HP+4*Step)
				}
				z.slideKick(h, r, p, seat)
			}
		}
		if seat.selfRevives > 0 && seat.downUntil > h.Now {
			canRevive = true
		}

		if p.Alive && h.Now >= seat.nextAmmo && p.Ammo[seat.primary]+p.Reserve[seat.primary] == 0 &&
			p.Ammo[weaponSlots["pistol"]]+p.Reserve[weaponSlots["pistol"]] < z.rules.Economy.SidearmEmergencyRoundCap {
			seat.nextAmmo = h.Now + z.rules.Economy.SidearmEmergencyIntervalSeconds
			z.grantAmmo(p, weaponSlots["pistol"], 1)
		}
	}
	if standing == 0 && !canRevive {
		// A wipe can end the round before the last bleed-out timer expires.
		if z.cordon != nil {
			for id, seat := range z.seats {
				if p := r.Players[id]; p != nil && !p.Alive && seat.downUntil > h.Now {
					p.Deaths++
					seat.downUntil = 0
				}
			}
		}
		z.result = "小队失去战斗能力"
		return
	}
	if h.TickID%6 != 0 {
		return
	}
	switch z.status {
	case "整备":
		if h.Now >= z.deadline || z.cordon == nil && h.Now >= z.notBefore && allCoopReady(r, z.seats) {
			z.startWave(h, r)
		}
	case "前往设备", "前往撤离点":
		if h.Now >= z.deadline {
			z.result = "任务抵达超时"
		}
	default:
		dt := clamp(h.Now-z.lastTick, 0, .25)
		z.lastTick = h.Now
		if z.cordon != nil {
			z.tickCordon(h, r)
		} else {
			z.release(h, r, dt)
		}
		z.moveActors(h, r, dt)
		if z.cordon != nil {
			z.spaceCordon(h.world(r))
		}
		for i := range z.actors {
			a := &z.actors[i]
			a.history[a.historyIndex%len(a.history)] = History{Tick: h.TickID, Pos: a.pos, Alive: true}
			a.historyIndex++
		}
		stage := z.currentStage()
		if stage.Objective != "" && z.progress < z.rules.Timing.ObjectiveHoldSeconds {
			inZone := false
			point := r.Map.Anchors[stage.Objective][0]
			for id, seat := range z.seats {
				p := r.Players[id]
				if p != nil && p.Peer != nil && p.Alive && flatDistance(p.Motion.Pos, point) <= z.rules.Timing.ObjectiveRadius {
					seat.inZone += dt
					seat.credit = true
					inZone = true
				}
			}
			if inZone {
				z.progress = math.Min(z.rules.Timing.ObjectiveHoldSeconds, z.progress+dt)
			}
			if z.progress < z.rules.Timing.ObjectiveHoldSeconds && h.Now >= z.started+z.rules.Timing.ObjectiveDeadlineSeconds {
				z.result = "设备守卫超时"
			}
		}
		if z.cordon == nil && z.stage == 8 {
			z.checkExfil(h, r)
		} else if z.spawnCount+z.excused >= len(z.roster) && len(z.actors) == 0 &&
			(stage.Objective == "" || z.progress >= z.rules.Timing.ObjectiveHoldSeconds) {
			z.clearStage(h, r)
		} else if h.Now >= z.deadline {
			z.result = "清场超时"
		}
	}
	if h.Now >= z.nextStatus {
		z.nextStatus = h.Now + .25
		for id, p := range r.Players {
			if p.Peer == nil {
				continue
			}
			state := z.Snapshot(r)
			self := Event{"spectator": true}
			if seat := z.seats[id]; seat != nil {
				self = z.selfState(h, r, p, seat)
			}
			state["type"], state["round"], state["self"], state["remaining"] = "coop-state", r.Round, self, math.Max(0, z.deadline-h.Now)
			// A late observer or resumed player may have missed the damage
			// event. Only the casualty receives their own bleed-out timer.
			var downed []uint32
			for otherID, seat := range z.seats {
				if otherID == id || seat.downUntil <= h.Now {
					continue
				}
				other := r.Players[otherID]
				if other != nil && other.Peer != nil && !other.Alive && other.Team == p.Team {
					downed = append(downed, otherID)
				}
			}
			if len(downed) > 0 {
				slices.Sort(downed)
				state["downed"] = downed
			}
			if z.cordon != nil && z.cordon.relay {
				state["remaining"] = math.Max(0, r.EndAt-h.Now)
			}
			p.Peer.Send(state)
		}
	}
}

func allCoopReady(r *Room, seats map[uint32]*coopSeat) bool {
	n := 0
	for id := range seats {
		if p := r.Players[id]; p != nil && p.Peer != nil {
			if !p.Ready {
				return false
			}
			n++
		}
	}
	return n > 0
}
func flatDistance(a, b Vec) float64 { return math.Hypot(a.X-b.X, a.Z-b.Z) }
func coopCell(p Vec) [2]int         { return [2]int{int(math.Floor(p.X / 3)), int(math.Floor(p.Z / 3))} }
func (z *zombieCoop) nearNode(w *World, p Vec) int {
	cell := coopCell(p)
	best := -1
	distance := 20.0
	for x := -1; x <= 1; x++ {
		for y := -1; y <= 1; y++ {
			for _, i := range z.navGrid[[2]int{cell[0] + x, cell[1] + y}] {
				if z.cordon != nil && len(w.Nodes[i].Links) == 0 {
					continue
				}
				n := w.Nodes[i].Vec()
				d := flatDistance(p, n)
				// Ray-only scenery can hide a walkable position at knee height.
				if d < distance && (z.cordon != nil && cordonWalkable(w, p, n) || z.cordon == nil && w.visible(p.Add(Vec{0, .55, 0}), n.Add(Vec{0, .55, 0}))) {
					best, distance = i, d
				}
			}
		}
	}
	return best
}
func (z *zombieCoop) flow(w *World, p *Player) *coopFlow {
	if f := z.flows[p.ID]; z.cordon != nil && f != nil && f.lastGoal == p.Motion.Pos {
		return f
	}
	goal := z.nearNode(w, p.Motion.Pos)
	if goal < 0 {
		return nil
	}
	f := z.flows[p.ID]
	if f == nil {
		f = &coopFlow{goal: -1, next: make([]int, len(w.Nodes)), queue: make([]int, 0, len(w.Nodes)), distance: make([]float64, len(w.Nodes))}
		z.flows[p.ID] = f
	}
	f.lastGoal = p.Motion.Pos
	if f.goal == goal {
		return f
	}
	f.goal = goal
	for i := range f.next {
		f.next[i] = -1
	}
	f.next[goal] = goal
	f.distance[goal] = 0
	f.queue = append(f.queue[:0], goal)
	for i := 0; i < len(f.queue); i++ {
		at := f.queue[i]
		for _, next := range w.Nodes[at].Links {
			if f.next[next] == -1 {
				f.next[next] = at
				f.distance[next] = f.distance[at] + flatDistance(w.Nodes[next].Vec(), w.Nodes[at].Vec())
				f.queue = append(f.queue, next)
			}
		}
	}
	return f
}
func (z *zombieCoop) release(h *Hub, r *Room, dt float64) {
	stage := z.currentStage()
	window := stage.ReleaseSeconds * z.difficulty.ReleaseWindowScale
	now := h.Now - z.started
	grace := z.rules.Timing.WaveSpawnGraceSeconds
	if z.cordon == nil && z.stage == 8 {
		grace = 0
	}
	if now >= window+grace {
		z.excused = len(z.roster) - z.spawnCount
		return
	}

	rate := 1.0
	if h.Now < z.reliefUntil {
		rate = z.difficulty.ReliefSpawnRate
	}
	z.releaseClock += dt * rate
	fraction := clamp((z.releaseClock-z.difficulty.CueSeconds)/(window-z.difficulty.CueSeconds), 0, 1)
	points := z.difficulty.SpawnProfile
	quota := 1.0
	for i := 1; i < len(points); i++ {
		if fraction <= points[i][0] {
			a, b := points[i-1], points[i]
			quota = a[1] + (b[1]-a[1])*(fraction-a[0])/(b[0]-a[0])
			break
		}
	}
	allowed := min(len(z.roster), 1+int(math.Floor(quota*float64(len(z.roster)-1))))
	caps := z.rules.Team
	counts := [3]int{}
	for _, actor := range z.actors {
		counts[actor.kind]++
	}
	var blocked [3]bool
	for i := z.spawnCount; i < allowed && len(z.actors) < int(caps.AliveCap[z.seatsAtStart-1]); i++ {
		kind := z.roster[i]
		if blocked[kind] || kind == 2 && counts[kind] >= caps.BruteCap || kind == 1 && counts[kind] >= int(caps.RunnerCap[z.seatsAtStart-1]) {
			continue
		}
		position, entry, ok := z.pickEntry(h, r, kind, fraction)
		if !ok {
			blocked[kind] = true
			if h.Now-z.lastRelease >= 7 {
				z.rotateLane(h.Now)
			}
			continue
		}
		z.lastRelease = h.Now
		z.laneUses[entry]++
		z.roster[z.spawnCount], z.roster[i] = kind, z.roster[z.spawnCount]
		z.spawnCount++
		counts[kind]++
		z.nextID++
		hp := math.Round(z.rules.Combat.Enemies[zombieKinds[kind]].HP * math.Min(stage.HPScale, z.difficulty.EnemyHPScaleCap))
		z.actors = append(z.actors, zombieActor{ID: 0x80000000 | z.nextID, kind: kind, node: -1, pos: position, hp: hp, blockedAt: h.Now})
	}
}

// If the squad moves and all established routes are exposed, re-open
// one approach slot. The new route receives the same warning as the first.
func (z *zombieCoop) rotateLane(now float64) {
	oldest := -1
	for i, role := range z.laneRole {
		if role == 1 && (oldest < 0 || z.laneReady[i] < z.laneReady[oldest]) {
			oldest = i
		}
	}
	if oldest >= 0 {
		z.laneRole[oldest], z.laneReady[oldest] = 0, 0
	}
	z.lastRelease = now
}

func (z *zombieCoop) pickEntry(h *Hub, r *Room, kind int, fraction float64) (Vec, int, bool) {
	w := h.world(r)
	settings := z.rules.Combat.Director
	minimum := settings.MinPlayerDistance
	speed := z.rules.Combat.Enemies[zombieKinds[kind]].SpeedMPS
	const primary, flank = 1, 2
	primaries, flankCount := 0, 0
	for i, role := range z.laneRole {
		if role == primary {
			primaries++
		} else if role == flank {
			flankCount += z.laneUses[i]
		}
	}
	maxShare := 0.0
	minor := z.difficulty.MinorFlank
	if z.stage+1 >= minor.FromWave {
		maxShare = minor.MaxShare
	}
	third := z.difficulty.CooperativeThirdApproach
	if third.MinimumPlayers > 0 && z.seatsAtStart >= third.MinimumPlayers && z.stage+1 >= third.FromWave &&
		fraction >= third.ReleaseWindowFraction[0] && fraction <= third.ReleaseWindowFraction[1] {
		maxShare = third.PeakWaveShare
	}
	canFlank := flankCount < int(math.Floor(float64(len(z.roster))*maxShare)) &&
		flankCount < int(math.Floor(float64(z.spawnCount+1)*maxShare))

	if kind > 0 {
		minimum = settings.MinFastEnemyDistance
	}
	if kind == 1 {
		speed *= z.difficulty.RunnerSpeedScale
	}
	minimum = math.Max(minimum, speed*settings.MinArrivalSeconds)
	best := math.Inf(1)
	index := -1
	var origin Vec
	for entry, base := range z.entryPoints {
		if entry >= 2 && entry <= 4 && z.stage < 1 || entry == 7 && z.stage < 2 {
			continue
		}
		role := z.laneRole[entry]
		if role != 0 && h.Now < z.laneReady[entry] || role == flank && !canFlank ||
			role == 0 && primaries >= z.difficulty.PrimaryApproaches && !canFlank {
			continue
		}
		for _, delta := range [...]Vec{{}, {X: 1.15}, {X: -1.15}, {Z: 1.15}, {Z: -1.15}} {
			point := base.Add(delta)
			if w.blocked(point.Add(Vec{Y: .015}), 1.85) {
				continue
			}
			valid := true
			distance := math.Inf(1)
			for _, p := range r.Players {
				if !p.Alive || p.Peer == nil {
					continue
				}
				d := flatDistance(p.Motion.Pos, point)
				if d < minimum || w.visible(botEye(p), point.Add(Vec{Y: 1.35})) {
					valid = false
					break
				}
				distance = math.Min(distance, d)
			}
			if valid {
				for _, actor := range z.actors {
					if flatDistance(actor.pos, point) < .95 {
						valid = false
						break
					}
				}
			}
			if !valid || distance > 70 || z.nearNode(w, point) < 0 {
				continue
			}
			score := math.Abs(distance-29) + float64(z.laneUses[entry])*3
			if role == 0 && primaries >= z.difficulty.PrimaryApproaches {
				score += 8
			}
			if score < best {
				index, best, origin = entry, score, point
			}
		}
	}
	if index >= 0 && z.laneRole[index] == 0 {
		role := uint8(primary)
		if primaries >= z.difficulty.PrimaryApproaches {
			role = flank
		}
		z.laneRole[index] = role
		z.laneReady[index] = h.Now + z.difficulty.CueSeconds
		direction := [...]string{"西南侧", "西侧", "西北侧", "北侧", "东北侧", "东侧", "东南侧", "南侧"}[index]
		h.broadcast(r, Event{"type": "coop-cue", "round": r.Round, "direction": direction, "seconds": z.difficulty.CueSeconds})
		return Vec{}, -1, false
	}
	return origin, index, index >= 0
}
func (z *zombieCoop) moveActors(h *Hub, r *Room, dt float64) {
	w := h.world(r)
	for i := len(z.actors) - 1; i >= 0; i-- {
		a := &z.actors[i]
		var target *Player
		best := math.Inf(1)
		for _, p := range r.Players {
			if !p.Alive || p.Peer == nil || a.hitAt > 0 && p.ID != a.target {
				continue
			}
			d := flatDistance(p.Motion.Pos, a.pos)
			if p.ID == a.target {
				d *= .78
			}
			if d < best {
				best, target = d, p
			}
		}
		if target == nil {
			a.moving, a.hitAt = false, 0
			continue
		}
		stats := z.rules.Combat.Enemies[zombieKinds[a.kind]]
		speed := stats.SpeedMPS
		if z.cordon != nil {
			speed *= a.speedScale * math.Min(1.4, 1+.04*float64(z.stage))
		}
		if a.kind == 1 {
			speed *= z.difficulty.RunnerSpeedScale
		}
		distance := flatDistance(target.Motion.Pos, a.pos)
		if z.cordon != nil && a.target != target.ID {
			a.node = -1
		}
		a.target = target.ID
		a.moving = false
		visible := w.visible(a.pos.Add(Vec{Y: 1.1}), target.Motion.Pos.Add(Vec{Y: 1.1})) && math.Abs(a.pos.Y-target.Motion.Pos.Y) < 1.45
		if z.cordon != nil {
			speed = z.cordonApproach(h, r, a, target, visible, distance, speed, dt, stats)
			if speed <= 0 {
				a.blockedAt = h.Now
				continue
			}
		} else {
			if a.hitAt > 0 {
				if h.Now >= a.hitAt {
					if visible && distance <= stats.ArmLengthMeters {
						face := Vec{-math.Sin(a.yaw), 0, -math.Cos(a.yaw)}
						toward := target.Motion.Pos.Sub(a.pos)
						toward.Y = 0
						if distance < .001 || face.Dot(toward) >= distance*.45 {
							z.hurt(h, r, target, a, stats)
						}
					}
					a.hitAt = 0
				}
				continue
			}
			if visible && distance <= stats.ArmLengthMeters {
				a.yaw = math.Atan2(a.pos.X-target.Motion.Pos.X, a.pos.Z-target.Motion.Pos.Z)
				if h.Now >= a.attackAt {
					a.hitAt = h.Now + stats.WindupSeconds
					a.attackAt = h.Now + stats.AttackIntervalSeconds
					a.attackEnds = a.hitAt + .3
				}
				a.blockedAt = h.Now
				continue
			}
		}
		destination := target.Motion.Pos
		// Seeing the player over a barrier does not mean the actor can walk through it.
		follow := !visible || h.Now-a.blockedAt > .25
		if z.cordon != nil {
			follow = !visible || distance > 3 || !cordonWalkable(w, a.pos, target.Motion.Pos)
		}
		if follow {
			f := z.flow(w, target)
			if z.cordon != nil && f != nil {
				if a.node < 0 || f.next[a.node] < 0 || flatDistance(a.pos, w.Nodes[a.node].Vec()) > 2.6 || !cordonWalkable(w, a.pos, w.Nodes[a.node].Vec()) {
					a.node = z.joinRoute(w, f, a.pos)
				}
			} else if a.node < 0 || flatDistance(a.pos, w.Nodes[a.node].Vec()) > 2.6 {
				a.node = z.nearNode(w, a.pos)
			}
			if f == nil || a.node < 0 || f.next[a.node] < 0 {
				if h.Now-a.blockedAt >= z.rules.Combat.Director.ReclaimUnreachableSeconds && !z.visibleToTeam(w, r, a.pos) {
					z.actors = append(z.actors[:i], z.actors[i+1:]...)
				}
				continue
			}
			destination = w.Nodes[a.node].Vec()
			if flatDistance(a.pos, destination) < .045 || z.cordon == nil && flatDistance(a.pos, destination) < .32 {
				a.node = f.next[a.node]
				destination = w.Nodes[a.node].Vec()
			}
			// Skip intermediate waypoints only if the full body clears the corner.
			if z.cordon != nil {
				for range 4 {
					next := f.next[a.node]
					if next == a.node {
						break
					}
					candidate := w.Nodes[next].Vec()
					if flatDistance(a.pos, candidate) > 2.4 || !cordonWalkable(w, a.pos, candidate) {
						break
					}
					destination = candidate
					a.node = next
				}
				if a.node == f.goal && cordonWalkable(w, a.pos, target.Motion.Pos) {
					destination = target.Motion.Pos
				}
			}
		} else {
			a.node = -1
		}
		d := destination.Sub(a.pos)
		d.Y = 0
		length := math.Hypot(d.X, d.Z)
		if length < .001 {
			continue
		}
		d = d.Mul(math.Min(length, dt*speed) / length)
		next := a.pos.Add(d)
		if z.cordon != nil {
			next = cordonGround(w, next)
			if math.Abs(next.Y-a.pos.Y) > .42 {
				a.node = -1
				continue
			}
		}
		if w.blocked(next.Add(Vec{Y: .018}), 1.86) {
			if !w.blocked(a.pos.Add(Vec{X: d.X, Y: .018}), 1.86) {
				next = a.pos.Add(Vec{X: d.X})
			} else if !w.blocked(a.pos.Add(Vec{Y: .018, Z: d.Z}), 1.86) {
				next = a.pos.Add(Vec{Z: d.Z})
			} else {
				a.node = z.nearNode(w, a.pos)
				continue
			}
		}
		if a.pos != next {
			yaw := math.Atan2(a.pos.X-next.X, a.pos.Z-next.Z)
			if z.cordon != nil {
				cordonTurn(a, yaw, dt)
			} else {
				a.yaw = yaw
			}
			a.pos = next
			a.moving = true
			a.blockedAt = h.Now
		}
	}
}
func (z *zombieCoop) visibleToTeam(w *World, r *Room, position Vec) bool {
	for _, p := range r.Players {
		if p.Alive && p.Peer != nil && w.visible(botEye(p), position.Add(Vec{Y: 1.35})) {
			return true
		}
	}
	return false
}
func (z *zombieCoop) hurt(h *Hub, r *Room, p *Player, a *zombieActor, stats coopEnemy) {
	gate := z.rules.Combat.PlayerHitGateSeconds
	if !p.Alive || h.Now < p.ProtectedUntil || h.Now-p.HurtAt < gate {
		return
	}
	if z.cordon != nil {
		stats.Damage *= 1 + .05*float64(z.stage)
	}
	damage := math.Round(stats.Damage * z.difficulty.NPCDamageScale)
	p.HP = math.Max(0, p.HP-damage)
	p.HurtAt = h.Now
	delete(z.actions, p.ID)
	seat := z.seats[p.ID]
	if h.Now-seat.damageStart > z.rules.Combat.Director.HurtWindowSeconds {
		seat.damageStart, seat.damageTotal = h.Now, 0
	}
	seat.damageTotal += damage
	if (p.HP <= 0 || seat.damageTotal >= z.rules.Combat.Director.HurtTriggerHP) && h.Now >= z.nextRelief {
		z.reliefUntil = h.Now + z.difficulty.ReliefSeconds
		z.nextRelief = h.Now + z.rules.Combat.Director.ReliefCooldownSeconds
	}
	h.broadcast(r, Event{"type": "damage", "id": p.ID, "attacker": a.ID, "hp": p.HP, "amount": damage, "weapon": "zombie"})
	if p.HP == 0 {
		p.Alive = false
		p.interruptReload()
		p.pendingShot = nil
		seat.downUntil = h.Now + z.difficulty.BleedoutSeconds
		z.nextStatus = 0
	}
}

func (z *zombieCoop) clearStage(h *Hub, r *Room) {
	stage := z.currentStage()
	for id, seat := range z.seats {
		p := r.Players[id]
		if p == nil || p.Peer == nil {
			continue
		}
		if seat.credit && h.Now-math.Max(seat.joinedAt, z.started) >= z.rules.Rewards.ParticipationMinimumSeconds {
			if z.cordon == nil {
				p.Score += z.rules.Rewards.WavePoints
			}
		}
		if stage.Objective != "" {
			if seat.taskStarted || seat.inZone >= z.rules.Rewards.ObjectiveParticipationSeconds {
				seat.objectives++
				p.Score += z.rules.Rewards.ObjectivePoints
			}
			if p.Alive || seat.downUntil > h.Now {
				z.grantAmmo(p, seat.primary, int(math.Round(float64(z.rules.Economy.ObjectiveBonusRounds)*z.primaryAidScale(seat.primary))))
				seat.kits = 1
			}
		}
		if z.cordon != nil && p.Alive {
			p.Score += 250 * (z.stage + 1)
		}
		seat.taskStarted = false
	}
	if z.cordon != nil {
		z.queueDelivery(r, h.world(r))
		z.cordon.advanceFlight(h.Now)
	}
	z.prepare(h, r)
}
func (z *zombieCoop) checkExfil(h *Hub, r *Room) {
	left := z.deadline - h.Now
	if left > z.rules.Timing.ExfilEarlyFinishLastSeconds {
		return
	}
	point := r.Map.Anchors["P3"][0]
	extracted, unready := 0, 0
	for id, seat := range z.seats {
		p := r.Players[id]
		if p == nil {
			continue
		}
		inZone := flatDistance(p.Motion.Pos, point) <= 9 && math.Abs(p.Motion.Pos.Y-point.Y) < 2.5
		if p.Peer != nil && p.Alive && inZone {
			extracted++
		} else if p.Alive || seat.downUntil > h.Now {
			unready++
		}
	}
	if left > 0 && (unready > 0 || extracted == 0) {
		return
	}
	z.result = "撤离失败"
	if extracted > 0 {
		z.result = "撤离成功"
		for id, seat := range z.seats {
			p := r.Players[id]
			if p != nil && p.Peer != nil && p.Alive && flatDistance(p.Motion.Pos, point) <= 9 && math.Abs(p.Motion.Pos.Y-point.Y) < 2.5 {
				seat.extracted = true
				p.Score += z.rules.Rewards.ExfilPoints
			}
		}
	}
}
func (z *zombieCoop) Snapshot(_ *Room) Event {
	pending := max(0, len(z.roster)-z.spawnCount-z.excused)
	state := Event{"wave": z.stage + 1, "status": z.status, "result": z.result, "progress": z.progress,
		"pending": pending, "alive": len(z.actors), "killed": z.killed}
	if z.cordon != nil {
		if z.cordon.relay {
			state["relay"] = z.cordon.zone
		}
		if z.cordon.flight != nil {
			state["flight"] = *z.cordon.flight
		}
		state["supplies"] = append([]cordonPickup(nil), z.cordon.supplies...)
	}
	if z.result != "" {
		personal := make(map[uint32]Event, len(z.seats))
		for id, seat := range z.seats {
			personal[id] = Event{"kicks": seat.kicks, "bestChain": seat.bestChain, "extracted": seat.extracted, "assists": seat.assist, "rescues": seat.rescued, "objectives": seat.objectives}
		}
		state["personal"] = personal
	}
	return state
}

func (z *zombieCoop) selfState(h *Hub, r *Room, p *Player, seat *coopSeat) Event {
	key, _, _ := z.interaction(h, r, p, seat)
	action := z.actions[p.ID]
	point := ""
	switch z.status {
	case "前往设备", "防守设备":
		point = z.currentStage().Objective
	case "前往撤离点", "等待撤离":
		point = "P3"
	}
	self := Event{"interaction": key, "acting": action.key, "actionRemaining": math.Max(0, action.until-h.Now),
		"kits": seat.kits, "down": math.Max(0, seat.downUntil-h.Now), "point": point, "stageReady": p.Ready}
	if z.cordon != nil {
		if h.Now < seat.chainUntil {
			self["chain"] = seat.chain
		}
		self["score"] = p.Score
		self["kicks"] = seat.kicks
		self["roof"] = h.Now < seat.roofUntil
		self["scan"] = math.Max(0, z.cordon.scanUntil-h.Now)
		self["drones"] = seat.drones
		self["scanProgress"] = seat.scanProgress
	}
	return self
}
func (z *zombieCoop) reviveTarget(h *Hub, r *Room, p *Player) uint32 {
	// Lock the original teammate for the whole channel, but keep validating
	// range, sight line and bleed-out. A different target needs a new action.
	locked := z.actions[p.ID].target
	var best uint32
	nearest := z.rules.Recovery.ReviveRange
	for id, target := range r.Players {
		if locked != 0 && id != locked {
			continue
		}
		other := z.seats[id]
		if other == nil || other.downUntil <= h.Now || target.Peer == nil || target.Alive {
			continue
		}
		distance := flatDistance(target.Motion.Pos, p.Motion.Pos)
		if distance > nearest || distance == nearest && best != 0 && id > best {
			continue
		}
		if h.world(r).visible(p.Motion.Pos.Add(Vec{Y: .7}), target.Motion.Pos.Add(Vec{Y: .7})) {
			best, nearest = id, distance
		}
	}
	return best
}

func (z *zombieCoop) interaction(h *Hub, r *Room, p *Player, seat *coopSeat) (string, uint32, float64) {
	if !p.Alive {
		if seat.downUntil > h.Now && seat.selfRevives > 0 {
			return "自救", 0, z.rules.Recovery.SoloSelfReviveSeconds
		}
		return "", 0, 0
	}
	if id := z.reviveTarget(h, r, p); id != 0 {
		return "救援队友", id, z.difficulty.ReviveSeconds
	}
	near := func(name string) bool {
		points := r.Map.Anchors[name]
		if len(points) == 0 {
			return false
		}
		pos := points[0]
		return flatDistance(p.Motion.Pos, pos) <= z.rules.Timing.InteractRadius &&
			h.world(r).visible(botEye(p), pos.Add(Vec{Y: 1}))
	}
	if z.status == "前往设备" && h.Now >= z.notBefore && near(z.currentStage().Objective) {
		return "启动设备", 0, z.rules.Timing.ObjectiveInteractSeconds
	}
	if z.status == "前往撤离点" && near("P3") {
		return "呼叫撤离", 0, z.rules.Timing.ExfilCallSeconds
	}
	for _, name := range []string{"A2", "A3", "M1", "M2"} {
		if z.claims[name]&(1<<seat.index) != 0 {
			continue
		}
		if name == "A2" && z.stage < 2 || name == "A3" && z.stage < 4 || name == "M2" && z.stage < 6 {
			continue
		}
		if name[0] == 'M' && seat.kits > 0 {
			continue
		}
		if name[0] == 'A' && p.Ammo[seat.primary]+p.Reserve[seat.primary] >= z.primaryCarryCap(seat.primary) {
			continue
		}
		if near(name) {
			return name, 0, z.rules.Economy.OptionalAmmoInteractSeconds
		}
	}
	if seat.kits > 0 && p.HP < z.rules.Combat.PlayerMaxHP {
		return "使用医疗包", 0, z.rules.Economy.HealUseSeconds
	}
	if z.cordon != nil && seat.drones > 0 && z.cordon.flight == nil && h.Now >= z.cordon.scanUntil && z.status == "抵御尸潮" {
		return "无人机扫描", 0, 0
	}
	if z.cordon == nil && z.status == "整备" && !p.Ready && h.Now >= z.notBefore {
		return "准备完成", 0, 0
	}
	return "", 0, 0
}
func (z *zombieCoop) HandleCommand(h *Hub, r *Room, p *Player, c Command) bool {
	if c.Type != "coop-interact" {
		return false
	}
	seat := z.seats[p.ID]
	if r.Phase != "live" || z.result != "" || seat == nil || z.actions[p.ID].key != "" {
		return true
	}
	key, target, seconds := z.interaction(h, r, p, seat)
	if key != "" {
		z.actions[p.ID] = coopAction{key: key, target: target, until: h.Now + seconds}
		z.nextStatus = 0
	}
	return true
}
func (z *zombieCoop) tickActions(h *Hub, r *Room) {
	for id, action := range z.actions {
		p, seat := r.Players[id], z.seats[id]
		if p == nil || p.Peer == nil || seat == nil {
			delete(z.actions, id)
			continue
		}
		key, target, _ := z.interaction(h, r, p, seat)
		if key != action.key || target != action.target {
			delete(z.actions, id)
			continue
		}
		if h.Now < action.until {
			continue
		}
		delete(z.actions, id)
		z.nextStatus = 0
		switch key {
		case "启动设备", "呼叫撤离":
			z.startWave(h, r)
			seat.taskStarted = key == "启动设备"
		case "无人机扫描":
			if z.cordon.launch(h.world(r), p, h.Now) {
				seat.drones--
			} else {
				seat.roofUntil = h.Now + 2
			}
		case "使用医疗包":
			seat.kits--
			p.HP = math.Min(z.rules.Combat.PlayerMaxHP, p.HP+float64(z.rules.Economy.FieldKitHeal))
		case "准备完成":
			p.Ready = true
		case "救援队友", "自救":
			revived := p
			if key == "自救" {
				seat.selfRevives--
			} else {
				revived = r.Players[action.target]
				if seat.reviveCount < z.rules.Rewards.ReviveRewardCapPerWave {
					p.Score += z.rules.Rewards.RevivePoints
				}
				seat.reviveCount++
				seat.rescued++
				seat.credit = true
			}
			z.seats[revived.ID].downUntil = 0
			revived.Alive = true
			revived.ProtectedUntil = h.Now + z.rules.Recovery.ReviveProtectionSeconds
			revived.HP = z.rules.Recovery.ReviveHP
			h.broadcastSpawn(r, revived)
		case "A2", "A3":
			rounds := z.rules.Economy.OptionalA2Rounds
			if key == "A3" {
				rounds = z.rules.Economy.OptionalA3Rounds
			}
			add := int(math.Round(float64(rounds) * z.primaryAidScale(seat.primary)))
			if z.grantAmmo(p, seat.primary, add) > 0 {
				z.claims[key] |= 1 << seat.index
			}
		case "M1", "M2":
			seat.kits = 1
			z.claims[key] |= 1 << seat.index
		}
	}
}
func (z *zombieCoop) equip(r *Room, p *Player, slot int) bool {
	seat := z.seats[p.ID]
	// Lobby and waiting players only select a primary. addSeat owns ammo.
	if seat == nil || r.Phase == "lobby" || r.Phase == "over" {
		return isPrimarySlot(slot)
	}
	if slot == weaponSlots["pistol"] || slot == seat.primary {
		return true
	}
	if !isPrimarySlot(slot) || z.stage > 0 || z.status != "整备" {
		return false
	}
	p.Ammo[seat.primary], p.Reserve[seat.primary] = 0, 0
	seat.primary = slot
	z.grantAmmo(p, slot, z.startingRounds(p, slot))
	return true
}

func (z *zombieCoop) shot(h *Hub, r *Room, p *Player, w Weapon, origin, dir Vec, limit float64, glass float64, tick uint32) (bool, bool) {
	which := -1
	zone := "torso"
	head := false
	for i := range z.actors {
		a := &z.actors[i]
		width, height := .3, 1.72
		if a.kind == 2 {
			width, height = .43, 1.96
		}
		pos := a.pos
		if tick < h.TickID {
			for steps := 1; steps <= min(a.historyIndex, len(a.history)); steps++ {
				history := a.history[(a.historyIndex-steps)%len(a.history)]
				if history.Tick <= tick {
					pos = history.Pos
					break
				}
			}
		}
		if z.cordon != nil {
			if distance, part := z.cordon.poses.contact(a, h.Now, pos, origin, dir, limit); part != "" {
				which, head, limit, zone = i, part == "head", distance, part
			}
			continue
		}
		if hit := rayBox(origin, dir, [3]float64{pos.X - width, pos.Y + .13, pos.Z - width}, [3]float64{pos.X + width, pos.Y + height - .26, pos.Z + width}, limit); hit >= 0 && hit < limit {
			which, head, limit = i, false, hit
		}
		if hit := raySphere(origin, dir, pos.Add(Vec{Y: height - .135}), .19); hit >= 0 && hit < limit {
			which, head, limit = i, true, hit
		}
	}
	if which < 0 || z.seats[p.ID] == nil {
		return false, false
	}
	damage := w.damageAt(limit) * glass
	if head {
		damage *= w.Head
		zone = "head"
	} else if zone == "arm" {
		damage *= .6
	} else if zone == "leg" {
		damage *= .7
	}
	z.hit(h, r, p, which, damage, zone, origin.Add(dir.Mul(limit)), dir, w.ID)
	return true, head
}
func (z *zombieCoop) melee(h *Hub, r *Room, p *Player, origin, dir Vec) {
	limit := z.rules.Combat.PlayerMelee.Range
	index := -1
	var point Vec
	for i, a := range z.actors {
		pos := a.pos.Add(Vec{Y: 1.1})
		delta := pos.Sub(origin)
		distance := math.Sqrt(delta.Dot(delta))
		if distance > limit || distance <= 1e-5 || dir.Dot(delta) < distance*.55 || !h.world(r).visible(origin, pos) {
			continue
		}
		index, limit, point = i, distance, pos
	}
	if index < 0 {
		return
	}
	damage := z.rules.Combat.PlayerMelee.BodyDamage
	if z.actors[index].kind == 2 {
		damage = z.rules.Combat.PlayerMelee.BruteDamage
	}
	z.hit(h, r, p, index, damage, "torso", point, dir, "melee")
}
func (z *zombieCoop) hit(h *Hub, r *Room, p *Player, i int, damage float64, zone string, point, dir Vec, weapon string) {
	head := zone == "head"
	seat := z.seats[p.ID]
	if seat == nil {
		return
	}
	a := &z.actors[i]
	if h.Now-a.damageAt[seat.index] > z.rules.Rewards.AssistSeconds {
		a.damage[seat.index] = 0
	}
	a.damage[seat.index] += math.Min(damage, a.hp)
	a.damageAt[seat.index] = h.Now
	a.hp -= damage
	seat.credit = true
	down := a.hp <= 0
	if !down && z.cordon != nil && h.Now >= a.staggerUntil && (h.Now >= a.attackAt || h.Now < a.attackEnds-.42) {
		a.staggerUntil = h.Now + .45
		a.hitAt, a.attackEnds, a.attackAt = 0, 0, 0
		a.moving = false
	}
	h.broadcast(r, Event{"type": "zombie-hit", "zone": zone, "id": a.ID, "attacker": p.ID, "head": head, "kill": down, "point": [3]float64{point.X, point.Y, point.Z}, "dir": [3]float64{dir.X, dir.Y, dir.Z}, "weapon": weapon})
	if !down {
		return
	}
	name := zombieKinds[a.kind]
	p.Kills++
	points := z.rules.Rewards.KillPoints[name]
	if z.cordon != nil {
		if head {
			points = points * 3 / 2
		}
		if h.Now >= seat.chainUntil {
			seat.chain = 0
		}
		seat.chain++
		points += min(250, 25*(seat.chain-1))
		seat.bestChain = max(seat.bestChain, seat.chain)
		seat.chainUntil = h.Now + 3.2
		z.cordonKill(seat, a)
	}
	p.Score += points
	stage := z.currentStage()
	maxHP := math.Round(z.rules.Combat.Enemies[name].HP * math.Min(stage.HPScale, z.difficulty.EnemyHPScaleCap))
	for id, other := range z.seats {
		if id == p.ID || r.Players[id] == nil {
			continue
		}
		slot := other.index
		if h.Now-a.damageAt[slot] <= z.rules.Rewards.AssistSeconds && a.damage[slot] >= maxHP*z.rules.Rewards.ContributionDamageMinimumFraction {
			other.assist++
			r.Players[id].Score += z.rules.Rewards.AssistPoints[name]
		}
	}
	z.killed++
	r.Scores[0]++
	z.actors = append(z.actors[:i], z.actors[i+1:]...)
}
