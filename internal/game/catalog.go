package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"
)

var catalogID = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)
var catalogVersion = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

type MapDefinition struct {
	ID          string
	Name        string
	Version     string
	ClientScene string
	World       *World
	Spawns      []Spawn
	Anchors     map[string][]Vec
}

func LoadMapDefinition(id, name, version, clientScene string, worldJSON []byte, spawns []Spawn, anchors map[string][]Vec) (MapDefinition, error) {
	if !catalogID.MatchString(id) || name == "" || !catalogVersion.MatchString(version) || !catalogID.MatchString(clientScene) {
		return MapDefinition{}, fmt.Errorf("invalid map metadata %q", id)
	}
	world := new(World)
	if err := json.Unmarshal(worldJSON, world); err != nil {
		return MapDefinition{}, fmt.Errorf("decode map %q: %w", id, err)
	}
	if len(world.Colliders) == 0 || len(spawns) == 0 {
		return MapDefinition{}, fmt.Errorf("map %q needs colliders and spawn points", id)
	}
	world.Build()
	anchorCopy := make(map[string][]Vec, len(anchors))
	for kind, points := range anchors {
		anchorCopy[kind] = append([]Vec(nil), points...)
	}
	definition := MapDefinition{ID: id, Name: name, Version: version, ClientScene: clientScene, World: world,
		Spawns: append([]Spawn(nil), spawns...), Anchors: anchorCopy}
	if err := validateMapDefinition(definition); err != nil {
		return MapDefinition{}, err
	}
	return definition, nil
}

type ModeInfo struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	ClientAdapter string `json:"clientAdapter"`
}

type ModeRules struct {
	// Capacity and TeamCount are bounded by the current 10-player binary snapshot.
	Capacity   int     `json:"capacity"`
	TeamCount  int     `json:"teamCount"`
	TeamSize   int     `json:"teamSize"`
	TimeLimit  float64 `json:"timeLimit"`
	ScoreLimit int     `json:"scoreLimit"`
	BotFill    bool    `json:"botFill"`
}

type ModeOutcome struct {
	WinnerTeam   int
	WinnerPlayer uint32
	Label        string
}

// ModeRuntime is created once per room. Mode-specific objective state belongs
// to that instance; shared movement, weapons and transport remain in the Hub.
type ModeRuntime interface {
	Info() ModeInfo
	Rules() ModeRules
	ValidateMap(MapDefinition) error
	AssignTeam(counts []int) int
	Friendly(a, b *Player) bool
	ChooseSpawn(*Hub, *Room, *Player) (Spawn, bool)
	Active(*Room) bool
	OnRoundStart(*Hub, *Room)
	Tick(*Hub, *Room)
	HandleCommand(*Hub, *Room, *Player, Command) bool
	RespawnDelay(*Hub, *Room, *Player) (float64, bool)
	OnElimination(*Hub, *Room, *Player, *Player, bool, string)
	ShouldEnd(*Room) bool
	Outcome(*Room) ModeOutcome
	Snapshot(*Room) Event
}

type ModeRegistration struct {
	Info ModeInfo
	New  func() ModeRuntime
}

type Catalog struct {
	maps        map[string]MapDefinition
	modes       map[string]ModeRegistration
	compatible  map[string]map[string]bool
	DefaultMap  string
	DefaultMode string
}

func NewCatalog(maps []MapDefinition, modes []ModeRegistration, defaultMap, defaultMode string) (*Catalog, error) {
	c := &Catalog{maps: make(map[string]MapDefinition, len(maps)), modes: make(map[string]ModeRegistration, len(modes)), compatible: make(map[string]map[string]bool, len(maps)), DefaultMap: defaultMap, DefaultMode: defaultMode}
	for _, definition := range maps {
		if !catalogID.MatchString(definition.ID) || definition.Name == "" || !catalogVersion.MatchString(definition.Version) || definition.ClientScene == "" || definition.World == nil {
			return nil, fmt.Errorf("invalid map definition %q", definition.ID)
		}
		if len(definition.Spawns) == 0 {
			return nil, fmt.Errorf("map %q has no spawn points", definition.ID)
		}
		if definition.World.grid == nil {
			definition.World.Build()
		}
		if err := validateMapDefinition(definition); err != nil {
			return nil, err
		}
		if _, exists := c.maps[definition.ID]; exists {
			return nil, fmt.Errorf("duplicate map %q", definition.ID)
		}
		definition.Spawns = append([]Spawn(nil), definition.Spawns...)
		c.maps[definition.ID] = definition
	}
	for _, registration := range modes {
		if !catalogID.MatchString(registration.Info.ID) || registration.Info.Name == "" || registration.Info.ClientAdapter == "" || registration.New == nil {
			return nil, fmt.Errorf("invalid mode definition %q", registration.Info.ID)
		}
		if _, exists := c.modes[registration.Info.ID]; exists {
			return nil, fmt.Errorf("duplicate mode %q", registration.Info.ID)
		}
		runtime := registration.New()
		if runtime == nil || runtime.Info() != registration.Info {
			return nil, fmt.Errorf("mode factory %q returned a mismatched runtime", registration.Info.ID)
		}
		rules := runtime.Rules()
		if rules.Capacity < 1 || rules.Capacity > 10 || rules.TeamCount < 1 || rules.TeamCount > 2 || rules.TeamSize < 1 || rules.TeamCount*rules.TeamSize > rules.Capacity || rules.TimeLimit <= 0 || rules.ScoreLimit < 0 {
			return nil, fmt.Errorf("mode %q has invalid rules", registration.Info.ID)
		}
		c.modes[registration.Info.ID] = registration
	}
	if _, ok := c.maps[defaultMap]; !ok {
		return nil, fmt.Errorf("default map %q is not registered", defaultMap)
	}
	if _, ok := c.modes[defaultMode]; !ok {
		return nil, fmt.Errorf("default mode %q is not registered", defaultMode)
	}
	for mapID, definition := range c.maps {
		c.compatible[mapID] = make(map[string]bool)
		for modeID, registration := range c.modes {
			if registration.New().ValidateMap(definition) == nil {
				c.compatible[mapID][modeID] = true
			}
		}
		if len(c.compatible[mapID]) == 0 {
			return nil, fmt.Errorf("map %q has no compatible registered modes", mapID)
		}
	}
	if !c.compatible[defaultMap][defaultMode] {
		return nil, fmt.Errorf("default mode %q is incompatible with map %q", defaultMode, defaultMap)
	}
	return c, nil
}

