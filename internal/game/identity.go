package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Each entry restricts one UID or exact IP. A dual ban is two independent
// entries: either match denies entry. Existing UID-only JSON files still load.
type BanEntry struct {
	UID    string    `json:"uid,omitempty"`
	IP     string    `json:"ip,omitempty"`
	Until  time.Time `json:"until,omitempty"`
	Reason string    `json:"reason,omitempty"`
}

var ErrBanPersistence = errors.New("封禁表保存失败")

func (h *Hub) BansPersistent() bool {
	h.Lock()
	defer h.Unlock()
	return h.banFile != ""
}

func normalizeUID(value string) (string, error) {
	uid := strings.TrimSpace(value)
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

func validToyUID(uid string) bool {
	const prefix = "toid_v1_k"
	const payloadLength = 44
	if len(uid) != len(prefix)+2+1+payloadLength || !strings.HasPrefix(uid, prefix) || uid[len(prefix)+2] != '_' {
		return false
	}
	if uid[len(prefix)] < '0' || uid[len(prefix)] > '9' || uid[len(prefix)+1] < '0' || uid[len(prefix)+1] > '9' {
		return false
	}
	for _, r := range uid[len(prefix)+3:] {
		if (r < 'a' || r > 'z') && (r < 'A' || r > 'Z') && (r < '0' || r > '9') && r != '-' && r != '_' {
			return false
		}
	}
	return true
}

// NormalizeIP only accepts exact, unscoped addresses, and coalesces mapped IPv4.
// Empty input is allowed for internal callers without a network transport.
func NormalizeIP(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", nil
	}
	ip, err := netip.ParseAddr(value)
	if err != nil || ip.Zone() != "" {
		return "", errors.New("IP 必须是 IPv4 或 IPv6 地址，不能含端口、网段或作用域")
	}
	return ip.Unmap().String(), nil
}

func normalizeTargets(uid, ip string) (string, string, error) {
	uid, err := normalizeUID(uid)
	if err != nil {
		return "", "", err
	}
	ip, err = NormalizeIP(ip)
	if err != nil {
		return "", "", err
	}
	if uid == "" && ip == "" {
		return "", "", errors.New("至少指定 UID 或 IP")
	}
	if ip != "" {
		addr := netip.MustParseAddr(ip)
		if addr.IsLoopback() || !addr.IsGlobalUnicast() {
			return "", "", errors.New("不能封禁回环、未指定、组播或广播地址")
		}
	}
	return uid, ip, nil
}

func (h *Hub) ensureIdentityState() {
	if h.bans == nil {
		h.bans = make(map[string]BanEntry)
	}
	if h.ipBans == nil {
		h.ipBans = make(map[string]BanEntry)
	}
	if h.uidSessions == nil {
		h.uidSessions = make(map[string]int)
	}
}

// Disconnected grace-period players already released their active-session slot.
func (h *Hub) releaseUIDSessionLocked(p *Player) {
	if p == nil || p.Peer == nil || p.UID == "" || h.uidSessions[p.UID] == 0 {
		return
	}
	h.uidSessions[p.UID]--
	if h.uidSessions[p.UID] == 0 {
		delete(h.uidSessions, p.UID)
	}
}

func activeBan(entries map[string]BanEntry, key string, now time.Time) bool {
	entry, ok := entries[key]
	return key != "" && ok && (entry.Until.IsZero() || entry.Until.After(now))
}
func (h *Hub) banActiveLocked(uid string, now time.Time) bool  { return activeBan(h.bans, uid, now) }
func (h *Hub) ipBanActiveLocked(ip string, now time.Time) bool { return activeBan(h.ipBans, ip, now) }

// IPBanned checks before transport upgrade. Join repeats the check under lock.
func (h *Hub) IPBanned(ip string) bool {
	ip, err := NormalizeIP(ip)
	if err != nil || ip == "" {
		return false
	}
	h.Lock()
	defer h.Unlock()
	return h.ipBanActiveLocked(ip, time.Now())
}

func (h *Hub) BanFor(uid string, duration time.Duration, reason string) error {
	return h.BanTargets(uid, "", duration, reason)
}

// BanTargets atomically persists both restrictions before closing any peers.
// Failed writes leave admission and connected peers unchanged.
func (h *Hub) BanTargets(uid, ip string, duration time.Duration, reason string) error {
	uid, ip, err := normalizeTargets(uid, ip)
	if err != nil {
		return err
	}
	if duration < 0 {
		return errors.New("封禁时长不能为负数")
	}
	reason = strings.TrimSpace(reason)
	if len([]rune(reason)) > 200 {
		return errors.New("封禁理由不能超过 200 字")
	}
	h.Lock()
	defer h.Unlock()
	h.ensureIdentityState()
	oldUID, hadUID := h.bans[uid]
	oldIP, hadIP := h.ipBans[ip]
	entry := BanEntry{Reason: reason}
	if duration > 0 {
		entry.Until = time.Now().Add(duration)
	}
	if uid != "" {
		b := entry
		b.UID = uid
		h.bans[uid] = b
	}
	if ip != "" {
		b := entry
		b.IP = ip
		h.ipBans[ip] = b
	}
	if err := h.saveBansLocked(); err != nil {
		if hadUID {
			h.bans[uid] = oldUID
		} else {
			delete(h.bans, uid)
		}
		if hadIP {
			h.ipBans[ip] = oldIP
		} else {
			delete(h.ipBans, ip)
		}
		return fmt.Errorf("%w: %v", ErrBanPersistence, err)
	}
	h.kickTargetsLocked(uid, ip, "账号或 IP 已被封禁")
	return nil
}

