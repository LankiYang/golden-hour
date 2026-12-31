package transport

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/LankiYang/golden-hour/internal/certutil"
	"github.com/LankiYang/golden-hour/internal/game"
	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
	webtransport "github.com/quic-go/webtransport-go"
)

const toyTestOrigin = "https://www.bilibilitoy.com"

type failedSSEWriter struct {
	*httptest.ResponseRecorder
	deadlines []time.Time
}

func (w *failedSSEWriter) SetWriteDeadline(deadline time.Time) error {
	w.deadlines = append(w.deadlines, deadline)
	return nil
}
func (w *failedSSEWriter) FlushError() error { return errors.New("client stopped reading") }

func TestRoomEventsBoundWritesAndReleaseWatcherOnFlushFailure(t *testing.T) {
	hub := game.NewHub(nil)
	s := &Server{Hub: hub}
	w := &failedSSEWriter{ResponseRecorder: httptest.NewRecorder()}
	s.roomsEvents(w, httptest.NewRequest(http.MethodGet, "/api/rooms/events", nil))
	if len(w.deadlines) != 2 || !w.deadlines[0].After(time.Now()) || !w.deadlines[1].IsZero() {
		t.Fatalf("SSE must bound writes and clear the deadline on return: %v", w.deadlines)
	}
	// The failed reader must not retain one of the 128 directory subscriptions.
	for i := 0; i < 128; i++ {
		_, cancel, ok := hub.WatchRooms()
		if !ok {
			t.Fatalf("failed SSE flush leaked a watcher; only %d slots available", i)
		}
		t.Cleanup(cancel)
	}
}

func TestProductionEntryRedirectKeepsOnlyGameAPIsAndTransports(t *testing.T) {
	const playerURL = "https://www.bilibili.com/toy/golden-hour/index.html"
	s := bundledServer(t, game.NewHub(nil), Config{PlayerURL: playerURL, TLS: &tls.Config{}})
	request := func(method, target string) *httptest.ResponseRecorder {
		out := httptest.NewRecorder()
		s.TCP.Handler.ServeHTTP(out, httptest.NewRequest(method, target, nil))
		return out
	}
	for _, target := range []string{"/", "/index.html?from=direct", "/client/api-config.js", "/assets/maps/catalog.json"} {
		out := request(http.MethodGet, target)
		if out.Code != http.StatusTemporaryRedirect || out.Header().Get("Location") != playerURL || out.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("standalone entry was not redirected: %s: %d %q", target, out.Code, out.Header().Get("Location"))
		}
	}
	if out := request(http.MethodGet, "/api/health"); out.Code != http.StatusOK {
		t.Fatalf("health API blocked by entry redirect: %d", out.Code)
	}
	if out := request(http.MethodGet, "/api/catalog"); out.Code != http.StatusOK {
		t.Fatalf("catalog API blocked by entry redirect: %d", out.Code)
	}
}

func TestRTCOfferRequiresHostedToyOrigin(t *testing.T) {
	s := bundledServer(t, game.NewHub(nil), Config{Origins: []string{toyTestOrigin}, TLS: &tls.Config{}})
	for _, origin := range []string{"", "https://attacker.example"} {
		req := httptest.NewRequest(http.MethodPost, "/api/rtc/offer", strings.NewReader(`{}`))
		req.Header.Set("Content-Type", "application/json")
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		out := httptest.NewRecorder()
		s.TCP.Handler.ServeHTTP(out, req)
		if out.Code != http.StatusForbidden {
			t.Fatalf("RTC offer from %q was not rejected: %d", origin, out.Code)
		}
	}
}

type client struct {
	transport *webtransport.Transport
	sess      *webtransport.Session
	stream    *webtransport.Stream
	scan      *bufio.Scanner
}