func validateMapDefinition(definition MapDefinition) error {
	world := definition.World
	for i, collider := range world.Colliders {
		for axis := range 3 {
			if !finite(collider.Min[axis]) || !finite(collider.Max[axis]) || collider.Min[axis] > collider.Max[axis] {
				return fmt.Errorf("map %q has invalid collider %d", definition.ID, i)
			}
		}
	}
	for i, node := range world.Nodes {
		for _, value := range node.Pos {
			if !finite(value) {
				return fmt.Errorf("map %q has invalid navigation node %d", definition.ID, i)
			}
		}
		for _, link := range node.Links {
			if link < 0 || link >= len(world.Nodes) || link == i {
				return fmt.Errorf("map %q has invalid navigation link at node %d", definition.ID, i)
			}
		}
	}
	for i, spawn := range definition.Spawns {
		if !finite(spawn.Pos.X) || !finite(spawn.Pos.Y) || !finite(spawn.Pos.Z) || !finite(spawn.Yaw) || spawn.Team < 0 || spawn.Team > 1 {
			return fmt.Errorf("map %q has invalid spawn %d", definition.ID, i)
		}
		if spawn.Pos.X < world.Bounds.MinX || spawn.Pos.X > world.Bounds.MaxX || spawn.Pos.Z < world.Bounds.MinZ || spawn.Pos.Z > world.Bounds.MaxZ {
			return fmt.Errorf("map %q has spawn %d outside its bounds", definition.ID, i)
		}
	}
	for kind, points := range definition.Anchors {
		if kind == "" || len(points) == 0 {
			return fmt.Errorf("map %q has an empty gameplay anchor %q", definition.ID, kind)
		}
		for _, point := range points {
			if !finite(point.X) || !finite(point.Y) || !finite(point.Z) || point.X < world.Bounds.MinX || point.X > world.Bounds.MaxX || point.Z < world.Bounds.MinZ || point.Z > world.Bounds.MaxZ {
				return fmt.Errorf("map %q has an invalid gameplay anchor %q", definition.ID, kind)
			}
		}
	}
	return nil
}

func (c *Catalog) Map(id string) (MapDefinition, bool) {
	if c == nil {
		return MapDefinition{}, false
	}
	definition, ok := c.maps[id]
	return definition, ok
}

func (c *Catalog) NewMode(id string) (ModeRuntime, ModeInfo, bool) {
	if c == nil {
		return nil, ModeInfo{}, false
	}
	registration, ok := c.modes[id]
	if !ok {
		return nil, ModeInfo{}, false
	}
	return registration.New(), registration.Info, true
}

func (c *Catalog) Supports(mapID, modeID string) bool {
	return c != nil && c.compatible[mapID][modeID]
}

func (c *Catalog) PublicMap(id string) (Event, bool) {
	definition, ok := c.Map(id)
	if !ok || definition.World == nil {
		return nil, false
	}
	return Event{"mapId": definition.ID, "name": definition.Name, "version": definition.Version,
		"clientScene": definition.ClientScene, "bounds": definition.World.Bounds,
		"colliders": definition.World.Colliders, "nodes": definition.World.Nodes,
		"spawns": definition.Spawns, "anchors": definition.Anchors}, true
}

