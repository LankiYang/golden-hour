package game

import (
	"fmt"
	"os"
	"runtime"
	"sort"
	"testing"
	"time"
)

// Opt-in benchmark. Run with the same Go version, -cpu, map, and number of repeats on both revisions.
// Only Hub.Tick is timed. Input, encoding onto actual transports and setup are excluded.
func TestHubScale(t *testing.T) {
	if os.Getenv("GH_BENCH_HUB") != "1" {
		t.Skip("set GH_BENCH_HUB=1 to run")
	}
	for _, stagger := range []bool{false, true} {
		for _, n := range []int{1, 8, 32, 64, 16} {
			if stagger && n != 32 && n != 64 {
				continue
			}
			humans := 1
			if n == 16 {
				humans = 10
			}
			h := NewHub(Hotel())
			bindings := make([]Binding, 0, n*humans)
			var hosts []Binding
			for i := 0; i < n; i++ {
				var host Binding
				for j := 0; j < humans; j++ {
					b, err := h.Join(Hello{Create: j == 0, Room: host.Room, MapID: "nuketown", ModeID: "tdm", ShotAcks: true, WeaponProtocol: 3}, &benchPeer{})
					if err != nil {
						t.Fatal(err)
					}
					if j == 0 {
						host = b
					}
					bindings = append(bindings, b)
				}
				hosts = append(hosts, host)
				if !stagger {
					h.Handle(host, Command{Type: "start"})
				}
				r := h.Rooms[host.Room]
				r.ScoreLimit, r.TimeLimit = 1000000, 1e12
				if len(r.Players) != 10 || humanCount(r) != humans {
					t.Fatal("roster")
				}
			}
			runtime.GC()
			samples, inputs := make([]int64, 0, 1800), make([]int64, 0, 1800)
			over := 0
			extra := 0
			if stagger {
				extra = n * 20
			}
			for i := 1; i <= extra+1980; i++ {
				if i <= extra && (i-1)%20 == 0 {
					host := hosts[(i-1)/20]
					h.Handle(host, Command{Type: "start"})
					r := h.Rooms[host.Room]
					r.ScoreLimit, r.TimeLimit = 1000000, 1e12
				}
				now := h.Started.Add(time.Duration(i+241) * time.Second / 60)
				start := time.Now()
				for j, b := range bindings {
					h.ApplyInput(b, Input{Type: "input", Seq: uint32(i), Forward: .85, Right: .15, Yaw: float64(j) + float64(i)*.021})
					h.Rooms[b.Room].Players[b.ID].LastInput = now
				}
				afterInput := time.Now()
				h.Tick(now)
				tick := time.Since(afterInput)
				if i > extra+180 {
					samples = append(samples, tick.Nanoseconds())
					inputs = append(inputs, afterInput.Sub(start).Nanoseconds())
					if tick > time.Second/60 {
						over++
					}
				}
			}
			for _, r := range h.Rooms {
				if r.Phase != "live" {
					t.Fatal(r.Phase)
				}
			}
			sort.Slice(samples, func(i, j int) bool { return samples[i] < samples[j] })
			sort.Slice(inputs, func(i, j int) bool { return inputs[i] < inputs[j] })
			fmt.Printf("stagger=%t rooms=%d humansPer=%d ticks=%d p50=%.3f p95=%.3f p99=%.3f max=%.3f over=%d inputP99ms=%.3f\n", stagger, n, humans, len(samples), float64(samples[899])/1e6, float64(samples[1709])/1e6, float64(samples[1781])/1e6, float64(samples[1799])/1e6, over, float64(inputs[1781])/1e6)
		}
	}
}
