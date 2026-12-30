# Golden Hour PvP protocol v1

Preferred endpoint: `https://<host>/connect`, WebTransport over HTTP/3 and TLS 1.3. WebRTC DataChannel is the fallback when the browser lacks WebTransport or its connection fails. Both terminate at the same authoritative Go hub; players using different transports can share rooms. TCP HTTPS serves the page, config, room directory and WebRTC signaling; localhost development additionally serves HTTP on 8080. Public-room discovery uses SSE; the WebSocket fallback uses /api/socket when both primary transports are unavailable.

## Scene loading and countdown

New clients announce `hello.sceneSync: true`. At round start the server tracks connected human players that opted in. While `room.deploying` is set, the countdown stays at three. Once the client has presented the scene, it sends a reliable `{"type":"scene-ready","round":N}` for the current round. Old round IDs and repeated acknowledgements are ignored.

The server waits at most 45 seconds from deployment start and at most 12 more seconds after the first valid acknowledgement, whichever deadline comes first. Disconnects leave the wait set. Late joiners do not extend it. Hardpoint and cooperative timers exclude the loading interval.

## Equipment registry and compatibility

`client/weapon-catalog.js` owns the permanent `wireId`, the build channel and the optional public model for each item. Display order is independent of packet order. Both snapshot byte 58 and cosmetic event byte 8 use the same slot. Saved progress still uses string IDs and the existing attachment bit positions.

| `hello.weaponProtocol` | Supported slots |
| --- | --- |
| Missing or 1 | 0–3 |
| 2 | 0–5 |
| 3 | 0–9 |

Snapshots for older peers substitute slot 0 for unsupported slots, without changing the shared packet or shot acknowledgements. The legacy `m200Build` and `rpkBuild` fields remain separate. Additional builds use `weaponBuilds[id]`. A live command queues changes until spawn. Patches for different IDs accumulate, and a later patch for the same ID replaces the earlier one. The server publishes one complete loadout per applied batch. A new `welcome` resets the client baseline.

To extend the registry, append a slot and a new supported count to `WEAPON_PROTOCOL_LIMITS`. Keep all published IDs, counts and attachment order intact. Provide the server definition, any custom model adapter and progression data. Run `node tools/sync-weapon-catalog.mjs` and include `internal/game/weapon_catalog_gen.go` with the change. Run `npm test` and `go test ./...`. Toy packaging checks the generated file before writing output. Go builds use the checked-in registry without Node at runtime.

## Lifecycle and authority

1. Fetch `/api/config` for the endpoint and, in development only, its pinned SHA-256 certificate hash. Before an online join, the browser must call the official B 站 Toy SDK `getUserProfile()` and obtain the SDK account identifier from the returned profile. Prefer an explicit `uid` / `mid` field; current Toy SDK builds expose the stable account value as `toyOpenId`, which is accepted as the SDK UID because it came directly from that profile. No URL parameter, local-storage value, nickname or manually typed UID is accepted.
2. Open a WebTransport session and one client-created bidirectional stream, or the two WebRTC channels described below. Immediately write `hello` so the stream is visible to the server.
3. Reliable frames are UTF-8 JSON lines, capped at 16 KiB. The initial hello is capped at 2 KiB and must arrive within 10 seconds.
4. `welcome` contains the server-assigned player ID, room identifier, unpredictable resume credential, and canonical weapon configuration. Never include the resume credential in an invitation URL.
5. Datagram input contains intent only. The 60 Hz server clock advances simulation; additional packets do not advance time. At 30 Hz a new snapshot replaces any older pending snapshot instead of blocking the tick.
6. PvP reserves disconnected human seats for 20 seconds under AI control. CORDON reserves seats for 60 seconds and closes the room after 30 consecutive seconds without any connected players. Resume increments the binding generation, so an older connection's disconnect cannot remove the restored player.

## Online identity and admission

