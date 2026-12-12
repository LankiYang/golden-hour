package game

import (
	"os"
	"sort"
	"testing"
	"time"
)

func TestCordonMeasure(t *testing.T) {
	if os.Getenv("CORDON_SIM") == "" {
		t.Skip("set CORDON_SIM=1 for idle pressure sample")
	}
	h, err := NewLocalHub("../..")
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"cordon-halsey", "cordon-field"} {
		for _, mode := range []string{"cordon", "cordon-relay"} {
			var hit, down []float64
			for range 20 {
				host, err := h.Join(Hello{Create: true, Name: "Test", ModeID: mode, MapID: id, Difficulty: "normal"}, &testPeer{})
				if err != nil {
					t.Fatal(err)
				}
				room := h.Rooms[host.Room]
				h.Handle(host, Command{Type: "start"})
				p := room.Players[host.ID]
				start := h.Now + 3
				first := 45.
				for range 48 * 60 {
					h.Tick(h.Started.Add(time.Duration(h.TickID+1) * time.Second / 60))
					if p.HP < 100 && first == 45 {
						first = h.Now - start
					}
					if h.Now > start && !p.Alive {
						break
					}
				}
				hit = append(hit, first)
				down = append(down, h.Now-start)
				h.Leave(host)
			}
			sort.Float64s(hit)
			sort.Float64s(down)
			t.Logf("%s %s first %.1f/%.1f/%.1f down %.1f/%.1f/%.1f", id, mode, hit[0], hit[10], hit[19], down[0], down[10], down[19])
		}
	}
}
