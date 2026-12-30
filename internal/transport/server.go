package transport

import (
	"bufio"
	"context"
	"crypto/subtle"
	"crypto/tls"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/LankiYang/golden-hour/internal/game"
	"github.com/pion/webrtc/v4"
	"github.com/quic-go/quic-go"
	"github.com/quic-go/quic-go/http3"
	webtransport "github.com/quic-go/webtransport-go"
)

type Config struct {
	Addr, HTTPAddr, PublicURL, PlayerURL, Root, CertHash string
	Dev                                                  bool
	AdminToken, BanFile                                  string
	RequireUID                                           bool
	TrustedProxies                                       []netip.Prefix
	TLS                                                  *tls.Config
	Origins                                              []string
	RTCAddr, RTCPublicIP                                 string
	ICEServers                                           []webrtc.ICEServer
}
type Server struct {
	Hub              *game.Hub
	config           Config
	WT               *webtransport.Server
	HTTP, TCP        *http.Server
	sessions         atomic.Int32
	wt, rtcState, ws snapshotStats
	rtc              *rtcServer
	admission        *admissionControl
	socketContext    context.Context
	closeSockets     context.CancelFunc
}

func New(hub *game.Hub, c Config) *Server {
	assets, err := loadStatic(c.Root, hub.Catalog, c.Dev && !c.RequireUID)
	if err != nil {
		panic(fmt.Errorf("load game assets: %w", err))
	}
	return newServer(hub, c, assets)
}