The initial `hello` may include a `uid` supplied by the B站 Toy SDK profile. The
browser never derives this value from a nickname, URL, query string, or local
storage. Production servers start with `-require-uid=true`, so an unauthenticated
standalone page can still use training but cannot join an online room. A resume
must present the same UID that created the seat; one UID cannot hold two active
sessions. The server normalizes and bounds the value, checks the persistent ban
list before joining, and applies per-IP and per-UID handshake rate limits to both
WebTransport and WebRTC.

The server validates the UID format and enforces session uniqueness, rate limits, and persistent bans.

Administrators can optionally set `-admin-token` / `GH_ADMIN_TOKEN` and
`-ban-file`. The bearer-protected endpoints are `POST /api/admin/kick`,
`POST /api/admin/ban`, `POST /api/admin/unban`, and `GET /api/admin/bans`.
`durationSeconds: 0` creates a permanent ban; a positive value creates an
expiring ban. Ban writes use a temporary file and an atomic rename.

## Browser interoperability and deadlines

The server advertises nonzero `SETTINGS_WT_INITIAL_MAX_STREAMS_BIDI` (`0x2b65`), `SETTINGS_WT_INITIAL_MAX_STREAMS_UNI` (`0x2b64`) and `SETTINGS_WT_INITIAL_MAX_DATA` (`0x2b61`), in addition to `SETTINGS_WT_MAX_SESSIONS`. Initial session limits are 4 bidirectional streams, 4 unidirectional streams and 256 KiB of incoming data. QUIC connection limits alone do not grant session credit: Safari can complete the CONNECT handshake but wait indefinitely before opening the room stream if session credit is absent. Peers without session flow control retain the library's legacy behavior.

The client detects either `datagrams.writable` or the newer `datagrams.createWritable()` API. Incoming snapshot buffers can be typed arrays or ArrayBuffers with the same wire format. Capability checks precede scene activation. Config retrieval has a 5-second deadline. On initial join, each transport has 12 seconds for readiness, bidirectional stream creation, the hello write and welcome. Leaving has a 500-millisecond deadline covering both the write and confirmation, then releases local state even if the browser never resolves its write. A late stream from a timed-out attempt cannot restore that session.

Tests inspect initial credit SETTINGS received over real HTTP/3, run a match with modern flow-controlled and legacy peers, and exercise stalled connection stages, bounded cleanup, retries and the newer datagram API with ArrayBuffer snapshots.

Manual verification on macOS Safari 27.0 at `http://localhost:8080/`: created a room with one human and nine server bots, readied and started a match, moved and fired (magazine 30 → 25), observed live scores, then left and verified room cleanup. The previously stalled connection also restored both join buttons on timeout.

## WebRTC fallback

`/api/config` includes `rtc.url` (same-origin `/api/rtc/offer`) and `rtc.iceServers`. On initial join a browser without WebTransport selects RTC immediately. A failed WebTransport connection attempts RTC, while application errors such as an invalid room do not trigger fallback. The initial 12-second RTC deadline includes ICE gathering, signaling, channel readiness and welcome. Aborting closes the peer connection and pending fetch/listeners. `?transport=webrtc` prefers this path for manual testing.

The browser creates an RTCPeerConnection and two channels, both with protocol `gh-pvp-v1`:

| Label | Delivery | Payload |
|---|---|---|
| `reliable` | Ordered, reliable | The existing UTF-8 JSON lines, including hello, commands and events |
| `state` | Unordered, `maxRetransmits: 0` | The existing 25-byte input and 664-byte maximum snapshot |

After local ICE gathering completes, POST the SDP offer JSON (`type`, `sdp`) to `rtc.url` with `Content-Type: application/json`; the answer includes gathered server candidates. Signaling uses exact Origin validation, a 64 KiB request bound, a 5-second server gathering deadline and the shared 256-session capacity. The first hello must arrive within 15 seconds. Unknown/duplicate channels, wrong reliability or protocol, oversize messages and overflowing queues close the session. Reliable outgoing buffered bytes are bounded at 64 KiB; state packets are dropped above 8 KiB instead of accumulating stale state. The Go tick never waits for SCTP delivery.

