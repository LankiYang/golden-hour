package game

import (
	"errors"
	"testing"
	"time"
)

func TestCombatEvidenceRecordsResolvedShotsAndSurvivesLeaving(t *testing.T) {
	h, a, b, room := pair(t)
	h.EnableCombatEvidence()
	live(h, room)
	shooter, victim := room.Players[a.ID], room.Players[b.ID]
	shooter.Motion.Pos, victim.Motion.Pos = Vec{}, Vec{Z: -10}
	h.TickID = combatSampleInterval - 1
	h.ApplyInput(a, Input{Type: "input", Seq: 1, Yaw: .2})
	h.Tick(h.Started.Add(10 * time.Second))

	h.Handle(a, Command{Type: "shot", Tick: h.TickID})
	h.Handle(a, Command{Type: "shot", Tick: h.TickID}) // Weapon cooldown rejects this one.
	h.Tick(h.Started.Add(11 * time.Second))
	h.Handle(a, Command{Type: "shot", Tick: h.TickID, Yaw: 1}) // Accepted miss.
	h.Leave(a)

	target := EvidenceTarget{RoomID: room.ID, PlayerID: a.ID}
	evidence, err := h.CombatEvidence(target)
	if err != nil || len(evidence.Samples) != 1 || len(evidence.Shots) != 2 {
		t.Fatalf("expected a sample and two accepted shots after leaving: %+v, %v", evidence, err)
	}
	sample := evidence.Samples[0]
	if evidence.Name != "Alice" || sample.InputSeq != 1 || sample.InputYaw != .2 || sample.Tick != combatSampleInterval {
		t.Fatalf("wrong player sample: %+v", evidence)
	}
	hit, miss := evidence.Shots[0], evidence.Shots[1]
	if hit.PelletHits != 1 || hit.HumanHits != 1 || hit.HeadHits != 1 || hit.FirstVictimID != b.ID ||
		hit.FirstDistance < 9 || hit.FirstDistance > 10 || hit.RewindTick != sample.Tick ||
		miss.PelletHits != 0 || miss.FirstVictimID != 0 {
		t.Fatalf("wrong resolved shots: %+v", evidence.Shots)
	}
	h.pruneCombatEvidence(h.Started.Add(11*time.Second + combatEvidenceRetention + time.Second))
	if _, err := h.CombatEvidence(target); !errors.Is(err, ErrEvidenceUnavailable) {
		t.Fatalf("expired evidence is still accessible: %v", err)
	}
}

func TestCombatEvidenceDoesNotResolveAmbiguousNicknames(t *testing.T) {
	h, a, b, room := pair(t)
	h.EnableCombatEvidence()
	live(h, room)
	room.Players[a.ID].Name, room.Players[a.ID].UID = "Same", "first"
	room.Players[b.ID].Name, room.Players[b.ID].UID = "same", "second"
	now := time.Now()
	h.recordCombatSample(room, room.Players[a.ID], now)
	h.recordCombatSample(room, room.Players[b.ID], now)

	if _, err := h.CombatEvidence(EvidenceTarget{Name: "SAME"}); !errors.Is(err, ErrEvidenceAmbiguous) {
		t.Fatalf("shared nickname should require a stable target: %v", err)
	}
	evidence, err := h.CombatEvidence(EvidenceTarget{UID: "second"})
	if err != nil || evidence.PlayerID != b.ID {
		t.Fatalf("exact UID selected wrong seat: %+v, %v", evidence, err)
	}
}
