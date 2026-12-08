package game

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"testing"
)

func botDuel() (*Hub, *Room, *Player, *Player) {
	h := NewHub(floorWorld())
	h.Now = 10
	bot := &Player{ID: 2, Team: 1, Bot: true, Alive: true, HP: 100, Motion: Motion{Ground: true}, LastShotAt: -99}
	target := &Player{ID: 1, Team: 0, Alive: true, HP: 100, Peer: &testPeer{}, Motion: Motion{Pos: Vec{0, 0, -10}, Ground: true}, LastShotAt: -99}
	bot.Ammo[0], bot.Reserve[0] = 30, 150
	r := &Room{ID: "fixture", Phase: "live", EndAt: 1000, ScoreLimit: 1000, Difficulty: "regular", Players: map[uint32]*Player{1: target, 2: bot}}
	h.Rooms[r.ID] = r
	return h, r, bot, target
}

func TestBotAimMatchesUnchangedNativeJavaScript(t *testing.T) {
	var fixture struct {
		Source string
		Cases  []struct {
			Name, Difficulty string
			Initial          struct{ Skill, Seed, AimErrX, AimErrY, AimYaw, AimPitch, Yaw, HearT float64 }
			Target           struct {
				X, Z, Speed, Height float64
				Airborne            bool
			}
			Frames []struct {
				Now, Seen, Settle, AimYaw, AimPitch, Yaw float64
				Fire                                     bool
			}
		}
	}
	data, err := os.ReadFile("testdata/native-bot-aim.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	renderer, err := os.ReadFile("../../dist/game.js")
	if err != nil {
		t.Fatal(err)
	}
	source := fmt.Sprintf("%x", sha256.Sum256(renderer))
	if fixture.Source != source || nativeBots.Source != source {
		t.Fatal("native renderer changed; run node tools/export-bot-profiles.mjs")
	}
	for _, c := range fixture.Cases {
		t.Run(c.Name, func(t *testing.T) {
			h, _, p, target := botDuel()
			i := c.Initial
			p.Yaw, p.Pitch = i.Yaw, i.AimPitch
			p.AI = &BotState{Skill: i.Skill, NoiseSeed: i.Seed, ErrorX: i.AimErrX, ErrorY: i.AimErrY, AimYaw: i.AimYaw, AimPitch: i.AimPitch, HeardAt: i.HearT}
			target.Motion = Motion{Pos: Vec{c.Target.X, 0, c.Target.Z}, Vel: Vec{c.Target.Speed, 0, 0}, Ground: !c.Target.Airborne, Crouch: c.Target.Height < 1.3}
			for frame, expected := range c.Frames {
				h.Now = expected.Now
				fire := h.botAim(p, target, nativeBots.Difficulties[c.Difficulty])
				actual := []float64{p.AI.Seen, p.AI.Settle, p.AI.AimYaw, p.AI.AimPitch, p.Yaw}
				want := []float64{expected.Seen, expected.Settle, expected.AimYaw, expected.AimPitch, expected.Yaw}
				for field := range actual {
					if math.Abs(actual[field]-want[field]) > 1e-10 {
						t.Fatalf("native frame %d field %d: Go %.12f, JS %.12f", frame, field, actual[field], want[field])
					}
				}
				if fire != expected.Fire {
					t.Fatalf("native fire gate mismatch at frame %d", frame)
				}
			}
		})
	}
}

func TestBotOnlyAcquiresVisibleOrAudibleTargetsInNativeCone(t *testing.T) {
	for _, test := range []struct {
		name                string
		pos                 Vec
		shotAt              float64
		sprint, cover, want bool
	}{
		{"front", Vec{0, 0, -10}, -99, false, false, true},
		{"silent-behind", Vec{0, 0, 10}, -99, false, false, false},
		{"gunfire-behind", Vec{0, 0, 10}, 9.8, false, false, true},
		{"old-gunfire", Vec{0, 0, 10}, 9, false, false, false},
		{"far-gunfire", Vec{0, 0, 40}, 9.8, false, false, false},
		{"near-sprint", Vec{0, 0, 8}, -99, true, false, true},
		{"gunfire-through-wall", Vec{0, 0, -10}, 9.8, false, true, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			h, r, p, target := botDuel()
			p.AI = &BotState{Seed: 7, Skill: 1, Mode: "patrol"}
			target.Motion.Pos, target.LastShotAt = test.pos, test.shotAt
			if test.sprint {
				target.Input.Buttons = ButtonSprint
			}
			if test.cover {
				h.World.Colliders = append(h.World.Colliders, Collider{Min: [3]float64{-10, 0, -6}, Max: [3]float64{10, 5, -5}})
				h.World.Build()
			}
			h.botPerceive(r, p)
			if got := p.AI.Target == target.ID; got != test.want {
				t.Fatalf("acquired %v, want %v", got, test.want)
			}
		})
	}
}

