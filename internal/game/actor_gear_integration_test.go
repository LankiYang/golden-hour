package game

import (
	"encoding/json"
	"reflect"
	"slices"
	"testing"
	"time"
)

type gearSession struct {
	Binding
	*testPeer
	resume string
}

func joinGearSession(t *testing.T, h *Hub, hello Hello) gearSession {
	t.Helper()
	peer := &testPeer{}
	b, err := h.Join(hello, peer)
	if err != nil {
		t.Fatal(err)
	}
	if len(peer.events) < 2 || peer.events[0]["type"] != "welcome" || peer.events[1]["type"] != "room" {
		t.Fatal("gear must not precede the welcome and roster")
	}
	token, _ := peer.events[0]["resume"].(string)
	if token == "" {
		t.Fatal("missing resume token")
	}
	return gearSession{b, peer, token}
}

func (p gearSession) row(weapon string, deaths int, build map[string]any) map[string]any {
	return map[string]any{"id": float64(p.ID), "weapon": weapon, "deaths": float64(deaths), "build": build}
}

// Round zero expects silence, distinct from an explicit empty replacement.
func (p gearSession) expect(t *testing.T, round int, rows ...map[string]any) {
	t.Helper()
	p.expectGear(t, round, 0, rows...)
}

// Check the reliable JSON as a client would see it. Compare whole rows, in
// any order, so omitted zero counters and extra private fields both fail.
// Full replacements must omit seat entirely, even when clearing the list.
func (p gearSession) expectGear(t *testing.T, round int, seat uint32, rows ...map[string]any) {
	t.Helper()
	count := 0
	for _, e := range p.events {
		if e["type"] != "actor-gear" {
			continue
		}
		count++
		data, err := json.Marshal(e)
		if err != nil {
			t.Fatal(err)
		}
		var message map[string]any
		if err := json.Unmarshal(data, &message); err != nil {
			t.Fatal(err)
		}
		if seat != 0 {
			if message["seat"] != float64(seat) {
				t.Fatalf("%s received %s, want a patch for seat %d", p.Binding, data, seat)
			}
			delete(message, "seat")
		}
		actors, ok := message["actors"].([]any)
		if round == 0 || len(message) != 4 || message["room"] != p.Room || message["round"] != float64(round) || !ok || len(actors) != len(rows) {
			t.Fatalf("%s received %s, want round %d seat %d actors %v", p.Binding, data, round, seat, rows)
		}
		for _, want := range rows {
			if !slices.ContainsFunc(actors, func(v any) bool { return reflect.DeepEqual(v, want) }) {
				t.Fatalf("%s missing exact row %v in %s", p.Binding, want, data)
			}
		}
	}
	p.events = nil
	if round != 0 && count != 1 {
		t.Fatalf("%s got %d gear events for round %d, want one", p.Binding, count, round)
	}
}

