//go:build js && wasm

// A single worker runs one map version supplied by the release catalog.
package main

import (
	"encoding/json"
	"io"
	"io/fs"
	"syscall/js"
	"time"

	"github.com/LankiYang/golden-hour/internal/game"
)

// Only copy assets requested by the same loaders used on the server.
type workerAssets struct{ js.Value }

func (files workerAssets) ReadFile(name string) ([]byte, error) {
	if files.Type() != js.TypeObject {
		return nil, &fs.PathError{Op: "read", Path: name, Err: fs.ErrInvalid}
	}
	src := files.Get(name)
	if src.IsUndefined() {
		return nil, &fs.PathError{Op: "read", Path: name, Err: fs.ErrNotExist}
	}
	if !src.InstanceOf(js.Global().Get("Uint8Array")) || src.Length() == 0 {
		return nil, &fs.PathError{Op: "read", Path: name, Err: fs.ErrInvalid}
	}
	data := make([]byte, src.Length())
	if js.CopyBytesToGo(data, src) != len(data) {
		return nil, &fs.PathError{Op: "read", Path: name, Err: io.ErrUnexpectedEOF}
	}
	return data, nil
}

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

func loadHub() (*game.Hub, error) {
	g := js.Global()
	defer g.Delete("soloFiles")
	return game.NewSoloHub(workerAssets{g.Get("soloFiles")}, g.Get("soloMap").String(), g.Get("soloVersion").String())
}

func main() {
	h, err := loadHub()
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
			var hello struct {
				game.Hello
				IndividualReload bool `json:"individualReload"`
				Classic          bool `json:"classic"`
			}
			if json.Unmarshal(raw, &hello) != nil || binding.ID != 0 {
				return nil
			}
			hello.Hello.ShellReload = hello.IndividualReload
			hello.Hello.Classic = hello.Classic
			binding, err = h.Join(hello.Hello, peer{})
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
	ready := game.Event{"type": "ready", "catalog": h.Catalog.Public(), "map": m}
	if h.ClassicAvailable() {
		ready["classic"] = true
	}
	peer{}.Send(ready)
	select {}
}
