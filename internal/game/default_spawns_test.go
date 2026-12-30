package game

import "encoding/json"

// Historical hotel fixtures only. Live rooms always spawn from their own map.
var Spawns = defaultSpawns()

func defaultSpawns() []Spawn {
	data := registeredMapJSON("", "gameplay.json")
	var gameplay mapGameplay
	if err := json.Unmarshal(data, &gameplay); err != nil {
		panic(err)
	}
	spawns := make([]Spawn, 0, len(gameplay.Spawns))
	for _, spawn := range gameplay.Spawns {
		spawns = append(spawns, Spawn{Pos: Vec{spawn.Pos[0], spawn.Pos[1], spawn.Pos[2]}, Yaw: spawn.Yaw, Team: spawn.Team, Role: spawn.Role})
	}
	return spawns
}
