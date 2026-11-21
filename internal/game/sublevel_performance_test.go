package game

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/LankiYang/golden-hour/assets"
)

// Compare the preserved small hall and the expanded map with identical
// authoritative TDM rules, nine bots, snapshot frequency and a discard peer.
func BenchmarkSublevelRoomTick(b *testing.B) {
	for _, version := range []string{"2", "3", "4"} {
		b.Run("v"+version, func(b *testing.B) {
			prefix := "maps/sublevel-07/" + version + "/"
			world, err := assets.Maps.ReadFile(prefix + "world.json")
			if err != nil {
				b.Fatal(err)
			}
			data, err := assets.Maps.ReadFile(prefix + "gameplay.json")
			if err != nil {
				b.Fatal(err)
			}
			var gameplay mapGameplay
			if err := json.Unmarshal(data, &gameplay); err != nil {
				b.Fatal(err)
			}
			spawns := make([]Spawn, 0, len(gameplay.Spawns))
			for _, p := range gameplay.Spawns {
				spawns = append(spawns, Spawn{Pos: Vec{p.Pos[0], p.Pos[1], p.Pos[2]}, Yaw: p.Yaw, Team: p.Team})
			}
			definition, err := LoadMapDefinition("sublevel-07", "Sublevel benchmark", version, "benchmark", world, spawns, nil)
			if err != nil {
				b.Fatal(err)
			}
			catalog, err := NewCatalog([]MapDefinition{definition}, []ModeRegistration{{Info: TeamDeathmatch{}.Info(), New: func() ModeRuntime { return TeamDeathmatch{} }}}, "sublevel-07", "tdm")
			if err != nil {
				b.Fatal(err)
			}
			h, err := NewHubWithCatalog(catalog)
			if err != nil {
				b.Fatal(err)
			}
			binding, err := h.Join(Hello{Create: true, MapID: "sublevel-07", ModeID: "tdm"}, &benchPeer{})
			if err != nil {
				b.Fatal(err)
			}
			r := h.Rooms[binding.Room]
			h.Handle(binding, Command{Type: "start"})
			r.ScoreLimit = int(^uint(0) >> 1)
			r.TimeLimit = 1e12
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				h.Tick(h.Started.Add(time.Duration(i+241) * time.Second / 60))
			}
		})
	}
}
