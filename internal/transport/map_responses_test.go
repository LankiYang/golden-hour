package transport

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/LankiYang/golden-hour/internal/game"
)

func mapTestHandler(t testing.TB, hub *game.Hub) http.Handler {
	t.Helper()
	s := newServer(hub, Config{TLS: &tls.Config{}, Origins: []string{toyTestOrigin}}, http.NotFoundHandler())
	t.Cleanup(s.Close)
	return s.TCP.Handler
}

func getMapResponse(handler http.Handler, path, encoding string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("Origin", toyTestOrigin)
	req.Header.Set("Accept-Encoding", encoding)
	out := httptest.NewRecorder()
	handler.ServeHTTP(out, req)
	return out
}

func checkCatalogRevision(t *testing.T, handler http.Handler) string {
	t.Helper()
	config := getMapResponse(handler, "/api/config", "")
	if config.Code != http.StatusOK || config.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("config: %d %v", config.Code, config.Header())
	}
	var advertised struct {
		Revision string `json:"catalogRevision"`
	}
	if err := json.Unmarshal(config.Body.Bytes(), &advertised); err != nil {
		t.Fatal(err)
	}
	// Keep the original nested bytes and reconstruct the public index before
	// its own revision was added, retaining all of the per-map revisions.
	var index map[string]json.RawMessage
	if err := json.Unmarshal(getMapResponse(handler, "/api/catalog", "").Body.Bytes(), &index); err != nil {
		t.Fatal(err)
	}
	var revision string
	if err := json.Unmarshal(index["catalogRevision"], &revision); err != nil {
		t.Fatal(err)
	}
	delete(index, "catalogRevision")
	var unsigned bytes.Buffer
	if err := json.NewEncoder(&unsigned).Encode(index); err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256(unsigned.Bytes())
	if want := fmt.Sprintf("%x", hash[:8]); revision != want || advertised.Revision != want {
		t.Fatalf("catalog revision %q, config %q, want %q", revision, advertised.Revision, want)
	}
	return revision
}

func TestMapResponsesMatchCatalog(t *testing.T) {
	hub := game.NewHub(game.Hotel())
	handler := mapTestHandler(t, hub)
	checkCatalogRevision(t, handler)
	// Both representations must decompress to exactly the same bytes.
	check := func(path, policy string) []byte {
		t.Helper()
		plain := getMapResponse(handler, path, "gzip;q=0, br")
		zipped := getMapResponse(handler, path, "br, GZip;q=0.8")
		for _, out := range []*httptest.ResponseRecorder{plain, zipped} {
			h := out.Header()
			if out.Code != http.StatusOK || h.Get("Content-Type") != "application/json" || h.Get("Cache-Control") != policy || h.Get("Content-Length") != strconv.Itoa(out.Body.Len()) {
				t.Fatalf("%s: %d %v", path, out.Code, h)
			}
			if h.Get("Access-Control-Allow-Origin") != toyTestOrigin || !slices.Contains(h.Values("Vary"), "Origin") || !slices.Contains(h.Values("Vary"), "Accept-Encoding") {
				t.Fatalf("%s: missing CORS or Vary headers: %v", path, h)
			}
		}
		if plain.Header().Get("Content-Encoding") != "" || zipped.Header().Get("Content-Encoding") != "gzip" || zipped.Body.Len() >= plain.Body.Len() {
			t.Fatalf("%s: incorrect content negotiation", path)
		}
		gz, err := gzip.NewReader(zipped.Body)
		if err != nil {
			t.Fatal(err)
		}
		defer gz.Close()
		decoded, err := io.ReadAll(gz)
		if err != nil || !bytes.Equal(decoded, plain.Body.Bytes()) {
			t.Fatalf("%s: gzip differed from identity: %v", path, err)
		}
		return decoded
	}
	var index struct {
		Maps []struct {
			game.MapInfo
			DataRevision string
		}
	}
	if err := json.Unmarshal(check("/api/catalog", "public, max-age=60"), &index); err != nil {
		t.Fatal(err)
	}
	entries := hub.Catalog.Public()["maps"].([]game.MapInfo)
	if len(index.Maps) != len(entries) {
		t.Fatalf("got %d maps, want %d", len(index.Maps), len(entries))
	}
	for i, entry := range index.Maps {
		if !reflect.DeepEqual(entry.MapInfo, entries[i]) {
			t.Fatalf("changed catalog entry %s", entry.ID)
		}
		path := "/api/maps/" + entry.ID + "?v=" + entry.Version + "&rev=" + entry.DataRevision
		data := check(path, "public, max-age=31536000, immutable")
		definition, _ := hub.Catalog.PublicMap(entry.ID)
		var expected bytes.Buffer
		if err := json.NewEncoder(&expected).Encode(definition); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(data, expected.Bytes()) {
			t.Fatalf("%s public JSON changed", entry.ID)
		}
		hash := sha256.Sum256(data)
		if entry.DataRevision != fmt.Sprintf("%x", hash[:8]) {
			t.Fatalf("%s revision does not match the HTTP body", entry.ID)
		}
	}
}

