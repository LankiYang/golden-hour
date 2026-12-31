package transport

import (
	_ "embed"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/LankiYang/golden-hour/internal/game"
)

// The same fixed inputs as tools/package-toy.mjs --engine. A deployment
// cannot publish another local file by modifying a manifest at runtime.
//
//go:embed engine-files.json
var engineManifest []byte

func engineFiles(maps []game.MapDefinition, field bool) ([]string, error) {
	var names []string
	if err := json.Unmarshal(engineManifest, &names); err != nil {
		return nil, err
	}
	for _, name := range game.WeaponModelFiles() {
		names = append(names, "assets/models/"+name)
	}
	for _, m := range maps {
		if m.SceneAsset != "" {
			names = append(names, "client/maps/previews/"+m.ID+".webp")
		}
	}
	if field {
		names = append(names, "client/maps/previews/cordon-field.webp")
	}
	return names, nil
}

func loadEngineClient(root string, files map[string][]byte, maps []game.MapDefinition, field bool) (string, error) {
	names, err := engineFiles(maps, field)
	if err != nil {
		return "", err
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		return "", err
	}
	defer dir.Close()
	for _, name := range names {
		if !fs.ValidPath(name) || files[name] != nil {
			return "", fmt.Errorf("invalid engine input: %s", name)
		}
		info, err := dir.Lstat(filepath.FromSlash(name))
		if err != nil {
			return "", err
		}
		if !info.Mode().IsRegular() || info.Size() == 0 {
			return "", fmt.Errorf("invalid engine input: %s", name)
		}
		files[name], err = dir.ReadFile(filepath.FromSlash(name))
		if err != nil {
			return "", err
		}
	}
	const startup = "assets/startup-pack.bin"
	pack, source, err := engineStartupPack(files[startup])
	if err != nil {
		return "", err
	}
	files[startup] = pack
	const armoury = "assets/armoury.json"
	files[armoury], err = engineArmoury(files[armoury], source)
	if err != nil {
		return "", err
	}
	var grips struct{ Source string }
	if json.Unmarshal(files["assets/grips.json"], &grips) != nil || grips.Source != source {
		return "", fmt.Errorf("engine artwork source mismatch: assets/grips.json")
	}
	// Keep the same-origin template. No Toy API override or development
	// marker is supplied here. The server applies its normal UID policy.
	html := string(files["index.html"])
	const bundle = `data-bundle="__GH_BUNDLE_VERSION__"`
	tag := htmlTag.FindString(html)
	if strings.Count(tag, bundle) != 1 || configuredPage.MatchString(tag) || strings.Count(html, `src="./client/entry.js"`) != 1 ||
		strings.Contains(html, "dist/game.js") || strings.Contains(html, "client/bootstrap.js") {
		return "", fmt.Errorf("expected the same-origin index.html template with a single runtime entry")
	}
	html = strings.ReplaceAll(html, "./client/entry.js", "./client/boot-engine.js")
	files["index.html"] = []byte(strings.Replace(html, bundle, bundle+` data-runtime="engine"`, 1))
	return source, nil
}

var (
	htmlTag        = regexp.MustCompile(`(?i)<html\b[^>]*>`)
	configuredPage = regexp.MustCompile(`(?i)\sdata-(api-origin|local-dev|runtime)\s*=`)
)

type startupChunk struct {
	Offset   int    `json:"offset"`
	Length   int    `json:"byteLength"`
	Encoding string `json:"encoding"`
	Data     bool   `json:"data,omitempty"`
	Full     bool   `json:"keepFullRes,omitempty"`
}

type engineHeader struct {
	Schema int            `json:"schema"`
	Source string         `json:"source"`
	Chunks []startupChunk `json:"chunks"`
	Arms   map[string]any `json:"arms"`
	Camos  struct {
		Packs map[string]any `json:"packs"`
	} `json:"camos"`
}

var artworkID = regexp.MustCompile("^[a-f0-9]{64}$")
var armouryImage = regexp.MustCompile(`^data:image/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$`)

