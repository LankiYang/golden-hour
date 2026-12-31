package game

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync/atomic"
	"time"
)

type historyRecord struct {
	Version     int                `json:"version"`
	At          time.Time          `json:"at"`
	Event       string             `json:"event"`
	RoomID      string             `json:"roomId"`
	RoomCreated time.Time          `json:"roomCreatedAt"`
	MapID       string             `json:"mapId"`
	MapVersion  string             `json:"mapVersion"`
	ModeID      string             `json:"modeId"`
	PlayerID    uint32             `json:"playerId"`
	Generation  uint64             `json:"generation"`
	Team        int                `json:"team"`
	UID         string             `json:"uid"`
	Name        string             `json:"name"`
	IP          string             `json:"ip,omitempty"`
	MatchRound  uint64             `json:"matchRound,omitempty"`
	Match       *historyMatchStats `json:"match,omitempty"`
}

type historyMatchStats struct {
	StartedAt  time.Time            `json:"startedAt"`
	Reason     string               `json:"reason"`
	Kills      int                  `json:"kills"`
	HumanKills int                  `json:"humanKills"`
	Deaths     int                  `json:"deaths"`
	Score      int                  `json:"score"`
	Weapons    []historyWeaponStats `json:"weapons,omitempty"`
	Result     *historyMatchResult  `json:"result,omitempty"`
}

type historyMatchResult struct {
	Scores       [2]int `json:"scores"`
	WinnerTeam   int    `json:"winnerTeam"`
	WinnerPlayer uint32 `json:"winnerPlayer,omitempty"`
	Label        string `json:"label,omitempty"`
}

type historyWeaponStats struct {
	Weapon        string `json:"weapon"`
	Shots         int    `json:"shots"`
	HitShots      int    `json:"hitShots"`
	HumanHitShots int    `json:"humanHitShots"`
	PelletHits    int    `json:"pelletHits"`
	HeadHits      int    `json:"headPelletHits"`
	HumanHits     int    `json:"humanPelletHits"`
	HumanHeadHits int    `json:"humanHeadPelletHits"`
}

type matchParticipation struct {
	started              time.Time
	round                uint64
	kills, deaths, score int
	humanKills           int
	weapons              [numWeapons]historyWeaponStats
}

type historyShot struct {
	weapon   *historyWeaponStats
	round    *roundShotStats
	hit      bool
	head     bool
	hitHuman bool
}

func (s *historyShot) hitTarget(human, head bool) {
	if s.round == nil && s.weapon == nil {
		return
	}
	// Record the contact before damage can synchronously finish the match.
	// Per-seat results and the optional history writer can run independently.
	if !s.hit {
		if s.round != nil {
			s.round.Hits++
		}
		if s.weapon != nil {
			s.weapon.HitShots++
		}
		s.hit = true
	}
	if s.round != nil && head && !s.head {
		s.round.Head++
		s.head = true
	}
	stats := s.weapon
	if stats == nil {
		return
	}
	stats.PelletHits++
	if head {
		stats.HeadHits++
	}
	if human {
		if !s.hitHuman {
			stats.HumanHitShots++
			s.hitHuman = true
		}
		stats.HumanHits++
		if head {
			stats.HumanHeadHits++
		}
	}
}

type matchHistory struct {
	dir, day string
	file     *os.File
	records  chan historyRecord
	done     chan struct{}
	dropped  atomic.Uint64
}

