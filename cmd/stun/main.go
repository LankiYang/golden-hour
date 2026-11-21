// Command stun provides UDP address discovery for the game's WebRTC clients.
package main

import (
	"encoding/binary"
	"flag"
	"log"
	"net"
	"time"

	"github.com/pion/stun/v4"
)

const (
	maxPacket = 512
	rate      = 200
	burst     = 400
)

func main() {
	address := flag.String("addr", ":443", "UDP address for STUN binding requests")
	flag.Parse()
	conn, err := net.ListenPacket("udp4", *address)
	if err != nil {
		log.Fatal(err)
	}
	defer conn.Close()
	log.Printf("STUN listening on %s", conn.LocalAddr())

	var packet [maxPacket + 1]byte
	budget, last := float64(burst), time.Now()
	for {
		n, source, err := conn.ReadFrom(packet[:])
		if err != nil {
			log.Fatal(err)
		}
		// Only reply to complete STUN binding requests. Bound total egress
		// without keeping a table that grows with the number of clients.
		data := packet[:n]
		if n < 20 || n > maxPacket || !stun.IsMessage(data) ||
			int(binary.BigEndian.Uint16(data[2:4])) != n-20 {
			continue
		}
		now := time.Now()
		budget = min(burst, budget+now.Sub(last).Seconds()*rate)
		last = now
		if budget < 1 {
			continue
		}
		budget--
		var request stun.Message
		if stun.Decode(data, &request) != nil || request.Type != stun.BindingRequest {
			continue
		}
		if request.Contains(stun.AttrFingerprint) && stun.Fingerprint.Check(&request) != nil {
			continue
		}
		peer := source.(*net.UDPAddr)
		response, err := stun.Build(stun.BindingSuccess, stun.NewTransactionIDSetter(request.TransactionID),
			&stun.XORMappedAddress{IP: peer.IP, Port: peer.Port}, stun.Fingerprint)
		if err == nil {
			_, _ = conn.WriteTo(response.Raw, source)
		}
	}
}
