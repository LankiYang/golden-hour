package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"

	"github.com/LankiYang/golden-hour/assets"
)

var catalogID = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)
var catalogVersion = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
var environmentColor = regexp.MustCompile(`^[0-9a-fA-F]{6}$`)
var contentSHA256 = regexp.MustCompile(`^[0-9a-f]{64}$`)

type MapDefinition struct {
	ID          string
	Name        string
	Version     string
	ClientScene string
	SceneAsset  string
	SceneSHA256 string
	SceneBytes  int
	Environment MapEnvironment
	World       *World
	Spawns      []Spawn
	Sites       map[string][][][5]float64
	Anchors     map[string][]Vec
	// nil retains automatic compatibility for legacy and local maps.
	AllowedModes []string
	hardpoints   []hardpointHill
}

type MapEnvironment struct {
	Background string  `json:"background,omitempty"`
	FogColor   string  `json:"fogColor,omitempty"`
	FogDensity float64 `json:"fogDensity,omitempty"`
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
	world.defaultBounds()
	anchorCopy := make(map[string][]Vec, len(anchors))
	for kind, points := range anchors {
		anchorCopy[kind] = append([]Vec(nil), points...)
	}
	definition := MapDefinition{ID: id, Name: name, Version: version, ClientScene: clientScene, World: world,
		Spawns: append([]Spawn(nil), spawns...), Anchors: anchorCopy}
	if err := validateMapDefinition(definition); err != nil {
		return MapDefinition{}, err
	}
	world.Build()
	return definition, nil
}

type ModeInfo struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	ClientAdapter string `json:"clientAdapter"`
}

