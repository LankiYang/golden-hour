package transport

import (
	"errors"
	"net"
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
	if host, _, err := net.SplitHostPort(remote); err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(remote)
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