func TestActorGearIntegrationRoster(t *testing.T) {
	h := NewHub(floorWorld())
	now := h.Started.Add(3 * time.Second)
	step := func() {
		for range 2 {
			h.Tick(now)
			now = now.Add(time.Second / TickRate)
		}
	}
	var hello Hello
	if err := json.Unmarshal([]byte(`{"create":true,"actorGear":true,"primary":"ar","weaponProtocol":3,
		"uid":"gear-host","roundStats":true,"weaponBuilds":{"ar":{"optic":"irons","muzzle":"suppressor","stock":"unknown"}},
		"m200Build":{"optic":"m200scope","underbarrel":"m200fold","magazine":"m200fast"}}`), &hello); err != nil {
		t.Fatal(err)
	}
	host := joinGearSession(t, h, hello)
	rival := joinGearSession(t, h, Hello{Room: host.Room, ActorGear: true, WeaponProtocol: 3,
		WeaponBuilds: map[string]WeaponBuild{"ar": {Stock: "heavy"}}})
	legacy := joinGearSession(t, h, Hello{Room: host.Room, Primary: "smg",
		WeaponBuilds: map[string]WeaponBuild{"smg": {Optic: "reflex"}}})
	other := joinGearSession(t, h, Hello{Create: true, ActorGear: true, WeaponProtocol: 3,
		Primary: "rpk", RPKBuild: RPKBuild{Magazine: "rpk75"}})
	h.Handle(host.Binding, Command{Type: "start"})
	h.Handle(other.Binding, Command{Type: "start"})
	step()
	ar := host.row("ar", 0, map[string]any{"optic": "irons", "muzzle": "suppressor"})
	heavy := rival.row("ar", 0, map[string]any{"stock": "heavy"})
	smg := legacy.row("smg", 0, map[string]any{"optic": "reflex"})
	host.expect(t, 1, ar, heavy, smg)
	rival.expect(t, 1, ar, heavy, smg)
	other.expect(t, 1, other.row("rpk", 0, map[string]any{"magazine": "rpk75"}))

	// A late observer needs the current list even when nobody changed gear.
	observer := joinGearSession(t, h, Hello{Room: host.Room, ActorGear: true, WeaponProtocol: 3})
	h.Handle(host.Binding, Command{Type: "equip", Weapon: "ar"})
	step()
	observer.expect(t, 1, ar, heavy, smg)
	host.expect(t, 0)
	rival.expect(t, 0)
	h.Handle(host.Binding, Command{Type: "equip", Weapon: "m200"})
	step()
	sniper := host.row("m200", 0, map[string]any{"underbarrel": "m200fold", "magazine": "m200fast"})
	observer.expectGear(t, 1, host.ID, sniper)
	host.expectGear(t, 1, host.ID, sniper)
	rival.expectGear(t, 1, host.ID, sniper)

	// The substitute keeps the same seat ID. It must lose the human build,
	// which becomes visible again even if the returning peer opts out.
	h.Disconnect(host.Binding)
	step()
	observer.expectGear(t, 1, host.ID)
	back := joinGearSession(t, h, Hello{Room: host.Room, Resume: host.resume, UID: host.UID, WeaponProtocol: 3})
	step()
	observer.expectGear(t, 1, host.ID, sniper)

	// On the same tick, existing observers drop just the rival's holstered
	// rifle, while a resumed connection needs its own complete baseline.
	again := joinGearSession(t, h, Hello{Room: host.Room, Resume: back.resume, UID: host.UID, ActorGear: true, WeaponProtocol: 3})
	h.Handle(rival.Binding, Command{Type: "equip", Weapon: "pistol"})
	step()
	again.expect(t, 1, sniper, smg)
	observer.expectGear(t, 1, rival.ID)

	// Two seats switching to the same weapon with different builds require
	// a full replacement, even though only one seat was added to the list.
	h.Handle(again.Binding, Command{Type: "equip", Weapon: "ar"})
	h.Handle(rival.Binding, Command{Type: "equip", Weapon: "ar"})
	step()
	observer.expect(t, 1, ar, heavy, smg)
	again.expect(t, 1, ar, heavy, smg)

	h.Leave(legacy.Binding)
	step()
	observer.expectGear(t, 1, legacy.ID)
	again.expectGear(t, 1, legacy.ID)
	h.Leave(rival.Binding)
	step()
	observer.expect(t, 1, ar)
	again.expect(t, 1, ar)
	h.Leave(again.Binding)
	step()
	observer.expect(t, 1)
	step()
	observer.expect(t, 0)
	host.expect(t, 0)
	back.expect(t, 0)
	legacy.expect(t, 0)
	other.expect(t, 0)
}

// Keep the two players alone in one firing lane for a deterministic kill.
type gearDuel struct{ TeamDeathmatch }

func (gearDuel) Rules() ModeRules {
	rules := TeamDeathmatch{}.Rules()
	rules.BotFill = false
	rules.TimeLimit = 10
	return rules
}

