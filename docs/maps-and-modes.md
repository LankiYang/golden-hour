# Maps and Modes

Rooms now bind a `MapDefinition` and a fresh `ModeRuntime`. The catalog validates the requested pair before creating a room, and the reliable room event carries the selected IDs, display names, client adapter IDs, version, and world bounds. `/api/catalog` exposes selectable definitions and per-map mode compatibility to the native lobby.

## Adding a map

1. Export the map's static collision boxes and navigation graph as JSON accepted by `LoadMapDefinition`.
2. Declare the map ID, display name, immutable content version, client scene adapter ID, spawn points, and gameplay anchors.
3. Register the resulting definition in `DefaultCatalog` (or in the catalog passed to `NewHubWithCatalog`).
4. Ensure every advertised mode accepts the map. `ModeRuntime.ValidateMap` can require named anchors such as `site-a`, `hill`, or `zombie-spawn`.

`WorldBounds` constrain authoritative movement, while spawn selection uses the room's map. All bot vision, routing, and weapon/melee obstruction queries also use that world. A room's map and mode cannot be changed after creation.

## Adding a mode

1. Implement `ModeRuntime` and register a factory. The factory runs once per room so objective timers and state never leak between rooms.
2. Put objective state in the runtime, expose a compact public form through `Snapshot`, and implement lifecycle hooks for round start, each simulation tick, commands, elimination, respawn, end conditions, and outcome.
3. Declare mode rules and map requirements; the catalog only advertises valid map/mode pairs.
4. Add the matching client adapter and UI for the mode-specific state. Movement, weapon authority, hit detection, transport, and generic player state remain shared.

The shipped `tdm` runtime is the compatibility implementation for hotel team deathmatch. It preserves the existing 10-player, two-team rules while moving them behind the mode contract.

## Current protocol limits

The current compact datagram snapshot supports at most 10 players and two teams. The catalog enforces those limits so a registered mode cannot create a room the client cannot decode. Cooperative objectives and round-based modes fit this foundation, but battle royale scale needs a protocol revision, larger-room interest management, and capacity/load tests before registration. New map visuals also require a client scene adapter; server collision data alone does not replace the built-in hotel renderer.
