//go:build js && wasm

// Built by tools/build-solo.mjs with only simulation assets embedded.
package main

import (
	"embed"
	"encoding/json"
	"io/fs"
	"syscall/js"
	"time"

	"github.com/LankiYang/golden-hour/assets"
	"github.com/LankiYang/golden-hour/internal/game"
)

//go:embed maps docs .local/cordon/poses.json
var fieldData embed.FS

type peer struct{}

func (peer) Send(e game.Event) bool {
	b, err := json.Marshal(e)
	if err != nil {
		return false
	}
	js.Global().Call("postMessage", string(b))
	return true
}
func (peer) Snapshot(b []byte) {
	a := js.Global().Get("Uint8Array").New(len(b))
	js.CopyBytesToJS(a, b)
	// The JS array is owned by this snapshot alone. Transfer its storage.
	js.Global().Call("postMessage", a, []any{a.Get("buffer")})
}
func (peer) Close(reason string) { peer{}.Send(game.Event{"type": "failed", "message": reason}) }

func main() {
	// Use the exact same versioned map registry and data embedded in the server.
	// Only the optional cooperative field has its own asset source.
	id := js.Global().Get("soloMap").String()
	var files fs.FS = assets.Maps
	if id == "cordon-field" {
		files = fieldData
	}
	h, err := game.NewSoloHub(files, id, js.Global().Get("soloVersion").String())
	if err != nil {
		peer{}.Close(err.Error())
		return
	}
	var binding game.Binding
	js.Global().Set("soloStep", js.FuncOf(func(_ js.Value, args []js.Value) any {
		if binding.ID != 0 {
			h.Tick(h.Started.Add(time.Duration(h.TickID+1) * time.Second / game.TickRate))
		}
		return nil
	}))
	// High-frequency local controls cross the WASM boundary as numbers.
	js.Global().Set("soloInput", js.FuncOf(func(_ js.Value, args []js.Value) any {
		h.ApplyInput(binding, game.Input{
			Type: "input", Seq: uint32(args[0].Float()),
			Forward: args[1].Float(), Right: args[2].Float(),
			Yaw: args[3].Float(), Pitch: args[4].Float(), Buttons: uint8(args[5].Int()),
		})
		return nil
	}))
	js.Global().Set("soloCommand", js.FuncOf(func(_ js.Value, args []js.Value) any {
		raw := []byte(args[1].String())
		switch args[0].String() {
		case "join":
			var hello game.Hello
			if json.Unmarshal(raw, &hello) != nil || binding.ID != 0 {
				return nil
			}
			binding, err = h.Join(hello, peer{})
			if err != nil {
				peer{}.Close(err.Error())
			}
		case "input":
			var input game.Input
			if json.Unmarshal(raw, &input) == nil {
				input.Type = "input"
				h.ApplyInput(binding, input)
			}
		case "command":
			var cmd game.Command
			if json.Unmarshal(raw, &cmd) == nil {
				h.Handle(binding, cmd)
			}
		}
		return nil
	}))
	m, _ := h.Catalog.PublicMap(h.Catalog.DefaultMap)
	peer{}.Send(game.Event{"type": "ready", "catalog": h.Catalog.Public(), "map": m})
	select {}
}
