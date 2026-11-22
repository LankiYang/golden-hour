package transport

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/netip"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/LankiYang/golden-hour/internal/certutil"
	"github.com/LankiYang/golden-hour/internal/game"
	"github.com/coder/websocket"
	webtransport "github.com/quic-go/webtransport-go"
)

// Model a configured edge proxy's source header while keeping every underlying
// QUIC/TLS/ICE/SCTP/WebSocket connection real and bound to loopback.
type moderationSourceTransport struct {
	base http.RoundTripper
	ip   string
}

func (tr moderationSourceTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	copy := req.Clone(req.Context())
	copy.Header.Set("X-Forwarded-For", tr.ip)
	return tr.base.RoundTrip(copy)
}

func TestRealThreeTransportDualBanAndUnban(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := listener.Addr().String()
	listener.Close()
	origin := "https://" + addr
	cert, hash, _, err := certutil.Load("", "", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	leaf, err := x509.ParseCertificate(cert.Certificate[0])
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(leaf)
	hub := adminHub()
	path := filepath.Join(t.TempDir(), "bans.json")
	if err := hub.LoadBans(path); err != nil {
		t.Fatal(err)
	}
	s := New(hub, Config{Addr: addr, PublicURL: origin, Root: "../..", CertHash: hash, Dev: true,
		TLS:        &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}},
		AdminToken: "local-test", Origins: []string{origin}, TrustedProxies: []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- s.Run(ctx) }()
	defer func() {
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Error(err)
			}
		case <-time.After(5 * time.Second):
			t.Error("server did not stop")
		}
	}()
	base := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}}
	defer base.CloseIdleConnections()
	httpClient := &http.Client{Transport: moderationSourceTransport{base, "203.0.113.50"}, Timeout: 5 * time.Second}
	ready := false
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
		resp, err := httpClient.Get(origin + "/api/health")
		if err == nil {
			resp.Body.Close()
			ready = true
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !ready {
		t.Fatal("test server not ready")
	}
	admin := func(endpoint, body string) []byte {
		t.Helper()
		method := "GET"
		if body != "" {
			method = "POST"
		}
		req, _ := http.NewRequest(method, origin+"/api/admin/"+endpoint, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer local-test")
		req.Header.Set("Content-Type", "application/json")
		resp, err := httpClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		data, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != 200 {
			t.Fatalf("admin %s: %d %s", endpoint, resp.StatusCode, data)
		}
		return data
	}
	var capabilities map[string]any
	if err := json.Unmarshal(admin("capabilities", ""), &capabilities); err != nil || capabilities["persistent"] != true || capabilities["dualMatch"] != "any" {
		t.Fatal("capability route not mounted", capabilities, err)
	}
	tr := &webtransport.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}}
	defer tr.Close()
	dialCtx, endDial := context.WithTimeout(ctx, 20*time.Second)
	defer endDial()
	_, sess, err := tr.Dial(dialCtx, origin+"/connect", http.Header{"Origin": {origin}, "X-Forwarded-For": {"203.0.113.50"}})
	if err != nil {
		t.Fatal(err)
	}
	defer sess.CloseWithError(0, "")
	stream, err := sess.OpenStreamSync(dialCtx)
	if err != nil {
		t.Fatal(err)
	}
	wt := &client{tr, sess, stream, bufio.NewScanner(stream)}
	wtUID, rtcUID := transportToyUID("c"), transportToyUID("d")
	wsUID, normalUID := transportToyUID("e"), transportToyUID("f")
	wt.send(t, map[string]any{"type": "hello", "create": true, "uid": wtUID, "ip": "203.0.113.99", "sourceIP": "203.0.113.99"})
	welcome := wt.event(t, "welcome")
	room := welcome["room"].(string)
	rtc := dialRTC(t, httpClient, origin, origin, game.Hello{Type: "hello", Room: room, UID: rtcUID, Name: "RTC"})
	defer rtc.close()
	rtc.event(t, "welcome")
	sock, _, err := websocket.Dial(dialCtx, strings.Replace(origin, "https:", "wss:", 1)+"/api/socket", &websocket.DialOptions{HTTPClient: httpClient, Subprotocols: []string{socketProtocol}, HTTPHeader: http.Header{"Origin": {origin}}})
	if err != nil {
		t.Fatal(err)
	}
	defer sock.CloseNow()
	data, _ := json.Marshal(game.Hello{Type: "hello", Room: room, UID: wsUID, Name: "WS"})
	if err := sock.Write(dialCtx, websocket.MessageText, data); err != nil {
		t.Fatal(err)
	}
	for {
		_, data, err := sock.Read(dialCtx)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(data), `"type":"welcome"`) {
			break
		}
	}
	survivor, err := hub.Join(game.Hello{Room: room, UID: normalUID, SourceIP: "203.0.113.51"}, testTransportPeer{})
	if err != nil {
		t.Fatal(err)
	}
	var players []game.AdminPlayer
	if err := json.Unmarshal(admin("players", ""), &players); err != nil {
		t.Fatal(err)
	}
	if len(players) != 4 {
		t.Fatalf("players: %+v", players)
	}
	for _, p := range players {
		if p.UID != normalUID && p.IP != "203.0.113.50" {
			t.Fatalf("transport source spoofed: %+v", p)
		}
	}
	banBody, _ := json.Marshal(adminBanRequest{UID: wtUID, IP: "203.0.113.50", Reason: "integration test"})
	admin("ban", string(banBody))
	players = hub.AdminPlayers()
	if len(players) != 1 || players[0].PlayerID != survivor.ID || !players[0].Host {
		t.Fatalf("ban damaged normal seat or host migration: %+v", players)
	}
	select {
	case <-sess.Context().Done():
	case <-time.After(3 * time.Second):
		t.Fatal("WT was not closed")
	}
	closeCtx, endClose := context.WithTimeout(ctx, 3*time.Second)
	defer endClose()
	for {
		_, _, err := sock.Read(closeCtx)
		if err != nil {
			if closeCtx.Err() != nil {
				t.Fatal("WS did not close")
			}
			break
		}
	}
	rtcReleased := false
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
		s.rtc.mu.Lock()
		rtcReleased = len(s.rtc.peers) == 0
		s.rtc.mu.Unlock()
		if rtcReleased {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !rtcReleased {
		t.Fatal("RTC peer was not released")
	}
	for _, entry := range []string{"/api/socket", "/api/rtc/offer"} {
		req, _ := http.NewRequest("POST", origin+entry, strings.NewReader("{}"))
		req.Header.Set("Origin", origin)
		req.Header.Set("Content-Type", "application/json")
		resp, err := httpClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("banned IP reopened %s: %d", entry, resp.StatusCode)
		}
	}
	blocked, _, err := tr.Dial(dialCtx, origin+"/connect", http.Header{"Origin": {origin}, "X-Forwarded-For": {"203.0.113.50"}})
	if err == nil || blocked == nil || blocked.StatusCode != http.StatusForbidden {
		t.Fatalf("banned IP reopened WT: %v", err)
	}
	loaded := adminHub()
	if err := loaded.LoadBans(path); err != nil || len(loaded.Bans()) != 2 {
		t.Fatal("dual ban missing on reload", err)
	}
	unbanBody, _ := json.Marshal(adminUIDRequest{UID: wtUID, IP: "203.0.113.50"})
	admin("unban", string(unbanBody))
	retry, _, err := websocket.Dial(ctx, strings.Replace(origin, "https:", "wss:", 1)+"/api/socket", &websocket.DialOptions{HTTPClient: httpClient, Subprotocols: []string{socketProtocol}, HTTPHeader: http.Header{"Origin": {origin}}})
	if err != nil {
		t.Fatal("unbanned IP could not reconnect", err)
	}
	defer retry.CloseNow()
	retryHello, _ := json.Marshal(game.Hello{Type: "hello", Create: true, UID: wtUID})
	if err := retry.Write(dialCtx, websocket.MessageText, retryHello); err != nil {
		t.Fatal(err)
	}
	for {
		_, data, err := retry.Read(dialCtx)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(data), `"type":"welcome"`) {
			break
		}
	}
	t.Log("real QUIC, ICE/DTLS/SCTP and WebSocket joins, admin dual ban, transport rejection, persistence and unban/rejoin passed")
}
