package game

import (
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCoopDifficultyChangesPressureAndRecovery(t *testing.T) {
	data, err := os.ReadFile("../../docs/design/grayharbor/balance.json")
	if err != nil {
		t.Fatal(err)
	}
	var balance coopBalance
	if err := json.Unmarshal(data, &balance); err != nil {
		t.Fatal(err)
	}
	if err := balance.validate(); err != nil {
		t.Fatal(err)
	}
	lastCount, lastRunners := 0, 0
	lastDamage, lastRevive := 0.0, 0.0
	lastHeal := balance.Combat.PlayerMaxHP
	for _, key := range []string{"recruit", "normal", "veteran"} {
		z := zombieCoop{rules: &balance, difficulty: balance.Difficulties[key], stage: 5, seatsAtStart: 4}
		z.startWave(&Hub{}, &Room{})
		if len(z.roster) <= lastCount || z.tickets[1] <= lastRunners ||
			z.difficulty.NPCDamageScale <= lastDamage || z.difficulty.ReviveSeconds <= lastRevive ||
			float64(z.difficulty.IntermissionHealHP) >= lastHeal {
			t.Fatalf("%s does not increase pressure: %+v", key, z.tickets)
		}
		lastCount, lastRunners = len(z.roster), z.tickets[1]
		lastDamage, lastRevive = z.difficulty.NPCDamageScale, z.difficulty.ReviveSeconds
		lastHeal = float64(z.difficulty.IntermissionHealHP)
	}
}

func TestGrayharborMissionWithBakedMap(t *testing.T) {
	root := filepath.Join("..", "..")
	if _, err := os.Stat(filepath.Join(root, ".local", "grayharbor", "assets", "maps", "catalog.json")); os.IsNotExist(err) {
		t.Skip("generate local Grayharbor assets with node tools/bake-grayharbor.mjs")
	}
	lobby, err := NewLocalHub(root)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := lobby.Catalog.Map("grayharbor"); ok {
		t.Fatal("ordinary lobby must not auto-register the Grayharbor preview")
	}
	h, err := NewGrayharborHub(root)
	if err != nil {
		t.Fatal(err)
	}
	if !h.Catalog.Supports("grayharbor", grayharborMode) || h.Catalog.Supports("grayharbor", "tdm") {
		t.Fatal("dedicated preview must support co-op only")
	}
	join := func(hello Hello) Binding {
		t.Helper()
		binding, err := h.Join(hello, &testPeer{})
		if err != nil {
			t.Fatal(err)
		}
		return binding
	}
	hostBinding := join(Hello{Create: true, Name: "Host", MapID: "grayharbor", ModeID: grayharborMode, Difficulty: "veteran"})
	room := h.Rooms[hostBinding.Room]
	host := room.Players[hostBinding.ID]
	z := room.Mode.(*zombieCoop)
	guestBinding := join(Hello{Room: room.ID, Name: "Guest"})
	guest := room.Players[guestBinding.ID]
	if room.Capacity != 4 || len(room.Players) != 2 || guest.Team != host.Team {
		t.Fatal("co-op lobby must keep the two players on a four-seat human squad")
	}
	h.Handle(guestBinding, Command{Type: "start"})
	if room.Phase != "lobby" {
		t.Fatal("guest started a manual room")
	}
	h.Handle(hostBinding, Command{Type: "start"})
	advance := func(seconds float64) {
		t.Helper()
		for i, n := 0, int(seconds*60); i < n; i++ {
			h.Tick(h.Started.Add(time.Duration(h.TickID+1) * time.Second / 60))
		}
	}
	advance(14)
	h.Handle(hostBinding, Command{Type: "coop-interact"})
	h.Handle(guestBinding, Command{Type: "coop-interact"})
	advance(6)
	if room.Phase != "live" || len(z.actors) == 0 || z.status != "清理尸潮" {
		t.Fatalf("first wave did not begin: %s, %s, %d actors", room.Phase, z.status, len(z.actors))
	}
	snapshot := h.snapshot(room)
	if int(snapshot[23]) != len(z.actors) || binary.LittleEndian.Uint32(snapshot[24+2*64:]) < 0x80000000 || len(snapshot) > 504 {
		t.Fatalf("invalid co-op snapshot: %d bytes, %d actors", len(snapshot), snapshot[23])
	}
	lateBinding := join(Hello{Room: room.ID, Name: "Late"})
	late := room.Players[lateBinding.ID]
	if late.Alive || z.seats[late.ID] != nil {
		t.Fatal("late join interrupted an active wave")
	}
	// A real hit traces world geometry before applying damage.
	z.actors = append(z.actors[:0], zombieActor{ID: 0x80000001, pos: Vec{0, 0, 32}, hp: 180})
	host.Motion.Pos = Vec{0, 0, 41}
	host.FireAt = 0
	h.shoot(room, host, Command{Yaw: 0, Tick: h.TickID})
	if z.actors[0].hp >= 140 || z.actors[0].hp <= 100 {
		t.Fatalf("headshot damage mismatch: health %v", z.actors[0].hp)
	}
	host.Motion.Pos = Vec{0, 0, 54}
	z.actors[0].hp = 180
	host.FireAt = 0
	h.shoot(room, host, Command{Yaw: 0, Tick: h.TickID})
	if z.actors[0].hp != 180 {
		t.Fatal("shot crossed the south screen")
	}
	host.Motion.Pos, guest.Motion.Pos = Vec{0, 0, 38}, Vec{0, 0, 39}
	host.HP, host.ProtectedUntil = 1, 0
	z.hurt(h, room, host, &z.actors[0], z.rules.Combat.Enemies["walker"])
	if host.Alive || z.seats[host.ID].downUntil <= h.Now {
		t.Fatal("player was not downed")
	}
	h.Handle(guestBinding, Command{Type: "coop-interact"})
	// Keep the test focused on phase progression while the revive completes.
	z.spawnCount = len(z.roster)
	z.actors[0].pos = Vec{-40, 0, -30}
	z.deadline = h.Now + 30
	advance(6)
	if !host.Alive || z.seats[guest.ID].rescued != 1 {
		t.Fatalf("rescue did not complete: alive=%v rescues=%d", host.Alive, z.seats[guest.ID].rescued)
	}
	// Consume the remaining quotas to verify mission gates without simulating
	// hundreds of human shooting decisions in this state-machine regression.
	for wave := 1; wave <= 8; wave++ {
		if wave > 1 {
			if z.stage != wave-1 {
				t.Fatalf("expected wave %d, got %d", wave, z.stage+1)
			}
			if point := z.rules.Stages[wave-1].Objective; point != "" {
				host.Motion.Pos = room.Map.Anchors[point][0]
				advance(11)
				h.Handle(hostBinding, Command{Type: "coop-interact"})
				advance(2)
				if z.status != "防守设备" {
					t.Fatalf("wave %d failed objective interaction: %s", wave, z.status)
				}
				z.progress = z.rules.Timing.ObjectiveHoldSeconds
			} else {
				z.startWave(h, room)
			}
		} else {
			z.status = "清理尸潮"
		}
		z.spawnCount, z.actors = len(z.roster), z.actors[:0]
		advance(.2)
	}
	if !late.Alive || z.seats[late.ID] == nil || z.status != "前往撤离点" {
		t.Fatal("late admission or extraction preparation was skipped")
	}
	guest.Motion.Pos = room.Map.Anchors["P3"][0]
	h.Handle(guestBinding, Command{Type: "coop-interact"})
	advance(2)
	if z.status != "等待撤离" {
		t.Fatal("extraction did not start")
	}
	z.deadline = h.Now
	advance(.2)
	if room.Phase != "over" || room.Winner != 0 || !z.seats[guest.ID].extracted || z.seats[host.ID].extracted {
		t.Fatalf("invalid extraction settlement: %s %s", room.Phase, z.result)
	}
}
