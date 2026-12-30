package game

import (
	"math"
	"testing"
	"time"
)

func TestBotFiresAtExposedPartOfTarget(t *testing.T) {
	h, r, p, target := botDuel()
	p.AI = &BotState{Skill: 1, Seed: 3}
	h.World.Colliders = append(h.World.Colliders, Collider{
		Min: [3]float64{-8, 0, -6}, Max: [3]float64{8, 1.55, -5},
	})
	h.World.Build()
	h.botPerceive(r, p)
	if p.AI.Target != target.ID || !p.AI.AimHigh {
		t.Fatal("failed to acquire a standing enemy above chest-high cover")
	}
	// Isolate the aiming point from difficulty noise. Keep actual burst
	// scheduling, pellet spread, collision, hit boxes and authoritative damage.
	difficulty := botDifficulty{Damage: 1, Burst: 1}
	for range TickRate {
		h.Now += Step
		if h.botAim(p, target, difficulty) {
			h.botFire(r, p, difficulty)
		}
		if target.HP < 100 {
			break
		}
	}
	if target.HP >= 100 {
		t.Fatal("acquired a head above cover but continued shooting the wall")
	}
	h.World.Colliders = h.World.Colliders[:1]
	h.World.Build()
	h.botPerceive(r, p)
	if p.AI.AimHigh || p.AI.Seen == 0 {
		t.Fatal("returning to the exposed torso should preserve reaction progress")
	}
}

func TestBotLosesOccludedTargetBetweenScans(t *testing.T) {
	h, r, p, target := botDuel()
	p.AI = &BotState{Skill: 1, Seed: 3}
	h.World.Colliders = append(h.World.Colliders, Collider{
		Min: [3]float64{-8, 0, -6}, Max: [3]float64{8, 1.55, -5},
	})
	h.World.Build()
	h.botPerceive(r, p)
	p.AI.Seen, p.AI.Settle = 2, 1
	seen, ammo := target.Motion.Pos, p.Ammo[0]
	target.Motion.Crouch = true
	target.Motion.Pos.X += 1
	h.botFire(r, p, r.botDifficulty())
	a := p.AI
	if p.Ammo[0] != ammo || a.Target != 0 || a.AimHigh || a.Seen != 0 || a.Settle != 0 ||
		a.Mode != "hunt" || a.Goal != seen || a.HuntUntil <= h.Now {
		t.Fatalf("lost enemy must not consume ammo or reveal a new position: ammo=%d AI=%+v", p.Ammo[0], a)
	}
}

func TestBotRecoversWhenOpponentLeavesBetweenScans(t *testing.T) {
	h, r, p, target := botDuel()
	p.AI = &BotState{Skill: 1, Seed: 3, ThinkAt: h.Now + .1}
	h.botPerceive(r, p)
	delete(r.Players, target.ID)
	h.botInput(r, p)
	if p.AI.Target != 0 || p.AI.Mode != "hunt" || p.AI.Goal != target.Motion.Pos {
		t.Fatalf("bot kept engaging a removed player: %+v", p.AI)
	}
}

func TestBotPrioritizesVulnerableTargetDuringRespawnProtection(t *testing.T) {
	h, r, p, target := botDuel()
	p.AI = &BotState{Skill: 1, Seed: 3}
	closer := &Player{ID: 4, Team: target.Team, Alive: true, ProtectedUntil: h.Now + 1,
		Motion: Motion{Ground: true, Pos: Vec{X: 2, Z: -2}}}
	r.Players[closer.ID] = closer
	h.botPerceive(r, p)
	if p.AI.Target != target.ID {
		t.Fatalf("bot selected a protected player instead of the exposed enemy: %d", p.AI.Target)
	}
	h.Now = closer.ProtectedUntil
	h.botPerceive(r, p)
	if p.AI.Target != closer.ID {
		t.Fatal("respawn protection kept blocking a vulnerable player")
	}
}

func TestDisconnectedAutopilotReloadKeepsPlayerGearAndReserve(t *testing.T) {
	for _, reserve := range []int{0, 7, 50} {
		h, a, b, r := pair(t)
		p := r.Players[a.ID]
		p.WeaponBuilds = map[string]WeaponBuild{"ar": {Magazine: "ext"}}
		live(h, r)
		// Leave a connected peer in the room, but no shootable target.
		r.Players[b.ID].Alive = false
		p.Ammo[0], p.Reserve[0] = 0, reserve
		h.Disconnect(a)
		h.Tick(h.Started.Add(10 * time.Second))
		weapon := p.weapon(0)
		if reserve == 0 {
			if p.ReloadAt != 0 || p.Reserve[0] != 0 {
				t.Fatal("disconnect granted an empty player free ammo")
			}
			continue
		}
		if math.Abs(p.ReloadAt-h.Now-weapon.Reload) > 1e-8 {
			t.Fatalf("autopilot ignored magazine reload time: %f", p.ReloadAt-h.Now)
		}
		h.Tick(h.Started.Add(time.Duration((p.ReloadAt + Step) * float64(time.Second))))
		restored, err := h.Join(Hello{Room: r.ID, Resume: p.Token}, &testPeer{})
		if err != nil || restored.ID != a.ID || p.AI != nil {
			t.Fatalf("could not recover player control: %v", err)
		}
		loaded := min(reserve, weapon.Mag)
		if p.Ammo[0] != loaded || p.Reserve[0] != reserve-loaded {
			t.Fatalf("started with %d reserve, resumed with %d loaded + %d reserve", reserve, p.Ammo[0], p.Reserve[0])
		}
	}
}