// The static handler is immutable and independent of a match's connections.
func newServer(hub *game.Hub, c Config, assets http.Handler) *Server {
	s := &Server{Hub: hub, config: c, admission: newAdmissionControl()}
	s.socketContext, s.closeSockets = context.WithCancel(context.Background())
	s.rtc = newRTCServer(s)
	mux := http.NewServeMux()
	h3 := &http3.Server{Addr: c.Addr, TLSConfig: http3.ConfigureTLSConfig(c.TLS), Handler: mux, QUICConfig: &quic.Config{EnableDatagrams: true, EnableStreamResetPartialDelivery: true, MaxIncomingStreams: 4, MaxIncomingUniStreams: 4, MaxIdleTimeout: 25 * time.Second, KeepAlivePeriod: 5 * time.Second, InitialStreamReceiveWindow: 64 << 10, MaxStreamReceiveWindow: 128 << 10, MaxConnectionReceiveWindow: 512 << 10}}
	webtransport.ConfigureHTTP3Server(h3)
	// QUIC stream limits do not grant WebTransport session credit. Safari waits
	// for explicit initial stream/data SETTINGS before opening the room stream.
	s.WT = &webtransport.Server{H3: h3, CheckOrigin: s.originOK, Config: &webtransport.Config{
		MaxIncomingStreams: 4, MaxIncomingUniStreams: 4, MaxIncomingData: 256 << 10,
	}}
	mux.HandleFunc("/connect", s.connect)
	mux.HandleFunc("/api/socket", s.connectSocket)
	mux.HandleFunc("/api/rtc/offer", s.originAPI(http.MethodPost, s.rtc.offer))
	mux.HandleFunc("/api/config", s.api(http.MethodGet, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		s.json(w, game.Event{"url": strings.TrimRight(c.PublicURL, "/") + "/connect", "certificateHash": c.CertHash, "development": c.Dev, "protocol": 1, "tickRate": game.TickRate, "compactSnapshots": true,
			"rtc": game.Event{"url": "/api/rtc/offer", "iceServers": c.ICEServers}, "websocket": true})
	}))
	mux.HandleFunc("/api/health", s.api(http.MethodGet, func(w http.ResponseWriter, r *http.Request) {
		info := hub.Info()
		info["transports"] = []string{"webtransport", "webrtc", "websocket"}
		s.json(w, info)
	}))
	mux.HandleFunc("/api/rooms", s.api(http.MethodGet, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, hub.RoomsJSON()+"\n")
	}))
	mux.HandleFunc("/api/catalog", s.api(http.MethodGet, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=60")
		s.json(w, hub.Catalog.Public())
	}))
	mux.HandleFunc("/api/maps/", s.api(http.MethodGet, func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimPrefix(r.URL.Path, "/api/maps/")
		if strings.Contains(id, "/") {
			http.NotFound(w, r)
			return
		}
		definition, ok := hub.Catalog.PublicMap(id)
		if !ok {
			http.NotFound(w, r)
			return
		}
		if r.URL.Query().Get("v") == definition["version"] {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "public, max-age=60")
		}
		s.json(w, definition)
	}))
	mux.HandleFunc("/api/rooms/events", s.api(http.MethodGet, s.roomsEvents))
	mux.HandleFunc("/api/admin/kick", s.admin(http.MethodPost, s.adminKick))
	mux.HandleFunc("/api/admin/ban", s.admin(http.MethodPost, s.adminBan))
	mux.HandleFunc("/api/admin/unban", s.admin(http.MethodPost, s.adminUnban))
	mux.HandleFunc("/api/admin/bans", s.admin(http.MethodGet, s.adminBans))
	mux.HandleFunc("/api/admin/performance", s.admin(http.MethodGet, func(w http.ResponseWriter, r *http.Request) {
		info := hub.Performance()
		info["snapshots"] = game.Event{"webtransport": s.wt.report(), "webrtc": s.rtcState.report(), "websocket": s.ws.report()}
		s.json(w, info)
	}))
	mux.HandleFunc("/api/admin/players", s.admin(http.MethodGet, s.adminPlayers))
	mux.HandleFunc("/api/admin/evidence", s.admin(http.MethodPost, s.adminEvidence))
	mux.HandleFunc("/api/admin/capabilities", s.admin(http.MethodGet, func(w http.ResponseWriter, r *http.Request) {
		s.json(w, game.Event{"version": 1, "targets": []string{"uid", "ip"}, "dualMatch": "any", "persistent": hub.BansPersistent()})
	}))
	mux.Handle("/", assets)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		if c.PlayerURL != "" && !strings.HasPrefix(r.URL.Path, "/api/") && r.URL.Path != "/connect" &&
			(r.Method == http.MethodGet || r.Method == http.MethodHead) {
			w.Header().Set("Cache-Control", "no-store")
			http.Redirect(w, r, c.PlayerURL, http.StatusTemporaryRedirect)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		mux.ServeHTTP(w, r)
	})
	h3.Handler = handler
	s.TCP = &http.Server{Addr: c.Addr, Handler: handler, TLSConfig: c.TLS, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second}
	if c.HTTPAddr != "" {
		s.HTTP = &http.Server{Addr: c.HTTPAddr, Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second}
	}
	return s
}
func (s *Server) json(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func (s *Server) admitHello(hello *game.Hello, remote string) (func(), error) {
	ip, err := game.NormalizeIP(remoteIP(remote))
	if err != nil || ip == "" {
		return nil, errors.New("无法识别连接来源 IP")
	}
	hello.SourceIP = ip
	if s.Hub.IPBanned(ip) {
		return nil, errors.New("该 IP 已被封禁")
	}
	if s.admission == nil {
		s.admission = newAdmissionControl()
	}
	return s.admission.admit(hello.UID, remote)
}

// Only these API handlers grant CORS access; static assets and transport
// upgrades retain their own access policy.
func (s *Server) api(method string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Add("Vary", "Origin")
		origin := r.Header.Get("Origin")
		if r.Method == http.MethodOptions {
			w.Header().Add("Vary", "Access-Control-Request-Method")
			w.Header().Add("Vary", "Access-Control-Request-Headers")
			if !s.originOK(r) || r.Header.Get("Access-Control-Request-Method") != method {
				http.Error(w, "preflight not allowed", http.StatusForbidden)
				return
			}
			for _, headers := range r.Header.Values("Access-Control-Request-Headers") {
				for _, header := range strings.Split(headers, ",") {
					if method != http.MethodPost || !strings.EqualFold(strings.TrimSpace(header), "Content-Type") {
						http.Error(w, "preflight headers not allowed", http.StatusForbidden)
						return
					}
				}
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", method)
			if method == http.MethodPost {
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if origin != "" && !s.originOK(r) {
			http.Error(w, "origin not allowed", http.StatusForbidden)
			return
		}
		if r.Method != method {
			w.Header().Set("Allow", method)
			http.Error(w, method+" required", http.StatusMethodNotAllowed)
			return
		}
		if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
		}
		next(w, r)
	}
}

// Session creation must originate from the hosted Toy. Public read-only APIs
// remain available without an Origin header for health checks and monitoring.
func (s *Server) originAPI(method string, next http.HandlerFunc) http.HandlerFunc {
	return s.api(method, func(w http.ResponseWriter, r *http.Request) {
		if !s.originOK(r) {
			http.Error(w, "origin not allowed", http.StatusForbidden)
			return
		}
		next(w, r)
	})
}

func (s *Server) admin(method string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if s.config.AdminToken == "" {
			http.Error(w, "admin API disabled", http.StatusNotFound)
			return
		}
		if r.Method != method {
			w.Header().Set("Allow", method)
			http.Error(w, method+" required", http.StatusMethodNotAllowed)
			return
		}
		const prefix = "Bearer "
		auth := r.Header.Get("Authorization")
		if !strings.HasPrefix(auth, prefix) || subtle.ConstantTimeCompare([]byte(strings.TrimSpace(strings.TrimPrefix(auth, prefix))), []byte(s.config.AdminToken)) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next(w, r)
	}
}

type adminUIDRequest struct {
	UID string `json:"uid"`
	IP  string `json:"ip"`
}

type adminBanRequest struct {
	UID             string `json:"uid"`
	IP              string `json:"ip"`
	DurationSeconds int64  `json:"durationSeconds"`
	Reason          string `json:"reason"`
}

func decodeAdminJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		return errors.New("JSON required")
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		return err
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return errors.New("只允许一个 JSON 对象")
	}
	return nil
}

