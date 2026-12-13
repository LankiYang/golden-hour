package game

import (
	"errors"
	"strings"
	"time"
)

const (
	combatEvidenceWindow    = time.Minute
	combatEvidenceRetention = 10 * time.Minute
	combatEvidenceSeats     = 768
	combatSampleInterval    = TickRate / 5
	combatSampleLimit       = 5 * 60
	combatShotLimit         = 512
)

var (
	ErrEvidenceUnavailable = errors.New("近期没有这个玩家的战斗记录")
	ErrEvidenceAmbiguous   = errors.New("同名玩家有多条记录，请使用 UID 或房间号与席位编号")
	ErrEvidenceSelector    = errors.New("请指定 UID、完整昵称，或房间号与席位编号")
)

type EvidenceTarget struct {
	UID      string `json:"uid,omitempty"`
	Name     string `json:"name,omitempty"`
	RoomID   string `json:"roomId,omitempty"`
	PlayerID uint32 `json:"playerId,omitempty"`
}

type combatSample struct {
	AtMS       int64   `json:"atMs"`
	Round      uint64  `json:"round"`
	Tick       uint32  `json:"tick"`
	Position   Vec     `json:"position"`
	InputYaw   float64 `json:"inputYaw"`
	InputPitch float64 `json:"inputPitch"`
	InputSeq   uint32  `json:"inputSeq"`
	InputAgeMS int64   `json:"inputAgeMs"`
}

type combatShot struct {
	AtMS          int64   `json:"atMs"`
	Round         uint64  `json:"round"`
	Tick          uint32  `json:"tick"`
	RewindTick    uint32  `json:"rewindTick"`
	Origin        Vec     `json:"origin"`
	Yaw           float64 `json:"yaw"`
	Pitch         float64 `json:"pitch"`
	Weapon        string  `json:"weapon"`
	FirstVictimID uint32  `json:"firstVictimId,omitempty"`
	FirstDistance float64 `json:"firstDistance,omitempty"`
	PelletHits    uint8   `json:"pelletHits"`
	HumanHits     uint8   `json:"humanPelletHits"`
	HeadHits      uint8   `json:"headPelletHits"`
}

type CombatEvidence struct {
	EvidenceTarget
	MapID      string         `json:"mapId"`
	MapVersion string         `json:"mapVersion"`
	LastAtMS   int64          `json:"lastAtMs"`
	TickRate   int            `json:"tickRate"`
	Samples    []combatSample `json:"samples"`
	Shots      []combatShot   `json:"shots"`
}

type evidenceSeat struct {
	roomID string
	id     uint32
}

type evidenceBuffer[T any] struct {
	rows []T
	next int
}

func (b *evidenceBuffer[T]) add(row T, limit int) {
	if b.rows == nil {
		b.rows = make([]T, 0, limit)
	}
	if len(b.rows) < limit {
		b.rows = append(b.rows, row)
		return
	}
	b.rows[b.next] = row
	b.next = (b.next + 1) % limit
}

func (b *evidenceBuffer[T]) since(cutoff int64, timeOf func(T) int64) []T {
	out := make([]T, 0, len(b.rows))
	for i := range b.rows {
		row := b.rows[(b.next+i)%len(b.rows)]
		if timeOf(row) >= cutoff {
			out = append(out, row)
		}
	}
	return out
}

type combatHistory struct {
	target     EvidenceTarget
	mapID      string
	mapVersion string
	lastAtMS   int64
	samples    evidenceBuffer[combatSample]
	shots      evidenceBuffer[combatShot]
}

// EnableCombatEvidence prepares bounded in-memory storage for moderator review.
func (h *Hub) EnableCombatEvidence() {
	h.Lock()
	defer h.Unlock()
	if h.evidence == nil {
		h.evidence = make(map[evidenceSeat]*combatHistory)
	}
}

