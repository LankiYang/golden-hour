package game

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func historyRows(t *testing.T, dir string) []historyRecord {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "*.jsonl"))
	if err != nil || len(files) == 0 {
		t.Fatalf("history archive files: %v %v", files, err)
	}
	var result []historyRecord
	for _, file := range files {
		info, err := os.Stat(file)
		if err != nil || info.Mode().Perm() != 0600 {
			t.Fatalf("history file must be private: %v %v", info, err)
		}
		payload, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, line := range strings.Split(strings.TrimSpace(string(payload)), "\n") {
			if line == "" {
				continue
			}
			var record historyRecord
			if err := json.Unmarshal([]byte(line), &record); err != nil {
				t.Fatal(err)
			}
			result = append(result, record)
		}
	}
	return result
}

func historyJoin(t *testing.T, h *Hub, hello Hello) Binding {
	t.Helper()
	binding, err := h.Join(hello, &testPeer{})
	if err != nil {
		t.Fatal(err)
	}
	return binding
}

func TestMatchHistoryKeepsLobbyVisitorsAndCompletedRoundsAcrossRestart(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "history")
	h := NewHub(floorWorld())
	if err := h.EnableMatchHistory(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(h.CloseMatchHistory)
	host := historyJoin(t, h, Hello{Create: true, UID: "account-a", Name: "雲天頂1", SourceIP: "203.0.113.21"})
	visitor := historyJoin(t, h, Hello{Room: host.Room, UID: "visitor", Name: "Lobby visitor"})
	h.Leave(visitor)
	victim := historyJoin(t, h, Hello{Room: host.Room, UID: "account-b", Name: "Other player"})
	h.Handle(host, Command{Type: "start"})
	h.Tick(h.Started.Add(4 * time.Second))
	room := h.Rooms[host.Room]
	live(h, room)
	room.ScoreLimit = 1
	shooter, target := room.Players[host.ID], room.Players[victim.ID]
	shooter.Motion.Pos, target.Motion.Pos, target.HP = Vec{}, Vec{Z: -10}, 30
	h.Handle(host, Command{Type: "shot", Yaw: 1}) // Accepted miss.
	h.Handle(host, Command{Type: "shot"})         // Rejected during cooldown.
	h.Now += 1
	h.Handle(host, Command{Type: "shot"}) // Ends the match.
	h.Leave(host)
	h.CloseMatchHistory()

	restarted := NewHub(floorWorld())
	if err := restarted.EnableMatchHistory(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(restarted.CloseMatchHistory)
	historyJoin(t, restarted, Hello{Create: true, UID: "account-a", Name: "New nickname"})
	restarted.CloseMatchHistory()

	var sawLobby, sawRename bool
	var completed *historyMatchStats
	for _, row := range historyRows(t, dir) {
		switch row.UID {
		case "visitor":
			if row.Event == "match_start" || row.Event == "match_end" {
				t.Fatal("lobby-only visitor was included in a match")
			}
			sawLobby = sawLobby || row.Event == "join"
		case "account-a":
			sawRename = sawRename || row.Event == "join" && row.Name == "New nickname"
			if row.Event == "match_end" {
				if completed != nil || row.Name != "雲天頂1" || row.IP != "203.0.113.21" || row.MatchRound != 1 {
					t.Fatalf("incorrect completed record: %+v", row)
				}
				completed = row.Match
			}
		case "account-b":
		default:
			t.Fatalf("unexpected non-human record: %+v", row)
		}
	}
	if !sawLobby || !sawRename || completed == nil || completed.Reason != "completed" ||
		completed.Result == nil || completed.Kills != 1 || completed.HumanKills != 1 {
		t.Fatalf("missing or invalid history: lobby=%v rename=%v completed=%+v", sawLobby, sawRename, completed)
	}
	want := historyWeaponStats{
		Weapon: "ar", Shots: 2, HitShots: 1, HumanHitShots: 1,
		PelletHits: 1, HeadHits: 1, HumanHits: 1, HumanHeadHits: 1,
	}
	if len(completed.Weapons) != 1 || completed.Weapons[0] != want {
		t.Fatalf("invalid shot totals including match-ending shot: %+v", completed.Weapons)
	}
}

func TestMatchHistorySavesSeparateHumanSegmentsOnResume(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "history")
	h := NewHub(floorWorld())
	if err := h.EnableMatchHistory(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(h.CloseMatchHistory)
	a := historyJoin(t, h, Hello{Create: true, UID: "account", Name: "Player", SourceIP: "203.0.113.21"})
	h.Handle(a, Command{Type: "start"})
	h.Tick(h.Started.Add(4 * time.Second))
	p := h.Rooms[a.Room].Players[a.ID]
	p.Kills = 2
	h.Disconnect(a)
	p.Kills = 5 // Server bot took over the disconnected seat.
	b := historyJoin(t, h, Hello{Room: a.Room, UID: "account", Resume: p.Token, SourceIP: "203.0.113.22"})
	h.Disconnect(a) // An obsolete connection may finish closing after resume.
	p.Kills = 6
	h.CloseMatchHistory()

	var segments []historyRecord
	for _, row := range historyRows(t, dir) {
		if row.Event == "match_end" {
			segments = append(segments, row)
		}
	}
	if len(segments) != 2 {
		t.Fatalf("expected two connected segments: %+v", segments)
	}
	first, last := segments[0], segments[1]
	if first.Match.Reason != "disconnected" || first.Match.Kills != 2 || first.IP != "203.0.113.21" ||
		last.Match.Reason != "server_shutdown" || last.Match.Kills != 1 || last.IP != "203.0.113.22" ||
		last.PlayerID != first.PlayerID || last.MatchRound != first.MatchRound || last.Generation != b.Generation {
		t.Fatalf("invalid connected segments: %+v %+v", first, last)
	}
}

func TestMatchHistoryKeepsDefusalSubroundsInTheSameMatch(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "history")
	h := newTestDefusalHub(t)
	if err := h.EnableMatchHistory(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(h.CloseMatchHistory)
	player := historyJoin(t, h, Hello{Create: true, UID: "defusal-player"})
	h.Handle(player, Command{Type: "start"})
	h.Tick(h.Started.Add(4 * time.Second))
	r := h.Rooms[player.Room]
	mode := r.Mode.(*defusal)
	r.Players[player.ID].Kills = 1
	mode.resolve(h, r, 0, "first subround")
	h.Tick(h.Started.Add(9 * time.Second))
	h.Tick(h.Started.Add(13 * time.Second))
	r.Players[player.ID].Kills++
	r.Scores[0] = defusalRoundLimit - 1
	mode.resolve(h, r, 0, "match won")
	h.CloseMatchHistory()

	var starts, ends int
	for _, row := range historyRows(t, dir) {
		switch row.Event {
		case "match_start":
			starts++
		case "match_end":
			ends++
			if row.MatchRound != 1 || row.Match.Kills != 2 || row.Match.Reason != "completed" {
				t.Fatalf("incomplete defusal match record: %+v %+v", row, row.Match)
			}
		}
	}
	if starts != 1 || ends != 1 {
		t.Fatalf("the two subrounds should share one match: starts=%d ends=%d", starts, ends)
	}
}
