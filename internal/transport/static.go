package transport

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/LankiYang/golden-hour/assets"
	"github.com/LankiYang/golden-hour/internal/game"
)

type staticAsset struct {
	data, zipped []byte
	etag, kind   string
}
type staticFiles struct {
	assets          map[string]staticAsset
	version, bundle string
}

// Keep the original dual-entry release and its fallback unchanged.
func loadDualClient(root string, files map[string][]byte) error {
	for _, name := range []string{"index.html", "renderer.html", "training.html", "i18n-zh.js", "dist/game.js"} {
		data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
		if err != nil {
			return err
		}
		files[name] = data
	}
	err := filepath.WalkDir(filepath.Join(root, "client"), func(file string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		name := entry.Name()
		preview := filepath.Dir(file) == filepath.Join(root, "client", "maps", "previews") && filepath.Ext(name) == ".webp"
		if strings.HasSuffix(name, ".test.js") || !(strings.HasSuffix(name, ".js") || strings.HasSuffix(name, ".css") || preview) {
			return nil
		}
		rel, err := filepath.Rel(root, file)
		if err != nil {
			return err
		}
		data, err := os.ReadFile(file)
		if err == nil {
			files[filepath.ToSlash(rel)] = data
		}
		return err
	})
	if err != nil {
		return err
	}
	publicAssets := []string{
		"models/hotel-operator.glb", "first-light.mp3", "armoury.json", "operators.bin", "grips.json", "startup-pack.bin", "hotel-wood-color.webp", "hotel-wood-surface.webp", "lobby-apron.webp",
	}
	for _, model := range game.WeaponModelFiles() {
		publicAssets = append(publicAssets, "models/"+model)
	}
	for _, name := range publicAssets {
		if data, err := os.ReadFile(filepath.Join(root, "assets", filepath.FromSlash(name))); err == nil {
			files["assets/"+name] = data
		}
	}
	for _, name := range []string{"LICENSE.txt", "meshopt-LICENSE.txt"} {
		if data, err := os.ReadFile(filepath.Join(root, "client/vendor", name)); err == nil {
			files["client/vendor/"+name] = data
		}
	}
	return nil
}

