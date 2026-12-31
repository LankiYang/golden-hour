package transport

import (
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/LankiYang/golden-hour/assets"
	"github.com/LankiYang/golden-hour/internal/game"
)

// These tests all serve the same bundled maps. Validate and compress the
// actual assets once per HTML variant, while each server owns its own hub,
// routes and transports. Custom asset roots or catalogs must use New.
var bundledAssets = map[bool]func() (*staticFiles, error){
	false: sync.OnceValues(func() (*staticFiles, error) { return loadStatic("../..", nil, false, false) }),
	true:  sync.OnceValues(func() (*staticFiles, error) { return loadStatic("../..", nil, true, false) }),
}

func testAssets(t *testing.T, dev bool) *staticFiles {
	t.Helper()
	assets, err := bundledAssets[dev]()
	if err != nil {
		t.Fatal(err)
	}
	return assets
}

func bundledServer(t *testing.T, hub *game.Hub, c Config) *Server {
	t.Helper()
	return newServer(hub, c, testAssets(t, c.Dev && !c.RequireUID))
}

func TestVersionedAssetCachingAndCompression(t *testing.T) {
	assets := testAssets(t, false)
	get := func(url, encoding, etag string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", url, nil)
		req.Header.Set("Accept-Encoding", encoding)
		req.Header.Set("If-None-Match", etag)
		out := httptest.NewRecorder()
		assets.ServeHTTP(out, req)
		return out
	}
	page := get("/", "", "")
	if page.Code != 200 || page.Header().Get("Cache-Control") != "no-cache" || !strings.Contains(page.Body.String(), "/assets/"+assets.version+"/client/entry.js") || strings.Contains(page.Body.String(), "__GH_BUNDLE_VERSION__") || strings.Contains(page.Body.String(), "data-local-dev") {
		t.Fatal("HTML version injection failed", page.Code)
	}
	if strings.Contains(page.Body.String(), "dist/game.js") || strings.Contains(page.Body.String(), "client/bootstrap.js") {
		t.Fatal("HTML must not request the legacy runtime before the entry selects it")
	}
	for _, name := range []string{"entry.js", "boot-engine.js", "shell-runtime.js", "bootstrap.js", "legacy-play.js"} {
		if get("/assets/"+assets.version+"/client/"+name, "", "").Code != http.StatusOK {
			t.Fatal("missing versioned runtime resource", name)
		}
	}
	training := get("/training.html", "", "")
	if training.Code != 200 || !strings.Contains(training.Body.String(), "/assets/"+assets.version+"/client/training.js") ||
		strings.Contains(training.Body.String(), "dist/game.js") || strings.Contains(training.Body.String(), "bootstrap.js") {
		t.Fatal("independent training must use its own versioned entry")
	}
	viewer := get("/renderer.html", "", "")
	prefix := "/assets/" + assets.version + "/client/"
	if viewer.Code != 200 || viewer.Header().Get("Cache-Control") != "no-cache" ||
		strings.Contains(viewer.Body.String(), "/dist/game.js") || strings.Contains(viewer.Body.String(), "bootstrap.js") ||
		strings.Contains(page.Body.String(), "three-module-180.js") {
		t.Fatal("renderer entry points must be separate")
	}
	for _, name := range []string{"renderer.js", "renderer.css", "vendor/three-module-180.js", "vendor/three-core-180.js"} {
		if !strings.Contains(viewer.Body.String(), prefix+name) || get(prefix+name, "", "").Code != 200 {
			t.Fatal("missing versioned renderer resource", name)
		}
	}
	devAssets := testAssets(t, true)
	devOut := httptest.NewRecorder()
	devAssets.ServeHTTP(devOut, httptest.NewRequest("GET", "/", nil))
	if !strings.Contains(devOut.Body.String(), `data-local-dev="1"`) {
		t.Fatal("expected local dev server HTML to expose data-local-dev=1")
	}
	url := "/assets/" + assets.version + "/dist/game.js"
	compressed := get(url, "gzip", "")
	if compressed.Code != 200 || compressed.Header().Get("Content-Encoding") != "gzip" || !strings.Contains(compressed.Header().Get("Cache-Control"), "immutable") {
		t.Fatal("asset not cached/compressed", compressed.Header())
	}
	reader, err := gzip.NewReader(compressed.Body)
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(reader)
	reader.Close()
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != string(assets.assets["dist/game.js"].data) {
		t.Fatal("gzip altered content")
	}
	if compressed.Body.Len() >= len(data)/2 {
		t.Fatal("bundle compression ineffective")
	}
	cached := get(url, "gzip", compressed.Header().Get("ETag"))
	if cached.Code != http.StatusNotModified || cached.Body.Len() != 0 {
		t.Fatal("conditional cache miss", cached.Code)
	}
	plain := get(url, "gzip;q=0", "")
	if plain.Header().Get("Content-Encoding") != "" || plain.Body.Len() != len(data) || plain.Header().Get("ETag") == compressed.Header().Get("ETag") {
		t.Fatal("representation negotiation failed")
	}
	for _, url := range []string{"/assets/old/dist/game.js", "/client/net.test.js", "/.git/config", "/.local/dev-key.pem", "/internal/game/maps/hotel.json", "/assets/" + assets.version + "/cmd/server/main.go"} {
		if response := get(url, "", ""); response.Code != 404 {
			t.Fatalf("exposed %s: %d", url, response.Code)
		}
	}
	unversioned := get("/client/net.js", "", "")
	if unversioned.Code != 200 || unversioned.Header().Get("Cache-Control") != "no-cache" {
		t.Fatal("mutable URL must revalidate")
	}
	for _, name := range []string{"operators.bin", "grips.json"} {
		asset := get("/assets/"+assets.version+"/assets/"+name, "gzip", "")
		if asset.Code != 200 || asset.Header().Get("Content-Encoding") != "gzip" || !strings.Contains(asset.Header().Get("Cache-Control"), "immutable") {
			t.Fatalf("startup asset not cached/compressed: %s: %v", name, asset.Header())
		}
	}
	for _, name := range []string{"hotel-wood-color.webp", "hotel-wood-surface.webp", "lobby-apron.webp"} {
		asset := get("/assets/"+assets.version+"/assets/"+name, "", "")
		if asset.Code != 200 || asset.Header().Get("Content-Type") != "image/webp" || !strings.Contains(asset.Header().Get("Cache-Control"), "immutable") {
			t.Fatalf("texture not served as an immutable image: %s: %v", name, asset.Header())
		}
	}
	for _, name := range []string{"hotel-operator.glb", "hotel-carbine.glb", "m200.glb", "rpk.glb", "acr.glb", "vector.glb", "scar.glb", "mk14.glb"} {
		asset := get("/assets/"+assets.version+"/assets/models/"+name, "", "")
		if asset.Code != 200 || !strings.HasPrefix(asset.Body.String(), "glTF") || !strings.Contains(asset.Header().Get("Cache-Control"), "immutable") {
			t.Fatalf("missing versioned game model %s: %d", name, asset.Code)
		}
	}
	if asset := get("/assets/"+assets.version+"/assets/models/private.glb", "", ""); asset.Code != 404 {
		t.Fatalf("unexpected model is public: %d", asset.Code)
	}
	var registry struct {
		Maps     []struct{ ID, Version string }
		Training map[string]json.RawMessage
	}
	if err := json.Unmarshal(get("/assets/maps/catalog.json", "", "").Body.Bytes(), &registry); err != nil {
		t.Fatal(err)
	}
	if registry.Training["arena"] == nil || registry.Training["survival"] != nil {
		t.Fatal("default browser catalog must expose team training without the stadium")
	}
	mapResources := []string{
		"client/vendor/gltf-loader.js", "client/vendor/three-core.js", "client/vendor/meshopt-decoder.js", "client/vendor/meshopt-LICENSE.txt",
		"assets/training/solo.bin", "assets/training/wasm_exec.js", "assets/training/GO-LICENSE.txt", "client/solo-worker.js",
	}
	for _, ref := range registry.Maps {
		for _, file := range []string{"manifest.json", "world.json", "gameplay.json", "scene.glb", "LICENSE.txt"} {
			mapResources = append(mapResources, "assets/maps/"+ref.ID+"/"+ref.Version+"/"+file)
		}
	}
	for _, name := range mapResources {
		asset := get("/assets/"+assets.version+"/"+name, "gzip", "")
		if asset.Code != 200 || !strings.Contains(asset.Header().Get("Cache-Control"), "immutable") {
			t.Fatalf("missing versioned map resource %s: %d", name, asset.Code)
		}
	}
	for _, name := range []string{"/tools/map-source/sublevel-07.js", "/assets/maps/sublevel-07/3/props.glb", "/assets/maps/sublevel-07/2/scene.glb"} {
		if get(name, "", "").Code != 404 {
			t.Fatalf("exposed authoring asset %s", name)
		}
	}
}

