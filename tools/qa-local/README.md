# 本地整合实测

这些工具启动真实 Go 游戏和 Chromium 客户端，测试房间、地图、武器和存档兼容。所有服务仅监听 `127.0.0.1`。浏览器内注入合成身份和隔离的 Toy 云接口，**不代表真实 B站授权、真实云存储或公网链路验收**，也不修改线上数据。生产构建不包含此目录；不要将测试控制端口映射到公网。

## 准备

在仓库根目录使用 Go、Node.js，并安装项目依赖与测试浏览器。Playwright 仅供本地验收，不写入游戏生产依赖：

```sh
npm ci
mkdir -p .local/integration
npm install --prefix .local/qa --no-save playwright
.local/qa/node_modules/.bin/playwright install chromium
export GH_PLAYWRIGHT_MODULE="$PWD/.local/qa/node_modules/playwright/index.mjs"
```

已有 Playwright 时也可将 `GH_PLAYWRIGHT_MODULE` 指向其 `index.mjs`。已有 Chrome 时可选设置 `GH_CHROME_PATH`，例如 macOS 的 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`；否则使用 Playwright 安装的 Chromium。

## 独立渲染和画面对照

以下检查直接从工作区读取资源，无需启动 Go 测试服。请在仓库根目录执行，计时期间避免并行运行其他图形测试。

```sh
node tools/qa-local/renderer.mjs
node tools/qa-local/renderer.mjs --baseline=ff21252 --frames=9 --exact
node tools/qa-local/renderer.mjs --baseline=ff21252 --quality=ultra --out=.local/integration/renderer-ultra
```

第一条检查当前版本。第二、三条从本机 Git 读取解耦前的场景加载代码，与工作区版本共用一个 Three.js r180、一个 WebGL 上下文和同一份 Favela GLB。两版固定使用 640×360、相同相机和光照，交替测量公交站、窄巷、山顶。默认 high 每三帧刷新一次阴影，ultra 每两帧刷新一次，模拟 60 Hz 时间线上各档位的动态阴影预算。`--frames` 指每个机位、每个版本的计时帧数，须为刷新间隔的正整数倍。

默认产物在 `.local/integration/renderer/`，包括同机位 PNG 和 `report.json`。用 `--out=目录` 指定输出。当预期两版画面完全一致时，增加 `--exact` 可要求三个机位、两种阴影状态的 RGB 像素差均为零。ultra 的材质过滤有意改变了像素，因此只记录差异。

默认沿用 Three.js 的原生排序。异步贴图解码可能使材质 ID 的生成顺序变化，即使同版复测，等深表面也可能有少量像素差异。遇到这种情况请保留原始报告，另加 `--stable-capture --exact --out=.local/integration/renderer-stable` 复验。该选项只在预热截图时按场景遍历顺序固定不透明材质的排序键。计时帧和独立入口始终使用原生排序。

报告分别统计刷新和复用阴影的帧，提供渲染调用、提交三角形数、耗时均值和中位数。`submitMs` 计至 `render()` 返回，`ms` 还包含单像素同步读回。Chromium 使用 SwiftShader 软件渲染，场景中没有角色和游戏后处理，耗时不可换算为玩家设备的帧率。

`--scope=benchmark` 只测游戏场景适配器。用 `--scope=viewer` 单独测试 `renderer.html`，检查 Three 实例、独立加载、静态阴影复用、空闲停绘、切换机位、WebGL 上下文丢失和恢复、场景卸载。默认执行两项。

## 运行

先在一个终端启动测试服：

```sh
go run ./tools/qa-local
```

HTTP 为 `127.0.0.1:18095`，控制接口为 `18096`，WebTransport 为 UDP/TCP `18468`，WebRTC 为 UDP `18469`。证书由项目本地工具生成在被忽略的 `.local` 目录。控制接口能调整本地房间状态，仅用于缩短回合、固定射击目标；它不属于生产服务器。

再在另一个终端**依次**执行（同时运行会争抢浏览器前台，影响输入与自动暂停）：

```sh
node tools/qa-local/transports.mjs
node tools/qa-local/shots.mjs
node tools/qa-local/flows.mjs
node tools/qa-local/training.mjs
node tools/qa-local/weapons.mjs
node tools/qa-local/layouts.mjs
```

每个脚本失败均以非零状态退出。`transports.mjs` 和 `shots.mjs` 将结果写到终端，其他脚本的 JSON 报告和截图在 `.local/integration/`，不提交 Git。按 Ctrl+C 停止本地测试服。

`transports.mjs` 默认要求房主使用 WebTransport、访客使用 WebRTC。在没有可用 ICE 候选地址的环境中，可运行 `EXPECT_GUEST_TRANSPORT=websocket node tools/qa-local/transports.mjs`，此时访客仍优先请求 WebRTC，只有实际回退到 WebSocket 才通过。该结果只覆盖回退链路。掉线期间人机会接管角色，恢复后的首枪以当时的权威弹量为准。

需要渲染的脚本在独立浏览器上下文中预设低画质、50% 渲染分辨率并关闭抗锯齿，保持布局测试的视口尺寸。软件渲染下酒店场景首次加载可能超过 30 秒，建房最多等待 90 秒。双客户端多地图验收需要更长时间，`flows.mjs` 每完成一张地图会打印地图 ID。

使用 `TDM_MAPS=killhouse,rust,crash,favela node tools/qa-local/flows.mjs` 可在同一对客户端依次验证四张团队死斗地图，覆盖对局退出后的场景切换。两端都要观察到同一条人机击杀和计分消息，才会用控制接口提前结束回合。

软件 WebGL 的截图读回超时时可设置 `GH_QA_SKIP_SCREENSHOTS=1`，保留两端实战、渲染三角形、结算与退房断言。两端共用 CPU 导致渲染阻塞时可加 `GH_QA_SOFTWARE_GL=1`，缩小视口并在实战期间将每帧回调延后 800 毫秒。该选项仅用于验证流程，不能用来评估帧率、输入延迟或射击同步。

可用 `SINGLE_MAP=terminal node tools/qa-local/flows.mjs` 单独复测一张 TDM 地图，报告的 `scope` 会列出完整目录和本次选择。省略该变量时会检查全部 TDM 地图。`shots.mjs` 也接受 `SINGLE_MAP`，默认使用酒店，射击、换弹和重连断言对所有地图相同。

| 脚本 | 验证内容 |
|---|---|
| `transports.mjs` | 运行浏览器实际网络模块，跳过 WebGL，检查协议、RPK 75 发弹鼓、命中、断线后原席位恢复与首枪确认 |
| `shots.mjs` | 同房 WebTransport 与 WebRTC；主动丢弃部分快照并延迟部分开火发送；20 发对应 20 个权威伤害；换弹、重连后首枪确认 |
| `flows.mjs` | 目录内全部 TDM 地图的模式过滤、房主开战、非房主拒绝、双客户端冷启动无酒店场景下载、入场激活与退房暂停、模型渲染与结算只记一次 |
| `training.mjs` | 按发行目录逐图检查单人团队死斗的 1 名玩家和 9 名人机、双方移动、首杀、计分、按 G 投雷、库存回执、退出与 Worker 释放。支持 `--map=hotel,favela`、`SINGLE_MAP` 或 `TDM_MAPS` |
| `weapons.mjs` | 新账号配件锁、RPK 原厂 40 发及真实模型、按当前挑战目录达成弹鼓解锁条件、模拟云同步刷新、75 发弹鼓联机扣至 74、旧档 XP/战绩/配件权益迁移 |
| `layouts.mjs` | 首页、大厅、房间、训练、设置、键鼠/触屏/手柄切换、触屏布局编辑、枪匠、排行榜、解锁、暂停与结算；320×480 至 1920×1080 共九尺寸 |

布局脚本主要检查按钮在视口内可触及、遮挡、结算页重建和键盘标签切换；小屏的较长设置内容允许在面板内滚动，并非所有设置同屏铺开。可用 `SINGLE_SIZE=390x844 node tools/qa-local/layouts.mjs` 单独复测尺寸；`ENGINE=webkit` 是可选 WebKit 布局回归，需另装对应浏览器，不等于 Safari 真机验收。

## 自动回归与资源校验

```sh
npm test
go test ./...
go vet ./...
go test -race ./internal/game ./internal/transport
npm run check-maps
go test ./internal/game -run '^$' -bench 'BenchmarkMapWork/.*/RoomTick' -benchtime=5000x -benchmem
```

基准是本机固定 tick 的人工负载，不能用来承诺生产容量。真实 Toy 容器授权与多设备云并发、移动真机 GPU/内存、10 真人公网拥堵和 VPN/NAT 仍需对应环境验收。
