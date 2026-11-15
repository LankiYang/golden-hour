package game

import (
	"math"
	"testing"
)

func TestMeleeKillsHumansAndBotsWithNativeRules(t *testing.T) {
	for _, bot := range []bool{false, true} {
		t.Run(map[bool]string{false: "human", true: "bot"}[bot], func(t *testing.T) {
			h, a, b, r := pair(t)
			live(h, r)
			p, q := r.Players[a.ID], r.Players[b.ID]
			p.Motion.Pos, q.Motion.Pos = Vec{}, Vec{Z: -1.8}
			q.Bot = bot
			p.Ammo[p.Weapon] = 0
			p.ReloadAt, p.FireAt = h.Now+2, h.Now+2
			r.ScoreLimit = 1
			h.Handle(a, Command{Type: "melee"})
			if q.Alive || q.HP != 0 || p.Kills != 1 || q.Deaths != 1 || p.Score != 100 || r.Scores[p.Team] != 1 || r.Phase != "over" {
				t.Fatalf("melee did not settle damage/score/round: attacker=%+v victim=%+v room=%+v", p, q, r)
			}
			if p.Ammo[p.Weapon] != 0 || p.ReloadAt != 0 || p.FireAt != h.Now+meleeRecovery {
				t.Fatal("melee must interrupt reload without consuming ammo and retain recovery")
			}
			var damage, kill Event
			for _, event := range p.Peer.(*testPeer).events {
				if event["type"] == "damage" {
					damage = event
				}
				if event["type"] == "kill" {
					kill = event
				}
			}
			if damage["amount"] != float64(150) || damage["weapon"] != "melee" || kill["weapon"] != "melee" || kill["kills"] != 1 || kill["head"] != false {
				t.Fatalf("wrong melee confirmation: damage=%v kill=%v", damage, kill)
			}
		})
	}
}

func TestMeleeRejectsInvalidTargetsAndCommands(t *testing.T) {
	cases := []struct {
		name  string
		setup func(*Hub, *Room, *Player, *Player, *Command)
	}{
		{"range", func(_ *Hub, _ *Room, _ *Player, q *Player, _ *Command) { q.Motion.Pos.Z = -2.3 }},
		{"behind", func(_ *Hub, _ *Room, _ *Player, q *Player, _ *Command) { q.Motion.Pos.Z = 1 }},
		{"side", func(_ *Hub, _ *Room, _ *Player, q *Player, _ *Command) { q.Motion.Pos = Vec{X: 1.5} }},
		{"floor", func(_ *Hub, _ *Room, _ *Player, q *Player, _ *Command) { q.Motion.Pos.Y = 3.8 }},
		{"friendly", func(_ *Hub, _ *Room, p, q *Player, _ *Command) { q.Team = p.Team }},
		{"protection", func(h *Hub, _ *Room, _ *Player, q *Player, _ *Command) { q.ProtectedUntil = h.Now + 1 }},
		{"dead attacker", func(_ *Hub, _ *Room, p, _ *Player, _ *Command) { p.Alive = false }},
		{"dead victim", func(_ *Hub, _ *Room, _ *Player, q *Player, _ *Command) { q.Alive = false }},
		{"countdown", func(_ *Hub, r *Room, _, _ *Player, _ *Command) { r.Phase = "countdown" }},
		{"over", func(_ *Hub, r *Room, _, _ *Player, _ *Command) { r.Phase = "over" }},
		{"NaN yaw", func(_ *Hub, _ *Room, _, _ *Player, c *Command) { c.Yaw = math.NaN() }},
		{"infinite pitch", func(_ *Hub, _ *Room, _, _ *Player, c *Command) { c.Pitch = math.Inf(1) }},
		{"cover", func(h *Hub, _ *Room, _, _ *Player, _ *Command) {
			h.World.Colliders = append(h.World.Colliders, Collider{Min: [3]float64{-1, 0, -1}, Max: [3]float64{1, 3, -.8}})
			h.World.Build()
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, a, b, r := pair(t)
			live(h, r)
			p, q := r.Players[a.ID], r.Players[b.ID]
			p.Motion.Pos, q.Motion.Pos = Vec{}, Vec{Z: -1.8}
			c := Command{Type: "melee"}
			tc.setup(h, r, p, q, &c)
			h.Handle(a, c)
			if q.HP != 100 || p.Kills != 0 {
				t.Fatalf("invalid melee dealt damage: hp=%v kills=%v", q.HP, p.Kills)
			}
		})
	}
}

func TestMeleeNearestTargetCooldownAndRewind(t *testing.T) {
	h, a, b, r := pair(t)
	live(h, r)
	p, q := r.Players[a.ID], r.Players[b.ID]
	p.Motion.Pos, q.Motion.Pos = Vec{}, Vec{Z: -1.8}
	far := &Player{ID: 1000, Team: q.Team, Alive: true, HP: 100, Motion: Motion{Pos: Vec{Z: -2}}}
	r.Players[far.ID] = far
	h.Handle(a, Command{Type: "melee"})
	if q.Alive || far.HP != 100 {
		t.Fatal("one swing must hit only the nearest enemy")
	}
	// Misses and hits both consume a swing, even if the next command aims anew.
	h.Handle(a, Command{Type: "melee"})
	if far.HP != 100 {
		t.Fatal("repeated commands bypassed melee cooldown")
	}
	p.Ammo[p.Weapon] = 30
	before := p.Ammo[p.Weapon]
	h.Handle(a, Command{Type: "shot"})
	if p.Ammo[p.Weapon] != before {
		t.Fatal("shot bypassed melee recovery")
	}
	h.Now += meleeInterval
	far.Motion.Pos.Z = -10
	h.TickID = 100
	far.History = []History{{Tick: 80, Pos: Vec{Z: -1.5}, Alive: true}, {Tick: 88, Pos: Vec{Z: -10}, Alive: true}, {Tick: 98, Pos: Vec{Z: -1.5}, Alive: true}}
	h.Handle(a, Command{Type: "melee", Tick: 1})
	if far.HP != 100 {
		t.Fatal("stale tick rewound targets more than 200 ms")
	}
	h.Now += meleeInterval
	h.Handle(a, Command{Type: "melee", Tick: 98})
	if far.Alive || p.Kills != 2 {
		t.Fatal("valid recent target rewind missed")
	}
}