func TestActorGearIntegrationRespawnAndRematch(t *testing.T) {
	yard := MapDefinition{ID: "yard", Name: "Yard", Version: "1", ClientScene: "yard", World: floorWorld()}
	for team := range 2 {
		for i := range 5 {
			spawn := Spawn{Team: team, Pos: Vec{X: float64(i * 3), Z: float64(-10 * team)}}
			if i > 0 {
				spawn.Role = "reserve"
			}
			yard.Spawns = append(yard.Spawns, spawn)
		}
	}
	mode := ModeRegistration{Info: gearDuel{}.Info(), New: func() ModeRuntime { return gearDuel{} }}
	catalog, err := NewCatalog([]MapDefinition{yard}, []ModeRegistration{mode}, yard.ID, mode.Info.ID)
	if err != nil {
		t.Fatal(err)
	}
	h, err := NewHubWithCatalog(catalog)
	if err != nil {
		t.Fatal(err)
	}
	step := func(ms int) {
		now := h.Started.Add(time.Duration(ms) * time.Millisecond)
		h.Tick(now)
		h.Tick(now.Add(time.Second / TickRate))
	}
	host := joinGearSession(t, h, Hello{Create: true, ActorGear: true, WeaponProtocol: 3})
	target := joinGearSession(t, h, Hello{Room: host.Room, Primary: "acr", WeaponProtocol: 3,
		WeaponBuilds: map[string]WeaponBuild{"acr": {Optic: "acrprism"}}})
	h.Handle(host.Binding, Command{Type: "start"})
	step(3000)
	host.expect(t, 1, target.row("acr", 0, map[string]any{"optic": "acrprism"}))

	// Changing attachments on the same gun is pending until a new life.
	h.Handle(target.Binding, Command{Type: "loadout", WeaponBuilds: map[string]WeaponBuild{"acr": {Optic: "acrholo"}}})
	step(4100)
	host.expect(t, 0)
	h.Handle(host.Binding, Command{Type: "shot", Weapon: "ar", ShotSeq: 1})
	step(4300)
	h.Handle(host.Binding, Command{Type: "shot", Weapon: "ar", ShotSeq: 2})
	step(4400)
	host.expect(t, 1)
	step(7500)
	host.expect(t, 1, target.row("acr", 1, map[string]any{"optic": "acrholo"}))

	// A waiting seat must not learn the previous game's builds or deaths.
	step(14000)
	waiting := joinGearSession(t, h, Hello{Room: host.Room, ActorGear: true, WeaponProtocol: 3,
		WeaponBuilds: map[string]WeaponBuild{"ar": {Magazine: "ext"}}})
	step(15000)
	waiting.expect(t, 0)
	h.Handle(host.Binding, Command{Type: "start"})
	step(20000)
	fresh := target.row("acr", 0, map[string]any{"optic": "acrholo"})
	extended := waiting.row("ar", 0, map[string]any{"magazine": "ext"})
	host.expect(t, 2, fresh, extended)
	waiting.expect(t, 2, fresh, extended)

	// The next round needs a new list even when every row stays identical.
	step(24000)
	step(35000)
	h.Handle(host.Binding, Command{Type: "start"})
	step(41000)
	host.expect(t, 3, fresh, extended)
	waiting.expect(t, 3, fresh, extended)

	// A single change at the start of a round also needs a full list.
	step(45000)
	h.Handle(waiting.Binding, Command{Type: "loadout", WeaponBuilds: map[string]WeaponBuild{"ar": {Magazine: "fast"}}})
	step(56000)
	h.Handle(host.Binding, Command{Type: "start"})
	step(62000)
	fast := waiting.row("ar", 0, map[string]any{"magazine": "fast"})
	host.expect(t, 4, fresh, fast)
	waiting.expect(t, 4, fresh, fast)
	target.expect(t, 0)
}