ICE / DTLS / SCTP terminate at Go (Pion); this is not player-to-player networking. A shared UDP ICE socket uses port 8444 by default, configurable with `-rtc-addr`. `-rtc-public-ip` advertises a public IP behind NAT; the external and internal UDP port must match. Optional `GH_ICE_SERVERS` / `-ice-servers` supplies STUN/TURN to both endpoints for restricted networks. TURN infrastructure is external. Public deployments still require trusted HTTPS for signaling and secure browser APIs.

Real transport tests cover a WT/RTC mixed match, binary input acknowledgements and snapshots over both lanes, authoritative damage/kill/winner events, WT-to-RTC credential resume, RTC-only room creation with nine bots, leave cleanup, and rejected signaling requests. Client tests cover missing/failed/healthy WT, forced RTC, application errors, ICE/signaling/channel deadlines and backpressure.

Manual RTC verification on macOS Safari 27.0 at `http://localhost:8080/?transport=webrtc`: native room status showed WebRTC and one human / nine bots; readied, started, moved, fired (magazine 30 → 25) and observed changing scores. Leaving returned to the original menu and `/api/health` showed zero players / zero rooms. Public NAT/TURN paths require deployment-specific verification.

## HTTPS fallback

On initial join the client tries WebSocket after the available UDP transport attempts fail. On resume it tries the previous transport first, then WebSocket if available and still untried, then the remaining supported transports. An application error such as an expired room ends the attempt. The client requires `websocket: true` in `/api/config` and builds `/api/socket` from the same approved backend. The endpoint checks the usual Origin allowlist and uses subprotocol `gh-pvp-v1`.

The socket carries JSON command and event messages as text, and the existing input and snapshot packets as binary frames. All transports share the game hub and room credentials. The server keeps one unsent snapshot per socket and bounds reliable messages and writes. TCP retransmission can still delay snapshots on lossy connections, so the public client keeps WebRTC first.

## Reliable messages

Client → server examples:

```json
{"type":"hello","name":"Alpha","uid":"<SDK UID>","create":true,"difficulty":"regular"}
{"type":"hello","name":"Alpha","uid":"<SDK UID>","create":true,"public":true}
{"type":"hello","name":"Bravo","uid":"<SDK UID>","quick":true}
{"type":"hello","name":"Bravo","uid":"<SDK UID>","room":"A1B2C3D4"}
{"type":"hello","uid":"<SDK UID>","room":"A1B2C3D4","resume":"<private credential>"}
{"type":"ready","ready":true}
{"type":"team","team":1}
{"type":"start"}
{"type":"equip","weapon":"ar"}
{"type":"loadout","m200Build":{"optic":"m200long","magazine":"m200ext"},"rpkBuild":{"magazine":"rpk75"}}
{"type":"reload"}
{"type":"shot","tick":120,"yaw":0.5,"pitch":0.1}
{"type":"melee","tick":120,"yaw":0.5,"pitch":0.1}
{"type":"ping","nonce":1234.5}
{"type":"leave"}
```

Both teams always contain five actors: filler bots are ready automatically. Explicit creation uses `startPolicy:"host"` and stays in the lobby until the host sends `start`; quick join creates an `automatic` room and starts its three-second countdown only when no eligible running room exists. `ready` does not override host authority. Human joins replace filler bots on the assigned team; joining a live/countdown room does not reset its scores or timer. In defusal, a late join waits until the next sub-round. Leave/expiry restores a filler. Bots cannot host. A room is removed when its last human leaves or expires, even if bots remain. Team changes are forbidden during active play and defusal intermissions. Weapons: `ar`, `smg`, `shotgun`, `pistol`, `m200`, `rpk`. A shot supplies aim and the last observed server tick, never a victim, origin, damage or hit conclusion. The server verifies phase, life, cooldown, reload, ammunition, solid cover and hitboxes. Target rewind is capped at 12 ticks / 200 ms; shooter origin always comes from the current server state.

