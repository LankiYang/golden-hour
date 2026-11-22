package transport

import (
	"errors"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

const (
	// A shared NAT can legitimately contain a full ten-player room. Keep the
	// cap above the game capacity while still bounding connection hoarding.
	maxActivePerIP = 32
	attemptRate    = 1.2
	attemptBurst   = 12
)

// admissionControl limits the cheap edge of the connection handshake. UID
// ownership itself is enforced by game.Hub, where resume and disconnect state
// are authoritative across all transports.
type admissionControl struct {
	mu          sync.Mutex
	ipActive    map[string]int
	ipAttempts  map[string]*rateLimit
	uidAttempts map[string]*rateLimit
	lastCleanup time.Time
}

func newAdmissionControl() *admissionControl {
	return &admissionControl{
		ipActive:    make(map[string]int),
		ipAttempts:  make(map[string]*rateLimit),
		uidAttempts: make(map[string]*rateLimit),
	}
}

func remoteIP(remote string) string {
	remote = strings.TrimSpace(remote)
	if host, _, err := net.SplitHostPort(remote); err == nil && host != "" {
		remote = host
	}
	if ip, err := netip.ParseAddr(remote); err == nil {
		return ip.Unmap().String()
	}
	return remote
}

func (s *Server) rejectBannedIP(w http.ResponseWriter, r *http.Request) bool {
	if s.Hub.IPBanned(remoteIP(s.clientAddress(r))) {
		http.Error(w, "该 IP 已被封禁", http.StatusForbidden)
		return true
	}
	return false
}

// Forwarded headers are trusted only from explicitly configured proxy peers.
// Walk from the socket peer towards the client, stopping at the first
// untrusted hop so a client-supplied X-Forwarded-For cannot bypass limits.
func (s *Server) clientAddress(r *http.Request) string {
	peer, err := netip.ParseAddr(remoteIP(r.RemoteAddr))
	if err != nil {
		return r.RemoteAddr
	}
	trusted := func(ip netip.Addr) bool {
		for _, prefix := range s.config.TrustedProxies {
			if prefix.Contains(ip.Unmap()) {
				return true
			}
		}
		return false
	}
	if !trusted(peer) {
		return r.RemoteAddr
	}
	chain := strings.Split(r.Header.Get("X-Forwarded-For"), ",")
	if len(chain) > 16 {
		return r.RemoteAddr
	}
	client := peer
	for i := len(chain) - 1; i >= 0 && trusted(client); i-- {
		ip, err := netip.ParseAddr(strings.TrimSpace(chain[i]))
		if err != nil {
			return r.RemoteAddr
		}
		client = ip.Unmap()
	}
	return net.JoinHostPort(client.String(), "0")
}

func (a *admissionControl) admit(uid, remote string) (func(), error) {
	ip := remoteIP(remote)
	if ip == "" {
		ip = "unknown"
	}
	uid = strings.TrimSpace(uid)
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	if now.Sub(a.lastCleanup) > 30*time.Second {
		for key, limit := range a.ipAttempts {
			if now.Sub(limit.last) > 30*time.Second {
				delete(a.ipAttempts, key)
			}
		}
		for key, limit := range a.uidAttempts {
			if now.Sub(limit.last) > 30*time.Second {
				delete(a.uidAttempts, key)
			}
		}
		a.lastCleanup = now
	}
	ipLimit := a.ipAttempts[ip]
	if ipLimit == nil {
		ipLimit = limiter(attemptRate, attemptBurst)
		a.ipAttempts[ip] = ipLimit
	}
	if !ipLimit.allow() {
		return nil, errors.New("入场请求过于频繁，请稍后重试")
	}
	if uid != "" {
		uidLimit := a.uidAttempts[uid]
		if uidLimit == nil {
			uidLimit = limiter(attemptRate, attemptBurst)
			a.uidAttempts[uid] = uidLimit
		}
		if !uidLimit.allow() {
			return nil, errors.New("该账号入场请求过于频繁，请稍后重试")
		}
	}
	if a.ipActive[ip] >= maxActivePerIP {
		return nil, errors.New("当前网络连接数已达上限")
	}
	a.ipActive[ip]++
	var once sync.Once
	return func() {
		once.Do(func() {
			a.mu.Lock()
			if a.ipActive[ip] > 0 {
				a.ipActive[ip]--
			}
			if a.ipActive[ip] == 0 {
				delete(a.ipActive, ip)
			}
			a.mu.Unlock()
		})
	}, nil
}
