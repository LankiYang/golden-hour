package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func joinModerationPlayer(t *testing.T, h *Hub, room, uid, ip string) (Binding, *testPeer) {
	t.Helper()
	peer := &testPeer{}
	b, err := h.Join(Hello{Create: room == "", Room: room, Name: uid, UID: uid, SourceIP: ip}, peer)
	if err != nil {
		t.Fatal(err)
	}
	return b, peer
}

func TestDualBanHasIndependentUIDAndIPRestrictions(t *testing.T) {
	h := NewHub(floorWorld())
	path := filepath.Join(t.TempDir(), "moderation", "bans.json")
	if err := h.LoadBans(path); err != nil {
		t.Fatal(err)
	}
	host, hostPeer := joinModerationPlayer(t, h, "", "target", "203.0.113.5")
	_, sharedPeer := joinModerationPlayer(t, h, host.Room, "same-network", "::ffff:203.0.113.5")
	survivor, survivorPeer := joinModerationPlayer(t, h, host.Room, "normal", "203.0.113.6")
	if err := h.BanTargets("target", "::ffff:203.0.113.5", 0, "test"); err != nil {
		t.Fatal(err)
	}
	if !hostPeer.closed || !sharedPeer.closed || survivorPeer.closed {
		t.Fatal("IP ban did not isolate matching peers")
	}
	room := h.Rooms[host.Room]
	if room == nil || room.Host != survivor.ID || len(room.Players) != 10 || humanCount(room) != 1 {
		t.Fatal("host migration/bot refill failed")
	}
	if h.uidSessions["target"] != 0 || h.uidSessions["same-network"] != 0 || h.uidSessions["normal"] != 1 {
		t.Fatal("session slots not released correctly")
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("private ban file permissions: %v %v", info, err)
	}
	loaded := NewHub(floorWorld())
	if err := loaded.LoadBans(path); err != nil {
		t.Fatal(err)
	}
	if len(loaded.Bans()) != 2 {
		t.Fatal("dual ban did not persist both restrictions")
	}
	for _, hello := range []Hello{
		{UID: "target", SourceIP: "203.0.113.99"},
		{UID: "new-account", SourceIP: "203.0.113.5"},
		{UID: "new-account", SourceIP: "::ffff:203.0.113.5"},
	} {
		hello.Create = true
		if _, err := loaded.Join(hello, &testPeer{}); err == nil {
			t.Fatalf("bypass succeeded: %+v", hello)
		}
	}
	if err := loaded.UnbanTargets("target", ""); err != nil {
		t.Fatal(err)
	}
	if !loaded.IPBanned("203.0.113.5") {
		t.Fatal("UID unban also removed IP restriction")
	}
	b, _ := joinModerationPlayer(t, loaded, "", "target", "203.0.113.99")
	loaded.Leave(b)
	if err := loaded.UnbanTargets("", "203.0.113.5"); err != nil {
		t.Fatal(err)
	}
	joinModerationPlayer(t, loaded, "", "target", "203.0.113.5")
	if err := loaded.LoadBans(path); err != nil || len(loaded.Bans()) != 0 {
		t.Fatal("unban did not persist")
	}
}