func (s *Server) adminKick(w http.ResponseWriter, r *http.Request) {
	var req adminUIDRequest
	if err := decodeAdminJSON(w, r, &req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := s.validateModerationIP(req.IP); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := s.Hub.KickTargets(req.UID, req.IP, "管理员已将你移出房间"); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.json(w, game.Event{"ok": true})
}

func (s *Server) adminBan(w http.ResponseWriter, r *http.Request) {
	var req adminBanRequest
	if err := decodeAdminJSON(w, r, &req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if req.DurationSeconds < 0 || req.DurationSeconds > int64(math.MaxInt64)/int64(time.Second) {
		http.Error(w, "durationSeconds 超出范围", http.StatusBadRequest)
		return
	}
	if err := s.validateModerationIP(req.IP); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := s.Hub.BanTargets(req.UID, req.IP, time.Duration(req.DurationSeconds)*time.Second, req.Reason); err != nil {
		adminBanError(w, err)
		return
	}
	s.json(w, game.Event{"ok": true})
}

func (s *Server) adminUnban(w http.ResponseWriter, r *http.Request) {
	var req adminUIDRequest
	if err := decodeAdminJSON(w, r, &req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := s.Hub.UnbanTargets(req.UID, req.IP); err != nil {
		adminBanError(w, err)
		return
	}
	s.json(w, game.Event{"ok": true})
}

func (s *Server) adminBans(w http.ResponseWriter, r *http.Request) {
	s.json(w, s.Hub.Bans())
}

func (s *Server) adminPlayers(w http.ResponseWriter, r *http.Request) {
	s.json(w, s.Hub.AdminPlayers())
}

// POST keeps private selectors out of URLs. This handler only reads evidence.
func (s *Server) adminEvidence(w http.ResponseWriter, r *http.Request) {
	var target game.EvidenceTarget
	if err := decodeAdminJSON(w, r, &target); err != nil {
		http.Error(w, "JSON evidence target required", http.StatusBadRequest)
		return
	}
	evidence, err := s.Hub.CombatEvidence(target)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, game.ErrEvidenceUnavailable) {
			status = http.StatusNotFound
		} else if errors.Is(err, game.ErrEvidenceAmbiguous) {
			status = http.StatusConflict
		}
		http.Error(w, err.Error(), status)
		return
	}
	s.json(w, evidence)
}

func adminBanError(w http.ResponseWriter, err error) {
	status := http.StatusBadRequest
	if errors.Is(err, game.ErrBanPersistence) {
		status = http.StatusInternalServerError
	}
	http.Error(w, err.Error(), status)
}

// Do not mistake a shared proxy or the game host itself for an abusive client.
func (s *Server) validateModerationIP(value string) error {
	ip, err := game.NormalizeIP(value)
	if err != nil || ip == "" {
		return err
	}
	addr := netip.MustParseAddr(ip)
	for _, prefix := range s.config.TrustedProxies {
		if prefix.Contains(addr) {
			return errors.New("不能封禁可信代理地址")
		}
	}
	if u, err := url.Parse(s.config.PublicURL); err == nil {
		if ownIP, _ := game.NormalizeIP(u.Hostname()); ownIP != "" && ownIP == ip {
			return errors.New("不能封禁游戏服务器地址")
		}
	}
	if ownIP, _ := game.NormalizeIP(s.config.RTCPublicIP); ownIP != "" && ownIP == ip {
		return errors.New("不能封禁游戏服务器地址")
	}
	return nil
}
func (s *Server) originOK(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return false
	}
	for _, allowed := range s.config.Origins {
		if origin == allowed {
			return true
		}
	}
	u, err := url.Parse(origin)
	return err == nil && u.Scheme == "https" && u.Host == r.Host
}
func (s *Server) Run(ctx context.Context) error {
	if err := s.rtc.start(); err != nil {
		return err
	}
	errCh := make(chan error, 3)
	go func() { errCh <- s.WT.ListenAndServe() }()
	go func() { errCh <- s.TCP.ListenAndServeTLS("", "") }()
	if s.HTTP != nil {
		go func() { errCh <- s.HTTP.ListenAndServe() }()
	}
	ticker := time.NewTicker(time.Second / game.TickRate)
	defer ticker.Stop()
	for {
		select {
		case now := <-ticker.C:
			s.Hub.Tick(now)
		case <-ctx.Done():
			s.Close()
			return nil
		case err := <-errCh:
			s.Close()
			if errors.Is(err, http.ErrServerClosed) {
				return nil
			}
			return err
		}
	}
}
func (s *Server) roomsEvents(w http.ResponseWriter, r *http.Request) {
	changes, cancel, ok := s.Hub.WatchRooms()
	if !ok {
		http.Error(w, "too many room watchers", http.StatusServiceUnavailable)
		return
	}
	defer cancel()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	if _, ok := w.(http.Flusher); !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	// A browser that stops reading must not pin a watcher and handler forever.
	// Refresh this deadline per SSE write rather than timing out a healthy stream.
	controller := http.NewResponseController(w)
	defer controller.SetWriteDeadline(time.Time{})
	write := func() bool {
		payload := s.Hub.RoomsJSON()
		controller.SetWriteDeadline(time.Now().Add(5 * time.Second))
		if _, err := fmt.Fprintf(w, "event: rooms\ndata: %s\n\n", payload); err != nil {
			return false
		}
		if err := controller.Flush(); err != nil {
			return false
		}
		controller.SetWriteDeadline(time.Time{})
		return true
	}
	if !write() {
		return
	}
	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-changes:
			if !write() {
				return
			}
		case <-heartbeat.C:
			controller.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if _, err := fmt.Fprint(w, ": heartbeat\n\n"); err != nil {
				return
			}
			if err := controller.Flush(); err != nil {
				return
			}
			controller.SetWriteDeadline(time.Time{})
		}
	}
}

