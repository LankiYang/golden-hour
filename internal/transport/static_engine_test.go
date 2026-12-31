package transport

import (
	"bytes"
	"crypto/tls"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/LankiYang/golden-hour/internal/game"
)

// Construct a release from real source files. Do not move or hide anything
// in the checkout. Links keep the large, immutable scenes inexpensive.
func engineFixture(t *testing.T) (string, []string) {
	t.Helper()
	root := t.TempDir()
	maps, _, _, err := game.LoadBundledMaps()
	if err != nil {
		t.Fatal(err)
	}
	names, err := engineFiles(maps, false)
	if err != nil {
		t.Fatal(err)
	}
	names = append(names, "assets/maps/catalog.json", "assets/training/solo.bin", "assets/training/GO-LICENSE.txt", "assets/training/wasm_exec.js")
	for _, m := range maps {
		for _, file := range []string{"world.json", "gameplay.json", "manifest.json", "LICENSE.txt", "scene.glb", "build.json"} {
			names = append(names, "assets/maps/"+m.ID+"/"+m.Version+"/"+file)
		}
	}
	for _, name := range names {
		source, dest := filepath.Join("../..", name), filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(dest), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.Link(source, dest); err != nil {
			if errors.Is(err, fs.ErrExist) {
				t.Fatal("duplicate fixture path", name)
			}
			// Some build environments put test directories on another volume.
			b, err := os.ReadFile(source)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(dest, b, 0644); err != nil {
				t.Fatal(err)
			}
		}
	}
	return root, names
}