func (h *Hub) evidenceFor(r *Room, p *Player, atMS int64) *combatHistory {
	key := evidenceSeat{r.ID, p.ID}
	history := h.evidence[key]
	if history == nil {
		if len(h.evidence) >= combatEvidenceSeats {
			var oldest evidenceSeat
			var oldestTime int64
			first := true
			for seat, candidate := range h.evidence {
				if first || candidate.lastAtMS < oldestTime {
					oldest, oldestTime, first = seat, candidate.lastAtMS, false
				}
			}
			delete(h.evidence, oldest)
		}
		history = &combatHistory{
			target: EvidenceTarget{UID: p.UID, Name: p.Name, RoomID: r.ID, PlayerID: p.ID},
			mapID:  r.Map.ID, mapVersion: r.Map.Version,
		}
		h.evidence[key] = history
	}
	history.lastAtMS = atMS
	return history
}

func (h *Hub) recordCombatSample(r *Room, p *Player, now time.Time) {
	atMS := now.UnixMilli()
	h.evidenceMu.Lock()
	defer h.evidenceMu.Unlock()
	history := h.evidenceFor(r, p, atMS)
	history.samples.add(combatSample{
		AtMS: atMS, Round: r.Round, Tick: h.TickID, Position: p.Motion.Pos,
		InputYaw: p.Input.Yaw, InputPitch: p.Input.Pitch, InputSeq: p.Input.Seq,
		InputAgeMS: max(0, now.Sub(p.LastInput).Milliseconds()),
	}, combatSampleLimit)
}

func (h *Hub) recordCombatShot(r *Room, p *Player, shot combatShot) {
	shot.AtMS = h.Started.Add(time.Duration(h.Now * float64(time.Second))).UnixMilli()
	h.evidenceMu.Lock()
	defer h.evidenceMu.Unlock()
	history := h.evidenceFor(r, p, shot.AtMS)
	history.shots.add(shot, combatShotLimit)
}

func (h *Hub) pruneCombatEvidence(now time.Time) {
	cutoff := now.Add(-combatEvidenceRetention).UnixMilli()
	for key, history := range h.evidence {
		if history.lastAtMS < cutoff {
			delete(h.evidence, key)
		}
	}
}

func (h *Hub) CombatEvidence(target EvidenceTarget) (CombatEvidence, error) {
	uid, err := normalizeUID(target.UID)
	if err != nil {
		return CombatEvidence{}, err
	}
	name := strings.TrimSpace(target.Name)
	room := strings.ToUpper(strings.TrimSpace(target.RoomID))
	bySeat := room != "" || target.PlayerID != 0
	byText := (uid != "") != (name != "")
	if len(name) > 80 || len(room) > 32 ||
		(bySeat && (room == "" || target.PlayerID == 0 || uid != "" || name != "")) ||
		(!bySeat && !byText) {
		return CombatEvidence{}, ErrEvidenceSelector
	}

	h.Lock()
	defer h.Unlock()
	cutoff := time.Now().Add(-combatEvidenceRetention).UnixMilli()
	var selected *combatHistory
	if bySeat {
		selected = h.evidence[evidenceSeat{room, target.PlayerID}]
	} else {
		for _, history := range h.evidence {
			if history.lastAtMS < cutoff ||
				(uid != "" && history.target.UID != uid) ||
				(name != "" && !strings.EqualFold(history.target.Name, name)) {
				continue
			}
			if name != "" && selected != nil && (selected.target.UID == "" || selected.target.UID != history.target.UID) {
				return CombatEvidence{}, ErrEvidenceAmbiguous
			}
			if selected == nil || history.lastAtMS > selected.lastAtMS ||
				(history.lastAtMS == selected.lastAtMS && history.target.PlayerID > selected.target.PlayerID) {
				selected = history
			}
		}
	}
	if selected == nil || selected.lastAtMS < cutoff {
		return CombatEvidence{}, ErrEvidenceUnavailable
	}
	window := selected.lastAtMS - combatEvidenceWindow.Milliseconds()
	return CombatEvidence{
		EvidenceTarget: selected.target, MapID: selected.mapID, MapVersion: selected.mapVersion,
		LastAtMS: selected.lastAtMS, TickRate: TickRate,
		Samples: selected.samples.since(window, func(s combatSample) int64 { return s.AtMS }),
		Shots:   selected.shots.since(window, func(s combatShot) int64 { return s.AtMS }),
	}, nil
}