func (s *Server) Close() {
	s.closeSockets()
	s.rtc.close()
	s.WT.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	s.TCP.Shutdown(ctx)
	if s.HTTP != nil {
		s.HTTP.Shutdown(ctx)
	}
}

type queuedEvent struct {
	value game.Event
	done  chan error
}

type peer struct {
	stats             *snapshotStats
	cosmeticDatagrams bool
	sess              *webtransport.Session
	stream            *webtransport.Stream
	events            chan queuedEvent
	effects           chan queuedEvent
	snapshots         chan []byte
	ctx               context.Context
	cancel            context.CancelFunc
	once              sync.Once
}

func (p *peer) Send(e game.Event) bool {
	if queuePeerEvent(p.ctx, p.events, p.effects, e) {
		return true
	}
	p.Close("接收速度过慢")
	return false
}
func (p *peer) Snapshot(data []byte) { p.stats.enqueue(p.snapshots, data) }
func (p *peer) Close(message string) {
	p.once.Do(func() { p.cancel(); go p.sess.CloseWithError(0, message) })
}
func (p *peer) writeEvents() {
	encoder := json.NewEncoder(p.stream)
	effects := p.effects
	if p.cosmeticDatagrams {
		effects = nil
	}
	for {
		event, _, ok := nextOutbound(p.ctx, p.events, nil, effects)
		if !ok {
			return
		}
		p.stream.SetWriteDeadline(time.Now().Add(3 * time.Second))
		err := encoder.Encode(event.value)
		if event.done != nil {
			event.done <- err
		}
		if err != nil {
			p.Close("可靠流已关闭")
			return
		}
	}
}

