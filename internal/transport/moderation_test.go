package transport

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/LankiYang/golden-hour/internal/game"
)

func TestCombatEvidenceRouteIsPrivate(t *testing.T) {
	h := adminHub()
	h.EnableCombatEvidence()
	s := New(h, Config{Root: "../..", AdminToken: "test-secret", TLS: &tls.Config{}})
	uid := transportToyUID("v")
	binding, err := h.Join(game.Hello{Create: true, Name: "Sample", UID: uid, SourceIP: "203.0.113.11"}, testTransportPeer{})
	if err != nil {
		t.Fatal(err)
	}
	h.Handle(binding, game.Command{Type: "start"})
	for i := range game.TickRate {
		h.Tick(h.Started.Add(6*time.Second + time.Duration(i)*time.Second/game.TickRate))
	}
	for _, tc := range []struct {
		method, body, token string
		status              int
	}{
		{http.MethodPost, `{"name":"sample"}`, "", http.StatusUnauthorized},
		{http.MethodGet, "", "test-secret", http.StatusMethodNotAllowed},
		{http.MethodPost, `{"uid":"sample","roomId":"ROOM","playerId":1}`, "test-secret", http.StatusBadRequest},
		{http.MethodPost, `{"uid":"sample"}`, "test-secret", http.StatusNotFound},
		{http.MethodPost, `{"name":"Sample"}`, "test-secret", http.StatusOK},
	} {
		req := httptest.NewRequest(tc.method, "/api/admin/evidence", strings.NewReader(tc.body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", toyTestOrigin)
		req.Header.Set("Authorization", "Bearer "+tc.token)
		out := httptest.NewRecorder()
		s.TCP.Handler.ServeHTTP(out, req)
		if out.Code != tc.status || out.Header().Get("Cache-Control") != "no-store" || out.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("evidence request returned %d %v, expected %d", out.Code, out.Header(), tc.status)
		}
		if tc.status == http.StatusOK {
			var evidence game.CombatEvidence
			if err := json.Unmarshal(out.Body.Bytes(), &evidence); err != nil || evidence.UID != uid ||
				evidence.PlayerID != binding.ID || len(evidence.Samples) == 0 {
				t.Fatalf("wrong evidence response: %+v, %v", evidence, err)
			}
			if strings.Contains(out.Body.String(), "203.0.113.11") || strings.Contains(out.Body.String(), "resume") {
				t.Fatal("evidence leaked connection details")
			}
		}
	}
}

func moderationRequest(s *Server, method, endpoint, body, token string) *httptest.ResponseRecorder {
	handlers := map[string]http.HandlerFunc{"ban": s.adminBan, "unban": s.adminUnban, "kick": s.adminKick, "bans": s.adminBans, "players": s.adminPlayers}
	req := httptest.NewRequest(method, "/api/admin/"+endpoint, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Origin", toyTestOrigin)
	out := httptest.NewRecorder()
	wantMethod := http.MethodPost
	if endpoint == "bans" || endpoint == "players" {
		wantMethod = http.MethodGet
	}
	s.admin(wantMethod, handlers[endpoint]).ServeHTTP(out, req)
	return out
}

func TestAdminDualTargetsAndValidation(t *testing.T) {
	s := &Server{Hub: adminHub(), config: Config{AdminToken: "test-secret", PublicURL: "https://192.0.2.20:8008", RTCPublicIP: "192.0.2.21", TrustedProxies: []netip.Prefix{netip.MustParsePrefix("192.0.2.10/32")}}}
	if err := s.Hub.LoadBans(filepath.Join(t.TempDir(), "bans.json")); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{
		`{}`, `{"uid":"test","ip":"invalid"}`, `{"uid":"test","ip":"127.0.0.1"}`,
		`{"uid":"test","ip":"::ffff:192.0.2.10"}`, `{"ip":"192.0.2.20"}`, `{"ip":"192.0.2.21"}`,
		`{"uid":"test","durationSeconds":-1}`, `{"uid":"test","durationSeconds":9223372037}`,
		`{"uid":"test","durationSeconds":9223372036854775807}`,
		`{"uid":"test","ipp":"203.0.113.1"}`, `{"uid":"test"} {"ip":"203.0.113.1"}`,
	} {
		out := moderationRequest(s, "POST", "ban", body, "test-secret")
		if out.Code != http.StatusBadRequest || len(s.Hub.Bans()) != 0 {
			t.Fatalf("bad input partly applied: %s => %d %s", body, out.Code, out.Body.String())
		}
	}
	out := moderationRequest(s, "POST", "ban", `{"uid":"test","ip":"::ffff:203.0.113.1","durationSeconds":3600,"reason":"test"}`, "test-secret")
	if out.Code != http.StatusOK || len(s.Hub.Bans()) != 2 {
		t.Fatalf("dual ban failed: %d %s", out.Code, out.Body.String())
	}
	for _, ban := range s.Hub.Bans() {
		if time.Until(ban.Until) < 59*time.Minute || time.Until(ban.Until) > time.Hour {
			t.Fatal("duration incorrect")
		}
	}
	out = moderationRequest(s, "POST", "unban", `{"uid":"test"}`, "test-secret")
	if out.Code != http.StatusOK || !s.Hub.IPBanned("203.0.113.1") {
		t.Fatal("UID unban removed IP ban")
	}
	out = moderationRequest(s, "POST", "unban", `{"ip":"203.0.113.1"}`, "test-secret")
	if out.Code != http.StatusOK || len(s.Hub.Bans()) != 0 {
		t.Fatal("IP unban failed")
	}
}

func TestAdminPlayersAreAuthenticatedPrivateAndNeverCached(t *testing.T) {
	s := &Server{Hub: adminHub(), config: Config{AdminToken: "test-secret"}}
	uid := transportToyUID("b")
	b, err := s.Hub.Join(game.Hello{Create: true, Name: "Test", UID: uid, SourceIP: "203.0.113.1"}, testTransportPeer{})
	if err != nil {
		t.Fatal(err)
	}
	for _, endpoint := range []string{"players", "bans", "ban", "unban", "kick"} {
		method := "POST"
		if endpoint == "players" || endpoint == "bans" {
			method = "GET"
		}
		out := moderationRequest(s, method, endpoint, `{}`, "wrong")
		if out.Code != http.StatusUnauthorized || out.Header().Get("Cache-Control") != "no-store" || out.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("private route %s: %d %v", endpoint, out.Code, out.Header())
		}
	}
	out := moderationRequest(s, "GET", "players", "", "test-secret")
	var players []game.AdminPlayer
	if err := json.Unmarshal(out.Body.Bytes(), &players); err != nil {
		t.Fatal(err)
	}
	if len(players) != 1 || players[0].UID != uid || players[0].IP != "203.0.113.1" || players[0].PlayerID != b.ID || players[0].RoomID != b.Room {
		t.Fatalf("bad player data: %+v", players)
	}
	if bytes.Contains(out.Body.Bytes(), []byte("resume")) || bytes.Contains(out.Body.Bytes(), []byte("token")) {
		t.Fatal("session secret leaked")
	}
	out = moderationRequest(s, "POST", "kick", `{"ip":"203.0.113.1"}`, "test-secret")
	if out.Code != http.StatusOK || len(s.Hub.AdminPlayers()) != 0 || len(s.Hub.Bans()) != 0 {
		t.Fatal("IP kick should remove peers without banning")
	}
}

func TestIPAdmissionUsesTrustedSourceAcrossAllTransportEntrypoints(t *testing.T) {
	s := &Server{Hub: adminHub(), config: Config{Origins: []string{toyTestOrigin}, TrustedProxies: []netip.Prefix{netip.MustParsePrefix("192.0.2.10/32")}}, admission: newAdmissionControl()}
	if err := s.Hub.BanTargets("", "203.0.113.1", 0, "test"); err != nil {
		t.Fatal(err)
	}
	for _, entry := range []struct {
		path    string
		handler http.HandlerFunc
	}{
		{"/connect", s.connect}, {"/api/socket", s.connectSocket}, {"/api/rtc/offer", (&rtcServer{server: s}).offer},
	} {
		req := httptest.NewRequest("POST", entry.path, strings.NewReader("{}"))
		req.RemoteAddr = "192.0.2.10:3000"
		req.Header.Set("Origin", toyTestOrigin)
		req.Header.Set("X-Forwarded-For", "203.0.113.1")
		out := httptest.NewRecorder()
		entry.handler(out, req)
		if out.Code != http.StatusForbidden || !strings.Contains(out.Body.String(), "封禁") || s.sessions.Load() != 0 {
			t.Fatalf("%s admitted banned IP before upgrade: %d %s", entry.path, out.Code, out.Body.String())
		}
	}
	hello := game.Hello{UID: "clean", SourceIP: "203.0.113.99"}
	release, err := s.admitHello(&hello, "[::ffff:203.0.113.2]:4321")
	if err != nil || hello.SourceIP != "203.0.113.2" {
		t.Fatalf("untrusted source not replaced: %+v %v", hello, err)
	}
	defer release()
	// Ban after the edge check but before Join: admission must recheck under lock.
	if err := s.Hub.BanTargets("", "203.0.113.2", 0, "test"); err != nil {
		t.Fatal(err)
	}
	hello.Create = true
	if _, err := s.Hub.Join(hello, testTransportPeer{}); err == nil {
		t.Fatal("handshake/ban race bypassed final check")
	}
}

func TestAdminPersistenceFailureReturnsServerError(t *testing.T) {
	s := &Server{Hub: adminHub(), config: Config{AdminToken: "test-secret"}}
	path := filepath.Join(t.TempDir(), "bans.json")
	if err := s.Hub.LoadBans(path); err != nil {
		t.Fatal(err)
	}
	parent := filepath.Dir(path)
	if err := os.Remove(parent); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(parent, []byte("not a directory"), 0o600); err != nil {
		t.Fatal(err)
	}
	out := moderationRequest(s, "POST", "ban", `{"uid":"test","ip":"203.0.113.1"}`, "test-secret")
	if out.Code != http.StatusInternalServerError || len(s.Hub.Bans()) != 0 {
		t.Fatalf("storage failure not reported atomically: %d %s", out.Code, out.Body.String())
	}
}