func (c *client) send(t *testing.T, v any) {
	t.Helper()
	if err := json.NewEncoder(c.stream).Encode(v); err != nil {
		t.Fatal(err)
	}
}
func (c *client) event(t *testing.T, kind string) map[string]any {
	t.Helper()
	c.stream.SetReadDeadline(time.Now().Add(4 * time.Second))
	for c.scan.Scan() {
		var e map[string]any
		if err := json.Unmarshal(c.scan.Bytes(), &e); err != nil {
			t.Fatal(err)
		}
		if e["type"] == kind {
			return e
		}
	}
	t.Fatalf("waiting for %s: %v", kind, c.scan.Err())
	return nil
}
func (c *client) close() { c.sess.CloseWithError(0, ""); c.transport.Close() }

func TestRealWebTransportTwoClients(t *testing.T) {
	runTransportMatch(t, false)
}

func TestMixedWebTransportAndWebRTC(t *testing.T) {
	runTransportMatch(t, true)
}

type reliableClient interface {
	send(*testing.T, any)
	event(*testing.T, string) map[string]any
	close()
}

func isShotPacketFrom(packet []byte, id uint32) bool {
	return len(packet) == 36 && binary.LittleEndian.Uint16(packet) == 0x4748 &&
		packet[2] == 1 && packet[3] == 3 && binary.LittleEndian.Uint32(packet[4:]) == id
}

// A free TCP port can already be in use by UDP. Keep both sockets open
// until the HTTPS and WebTransport servers have taken ownership of them.
type testListeners struct {
	tcp net.Listener
	udp net.PacketConn
}

func reserveTestListeners(t *testing.T) testListeners {
	t.Helper()
	for range 32 {
		tcp, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		udp, err := net.ListenPacket("udp4", tcp.Addr().String())
		if err == nil {
			t.Cleanup(func() { _ = tcp.Close(); _ = udp.Close() })
			return testListeners{tcp: tcp, udp: udp}
		}
		_ = tcp.Close()
		if !errors.Is(err, syscall.EADDRINUSE) {
			t.Fatal(err)
		}
	}
	t.Fatal("could not reserve a shared loopback TCP and UDP port")
	return testListeners{}
}

func (l testListeners) run(ctx context.Context, s *Server) error {
	return s.run(ctx, func() error { return s.WT.Serve(l.udp) },
		func() error { return s.TCP.ServeTLS(l.tcp, "", "") })
}

