package game

import (
	"path/filepath"
	"testing"
	"time"
)

func TestRequireUIDAndResumeIdentity(t *testing.T) {
	h := NewHub(floorWorld())
	h.RequireUID = true
	if _, err := h.Join(Hello{Create: true, Name: "missing"}, &testPeer{}); err == nil {
		t.Fatal("join without a Toy UID succeeded")
	}
	firstPeer := &testPeer{}
	first, err := h.Join(Hello{Create: true, Name: "Alice", UID: "1001"}, firstPeer)
	if err != nil {
		t.Fatal(err)
	}
	if got := h.Rooms[first.Room].Players[first.ID].UID; got != "1001" {
		t.Fatalf("player UID = %q", got)
	}
	if _, err := h.Join(Hello{Quick: true, Name: "duplicate", UID: "1001"}, &testPeer{}); err == nil {
		t.Fatal("same UID opened a second active seat")
	}
	h.Disconnect(first)
	resumed, err := h.Join(Hello{Room: first.Room, Resume: h.Rooms[first.Room].Players[first.ID].Token, UID: "1001"}, &testPeer{})
	if err != nil || resumed.ID != first.ID {
		t.Fatalf("same UID resume failed: %+v %v", resumed, err)
	}
	h.Disconnect(resumed)
	if _, err := h.Join(Hello{Room: first.Room, Resume: firstToken(h, first), UID: "other"}, &testPeer{}); err == nil {
		t.Fatal("resume with a different UID succeeded")
	}
}

func firstToken(h *Hub, b Binding) string {
	if r := h.Rooms[b.Room]; r != nil {
		if p := r.Players[b.ID]; p != nil {
			return p.Token
		}
	}
	return ""
}

func TestBanKicksCurrentUIDAndPersists(t *testing.T) {
	h := NewHub(floorWorld())
	h.RequireUID = true
	h.banFile = filepath.Join(t.TempDir(), "bans.json")
	peer := &testPeer{}
	binding, err := h.Join(Hello{Create: true, UID: "2002"}, peer)
	if err != nil {
		t.Fatal(err)
	}
	if err := h.BanFor("2002", time.Hour, "作弊"); err != nil {
		t.Fatal(err)
	}
	if !peer.closed {
		t.Fatal("ban did not close the current peer")
	}
	if r := h.Rooms[binding.Room]; r != nil {
		if _, ok := r.Players[binding.ID]; ok {
			t.Fatal("banned player remained in the room")
		}
	}
	if _, err := h.Join(Hello{Create: true, UID: "2002"}, &testPeer{}); err == nil {
		t.Fatal("banned UID joined")
	}
	if err := h.Unban("2002"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Join(Hello{Create: true, UID: "2002"}, &testPeer{}); err != nil {
		t.Fatalf("unbanned UID could not join: %v", err)
	}
	loaded := NewHub(floorWorld())
	if err := loaded.LoadBans(h.banFile); err != nil {
		t.Fatal(err)
	}
	if len(loaded.Bans()) != 0 {
		t.Fatal("unban was not persisted")
	}
}

func TestLoadBansRemembersAPathBeforeTheFirstBan(t *testing.T) {
	path := filepath.Join(t.TempDir(), "new", "bans.json")
	h := NewHub(floorWorld())
	if err := h.LoadBans(path); err != nil {
		t.Fatal(err)
	}
	if err := h.BanFor("5005", time.Hour, "test"); err != nil {
		t.Fatal(err)
	}
	loaded := NewHub(floorWorld())
	if err := loaded.LoadBans(path); err != nil {
		t.Fatal(err)
	}
	if len(loaded.Bans()) != 1 || loaded.Bans()[0].UID != "5005" {
		t.Fatalf("new ban file was not persisted: %+v", loaded.Bans())
	}
}

func TestRemovingDisconnectedUIDReleasesSessionSlot(t *testing.T) {
	h := NewHub(floorWorld())
	h.RequireUID = true
	peer := &testPeer{}
	binding, err := h.Join(Hello{Create: true, UID: "4004"}, peer)
	if err != nil {
		t.Fatal(err)
	}
	h.Disconnect(binding)
	if got := h.uidSessions["4004"]; got != 0 {
		t.Fatalf("disconnected UID session count = %d, want 0", got)
	}
	if err := h.BanFor("4004", time.Hour, "hackbot"); err != nil {
		t.Fatal(err)
	}
	if err := h.Unban("4004"); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Join(Hello{Create: true, UID: "4004"}, &testPeer{}); err != nil {
		t.Fatalf("unbanned disconnected UID could not rejoin: %v", err)
	}
}