On creation, optional `hello.difficulty` selects the native single-player bot profile: `recruit`, `regular`, `hardened`, or `veteran`; omitted/invalid values use the native default `regular`. The native menu sends its existing difficulty setting. Quick join uses it only when creating a new room; joining or resuming an existing room cannot change that room's difficulty. `room.difficulty` and directory summaries expose the effective value. This is a room-wide AI rule, not a client-supplied damage multiplier. Native bot profiles and unchanged JavaScript aim fixtures are exported with `npm run export-bots`; Go tests bind both to the actual renderer hash. Bot combat restores vision/LOS, reacquisition reaction, smooth aim, short bursts, native spread, and difficulty-scaled distance falloff. Human ballistics, physics and hitboxes follow the existing PvP rules. PvP does not offer grenades, dogs or penetration.

Only the local solo TDM worker advertises `modeState.grenadesPerLife`. It receives `throw-grenade` with `round`, `yaw` and `pitch` at animation release. It replies with `grenade-stock` (`remaining`) and sends `grenade` positions (`id`, `pos`, optional `bounce` or `explode`). Damage and kills use the existing events with weapon `frag`. These commands and flight events stay inside the browser.

`melee` carries only aim and the last observed server tick, sent at the native animation's contact frame (185 ms). The server uses the same 200 ms target rewind cap, a 2.2 m reach and 0.55 aim dot threshold, checks solid cover, friendly fire and spawn protection, and deals the native 150 damage to the nearest eligible enemy. Swings are at least 450 ms apart and retain 265 ms recovery after contact. Melee interrupts reload, does not require or consume ammunition, and uses ordinary damage/kill/score/round settlement. Its confirmations contain `weapon:"melee"`. Native melee controls are available on desktop and touch in PvP.

Server event types: `welcome`, `loadout`, `room`, `round-start`, `live`, `spawn`, `reload`, `equipped`, `damage`, `kill`, `round-end`, `pong`, `left`, `error`. These events are reliable and ordered. `room` is the full ten-seat membership, readiness, host and rules view, including boolean `public`. Each member includes `bot`; filler bots have `bot:true, connected:true`. A disconnected human retains `bot:false, connected:false` while AI temporarily controls their actor. `left` confirms removal before session closure. Slow readers are disconnected without blocking the simulation.

Remote `shot` effects use a separate bounded queue. With `hello.cosmeticDatagrams:true`, WebTransport and WebRTC carry them as 36-byte packets on the state lane. Other peers and all WebSocket peers still receive the JSON `shot` event when there is capacity. The shooter already plays their own gun effects. Damage and kill confirmations stay on the reliable lane and have priority over queued gun effects. Clients must tolerate missing gun effects and tolerate effects and confirmations arriving in either order.

The little-endian shot packet uses magic `0x4748` at offset 0, version `1` and kind `3` at offsets 2 and 3, actor ID (u32) at offset 4, and the snapshot weapon index (u8) at offset 8. Bytes 9–11 are reserved. The remaining six f32 values are the three origin and three direction coordinates.

`hello`, `equip`, and `loadout` accept `m200Build` and `rpkBuild` with attachment IDs for `optic`, `muzzle`, `underbarrel`, `magazine`, and `stock`. Unknown IDs resolve to factory parts. The server calculates magazine capacity, reserve, reload time, range, aim precision, and movement from those IDs. Changes during an active round apply at the next spawn. `welcome` and `loadout` events return the active builds and individualized `weapons`, so reconnecting clients can restore the active configuration. The M200 extended magazine uses 8/40 rounds and a 3.164 second reload; its fast magazine uses 5/25 rounds and a 2.324 second reload. The RPK uses a 40/120 factory magazine at 600 RPM; the 75-round drum uses 75/150 and adds one second to reload, while the fast magazine keeps 40/120 and shortens reload by 20%. Its base damage is 22→15 with a 26→125 meter falloff, so its sustained fire and large reserve compensate for lower per-shot damage.