func runTransportMatch(t *testing.T, mixed bool) {
	listeners := reserveTestListeners(t)
	addr := listeners.tcp.Addr().String()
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
	w := &game.World{Colliders: []game.Collider{{Min: [3]float64{-100, -1, -100}, Max: [3]float64{100, 0, 100}}}}
	w.Build()
	hub := game.NewHub(w)
	s := bundledServer(t, hub, Config{Addr: addr, RTCAddr: "127.0.0.1:0", PublicURL: origin, CertHash: hash, Dev: true, TLS: &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}}, Origins: []string{origin, toyTestOrigin}})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- listeners.run(ctx, s) }()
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
	httpClient := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}}, Timeout: time.Second}
	ready := false
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
		resp, err := httpClient.Get(origin + "/api/health")
		if err == nil {
			io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			ready = true
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !ready {
		t.Fatal("HTTPS not listening")
	}
	t.Run("advertise session credit for Safari over HTTP3", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		conn, err := quic.DialAddrEarly(ctx, addr, &tls.Config{RootCAs: pool, NextProtos: []string{http3.NextProtoH3}}, &quic.Config{EnableDatagrams: true, EnableStreamResetPartialDelivery: true})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.CloseWithError(0, "")
		transport := &http3.Transport{EnableDatagrams: true}
		defer transport.Close()
		client := transport.NewClientConn(conn)
		select {
		case <-client.ReceivedSettings():
		case <-ctx.Done():
			t.Fatal("HTTP/3 SETTINGS did not arrive")
		}
		// Wire identifiers from draft-ietf-webtrans-http3: a connected session
		// still cannot open its first stream if either initial credit is absent.
		for _, id := range []uint64{0x14e9cd29, 0x2b65, 0x2b61} {
			if client.Settings().Other[id] == 0 {
				t.Errorf("WebTransport initial credit setting %#x missing or zero", id)
			}
		}
	})
	for _, path := range []string{"/.git/config", "/.local/dev-key.pem", "/cmd/server/main.go"} {
		resp, err := httpClient.Get(origin + path)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusNotFound {
			t.Fatalf("private path %s exposed: %d", path, resp.StatusCode)
		}
	}
	dial := func(hello game.Hello, config ...*webtransport.Config) *client {
		t.Helper()
		tr := &webtransport.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}}
		if len(config) > 0 {
			tr.Config = config[0]
		}
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		_, sess, err := tr.Dial(ctx, origin+"/connect", http.Header{"Origin": []string{origin}})
		if err != nil {
			t.Fatal("HTTP/3 WebTransport dial", err)
		}
		stream, err := sess.OpenStreamSync(ctx)
		if err != nil {
			t.Fatal(err)
		}
		c := &client{tr, sess, stream, bufio.NewScanner(stream)}
		c.send(t, hello)
		return c
	}
	// Exercise both modern session flow control and legacy peers in one match.
	a := dial(game.Hello{Type: "hello", Create: true, Name: "Alice", CosmeticDatagrams: true}, &webtransport.Config{MaxIncomingStreams: 4, MaxIncomingUniStreams: 4, MaxIncomingData: 256 << 10})
	defer a.close()
	welcome := a.event(t, "welcome")
	code := welcome["room"].(string)
	id := uint32(welcome["id"].(float64))
	resume := welcome["resume"].(string)
	createdRoom := a.event(t, "room")
	if createdRoom["phase"] != "lobby" {
		t.Fatal("created room started before host action")
	}
	a.send(t, game.Command{Type: "start"})
	a.event(t, "round-start")
	var b reliableClient
	if mixed {
		b = dialRTC(t, httpClient, origin, toyTestOrigin, game.Hello{Type: "hello", Room: code, Name: "Bob", CosmeticDatagrams: true})
	} else {
		b = dial(game.Hello{Type: "hello", Room: code, Name: "Bob"})
	}
	defer b.close()
	wb := b.event(t, "welcome")
	bid := uint32(wb["id"].(float64))
	// A later join receives the round the host started, without resetting it.
	joinedRoom := b.event(t, "room")
	if joinedRoom["phase"] != "countdown" && joinedRoom["phase"] != "live" {
		t.Fatalf("late join did not enter the active round: %+v", joinedRoom)
	}
	hub.Lock()
	r := hub.Rooms[code]
	r.EndAt = hub.Now
	hub.Unlock()
	a.event(t, "live")
	b.event(t, "live")
	hub.Lock()
	for _, bot := range r.Players {
		if bot.Bot {
			bot.Alive = false
			bot.RespawnAt = 0
		}
	}
	p, q := r.Players[id], r.Players[bid]
	p.Motion = game.Motion{Pos: game.Vec{X: 0, Y: .01, Z: 0}, Ground: true}
	q.Motion = game.Motion{Pos: game.Vec{X: 0, Y: .01, Z: -10}, Ground: true}
	p.ProtectedUntil = 0
	q.ProtectedUntil = 0
	p.FireAt = 0
	r.ScoreLimit = 1
	hub.Unlock()
	// The browser's compact movement format must work through actual QUIC.
	data := make([]byte, 25)
	binary.LittleEndian.PutUint16(data, 0x4748)
	data[2], data[3] = 1, 1
	binary.LittleEndian.PutUint32(data[4:], 1)
	binary.LittleEndian.PutUint32(data[12:], math.Float32bits(1))
	if err := a.sess.SendDatagram(data); err != nil {
		t.Fatal(err)
	}
	packetCtx, packetCancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer packetCancel()
	received := false
	for !received {
		packet, err := a.sess.ReceiveDatagram(packetCtx)
		if err != nil {
			t.Fatal("real QUIC datagram", err)
		}
		if len(packet) != 24+10*64 {
			continue
		}
		for i := 0; i < 10; i++ {
			off := 24 + i*64
			if binary.LittleEndian.Uint32(packet[off:]) == id && binary.LittleEndian.Uint32(packet[off+4:]) == 1 {
				if x := math.Float32frombits(binary.LittleEndian.Uint32(packet[off+8:])); x > 0 {
					received = true
				}
			}
		}
	}
	if mixed {
		rtc := b.(*rtcTestClient)
		binary.LittleEndian.PutUint32(data[4:], 7)
		if err := rtc.state.Send(data); err != nil {
			t.Fatal(err)
		}
		rtc.ack(t, bid, 7)
	}
	// Melee must reach the same authority from either reliable transport.
	hub.Lock()
	p.Motion = game.Motion{Ground: true}
	q.Motion = game.Motion{Pos: game.Vec{Z: -1.5}, Ground: true}
	p.Input, q.Input = game.Input{}, game.Input{}
	p.History, q.History = nil, nil
	p.HP, q.HP = 200, 200
	tick := hub.TickID
	hub.Unlock()
	a.send(t, game.Command{Type: "melee", Tick: tick})
	meleeHit := b.event(t, "damage")
	if meleeHit["id"] != float64(bid) || meleeHit["weapon"] != "melee" || meleeHit["hp"] != float64(50) {
		t.Fatal("melee damage not confirmed across transports", meleeHit)
	}
	b.send(t, game.Command{Type: "melee", Tick: tick, Yaw: math.Pi})
	a.event(t, "damage") // a also receives its own earlier confirmation.
	returnHit := a.event(t, "damage")
	if returnHit["id"] != float64(id) || returnHit["weapon"] != "melee" || returnHit["hp"] != float64(50) {
		t.Fatal("return melee damage not confirmed across transports", returnHit)
	}
	b.event(t, "damage") // Drain b's earlier melee confirmation as well.
	// Stop movement, aim at the other player, and confirm damage/kill over reliable QUIC streams.
	hub.Lock()
	p.Motion = game.Motion{Pos: game.Vec{}, Ground: true}
	p.Input = game.Input{}
	q.Input = game.Input{}
	q.Motion = game.Motion{Pos: game.Vec{Z: -10}, Ground: true}
	p.HP, q.HP = 100, 100
	p.History, q.History = nil, nil
	p.FireAt, q.FireAt = 0, 0
	hub.Unlock()
	effectCtx, stopEffects := context.WithTimeout(context.Background(), 3*time.Second)
	defer stopEffects()
	// A miss isolates the cosmetic packet from damage/kill on the reliable
	// stream. Exercise the negotiated formats in both directions.
	b.send(t, game.Command{Type: "shot", Pitch: 1})
	for {
		packet, err := a.sess.ReceiveDatagram(effectCtx)
		if err != nil {
			t.Fatal("waiting for binary gun effect over WebTransport", err)
		}
		if isShotPacketFrom(packet, bid) {
			break
		}
	}
	a.send(t, game.Command{Type: "shot", Pitch: 1})
	if mixed {
		rtc := b.(*rtcTestClient)
		for got := false; !got; {
			select {
			case packet := <-rtc.packets:
				got = isShotPacketFrom(packet, id)
			case <-effectCtx.Done():
				t.Fatal("waiting for binary gun effect over WebRTC")
			}
		}
	} else if effect := b.event(t, "shot"); effect["id"] != float64(id) || effect["weapon"] != "ar" {
		t.Fatal("client without cosmeticDatagrams did not get the legacy JSON gun effect", effect)
	}
	hub.Lock()
	p.FireAt = 0
	hub.Unlock()
	a.send(t, game.Command{Type: "shot"})
	damage := b.event(t, "damage")
	if damage["id"] != float64(bid) || damage["attacker"] != float64(id) {
		t.Fatal("damage delivered to wrong player")
	}
	if ownHit := a.event(t, "damage"); ownHit["attacker"] != float64(id) || ownHit["id"] != float64(bid) {
		t.Fatal("shooter did not get its reliable hit confirmation", ownHit)
	}
	time.Sleep(110 * time.Millisecond)
	a.send(t, game.Command{Type: "shot"})
	if kill := a.event(t, "kill"); kill["killer"] != float64(id) || kill["victim"] != float64(bid) {
		t.Fatal("shooter did not get its reliable kill confirmation", kill)
	}
	end := b.event(t, "round-end")
	if end["winner"] != float64(0) {
		t.Fatal("wrong winner", end)
	}
	a.close()
	var restored reliableClient
	if mixed {
		restored = dialRTC(t, httpClient, origin, origin, game.Hello{Type: "hello", Room: code, Resume: resume})
	} else {
		restored = dial(game.Hello{Type: "hello", Room: code, Resume: resume})
	}
	defer restored.close()
	wr := restored.event(t, "welcome")
	if wr["id"] != float64(id) {
		t.Fatal("resume changed identity")
	}
	// Cross-origin sessions cannot use room credentials.
	bad := &webtransport.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}}
	defer bad.Close()
	badCtx, badCancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer badCancel()
	resp, session, err := bad.Dial(badCtx, origin+"/connect", http.Header{"Origin": []string{"https://unrelated.example"}})
	if err == nil || session != nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatal("origin check not enforced", err)
	}
	restored.send(t, game.Command{Type: "leave"})
	restored.event(t, "left")
	hub.Lock()
	removed := hub.Rooms[code].Players[id] == nil
	hub.Unlock()
	if !removed {
		t.Fatal("acknowledged leave retained the player")
	}
	if mixed {
		testRTCOnly(t, httpClient, origin, hub)
		b.close()
		restored.close()
		testRTCOfferRejections(t, httpClient, origin, s)
	}
	t.Logf("real HTTP/3: room %s, two players, input/snapshot datagrams, server hit/kill, winner, resume and origin rejection verified", code)
}