func TestBotReacquisitionRestartsReactionAndDoesNotTrackThroughCover(t *testing.T) {
	h, r, p, target := botDuel()
	h.botInput(r, p)
	p.AI.ThinkAt = 0
	h.botInput(r, p)
	if p.AI.Target != target.ID {
		t.Fatal("front target not acquired")
	}
	p.AI.Seen, p.AI.Settle = 4, 1
	h.World.Colliders = append(h.World.Colliders, Collider{Min: [3]float64{-30, 0, -6}, Max: [3]float64{30, 5, -5}})
	h.World.Build()
	known := p.AI.LastSeen
	target.Motion.Pos.X = 8
	h.botPerceive(r, p)
	if p.AI.Target != 0 || p.AI.Mode != "hunt" || p.AI.LastSeen != known {
		t.Fatal("AI tracked an invisible player's new position")
	}
	h.World.Colliders = h.World.Colliders[:1]
	h.World.Build()
	target.Motion.Pos = Vec{0, 0, -10}
	h.botPerceive(r, p)
	if p.AI.Seen != 0 || p.AI.Settle != 0 {
		t.Fatal("old aim/reaction survived reacquisition")
	}
	p.FireAt = 0
	p.AI.ThinkAt = 1000
	before := p.Ammo[0]
	for frame := 0; frame < 17; frame++ {
		h.Now += Step
		h.botInput(r, p)
	}
	if p.Ammo[0] != before {
		t.Fatal("bot fired before native reaction after leaving cover")
	}
}

func TestBotTurnsBeforeFiringAndUsesShortBursts(t *testing.T) {
	h, r, p, target := botDuel()
	p.AI = &BotState{Seed: 7, Skill: 1, NoiseSeed: .5, AimYaw: 0, HeardAt: -99, Mode: "engage", Target: target.ID, ThinkAt: 1000, Seen: 3, Settle: 1}
	target.Motion.Pos = Vec{10, 0, 0}
	before := p.Ammo[0]
	h.botInput(r, p)
	if p.Ammo[0] != before || math.Abs(p.AI.AimYaw) >= math.Pi/2 {
		t.Fatal("bot snapped to an off-axis target and shot")
	}
	// Fire at empty space to examine the original burst / pause schedule without kills.
	p.AI.AimYaw, p.AI.AimPitch = 0, 0
	previousShot, gaps, fired := -1, 0, 0
	for frame := 0; frame < 120; frame++ {
		h.Now = 20 + float64(frame)*Step
		ammo := p.Ammo[0]
		h.botFire(r, p, r.botDifficulty())
		if p.Ammo[0] < ammo {
			if previousShot >= 0 && frame-previousShot > 10 {
				gaps++
			}
			previousShot = frame
			fired++
		}
	}
	if gaps < 1 || fired < 4 || fired >= 24 {
		t.Fatalf("no native burst pauses: %d shots, %d gaps", fired, gaps)
	}
}

func TestBotDamageFalloffAndShotgunCannotOneShotAcrossLobby(t *testing.T) {
	for _, test := range []struct{ distance, want float64 }{{10, 24.0}, {35, 20.8738}, {60, 17.6}} {
		h, r, p, target := botDuel()
		p.AI = &BotState{Seed: 7}
		target.Motion.Pos.Z = -test.distance
		w := p.botWeapon()
		weapon := Weapons[0]
		weapon.Damage, weapon.Head = w.Damage[0], w.Head
		// Use the native torso point, not a horizontal eye/head-level ray.
		h.shootWithRules(r, p, Command{Pitch: math.Atan2(-.32, test.distance)}, weapon, &w, 0, r.botDifficulty().Damage)
		if damage := 100 - target.HP; math.Abs(damage-test.want) > .01 {
			t.Fatalf("native damage at %.0fm: %.4f, want %.4f", test.distance, damage, test.want)
		}
	}
	h, r, p, target := botDuel()
	p.Weapon = 2
	p.Ammo[2] = 6
	p.AI = &BotState{Seed: 7}
	target.Motion.Pos.Z = -25
	w := p.botWeapon()
	weapon := Weapons[2]
	weapon.Pellets, weapon.Range, weapon.Head = w.Pellets, 140, w.Head
	h.shootWithRules(r, p, Command{Pitch: math.Atan2(-.32, 25)}, weapon, &w, 0, r.botDifficulty().Damage)
	if !target.Alive || target.HP < 49.6-1e-9 {
		t.Fatalf("distant shotgun ignored native falloff: hp %.2f", target.HP)
	}
}

func TestBotRoomDifficultyUsesNativeDefaultAndCannotBeChangedByJoining(t *testing.T) {
	h := NewHub(floorWorld())
	b, _ := h.Join(Hello{Create: true, Difficulty: "recruit"}, &testPeer{})
	r := h.Rooms[b.Room]
	h.Join(Hello{Room: r.ID, Difficulty: "veteran"}, &testPeer{})
	if r.Difficulty != "recruit" || r.botDifficulty().Damage != .55 || h.roomEvent(r)["difficulty"] != "recruit" {
		t.Fatal("room difficulty did not stay consistent")
	}
	for _, name := range []string{"", "invalid"} {
		if botDifficultyName(name) != "regular" {
			t.Fatal("invalid difficulty did not use the native regular default")
		}
	}
}
