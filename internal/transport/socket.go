package transport

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/LankiYang/golden-hour/internal/game"
	"github.com/coder/websocket"
)

const socketProtocol = "gh-pvp-v1"

type socketPeer struct {
	ctx       context.Context
	cancel    context.CancelFunc
	events    chan queuedEvent
	snapshots chan []byte
}

func (p *socketPeer) Send(event game.Event) bool {
	select {
	case <-p.ctx.Done():
		return false
	case p.events <- queuedEvent{value: event}:
		return true
	default:
		p.Close("slow client")
		return false
	}
}

func (p *socketPeer) Snapshot(data []byte) {
	select {
	case p.snapshots <- data:
		return
	default:
	}
	select {
	case <-p.snapshots:
	default:
	}
	select {
	case p.snapshots <- data:
	default:
	}
}

func (p *socketPeer) Close(_ string) { p.cancel() }

func (p *socketPeer) write(conn *websocket.Conn) {
	defer p.cancel()
	for {
		var data []byte
		var written chan error
		kind := websocket.MessageText
		select {
		case <-p.ctx.Done():
			return
		case event := <-p.events:
			var err error
			data, err = json.Marshal(event.value)
			if err != nil {
				if event.done != nil {
					event.done <- err
				}
				return
			}
			data = append(data, '\n')
			written = event.done
		case data = <-p.snapshots:
			kind = websocket.MessageBinary
		}
		ctx, cancel := context.WithTimeout(p.ctx, 2*time.Second)
		err := conn.Write(ctx, kind, data)
		cancel()
		if written != nil {
			written <- err
		}
		if err != nil {
			return
		}
	}
}

func (s *Server) connectSocket(w http.ResponseWriter, r *http.Request) {
	if !s.originOK(r) {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	if s.rejectBannedIP(w, r) {
		return
	}
	if s.sessions.Add(1) > 256 {
		s.sessions.Add(-1)
		http.Error(w, "server busy", http.StatusServiceUnavailable)
		return
	}
	defer s.sessions.Add(-1)
	// Apply the same exact Origin allowlist as WebTransport before upgrading.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols: []string{socketProtocol}, InsecureSkipVerify: true,
	})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	if conn.Subprotocol() != socketProtocol {
		return
	}
	conn.SetReadLimit(16 << 10)
	ctx, cancel := context.WithCancel(s.socketContext)
	defer cancel()

	handshake, endHandshake := context.WithTimeout(ctx, 5*time.Second)
	kind, data, err := conn.Read(handshake)
	endHandshake()
	var hello game.Hello
	if err != nil || kind != websocket.MessageText || len(data) > 2048 ||
		json.Unmarshal(data, &hello) != nil || hello.Type != "hello" {
		return
	}
	releaseAdmission, err := s.admitHello(&hello, s.clientAddress(r))
	if err != nil {
		reject, release := context.WithTimeout(ctx, time.Second)
		defer release()
		event, _ := json.Marshal(game.Event{"type": "error", "message": err.Error()})
		_ = conn.Write(reject, websocket.MessageText, append(event, '\n'))
		return
	}
	defer releaseAdmission()

	p := &socketPeer{ctx: ctx, cancel: cancel, events: make(chan queuedEvent, 128), snapshots: make(chan []byte, 1)}
	binding, err := s.Hub.Join(hello, p)
	if err != nil {
		reject, release := context.WithTimeout(ctx, time.Second)
		defer release()
		event, _ := json.Marshal(game.Event{"type": "error", "message": err.Error()})
		_ = conn.Write(reject, websocket.MessageText, append(event, '\n'))
		return
	}
	defer s.Hub.Disconnect(binding)
	go p.write(conn)

	commands, inputs := limiter(30, 60), limiter(120, 180)
	for {
		idle, cancelRead := context.WithTimeout(ctx, 30*time.Second)
		kind, data, err := conn.Read(idle)
		cancelRead()
		if err != nil {
			return
		}
		if kind == websocket.MessageBinary {
			if !inputs.allow() {
				continue
			}
			if input, ok := decodeInput(data); ok {
				s.Hub.ApplyInput(binding, input)
			}
			continue
		}
		if !commands.allow() {
			return
		}
		var command game.Command
		if json.Unmarshal(data, &command) != nil {
			p.Send(game.Event{"type": "error", "message": "指令格式错误"})
			continue
		}
		if command.Type == "leave" {
			s.Hub.Leave(binding)
			written := make(chan error, 1)
			select {
			case p.events <- queuedEvent{value: game.Event{"type": "left"}, done: written}:
			case <-ctx.Done():
				return
			default:
				return
			}
			select {
			case <-written:
			case <-ctx.Done():
			case <-time.After(time.Second):
			}
			return
		}
		s.Hub.Handle(binding, command)
	}
}