type ModeRules struct {
	ResultSeconds float64 `json:"-"`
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
		if !catalogID.MatchString(definition.ID) || definition.Name == "" || !catalogVersion.MatchString(definition.Version) || !catalogID.MatchString(definition.ClientScene) || definition.World == nil {
			return nil, fmt.Errorf("invalid map definition %q", definition.ID)
		}
		if definition.ClientScene == "gltf" && definition.SceneAsset != fmt.Sprintf("assets/maps/%s/%s/scene.glb", definition.ID, definition.Version) {
			return nil, fmt.Errorf("map %q has an invalid scene asset path", definition.ID)
		}
		if len(definition.Spawns) == 0 {
			return nil, fmt.Errorf("map %q has no spawn points", definition.ID)
		}
		definition.World.defaultBounds()
		if err := validateMapDefinition(definition); err != nil {
			return nil, err
		}
		if definition.World.grid == nil {
			definition.World.Build()
		}
		if _, exists := c.maps[definition.ID]; exists {
			return nil, fmt.Errorf("duplicate map %q", definition.ID)
		}
		definition.Spawns = append([]Spawn(nil), definition.Spawns...)
		if definition.AllowedModes != nil {
			definition.AllowedModes = append([]string{}, definition.AllowedModes...)
		}
		c.maps[definition.ID] = definition
	}
	for _, registration := range modes {
		if !catalogID.MatchString(registration.Info.ID) || registration.Info.Name == "" || !catalogID.MatchString(registration.Info.ClientAdapter) || registration.New == nil {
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
		if rules.Capacity < 1 || rules.Capacity > 10 || rules.TeamCount < 1 || rules.TeamCount > 2 || rules.TeamSize < 1 || rules.TeamCount*rules.TeamSize > rules.Capacity || !finite(rules.TimeLimit) || rules.TimeLimit <= 0 || rules.ScoreLimit < 0 || !finite(rules.ResultSeconds) || rules.ResultSeconds < 0 {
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
		if definition.AllowedModes != nil {
			for _, modeID := range definition.AllowedModes {
				registration, ok := c.modes[modeID]
				if !ok || c.compatible[mapID][modeID] {
					return nil, fmt.Errorf("map %q has unknown or duplicate mode %q", mapID, modeID)
				}
				if err := registration.New().ValidateMap(definition); err != nil {
					return nil, fmt.Errorf("map %q cannot host %q: %w", mapID, modeID, err)
				}
				c.compatible[mapID][modeID] = true
			}
		} else {
			for modeID, registration := range c.modes {
				if registration.New().ValidateMap(definition) == nil {
					c.compatible[mapID][modeID] = true
				}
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
	if world == nil || len(world.Colliders) == 0 || len(world.Colliders) > 20000 || len(world.Nodes) > 10000 ||
		!finite(world.Bounds.MinX) || !finite(world.Bounds.MaxX) || !finite(world.Bounds.MinZ) || !finite(world.Bounds.MaxZ) ||
		world.Bounds.MinX >= world.Bounds.MaxX || world.Bounds.MinZ >= world.Bounds.MaxZ {
		return fmt.Errorf("map %q has invalid world bounds or geometry", definition.ID)
	}
	if definition.ClientScene == "gltf" && definition.SceneAsset != "" && (!contentSHA256.MatchString(definition.SceneSHA256) || definition.SceneBytes < 20 || definition.SceneBytes > 64*1024*1024 || !environmentColor.MatchString(definition.Environment.Background) || !environmentColor.MatchString(definition.Environment.FogColor)) {
		return fmt.Errorf("map %q has missing or invalid baked scene metadata", definition.ID)
	}
	if err := validateGlass(world.Glass); err != nil {
		return fmt.Errorf("map %q: %w", definition.ID, err)
	}
	gridCells := 0.0
	geometry := append([]Collider(nil), world.Colliders...)
	for _, pane := range world.Glass {
		geometry = append(geometry, pane.collider())
	}
	for i, collider := range geometry {
		for axis := range 3 {
			if !finite(collider.Min[axis]) || !finite(collider.Max[axis]) || collider.Min[axis] > collider.Max[axis] || math.Abs(collider.Min[axis]) > 10000 || math.Abs(collider.Max[axis]) > 10000 {
				return fmt.Errorf("map %q has invalid collider %d", definition.ID, i)
			}
		}
		if !finite(collider.Yaw) {
			return fmt.Errorf("map %q has invalid collider %d", definition.ID, i)
		}
		x0, x1, z0, z1 := collider.worldBounds()
		gridCells += (math.Floor(x1/4) - math.Floor(x0/4) + 1) * (math.Floor(z1/4) - math.Floor(z0/4) + 1)
		if gridCells > 1000000 {
			return fmt.Errorf("map %q exceeds the collision grid budget", definition.ID)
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
	for _, color := range []string{definition.Environment.Background, definition.Environment.FogColor} {
		if color != "" && !environmentColor.MatchString(color) {
			return fmt.Errorf("map %q has an invalid environment color", definition.ID)
		}
	}
	if !finite(definition.Environment.FogDensity) || definition.Environment.FogDensity < 0 || definition.Environment.FogDensity > 1 {
		return fmt.Errorf("map %q has an invalid fog density", definition.ID)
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
		"clientScene": definition.ClientScene, "sceneAsset": definition.SceneAsset, "sceneSHA256": definition.SceneSHA256, "sceneBytes": definition.SceneBytes, "environment": definition.Environment, "bounds": definition.World.Bounds,
		"requireSupport": definition.World.requireSupport, "colliders": definition.World.Colliders, "nodes": definition.World.Nodes, "glass": definition.World.Glass,
		"spawns": definition.Spawns, "anchors": definition.Anchors, "sites": definition.Sites}, true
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
		maps = append(maps, MapInfo{ID: definition.ID, Name: definition.Name, Version: definition.Version, ClientScene: definition.ClientScene, SceneAsset: definition.SceneAsset, SceneSHA256: definition.SceneSHA256, SceneBytes: definition.SceneBytes, Environment: definition.Environment, Modes: compatible})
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
	ID          string         `json:"id"`
	Name        string         `json:"name"`
	Version     string         `json:"version"`
	ClientScene string         `json:"clientScene"`
	SceneAsset  string         `json:"sceneAsset"`
	SceneSHA256 string         `json:"sceneSHA256"`
	SceneBytes  int            `json:"sceneBytes"`
	Environment MapEnvironment `json:"environment"`
	Modes       []string       `json:"modes"`
}

func DefaultCatalog(world *World) *Catalog {
	if world == nil {
		return nil
	}
	catalog, err := bundledCatalog(world, nil, nil)
	if err != nil {
		panic(err)
	}
	return catalog
}

func bundledCatalog(world *World, extraMaps []MapDefinition, extraModes []ModeRegistration) (*Catalog, error) {
	registry, err := readRegistry(assets.Maps)
	if err != nil {
		return nil, err
	}
	definitions, defaultMap, defaultMode, err := loadRegisteredMaps(assets.Maps, registry)
	if err != nil {
		return nil, err
	}
	for i := range definitions {
		if world != nil && definitions[i].ID == "hotel" {
			definitions[i].World = world
		}
	}
	return NewCatalog(append(definitions, extraMaps...), append(registry.teamModes(), extraModes...), defaultMap, defaultMode)
}

func (registry mapRegistry) teamModes() []ModeRegistration {
	modes := []ModeRegistration{
		{Info: (TeamDeathmatch{}).Info(), New: func() ModeRuntime { return TeamDeathmatch{} }},
		{Info: (*hardpoint).Info(nil), New: func() ModeRuntime { return &hardpoint{} }},
	}
	for _, variant := range registry.TeamVariants {
		modes = append(modes, ModeRegistration{Info: variant.Info(), New: func() ModeRuntime { return variant }})
	}
	return modes
}

type TeamDeathmatch struct{}

func (TeamDeathmatch) Info() ModeInfo {
	return ModeInfo{ID: "tdm", Name: "团队死斗", ClientAdapter: "teams"}
}
func (TeamDeathmatch) Rules() ModeRules {
	return ModeRules{Capacity: 10, TeamCount: 2, TeamSize: 5, TimeLimit: 480, ScoreLimit: 40, BotFill: true}
}
func (TeamDeathmatch) ValidateMap(definition MapDefinition) error {
	if len(definition.Sites) > 0 {
		return errors.New("此地图仅支持爆破模式")
	}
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
	best, value, bestOccupied := spawns[0], -1.0, true
	for i, spawn := range spawns {
		if spawn.Team != p.Team || world.blocked(spawn.Pos.Add(Vec{0, .015, 0}), 1.8) {
			continue
		}
		distance, occupied := 100.0, false
		for _, other := range r.Players {
			if other.ID == p.ID || !other.Alive {
				continue
			}
			separation := math.Hypot(other.Motion.Pos.X-spawn.Pos.X, other.Motion.Pos.Z-spawn.Pos.Z)
			if separation < 1.2 && math.Abs(other.Motion.Pos.Y-spawn.Pos.Y) < 2 {
				occupied = true
			}
			if !h.mode(r).Friendly(p, other) {
				distance = math.Min(distance, separation)
			}
		}
		score := distance + float64((int(h.TickID)+int(p.ID)+i)%7)*.1
		// Enemy distance alone sends the whole team to the same safest point.
		// Prefer a free seat, retaining the safest fallback if all are occupied.
		if value < 0 || (bestOccupied && !occupied) || occupied == bestOccupied && score > value {
			best, value, bestOccupied = spawn, score, occupied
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