// Match tools/package-toy.mjs. The shell reads only plain flat IDs and
// shaded cards. Preserve all other artwork and any extra schema-1 fields.
func engineArmoury(data []byte, source string) ([]byte, error) {
	var pack map[string]json.RawMessage
	var id string
	if json.Unmarshal(data, &pack) != nil || json.Unmarshal(pack["source"], &id) != nil ||
		!artworkID.MatchString(source) || id != source {
		return nil, fmt.Errorf("engine artwork source mismatch: assets/armoury.json")
	}
	var schema float64
	var shaded map[string]string
	if json.Unmarshal(pack["schema"], &schema) != nil || schema != 1 ||
		json.Unmarshal(pack["shaded"], &shaded) != nil || shaded == nil {
		return nil, fmt.Errorf("invalid armoury metadata")
	}
	for key, image := range shaded {
		if !armouryImage.MatchString(image) {
			return nil, fmt.Errorf("invalid shaded armoury image: %s", key)
		}
	}
	flat := make([]json.RawMessage, 0, len(game.Weapons)+1)
	for _, name := range []string{"flat", "cards", "swatches"} {
		var rows []json.RawMessage
		if json.Unmarshal(pack[name], &rows) != nil || rows == nil {
			return nil, fmt.Errorf("invalid armoury table: %s", name)
		}
		seen := make(map[string]bool, len(rows))
		for _, row := range rows {
			var pair []json.RawMessage
			var key string
			if json.Unmarshal(row, &pair) != nil || len(pair) != 2 ||
				json.Unmarshal(pair[0], &key) != nil || key == "" || seen[key] {
				return nil, fmt.Errorf("invalid armoury entry: %s", name)
			}
			seen[key] = true
			if name != "flat" {
				var image string
				if json.Unmarshal(pair[1], &image) != nil || !armouryImage.MatchString(image) {
					return nil, fmt.Errorf("invalid armoury image: %s", key)
				}
				continue
			}
			var icon map[string]any
			if err := json.Unmarshal(pair[1], &icon); err != nil {
				return nil, fmt.Errorf("invalid armoury icon: %s", key)
			}
			aspect, _ := icon["aspect"].(float64)
			sil, _ := icon["sil"].(string)
			line, _ := icon["line"].(string)
			if aspect <= 0 || !armouryImage.MatchString(sil) || !armouryImage.MatchString(line) {
				return nil, fmt.Errorf("invalid armoury icon: %s", key)
			}
			if !strings.Contains(key, "|") {
				flat = append(flat, row)
			}
		}
		if name == "flat" {
			if !seen["frag"] || shaded["frag"] == "" {
				return nil, fmt.Errorf("missing armoury artwork: frag")
			}
			for _, weapon := range game.Weapons {
				if !seen[weapon.ID] || shaded[weapon.ID] == "" {
					return nil, fmt.Errorf("missing armoury artwork: %s", weapon.ID)
				}
			}
		}
	}
	rows, err := json.Marshal(flat)
	if err != nil {
		return nil, err
	}
	pack["flat"] = rows
	pack["cards"] = json.RawMessage("[]")
	return json.Marshal(pack)
}

// GHSP v1 can be the original art pack or an already trimmed engine pack.
// Only the arm rig and camo textures belong in this client. Resolve references
// in source-chunk order so the version hash is stable across restarts.
func engineStartupPack(pack []byte) ([]byte, string, error) {
	const maxPack = 32 << 20
	align := func(n int) int { return (n + 7) &^ 7 }
	if len(pack) < 16 || len(pack) > maxPack || string(pack[:4]) != "GHSP" {
		return nil, "", fmt.Errorf("invalid startup pack")
	}
	n := int(binary.LittleEndian.Uint32(pack[4:]))
	var header engineHeader
	if n < 2 || n > 512<<10 || 8+align(n) > len(pack) || json.Unmarshal(pack[8:8+n], &header) != nil ||
		header.Schema != 1 || !artworkID.MatchString(header.Source) || header.Arms["geometry"] == nil || len(header.Camos.Packs) == 0 {
		return nil, "", fmt.Errorf("invalid engine startup header")
	}
	chunks := header.Chunks
	body := pack[8+align(n):]
	refs := make([][]map[string]any, len(chunks))
	var collect func(any) error
	collect = func(value any) error {
		switch v := value.(type) {
		case []any:
			for _, item := range v {
				if err := collect(item); err != nil {
					return err
				}
			}
		case map[string]any:
			if id, ok := v["chunk"]; ok {
				num, ok := id.(float64)
				i := int(num)
				if !ok || i < 0 || i >= len(refs) || float64(i) != num {
					return fmt.Errorf("invalid startup chunk reference")
				}
				refs[i] = append(refs[i], v)
				return nil
			}
			for _, item := range v {
				if err := collect(item); err != nil {
					return err
				}
			}
		}
		return nil
	}
	if err := collect([]any{header.Arms, header.Camos.Packs}); err != nil {
		return nil, "", err
	}
	header.Chunks = nil
	size := 0
	for i, c := range chunks {
		if c.Offset < 0 || c.Length <= 0 || c.Length > len(body)-c.Offset {
			return nil, "", fmt.Errorf("invalid startup chunk bounds: %d", i)
		}
		if len(refs[i]) == 0 {
			continue
		}
		for _, ref := range refs[i] {
			ref["chunk"] = len(header.Chunks)
		}
		c.Offset = size
		header.Chunks = append(header.Chunks, c)
		size += align(c.Length)
		if size > maxPack {
			return nil, "", fmt.Errorf("startup chunks exceed pack limit")
		}
	}
	data, err := json.Marshal(header)
	start := 8 + align(len(data))
	if err != nil || len(data) > 512<<10 || size == 0 || start+size > maxPack {
		return nil, "", fmt.Errorf("invalid engine startup pack size")
	}
	out := make([]byte, start+size)
	copy(out, "GHSP")
	binary.LittleEndian.PutUint32(out[4:], uint32(len(data)))
	copy(out[8:], data)
	for i, c := range chunks {
		if len(refs[i]) > 0 {
			copy(out[start:], body[c.Offset:c.Offset+c.Length])
			start += align(c.Length)
		}
	}
	return out, header.Source, nil
}
