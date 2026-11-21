package transport

import (
	"context"
	"crypto/tls"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/LankiYang/golden-hour/internal/game"
	"github.com/coder/websocket"
)

func TestSocketThroughHTTPSProxy(t *testing.T) {
	world := &game.World{Colliders: []game.Collider{{Min: [3]float64{-100, -1, -100}, Max: [3]float64{100, 0, 100}}}}
	world.Build()
	hub := game.NewHub(world)
	s := New(hub, Config{Root: "../..", Origins: []string{toyTestOrigin}, TLS: &tls.Config{}})
	defer s.Close()
	origin := httptest.NewServer(s.TCP.Handler)
	defer origin.Close()
	upstream, err := url.Parse(origin.URL)
	if err != nil {
		t.Fatal(err)
	}
	edge := httptest.NewTLSServer(httputil.NewSingleHostReverseProxy(upstream))
	defer edge.Close()
	target := strings.Replace(edge.URL, "https:", "wss:", 1) + "/api/socket"
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	options := &websocket.DialOptions{HTTPClient: edge.Client(), Subprotocols: []string{socketProtocol},
		HTTPHeader: http.Header{"Origin": {"https://other.example"}}}
	rejected, response, err := websocket.Dial(ctx, target, options)
	if rejected != nil {
		rejected.CloseNow()
	}
	if err == nil || response == nil || response.StatusCode != http.StatusForbidden {
		t.Fatalf("cross-origin connection was not rejected: %v", err)
	}
	options.HTTPHeader.Set("Origin", toyTestOrigin)
	conn, _, err := websocket.Dial(ctx, target, options)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	write := func(data string) {
		t.Helper()
		if err := conn.Write(ctx, websocket.MessageText, []byte(data)); err != nil {
			t.Fatal(err)
		}
	}
	waitFor := func(match func(websocket.MessageType, []byte) bool) {
		t.Helper()
		for {
			kind, data, err := conn.Read(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if match(kind, data) {
				return
			}
			if kind == websocket.MessageText && strings.Contains(string(data), `"type":"error"`) {
				t.Fatal(string(data))
			}
		}
	}
	event := func(name string) func(websocket.MessageType, []byte) bool {
		return func(kind websocket.MessageType, data []byte) bool {
			var payload struct{ Type string }
			return kind == websocket.MessageText && json.Unmarshal(data, &payload) == nil && payload.Type == name
		}
	}

	write(`{"type":"hello","name":"Test","quick":true}`)
	waitFor(event("welcome"))
	input := make([]byte, 25)
	binary.LittleEndian.PutUint16(input, 0x4748)
	input[2], input[3], input[4] = 1, 1, 42
	if err := conn.Write(ctx, websocket.MessageBinary, input); err != nil {
		t.Fatal(err)
	}
	// Tick while the server receives and applies the binary input. Snapshots
	// must make the return trip through TLS, with the movement sequence ack.
	ticker := time.NewTicker(time.Second / game.TickRate)
	defer ticker.Stop()
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				hub.Tick(now)
			}
		}
	}()
	waitFor(func(kind websocket.MessageType, data []byte) bool {
		if kind != websocket.MessageBinary {
			return false
		}
		for offset := game.SnapshotHeader; offset+8 <= len(data); offset += game.SnapshotPlayer {
			if binary.LittleEndian.Uint32(data[offset+4:]) == 42 {
				return true
			}
		}
		return false
	})
	write(`{"type":"leave"}`)
	waitFor(event("left"))
	if rooms := hub.Info()["rooms"]; rooms != 0 {
		t.Fatalf("room survived explicit leave: %v", rooms)
	}
}