func TestMapRevisionChangesWithSpawns(t *testing.T) {
	definition, ok := game.DefaultCatalog(game.Hotel()).Map("sublevel-07")
	if !ok {
		t.Fatal("missing sublevel-07")
	}
	serverFor := func(definition game.MapDefinition) http.Handler {
		t.Helper()
		mode := game.ModeRegistration{Info: game.TeamDeathmatch{}.Info(), New: func() game.ModeRuntime { return game.TeamDeathmatch{} }}
		catalog, err := game.NewCatalog([]game.MapDefinition{definition}, []game.ModeRegistration{mode}, definition.ID, mode.Info.ID)
		if err != nil {
			t.Fatal(err)
		}
		hub, err := game.NewHubWithCatalog(catalog)
		if err != nil {
			t.Fatal(err)
		}
		return mapTestHandler(t, hub)
	}
	original := serverFor(definition)
	previousCatalog := checkCatalogRevision(t, original)
	if checkCatalogRevision(t, serverFor(definition)) != previousCatalog {
		t.Fatal("same catalog produced different revisions on separate servers")
	}
	definition.Spawns = slices.Clone(definition.Spawns)
	definition.Spawns[0].Yaw += 0.25
	updated := serverFor(definition)
	if checkCatalogRevision(t, updated) == previousCatalog {
		t.Fatal("spawn-only edit reused the previous catalog revision")
	}
	path := "/api/maps/" + definition.ID
	revision := func(h http.Handler) string {
		sum := sha256.Sum256(getMapResponse(h, path, "").Body.Bytes())
		return fmt.Sprintf("%x", sum[:8])
	}
	old, current := revision(original), revision(updated)
	if old == current {
		t.Fatal("spawn-only edit reused the previous map revision")
	}
	version := "v=" + definition.Version
	const immutable = "public, max-age=31536000, immutable"
	const short = "public, max-age=60"
	for _, tc := range []struct {
		query  string
		status int
		policy string
	}{
		{"", 200, short},
		{"v=wrong", 200, short},
		{version, 200, immutable},
		{version + "&floor=overlay", 200, immutable},
		{"rev=" + current, 200, short},
		{version + "&rev=" + current, 200, immutable},
		{version + "&rev=" + old, 409, "no-store"},
		{"rev=" + old, 409, "no-store"},
		{"v=wrong&rev=" + current, 409, "no-store"},
		{version + "&rev=", 409, "no-store"},
		{version + "&rev=" + current + "&rev=" + old, 409, "no-store"},
	} {
		out := getMapResponse(updated, path+"?"+tc.query, "gzip")
		if out.Code != tc.status || out.Header().Get("Cache-Control") != tc.policy || out.Header().Get("Access-Control-Allow-Origin") != toyTestOrigin {
			t.Fatalf("%s: %d %v", tc.query, out.Code, out.Header())
		}
		if out.Code == http.StatusConflict && !strings.Contains(out.Body.String(), "刷新地图目录") {
			t.Fatalf("%s: missing refresh hint", tc.query)
		}
	}
	if out := getMapResponse(original, path+"?"+version+"&rev="+old, ""); out.Code != http.StatusOK {
		t.Fatal("second server changed the first server's map revision")
	}
}

func TestMapResponsesEmptyCatalog(t *testing.T) {
	handler := mapTestHandler(t, game.NewHub(nil))
	if out := getMapResponse(handler, "/api/config", ""); out.Code != http.StatusOK || strings.Contains(out.Body.String(), "catalogRevision") {
		t.Fatalf("empty catalog config: %d %s", out.Code, out.Body.String())
	}
	if out := getMapResponse(handler, "/api/catalog", ""); out.Code != http.StatusOK || out.Body.String() != "{\"maps\":[],\"modes\":[]}\n" {
		t.Fatalf("empty catalog: %d %s", out.Code, out.Body.String())
	}
	for _, path := range []string{"/api/maps/", "/api/maps/foo?rev=invalid", "/api/maps/foo/bar"} {
		if out := getMapResponse(handler, path, ""); out.Code != http.StatusNotFound || out.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: %d %v", path, out.Code, out.Header())
		}
	}
}

// Count bytes without copying them to isolate handler work from network I/O.
type countMapBytes struct {
	header http.Header
	size   int
}

func (w *countMapBytes) Header() http.Header { return w.header }
func (w *countMapBytes) WriteHeader(int)     {}
func (w *countMapBytes) Write(data []byte) (int, error) {
	w.size += len(data)
	return len(data), nil
}

func BenchmarkMapResponse(b *testing.B) {
	hub := game.NewHub(game.Hotel())
	handler := mapTestHandler(b, hub)
	for _, path := range []string{"/api/catalog", "/api/maps/sublevel-07?v=4", "/api/maps/crash?v=1"} {
		for _, encoding := range []string{"identity", "gzip"} {
			b.Run(path+"/"+encoding, func(b *testing.B) {
				r := httptest.NewRequest(http.MethodGet, path, nil)
				r.Header.Set("Accept-Encoding", encoding)
				w := &countMapBytes{header: make(http.Header)}
				b.ReportAllocs()
				for b.Loop() {
					clear(w.header)
					w.size = 0
					handler.ServeHTTP(w, r)
				}
				b.ReportMetric(float64(w.size), "bytes/response")
			})
		}
	}
}

func BenchmarkBuildMapResponses(b *testing.B) {
	catalog := game.DefaultCatalog(game.Hotel())
	var m *mapResponses
	b.ReportAllocs()
	for b.Loop() {
		m = newMapResponses(catalog)
	}
	raw, zipped := len(m.catalog.plain), len(m.catalog.zipped)
	capacity := cap(m.catalog.plain) + cap(m.catalog.zipped)
	for _, doc := range m.maps {
		raw += len(doc.plain)
		zipped += len(doc.zipped)
		capacity += cap(doc.plain) + cap(doc.zipped)
	}
	b.ReportMetric(float64(raw), "plain-bytes")
	b.ReportMetric(float64(zipped), "gzip-bytes")
	b.ReportMetric(float64(capacity), "cached-bytes")
}
