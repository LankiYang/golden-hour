package game

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	mathrand "math/rand/v2"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
)

type Event map[string]any
type Peer interface {
	Send(Event) bool
	Snapshot([]byte)
	Close(string)
}
type Hello struct {
	Primary           string                 `json:"primary,omitempty"`
	SceneSync         bool                   `json:"sceneSync"`
	Type              string                 `json:"type"`
	Name              string                 `json:"name"`
	UID               string                 `json:"uid"`
	Room              string                 `json:"room"`
	Resume            string                 `json:"resume"`
	Create            bool                   `json:"create"`
	Quick             bool                   `json:"quick"`
	Difficulty        string                 `json:"difficulty"`
	MapID             string                 `json:"mapId"`
	ModeID            string                 `json:"modeId"`
	WeaponProtocol    int                    `json:"weaponProtocol"`
	M200Build         M200Build              `json:"m200Build"`
	RPKBuild          RPKBuild               `json:"rpkBuild"`
	WeaponBuilds      map[string]WeaponBuild `json:"weaponBuilds,omitempty"`
	CosmeticDatagrams bool                   `json:"cosmeticDatagrams"`
	ShotAcks          bool                   `json:"shotAcks"`
	CompactSnapshots  bool                   `json:"compactSnapshots,omitempty"`
	// SourceIP is set by the transport, never by client JSON.
	SourceIP string `json:"-"`
}
type Command struct {
	Round        uint64                 `json:"round"`
	Type         string                 `json:"type"`
	Ready        bool                   `json:"ready"`
	Team         int                    `json:"team"`
	Weapon       string                 `json:"weapon"`
	Tick         uint32                 `json:"tick"`
	Yaw          float64                `json:"yaw"`
	Pitch        float64                `json:"pitch"`
	Nonce        float64                `json:"nonce"`
	M200Build    *M200Build             `json:"m200Build,omitempty"`
	RPKBuild     *RPKBuild              `json:"rpkBuild,omitempty"`
	WeaponBuilds map[string]WeaponBuild `json:"weaponBuilds,omitempty"`
	ShotSeq      uint32                 `json:"shotSeq"`
}
type Weapon struct {
	ID           string  `json:"id"`
	Damage       float64 `json:"damage"`
	MinDamage    float64 `json:"minDamage"`
	FalloffStart float64 `json:"falloffStart"`
	FalloffEnd   float64 `json:"falloffEnd,omitempty"`
	Head         float64 `json:"head"`
	Range        float64 `json:"range"`
	Interval     float64 `json:"interval"`
	Reload       float64 `json:"reload"`
	Mag          int     `json:"mag"`
	Reserve      int     `json:"reserve"`
	Pellets      int     `json:"pellets"`
	Spread       float64 `json:"spread"`
}

func (w Weapon) falloffEnd() float64 {
	if w.FalloffEnd > w.FalloffStart {
		return w.FalloffEnd
	}
	return w.Range
}

func (w Weapon) damageAt(dist float64) float64 {
	damage := w.Damage
	end := w.falloffEnd()
	if w.MinDamage > 0 && end > w.FalloffStart {
		falloff := clamp((dist-w.FalloffStart)/(end-w.FalloffStart), 0, 1)
		falloff *= falloff * (3 - 2*falloff)
		damage += (w.MinDamage - damage) * falloff
	} else if w.MinDamage == 0 && dist > 25 {
		damage *= clamp(1-(dist-25)/150, .5, 1)
	}
	return damage
}

var Weapons = registerWeapons([]Weapon{
	{"ar", 30, 22, 22, 48, 1.68, 140, 60.0 / 700, 2.1, 30, 150, 1, 0},
	{"smg", 27, 16, 13, 34, 1.45, 140, 60.0 / 780, 1.7, 32, 160, 1, 0},
	{"shotgun", 22, 7, 7, 19, 1.20, 45, 60.0 / 75, 2.4, 6, 30, 8, .045},
	{"pistol", 36, 22, 12, 32, 1.60, 100, 60.0 / 380, 1.3, 15, 75, 1, 0},
	{"m200", 110, 100, 70, 180, 2.25, 180, 60.0 / 38, 2.8, 5, 25, 1, 0},
	{"rpk", 30, 24, 26, 54, 1.50, 140, 60.0 / 600, 3.2, 40, 120, 1, 0},
	{"acr", 27, 23, 28, 56, 1.55, 145, 60.0 / 680, 2.2, 30, 150, 1, 0},
	{"vector", 21, 12, 10, 28, 1.40, 140, 60.0 / 1140, 1.85, 25, 150, 1, 0},
	{"scar", 36, 27, 24, 52, 1.55, 155, 60.0 / 520, 2.5, 20, 100, 1, 0},
	{"mk14", 46, 37, 36, 68, 1.80, 175, 60.0 / 340, 2.6, 20, 100, 1, 0},
})

type History struct {
	Tick                   uint32
	Pos                    Vec
	Crouch, Sliding, Alive bool
}
type Player struct {
	sceneSync                                                    bool
	ID                                                           uint32
	Name                                                         string
	UID                                                          string
	SourceIP                                                     string
	Team                                                         int
	Token                                                        string
	Peer                                                         Peer
	Generation                                                   uint64
	WeaponProtocol                                               int
	Ready, Alive, Bot                                            bool
	AI                                                           *BotState
	Motion                                                       Motion
	Input                                                        Input
	Ack                                                          uint32
	Yaw, Pitch                                                   float64
	HP                                                           float64
	Kills, Deaths, Score                                         int
	Weapon                                                       int
	M200Build                                                    M200Build
	NextM200Build                                                *M200Build
	M200ADS                                                      float64
	RPKBuild                                                     RPKBuild
	NextRPKBuild                                                 *RPKBuild
	RPKADS                                                       float64
	WeaponBuilds                                                 map[string]WeaponBuild
	NextWeaponBuilds                                             map[string]WeaponBuild
	ExtendedADS                                                  float64
	WeaponKillStreak                                             [numWeapons]int
	LastWeaponKillAt                                             [numWeapons]float64
	Ammo, Reserve                                                [numWeapons]int
	ReloadAt, FireAt, MeleeAt, RespawnAt, ProtectedUntil, HurtAt float64
	SpawnAt, LastShotAt                                          float64
	LastInput, Disconnected                                      time.Time
	History                                                      []History
	shotAcks, compactSnapshots                                   bool
	shotReceived                                                 uint32
	pendingShot                                                  *bufferedShot
	fireBeforeReload                                             float64
	participation                                                *matchParticipation
}

