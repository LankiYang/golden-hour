# Performance measurements

[Server simulation and lobby benchmark, 2026-12-13](benchmarks/server-20261213.md)

Measured locally on Apple M6 (darwin/arm64), Go 1.27.4. These numbers measure CPU code on this machine; they are not a low-end device FPS guarantee. Both runs use the same hotel map and benchmark code in `internal/game/performance_test.go`. Background load and compiler warmup affect timing.

| Benchmark | Before | After | Allocations before → after |
|---|---:|---:|---:|
| Hotel ray query | 6026 ns | 669 ns | 0 → 0 |
| Hotel movement step | 2055 ns | 367 ns | 17 → 0 |
| Room tick, 1 human + 9 bots | 112318 ns | 32919 ns | 89 → 3 |
| Hotel route | 532483 ns | 213698 ns | 6 → 6 |

Movement now allocates zero bytes per step (previously 2230 B); room ticks allocate about 1619 B instead of 15620 B. Route improvements come from faster collision/visibility checks; the route algorithm is unchanged. Room measurements average a long running simulation, so combat/navigation workload varies over time.

The former input path serialized JSON 30 times/second. The new path writes 25-byte binary inputs from one reusable buffer and validates finite floats before applying them. Snapshot payload stays 664 bytes for ten players at 30 Hz, about 19.9 KB/s per client before transport overhead. Reliable shots, room messages and retransmissions add traffic; these are payload budgets, not a measured WAN bandwidth or latency result.

Browser checks use the app's bounded local diagnostic report (`#gh-performance`). It samples actual render intervals instead of monitor RAF frequency. `renderSubmitMs` is CPU time submitting the renderer, not GPU timer-query time. Menu and pause FPS are deliberately capped and must not be treated as gameplay speed. Earlier measurements from different camera views/round phases are not comparable FPS benchmarks.

Correctness checks compare 3000 random hotel rays and 3000 collision positions against a full collider scan, test stamp rollover/deduplication, and compare 1800 JS prediction steps against the full-map candidate path. Binary fixtures are shared between Go and JS tests; the real two-client HTTP/3 integration test sends binary movement and waits for an acknowledged movement snapshot.

Browser verification on 2026-11-13: original native menu/settings, 1 human + 9 server bots, live medium quality at 1088 × 612. A foreground gameplay sample measured 60 FPS, mean 16.66 ms, p95 19.8 ms; the renderer reported 357 calls / 2.04 million triangles for that frame. Actual device: `ANGLE Metal Renderer: Apple M6`, WebGL 2, software renderer false. Binary inputs had 370 packets / 9250 bytes, acknowledged sequence 740; 780 snapshots arrived. This is a post-change sample of one camera view, not an FPS uplift ratio against a matched pre-change run. Low quality was also verified at 896 × 503 with no rendering errors; its pause view is capped at 20 FPS.

Validation passed: Go tests, Go race tests, Go vet, nine Node tests, binary HTTP/3 integration, and an exact replay/idempotence check of the guarded renderer patches. Test rooms were removed after verification and the rebuilt local service was left running.

## Startup cache and pre-baked assets

Additional measurements on the same Apple M6 browser at 1280 × 720, with the same saved SMG loadout and automatic/medium quality:

| Startup stage | Before | New build, no local material cache | Repeat load, material cache hit |
|---|---:|---:|---:|
| Navigation → ready | 6782 ms | 4460 ms | 3692 ms |
| Material preparation | 537 ms | 563 ms | 42 ms |
| Armoury preparation | 2253 ms | 96 ms | 86 ms |
| Live weapon icon baking | 1366 ms | 0 ms | 0 ms |

These are individual local samples, including the existing loading UI and at most 100 ms of diagnostic polling delay. They are not a WAN or low-end device guarantee. Repeat loading was about 46% faster in this run. Its resource timing report showed 0 transferred resource bytes (navigation HTML excluded), while the material cache read took 77 ms. The first new build transferred about 1.62 MB of resources; the gzip game bundle is about 1.00 MB instead of 2.8 MB uncompressed.

