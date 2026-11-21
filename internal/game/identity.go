package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// BanEntry is deliberately keyed by the UID read from the Toy SDK. Names are
// display-only and never participate in admission or enforcement.
type BanEntry struct {
	UID    string    `json:"uid"`
	Until  time.Time `json:"until,omitempty"`
	Reason string    `json:"reason,omitempty"`
}

func normalizeUID(value string) (string, error) {
	uid := strings.TrimSpace(value)
	if uid == "" {
		return "", nil
	}
	if len(uid) > 128 {
		return "", errors.New("UID 过长")
	}
	for _, r := range uid {
		if r < 0x21 || r == 0x7f || strings.ContainsRune("\"'\\<>", r) {
			return "", errors.New("UID 格式无效")
		}
	}
	return uid, nil
}

func (h *Hub) ensureIdentityState() {
	if h.bans == nil {
		h.bans = make(map[string]BanEntry)
	}
	if h.uidSessions == nil {
		h.uidSessions = make(map[string]int)
	}
}

// releaseUIDSessionLocked releases the active-session slot for a player.
// Disconnected grace-period players already released their slot in Disconnect,
// so this helper is intentionally idempotent.
func (h *Hub) releaseUIDSessionLocked(p *Player) {
	if p == nil || p.UID == "" || h.uidSessions[p.UID] == 0 {
		return
	}
	h.uidSessions[p.UID]--
	if h.uidSessions[p.UID] == 0 {
		delete(h.uidSessions, p.UID)
	}
}

func (h *Hub) banActiveLocked(uid string, now time.Time) bool {
	h.ensureIdentityState()
	ban, ok := h.bans[uid]
	if !ok {
		return false
	}
	if !ban.Until.IsZero() && !ban.Until.After(now) {
		delete(h.bans, uid)
		_ = h.saveBansLocked()
		return false
	}
	return true
}

func (h *Hub) BanFor(uid string, duration time.Duration, reason string) error {
	uid, err := normalizeUID(uid)
	if err != nil || uid == "" {
		if err != nil {
			return err
		}
		return errors.New("UID 不能为空")
	}
	if duration < 0 {
		return errors.New("封禁时长不能为负数")
	}
	h.Lock()
	defer h.Unlock()
	h.ensureIdentityState()
	entry := BanEntry{UID: uid, Reason: cleanName(reason)}
	if duration > 0 {
		entry.Until = time.Now().Add(duration)
	}
	h.bans[uid] = entry
	h.kickUIDLocked(uid, "账号已被封禁")
	return h.saveBansLocked()
}

func (h *Hub) Unban(uid string) error {
	uid, err := normalizeUID(uid)
	if err != nil || uid == "" {
		if err != nil {
			return err
		}
		return errors.New("UID 不能为空")
	}
	h.Lock()
	defer h.Unlock()
	h.ensureIdentityState()
	delete(h.bans, uid)
	return h.saveBansLocked()
}

func (h *Hub) Bans() []BanEntry {
	h.Lock()
	defer h.Unlock()
	h.ensureIdentityState()
	now := time.Now()
	for uid := range h.bans {
		if !h.banActiveLocked(uid, now) {
			continue
		}
	}
	out := make([]BanEntry, 0, len(h.bans))
	for _, entry := range h.bans {
		out = append(out, entry)
	}
	return out
}

func (h *Hub) Kick(uid, reason string) error {
	uid, err := normalizeUID(uid)
	if err != nil || uid == "" {
		if err != nil {
			return err
		}
		return errors.New("UID 不能为空")
	}
	h.Lock()
	defer h.Unlock()
	h.kickUIDLocked(uid, reason)
	return nil
}

func (h *Hub) kickUIDLocked(uid, reason string) {
	for _, r := range h.Rooms {
		changed := false
		for id, p := range r.Players {
			if p.Bot || p.UID != uid {
				continue
			}
			if p.Peer != nil {
				p.Peer.Close(reason)
			}
			h.releaseUIDSessionLocked(p)
			delete(r.Players, id)
			changed = true
		}
		if !changed {
			continue
		}
		h.fillBots(r)
		h.migrate(r)
		h.broadcastRoom(r)
		if humanCount(r) == 0 {
			delete(h.Rooms, r.ID)
			h.publishRoom(r)
		}
	}
}

func (h *Hub) LoadBans(path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil
	}
	// Remember the path even when the file does not exist yet, so the first
	// admin ban creates a durable file instead of silently remaining in memory.
	h.Lock()
	h.ensureIdentityState()
	h.banFile = path
	h.Unlock()
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var entries []BanEntry
	if err := json.Unmarshal(data, &entries); err != nil {
		return fmt.Errorf("读取封禁表: %w", err)
	}
	h.Lock()
	defer h.Unlock()
	h.ensureIdentityState()
	now := time.Now()
	for _, entry := range entries {
		uid, err := normalizeUID(entry.UID)
		if err != nil || uid == "" || (!entry.Until.IsZero() && !entry.Until.After(now)) {
			continue
		}
		entry.UID = uid
		h.bans[uid] = entry
	}
	return nil
}

func (h *Hub) saveBansLocked() error {
	if strings.TrimSpace(h.banFile) == "" {
		return nil
	}
	entries := make([]BanEntry, 0, len(h.bans))
	for _, entry := range h.bans {
		entries = append(entries, entry)
	}
	data, err := json.MarshalIndent(entries, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(h.banFile), 0o750); err != nil {
		return err
	}
	tmp := h.banFile + ".tmp"
	if err := os.WriteFile(tmp, append(data, '\n'), 0o640); err != nil {
		return err
	}
	return os.Rename(tmp, h.banFile)
}
