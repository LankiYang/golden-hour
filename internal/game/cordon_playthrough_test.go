package game

import (
	"math"
	"os"
	"testing"
	"time"
)

// Exercise the normal player command path, including collision, ammo and incoming damage.
// The driver has precise server-side aim. This tests feasibility, not human win rate.
func TestCordonPlaythrough(t *testing.T) {
	if os.Getenv("CORDON_PLAY") == "" {
		t.Skip("bake both CORDON maps and set CORDON_PLAY=1")
	}
	h, err := NewLocalHub("../..")
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"cordon-halsey", "cordon-field"} {
		for _, mode := range []string{"cordon", "cordon-relay"} {
			t.Run(id+"/"+mode, func(t *testing.T) {
				const trials = 20
				passed := 0
				for trial := 0; trial < trials; trial++ {
					host, err := h.Join(Hello{Create: true, Name: "QA", ModeID: mode, MapID: id, Difficulty: "normal"}, &testPeer{})
					if err != nil {
						t.Fatal(err)
					}

					room := h.Rooms[host.Room]
					h.Handle(host, Command{Type: "start"})
					p := room.Players[host.ID]
					z := room.Mode.(*zombieCoop)
					w := h.world(room)
					nav := zombieCoop{cordon: &cordonState{}, navGrid: z.navGrid, flows: make(map[uint32]*coopFlow)}
					start := h.Now
					shots := 0
					last := -1
					for tick := 1; tick <= 186*60; tick++ {
						h.Tick(h.Started.Add(time.Duration(h.TickID+1) * time.Second / 60))
						if room.Phase == "over" {
							break
						}
						if room.Phase == "live" && !p.Alive && tick%30 == 0 {
							h.Handle(host, Command{Type: "coop-interact"})
						}
						if room.Phase != "live" || !p.Alive {
							continue
						}
						if !z.cordon.relay && z.stage >= 2 && z.status == "抵御尸潮" {
							break
						}
						pos := p.Motion.Pos
						in := Input{Type: "input", Seq: uint32(tick), Buttons: ButtonADS}
						var dx, dz float64
						if z.cordon.relay {
							zone := z.cordon.zone
							if last != zone.Index {
								last = zone.Index
								t.Logf("zone %d %.1fs hp %.0f reserve %d", last, h.Now-start, p.HP, p.Reserve[0])
							}
							goal := Vec{zone.Point[0], zone.Point[1], zone.Point[2]}
							stop := 1.35
							if p.Reserve[0] < 35 {
								cost := 10.
								if p.Reserve[0] == 0 {
									cost = 35
								}
								for _, item := range z.cordon.supplies {
									if item.Kind != "ammo" {
										continue
									}
									q := Vec{item.Position[0], item.Position[1], item.Position[2]}
									d := flatDistance(pos, q)
									if !cordonWalkable(w, pos, q) {
										d += 5
									}
									if d < cost {
										goal = q
										cost = d
										stop = .6
									}
								}
							}
							if flatDistance(pos, goal) > stop {
								dest := goal
								if !cordonWalkable(w, pos, goal) {
									f := nav.flow(w, &Player{Motion: Motion{Pos: goal}})
									if f == nil {
										t.Fatalf("unreachable goal %v stop %v supplies %v", goal, stop, z.cordon.supplies)
									}
									n := nav.joinRoute(w, f, pos)
									if n < 0 {
										t.Logf("no route from %v", pos)
										break
									}
									for range 6 {
										next := f.next[n]
										q := w.Nodes[next].Vec()
										if flatDistance(pos, q) > 3 || !cordonWalkable(w, pos, q) {
											break
										}
										n = next
									}
									dest = w.Nodes[n].Vec()
								}
								d := dest.Sub(pos)
								l := math.Max(.01, math.Hypot(d.X, d.Z))
								dx, dz = d.X/l, d.Z/l
							}
						}
						eye := pos.Add(Vec{Y: 1.62})
						best := 11.
						for i := range z.actors {
							a := &z.actors[i]
							sample := 0
							if a.attackAt > h.Now {
								sample = int(clamp(math.Round((h.Now-a.attackEnds+.7)*10), 0, 15))
							}
							j := z.cordon.poses[a.kind][sample][3]
							s, c := math.Sincos(a.yaw + math.Pi)
							head := a.pos.Add(Vec{c*j.X + s*j.Z, j.Y + .028, c*j.Z - s*j.X})
							d := head.Sub(eye)
							distance := math.Hypot(d.X, d.Z)
							if distance >= best || !w.visible(eye, head) {
								continue
							}
							best = distance
							in.Yaw = math.Atan2(-d.X, -d.Z)
							in.Pitch = math.Atan2(d.Y, distance)
						}
						if best == 11 {
							in.Buttons = ButtonSprint
							in.Yaw = math.Atan2(-dx, -dz)
						}
						s, c := math.Sincos(in.Yaw)
						in.Forward = -s*dx - c*dz
						in.Right = c*dx - s*dz
						h.ApplyInput(host, in)
						// Match the receipt timestamp to the accelerated simulation clock.
						p.LastInput = h.Started.Add(time.Duration(h.TickID) * time.Second / 60)
						if p.ReloadAt > 0 {
							continue
						}
						if p.Weapon == 3 && p.Reserve[0] > 0 {
							h.Handle(host, Command{Type: "equip", Weapon: Weapons[0].ID})
							continue
						}
						if p.Ammo[p.Weapon] == 0 && p.Reserve[p.Weapon] == 0 && p.Weapon != 3 {
							h.Handle(host, Command{Type: "equip", Weapon: Weapons[3].ID})
							continue
						}
						if p.Ammo[p.Weapon] == 0 || best == 11 && p.Ammo[p.Weapon] < 13 && p.Reserve[p.Weapon] > 0 {
							h.Handle(host, Command{Type: "reload"})
							continue
						}
						if best < 11 && h.Now >= p.FireAt {
							shots++
							h.Handle(host, Command{Type: "shot", Tick: h.TickID, ShotSeq: uint32(shots), Yaw: in.Yaw, Pitch: in.Pitch})
						}
					}
					t.Logf("time %.1f result %s phase %s stage %d pos %v shots %d hp %.0f ammo %d+%d kills %d zone %+v", h.Now-start, z.result, room.Phase, z.stage+1, p.Motion.Pos, shots, p.HP, p.Ammo[0], p.Reserve[0], p.Kills, z.cordon.zone)
					if z.cordon.relay {
						if room.Phase == "over" && z.Outcome(room).WinnerTeam == 0 && z.cordon.zone.Index == 2 && z.cordon.zone.Seconds == 20 {
							passed++
						}
					} else if z.stage >= 2 && p.Alive && z.status == "抵御尸潮" {
						passed++
					}
					h.Leave(host)
				}
				t.Logf("%s %s passed %d/%d", id, mode, passed, trials)
				if passed == 0 {
					t.Error("no successful playthrough")
				}
			})
		}
	}
}
