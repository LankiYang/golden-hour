package transport

import (
	"fmt"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func TestClientAddressTrustsOnlyConfiguredProxyHops(t *testing.T) {
	s := &Server{config: Config{TrustedProxies: []netip.Prefix{netip.MustParsePrefix("192.0.2.10/32"), netip.MustParsePrefix("192.0.2.11/32")}}}
	for _, tt := range []struct{ name, remote, forwarded, want string }{
		{"direct cannot spoof", "198.51.100.1:2000", "203.0.113.9", "198.51.100.1:2000"},
		{"one trusted hop", "192.0.2.10:3000", "203.0.113.9", "203.0.113.9:0"},
		{"two trusted hops", "192.0.2.10:3000", "203.0.113.9, 192.0.2.11", "203.0.113.9:0"},
		{"spoofed prefix ignored", "192.0.2.10:3000", "1.1.1.1, 203.0.113.9", "203.0.113.9:0"},
		{"malformed rejected", "192.0.2.10:3000", "unknown", "192.0.2.10:3000"},
		{"missing rejected", "192.0.2.10:3000", "", "192.0.2.10:3000"},
		{"IPv6 client", "192.0.2.10:3000", "2001:db8::1", "[2001:db8::1]:0"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/api/rtc/offer", nil)
			r.RemoteAddr = tt.remote
			r.Header.Set("X-Forwarded-For", tt.forwarded)
			if got := s.clientAddress(r); got != tt.want {
				t.Fatalf("got %q; want %q", got, tt.want)
			}
		})
	}
}

func TestSharedProxyDoesNotPoolIndependentPlayers(t *testing.T) {
	s := &Server{config: Config{TrustedProxies: []netip.Prefix{netip.MustParsePrefix("192.0.2.10/32")}}, admission: newAdmissionControl()}
	for i := 1; i <= 48; i++ {
		r := httptest.NewRequest("POST", "/api/rtc/offer", nil)
		r.RemoteAddr = "192.0.2.10:3000"
		r.Header.Set("X-Forwarded-For", fmt.Sprintf("203.0.113.%d", i))
		release, err := s.admission.admit(fmt.Sprintf("qa-%d", i), s.clientAddress(r))
		if err != nil {
			t.Fatalf("independent player %d rejected: %v", i, err)
		}
		defer release()
	}
}