func TestEngineOnlyServerWithoutLegacyInputs(t *testing.T) {
	root, names := engineFixture(t)
	legacy := []string{"dist/game.js", "assets/operators.bin", "assets/hotel-wood-color.webp", "assets/hotel-wood-surface.webp",
		"client/entry.js", "client/legacy-play.js", "client/bootstrap.js", "client/native-runtime.js", "client/audio-bake-worker.js"}
	for _, name := range legacy {
		if _, err := os.Stat(filepath.Join(root, name)); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("fixture unexpectedly includes %s", name)
		}
	}
	if _, err := loadStatic(root, nil, false, false); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("the default loader must still require the legacy runtime", err)
	}
	private := []string{"client/private.js", "client/stale.css", "client/maps/previews/unlisted.webp"}
	for _, name := range private {
		if err := os.WriteFile(filepath.Join(root, name), []byte("private"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	hub, err := game.NewBundledHub()
	if err != nil {
		t.Fatal(err)
	}
	// Exercise the production constructor with no listeners. Development TLS
	// alone must not grant guest access when the UID policy is enabled.
	hub.RequireUID = true
	server := New(hub, Config{Root: root, EngineOnly: true, Dev: true, RequireUID: true, TLS: &tls.Config{}})
	t.Cleanup(server.closeSockets)
	request := func(method, path string) *httptest.ResponseRecorder {
		r := httptest.NewRecorder()
		server.TCP.Handler.ServeHTTP(r, httptest.NewRequest(method, path, nil))
		return r
	}
	page := request(http.MethodGet, "/?runtime=legacy")
	html := page.Body.String()
	match := regexp.MustCompile(`src="(/assets/[a-f0-9]{24}/)client/boot-engine\.js"`).FindStringSubmatch(html)
	if page.Code != http.StatusOK || len(match) != 2 || !strings.Contains(html, `data-runtime="engine"`) ||
		strings.Contains(html, "entry.js") || strings.Contains(html, "data-api-origin") || strings.Contains(html, "data-local-dev") || strings.Contains(html, "__GH_BUNDLE_VERSION__") {
		t.Fatal("invalid engine-only entry", page.Code)
	}
	if page.Header().Get("Cache-Control") != "no-cache" || page.Header().Get("X-Content-Type-Options") != "nosniff" || page.Header().Get("Referrer-Policy") != "same-origin" {
		t.Fatal("missing normal page response policy", page.Header())
	}
	for _, name := range names {
		response := request(http.MethodHead, match[1]+name)
		if response.Code != 200 || response.Header().Get("ETag") == "" || !strings.HasSuffix(name, ".html") && !strings.Contains(response.Header().Get("Cache-Control"), "immutable") {
			t.Fatalf("missing or uncached public file %s: %d", name, response.Code)
		}
	}
	for _, name := range append(legacy, private...) {
		for _, prefix := range []string{"/", match[1]} {
			if got := request(http.MethodGet, prefix+name); got.Code != 404 {
				t.Errorf("exposed %s: %d", prefix+name, got.Code)
			}
		}
	}
	pack := request(http.MethodGet, match[1]+"assets/startup-pack.bin").Body.Bytes()
	n := binary.LittleEndian.Uint32(pack[4:])
	var header map[string]json.RawMessage
	if err := json.Unmarshal(pack[8:8+n], &header); err != nil || len(header) != 5 || header["arms"] == nil || header["camos"] == nil || header["operators"] != nil {
		t.Fatal("legacy geometry in standalone pack", err)
	}
	repacked, source, err := engineStartupPack(pack)
	if err != nil || !bytes.Equal(pack, repacked) || !strings.Contains(html, `data-bundle="`+source+`"`) {
		t.Fatal("unstable standalone art or mismatched HTML", err)
	}
	for _, name := range []string{"assets/armoury.json", "assets/grips.json"} {
		var data struct{ Source string }
		if err := json.Unmarshal(request(http.MethodGet, match[1]+name).Body.Bytes(), &data); err != nil || data.Source != source {
			t.Fatal("wrong art source", name, err)
		}
	}
	const name = "assets/armoury.json"
	full, err := os.ReadFile(filepath.Join(root, name))
	if err != nil {
		t.Fatal(err)
	}
	response := request(http.MethodGet, match[1]+name)
	slim := response.Body.Bytes()
	t.Logf("armoury: %d -> %d bytes, ETag %s", len(full), len(slim), response.Header().Get("ETag"))
	var want, got map[string]any
	if json.Unmarshal(full, &want) != nil || json.Unmarshal(slim, &got) != nil || len(slim) >= len(full) {
		t.Fatal("expected a smaller, valid engine armoury")
	}
	flat := []any{}
	for _, row := range want["flat"].([]any) {
		if !strings.Contains(row.([]any)[0].(string), "|") {
			flat = append(flat, row)
		}
	}
	want["flat"], want["cards"] = flat, []any{}
	if !reflect.DeepEqual(got, want) {
		t.Fatal("engine armoury changed retained icons, shaded cards, swatches or metadata")
	}
	if again, err := engineArmoury(slim, source); err != nil || !bytes.Equal(again, slim) {
		t.Fatal("engine armoury changed when repacked", err)
	}
}

func TestDualClientPreservesArmoury(t *testing.T) {
	const name = "assets/armoury.json"
	full, err := os.ReadFile(filepath.Join("../..", name))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(testAssets(t, false).assets[name].data, full) {
		t.Fatal("dual-entry client must keep build keys and cards")
	}
}

func TestEngineArmouryValidation(t *testing.T) {
	const image = "data:image/png;base64,AA=="
	source := strings.Repeat("a", 64)
	icon := map[string]any{"sil": image, "line": image, "aspect": 1}
	shaded := map[string]string{"frag": image}
	flat := []any{[]any{"frag", icon}}
	for _, weapon := range game.Weapons {
		flat = append(flat, []any{weapon.ID, icon})
		shaded[weapon.ID] = image
	}
	flat = flat[:len(flat):len(flat)] // Each appended test row owns its storage.
	pack := map[string]any{"schema": 1, "source": source, "flat": flat, "cards": []any{}, "swatches": []any{}, "shaded": shaded}
	encode := func() []byte {
		data, err := json.Marshal(pack)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	if _, err := engineArmoury(encode(), source); err != nil {
		t.Fatal(err)
	}
	if _, err := engineArmoury(encode()[:50], source); err == nil {
		t.Fatal("accepted truncated armoury")
	}
	for _, bad := range []struct {
		key   string
		value any
	}{
		{"schema", 2}, {"source", strings.Repeat("b", 64)}, {"flat", nil},
		{"cards", struct{}{}}, {"swatches", nil}, {"shaded", map[string]string{}},
		{"flat", flat[1:]}, {"flat", flat[:len(flat)-1]}, {"flat", append(flat, flat[0])},
		{"flat", append(flat, []any{"alias|build", nil})}, {"flat", append(flat, []any{7, icon})},
		{"flat", append(flat, []any{"short"})}, {"flat", append(flat, []any{"extra", map[string]any{"sil": image, "line": image, "aspect": "wide"}})},
		{"cards", [][]any{{"alias", nil}}}, {"swatches", [][]any{{"dune", ""}}},
	} {
		original := pack[bad.key]
		pack[bad.key] = bad.value
		if _, err := engineArmoury(encode(), source); err == nil {
			t.Errorf("accepted malformed armoury %s", bad.key)
		}
		pack[bad.key] = original
	}
}

func TestEngineClientAllowlistAndValidation(t *testing.T) {
	root, _ := engineFixture(t)
	// A mixed deployment still must not read legacy modules, even when they
	// exist. A directory at the old bundle path would fail a file read.
	if err := os.MkdirAll(filepath.Join(root, "dist/game.js"), 0755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"assets/operators.bin", "client/bootstrap.js", "client/entry.js"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte("legacy"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	assets, err := loadStatic(root, nil, true, true)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"client/bootstrap.js", "assets/operators.bin", "client/entry.js"} {
		if _, ok := assets.assets[name]; ok {
			t.Fatal("mixed deployment exposed", name)
		}
	}
	if !bytes.Contains(assets.assets["index.html"].data, []byte(`data-local-dev="1"`)) {
		t.Fatal("local playtest lost its development flag")
	}
	const playerURL = "https://example.test/player"
	server := newServer(game.NewHub(nil), Config{EngineOnly: true, PlayerURL: playerURL, TLS: &tls.Config{}}, assets)
	t.Cleanup(server.closeSockets)
	out := httptest.NewRecorder()
	server.TCP.Handler.ServeHTTP(out, httptest.NewRequest(http.MethodGet, "/", nil))
	if out.Code != http.StatusTemporaryRedirect || out.Header().Get("Location") != playerURL || out.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("engine option bypassed page redirect")
	}
	if _, _, err := engineStartupPack(assets.assets["assets/startup-pack.bin"].data[:100]); err == nil {
		t.Fatal("truncated startup pack accepted")
	}
	// Unlink the fixture's read-only copy before creating a stale file.
	grips := filepath.Join(root, "assets/grips.json")
	if err := os.Remove(grips); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(grips, []byte(`{"source":"stale"}`), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := loadEngineClient(root, map[string][]byte{}, nil, false); err == nil || !strings.Contains(err.Error(), "source mismatch") {
		t.Fatal("mixed art sources accepted", err)
	}
}