func (c *Catalog) Public() Event {
	if c == nil {
		return Event{"maps": []MapInfo{}, "modes": []ModeInfo{}}
	}
	maps := make([]MapInfo, 0, len(c.maps))
	for _, definition := range c.maps {
		compatible := make([]string, 0, len(c.compatible[definition.ID]))
		for modeID := range c.compatible[definition.ID] {
			compatible = append(compatible, modeID)
		}
		sort.Strings(compatible)
		maps = append(maps, MapInfo{ID: definition.ID, Name: definition.Name, Version: definition.Version, ClientScene: definition.ClientScene, Modes: compatible})
	}
	modeInfos := make([]ModeInfo, 0, len(c.modes))
	for _, registration := range c.modes {
		modeInfos = append(modeInfos, registration.Info)
	}
	sort.Slice(maps, func(i, j int) bool { return maps[i].ID < maps[j].ID })
	sort.Slice(modeInfos, func(i, j int) bool { return modeInfos[i].ID < modeInfos[j].ID })
	return Event{"defaultMap": c.DefaultMap, "defaultMode": c.DefaultMode, "maps": maps, "modes": modeInfos}
}

type MapInfo struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Version     string   `json:"version"`
	ClientScene string   `json:"clientScene"`
	Modes       []string `json:"modes"`
}

func DefaultCatalog(world *World) *Catalog {
	if world == nil {
		return nil
	}
	catalog, err := NewCatalog(
		[]MapDefinition{{ID: "hotel", Name: "暮色酒店", Version: "1", ClientScene: "hotel", World: world, Spawns: Spawns}},
		[]ModeRegistration{{Info: ModeInfo{ID: "tdm", Name: "团队死斗", ClientAdapter: "teams"}, New: func() ModeRuntime { return TeamDeathmatch{} }}},
		"hotel", "tdm",
	)
	if err != nil {
		panic(err)
	}
	return catalog
}

type TeamDeathmatch struct{}

func (TeamDeathmatch) Info() ModeInfo {
	return ModeInfo{ID: "tdm", Name: "团队死斗", ClientAdapter: "teams"}
}
func (TeamDeathmatch) Rules() ModeRules {
	return ModeRules{Capacity: 10, TeamCount: 2, TeamSize: 5, TimeLimit: 480, ScoreLimit: 40, BotFill: true}
}
func (TeamDeathmatch) ValidateMap(definition MapDefinition) error {
	teams := make(map[int]bool, 2)
	for _, spawn := range definition.Spawns {
		if spawn.Team >= 0 && spawn.Team < 2 {
			teams[spawn.Team] = true
		}
	}
	if !teams[0] || !teams[1] {
		return errors.New("团队死斗地图必须有双方出生点")
	}
	return nil
}
func (TeamDeathmatch) AssignTeam(counts []int) int {
	if len(counts) < 2 || counts[0] <= counts[1] {
		return 0
	}
	return 1
}
func (TeamDeathmatch) Friendly(a, b *Player) bool { return a.Team == b.Team }
func (TeamDeathmatch) ChooseSpawn(h *Hub, r *Room, p *Player) (Spawn, bool) {
	spawns := h.mapSpawns(r)
	world := h.world(r)
	if len(spawns) == 0 || world == nil {
		return Spawn{}, false
	}
	best, value := spawns[0], -1.0
	for i, spawn := range spawns {
		if spawn.Team != p.Team || world.blocked(spawn.Pos.Add(Vec{0, .015, 0}), 1.8) {
			continue
		}
		distance := 100.0
		for _, other := range r.Players {
			if other.ID != p.ID && other.Alive && !h.mode(r).Friendly(p, other) {
				distance = math.Min(distance, math.Hypot(other.Motion.Pos.X-spawn.Pos.X, other.Motion.Pos.Z-spawn.Pos.Z))
			}
		}
		score := distance + float64((int(h.TickID)+int(p.ID)+i)%7)*.1
		if score > value {
			best, value = spawn, score
		}
	}
	return best, value >= 0
}
func (TeamDeathmatch) Active(r *Room) bool                               { return r.Phase == "live" }
func (TeamDeathmatch) OnRoundStart(*Hub, *Room)                          {}
func (TeamDeathmatch) Tick(*Hub, *Room)                                  {}
func (TeamDeathmatch) HandleCommand(*Hub, *Room, *Player, Command) bool  { return false }
func (TeamDeathmatch) RespawnDelay(*Hub, *Room, *Player) (float64, bool) { return 3, true }
func (TeamDeathmatch) OnElimination(h *Hub, r *Room, victim, killer *Player, _ bool, _ string) {
	if killer != nil {
		r.Scores[killer.Team]++
	} else {
		r.Scores[1-victim.Team]++
	}
}
func (TeamDeathmatch) ShouldEnd(r *Room) bool {
	return r.Scores[0] >= r.ScoreLimit || r.Scores[1] >= r.ScoreLimit
}
func (TeamDeathmatch) Outcome(r *Room) ModeOutcome {
	winner := -1
	if r.Scores[0] > r.Scores[1] {
		winner = 0
	} else if r.Scores[1] > r.Scores[0] {
		winner = 1
	}
	return ModeOutcome{WinnerTeam: winner}
}
func (TeamDeathmatch) Snapshot(*Room) Event { return nil }
