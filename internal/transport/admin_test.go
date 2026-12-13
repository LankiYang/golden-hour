package transport

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LankiYang/golden-hour/internal/game"
)

func transportToyUID(letter string) string {
	return "toid_v1_k01_" + strings.Repeat(letter, 44)
}

func adminHub() *game.Hub {
	w := &game.World{Colliders: []game.Collider{{Min: [3]float64{-100, -1, -100}, Max: [3]float64{100, 0, 100}}}}
	w.Build()
	h := game.NewHub(w)
	h.RequireUID = true
	return h
}

func TestAdminAPIRequiresBearerTokenAndEnforcesUID(t *testing.T) {
	s := &Server{Hub: adminHub(), config: Config{AdminToken: "secret"}}
	handler := s.admin(http.MethodPost, s.adminBan)
	uid := transportToyUID("a")
	body, _ := json.Marshal(adminBanRequest{UID: uid, Reason: "hackbot"})
	for _, auth := range []string{"", "Bearer wrong", "Basic secret"} {
		req := httptest.NewRequest(http.MethodPost, "/api/admin/ban", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", auth)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != http.StatusUnauthorized {
			t.Fatalf("authorization %q returned %d", auth, w.Code)
		}
	}
	req := httptest.NewRequest(http.MethodPost, "/api/admin/ban", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer secret")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("valid ban returned %d: %s", w.Code, w.Body.String())
	}
	if _, err := s.Hub.Join(game.Hello{Create: true, UID: uid}, testTransportPeer{}); err == nil {
		t.Fatal("admin ban did not block the UID")
	}
}

type testTransportPeer struct{}

func (testTransportPeer) Send(game.Event) bool { return true }
func (testTransportPeer) Snapshot([]byte)      {}
func (testTransportPeer) Close(string)         {}

func TestAdmissionLimitsActiveIPConnectionsAndAttempts(t *testing.T) {
	a := newAdmissionControl()
	// Give this test enough handshake budget to reach the active-connection
	// guard; the production burst is intentionally much smaller.
	a.ipAttempts["127.0.0.1"] = limiter(1000, maxActivePerIP+1)
	releases := make([]func(), 0, maxActivePerIP)
	for i := 0; i < maxActivePerIP; i++ {
		release, err := a.admit("uid-"+string(rune('a'+i)), "127.0.0.1:1234")
		if err != nil {
			t.Fatal(err)
		}
		releases = append(releases, release)
	}
	if _, err := a.admit("uid-over", "127.0.0.1:1234"); err == nil {
		t.Fatal("active IP limit was not enforced")
	}
	for _, release := range releases {
		release()
	}
}

func TestPrivatePerformanceReport(t *testing.T) {
	h := adminHub()
	s := New(h, Config{Root: "../..", AdminToken: "metrics-test", TLS: &tls.Config{}})
	for _, auth := range []bool{false, true} {
		req := httptest.NewRequest(http.MethodGet, "/api/admin/performance", nil)
		if auth {
			req.Header.Set("Authorization", "Bearer metrics-test")
		}
		rec := httptest.NewRecorder()
		s.TCP.Handler.ServeHTTP(rec, req)
		if !auth && rec.Code != http.StatusUnauthorized {
			t.Fatal(rec.Code)
		}
		if auth && (rec.Code != 200 || !strings.Contains(rec.Body.String(), "p99Ms")) {
			t.Fatal(rec.Code, rec.Body)
		}
	}
}
