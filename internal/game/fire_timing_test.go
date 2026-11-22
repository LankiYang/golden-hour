package game

import (
	"encoding/binary"
	"testing"
	"time"
)

func TestRifleMaintainsCadenceOnSixtyHzClock(t *testing.T) {
	h, a, _, r := pair(t)
	live(h, r)
	p := r.Players[a.ID]
	p.Motion = Motion{Ground: true}
	start := h.Started.Add(10 * time.Second)
	fired := 20
	next := 0
	for frame := 0; frame < 140; frame++ {
		elapsed := float64(frame) * Step
		h.Tick(start.Add(time.Duration(elapsed * float64(time.Second))))
		if next < fired && elapsed+1e-6 >= float64(next)*Weapons[0].Interval {
			h.Handle(a, Command{Type: "shot", Pitch: 1.4})
			next++
		}
	}
	if consumed := Weapons[0].Mag - p.Ammo[0]; consumed != fired {
		t.Fatalf("client fired %d times at weapon cadence, server consumed %d rounds", fired, consumed)
	}
}

func TestEarlyShotWaitsForCooldownAndAcknowledgesExactlyOnce(t *testing.T) {
	h, a, _, r := pair(t)
	live(h, r)
	p := r.Players[a.ID]
	p.Motion = Motion{Ground: true}
	p.FireAt = h.Now + 2*Step
	initial := p.Ammo[0]
	for _, seq := range []uint32{1, 1, 2} {
		h.Handle(a, Command{Type: "shot", Weapon: "ar", Pitch: 1.4, ShotSeq: seq})
	}
	ack := func() uint32 {
		legacy := h.snapshot(r)
		withAcks := snapshotWithShotAcks(r, legacy)
		return binary.LittleEndian.Uint32(withAcks[len(legacy):])
	}
	h.Tick(h.Started.Add(10*time.Second + 17*time.Millisecond))
	if p.Ammo[0] != initial || ack() != 0 {
		t.Fatal("pending shot spent ammo or advanced the acknowledgement before cooldown")
	}
	h.Tick(h.Started.Add(10*time.Second + 34*time.Millisecond))
	if p.Ammo[0] != initial-1 || ack() != 2 {
		t.Fatal("exactly one round should fire and both requests should be settled")
	}
	// A switch cancels any outstanding shot instead of firing the new weapon.
	h.Tick(h.Started.Add(10*time.Second + 90*time.Millisecond))
	h.Handle(a, Command{Type: "shot", Weapon: "ar", Pitch: 1.4, ShotSeq: 3})
	if p.pendingShot == nil {
		t.Fatal("expected another pending shot")
	}
	h.Handle(a, Command{Type: "equip", Weapon: "pistol"})
	h.Tick(h.Started.Add(11 * time.Second))
	if p.Ammo[0] != initial-1 || p.Ammo[3] != Weapons[3].Mag || ack() != 3 {
		t.Fatal("shot crossed into the newly equipped weapon")
	}
}

func TestReloadAfterBufferedShotSpendsTheLastRoundFirst(t *testing.T) {
	h, a, _, r := pair(t)
	live(h, r)
	p := r.Players[a.ID]
	p.Motion = Motion{Ground: true}
	p.Ammo[0], p.FireAt = 1, h.Now+Step
	h.Handle(a, Command{Type: "shot", Weapon: "ar", Pitch: 1.4, ShotSeq: 1})
	h.Handle(a, Command{Type: "reload"})
	if p.ReloadAt != 0 {
		t.Fatal("reload overtook a valid buffered shot")
	}
	h.Tick(h.Started.Add(10*time.Second + 17*time.Millisecond))
	if p.Ammo[0] != 0 || p.ReloadAt <= h.Now {
		t.Fatal("last shot must spend its round before reload starts")
	}
}