The shipped pack contains the native weapon silhouettes/cards and ten camo previews, bound to the bundle SHA-256. GPU image baking no longer repeats at startup. About 154 MiB of derived RGBA material pixels is stored in IndexedDB during idle time, bounded to 160 MiB and replaced after bundle changes. Texture classes, colour space, UV transforms, wrapping/filtering and anisotropy limits are restored; WebGL objects and driver binaries are recreated per context. Unsupported storage, invalid cache data, expired versions and network pack failures fall back to the original generators.

Additional checks cover compressed/conditional HTTP responses, immutable version URLs, source/private-file exclusion, obsolete asset versions, binary/canvas texture round trips, shared texture references, corrupt data, and pre-baked asset hashes. All 13 Node tests and Go tests/race/vet passed. Native gunsmith/camo previews and the ten-actor WebTransport match were verified after a material-cache hit without console errors. Renderer/startup patches reproduce exactly from the original bundle and can be rerun safely.

## Effects-first rendering (2026-11-14)

Windows Chromium, Intel Iris Xe / ANGLE Direct3D11 hardware rendering. The phone rows emulate Android/Bili UA, touch input and DPR 3 on that same desktop GPU; they are not measurements from a physical phone. Both builds render the same stationary lobby camera and ten-actor training scene, with simulation paused. Each tier has 20 warmup renders followed by 48 samples at a simulated 1/60-second render step. GPU time uses `EXT_disjoint_timer_query_webgl2`, rejecting disjoint results; CPU submission time is a separate measurement. All comparisons force 100% render scale and verify identical drawing-buffer dimensions, rather than comparing the former tier-dependent resolution defaults.

| Surface / effects tier | Drawing buffer, before and after | Mean GPU before | Mean GPU after | Change |
|---|---|---:|---:|---:|
| Desktop / low | 1280 × 720 | 20.221 ms | 18.295 ms | −9.5% |
| Desktop / medium | 1280 × 720 | 31.560 ms | 21.125 ms | −33.1% |
| Phone emulation / low | 844 × 390 | 15.112 ms | 15.055 ms | −0.4%; effectively unchanged |
| Phone emulation / medium | 844 × 390 | 22.192 ms | 17.673 ms | −20.4% |

These are matched camera GPU-cost samples, not foreground gameplay FPS or a whole-map speedup guarantee. CPU submission did not improve consistently, especially in phone emulation. Low tier already disabled most post-processing before this change, so its remaining benefit is limited. Medium tier removes MSAA, bloom, floor reflection and volumetric/light-shaft work; mean `renderer.render` invocations per sampled frame decrease from 25.333 to 6 on both surfaces. Low/medium shadows now use 512px at 5 Hz / 1024px at 10 Hz. Basic environment fill and six important local lights remain, while four decorative point lights are hidden; high/ultra restore all ten local lights.

Resolution is a separate persisted 50%–100% slider, defaulting to 100% in CSS pixels, independent of DPR and effect tier. At 80%, low, medium, high and ultra all retained the same 1024 × 576 buffer on the desktop viewport. Re-selecting the same quality and changing only scale preserved composer identity. Actual keyboard interaction set the slider to 75%, produced 960 × 540, saved it and restored the same value/buffer after reload. Restaurant, conference and pool views were inspected with their decorative lights disabled; the image remained readable and WebGL reported no error.

Automatic adaptation preserves current scale while reducing effects first. Only sustained slow foreground gameplay at low effects may reduce scale in 0.1 steps to 0.7; a user-selected lower scale is not raised. Menu/background/manual modes do not downgrade. Renderer patches are part of the guarded optimization pipeline; startup assets must be re-baked after changing the distributed bundle.