// Only public runtime files enter this map. Read/compress once at startup,
// never on a simulation tick or an asset request. Tests and sources stay private.
func loadStatic(root string, catalog *game.Catalog, localDev, engineOnly bool) (*staticFiles, error) {
	files := map[string][]byte{}
	maps, _, _, err := game.LoadBundledMaps()
	if err != nil {
		return nil, err
	}
	_, field := catalog.Map("cordon-field")
	var bundle string
	if engineOnly {
		bundle, err = loadEngineClient(root, files, maps, field)
		if err != nil {
			return nil, err
		}
	} else {
		if err := loadDualClient(root, files); err != nil {
			return nil, err
		}
		bundle = fmt.Sprintf("%x", sha256.Sum256(files["dist/game.js"]))
	}
	// Compare disk metadata with the authoritative data embedded in this binary.
	// Refuse a mixed client/server deployment instead of advertising a wrong map.
	err = fs.WalkDir(assets.Maps, "maps", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		if engineOnly && name != "maps/catalog.json" {
			// A source checkout may also embed older, retired map versions.
			current := false
			for _, m := range maps {
				if strings.HasPrefix(name, "maps/"+m.ID+"/"+m.Version+"/") {
					current = true
					break
				}
			}
			if !current {
				return nil
			}
		}
		expected, err := assets.Maps.ReadFile(name)
		if err != nil {
			return err
		}
		data, err := os.ReadFile(filepath.Join(root, "assets", filepath.FromSlash(name)))
		if err != nil {
			return err
		}
		if !bytes.Equal(data, expected) {
			return fmt.Errorf("map metadata does not match server binary: %s", name)
		}
		files["assets/"+name] = data
		return nil
	})
	if err != nil {
		return nil, err
	}
	for _, definition := range maps {
		if definition.SceneAsset == "" {
			continue
		}
		data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(definition.SceneAsset)))
		if err != nil {
			return nil, err
		}
		if len(data) != definition.SceneBytes || fmt.Sprintf("%x", sha256.Sum256(data)) != definition.SceneSHA256 {
			return nil, fmt.Errorf("map scene does not match server binary: %s", definition.SceneAsset)
		}
		files[definition.SceneAsset] = data
		for _, name := range []string{"LICENSE.txt", "build.json"} {
			file := path.Join(path.Dir(definition.SceneAsset), name)
			data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(file)))
			if err != nil {
				return nil, err
			}
			files[file] = data
		}
	}
	if dust, ok := catalog.Map("dust2"); ok {
		source := game.LocalDustRoot(root)
		data, err := os.ReadFile(filepath.Join(source, filepath.FromSlash(dust.SceneAsset)))
		if err != nil {
			return nil, err
		}
		if len(data) != dust.SceneBytes || fmt.Sprintf("%x", sha256.Sum256(data)) != dust.SceneSHA256 {
			return nil, fmt.Errorf("local Dust scene hash mismatch")
		}
		files[dust.SceneAsset] = data
		const preview = "client/maps/previews/dust2.webp"
		files[preview], err = os.ReadFile(filepath.Join(source, preview))
		if err != nil {
			return nil, err
		}
	}
	for _, id := range []string{"grayharbor", "cordon-field", "cordon-halsey"} {
		definition, ok := catalog.Map(id)
		if !ok {
			continue
		}
		if err := loadCoopStatic(root, files, definition); err != nil {
			return nil, err
		}
	}
	if err := loadSoloStatic(root, files, field); err != nil {
		return nil, err
	}
	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	sort.Strings(names)
	hash := sha256.New()
	for _, name := range names {
		fmt.Fprintf(hash, "%s\x00%d\x00", name, len(files[name]))
		hash.Write(files[name])
	}
	s := &staticFiles{assets: make(map[string]staticAsset), version: fmt.Sprintf("%x", hash.Sum(nil)[:12]), bundle: bundle}
	html := strings.ReplaceAll(string(files["index.html"]), "__GH_BUNDLE_VERSION__", s.bundle)
	if localDev {
		html = strings.Replace(html, `data-bundle="`+s.bundle+`"`, `data-bundle="`+s.bundle+`" data-local-dev="1"`, 1)
	}
	for _, prefix := range []string{"./client/", "./i18n-zh.js", "./dist/game.js", "./assets/maps/catalog.json"} {
		html = strings.ReplaceAll(html, prefix, "/assets/"+s.version+"/"+strings.TrimPrefix(prefix, "./"))
	}
	files["index.html"] = []byte(html)
	for _, page := range []string{"renderer.html", "training.html"} {
		files[page] = bytes.ReplaceAll(files[page], []byte("./client/"), []byte("/assets/"+s.version+"/client/"))
	}
	for _, name := range names {
		data := files[name]
		var compressed bytes.Buffer
		writer, _ := gzip.NewWriterLevel(&compressed, gzip.DefaultCompression)
		writer.Write(data)
		writer.Close()
		kind := mime.TypeByExtension(path.Ext(name))
		if kind == "" {
			kind = "application/octet-stream"
		}
		asset := staticAsset{data: data, etag: fmt.Sprintf(`"%x"`, sha256.Sum256(data)), kind: kind}
		if compressed.Len() < len(data) {
			asset.zipped = compressed.Bytes()
		}
		s.assets[name] = asset
	}
	return s, nil
}
func acceptsGzip(value string) bool {
	for _, item := range strings.Split(value, ",") {
		fields := strings.Split(strings.TrimSpace(item), ";")
		if fields[0] != "gzip" {
			continue
		}
		allowed := true
		for _, field := range fields[1:] {
			field = strings.TrimSpace(field)
			if strings.HasPrefix(field, "q=") {
				var q float64
				if _, err := fmt.Sscanf(field, "q=%f", &q); err != nil || q <= 0 {
					allowed = false
				}
			}
		}
		if allowed {
			return true
		}
	}
	return false
}
func (s *staticFiles) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/")
	immutable := false
	if strings.HasPrefix(name, "assets/"+s.version+"/") {
		name = strings.TrimPrefix(name, "assets/"+s.version+"/")
		immutable = true
	}
	if name == "" {
		name = "index.html"
	}
	asset, ok := s.assets[name]
	if !ok {
		http.NotFound(w, r)
		return
	}
	if r.Method != "GET" && r.Method != "HEAD" {
		w.Header().Set("Allow", "GET, HEAD")
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", asset.kind)
	w.Header().Set("Vary", "Accept-Encoding")
	if immutable && !strings.HasSuffix(name, ".html") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	data, etag := asset.data, asset.etag
	if len(asset.zipped) > 0 && acceptsGzip(r.Header.Get("Accept-Encoding")) {
		data = asset.zipped
		etag = strings.TrimSuffix(etag, `"`) + `-gzip"`
		w.Header().Set("Content-Encoding", "gzip")
	}
	w.Header().Set("ETag", etag)
	http.ServeContent(w, r, path.Base(name), time.Time{}, bytes.NewReader(data))
}

