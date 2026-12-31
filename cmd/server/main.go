package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"flag"
	"log"
	"net"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/LankiYang/golden-hour/internal/certutil"
	"github.com/LankiYang/golden-hour/internal/game"
	"github.com/LankiYang/golden-hour/internal/transport"
	"github.com/pion/webrtc/v4"
)

func main() {
	addr := flag.String("addr", ":8443", "UDP WebTransport and TCP HTTPS listen address")
	httpAddr := flag.String("http-addr", "127.0.0.1:8080", "loopback HTTP development page; empty disables")
	publicURL := flag.String("public-url", "https://localhost:8443", "public HTTPS origin, used for WebTransport")
	origins := flag.String("origins", "http://localhost:8080,http://127.0.0.1:8080", "additional exact allowed browser origins")
	root := flag.String("root", ".", "directory containing index.html and client/")
	engineOnly := flag.Bool("engine-only", false, "serve only the independent client, without dist/game.js or the legacy runtime")
	certFile := flag.String("cert", "", "production TLS certificate chain")
	keyFile := flag.String("key", "", "production TLS private key")
	rtcAddr := flag.String("rtc-addr", ":8444", "UDP WebRTC ICE listen address")
	rtcPublicIP := flag.String("rtc-public-ip", "", "public IP advertised by WebRTC when behind NAT")
	iceJSON := flag.String("ice-servers", os.Getenv("GH_ICE_SERVERS"), "WebRTC ICE servers as JSON (or GH_ICE_SERVERS), including optional TURN credentials")
	field := flag.Bool("cordon-field", false, "enable the stadium cooperative release alongside bundled maps")
	grayharbor := flag.Bool("grayharbor", false, "local Grayharbor cooperative preview")
	adminToken := flag.String("admin-token", os.Getenv("GH_ADMIN_TOKEN"), "admin API bearer token (or GH_ADMIN_TOKEN)")
	banFile := flag.String("ban-file", "", "JSON file used to persist UID and exact-IP bans")
	combatEvidence := flag.Bool("combat-evidence", true, "keep a bounded combat history for the authenticated admin API")
	matchHistory := flag.Bool("match-history", true, "keep private player and match history next to the persistent ban file")
	roomWorkers := flag.Int("room-workers", 0, "maximum parallel room simulations (0 auto, 1 serial)")
	requireUID := flag.Bool("require-uid", true, "require a UID read from the Toy SDK for online joins")
	playerURL := flag.String("player-url", "", "redirect the standalone production page to this Bilibili Toy URL")
	trustedProxyFlag := flag.String("trusted-proxies", "", "comma-separated trusted reverse proxy IPs or CIDRs for client IP admission")
	flag.Parse()
	var trustedProxies []netip.Prefix
	for _, value := range strings.Split(*trustedProxyFlag, ",") {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		prefix, err := netip.ParsePrefix(value)
		if err != nil {
			ip, ipErr := netip.ParseAddr(value)
			if ipErr != nil {
				log.Fatal("-trusted-proxies must contain valid IP addresses or CIDRs")
			}
			prefix = netip.PrefixFrom(ip, ip.BitLen())
		}
		trustedProxies = append(trustedProxies, prefix)
	}
	if *rtcPublicIP != "" && net.ParseIP(*rtcPublicIP) == nil {
		log.Fatal("-rtc-public-ip must be an IP address")
	}
	var iceServers []webrtc.ICEServer
	if *iceJSON != "" {
		if err := json.Unmarshal([]byte(*iceJSON), &iceServers); err != nil {
			log.Fatal("invalid ICE server JSON")
		}
		// Validate URLs and TURN authentication before accepting game clients.
		pc, err := webrtc.NewPeerConnection(webrtc.Configuration{ICEServers: iceServers})
		if err != nil {
			log.Fatal("invalid ICE server configuration")
		}
		pc.Close()
	}
	abs, err := filepath.Abs(*root)
	if err != nil {
		log.Fatal(err)
	}
	cert, hash, dev, err := certutil.Load(*certFile, *keyFile, filepath.Join(abs, ".local"))
	if err != nil {
		log.Fatal(err)
	}
	tlsConfig := &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}}
	if !dev {
		hash = ""
		if *httpAddr != "" {
			log.Fatal("production TLS requires -http-addr='' to disable plaintext HTTP")
		}
		reloader, err := certutil.NewReloader(*certFile, *keyFile, 30*time.Second)
		if err != nil {
			log.Fatal(err)
		}
		tlsConfig = &tls.Config{MinVersion: tls.VersionTLS13, GetCertificate: reloader.GetCertificate}
	}
	entryURL := strings.TrimSpace(*playerURL)
	if entryURL == "" && !dev && *requireUID {
		entryURL = "https://www.bilibili.com/toy/golden-hour/index.html"
	}
	if entryURL != "" {
		target, err := url.Parse(entryURL)
		if err != nil || target.Scheme != "https" || target.Host == "" || target.User != nil {
			log.Fatal("-player-url must be an absolute HTTPS URL without credentials")
		}
	}
	allowed := []string{strings.TrimRight(*publicURL, "/")}
	for _, o := range strings.Split(*origins, ",") {
		if o = strings.TrimSpace(o); o != "" {
			allowed = append(allowed, o)
		}
	}
	var hub *game.Hub
	if *field && *grayharbor {
		log.Fatal("select only one cooperative catalog")
	}
	if *field {
		hub, err = game.NewFieldHub(abs)
	} else if *grayharbor {
		for _, address := range []string{*addr, *httpAddr, *rtcAddr} {
			host, _, err := net.SplitHostPort(address)
			if err != nil || net.ParseIP(host) == nil || !net.ParseIP(host).IsLoopback() {
				log.Fatal("Grayharbor preview listeners must bind to a loopback IP")
			}
		}
		hub, err = game.NewGrayharborHub(abs)
	} else if dev && !*requireUID {
		hub, err = game.NewLocalHub(abs)
	} else {
		hub, err = game.NewBundledHub()
	}
	if err != nil {
		log.Fatal(err)
	}
	if *roomWorkers < 0 {
		log.Fatal("-room-workers must be nonnegative")
	}
	hub.SetRoomWorkers(*roomWorkers)
	hub.RequireUID = *requireUID
	if *combatEvidence && *adminToken != "" {
		hub.EnableCombatEvidence()
	}
	if *banFile != "" {
		if err := hub.LoadBans(*banFile); err != nil {
			log.Fatal(err)
		}
		if *matchHistory && *adminToken != "" {
			if err := hub.EnableMatchHistory(filepath.Join(filepath.Dir(*banFile), "history")); err != nil {
				log.Printf("match history disabled: %v", err)
			}
		}
	}
	server := transport.New(hub, transport.Config{Addr: *addr, HTTPAddr: *httpAddr, PublicURL: *publicURL, PlayerURL: entryURL, Root: abs, EngineOnly: *engineOnly, AdminToken: *adminToken, BanFile: *banFile, RequireUID: *requireUID, TrustedProxies: trustedProxies, CertHash: hash, Dev: dev, TLS: tlsConfig, Origins: allowed, RTCAddr: *rtcAddr, RTCPublicIP: *rtcPublicIP, ICEServers: iceServers})
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	log.Printf("Golden Hour PvP: %s; authoritative 60 Hz / snapshots 30 Hz / %d static colliders", server, len(hub.World.Colliders))
	if dev {
		log.Printf("Local HTTP preview: %s", *httpAddr)
	}
	err = server.Run(ctx)
	hub.CloseMatchHistory()
	if err != nil {
		log.Fatal(err)
	}
}