func TestSoloStaticCatalog(t *testing.T) {
	base, err := assets.Maps.ReadFile("maps/catalog.json")
	if err != nil {
		t.Fatal(err)
	}
	const name = "assets/maps/catalog.json"
	for _, field := range []bool{false, true} {
		files := map[string][]byte{name: base}
		var release struct {
			Maps []struct{ ID, Version string }
		}
		if err := json.Unmarshal(base, &release); err != nil {
			t.Fatal(err)
		}
		for _, ref := range release.Maps {
			file := "maps/" + ref.ID + "/" + ref.Version + "/manifest.json"
			files["assets/"+file], err = assets.Maps.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
		}
		if field {
			files["assets/maps/cordon-field/1/manifest.json"], err = os.ReadFile("../../content/cordon-field/1/manifest.json")
			if err != nil {
				t.Fatal(err)
			}
		}
		if err := loadSoloStatic("../..", files, field); err != nil {
			t.Fatal(err)
		}
		var registry struct {
			Maps      []struct{ ID string }
			Manifests map[string]struct{ ID string }
			Training  map[string]struct {
				Maps  []string
				Modes []struct {
					ID     string
					Native bool
				}
			}
		}
		if err := json.Unmarshal(files[name], &registry); err != nil {
			t.Fatal(err)
		}
		for _, ref := range registry.Maps {
			if registry.Manifests[ref.ID].ID != ref.ID {
				t.Fatalf("missing training metadata for %s", ref.ID)
			}
		}
		arena := registry.Training["arena"]
		if !slices.Equal(arena.Maps, []string{"killhouse", "rust", "crash", "favela"}) ||
			len(arena.Modes) != 1 || arena.Modes[0].ID != "tdm" || arena.Modes[0].Native {
			t.Fatalf("field=%v: expected solo team simulation, got %+v", field, arena)
		}
		_, survival := registry.Training["survival"]
		if (len(files["assets/training/field.bin"]) > 0) != field {
			t.Fatalf("field=%v: inconsistent stadium data", field)
		}
		if survival != field || slices.ContainsFunc(registry.Maps, func(m struct{ ID string }) bool {
			return m.ID == "cordon-field"
		}) != field {
			t.Fatalf("field=%v: inconsistent cooperative playlist", field)
		}
	}
}

func TestGzipNegotiation(t *testing.T) {
	for _, test := range []struct {
		value string
		want  bool
	}{{"gzip, deflate, br", true}, {"gzip;q=0", false}, {"br", false}, {"gzip;q=0.0, br", false}, {"gzip;q=0.5", true}, {"gzip;q=invalid", false}} {
		if got := acceptsGzip(test.value); got != test.want {
			t.Errorf("%q: %v", test.value, got)
		}
	}
}
