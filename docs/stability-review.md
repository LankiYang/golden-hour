# Stability Review

Review date: 2026-11-15

## Changes

- Remote character removal disposes per-rig GPU resources and reconciles actors against full snapshots. Shared cached models and materials remain alive.
- Reliable commands and datagram writes have bounded queues and deadlines. Closed receive lanes and silent snapshots enter recovery; the WebRTC fallback drops stale inputs under congestion and reports them as dropped.
- Online prediction uses elapsed time with bounded catch-up. Short jump inputs survive the network send interval, and pause immediately sends neutral input. Join cancellation uses generations to ignore stale async responses.
- Material cache capture checks its full budget before canvas readbacks and serializes one texture at a time. Restore validates the entire pack before allocating textures and can consume records as they are restored.
- Server HTTP reads and SSE writes have deadlines. A failed SSE writer releases its watcher slot.
- Bounded, local-only runtime diagnostics capture script/WebGL/lifecycle events and periodic resource/network samples. Settings > Graphics has a copy action; diagnostics are not uploaded.
- Touch devices now see the joystick/button layout editor before the desktop key reference.

## Evidence

- Chrome mobile emulation, 844x390, completed 10 room enter/leave cycles. Before the resource fix, texture counts rose from 219 to 228, 237, and 246. After the fix, the warmed count stayed at 210 for the remaining cycles; geometry count stayed at 268, rooms and players returned to zero, and no script or resource errors were observed. This is browser emulation, not a physical-phone/OOM reproduction.
- JavaScript heap stabilized around 42 MB after forced GC in this run. Chromium backing storage was roughly 361-386 MB and includes non-JS allocations; it is not a direct measure of a leak or GPU-only memory.
- Touch layout editor was above the fold at 390x844 and 1024x768. The diagnostics copy action produced a 681-byte report in browser verification.
- Go benchmarks on Apple M6: ray 699 ns/op and move 387 ns/op, both 0 allocations; room tick with 1 human and 9 bots 24.95 us/op; route 239.9 us/op. These are local microbenchmarks, not low-end device or production capacity estimates.
- Warm material-cache restore reported a cache hit. Cold startup timing was not treated as comparable because the first run included browser/compiler cold-start effects.

## Verification and limits

- `npm test`: 186 passed.
- `go test ./...` and `go vet ./...`: passed.
- `go test -race -count=1 -p 1 ./...`: no race report, but the mixed WebTransport/WebRTC integration test intermittently timed out with the DataChannel still connecting while ICE was connected. Focused reruns passed twice; the timeout remains an unresolved transport reliability issue.
- `snapshotGaps` counts observed tick gaps. It is not a direct measurement of packet loss. Current diagnostics can identify browser-visible errors and resource trends, but cannot prove an OS-level process kill when the browser leaves no final lifecycle event.
- No physical low-memory phone, Safari crash reproduction, WAN packet-loss test, or production server load test was available. No single user crash cause is established.

## Local preview

The reviewed local build is served at `http://localhost:8080/`; its WebTransport endpoint is local-only. No production deployment, Toy upload, or GitHub commit was performed as part of this review.

## PvP melee and allegiance follow-up

The online adapter previously replaced native melee with a no-op, and the server had no melee command. Native contact now sends aim/tick on the reliable lane; Go applies the native reach/cone/damage, cover, protection, team and cooldown rules and the ordinary kill/score settlement. Touch melee is enabled online. Character palettes are now relative to the viewer (blue ally/red enemy), while HUD actors retain authoritative team IDs. Changing the viewer's team invalidates old palettes; exiting restores the native player's original team.

Validation: 189 JavaScript tests, full Go tests and vet passed; `go test -race ./internal/game` passed. Real WT/RTC mixed transport tests confirmed melee damage in both directions. Two Chrome touch-emulated clients, including a mid-round join, used keyboard V and the touch melee button to kill the opposite human and receive kill-counter updates. Controlled positions were arranged only in an ignored, loopback-only test harness; production has no test control endpoint. Both views verified model palettes for human/bot allies/enemies, enemy name styling when aimed at, minimap allegiance and zero script errors. This does not replace physical mobile-device testing.