// EnableMatchHistory opens a private local archive before accepting players.
// Its writer runs independently of the simulation and never logs player data.
func (h *Hub) EnableMatchHistory(dir string) error {
	h.Lock()
	defer h.Unlock()
	if h.matchHistory != nil {
		return fmt.Errorf("match history is already enabled")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	info, err := os.Stat(dir)
	if err != nil {
		return err
	}
	if info.Mode().Perm()&0077 != 0 {
		return fmt.Errorf("match history directory must have permissions 0700 or stricter")
	}
	store := &matchHistory{dir: dir, records: make(chan historyRecord, 4096), done: make(chan struct{})}
	if err := store.rotate(time.Now()); err != nil {
		return err
	}
	h.matchHistory = store
	go store.run()
	return nil
}

// CloseMatchHistory saves partial matches and drains records on graceful stop.
func (h *Hub) CloseMatchHistory() {
	h.Lock()
	store := h.matchHistory
	if store == nil {
		h.Unlock()
		return
	}
	now := time.Now()
	for _, r := range h.Rooms {
		for _, p := range r.Players {
			h.finishParticipation(r, p, "server_shutdown", nil, now)
		}
	}
	h.matchHistory = nil
	close(store.records)
	h.Unlock()
	<-store.done
}

func (h *Hub) recordHistoryEvent(r *Room, p *Player, event string, round uint64, match *historyMatchStats, at time.Time) {
	store := h.matchHistory
	if store == nil || p.Bot {
		return
	}
	row := historyRecord{
		Version: 1, At: at.UTC(), Event: event, RoomID: r.ID, RoomCreated: r.Created.UTC(),
		MapID: r.Map.ID, MapVersion: r.Map.Version, ModeID: h.mode(r).Info().ID,
		PlayerID: p.ID, Generation: p.Generation, Team: p.Team, UID: p.UID, Name: p.Name, IP: p.SourceIP,
		MatchRound: round, Match: match,
	}
	select {
	case store.records <- row:
	default:
		store.dropped.Add(1)
	}
}

func (h *Hub) startParticipation(r *Room, p *Player, at time.Time) {
	if h.matchHistory == nil || p.Bot || p.Peer == nil || p.participation != nil || !h.mode(r).Active(r) {
		return
	}
	p.participation = &matchParticipation{
		started: at.UTC(), round: progressionRound(r), kills: p.Kills, deaths: p.Deaths, score: p.Score,
	}
	h.recordHistoryEvent(r, p, "match_start", p.participation.round, nil, at)
}

func (h *Hub) finishParticipation(r *Room, p *Player, reason string, result *historyMatchResult, at time.Time) {
	play := p.participation
	if play == nil {
		return
	}
	p.participation = nil
	stats := &historyMatchStats{
		StartedAt: play.started, Reason: reason, Result: result,
		Kills: p.Kills - play.kills, Deaths: p.Deaths - play.deaths, Score: p.Score - play.score,
		HumanKills: play.humanKills,
	}
	for i, weapon := range play.weapons {
		if weapon.Shots > 0 {
			weapon.Weapon = Weapons[i].ID
			stats.Weapons = append(stats.Weapons, weapon)
		}
	}
	h.recordHistoryEvent(r, p, "match_end", play.round, stats, at)
}

func (s *matchHistory) rotate(now time.Time) error {
	day := now.UTC().Format("2006-01-02")
	if s.file != nil && s.day == day {
		return nil
	}
	path := filepath.Join(s.dir, day+"-"+randomToken(9)+".jsonl")
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL|os.O_APPEND, 0600)
	if err != nil {
		return err
	}
	if s.file != nil {
		s.file.Close()
	}
	s.file, s.day = file, day
	return nil
}

func (s *matchHistory) run() {
	defer close(s.done)
	defer func() { s.file.Close() }()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	count := 0
	flush := func() {
		if count > 0 {
			if err := s.writeBatch(buf.Bytes()); err != nil {
				log.Printf("match history: failed to persist %d records: %v", count, err)
			}
			buf.Reset()
			count = 0
		}
		if lost := s.dropped.Swap(0); lost > 0 {
			log.Printf("match history: writer queue full, dropped %d records", lost)
		}
	}
	for {
		select {
		case row, ok := <-s.records:
			if !ok {
				flush()
				return
			}
			if err := enc.Encode(row); err != nil {
				log.Printf("match history: could not encode record: %v", err)
				continue
			}
			count++
			if count == 128 {
				flush()
			}
		case <-ticker.C:
			flush()
		}
	}
}

func (s *matchHistory) writeBatch(data []byte) error {
	if err := s.rotate(time.Now()); err != nil {
		return err
	}
	info, err := s.file.Stat()
	if err != nil {
		return err
	}
	if n, err := s.file.Write(data); err != nil {
		if n > 0 {
			// A new file is opened on the next flush if the incomplete tail
			// cannot be removed. Readers skip unterminated trailing records.
			if s.file.Truncate(info.Size()) != nil {
				s.day = ""
			}
		}
		return err
	}
	return s.file.Sync()
}