type bufferedShot struct {
	command     Command
	reloadAfter bool
	reloadNonce float64
}
type Room struct {
	mu               sync.Mutex
	deploy           *deployment
	resultUntil      float64
	restartQueued    bool
	world, baseWorld *World
	ID               string
	Map              *MapDefinition
	Mode             ModeRuntime
	Capacity         int
	Host             uint32
	StartPolicy      RoomStartPolicy
	Players          map[uint32]*Player
	Phase            string
	Round            uint64
	Scores           [2]int
	Winner           int
	WinnerPlayer     uint32
	EndAt            float64
	TimeLimit        float64
	ScoreLimit       int
	Difficulty       string
	Created          time.Time
}
type Binding struct {
	Room       string
	ID         uint32
	Generation uint64
	UID        string
}
type Hub struct {
	// Write ownership protects membership and the clock. Under a read
	// lock, a room's state is accessible only with that room's mutex.
	sync.RWMutex
	tickMu        sync.Mutex
	directoryMu   sync.Mutex
	directoryJSON string
	evidenceMu    sync.Mutex
	simulation    simulationState
	World         *World
	Catalog       *Catalog
	Rooms         map[string]*Room
	nextID        atomic.Uint32
	TickID        uint32
	Started       time.Time
	Now           float64
	MaxRooms      int
	RequireUID    bool
	lobby         map[string]RoomSummary
	watchers      map[chan struct{}]struct{}
	bans          map[string]BanEntry
	ipBans        map[string]BanEntry
	uidSessions   map[string]int
	banFile       string
	evidence      map[evidenceSeat]*combatHistory

	matchHistory *matchHistory
}