func TestAPICORS(t *testing.T) {
	world := game.Hotel()
	origin := "https://hotel.example:8008"
	server := bundledServer(t, game.NewHub(world), Config{
		PublicURL: origin,
		TLS:       &tls.Config{MinVersion: tls.VersionTLS13},
		Origins:   []string{toyTestOrigin},
	})
	request := func(t *testing.T, method, path, requestOrigin, preflightMethod, preflightHeaders string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, origin+path, strings.NewReader(`{}`))
		if requestOrigin != "" {
			req.Header.Set("Origin", requestOrigin)
		}
		req.Header.Set("Content-Type", "application/json")
		if preflightMethod != "" {
			req.Header.Set("Access-Control-Request-Method", preflightMethod)
		}
		if preflightHeaders != "" {
			req.Header.Set("Access-Control-Request-Headers", preflightHeaders)
		}
		out := httptest.NewRecorder()
		server.TCP.Handler.ServeHTTP(out, req)
		if out.Header().Get("Access-Control-Allow-Credentials") != "" {
			t.Fatal("CORS must not authorize credentials")
		}
		return out
	}
	assertVary := func(t *testing.T, out *httptest.ResponseRecorder, names ...string) {
		t.Helper()
		for _, name := range names {
			found := false
			for _, value := range out.Header().Values("Vary") {
				for _, token := range strings.Split(value, ",") {
					found = found || strings.EqualFold(strings.TrimSpace(token), name)
				}
			}
			if !found {
				t.Errorf("Vary missing %s: %v", name, out.Header().Values("Vary"))
			}
		}
	}
	for _, path := range []string{"/api/config", "/api/health", "/api/catalog", "/api/maps/hotel?v=2"} {
		for _, requestOrigin := range []string{"", origin, toyTestOrigin} {
			t.Run("GET "+path+" "+requestOrigin, func(t *testing.T) {
				out := request(t, http.MethodGet, path, requestOrigin, "", "")
				if out.Code != http.StatusOK || out.Header().Get("Content-Type") != "application/json" {
					t.Fatalf("API GET: %d %v", out.Code, out.Header())
				}
				if got := out.Header().Get("Access-Control-Allow-Origin"); got != requestOrigin {
					t.Fatalf("allow origin %q, want %q", got, requestOrigin)
				}
				assertVary(t, out, "Origin")
				var payload map[string]any
				if err := json.Unmarshal(out.Body.Bytes(), &payload); err != nil {
					t.Fatal(err)
				}
				if path == "/api/config" {
					rtc, ok := payload["rtc"].(map[string]any)
					if !ok || rtc["url"] != "/api/rtc/offer" || payload["url"] != origin+"/connect" || payload["websocket"] != true {
						t.Fatalf("invalid transport configuration: %v", payload)
					}
				} else if path == "/api/health" {
					if transports, ok := payload["transports"].([]any); !ok || len(transports) != 3 || transports[2] != "websocket" {
						t.Fatalf("missing health transport information: %v", payload)
					}
				} else if path == "/api/catalog" {
					if payload["defaultMap"] != "hotel" || payload["defaultMode"] != "tdm" {
						t.Fatalf("invalid game catalog: %v", payload)
					}
				} else if payload["mapId"] != "hotel" || payload["version"] != "3" {
					t.Fatalf("invalid public map asset: %v", payload)
				}
			})
		}
	}
	for _, tc := range []struct {
		path, method, headers string
	}{
		{"/api/config", http.MethodGet, ""},
		{"/api/health", http.MethodGet, ""},
		{"/api/rtc/offer", http.MethodPost, "content-type"},
		{"/api/rtc/offer", http.MethodPost, "CoNtEnT-TyPe"},
	} {
		t.Run("preflight "+tc.path+" "+tc.headers, func(t *testing.T) {
			out := request(t, http.MethodOptions, tc.path, toyTestOrigin, tc.method, tc.headers)
			if out.Code != http.StatusNoContent || out.Body.Len() != 0 {
				t.Fatalf("preflight: %d %s", out.Code, out.Body.String())
			}
			if out.Header().Get("Access-Control-Allow-Origin") != toyTestOrigin || out.Header().Get("Access-Control-Allow-Methods") != tc.method {
				t.Fatalf("invalid preflight grant: %v", out.Header())
			}
			if tc.headers != "" && !strings.EqualFold(out.Header().Get("Access-Control-Allow-Headers"), "Content-Type") {
				t.Fatalf("JSON header not permitted: %v", out.Header())
			}
			assertVary(t, out, "Origin", "Access-Control-Request-Method", "Access-Control-Request-Headers")
		})
	}
	for _, deniedOrigin := range []string{"null", "https://unrelated.example", toyTestOrigin + ".evil.example", "https://evilbilibilitoy.com", "http://www.bilibilitoy.com", origin + ".evil.example"} {
		for _, tc := range []struct {
			method, path, preflightMethod, headers string
		}{
			{http.MethodGet, "/api/config", "", ""},
			{http.MethodGet, "/api/health", "", ""},
			{http.MethodPost, "/api/rtc/offer", "", ""},
			{http.MethodOptions, "/api/rtc/offer", http.MethodPost, "Content-Type"},
		} {
			t.Run("reject "+tc.method+" "+tc.path+" "+deniedOrigin, func(t *testing.T) {
				out := request(t, tc.method, tc.path, deniedOrigin, tc.preflightMethod, tc.headers)
				if out.Code != http.StatusForbidden || out.Header().Get("Access-Control-Allow-Origin") != "" {
					t.Fatalf("unapproved origin: %d %v", out.Code, out.Header())
				}
				assertVary(t, out, "Origin")
			})
		}
	}
	for _, tc := range []struct {
		name, method, path, requestOrigin, preflightMethod, headers string
		status                                                      int
	}{
		{"missing preflight origin", http.MethodOptions, "/api/rtc/offer", "", http.MethodPost, "Content-Type", http.StatusForbidden},
		{"missing preflight method", http.MethodOptions, "/api/rtc/offer", toyTestOrigin, "", "Content-Type", http.StatusForbidden},
		{"wrong offer method", http.MethodOptions, "/api/rtc/offer", toyTestOrigin, http.MethodGet, "", http.StatusForbidden},
		{"wrong config method", http.MethodOptions, "/api/config", toyTestOrigin, http.MethodPost, "Content-Type", http.StatusForbidden},
		{"authorization header", http.MethodOptions, "/api/rtc/offer", toyTestOrigin, http.MethodPost, "Authorization", http.StatusForbidden},
		{"extra header", http.MethodOptions, "/api/rtc/offer", toyTestOrigin, http.MethodPost, "Content-Type, X-Token", http.StatusForbidden},
		{"GET custom header", http.MethodOptions, "/api/health", toyTestOrigin, http.MethodGet, "X-Token", http.StatusForbidden},
		{"offer GET", http.MethodGet, "/api/rtc/offer", toyTestOrigin, "", "", http.StatusMethodNotAllowed},
		{"config POST", http.MethodPost, "/api/config", toyTestOrigin, "", "", http.StatusMethodNotAllowed},
		{"health DELETE", http.MethodDelete, "/api/health", toyTestOrigin, "", "", http.StatusMethodNotAllowed},
		{"missing offer origin", http.MethodPost, "/api/rtc/offer", "", "", "", http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out := request(t, tc.method, tc.path, tc.requestOrigin, tc.preflightMethod, tc.headers)
			if out.Code != tc.status || out.Header().Get("Access-Control-Allow-Origin") != "" || out.Header().Get("Access-Control-Allow-Methods") != "" || out.Header().Get("Access-Control-Allow-Headers") != "" {
				t.Fatalf("unauthorized CORS request: %d %v", out.Code, out.Header())
			}
			assertVary(t, out, "Origin")
			if tc.method == http.MethodOptions {
				assertVary(t, out, "Access-Control-Request-Method", "Access-Control-Request-Headers")
			}
		})
	}
	t.Run("invalid offer remains a readable business rejection", func(t *testing.T) {
		out := request(t, http.MethodPost, "/api/rtc/offer", toyTestOrigin, "", "")
		if out.Code != http.StatusBadRequest || out.Header().Get("Access-Control-Allow-Origin") != toyTestOrigin {
			t.Fatalf("invalid SDP response: %d %v", out.Code, out.Header())
		}
	})
	for _, tc := range []struct {
		path   string
		status int
	}{
		{"/", http.StatusOK},
		{"/client/net.js", http.StatusOK},
		{"/.git/config", http.StatusNotFound},
		{"/.local/dev-key.pem", http.StatusNotFound},
		{"/cmd/server/main.go", http.StatusNotFound},
		{"/api/unknown", http.StatusNotFound},
	} {
		t.Run("no CORS for "+tc.path, func(t *testing.T) {
			out := request(t, http.MethodGet, tc.path, toyTestOrigin, "", "")
			if out.Code != tc.status || out.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Fatalf("non-API response: %d %v", out.Code, out.Header())
			}
			out = request(t, http.MethodOptions, tc.path, toyTestOrigin, http.MethodPost, "Content-Type")
			if out.Header().Get("Access-Control-Allow-Origin") != "" || out.Header().Get("Access-Control-Allow-Methods") != "" || out.Header().Get("Access-Control-Allow-Headers") != "" {
				t.Fatalf("non-API preflight granted: %v", out.Header())
			}
		})
	}
}
