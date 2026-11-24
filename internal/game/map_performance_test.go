package game

import (
	"testing"
	"time"
)

// Keep current bundled maps in this benchmark as the content registry grows.
func BenchmarkMapWork(b *testing.B) {
	definitions, _, _, err := LoadBundledMaps()
	if err != nil {
		b.Fatal(err)
	}
	for _, definition := range definitions {
		b.Run(definition.ID, func(b *testing.B) {
			w := definition.World
			from, to := definition.Spawns[0].Pos, definition.Spawns[len(definition.Spawns)-1].Pos
			b.Run("Route", func(b *testing.B) {
				b.ReportAllocs()
				for i := 0; i < b.N; i++ {
					w.route(from, to)
				}
			})
			b.Run("Sight", func(b *testing.B) {
				b.ReportAllocs()
				for i := 0; i < b.N; i++ {
					n := w.Nodes[i%len(w.Nodes)].Vec()
					w.visible(from.Add(Vec{0, 1.6, 0}), n.Add(Vec{0, 1.6, 0}))
				}
			})
			b.Run("RoomTick", func(b *testing.B) {
				h := NewHub(Hotel())
				modeID := "tdm"
				if len(definition.Sites) > 0 {
					modeID = "defusal"
				}
				binding, err := h.Join(Hello{Create: true, MapID: definition.ID, ModeID: modeID}, &benchPeer{})
				if err != nil {
					b.Fatal(err)
				}
				r := h.Rooms[binding.Room]
				h.Handle(binding, Command{Type: "start"})
				r.ScoreLimit, r.TimeLimit = int(^uint(0)>>1), 1e12
				b.ReportAllocs()
				b.ResetTimer()
				for i := 0; i < b.N; i++ {
					if inDefusal(r) && dMatchFinished(r.Mode) {
						h.Handle(binding, Command{Type: "start"})
					}
					h.Tick(h.Started.Add(time.Duration(i+241) * time.Second / 60))
				}
			})
		})
	}
}
