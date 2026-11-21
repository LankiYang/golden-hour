package assets

import "embed"

// Maps embeds authoritative JSON only. Large visual assets are served from disk.
//
//go:embed maps/catalog.json maps/*/*/manifest.json maps/*/*/world.json maps/*/*/gameplay.json
var Maps embed.FS