Final verification: all 115 JavaScript tests passed. Replaying all 18 effects patches from the pre-change bundle reproduced the shipped renderer byte-for-byte; rerunning `npm run optimize` was a no-op. Startup assets were re-baked for SHA-256 `abb535cde8a364e91370f101eae7f87329adfc548e6e15620f7129bfaa7fba76`, and both generated packages carried that hash. Actual final-package UI verified the separate effect/resolution controls and Chinese descriptions. Live ten-actor training at 100% scale verified desktop keyboard movement and firing (30 → 29 rounds, 1280 × 720), plus emulated phone simultaneous touch-stick movement and firing (30 → 28 rounds, 844 × 390); touch contacts cleared after release. Both surfaces had no recorded runtime errors and WebGL returned no error. The phone retained its bounded startup profile, pre-baked armoury and no desktop material-cache write. This iteration does not upload/review the Toy package or update the running Go service.

## Startup caching and deterministic asset baking — 2026-11-14

Measured on the same Mac using headless Chrome, a 1280×720 desktop viewport and an 844×390 touch viewport with CDP CPU throttling at 4×. Each profile uses a fresh isolated browser context for the cold load, then reopens the page with its HTTP/IndexedDB cache retained for the warm load. The finish condition includes the native ready state, shader preparation, nine training bots and the installed multiplayer menu. Work was not deferred to the first training click. These are local-server samples, not physical-phone or public-network guarantees.

| Profile | Before | After | Reduction |
|---|---:|---:|---:|
| Desktop, cold | 5.220 s | 3.724 s | 29% |
| Desktop, warm | 4.806 s | 3.082 s | 36% |
| Touch / CPU 4×, cold | 18.702 s | 12.718 s | 32% |
| Touch / CPU 4×, warm | 16.514 s | 10.177 s | 38% |

The desktop material pack contains 81 textures / 161,497,100 bytes. A real Chromium IndexedDB write failed because its single serialized value exceeded 133,169,152 bytes. Textures now use separate records with an atomic manifest/write and a single snapshot transaction on read. Real-browser checks verified a warm hit, rollback after a synchronous DataCloneError, rejection of a missing texture, and refusal to read the desktop pack under the mobile byte budget. Mobile uses a separate profile key and 72 MiB cap for its 69,533,708-byte reduced pack; it does not deserialize desktop pixels.

The original renderer exports both teams' complete skinned geometry, exact actor texture pixels and default AR/SMG/shotgun grip poses. Startup restores those CPU results while retaining native skeletons, shaders and animation code. Mesh arrays are deduplicated by exact values; pixel prediction is lossless, including alpha, and reduces the optional binary's gzip transfer to 4,041,066 bytes. The independent 25,088-byte grip JSON transfers as 5,334 gzip bytes and receives higher download priority. Full assets download during hotel construction; the join at the operator stage adds at most 75 ms. Missing, late, invalid-version assets and non-prebaked configurations use the original generator. GPU programs remain browser/context-owned.

Desktop material painting fell from 607 ms to 44 ms on a warm load. CPU 4× warm painting fell from 2,155 ms to 103 ms, and weapon assembly from 5,586 ms to 2,192 ms. Hotel dressing/detailing and other native construction still account for much of the remaining time. A separate 10 Mbps / 50 ms latency / CPU 4× cold-load check completed in 18.3 s with all prebaked assets and nine bots; blocking both new asset URLs still completed through the procedural fallback. Those checks validate constrained-network behavior, not a matched network speedup comparison.

Verification: 140 JavaScript tests and focused Go static asset/cache/compression tests passed. Real-browser model arrays, actor pixel hashes, sampler settings and grip transforms matched the original. A live WebRTC match retained real pointer lock, native sprint cadence, movement and shooting (30 → 26 rounds), without recorded page errors. This does not rerun or resolve the previously observed intermittent Go mixed-transport handshake test. Renderer SHA-256: `5a9656fcdfa86ec7642e2390b39b86529803366f2b6ad819e15b894d5ec0a9d8`. Local service/package updates do not publish the GitHub, public server or Toy version.