`room`, `round-start`, `kill` and `round-end` include the monotonically increasing room-local `round` number (zero before the first round), plus `progressRound`. TDM uses the same value for both. Defusal increments `round` for each sub-round but keeps `progressRound` equal to the first sub-round's number throughout one match, including halftime. `kill.kills` is the killer's absolute kill count within the TDM round or entire defusal match, or zero for an environmental death. The Toy cumulative ledger credits only reliable local kills and uses `(room, progressRound ?? round, kills)` as its high-water mark; binary render snapshots never earn a second credit. After a resumed `welcome`, the first room view establishes a baseline so temporary AI kills are not backfilled. These additions do not change the binary protocol version or datagram layout.

An RPK `kill` event also reports server-computed `range` in meters, whether the killer was aiming (`ads`), and whether the kill continued a four-second RPK streak (`multikill`). These fields only drive client challenge progress; ordinary kill credit still comes from the same reliable killer/count confirmation. RPK attachment and camo challenges are saved in the player's account progress. They include weapon kills, headshots, ADS and hip-fire kills, 35 m longshots, short-time RPK streaks and match wins. The client sanitizes restored loadouts against those unlocks before sending them to a room.


## Public room directory and quick join

`hello.quick:true` atomically selects and occupies a joinable public room while holding the hub lock. Candidates must have a connected human and fewer than ten reserved human seats, and match requested map/mode filters. Quick join skips unstarted or settled host-policy rooms; fuller eligible rooms take priority, then older creation time and room identifier. If no candidate exists, quick join creates one public automatic room and immediately starts its countdown with filler bots. `create:true` always creates a listed host-policy room and waits for the host's `start`. The server no longer stores a public/private flag. Clients still send constant `public:true` for compatibility with older deployed servers, and room events retain constant `public:true` for older clients. Explicit directory-selected joins never fall back to another room and do not auto-start a host lobby.

Resume credentials take precedence over quick/create flags. An expired or unknown credential returns a session error, never a fresh match. After welcome, the browser caches the assigned room and resume credential with `quick:false, create:false`. Reserved seats count toward directory capacity and matchmaking.

Once an interruption is detected, all recovery attempts share 14 seconds, including retry delays of 0.5, 1, 2 and 4 seconds. Each transport gets at most 12 seconds or its share of the remaining time, whichever is shorter. Recovery requires a valid snapshot containing the local player after `welcome`. If it does not arrive within 5 seconds or the transport deadline, the client tries the next path. Receiving that first snapshot resets the retry budget. The server applies its own seat expiry independently.

The `hello.uid` field is populated only from the B站 Toy SDK profile and is the account key used for one active seat, resume checks, kicks, bans and admission limits. The browser never falls back to nickname, URL data, local storage or player input. Production admission validates the SDK account identifier format before room creation; clients outside the official Toy host cannot enter a protected room.

`GET /api/rooms` returns the current directory:

```json
{"type":"rooms","rooms":[{"room":"A1B2C3D4","hostName":"Alpha","phase":"live","difficulty":"regular","humans":2,"bots":8,"capacity":10,"joinable":true}]}
```

Only public rooms with at least one connected human appear. `humans` includes grace-period reserved seats; `bots` counts filler actors, not AI temporarily controlling a disconnected human. Full rooms remain listed with `joinable:false`. No player IDs, full rosters or resume credentials are included; `hostName` is the public display name. All created rooms use this directory workflow. Room identifiers are internal routing IDs, not invitation codes or authorization credentials; no manual entry, copied invitation, or room-query auto-entry is provided.

