//go:build js && wasm

// Built by tools/build-solo.mjs with only simulation assets embedded.
package main

import (
	"embed"
	"encoding/json"
	"github.com/LankiYang/golden-hour/internal/game"
	"syscall/js"
	"time"
)

//go:embed maps docs .local/cordon/poses.json
var data embed.FS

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
	js.Global().Call("postMessage", a)
}
func (peer) Close(reason string) { peer{}.Send(game.Event{"type": "failed", "message": reason}) }

func main() {
	h, err := game.NewSoloHub(data, js.Global().Get("soloMap").String(), js.Global().Get("soloVersion").String())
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
