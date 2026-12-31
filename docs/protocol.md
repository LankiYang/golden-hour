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

新建席位时，`hello.primary` 可指定主武器 ID。服务端在出生前应用选枪和配件。快速加入或中途入场时，即使首帧早于 `equip`，出生后的快照也会反映实际武器和弹匣余量。重连保留席位当前的持枪、配件和余弹，忽略新 `hello` 中的选枪和配件。

省略 `primary`、填写未知 ID 或副武器 `pistol` 时，默认使用 `ar`。对战模式还会按上表检查 `hello.weaponProtocol`，超出支持范围时也用 `ar`。合作模式按已登记的主武器选枪，供弹遵循模式规则。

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
{"type":"hello","name":"Bravo","uid":"<SDK UID>","quick":true,"weaponProtocol":3,"primary":"vector","roundStats":true}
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

Both teams always contain five actors: filler bots are ready automatically. Explicit creation uses `startPolicy:"host"` and stays in the lobby until the host sends `start`; quick join creates an `automatic` room and starts its three-second countdown only when no eligible running room exists. `ready` does not override host authority. Human joins replace filler bots on the assigned team; joining a live/countdown room does not reset its scores or timer. In defusal, a late join waits until the next sub-round. Leave/expiry restores a filler. Bots cannot host. A room is removed when its last human leaves or expires, even if bots remain. Team changes are forbidden during active play and defusal intermissions. Weapon IDs follow the [snapshot slot table](#snapshot-datagrams). A shot supplies aim and the last observed server tick, never a victim, origin, damage or hit conclusion. The server verifies phase, life, cooldown, reload, ammunition, solid cover and hitboxes. Target rewind is capped at 12 ticks / 200 ms; shooter origin always comes from the current server state.

On creation, optional `hello.difficulty` selects the native single-player bot profile: `recruit`, `regular`, `hardened`, or `veteran`; omitted/invalid values use the native default `regular`. The native menu sends its existing difficulty setting. Quick join uses it only when creating a new room; joining or resuming an existing room cannot change that room's difficulty. `room.difficulty` and directory summaries expose the effective value. This is a room-wide AI rule, not a client-supplied damage multiplier. Native bot profiles and unchanged JavaScript aim fixtures are exported with `npm run export-bots`; Go tests bind both to the actual renderer hash. Bot combat restores vision/LOS, reacquisition reaction, smooth aim, short bursts, native spread, and difficulty-scaled distance falloff. Human ballistics, physics and hitboxes follow the existing PvP rules. PvP does not offer grenades, dogs or penetration.

Only the local solo TDM worker advertises `modeState.grenadesPerLife`. It receives `throw-grenade` with `round`, `yaw` and `pitch` at animation release. It replies with `grenade-stock` (`remaining`) and sends `grenade` positions (`id`, `pos`, optional `bounce` or `explode`). Damage and kills use the existing events with weapon `frag`. These commands and flight events stay inside the browser.

`melee` carries only aim and the last observed server tick, sent at the native animation's contact frame (185 ms). The server uses the same 200 ms target rewind cap, a 2.2 m reach and 0.55 aim dot threshold, checks solid cover, friendly fire and spawn protection, and deals the native 150 damage to the nearest eligible enemy. Swings are at least 450 ms apart and retain 265 ms recovery after contact. Melee interrupts reload, does not require or consume ammunition, and uses ordinary damage/kill/score/round settlement. Its confirmations contain `weapon:"melee"`. Native melee controls are available on desktop and touch in PvP.

Server event types: `welcome`, `loadout`, `actor-gear`, `room`, `round-start`, `live`, `spawn`, `reload`, `equipped`, `damage`, `kill`, `round-end`, `pong`, `left`, `error`. These events are reliable and ordered. `room` is the full ten-seat membership, readiness, host and rules view, including boolean `public`. Each member includes `bot`; filler bots have `bot:true, connected:true`. A disconnected human retains `bot:false, connected:false` while AI temporarily controls their actor. `left` confirms removal before session closure. Slow readers are disconnected without blocking the simulation.

Remote `shot` effects use a separate bounded queue. With `hello.cosmeticDatagrams:true`, WebTransport and WebRTC carry them as 36-byte packets on the state lane. Other peers and all WebSocket peers still receive the JSON `shot` event when there is capacity. The shooter already plays their own gun effects. Damage and kill confirmations stay on the reliable lane and have priority over queued gun effects. Clients must tolerate missing gun effects and tolerate effects and confirmations arriving in either order.

The little-endian shot packet uses magic `0x4748` at offset 0, version `1` and kind `3` at offsets 2 and 3, actor ID (u32) at offset 4, and the snapshot weapon index (u8) at offset 8. Bytes 9–11 are reserved. The remaining six f32 values are the three origin and three direction coordinates.

`hello`, `equip`, and `loadout` accept `m200Build` and `rpkBuild` with attachment IDs for `optic`, `muzzle`, `underbarrel`, `magazine`, and `stock`. Unknown IDs resolve to factory parts. The server calculates magazine capacity, reserve, reload time, range, aim precision, and movement from those IDs. Changes during an active round apply at the next spawn. `welcome` and `loadout` events return the active builds and individualized `weapons`, so reconnecting clients can restore the active configuration. The M200 extended magazine uses 8/40 rounds and a 3.164 second reload; its fast magazine uses 5/25 rounds and a 2.324 second reload. The RPK uses a 40/120 factory magazine at 600 RPM; the 75-round drum uses 75/150 and adds one second to reload, while the fast magazine keeps 40/120 and shortens reload by 20%. Its base damage is 22→15 with a 26→125 meter falloff, so its sustained fire and large reserve compensate for lower per-shot damage.

`room`, `round-start`, `kill` and `round-end` include the monotonically increasing room-local `round` number (zero before the first round), plus `progressRound`. TDM uses the same value for both. Defusal increments `round` for each sub-round but keeps `progressRound` equal to the first sub-round's number throughout one match, including halftime. `kill.kills` is the killer's absolute kill count within the TDM round or entire defusal match, or zero for an environmental death. The Toy cumulative ledger credits only reliable local kills and uses `(room, progressRound ?? round, kills)` as its high-water mark; binary render snapshots never earn a second credit. After a resumed `welcome`, the first room view establishes a baseline so temporary AI kills are not backfilled. These additions do not change the binary protocol version or datagram layout.

An RPK `kill` event also reports server-computed `range` in meters, whether the killer was aiming (`ads`), and whether the kill continued a four-second RPK streak (`multikill`). These fields only drive client challenge progress; ordinary kill credit still comes from the same reliable killer/count confirmation. RPK attachment and camo challenges are saved in the player's account progress. They include weapon kills, headshots, ADS and hip-fire kills, 35 m longshots, short-time RPK streaks and match wins. The client sanitizes restored loadouts against those unlocks before sending them to a room.

### 第三人称武器外观

完整联机引擎在首次连接和重连时声明 `hello.actorGear = true`。服务端只向选择此能力的客户端发可靠消息，保留二进制快照格式。以下示例中，玩家 7 正拿着装有扩容弹匣的手枪。

```json
{"type":"actor-gear","room":"example","round":3,"actors":[{"id":7,"weapon":"pistol","deaths":1,"build":{"magazine":"ext"}}]}
```

- 开局或恢复席位时有非默认配件才发送初值。倒计时和战斗中按快照节奏检查变化，相同内容不重复发送。没有 `seat` 的消息替换当局全部外观。最后一名使用改装枪的玩家收枪、断开或阵亡时发送 `actors: []`。没有订阅时跳过检查。
- 如果只有一人变化、变化后仍有至少两人使用改装武器，服务端可以给已经收到上一份名单的连接附上 `seat`。此时 `actors` 中只有该席位的一条新记录，或用空数组单独移除此人。它只覆盖指定席位，不能新建名单。进入新回合、恢复连接、多人同时变化或前一次入队失败时均按完整名单处理。
- 名单按席位编号排序，包含自己。仅发送在线、存活的真人当前所持武器的非默认配件 ID。人机代管、待复活方案、收起的另一把枪、迷彩和成长数据均不在名单里。联机开火和换弹仍由服务端实际装备决定。
- 客户端只接收本房间、本回合的消息。加载过程中仅保留最后一份，重连会清空旧名单。按每帧的席位、存活状态、武器和死亡次数匹配。没有数据或无法解析、加载时使用原厂模型。对方更换配件不改变自己的第一人称武器、计数或存档。

### 个人射击统计

客户端通过 `hello.roundStats: true` 开启统计，重连时需再次声明。同局复活或重连保留已累计的数值，新一局随击杀数清零。服务端在该玩家的结算消息中附加私有字段 `round-end.shotStats`，例如 `{"shots":20,"hits":8,"head":2}`。计数保存在席位内存中，不增加广播次数、快照字段或存档记录。

| 字段 | 服务端计数口径 |
| --- | --- |
| `shots` | 开启统计期间，玩家本人实际扣弹出膛的次数，含致胜一枪 |
| `hits` | 其中至少命中一个敌方玩家、人机或合作模式感染者的次数 |
| `head` | 其中至少有一颗弹丸命中头部的次数，无需击杀 |

同一发霰弹即使命中多个目标，三个计数各最多加一。被拒绝或过期的请求、AI 接管期间的开火、近战和手雷均不计入。三个值均为非负整数，满足 `head ≤ hits ≤ shots`。未开启统计或旧服务端未返回该字段时，客户端按统计缺失处理，不用本地枪效或 `shotAck` 推算命中率。

若断线时错过结算，恢复原席位且房间仍停留在该局结束状态时，可从私有字段 `welcome.completedShots` 取回统计，例如 `{"round":3,"shots":20,"hits":8,"head":2}`。该局结算时和重连时均须开启统计。新加入者和原先未统计的席位不会收到此字段，已开启但未开火的席位返回三个零。客户端核对房间、席位和 `room.round` 后用于展示，服务端不重发 `round-end`，客户端不重复结算。

正式主路径与试用引擎均可声明 `roundStats`，使用 Go 本地模拟的单人训练也复用相同字段。`head` 统计有效出膛中存在头部命中的次数，战报的爆头勋章只统计致死的头部击杀。缺失数据时开火数与精准度都显示「—」，明确未开火显示 0 和 0%。枪械连杀单独按席位与操作者划分，代打实际产生击杀后不把此前或代打期间的连杀传给下一位操作者。代打没有击杀且本人仍在原来的四秒窗口内时，原有连杀仍然有效。

### 合作队友倒地状态

合作模式每 0.25 秒向各连接发送 `coop-state`。可选字段 `downed` 是仍在救援时间内、在线且与接收者同队的倒地队友编号，按升序排列，不含自己。读到新状态时，用本轮名单替换上一次名单。空名单会省略该字段。自己的倒地剩余秒数仍由 `self.down` 给出。中途加入和重连无需等候下一次伤害事件。

## Public room directory and quick join

团队死斗及继承其规则的变体与热点争夺一样，在结束后保留 4.6 秒结果窗口。期间快速匹配跳过该房间。直接加入自动房或房主请求再战时，服务端只排队一次，窗口结束再开局。手动房直接加入仍须由房主发起。此窗口与爆破的小局间隔相互独立。

在使用这一规则的房间中，结算后新入座的玩家尚未参赛。服务端向这一席位发送 `phase="lobby"`、零比分、零个人战绩和 `winner=-1` 的房间消息与快照。其余参赛者继续接收 `over` 和成绩，公开列表仍显示实际房间阶段。快照保留现有节奏、编号和协商的压缩方式，避免等待房主时连接误判为中断。原席位重连保留自己的视图，下一局统一进入倒计时。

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

## Map discovery and reuse

`GET /api/catalog` lists the map and mode combinations accepted by this server. Use the actual catalog to populate the lobby. The current development build has nine team deathmatch maps. Hotel, Terminal and Nuketown also support hardpoint. Servers built with the stadium content can additionally offer `cordon` and `cordon-relay`. See [maps and modes](maps-and-modes.md) for the content inventory.

| Field | Where it appears | Scope |
| --- | --- | --- |
| `version` | Per map in the catalog | Content compatibility of the level |
| `sceneSHA256` | Scene descriptor, where present | Existing scene asset validation |
| `dataRevision` | Per map in the catalog, optional | First eight bytes of SHA-256 over the public map JSON before compression, rendered as 16 lowercase hex digits |
| `catalogRevision` | Catalog root and `GET /api/config`, optional | Same calculation on the public catalog including all map revisions, before adding the catalog revision field |

The digest input includes the JSON encoder's trailing newline. These fields identify cached content. They do not grant access to a room or change the snapshot codec. A client that receives a map revision requests `GET /api/maps/<mapId>?v=<version>&rev=<dataRevision>`. The server continues to accept version-only requests from older clients. An explicit stale revision or an incompatible version paired with it returns HTTP 409 with `Cache-Control: no-store`. A matching, versioned response is immutable. Catalog and map responses support gzip and vary on `Accept-Encoding`.

Each fresh join already loads the connection configuration with caching disabled. The client compares the optional directory revision before consulting its in-page map cache. An outdated catalog, an incompatible descriptor and a 409 share a single forced catalog refresh. If the refreshed directory still conflicts with the configuration, loading stops and the user can rejoin. Transient reconnects to an existing seat retain the active session. Local training has its own matching static content and requires no public map API.

## Defusal map and mode state

The `defusal` runtime remains available in source for maps with bomb sites. It is absent from the current public catalog.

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

Clients can set `hello.shotAcks:true` to receive kind `4` snapshots. These have the same payload as kind `2` followed by one little-endian u32 per player in snapshot order, after the optional zombie entries. This sequence acknowledges processed `shotSeq` commands, including rejections. It resets on connection or resume. The browser subtracts only unacknowledged shots from the authoritative magazine count. Shots may include a matching `weapon` identifier to reject commands for a weapon that is no longer equipped.

### 开火缓冲与确认

服务端按 60 Hz 模拟，缓冲窗口为 5 个 tick 加 1 微秒（约 83.334 毫秒），其中 1 微秒用于容纳计时取整误差。满足其他开火条件时，冷却剩余不超过 1 微秒可立即开火。剩余时间大于 1 微秒且不超过窗口时，每名玩家最多暂存一发，超出窗口的提前请求会被拒绝。

暂存请求从原定开火时刻起算，处理延迟超过同一窗口即过期。对非零 `shotSeq`，服务端忽略重复及更早的序号，暂存期间 `shotAck` 停在该发的 `shotSeq - 1`。确认序号推进只表示请求已处理，实际扣弹看快照，命中看可靠的 `damage` 或 `zombie-hit` 事件。

## Bot authority

Bots run only on the Go server. The embedded hotel graph has 119 navigation nodes and links exported from the original renderer. Route planning, line-of-sight target selection, reaction delay, aim error and movement intents feed the same fixed-step movement and weapon rules as humans. Bots use ordinary magazines and reload duration; they can replenish reserve ammo when reloading an empty magazine. They do not bypass world cover, fire cooldown, damage or respawn checks. Reconnecting a human clears AI intent and returns control to that human.