`GET /api/rooms/events` streams the same payload in named `event: rooms` SSE messages, immediately and whenever visible summary fields change. Twenty-second comment heartbeats keep the stream alive. Simulation ticks and readiness changes alone do not publish the directory. Each watcher has a coalescing one-slot notification channel; at most 128 watchers are accepted, and request cancellation unregisters the watcher. Both routes reuse exact-Origin CORS validation and disable caching.

The browser subscribes only while the unjoined hall is visible and foregrounded, closes on leaving/background/join, and receives a fresh snapshot on return. URLs are built from the locally approved HTML backend origin, not an origin supplied by remote directory data. A failed directory connection leaves quick join and room creation available; self-signed cross-site deployments retain the manual browser-trust workflow.

## Defusal map and mode state

`GET /api/catalog` exposes only valid map/mode combinations. The current catalog binds hotel/3, sublevel-07/4 and shipment/3 to `tdm`; the `defusal` mode runtime remains preserved in source for future bomb-site maps. These are content versions, not a new transport protocol version.

`gameplay.json` adds `sites`, an object keyed by `A` and `B`. Each value is an array of convex hulls; each hull is an array of planes `[nx, ny, nz, min, max]`. A point belongs to that hull when every dot product `nx*x + ny*y + nz*z` lies in the inclusive min/max interval (0.01 m tolerance). Named `anchors.A` and `anchors.B` lie inside the corresponding site. The server validates hull/plane counts, finite values, nonzero normals, interval ordering and spawn counts before advertising a map.

The client sends reliable `{"type":"defusal-interact"}` to begin or cancel an action. The server chooses plant or defuse from team, site, current bomb and actor position; the client never supplies an action duration or successful completion. Planting takes 3.2 s, defusing 5 s; movement over 0.16 m, death, disconnect or leaving the ground cancels. Defusing additionally requires a 1.8 m distance and clear line of sight. Key H is the canonical interact action, remappable via existing keyboard settings; touch exposes an explicit button and gamepad uses LB.

Defusal `room.modeState` (also included on final `round-end`) contains:

| Field | Meaning |
|---|---|
| `attackingTeam` | Current attacking side, always team index 0; actors and scores swap at halftime |
| `round`, `halftime` | Sub-round number within the match and whether it is after the 12-round swap |
| `planted`, `site`, `bombPos`, `bombRemaining` | Bomb state; position is `{X,Y,Z}`, remaining time is seconds |
| `action`, `actionPlayer`, `actionRemaining` | Empty / `plant` / `defuse`, operating actor ID and seconds remaining |
| `matchFinished`, `lastLabel` | Final-match flag and last resolution label |

The mode emits reliable `defusal-planted` and `defusal-halftime` notifications. Between sub-rounds the room is `over` for four seconds, then starts a three-second countdown automatically. It does **not** send `round-end` or award a completed match for this intermission. Clients must inspect `modeState.matchFinished` before triggering the native final slow-motion and results screen. Match scores and actor statistics persist until first-to-13 or 24 completed sub-rounds (12:12 draw), then the host can start a new match. Late joins remain dead until the next sub-round; ready/start/team commands cannot bypass that wait. Ordinary TDM spawn/settlement behavior is unchanged.

## Input datagrams

Current clients send exactly **25 bytes**, normally 30 packets/second (750 bytes/second of input payload, excluding QUIC/IP overhead). While a write is in flight, the client keeps only the newest pending input so a pause can still send its neutral input. Disconnecting discards pending input. Little-endian wire format:

| Offset | Type | Meaning |
|---|---|---|
| 0 | u16 | Magic `0x4748` |
| 2 / 3 | u8 / u8 | Version `1` / input kind `1` |
| 4 | u32 | Input sequence |
| 8 / 12 | f32 / f32 | Forward / right axis |
| 16 / 20 | f32 / f32 | Yaw / pitch in radians |
| 24 | u8 | Button bits |