func TestIPUnbanLeavesUIDBanAndExactIPv6(t *testing.T) {
	h := NewHub(floorWorld())
	if err := h.BanTargets("blocked", "2001:0db8:0000::1", 0, "test"); err != nil {
		t.Fatal(err)
	}
	if !h.IPBanned("2001:db8::1") || h.IPBanned("2001:db8::2") {
		t.Fatal("IPv6 canonical/exact match failed")
	}
	if err := h.UnbanTargets("", "2001:db8::1"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Join(Hello{Create: true, UID: "blocked", SourceIP: "2001:db8::2"}, &testPeer{}); err == nil {
		t.Fatal("IP unban removed UID ban")
	}
}

func TestOldUIDFileLoadsWithoutLosingExistingBans(t *testing.T) {
	path := filepath.Join(t.TempDir(), "bans.json")
	entries := make([]BanEntry, 16)
	for i := range entries {
		entries[i] = BanEntry{UID: fmt.Sprintf("legacy-%d", i), Reason: "legacy"}
	}
	data, _ := json.Marshal(entries)
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	h := NewHub(floorWorld())
	if err := h.LoadBans(path); err != nil {
		t.Fatal(err)
	}
	if err := h.BanTargets("", "203.0.113.7", 0, "new IP"); err != nil {
		t.Fatal(err)
	}
	if err := h.LoadBans(path); err != nil {
		t.Fatal(err)
	}
	if len(h.Bans()) != 17 {
		t.Fatalf("legacy entries lost: %+v", h.Bans())
	}
	for i := range entries {
		if _, err := h.Join(Hello{Create: true, UID: entries[i].UID}, &testPeer{}); err == nil {
			t.Fatal("legacy ban no longer enforced")
		}
	}
}

func TestBanAndUnbanRollBackOnPersistenceFailure(t *testing.T) {
	h := NewHub(floorWorld())
	_, peer := joinModerationPlayer(t, h, "", "active", "203.0.113.8")
	h.banFile = t.TempDir() // rename onto an existing directory must fail, even as root.
	if err := h.BanTargets("active", "203.0.113.8", 0, "test"); !errors.Is(err, ErrBanPersistence) {
		t.Fatalf("expected persistence error: %v", err)
	}
	if peer.closed || len(h.Bans()) != 0 || h.IPBanned("203.0.113.8") {
		t.Fatal("failed save changed live state")
	}
	h.banFile = ""
	if err := h.BanTargets("active", "203.0.113.8", 0, "original"); err != nil {
		t.Fatal(err)
	}
	h.banFile = t.TempDir()
	if err := h.UnbanTargets("active", "203.0.113.8"); !errors.Is(err, ErrBanPersistence) {
		t.Fatal(err)
	}
	if len(h.Bans()) != 2 {
		t.Fatal("failed unban removed restrictions")
	}
	if err := h.BanTargets("active", "203.0.113.8", time.Hour, "replacement"); !errors.Is(err, ErrBanPersistence) {
		t.Fatal(err)
	}
	for _, ban := range h.Bans() {
		if ban.Reason != "original" || !ban.Until.IsZero() {
			t.Fatal("failed overwrite did not restore original")
		}
	}
	leftovers, _ := filepath.Glob(filepath.Join(filepath.Dir(h.banFile), ".bans-*.tmp"))
	if len(leftovers) != 0 {
		t.Fatal("failed save leaked temporary files")
	}
}

func TestInvalidBanTargetsAreRejectedAtomically(t *testing.T) {
	h := NewHub(floorWorld())
	for _, ip := range []string{"127.0.0.1", "::1", "0.0.0.0", "::", "224.0.0.1", "ff02::1", "255.255.255.255", "203.0.113.0/24", "203.0.113.1:8008", "fe80::1%en0", "bad"} {
		if err := h.BanTargets("valid-uid", ip, 0, "test"); err == nil {
			t.Fatalf("accepted invalid target %s", ip)
		}
	}
	if err := h.BanTargets("", "", 0, "test"); err == nil {
		t.Fatal("empty target accepted")
	}
	if err := h.BanTargets("valid-uid", "203.0.113.4", -time.Second, "test"); err == nil {
		t.Fatal("negative duration accepted")
	}
	if err := h.BanTargets("valid-uid", "203.0.113.4", 0, strings.Repeat("字", 201)); err == nil {
		t.Fatal("oversize reason accepted")
	}
	if len(h.Bans()) != 0 {
		t.Fatal("invalid request partly banned UID")
	}
}

func TestExpiredEntriesAndInvalidFileAreNotApplied(t *testing.T) {
	h := NewHub(floorWorld())
	h.bans["expired"] = BanEntry{UID: "expired", Until: time.Now().Add(-time.Second)}
	h.ensureIdentityState()
	h.ipBans["203.0.113.1"] = BanEntry{IP: "203.0.113.1", Until: time.Now().Add(-time.Second)}
	joinModerationPlayer(t, h, "", "expired", "203.0.113.1")
	if len(h.Bans()) != 0 {
		t.Fatal("expired bans listed")
	}
	if err := h.BanFor("keep", 0, "keep"); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "invalid.json")
	if err := os.WriteFile(path, []byte(`[{"uid":"new"},{"ip":"invalid"}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := h.LoadBans(path); err == nil {
		t.Fatal("invalid ban file accepted")
	}
	if len(h.Bans()) != 1 || h.Bans()[0].UID != "keep" {
		t.Fatal("invalid load partly replaced live table")
	}
}

func TestResumeUpdatesSourceAndPrivateFieldsStayPrivate(t *testing.T) {
	h := NewHub(floorWorld())
	b, _ := joinModerationPlayer(t, h, "", "private-uid", "203.0.113.1")
	token := firstToken(h, b)
	h.Disconnect(b)
	if _, err := h.Join(Hello{Room: b.Room, UID: "private-uid", Resume: token, SourceIP: "2001:0db8::2"}, &testPeer{}); err != nil {
		t.Fatal(err)
	}
	players := h.AdminPlayers()
	if len(players) != 1 || players[0].IP != "2001:db8::2" || !players[0].Connected || !players[0].Host {
		t.Fatalf("admin player data: %+v", players)
	}
	data, _ := json.Marshal(h.roomEvent(h.Rooms[b.Room]))
	if strings.Contains(string(data), "203.0.113") || strings.Contains(string(data), "2001:db8") || strings.Contains(string(data), `"uid":`) || strings.Contains(string(data), `"ip":`) || strings.Contains(string(data), token) {
		t.Fatal("private identity leaked into room event")
	}
	var hello Hello
	if err := json.Unmarshal([]byte(`{"sourceIP":"203.0.113.99","SourceIP":"203.0.113.98","ip":"203.0.113.97"}`), &hello); err != nil || hello.SourceIP != "" {
		t.Fatal("client could set trusted SourceIP")
	}
}

func TestIPKickOfDisconnectedSeatPreservesNewUIDSession(t *testing.T) {
	h := NewHub(floorWorld())
	h.RequireUID = true
	old, _ := joinModerationPlayer(t, h, "", "same-uid", "203.0.113.1")
	h.Disconnect(old)
	current, currentPeer := joinModerationPlayer(t, h, "", "same-uid", "203.0.113.2")
	if err := h.BanTargets("", "203.0.113.1", 0, "test"); err != nil {
		t.Fatal(err)
	}
	if currentPeer.closed || h.uidSessions["same-uid"] != 1 {
		t.Fatal("removing old disconnected seat released current session")
	}
	if _, err := h.Join(Hello{Create: true, UID: "same-uid", SourceIP: "203.0.113.3"}, &testPeer{}); err == nil {
		t.Fatal("duplicate active UID bypassed")
	}
	h.Disconnect(current)
	if h.uidSessions["same-uid"] != 0 {
		t.Fatal("current disconnect did not release session")
	}
}