func (h *Hub) Unban(uid string) error { return h.UnbanTargets(uid, "") }
func (h *Hub) UnbanTargets(uid, ip string) error {
	uid, ip, err := normalizeTargets(uid, ip)
	if err != nil {
		return err
	}
	h.Lock()
	defer h.Unlock()
	h.ensureIdentityState()
	oldUID, hadUID := h.bans[uid]
	oldIP, hadIP := h.ipBans[ip]
	delete(h.bans, uid)
	delete(h.ipBans, ip)
	if err := h.saveBansLocked(); err != nil {
		if hadUID {
			h.bans[uid] = oldUID
		}
		if hadIP {
			h.ipBans[ip] = oldIP
		}
		return fmt.Errorf("%w: %v", ErrBanPersistence, err)
	}
	return nil
}

func (h *Hub) bansLocked() []BanEntry {
	now := time.Now()
	out := make([]BanEntry, 0, len(h.bans)+len(h.ipBans))
	for _, entries := range []map[string]BanEntry{h.bans, h.ipBans} {
		for key, entry := range entries {
			if activeBan(entries, key, now) {
				out = append(out, entry)
			} else {
				delete(entries, key)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].UID != out[j].UID {
			return out[i].UID < out[j].UID
		}
		return out[i].IP < out[j].IP
	})
	return out
}
func (h *Hub) Bans() []BanEntry {
	h.Lock()
	defer h.Unlock()
	return h.bansLocked()
}

func (h *Hub) Kick(uid, reason string) error { return h.KickTargets(uid, "", reason) }
func (h *Hub) KickTargets(uid, ip, reason string) error {
	uid, ip, err := normalizeTargets(uid, ip)
	if err != nil {
		return err
	}
	h.Lock()
	defer h.Unlock()
	h.kickTargetsLocked(uid, ip, reason)
	return nil
}
func (h *Hub) kickTargetsLocked(uid, ip, reason string) {
	now := time.Now()
	for _, r := range h.Rooms {
		changed := false
		for id, p := range r.Players {
			if p.Bot || !((uid != "" && p.UID == uid) || (ip != "" && p.SourceIP == ip)) {
				continue
			}
			h.finishParticipation(r, p, "moderated", nil, now)
			h.recordHistoryEvent(r, p, "moderated", 0, nil, now)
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

// Private administration data, never included in public events. Disconnected
// seats remain here during the normal resume grace period.
type AdminPlayer struct {
	RoomID    string `json:"roomId"`
	PlayerID  uint32 `json:"playerId"`
	UID       string `json:"uid"`
	Name      string `json:"name"`
	IP        string `json:"ip"`
	Connected bool   `json:"connected"`
	Host      bool   `json:"host"`
}

func (h *Hub) AdminPlayers() []AdminPlayer {
	h.Lock()
	defer h.Unlock()
	out := make([]AdminPlayer, 0)
	for _, r := range h.Rooms {
		for _, p := range r.Players {
			if !p.Bot {
				out = append(out, AdminPlayer{r.ID, p.ID, p.UID, p.Name, p.SourceIP, p.Peer != nil, r.Host == p.ID})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].RoomID != out[j].RoomID {
			return out[i].RoomID < out[j].RoomID
		}
		return out[i].PlayerID < out[j].PlayerID
	})
	return out
}

func (h *Hub) LoadBans(path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil
	}
	h.Lock()
	defer h.Unlock()
	h.ensureIdentityState()
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		h.banFile = path
		return nil
	}
	if err != nil {
		return err
	}
	var entries []BanEntry
	if err := json.Unmarshal(data, &entries); err != nil {
		return fmt.Errorf("读取封禁表: %w", err)
	}
	uidBans, ipBans := make(map[string]BanEntry), make(map[string]BanEntry)
	now := time.Now()
	for i, entry := range entries {
		uid, ip, err := normalizeTargets(entry.UID, entry.IP)
		if err != nil {
			return fmt.Errorf("封禁表第 %d 条: %w", i+1, err)
		}
		if !entry.Until.IsZero() && !entry.Until.After(now) {
			continue
		}
		if uid != "" {
			b := entry
			b.UID, b.IP = uid, ""
			uidBans[uid] = b
		}
		if ip != "" {
			b := entry
			b.UID, b.IP = "", ip
			ipBans[ip] = b
		}
	}
	h.bans, h.ipBans, h.banFile = uidBans, ipBans, path
	return nil
}

func (h *Hub) saveBansLocked() error {
	if strings.TrimSpace(h.banFile) == "" {
		return nil
	}
	data, err := json.MarshalIndent(h.bansLocked(), "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(h.banFile), 0o750); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(h.banFile), ".bans-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	// CreateTemp uses 0600 so account/IP data is not exposed to other users.
	if _, err := tmp.Write(append(data, '\n')); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), h.banFile)
}