func (p *peer) writeSnapshots() {
	effects := p.effects
	if !p.cosmeticDatagrams {
		effects = nil
	}
	for {
		event, data, ok := nextOutbound(p.ctx, nil, p.snapshots, effects)
		if !ok {
			return
		}
		if data == nil {
			data = encodeCosmeticEvent(event.value)
		}
		if data != nil {
			if err := p.sess.SendDatagram(data); err != nil && p.ctx.Err() != nil {
				return
			}
		}
	}
}

type rateLimit struct {
	tokens      float64
	last        time.Time
	rate, burst float64
}

func limiter(rate, burst float64) *rateLimit {
	return &rateLimit{tokens: burst, last: time.Now(), rate: rate, burst: burst}
}

func decodeInput(data []byte) (game.Input, bool) {
	if len(data) != 25 || binary.LittleEndian.Uint16(data) != 0x4748 || data[2] != 1 || data[3] != 1 {
		return game.Input{}, false
	}
	input := game.Input{
		Type:    "input",
		Seq:     binary.LittleEndian.Uint32(data[4:]),
		Forward: float64(math.Float32frombits(binary.LittleEndian.Uint32(data[8:]))),
		Right:   float64(math.Float32frombits(binary.LittleEndian.Uint32(data[12:]))),
		Yaw:     float64(math.Float32frombits(binary.LittleEndian.Uint32(data[16:]))),
		Pitch:   float64(math.Float32frombits(binary.LittleEndian.Uint32(data[20:]))),
		Buttons: data[24],
	}
	for _, value := range [...]float64{input.Forward, input.Right, input.Yaw, input.Pitch} {
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return game.Input{}, false
		}
	}
	return input, true
}
func (l *rateLimit) allow() bool {
	now := time.Now()
	l.tokens = min(l.burst, l.tokens+now.Sub(l.last).Seconds()*l.rate)
	l.last = now
	if l.tokens < 1 {
		return false
	}
	l.tokens--
	return true
}
func (s *Server) connect(w http.ResponseWriter, r *http.Request) {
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
	sess, err := s.WT.Upgrade(w, r)
	if err != nil {
		log.Printf("WebTransport upgrade: %v", err)
		return
	}
	defer sess.CloseWithError(0, "")
	ctx, cancel := context.WithTimeout(sess.Context(), 10*time.Second)
	stream, err := sess.AcceptStream(ctx)
	cancel()
	if err != nil {
		return
	}
	stream.SetReadDeadline(time.Now().Add(10 * time.Second))
	scanner := bufio.NewScanner(stream)
	scanner.Buffer(make([]byte, 4096), 16<<10)
	if !scanner.Scan() {
		return
	}
	var hello game.Hello
	if len(scanner.Bytes()) > 2048 || json.Unmarshal(scanner.Bytes(), &hello) != nil || hello.Type != "hello" {
		return
	}
	releaseAdmission, err := s.admitHello(&hello, s.clientAddress(r))
	if err != nil {
		stream.SetWriteDeadline(time.Now().Add(time.Second))
		json.NewEncoder(stream).Encode(game.Event{"type": "error", "message": err.Error()})
		stream.Close()
		return
	}
	defer releaseAdmission()
	ctx, cancel = context.WithCancel(sess.Context())
	defer cancel()
	p := &peer{sess: sess, stream: stream, cosmeticDatagrams: hello.CosmeticDatagrams, events: make(chan queuedEvent, 128), effects: make(chan queuedEvent, cosmeticEventQueueSize), stats: &s.wt, snapshots: make(chan []byte, 1), ctx: ctx, cancel: cancel}
	binding, err := s.Hub.Join(hello, p)
	if err != nil {
		stream.SetWriteDeadline(time.Now().Add(time.Second))
		json.NewEncoder(stream).Encode(game.Event{"type": "error", "message": err.Error()})
		stream.Close()
		select {
		case <-sess.Context().Done():
		case <-time.After(150 * time.Millisecond):
		}
		return
	}
	defer s.Hub.Disconnect(binding)
	defer p.Close("")
	log.Printf("player connected: %s", binding)
	stream.SetReadDeadline(time.Time{})
	go p.writeEvents()
	go p.writeSnapshots()
	go func() {
		rate := limiter(120, 180)
		for {
			data, err := sess.ReceiveDatagram(ctx)
			if err != nil {
				return
			}
			if len(data) > 1200 || !rate.allow() {
				continue
			}
			in, ok := decodeInput(data)
			if !ok {
				ok = json.Unmarshal(data, &in) == nil
			}
			if ok {
				s.Hub.ApplyInput(binding, in)
			}
		}
	}()
	rate := limiter(30, 60)
	for scanner.Scan() {
		if !rate.allow() {
			p.Close("指令发送过快")
			return
		}
		var c game.Command
		if err := json.Unmarshal(scanner.Bytes(), &c); err != nil {
			p.Send(game.Event{"type": "error", "message": "指令格式错误"})
			continue
		}
		if c.Type == "leave" {
			s.Hub.Leave(binding)
			written := make(chan error, 1)
			select {
			case p.events <- queuedEvent{value: game.Event{"type": "left"}, done: written}:
			case <-ctx.Done():
				return
			}
			select {
			case <-written:
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
				return
			}
			select {
			case <-ctx.Done():
			case <-time.After(time.Second):
			}
			return
		}
		s.Hub.Handle(binding, c)
	}
	if err := scanner.Err(); err != nil && !errors.Is(err, io.EOF) {
		log.Printf("player %s: %v", binding, err)
	}
}
func (s *Server) String() string {
	return fmt.Sprintf("%s (UDP HTTP/3 + TCP HTTPS)", s.config.PublicURL)
}
