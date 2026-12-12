package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"github.com/LankiYang/golden-hour/internal/certutil"
	"github.com/LankiYang/golden-hour/internal/game"
	"github.com/LankiYang/golden-hour/internal/transport"
	"log"
	"math"
	"net/http"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	root, _ := os.Getwd()
	cert, hash, _, err := certutil.Load("", "", root+"/.local")
	if err != nil {
		log.Fatal(err)
	}
	hub, err := game.NewLocalHub(root)
	if err != nil {
		log.Fatal(err)
	}
	hub.RequireUID = true
	server := transport.New(hub, transport.Config{Addr: "127.0.0.1:18468", HTTPAddr: "127.0.0.1:18095", PublicURL: "https://127.0.0.1:18468", Root: root, CertHash: hash, Dev: true, RequireUID: true, TLS: &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}}, Origins: []string{"https://www.bilibilitoy.com:18468", "http://127.0.0.1:18095"}, RTCAddr: "127.0.0.1:18469"})
	mux := http.NewServeMux()
	mux.HandleFunc("/control", func(w http.ResponseWriter, r *http.Request) {
		var a struct {
			Room        string
			Host, Guest uint32
			Ammo        int
			Weapon      int
			Action      string
		}
		if r.Method != "POST" || json.NewDecoder(r.Body).Decode(&a) != nil {
			http.Error(w, "invalid", 400)
			return
		}
		hub.Lock()
		defer hub.Unlock()
		room := hub.Rooms[a.Room]

		if room == nil {
			http.Error(w, "no room", 409)
			return
		}
		if a.Action == "spectate" && room.Mode.Info().ID == "defusal" && room.Phase == "live" {
			for _, p := range room.Players {
				p.ProtectedUntil = hub.Now + 30
				if !p.Bot {
					p.Alive = false
					p.HP = 0
					p.RespawnAt = 0
				}
			}
			json.NewEncoder(w).Encode(map[string]any{"ok": true})
			return
		}
		if a.Action == "end" {
			if room.Mode.Info().ID == "defusal" {
				room.Scores = [2]int{room.ScoreLimit - 1, 0}
				for _, p := range room.Players {
					p.Alive = p.Team == 0
					p.RespawnAt = 0
				}
			} else {
				room.Scores = [2]int{40, 0}
				room.EndAt = hub.Now - .01
			}
			json.NewEncoder(w).Encode(map[string]any{"ok": true})
			return
		}
		if a.Action == "timeout" {
			room.EndAt = hub.Now - .01
			json.NewEncoder(w).Encode(map[string]any{"ok": true})
			return
		}
		if a.Action == "site" {
			point := room.Map.Anchors["A"][0]
			for _, p := range room.Players {
				p.Input = game.Input{Seq: p.Ack}
				p.History = nil
				p.FireAt = hub.Now + 10000
				if p.Bot {
					p.Alive = false
					p.RespawnAt = 0
					continue
				}
				pos := point
				if p.Team == 1 {
					pos = point.Add(game.Vec{X: 1})
				}
				p.Motion = game.Motion{Pos: pos, Ground: true}
				p.Alive = true
				p.HP = 100
				p.ReloadAt = 0
			}
			json.NewEncoder(w).Encode(map[string]any{"site": point})
			return
		}
		if room.Phase != "live" || room.Players[a.Host] == nil || room.Players[a.Guest] == nil {
			http.Error(w, "no live match", 409)
			return
		}

		world := room.Map.World
		for _, spawn := range room.Map.Spawns {
			start := spawn.Pos
			for i := 0; i < 24; i++ {
				angle := float64(i) * math.Pi / 12
				end := start.Add(game.Vec{X: 4 * math.Cos(angle), Z: 4 * math.Sin(angle)})
				forward := end.Sub(start).Mul(.25)
				eye := game.Vec{Y: 1.62}
				if world.Ray(start.Add(eye), forward, 4.2) < 4.1 || world.Ray(end.Add(eye), forward.Mul(-1), 4.2) < 4.1 ||
					world.Ray(start.Add(game.Vec{Y: .8}), forward, 4.2) < 4.1 || world.Ray(end.Add(game.Vec{Y: 1}), game.Vec{Y: -1}, 1.25) > 1.10 {
					continue
				}
				nearbyGlass := false
				for _, pane := range world.Glass {
					near := func(p game.Vec) bool {
						if pane.Axis == 0 {
							return math.Abs(p.X-pane.Pos) < 6 && p.Z >= pane.A0-6 && p.Z <= pane.A1+6
						}
						return math.Abs(p.Z-pane.Pos) < 6 && p.X >= pane.A0-6 && p.X <= pane.A1+6
					}
					if near(start) || near(end) {
						nearbyGlass = true
						break
					}
				}
				if nearbyGlass {
					continue
				}
				for id, p := range room.Players {
					if p.Bot {
						p.Alive = false
						p.RespawnAt = 0
						continue
					}
					p.Input = game.Input{Seq: p.Ack}
					p.History = nil
					p.HP = 5000
					p.Alive = true
					p.ProtectedUntil = hub.Now + 10
					p.FireAt = 0
					p.ReloadAt = 0
					p.Weapon = a.Weapon
					p.Ammo[a.Weapon] = a.Ammo
					if id == a.Host || id == a.Guest {
						pos := start
						if id == a.Guest {
							pos = end
						}
						p.Motion = game.Motion{Pos: pos, Ground: true}
						p.ProtectedUntil = 0
					} else {
						p.Motion = game.Motion{Pos: start.Add(game.Vec{Y: 10 + float64(id)*3}), Ground: false}
					}
				}
				json.NewEncoder(w).Encode(map[string]any{"host": start, "guest": end})
				return
			}
		}
		http.Error(w, fmt.Sprintf("no line on %s", room.Map.ID), 409)
	})
	control := &http.Server{Addr: "127.0.0.1:18096", Handler: mux}
	go control.ListenAndServe()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	defer control.Close()
	log.Fatal(server.Run(ctx))
}