The server rejects nonfinite input. For rolling upgrades, the old JSON input format is also accepted, at most 1200 bytes:

```json
{"type":"input","seq":42,"forward":1,"right":0,"yaw":0,"pitch":0,"buttons":2}
```

Sequence numbers increase with 60 Hz prediction steps. Old or implausibly far-ahead sequences are rejected. Axes are clamped and diagonals normalized. Angles are radians. Button bits: jump `1`, sprint `2`, crouch `4`, aim `8`. After 250 ms without fresh intent, movement is released. Reliable actions are independent of movement packet loss.

## Snapshot datagrams

All integers and IEEE-754 float32 values are little-endian. Exact length: `24 + 64 × count`, at most 664 bytes for 10 players. Invalid magic, version, size, nonfinite values or obsolete ticks are discarded.

| Header offset | Type | Meaning |
|---|---|---|
| 0 | u16 | Magic `0x4748` |
| 2 / 3 | u8 / u8 | Version `1` / snapshot kind `2` |
| 4 | u32 | Server tick |
| 8 | u32 | Milliseconds since server start |
| 12 / 13 | u8 / u8 | Phase: lobby `0`, countdown `1`, live `2`, over `3`; player count |
| 14 / 16 | u16 / u16 | Vanguard / Ember score |
| 18 | u32 | Phase time remaining, milliseconds |
| 22 / 23 | i8 / u8 | Winner (`-1` draw) / reserved |

Each 64-byte player entry:

| Entry offset | Type | Meaning |
|---|---|---|
| 0 / 4 | u32 / u32 | Player ID / last accepted input sequence |
| 8–28 | 6 × f32 | x, y, z, vx, vy, vz |
| 32 / 36 | f32 / f32 | Yaw / pitch |
| 40 / 42 / 44 | u16 | Health / magazine / reserve |
| 46 / 48 / 50 | u16 | Kills / deaths / score |
| 52 / 54 | u16 | Respawn / reload remaining milliseconds |
| 56 | u8 | Team |
| 57 | u8 | Flags: alive `1`, crouch `2`, grounded `4`, active actor (human, bot, or grace-period AI) `8`, protected `16`, jump held `32`, filler bot `64` |
| 58 | u8 | Weapon slot — ar `0`, smg `1`, shotgun `2`, pistol `3`, m200 `4`, rpk `5`, acr `6`, vector `7`, scar `8`, mk14 `9` |
| 59 | u8 | Reserved |
| 60 / 62 | u16 / u16 | Fire cooldown milliseconds / reserved |

Local prediction restores the server state and replays intents newer than the acknowledged sequence. Small corrections decay visually; respawns and large corrections snap. Remote players interpolate 100 ms behind estimated server time, including wrapped yaw, stance, weapon and reload state. Names and membership stay on the reliable stream.

Clients can set `hello.shotAcks:true` to receive kind `4` snapshots. These have the same payload as kind `2` followed by one little-endian u32 per player in snapshot order, after the optional zombie entries. This sequence acknowledges processed `shotSeq` commands, including rejections. It resets on connection or resume. The browser subtracts only unacknowledged shots from the authoritative magazine count. Shots may include a matching `weapon` identifier to reject commands for a weapon that is no longer equipped. A shot up to five simulation frames (about 83 ms) ahead of the server cooldown may wait for the next legal firing time, with at most one pending shot per player.

## Bot authority

Bots run only on the Go server. The embedded hotel graph has 119 navigation nodes and links exported from the original renderer. Route planning, line-of-sight target selection, reaction delay, aim error and movement intents feed the same fixed-step movement and weapon rules as humans. Bots use ordinary magazines and reload duration; they can replenish reserve ammo when reloading an empty magazine. They do not bypass world cover, fire cooldown, damage or respawn checks. Reconnecting a human clears AI intent and returns control to that human.
