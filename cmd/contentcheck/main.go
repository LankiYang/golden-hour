// Print the same authoritative public metadata as the game server, without
// starting transports or listening on any ports.
package main

import (
	"encoding/json"
	"flag"
	"log"
	"os"

	"github.com/LankiYang/golden-hour/internal/game"
)

func main() {
	field := flag.Bool("cordon-field", false, "include the release stadium")
	flag.Parse()
	var h *game.Hub
	var err error
	if *field {
		h, err = game.NewFieldHub(".")
	} else {
		h, err = game.NewBundledHub()
	}
	if err != nil {
		log.Fatal(err)
	}
	public := h.Catalog.Public()
	public["weapons"] = game.Weapons
	if err := json.NewEncoder(os.Stdout).Encode(public); err != nil {
		log.Fatal(err)
	}
}