func NewHub(w *World) *Hub {
	h := &Hub{World: w, Catalog: DefaultCatalog(w), Rooms: make(map[string]*Room), Started: time.Now(), MaxRooms: 64, lobby: make(map[string]RoomSummary), watchers: make(map[chan struct{}]struct{}), bans: make(map[string]BanEntry), uidSessions: make(map[string]int)}
	return h
}
func NewHubWithCatalog(catalog *Catalog) (*Hub, error) {
	if catalog == nil {
		return nil, errors.New("game catalog is required")
	}
	mapDefinition, ok := catalog.Map(catalog.DefaultMap)
	if !ok || mapDefinition.World == nil {
		return nil, errors.New("default map is unavailable")
	}
	mode, _, ok := catalog.NewMode(catalog.DefaultMode)
	if !ok {
		return nil, errors.New("default mode is unavailable")
	}
	if err := mode.ValidateMap(mapDefinition); err != nil {
		return nil, fmt.Errorf("default map and mode are incompatible: %w", err)
	}
	return &Hub{World: mapDefinition.World, Catalog: catalog, Rooms: make(map[string]*Room), Started: time.Now(), MaxRooms: 64, lobby: make(map[string]RoomSummary), watchers: make(map[chan struct{}]struct{}), bans: make(map[string]BanEntry), uidSessions: make(map[string]int)}, nil
}
func (h *Hub) world(r *Room) *World {
	base := h.baseWorld(r)
	if r == nil || base == nil {
		return base
	}
	if r.world == nil || r.baseWorld != base || r.world.revision != base.revision {
		r.baseWorld = base
		if len(base.Glass) == 0 {
			// Share read-only geometry, navigation and the collision grid.
			local := *base
			local.seen = make([]uint32, len(base.Colliders))
			local.queryID = 0
			local.routes = routeSearch{}
			r.world = &local
			return r.world
		}
		r.world = base.withGlass(func(change Event) {
			change["type"], change["round"] = "glass", r.Round
			h.broadcast(r, change)
		})
	}
	return r.world
}
func (h *Hub) baseWorld(r *Room) *World {
	if r != nil && r.Map != nil && h.Catalog != nil && r.Map.ID == h.Catalog.DefaultMap && h.World != nil {
		return h.World
	}
	if r != nil && r.Map != nil && r.Map.World != nil {
		return r.Map.World
	}
	return h.World
}
func (h *Hub) mapSpawns(r *Room) []Spawn {
	if r != nil && r.Map != nil && len(r.Map.Spawns) > 0 {
		return r.Map.Spawns
	}
	return Spawns
}
func (h *Hub) mode(r *Room) ModeRuntime {
	if r != nil && r.Mode != nil {
		return r.Mode
	}
	return TeamDeathmatch{}
}
func randomToken(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}
func newRoomID() string {
	b := make([]byte, 4)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return strings.ToUpper(hex.EncodeToString(b))
}
func cleanName(s string) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) > 20 {
		r = r[:20]
	}
	out := make([]rune, 0, len(r))
	for _, c := range r {
		if !unicode.IsControl(c) {
			out = append(out, c)
		}
	}
	if len(out) == 0 {
		return "干员"
	}
	return string(out)
}
func (h *Hub) Join(hello Hello, peer Peer) (Binding, error) {
	h.Lock()
	defer h.Unlock()
	uid, err := normalizeUID(hello.UID)
	if err != nil {
		return Binding{}, err
	}
	h.ensureIdentityState()
	sourceIP, err := NormalizeIP(hello.SourceIP)
	if err != nil {
		return Binding{}, err
	}
	if h.RequireUID && uid == "" {
		return Binding{}, errors.New("未读取到 B站 Toy SDK UID，请在 B站 Toy 页面登录后重试")
	}
	if h.RequireUID && !validToyUID(uid) {
		return Binding{}, errors.New("B站 Toy 身份格式无效，请从正式 Toy 页面重新登录")
	}
	if uid != "" && h.banActiveLocked(uid, time.Now()) {
		return Binding{}, errors.New("该账号已被封禁")
	}
	if h.ipBanActiveLocked(sourceIP, time.Now()) {
		return Binding{}, errors.New("该 IP 已被封禁")
	}
	if hello.Resume == "" && uid != "" && h.uidSessions[uid] > 0 {
		return Binding{}, errors.New("该账号已有连接，请先恢复或退出原有会话")
	}
	id := strings.ToUpper(strings.TrimSpace(hello.Room))
	room := h.Rooms[id]
	if hello.Resume != "" {
		if room == nil && hello.Quick {
			for _, candidate := range h.Rooms {
				for _, p := range candidate.Players {
					if !p.Bot && p.Token == hello.Resume {
						room = candidate
						break
					}
				}
				if room != nil {
					break
				}
			}
		}
		if room != nil {
			for _, p := range room.Players {
				if p.Bot || p.Token != hello.Resume || (p.Peer == nil && time.Since(p.Disconnected) > 20*time.Second) {
					continue
				}
				if p.UID != uid || (h.RequireUID && uid == "") {
					return Binding{}, errors.New("会话身份不匹配，请重新加入房间")
				}
				old := p.Peer
				now := time.Now()
				h.finishParticipation(room, p, "connection_replaced", nil, now)
				if old == nil && uid != "" {
					h.uidSessions[uid]++
				}
				p.Generation++
				p.Peer = peer
				p.setSnapshotOptions(hello)
				p.shotReceived, p.pendingShot = 0, nil
				p.WeaponProtocol = hello.WeaponProtocol
				p.sceneSync = hello.SceneSync
				if room.deploy != nil && !p.sceneSync {
					delete(room.deploy.waiting, p.ID)
				}
				p.SourceIP = sourceIP
				p.Disconnected = time.Time{}
				p.Input = Input{}
				p.AI = nil
				p.LastInput = now
				h.recordHistoryEvent(room, p, "resume", 0, nil, now)
				h.startParticipation(room, p, now)
				if old != nil {
					old.Close("已在另一客户端恢复会话")
				}
				h.migrate(room)
				h.welcome(room, p)
				h.broadcastRoom(room)
				return Binding{Room: room.ID, ID: p.ID, Generation: p.Generation, UID: p.UID}, nil
			}
		}
		return Binding{}, errors.New("会话已过期，请重新加入房间")
	}
	if hello.Quick {
		room = h.quickRoom(hello.MapID, hello.ModeID, hello.Difficulty)
		if room != nil {
			id = room.ID
		}
	}
	if (hello.Create && !hello.Quick) || (hello.Quick && room == nil) {
		if len(h.Rooms) >= h.MaxRooms {
			return Binding{}, errors.New("服务器房间已满")
		}
		for {
			id = newRoomID()
			if h.Rooms[id] == nil {
				break
			}
		}
		if h.Catalog == nil {
			return Binding{}, errors.New("游戏地图目录未配置")
		}
		mapID, modeID := hello.MapID, hello.ModeID
		if mapID == "" {
			mapID = h.Catalog.DefaultMap
		}
		if modeID == "" {
			modeID = h.Catalog.DefaultMode
		}
		mapDefinition, ok := h.Catalog.Map(mapID)
		if !ok || mapDefinition.World == nil {
			return Binding{}, errors.New("所选地图不可用")
		}
		mode, _, ok := h.Catalog.NewMode(modeID)
		if !ok {
			return Binding{}, errors.New("所选模式不可用")
		}
		if err := mode.ValidateMap(mapDefinition); err != nil {
			return Binding{}, fmt.Errorf("地图不支持所选模式：%w", err)
		}
		rules := mode.Rules()
		policy := StartByHost
		if hello.Quick {
			policy = StartAutomatic
		}
		room = &Room{ID: id, Map: &mapDefinition, Mode: mode, Capacity: rules.Capacity, StartPolicy: policy, Players: make(map[uint32]*Player), Phase: "lobby", Winner: -1, Created: time.Now(), TimeLimit: rules.TimeLimit, ScoreLimit: rules.ScoreLimit, Difficulty: hello.Difficulty}
		h.Rooms[id] = room
	}
	if room == nil {
		return Binding{}, errors.New("房间已结束，请刷新大厅后选择其他房间")
	}
	if humanCount(room) >= room.Capacity {
		return Binding{}, fmt.Errorf("房间已满（最多 %d 人）", room.Capacity)
	}
	rules := h.mode(room).Rules()
	counts := make([]int, rules.TeamCount)
	for _, p := range room.Players {
		if !p.Bot && p.Team >= 0 && p.Team < len(counts) {
			counts[p.Team]++
		}
	}
	team := h.mode(room).AssignTeam(counts)
	if team < -1 || team > 254 {
		return Binding{}, errors.New("模式返回了无效的队伍编号")
	}
	var seat *Player
	d, defusalRoom := room.Mode.(*defusal)
	for _, q := range room.Players {
		if !q.Bot || team < 0 || q.Team != team {
			continue
		}
		// A late join should consume an empty seat before removing a live bot.
		if seat == nil || !q.Alive || defusalRoom && (seat.ID == d.carrier || seat.ID == d.actionPlayer) {
			seat = q
		}
		if !defusalRoom || !q.Alive {
			break
		}
	}
	if seat != nil {
		if defusalRoom {
			d.release(seat)
		}
		delete(room.Players, seat.ID)
	}
	idNumber := h.nextID.Add(1)
	p := &Player{ID: idNumber, Name: cleanName(hello.Name), UID: uid, SourceIP: sourceIP, Team: team, Token: randomToken(24), Peer: peer, Generation: 1, WeaponProtocol: hello.WeaponProtocol, HP: 100, LastInput: time.Now()}
	// Automatic rooms can start before the first equip message arrives.
	if slot, ok := weaponSlots[hello.Primary]; ok && coopPrimary(slot) {
		if _, coop := room.Mode.(*zombieCoop); coop {
			p.Weapon = slot
		}
	}
	p.M200Build = hello.M200Build.normalized()
	p.RPKBuild = hello.RPKBuild.normalized()
	p.WeaponBuilds = normalizeExtendedBuilds(hello.WeaponBuilds)
	p.setSnapshotOptions(hello)
	p.sceneSync = hello.SceneSync
	room.Players[p.ID] = p
	h.recordHistoryEvent(room, p, "join", 0, nil, p.LastInput)
	h.startParticipation(room, p, p.LastInput)
	if uid != "" {
		h.uidSessions[uid]++
	}
	if room.Host == 0 {
		room.Host = p.ID
	}
	if room.Phase == "live" || room.Phase == "countdown" {
		// The first datagram snapshot is the joiner's authoritative initial
		// state. Do not broadcast spawn before welcome assigns the client ID.
		h.spawnState(room, p)
		if _, coop := room.Mode.(*zombieCoop); coop || inDefusal(room) {
			p.Alive, p.HP = false, 0
			p.Ammo, p.Reserve = [numWeapons]int{}, [numWeapons]int{}
		}
	}
	h.fillBots(room)
	h.welcome(room, p)
	if room.StartPolicy == StartAutomatic && (room.Phase == "lobby" || room.Phase == "over" && (!inDefusal(room) || dMatchFinished(room.Mode))) {
		h.startRound(room)
	}
	h.broadcastRoom(room)
	return Binding{Room: id, ID: p.ID, Generation: p.Generation, UID: p.UID}, nil
}
func (h *Hub) welcome(r *Room, p *Player) {
	p.sendWithLoadout(Event{"type": "welcome", "id": p.ID, "room": r.ID, "resume": p.Token, "inputSeq": p.Ack, "tickRate": TickRate, "snapshotRate": 30, "protocol": 1, "mapId": r.Map.ID, "mapVersion": r.Map.Version, "modeId": h.mode(r).Info().ID})
	p.Peer.Send(h.roomForTeam(r, p.Team))
}
func (h *Hub) roomEvent(r *Room) Event {
	players := make([]Event, 0, len(r.Players))
	ids := make([]int, 0, len(r.Players))
	for id := range r.Players {
		ids = append(ids, int(id))
	}
	sort.Ints(ids)
	for _, id := range ids {
		p := r.Players[uint32(id)]
		players = append(players, Event{"id": p.ID, "name": p.Name, "team": p.Team, "ready": p.Ready, "connected": p.Peer != nil || p.Bot, "bot": p.Bot, "kills": p.Kills, "deaths": p.Deaths, "score": p.Score})
	}
	mode := h.mode(r)
	state := mode.Snapshot(r)
	return Event{"type": "room", "deploying": r.deploy != nil, "progressRound": progressionRound(r), "glass": h.world(r).glassState(), "room": r.ID, "round": r.Round, "public": true, "host": r.Host, "startPolicy": r.StartPolicy, "phase": r.Phase, "mapId": r.Map.ID, "mapName": r.Map.Name, "mapVersion": r.Map.Version, "mapBounds": r.Map.World.Bounds, "clientScene": r.Map.ClientScene, "modeId": mode.Info().ID, "modeName": mode.Info().Name, "modeAdapter": mode.Info().ClientAdapter, "modeState": state, "capacity": r.Capacity, "teamCount": mode.Rules().TeamCount, "teamSize": mode.Rules().TeamSize, "players": players, "scores": r.Scores, "scoreLimit": r.ScoreLimit, "timeLimit": r.TimeLimit, "winner": r.Winner, "difficulty": roomDifficulty(r)}
}
func (h *Hub) broadcast(r *Room, e Event) {
	for _, p := range r.Players {
		if p.Peer != nil {
			p.Peer.Send(e)
		}
	}
}
func (h *Hub) broadcastExcept(r *Room, e Event, excluded uint32) {
	for _, p := range r.Players {
		if p.ID != excluded && p.Peer != nil {
			p.Peer.Send(e)
		}
	}
}
func (h *Hub) broadcastRoom(r *Room) {
	if inDefusal(r) {
		var views [2]Event
		for _, p := range r.Players {
			if p.Peer == nil {
				continue
			}
			if views[p.Team] == nil {
				views[p.Team] = h.roomForTeam(r, p.Team)
			}
			p.Peer.Send(views[p.Team])
		}
	} else {
		h.broadcast(r, h.roomEvent(r))
	}
	h.publishRoom(r)
}
func (h *Hub) bound(b Binding) (*Room, *Player) {
	r := h.Rooms[b.Room]
	if r == nil {
		return nil, nil
	}
	p := r.Players[b.ID]
	if p == nil || p.Generation != b.Generation || p.Peer == nil {
		return nil, nil
	}
	return r, p
}
func (h *Hub) Disconnect(b Binding) {
	h.Lock()
	defer h.Unlock()
	r, p := h.bound(b)
	if p == nil {
		return
	}
	now := time.Now()
	h.finishParticipation(r, p, "disconnected", nil, now)
	h.recordHistoryEvent(r, p, "disconnect", 0, nil, now)
	h.releaseUIDSessionLocked(p)
	if d, ok := r.Mode.(*defusal); ok {
		d.release(p)
	}
	p.Peer = nil
	p.pendingShot = nil
	p.Disconnected = now
	p.Input = Input{}
	h.migrate(r)
	h.broadcastRoom(r)
}
func (h *Hub) migrate(r *Room) {
	if p := r.Players[r.Host]; p != nil && p.Peer != nil {
		return
	}
	r.Host = 0
	for id, p := range r.Players {
		if p.Peer != nil && (r.Host == 0 || id < r.Host) {
			r.Host = id
		}
	}
}
func (h *Hub) Leave(b Binding) {
	h.Lock()
	defer h.Unlock()
	r, p := h.bound(b)
	if p == nil {
		return
	}
	if d, ok := r.Mode.(*defusal); ok {
		d.release(p)
	}
	now := time.Now()
	h.finishParticipation(r, p, "left", nil, now)
	h.recordHistoryEvent(r, p, "leave", 0, nil, now)
	delete(r.Players, p.ID)
	h.releaseUIDSessionLocked(p)
	h.fillBots(r)
	h.migrate(r)
	h.broadcastRoom(r)
	if humanCount(r) == 0 {
		delete(h.Rooms, r.ID)
		h.publishRoom(r)
	}
}
func (h *Hub) ApplyInput(b Binding, in Input) {
	if in.Type != "input" || !finite(in.Forward) || !finite(in.Right) || !finite(in.Yaw) || !finite(in.Pitch) || in.Seq == 0 {
		return
	}
	h.RLock()
	defer h.RUnlock()
	room := h.Rooms[b.Room]
	if room == nil {
		return
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	r, p := h.bound(b)
	if p == nil || in.Seq <= p.Ack || in.Seq-p.Ack > 1024 {
		return
	}
	p.Ack = in.Seq
	p.LastInput = time.Now()
	// A datagram from the previous round can arrive after the next spawn.
	// Retain the new view until the player can act again.
	if inDefusal(r) && (r.Phase == "countdown" || !p.Alive) {
		return
	}
	in.Forward = clamp(in.Forward, -1, 1)
	in.Right = clamp(in.Right, -1, 1)
	in.Pitch = clamp(in.Pitch, -1.5, 1.5)
	in.Yaw = math.Remainder(in.Yaw, 2*math.Pi)
	in.Buttons &= 31
	p.Input = in
	p.Yaw = in.Yaw
	p.Pitch = in.Pitch
}
func (h *Hub) Handle(b Binding, c Command) {
	h.RLock()
	defer h.RUnlock()
	room := h.Rooms[b.Room]
	if room == nil {
		return
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	r, p := h.bound(b)
	if p == nil {
		return
	}
	fail := func(s string) { p.Peer.Send(Event{"type": "error", "message": s}) }
	if d, ok := r.Mode.(*defusal); ok && d.actionPlayer == p.ID {
		switch c.Type {
		case "shot", "reload", "equip", "melee":
			d.cancel()
			h.broadcastRoom(r)
		}
	}
	switch c.Type {
	case "scene-ready":
		h.sceneReady(r, p, c.Round)
	case "ready":
		// Readiness never grants start authority. Older clients sending this
		// command cannot bypass the host's explicit start action.
		if r.Phase == "lobby" || r.Phase == "over" && (!inDefusal(r) || dMatchFinished(r.Mode)) {
			p.Ready = c.Ready
			h.broadcastRoom(r)
		}
	case "team":
		if r.Phase != "lobby" && (r.Phase != "over" || inDefusal(r) && !dMatchFinished(r.Mode)) {
			fail("对局中不能换队")
			return
		}
		rules := h.mode(r).Rules()
		if c.Team < 0 || c.Team >= rules.TeamCount {
			return
		}
		n := 0
		for _, q := range r.Players {
			if !q.Bot && q.Team == c.Team {
				n++
			}
		}
		if c.Team != p.Team && n >= rules.TeamSize {
			fail("该队伍已满")
			return
		}
		p.Team = c.Team
		p.Ready = false
		h.fillBots(r)
		h.broadcastRoom(r)
	case "start":
		if p.ID != r.Host {
			fail("只有房主可以开始对局")
			return
		}
		if r.Phase != "lobby" && (r.Phase != "over" || inDefusal(r) && !dMatchFinished(r.Mode)) {
			return
		}
		h.startRound(r)
		h.broadcastRoom(r)
	case "equip":
		p.updateLoadout(r.Phase, c)
		if i, ok := weaponSlots[c.Weapon]; ok && i != p.Weapon {
			if z, coop := r.Mode.(*zombieCoop); coop && !z.equip(r, p, i) {
				if seat := z.seats[p.ID]; seat != nil {
					p.Peer.Send(Event{"type": "equip-rejected", "requested": c.Weapon, "primary": Weapons[seat.primary].ID, "weapon": Weapons[p.Weapon].ID})
				}
				return
			}
			p.Weapon = i
			p.pendingShot = nil
			p.interruptReload()
			p.FireAt = math.Max(p.FireAt, h.Now+.35)
			p.Peer.Send(Event{"type": "equipped", "weapon": c.Weapon})
			return
		}
	case "loadout":
		p.updateLoadout(r.Phase, c)
	case "reload":
		if c.Weapon != "" && c.Weapon != Weapons[p.Weapon].ID {
			p.rejectReload(c.Nonce)
		} else if p.pendingShot != nil {
			p.pendingShot.reloadAfter = true
			p.pendingShot.reloadNonce = c.Nonce
		} else {
			h.startReload(r, p, c.Nonce)
		}
	case "shot":
		h.shoot(r, p, c)
	case "melee":
		h.melee(r, p, c)
	case "ping":
		if finite(c.Nonce) {
			p.Peer.Send(Event{"type": "pong", "nonce": c.Nonce, "tick": h.TickID})
		}
	default:
		if h.mode(r).HandleCommand(h, r, p, c) {
			return
		}
		fail("未知指令")
	}
}
func (h *Hub) startRound(r *Room) {
	// A host request or a direct join into an automatic room may arrive
	// while the last round is still being presented. Coalesce early starts.
	if r.Phase == "over" && h.Now < r.resultUntil {
		r.restartQueued = true
		return
	}
	r.restartQueued, r.resultUntil = false, 0
	h.fillBots(r)
	d, defusalRound := r.Mode.(*defusal)
	newMatch := defusalRound && d.matchFinished
	r.Round++
	// Recreate only this room's destructible state; map geometry is shared.
	if r.world != nil && r.world.glass != nil {
		r.world = nil
	}
	h.world(r)
	if !defusalRound || r.Round == 1 || newMatch {
		r.Scores = [2]int{}
	}
	r.Winner = -1
	r.Phase = "countdown"
	r.EndAt = h.Now + 3
	// Old-round positions must not reserve the new round's spawn points.
	for _, q := range r.Players {
		q.Alive = false
	}
	for _, q := range r.Players {
		if !defusalRound || r.Round == 1 || newMatch {
			q.Kills, q.Deaths, q.Score = 0, 0, 0
		}
		q.Input = Input{}
		q.History = nil
		h.spawn(r, q)
	}
	h.mode(r).OnRoundStart(h, r)
	if !defusalRound || r.Round == 1 || newMatch {
		h.beginDeployment(r)
	}
	h.broadcast(r, Event{"type": "round-start", "progressRound": progressionRound(r), "round": r.Round, "countdown": 3})
}
func (h *Hub) spawn(r *Room, p *Player) {
	h.spawnState(r, p)
	h.broadcastSpawn(r, p)
}
func (h *Hub) spawnState(r *Room, p *Player) {
	p.applyPendingLoadout()
	best, ok := h.mode(r).ChooseSpawn(h, r, p)
	if !ok {
		spawns := h.mapSpawns(r)
		if len(spawns) == 0 {
			return
		}
		best = spawns[0]
	}
	p.Motion = Motion{Pos: best.Pos.Add(Vec{0, .01, 0}), Ground: true}
	p.Yaw = best.Yaw
	p.Pitch = 0
	p.Input = Input{Yaw: best.Yaw}
	p.HP = 100
	p.Alive = true
	p.pendingShot = nil
	p.ReloadAt = 0
	p.RespawnAt = 0
	p.ProtectedUntil = h.Now + 1
	p.FireAt = h.Now + .5
	p.MeleeAt = 0
	p.HurtAt = h.Now
	p.SpawnAt, p.LastShotAt = h.Now, -99
	p.M200ADS = 0
	p.RPKADS = 0
	p.ExtendedADS = 0
	p.AI = nil
	for i, w := range Weapons {
		w = p.weapon(i)
		p.Ammo[i] = w.Mag
		if p.Bot {
			p.Ammo[i] = nativeBots.Weapons[w.ID].Mag
		}
		p.Reserve[i] = w.Reserve
	}
}
func (h *Hub) broadcastSpawn(r *Room, p *Player) {
	h.broadcast(r, Event{"type": "spawn", "id": p.ID, "x": p.Motion.Pos.X, "y": p.Motion.Pos.Y, "z": p.Motion.Pos.Z, "yaw": p.Yaw})
}

// prepareTick runs with exclusive membership access. Expiration can
// remove rooms, revoke UID reservations and replace players with bots.
func (h *Hub) prepareTick(now time.Time) bool {
	h.Lock()
	defer h.Unlock()
	h.Now = now.Sub(h.Started).Seconds()
	h.TickID++
	sampleCombat := h.evidence != nil && h.TickID%combatSampleInterval == 0
	if h.evidence != nil && h.TickID%(10*TickRate) == 0 {
		h.pruneCombatEvidence(now)
	}
	for id, r := range h.Rooms {
		z, coop := r.Mode.(*zombieCoop)
		grace := 20 * time.Second
		if coop {
			grace = time.Duration(z.rules.Room.ReconnectGraceSeconds) * time.Second
		}
		changed, connected := false, false
		for pid, p := range r.Players {
			connected = connected || p.Peer != nil
			if !p.Bot && p.Peer == nil && now.Sub(p.Disconnected) > grace {
				delete(r.Players, pid)
				h.releaseUIDSessionLocked(p)
				changed = true
			}
		}
		if humanCount(r) == 0 || (coop && !connected && z.emptySince > 0 && h.Now-z.emptySince >= z.rules.Room.EmptyRoomGraceSeconds) {
			delete(h.Rooms, id)
			h.publishRoom(r)
			continue
		}
		if changed {
			h.fillBots(r)
			h.migrate(r)
			h.broadcastRoom(r)
		}

	}
	return sampleCombat
}

func (h *Hub) tickRoom(r *Room, now time.Time, sampleCombat bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, coop := r.Mode.(*zombieCoop)
	if r.restartQueued && h.Now >= r.resultUntil {
		h.startRound(r)
		h.broadcastRoom(r)
	}
	h.updateDeployment(r)
	h.mode(r).Tick(h, r)
	if r.Phase == "countdown" && h.Now >= r.EndAt {
		r.Phase = "live"
		r.EndAt = h.Now + r.TimeLimit
		started := time.Now()
		for _, p := range r.Players {
			p.ProtectedUntil = h.Now + 1
			h.startParticipation(r, p, started)
		}
		h.broadcast(r, Event{"type": "live"})
		h.broadcastRoom(r)
	}
	if h.mode(r).Active(r) {
		for _, p := range r.Players {
			if !p.Alive {
				if p.RespawnAt > 0 && h.Now >= p.RespawnAt {
					h.spawn(r, p)
				}
				continue
			}
			if coop && p.Peer == nil {
				continue
			}
			if p.Bot || p.Peer == nil {
				h.botInput(r, p)
			}
			in := p.Input
			if !p.Bot && p.Peer != nil && now.Sub(p.LastInput) > 250*time.Millisecond {
				in.Forward = 0
				in.Right = 0
				in.Buttons = 0
			}
			mobility, adsMove := p.weaponMovement()
			h.world(r).moveWithSpeed(&p.Motion, in, mobility, adsMove)
			p.updateM200Aim(h.Now, in.Buttons)
			p.updateRPKAim(h.Now, in.Buttons)
			p.updateExtendedAim(in.Buttons)
			if sampleCombat && !coop && !p.Bot && p.Peer != nil {
				h.recordCombatSample(r, p, now)
			}
			if p.Motion.Pos.Y < -7 {
				h.kill(r, p, nil, false)
				continue
			}
			if !coop && !inDefusal(r) && p.HP < 100 && h.Now-p.HurtAt > 5 {
				p.HP = math.Min(100, p.HP+22*Step)
			}
			if p.ReloadAt > 0 && h.Now >= p.ReloadAt {
				w := p.weapon(p.Weapon)
				if p.AI != nil && (p.Bot || p.Peer == nil) {
					w.Mag = p.botWeapon().Mag
				}
				n := min(w.Mag-p.Ammo[p.Weapon], p.Reserve[p.Weapon])
				p.Ammo[p.Weapon] += n
				p.Reserve[p.Weapon] -= n
				p.ReloadAt = 0
			}
			if shot := p.pendingShot; shot != nil && h.Now+1e-6 >= p.FireAt {
				p.pendingShot = nil
				if h.Now-p.FireAt <= shotBufferWindow {
					w := p.weapon(p.Weapon)
					if w.ID == "m200" {
						w.Spread = p.m200Spread(h.Now)
					} else if w.ID == "rpk" {
						w.Spread = p.rpkSpread(h.Now)
					} else if isExtendedWeaponID(w.ID) {
						w.Spread = p.extendedSpread(h.Now)
					}
					h.shootWithRules(r, p, shot.command, w, nil, 0, 1)
				}
				if shot.reloadAfter {
					h.startReload(r, p, shot.reloadNonce)
				}
			}
		}
		if h.Now >= r.EndAt || h.mode(r).ShouldEnd(r) {
			h.end(r)
		}
	}
	for _, p := range r.Players {
		p.recordHistory(History{h.TickID, p.Motion.Pos, p.Motion.Crouch, p.Motion.Sliding, p.Alive})
	}
	if h.TickID%2 == 0 {
		snapshot := h.snapshot(r)
		var withAcks, compact []byte
		for _, p := range r.Players {
			if p.Peer != nil {
				packet := snapshot
				if p.shotAcks {
					if withAcks == nil {
						withAcks = snapshotWithShotAcks(r, snapshot)
					}
					packet = withAcks
					if p.compactSnapshots {
						if compact == nil {
							compact = compactSnapshot(withAcks)
						}
						packet = compact
					}
				}
				p.Peer.Snapshot(snapshotForWeaponProtocol(packet, p.WeaponProtocol))
			}
		}
	}
}

// Hold at most one trigger command through brief packet bunching. Do not
// bank firing time or carry a pending shot into another weapon or life.
const shotBufferWindow = 5 * Step

// A cancelled reload must never outlive its animation. Retain independent
// cooldowns, including a shot fired just before switching or going down.
func (p *Player) interruptReload() {
	if p.ReloadAt > 0 && p.FireAt == p.ReloadAt {
		p.FireAt = p.fireBeforeReload
	}
	p.ReloadAt = 0
}

func (p *Player) rejectReload(nonce float64) {
	if nonce > 0 && finite(nonce) && p.Peer != nil {
		p.Peer.Send(Event{"type": "reload-rejected", "nonce": nonce})
	}
}

func (h *Hub) startReload(r *Room, p *Player, nonce float64) {
	w := p.weapon(p.Weapon)
	if p.Alive && h.mode(r).Active(r) && p.ReloadAt == 0 && p.Ammo[p.Weapon] < w.Mag && p.Reserve[p.Weapon] > 0 {
		p.fireBeforeReload = p.FireAt
		p.ReloadAt = h.Now + w.Reload
		p.FireAt = p.ReloadAt
		h.broadcast(r, Event{"type": "reload", "id": p.ID, "duration": w.Reload})
	} else if p.ReloadAt == 0 {
		// A duplicate request while reloading is covered by the timer in snapshots.
		p.rejectReload(nonce)
	}
}

func (h *Hub) shoot(r *Room, p *Player, c Command) {
	if c.ShotSeq != 0 {
		if c.ShotSeq <= p.shotReceived {
			return
		}
		p.shotReceived = c.ShotSeq
	}
	w := p.weapon(p.Weapon)
	if c.Weapon != "" && c.Weapon != w.ID || !h.canShoot(r, p, c) || p.pendingShot != nil {
		return
	}
	if early := p.FireAt - h.Now; early > 1e-6 {
		if early <= shotBufferWindow {
			p.pendingShot = &bufferedShot{command: c}
		}
		return
	}
	if w.ID == "m200" {
		w.Spread = p.m200Spread(h.Now)
	} else if w.ID == "rpk" {
		w.Spread = p.rpkSpread(h.Now)
	} else if isExtendedWeaponID(w.ID) {
		w.Spread = p.extendedSpread(h.Now)
	}
	h.shootWithRules(r, p, c, w, nil, 0, 1)
}

func (h *Hub) canShoot(r *Room, p *Player, c Command) bool {
	return h.mode(r).Active(r) && p.Alive && finite(c.Yaw) && finite(c.Pitch) && p.ReloadAt == 0 && p.Ammo[p.Weapon] > 0
}

// Only the server's AI calls this with native bot ballistics. Human commands
// retain their existing weapon authority and cannot supply damage/spread rules.
func (h *Hub) shootWithRules(r *Room, p *Player, c Command, w Weapon, native *botWeapon, botSpread, damageScale float64) {
	if !h.canShoot(r, p, c) || h.Now+1e-6 < p.FireAt {
		return
	}
	p.Ammo[p.Weapon]--
	p.ProtectedUntil = h.Now
	start := h.Now
	if native == nil && p.FireAt > 0 && h.Now-p.FireAt <= Step+1e-6 {
		// Keep the weapon cadence when the simulation processes it up to
		// one tick late. Banking older time would allow a catch-up burst.
		start = p.FireAt
	}
	p.FireAt = start + w.Interval
	yaw, pitch := math.Remainder(c.Yaw, math.Pi*2), clamp(c.Pitch, -1.5, 1.5)
	if native == nil {
		p.Yaw, p.Pitch = yaw, pitch
	}
	p.LastShotAt = h.Now
	eye := 1.62
	if p.Motion.Crouch {
		eye = 1.04
	}
	if native != nil {
		eye = 1.6
		if p.Motion.Crouch {
			eye = 1.05
		}
	}
	origin := p.Motion.Pos.Add(Vec{0, eye, 0})
	dir := Vec{-math.Sin(yaw) * math.Cos(pitch), math.Sin(pitch), -math.Cos(yaw) * math.Cos(pitch)}
	h.broadcastExcept(r, Event{"type": "shot", "id": p.ID, "weapon": w.ID, "x": origin.X, "y": origin.Y, "z": origin.Z, "dx": dir.X, "dy": dir.Y, "dz": dir.Z}, p.ID)
	// Rewind target hitboxes at most 200 ms; shooter origin always comes from the server.
	tick := h.rewindTick(c.Tick)
	z, coop := r.Mode.(*zombieCoop)
	recordShot := h.evidence != nil && !coop && native == nil && !p.Bot && p.Peer != nil
	var archived historyShot
	if p.participation != nil && native == nil {
		archived.weapon = &p.participation.weapons[p.Weapon]
		archived.weapon.Shots++
	}
	var shot combatShot
	if recordShot {
		shot = combatShot{Round: r.Round, Tick: h.TickID, RewindTick: tick, Origin: origin, Yaw: yaw, Pitch: pitch, Weapon: w.ID}
	}
	for pellet := 0; pellet < w.Pellets; pellet++ {
		if !h.mode(r).Active(r) {
			break
		}
		d := dir
		if native != nil || (w.ID == "m200" || w.ID == "rpk" || isExtendedWeaponID(w.ID)) && w.Spread > 0 {
			// Native combat.fire samples a fresh uniform disk in the firing
			// direction's tangent plane, for rifles as well as every shotgun pellet.
			right := Vec{dir.Z, 0, -dir.X}
			if math.Abs(dir.Y) > .95 {
				right = Vec{0, -dir.Z, dir.Y}
			}
			right = right.Mul(1 / math.Sqrt(right.Dot(right)))
			up := Vec{dir.Y*right.Z - dir.Z*right.Y, dir.Z*right.X - dir.X*right.Z, dir.X*right.Y - dir.Y*right.X}
			angle, radius := 0.0, 0.0
			if native != nil {
				angle, radius = p.AI.random()*2*math.Pi, math.Sqrt(p.AI.random())*botSpread
			} else {
				angle, radius = mathrand.Float64()*2*math.Pi, math.Sqrt(mathrand.Float64())*w.Spread
			}
			d = dir.Add(right.Mul(math.Cos(angle) * radius)).Add(up.Mul(math.Sin(angle) * radius))
			d = d.Mul(1 / math.Sqrt(d.Dot(d)))
		} else if w.Spread > 0 {
			angle := float64(pellet) * 2.399963
			radius := w.Spread * math.Sqrt(float64(pellet+1)/float64(w.Pellets))
			d = d.Add(Vec{math.Cos(angle) * radius, math.Sin(angle) * radius, 0})
			d = d.Mul(1 / math.Sqrt(d.Dot(d)))
		}
		limit := h.world(r).Ray(origin, d, w.Range)
		var victim *Player
		head := false
		legs := false
		for _, q := range r.Players {
			if q.ID == p.ID || h.mode(r).Friendly(p, q) || !q.Alive || h.Now < q.ProtectedUntil {
				continue
			}
			state := q.atTick(tick)
			pos, crouch, sliding := state.Pos, state.Crouch, state.Sliding
			if !state.Alive {
				continue
			}
			height := 1.8
			if sliding {
				height = .95
			} else if crouch {
				height = 1.2
			}
			if n := rayBox(origin, d, [3]float64{pos.X - .3, pos.Y + .15, pos.Z - .3}, [3]float64{pos.X + .3, pos.Y + height - .3, pos.Z + .3}, limit); n >= 0 && n < limit {
				limit = n
				victim = q
				head = false
				legs = origin.Y+d.Y*n < pos.Y+height*.5
			}
			if n := raySphere(origin, d, pos.Add(Vec{0, height - .17, 0}), .19); n >= 0 && n < limit {
				limit = n
				victim = q
				head = true
				legs = false
			}
		}
		glassPower := 1.0
		if w.Pellets > 1 {
			glassPower = .8
		}
		glassScale := h.world(r).shootGlass(origin, d, limit, glassPower)
		if coop {
			if hit, head := z.shot(h, r, p, w, origin, d, limit, glassScale, tick); hit {
				archived.hitTarget(false, head)
			}
			continue
		}
		if victim != nil {
			human := !victim.Bot && victim.Peer != nil
			archived.hitTarget(human, head)
			if recordShot {
				if shot.PelletHits == 0 {
					shot.FirstVictimID = victim.ID
					shot.FirstDistance = limit
				}
				shot.PelletHits++
				if human {
					shot.HumanHits++
				}
				if head {
					shot.HeadHits++
				}
			}
			damage := w.damageAt(limit)
			if native != nil {
				falloff := clamp((limit-native.Range[0])/(native.Range[1]-native.Range[0]), 0, 1)
				if w.ID == "m200" {
					falloff *= falloff * (3 - 2*falloff)
				}
				damage = native.Damage[0] + (native.Damage[1]-native.Damage[0])*falloff
			}
			damage *= damageScale * glassScale
			if head {
				damage *= w.Head
			} else if w.ID == "m200" && legs {
				damage *= .9
			}
			h.damage(r, victim, p, damage, head, w.ID, origin.Add(d.Mul(limit)), d)
		}
	}
	if recordShot {
		h.recordCombatShot(r, p, shot)
	}
}
func (h *Hub) kill(r *Room, victim, killer *Player, head bool) {
	weapon := "fell"
	if killer != nil {
		weapon = Weapons[killer.Weapon].ID
	}
	h.killWithWeapon(r, victim, killer, head, weapon)
}
func (h *Hub) killWithWeapon(r *Room, victim, killer *Player, head bool, weapon string) {
	victim.Alive = false
	victim.pendingShot = nil
	victim.HP = 0
	victim.Deaths++
	victim.WeaponKillStreak = [numWeapons]int{}
	victim.ReloadAt = 0
	delay, respawns := h.mode(r).RespawnDelay(h, r, victim)
	if respawns {
		victim.RespawnAt = h.Now + math.Max(0, delay)
	} else {
		victim.RespawnAt = 0
	}
	victim.Motion.Vel = Vec{}
	killerID := uint32(0)
	kills := 0
	killEvent := Event{"type": "kill", "progressRound": progressionRound(r), "round": r.Round, "killer": uint32(0), "victim": victim.ID, "weapon": weapon, "head": head, "respawn": 3, "scores": r.Scores}
	if killer != nil {
		killerID = killer.ID
		killer.Kills++
		if killer.participation != nil && victim.ID != killer.ID && !victim.Bot && victim.Peer != nil {
			killer.participation.humanKills++
		}
		kills = killer.Kills
		killer.Score += 100
		if killer.ID != victim.ID {
			delta := victim.Motion.Pos.Sub(killer.Motion.Pos)
			killEvent["range"] = math.Sqrt(delta.Dot(delta))
			ads := killer.Input.Buttons&ButtonADS != 0
			if weapon == "m200" {
				ads = killer.M200ADS >= .5
			} else if weapon == "rpk" {
				ads = killer.RPKADS >= .5
			} else if isExtendedWeaponID(weapon) {
				ads = killer.ExtendedADS >= .5
			}
			killEvent["ads"] = ads
			killEvent["multikill"] = false
			if i, ok := weaponSlots[weapon]; ok {
				if killer.WeaponKillStreak[i] > 0 && h.Now-killer.LastWeaponKillAt[i] <= 4 {
					killer.WeaponKillStreak[i]++
				} else {
					killer.WeaponKillStreak[i] = 1
				}
				killer.LastWeaponKillAt[i] = h.Now
				killEvent["multikill"] = killer.WeaponKillStreak[i] >= 2
			}
		}
	}
	killEvent["kills"], killEvent["killer"] = kills, killerID
	h.mode(r).OnElimination(h, r, victim, killer, head, weapon)
	h.broadcast(r, killEvent)
	if h.mode(r).ShouldEnd(r) {
		h.end(r)
	}
}
func (h *Hub) end(r *Room) {
	if inDefusal(r) && !dMatchFinished(r.Mode) || !inDefusal(r) && r.Phase != "live" {
		return
	}
	r.Phase = "over"
	r.resultUntil = h.Now + h.mode(r).Rules().ResultSeconds
	if z, coop := r.Mode.(*zombieCoop); coop && z.result == "" {
		z.result = "任务超时"
	}
	outcome := h.mode(r).Outcome(r)
	r.Winner, r.WinnerPlayer = outcome.WinnerTeam, outcome.WinnerPlayer
	if h.matchHistory != nil {
		now := time.Now()
		result := &historyMatchResult{Scores: r.Scores, WinnerTeam: r.Winner, WinnerPlayer: r.WinnerPlayer, Label: outcome.Label}
		for _, p := range r.Players {
			h.finishParticipation(r, p, "completed", result, now)
		}
	}
	for _, p := range r.Players {
		p.Ready = p.Bot
		p.pendingShot = nil
	}
	h.broadcast(r, Event{"type": "round-end", "progressRound": progressionRound(r), "round": r.Round, "winner": r.Winner, "winnerPlayer": r.WinnerPlayer, "label": outcome.Label, "scores": r.Scores, "modeState": h.mode(r).Snapshot(r)})
	h.broadcastRoom(r)
}
func (h *Hub) Info() Event {
	h.Lock()
	defer h.Unlock()
	players, bots := 0, 0
	for _, r := range h.Rooms {
		for _, p := range r.Players {
			if p.Bot {
				bots++
			}
			if p.Peer != nil {
				players++
			}
		}
	}
	return Event{"status": "ok", "rooms": len(h.Rooms), "players": players, "tick": h.TickID, "tickRate": TickRate, "transport": "webtransport-http3"}
}
func (b Binding) String() string { return fmt.Sprintf("%s/%d", b.Room, b.ID) }