// Solo team modes use the same simulation as live rooms, even without the
// optional cooperative assets. Only the browser catalog gets the playlists.
func loadSoloStatic(root string, files map[string][]byte, field bool) error {
	names := []string{"assets/training/solo.bin", "assets/training/wasm_exec.js", "assets/training/GO-LICENSE.txt"}
	if field {
		names = append(names, "assets/training/field.bin")
	}
	for _, name := range names {
		data, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			return err
		}
		if len(data) == 0 {
			return fmt.Errorf("empty training asset: %s", name)
		}
		files[name] = data
	}
	const name = "assets/maps/catalog.json"
	var registry map[string]json.RawMessage
	if err := json.Unmarshal(files[name], &registry); err != nil {
		return err
	}
	var solo struct {
		Field    json.RawMessage
		Profiles map[string]json.RawMessage
	}
	if err := json.Unmarshal(assets.SoloCatalog, &solo); err != nil {
		return err
	}
	if field {
		var maps []json.RawMessage
		if err := json.Unmarshal(registry["maps"], &maps); err != nil {
			return err
		}
		registry["maps"], _ = json.Marshal(append(maps, solo.Field))
	} else {
		for key, data := range solo.Profiles {
			var profile struct{ Cooperative bool }
			if err := json.Unmarshal(data, &profile); err != nil {
				return err
			}
			if profile.Cooperative {
				delete(solo.Profiles, key)
			}
		}
	}
	// The picker reads one immutable release index. Only the selected map's
	// world and gameplay are requested when its simulation starts.
	var refs []struct{ ID, Version string }
	if err := json.Unmarshal(registry["maps"], &refs); err != nil {
		return err
	}
	manifests := make(map[string]json.RawMessage, len(refs))
	for _, ref := range refs {
		file := path.Join("assets/maps", ref.ID, ref.Version, "manifest.json")
		if !json.Valid(files[file]) {
			return fmt.Errorf("missing or invalid training manifest: %s", file)
		}
		manifests[ref.ID] = files[file]
	}
	registry["manifests"], _ = json.Marshal(manifests)
	registry["training"], _ = json.Marshal(solo.Profiles)
	files[name], _ = json.Marshal(registry)
	return nil
}

func loadCoopStatic(root string, files map[string][]byte, definition game.MapDefinition) error {
	prefix := path.Dir(definition.SceneAsset) + "/"
	bundle := "grayharbor"
	if strings.HasPrefix(definition.ID, "cordon-") {
		bundle = "cordon"
	}
	source := filepath.Join(root, ".local", bundle)
	read := func(name string) ([]byte, error) {
		data, err := os.ReadFile(filepath.Join(source, filepath.FromSlash(prefix+name)))
		if err == nil {
			files[prefix+name] = data
		}
		return data, err
	}
	for _, name := range []string{"scene.glb", "actors.json"} {
		if _, err := read(name); err != nil {
			return err
		}
	}
	type metadata struct {
		File   string
		Bytes  int
		SHA256 string
	}
	verify := func(m metadata) bool {
		data := files[prefix+m.File]
		return len(data) == m.Bytes && len(data) > 20 && fmt.Sprintf("%x", sha256.Sum256(data)) == m.SHA256
	}
	if !verify(metadata{"scene.glb", definition.SceneBytes, definition.SceneSHA256}) {
		return fmt.Errorf("co-op scene hash mismatch")
	}
	if _, err := read("manifest.json"); err != nil {
		return err
	}
	var actors map[string]map[string]metadata
	if err := json.Unmarshal(files[prefix+"actors.json"], &actors); err != nil {
		return err
	}
	if bundle == "cordon" {
		for _, kind := range []string{"drone", "ammo", "med"} {
			name := kind + ".glb"
			if _, err := read(name); err != nil {
				return err
			}
			entry := actors["props"][kind]
			if entry.File != name || !verify(entry) {
				return fmt.Errorf("invalid CORDON prop %s", name)
			}
		}
	}
	for _, kind := range []string{"walker", "runner", "brute"} {
		lods := []string{"2", "3"}
		if bundle == "cordon" && actors[kind]["1"].File != "" {
			lods = append(lods, "1")
		}
		for _, lod := range lods {
			name := kind + "-lod" + lod + ".glb"
			expected := actors[kind][lod]
			if expected.File != name {
				return fmt.Errorf("invalid co-op actor entry %s", name)
			}
			if _, err := read(name); err != nil {
				return err
			}
			if !verify(expected) {
				return fmt.Errorf("co-op actor hash mismatch: %s", name)
			}
		}
	}
	return nil
}