## 2026-11-15 release review

- Fixed a release blocker found in review: the Toy packager's default API origin was empty, which disabled multiplayer in the uploaded page. The default now targets `https://cod.apikeygame.top:8008`, and a regression test verifies the built page contains it. The explicit public package still contains only allowlisted runtime files.
- `node --test client/*.test.js tools/*.test.mjs`: 197 passed. `go test ./...`, `go vet ./...`, and the final `go test -race ./...` passed. An earlier race run intermittently timed out in `TestMixedWebTransportAndWebRTC` with ICE connected and the data channel still connecting; a focused three-run retry and the later full race run passed without a race report. Treat mixed-transport setup reliability as an open risk.
- Toy Doctor found no errors. Its only warning is that 36 JS/CSS assets lack content-hashed filenames, so returning visitors may redownload those files after an update.
- Toy preview `https://www.bilibili.com/toy/preview/author_wFRYDQW7/index.html` loaded the native menu and input-device selector. The multiplayer lobby's live room list loaded from the production service. No room was joined or created. A 320x568 emulated viewport had no horizontal overflow; the room list was below the initial fold and remains reachable by scrolling. This was not a physical phone or controller test.
- The production host currently serves `cod.apikeygame.top:8008` with a publicly trusted certificate and accepts the Toy origin. At the read-only check it was healthy with 6 players and 1 room. Direct CLI HTTPS probes from this Mac intermittently reset, while the Bilibili preview successfully loaded the live room list. Do not restart while any players or rooms remain.
- The submitted Toy update passed review: `mylist` reports `published`, and the public shell now points to version `54263300497408-v49221`. Its served `index.html` has the submitted bundle hash `5c5c112f76f1017784126e6912e239ad779110ce9c2b0c3a91c54f8f386d2af3` and multiplayer origin `https://cod.apikeygame.top:8008`.
- The matching Go candidate was staged and built on Ningbo without changing the active app link or service: release `/opt/golden-hour/releases/toy-review-5c5c112-20261115`, binary `/opt/golden-hour/bin/golden-hour-server-toy-review-5c5c112-20261115`, SHA256 `6314204d943ac7d42cac5a715825644cc485b5b4e60a169044b0e6f077780bf0`. Source archive SHA256 is `5480277c70f0a75012a03d199ab6a383c3abb3f8e74d61bdfc69745bc1e76a9e`.
- The user explicitly accepted interrupting live matches. On 2026-11-15 12:14 CST, production was switched to `/opt/golden-hour/releases/toy-review-5c5c112-20261115` and `/opt/golden-hour/bin/golden-hour-server-toy-review-5c5c112-20261115` (SHA256 `6314204d943ac7d42cac5a715825644cc485b5b4e60a169044b0e6f077780bf0`). The running `/proc/<pid>/exe`, systemd `ExecStart`, and active app symlink were checked against these paths. The service returned healthy with 0 players / 0 rooms; TCP/UDP 8008 and UDP 8009 listened; server-local TLS hostname validation, Toy-origin API config/CORS and empty room directory passed.
- Rollback material is at `/opt/golden-hour/backups/deploy-toy-review-5c5c112-20261115-retry1/`; it records the old app target `/opt/golden-hour/releases/toy-growth-d7efdce-20261114` and old effective unit. A first attempt automatically rolled back before the corrected retry; it did not leave the old target active. The successful systemd override is sourced at `ops/zz-toy-review-release.conf` and installed as `/etc/systemd/system/golden-hour.service.d/zz-toy-review-release.conf`.
- Subsequent server-local health showed 5 players / 1 room, and the room list included an active joinable public match, confirming that players reached the new service. The public Toy page serves the submitted bundle hash and API origin. Public TCP requests from this maintenance Mac and browser still reset, so independent public `curl` of the server was not verified in this final step. Re-test real WT and RTC combat from a player browser.
