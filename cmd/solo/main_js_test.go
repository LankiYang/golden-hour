//go:build js && wasm

package main

import (
	"errors"
	"io/fs"
	"syscall/js"
	"testing"
)

func TestWorkerAssetsReadFile(t *testing.T) {
	array := js.Global().Get("Uint8Array")
	src := array.New(2)
	js.CopyBytesToJS(src, []byte("{}"))
	files := workerAssets{js.ValueOf(map[string]any{
		"maps/catalog.json": src, "empty": array.New(0), "wrong": "{}",
	})}
	data, err := files.ReadFile("maps/catalog.json")
	if err != nil || string(data) != "{}" {
		t.Fatalf("read %q: %v", data, err)
	}
	src.SetIndex(0, 0)
	if string(data) != "{}" {
		t.Fatal("read shared mutable worker memory")
	}
	for name, want := range map[string]error{"missing": fs.ErrNotExist, "empty": fs.ErrInvalid, "wrong": fs.ErrInvalid} {
		if _, err := files.ReadFile(name); !errors.Is(err, want) {
			t.Fatalf("reading %s: %v, want %v", name, err, want)
		}
	}
}

func TestLoadHubDropsMalformedWorkerData(t *testing.T) {
	g := js.Global()
	g.Set("soloFiles", js.Null())
	if _, err := loadHub(); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("malformed worker assets: %v", err)
	}
	if !g.Get("soloFiles").IsUndefined() {
		t.Fatal("failed startup retained worker assets")
	}
}
