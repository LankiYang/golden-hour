package transport

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/LankiYang/golden-hour/internal/game"
)

type encodedJSON struct {
	plain, zipped []byte
}

type mapResponse struct {
	encodedJSON
	version, revision string
}

type mapResponses struct {
	catalog         encodedJSON
	catalogRevision string
	maps            map[string]mapResponse
}

func encodeMapJSON(value any) []byte {
	var raw bytes.Buffer
	if err := json.NewEncoder(&raw).Encode(value); err != nil {
		panic(fmt.Errorf("encode public map data: %w", err))
	}
	return raw.Bytes()
}

// Hash the original HTTP JSON bytes, including the encoder's newline.
func mapDataRevision(raw []byte) string {
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:8])
}

// Only public map definitions are immutable for the lifetime of one server.
// Reuse the compressor and its scratch buffer while building this instance.
func newMapResponses(catalog *game.Catalog) *mapResponses {
	var compressed bytes.Buffer
	writer, _ := gzip.NewWriterLevel(&compressed, gzip.BestSpeed)
	compress := func(raw []byte) encodedJSON {
		compressed.Reset()
		writer.Reset(&compressed)
		writer.Write(raw)
		writer.Close()
		body := encodedJSON{plain: raw}
		if compressed.Len() < len(raw) {
			body.zipped = bytes.Clone(compressed.Bytes())
		}
		return body
	}

	type mapInfo struct {
		game.MapInfo
		DataRevision string `json:"dataRevision"`
	}
	index := catalog.Public()
	entries := index["maps"].([]game.MapInfo)
	infos := make([]mapInfo, len(entries))
	responses := &mapResponses{maps: make(map[string]mapResponse, len(entries))}
	for i, entry := range entries {
		definition, ok := catalog.PublicMap(entry.ID)
		if !ok {
			panic(fmt.Errorf("missing public map %q", entry.ID))
		}
		body := compress(encodeMapJSON(definition))
		revision := mapDataRevision(body.plain)
		infos[i] = mapInfo{MapInfo: entry, DataRevision: revision}
		responses.maps[entry.ID] = mapResponse{encodedJSON: body, version: entry.Version, revision: revision}
	}
	index["maps"] = infos
	raw := encodeMapJSON(index)
	if len(infos) > 0 {
		responses.catalogRevision = mapDataRevision(raw)
		// The index is a nonempty object. Prefix the fixed hex field so the
		// exact hashed bytes (including each dataRevision) are serialized once.
		prefix := []byte(`{"catalogRevision":"` + responses.catalogRevision + `",`)
		raw = append(prefix, raw[1:]...)
	}
	responses.catalog = compress(raw)
	return responses
}

func (m *mapResponses) serveCatalog(w http.ResponseWriter, r *http.Request) {
	m.catalog.serve(w, r, false)
}

func (m *mapResponses) serveMap(w http.ResponseWriter, r *http.Request) {
	body, ok := m.maps[strings.TrimPrefix(r.URL.Path, "/api/maps/")]
	if !ok {
		http.NotFound(w, r)
		return
	}
	query := r.URL.Query()
	versionMatches := query.Get("v") == body.version
	// A legacy version-only URL retains its old cache policy. Never serve a
	// different definition at a URL pinned to a particular catalog revision.
	if query.Has("rev") {
		stale := len(query["rev"]) != 1 || query.Get("rev") != body.revision
		if stale || query.Has("v") && (len(query["v"]) != 1 || !versionMatches) {
			w.Header().Set("Cache-Control", "no-store")
			http.Error(w, "地图数据已更新，请刷新地图目录。", http.StatusConflict)
			return
		}
	}
	body.serve(w, r, versionMatches)
}

func (body encodedJSON) serve(w http.ResponseWriter, r *http.Request, immutable bool) {
	header := w.Header()
	header.Add("Vary", "Accept-Encoding")
	header.Set("Content-Type", "application/json")
	if immutable {
		header.Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		header.Set("Cache-Control", "public, max-age=60")
	}
	data := body.plain
	if len(body.zipped) > 0 && acceptsGzip(strings.ToLower(strings.Join(r.Header.Values("Accept-Encoding"), ","))) {
		data = body.zipped
		header.Set("Content-Encoding", "gzip")
	}
	header.Set("Content-Length", strconv.Itoa(len(data)))
	w.Write(data)
}
