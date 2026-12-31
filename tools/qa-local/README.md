# 本地整合实测

这些工具启动真实 Go 游戏和 Chromium 客户端，测试房间、地图、武器和存档兼容。所有服务仅监听 `127.0.0.1`。浏览器内注入合成身份和隔离的 Toy 云接口，**不代表真实 B站授权、真实云存储或公网链路验收**，也不修改线上数据。生产构建不包含此目录；不要将测试控制端口映射到公网。

## 准备

在仓库根目录使用 Go、Node.js，并安装项目依赖与测试浏览器。Playwright 仅供本地验收，不写入游戏生产依赖：

```sh
npm ci
node tools/field-assets.mjs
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

先在一个终端启动测试服。默认加载九张团队地图。若已准备好运动场内容和对应的离线产物，用第二条命令启动十图服务，二选一。

```sh
go run ./tools/qa-local
go run ./tools/qa-local -cordon-field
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
| `weapons.mjs` | 新账号配件锁、RPK 原厂 40 发及真实模型、按当前挑战目录达成弹鼓解锁条件、模拟云同步刷新、浏览器限制自动锁鼠时从暂停菜单启用拖动瞄准，真实鼠标点击后核对快照、枪械状态与屏幕数字 75 → 74，检查旧档 XP/战绩/配件权益迁移 |
| `layouts.mjs` | 首页、大厅、房间、训练、设置、键鼠/触屏/手柄切换、触屏布局编辑、枪匠、排行榜、解锁、暂停与结算；320×480 至 1920×1080 共九尺寸 |

布局脚本主要检查按钮在视口内可触及、遮挡、结算页重建和键盘标签切换；小屏的较长设置内容允许在面板内滚动，并非所有设置同屏铺开。可用 `SINGLE_SIZE=390x844 node tools/qa-local/layouts.mjs` 单独复测尺寸；`ENGINE=webkit` 是可选 WebKit 布局回归，需另装对应浏览器，不等于 Safari 真机验收。

## 独立入口的浏览器验收

[本轮报告](../../docs/benchmarks/engine-shell-20261231.md)按正式入口、离线训练、联机和存档区分了验收范围。请从项目根目录运行。浏览器脚本只访问回环地址。使用独立浏览器配置和模拟身份，无需登录平台。

先启动下列本机开发服务。HTTP 为 19081，支持明确选择新旧入口。服务启动时会缓存静态资源，修改客户端后需要重启。

```sh
./scripts/dev.sh -cordon-field -require-uid=false -match-history=false -combat-evidence=false '-ice-servers=[]'
```

在另一个终端运行以下命令。性能测量期间尽量不并行运行其他浏览器任务。

```sh
node tools/qa-engine-home.mjs --base=http://127.0.0.1:19081/ --default
node tools/qa-engine-home.mjs --base=http://127.0.0.1:19081/ --runtime=legacy
node tools/qa-local/weapon-icons.mjs --engine --base=http://127.0.0.1:19081/
node tools/qa-local/engine-boot.mjs --repeat=5 --latency=36
node tools/qa-local/hotel-probes.mjs --require-clean --out=.local/integration/hotel-a
node tools/qa-local/hotel-probes.mjs --require-clean --out=.local/integration/hotel-b --compare=.local/integration/hotel-a
node tools/qa-local/hosted-training.mjs --engine --map=killhouse --mode=tdm --require-lock --offline --out=.local/integration/locked-solo
node tools/qa-local/hosted-training.mjs --engine --offline --finish --out=.local/integration/desktop-finish
node tools/qa-local/hosted-training.mjs --engine --offline --touch --rotate --drop-worker --out=.local/integration/touch-recovery
```

- `engine-boot` 交替打开两个入口，每次新建配置。统计开始导航至首个显示「单人训练」按钮的动画帧，同步记录已完成的同源资源。另记页面就绪后 1.5 秒时的累计值。可带 `--touch`。网络延迟由 Chromium 模拟。
- `weapon-icons` 在桌面和窄屏横屏依次检查枪匠标签、武器精通和装备卡。每张图先与对应的图集内容比对，再检查解码后是否与其他武器重复。低流量模式验证不下载图集时仍可按名称切枪。验证独立静态包时将 `--base` 改为本地静态地址，省略 `--engine`。
- `hotel-probes` 在地图漫游页交替装卸训练仓库与酒店，模拟显卡上下文丢失和恢复。每次记录 18 张固定机位的 PNG。第一条命令保存基线，修改后重启服务再执行第二条。`--require-clean` 要求卸载后几何体、纹理和程序数为零，WebGL 对象数不高于空场景。`--compare` 另要求每个像素的 RGB 一致。有等深像素差异时，保留原报告，给前后两次命令都加 `--stable-capture`，换两个输出目录重新对照。它只固定拍照时的不透明材质排序，不改变游戏默认渲染。
- 经典训练的触屏用例会同时按住摇杆和飞扑键。若落点在低矮掩体下，会额外检查受阻提示、反向爬出与起身。可用 `go test ./internal/game -run TestClassicCrawlOutFromHotelTable` 固定复现酒店餐桌位置。
- `--offline` 在画面就绪后断网，退回大厅前恢复网络。可用 `--base` 指定本机独立静态包。单人训练不依赖对战服务，冷启动仍需访问静态资源。
- `--finish` 在正常速度通过开火、装填、暂停和恢复后，每次调用本地模拟推进 20 步，等真实战报与最终名单。比较射击统计和进度增量，合作训练检查战绩不变。首张经典图会先按真实时钟等军犬充能。
- `--rotate` 检查竖屏暂停、横屏手动继续和竖屏退出，不与 `--finish` 同时启用。`--drop-worker` 主动中断第一次模拟脚本请求，确保能重试且对局期间只有一个线程。报告中的 `resourceFailures` 单独记录暂时性网络错误。

### 独立构建双人实测

在专用的空服上运行以下命令。第一条命令只在回环地址启动本地访客服务。在另一个终端执行第二条。测试过程不使用房间控制器和线上账号。

```sh
./scripts/dev.sh -engine-only -cordon-field -require-uid=false -match-history=false -combat-evidence=false '-ice-servers=[]' \
  -http-addr=127.0.0.1:19082 -addr=127.0.0.1:19653 -rtc-addr=127.0.0.1:19654 \
  -public-url=https://127.0.0.1:19653 -origins=http://127.0.0.1:19082
node tools/qa-local/engine-only.mjs
```

脚本先确认普通路径和版本化路径中都没有兼容脚本。两个隔离的浏览器分别从默认地址和 `?runtime=legacy` 进入，后者也只能运行独立入口。检查房主建房等待、访客加入、房主开战、各自开火并确认扣弹，最后按顺序退出，核对房间数和人数归零。

### 带控制器的专项测试

下面的命令改用带测试控制器的 18095 与 18096 端口。先运行 `go run ./tools/qa-local -cordon-field`。每项完成后再执行下一项，避免两套用例同时调整房间。

```sh
node tools/qa-local/engine-saves.mjs
node tools/qa-engine-session.mjs
node tools/qa-engine-session.mjs --direct
node tools/qa-local/network-loadout.mjs --engine
node tools/qa-local/network-coop.mjs --engine --require-stats --require-downed
node tools/qa-local/network-ten.mjs
node tools/qa-local/network-waiting.mjs --engine
node tools/qa-local/network-waiting.mjs --engine --reverse
node tools/qa-local/network-layouts.mjs --engine
node tools/qa-local/network-settings.mjs --engine
node tools/qa-local/network-settings.mjs --engine --keyboard --require-lock
node tools/qa-local/network-cycle.mjs --engine --quick --repeat=6 --heap-objects
```

`network-waiting` 让独立入口和兼容入口的两名玩家在结算后同房，加 `--reverse` 对调房主和访客。两侧收到的场次、经验和保存记录应各自独立。`network-layouts` 覆盖桌面、平板和横屏手机的十席房间。`network-settings` 覆盖键鼠、触屏、改键和 WebGL 恢复，`--keyboard --require-lock` 在新建的无界面标签页要求浏览器实际授予鼠标锁。用 `--keyboard --headed` 可在前台浏览器检查鼠标锁，桌面锁屏会影响结果。默认允许浏览器拒绝锁定，另测拖动转向。

账号脚本从旧版进入新版，再回旧版。检查本地访客和两个同名账号、跨入口配装、单人和联机奖励、重复同步、排行榜。计时默认加速，可传 `--realtime`。直连用例分别验证 WebTransport 和 WebRTC 的同席重连。循环用例统计堆、代码占用、后备存储、监听器、活动渲染对象和已释放场景。需要对照预热影响时可额外加入 `--warmup=2`，保留原冷启动报告。

## 从原有首页验收

`http://127.0.0.1:18095/` 的「单人训练」默认验证新训练场景，`?training=native` 用于回归旧入口。新联机表现只在回环预览中启用。`?actors=standalone` 单独替换远端干员，`?online=standalone` 同时替换第一人称手臂与枪模。登录、开房、加入、结算仍走原有界面和服务端规则。普通联机不加开关即可对照。

按需在项目根目录串行执行下列命令。浏览器使用测试身份或访客。同一时间只跑一组双端，避免不同测试互相加入房间，特别是显卡恢复、前台输入和权限相关的场景。

```sh
node tools/qa-local/hosted-training.mjs --offline --out=.local/integration/hosted-desktop
node tools/qa-local/hosted-training.mjs --offline --touch --out=.local/integration/hosted-touch
node tools/qa-local/hosted-training.mjs --touch --rotate --offline --map=killhouse --out=.local/integration/hosted-rotate
node tools/qa-local/hosted-training.mjs --headed --map=killhouse --out=.local/integration/hosted-focus
node tools/qa-local/training-lifecycle.mjs
node tools/qa-local/classic-report.mjs
node tools/qa-local/online-actors.mjs
node tools/qa-local/online-viewmodel.mjs
node tools/qa-local/online-viewmodel.mjs scar smg --context
node tools/qa-local/online-viewmodel.mjs --actions
GH_QA_ONLINE=standalone node tools/qa-local/flows.mjs
node tools/qa-local/online-cordon.mjs
node tools/qa-local/online-cordon.mjs --pickup
node tools/qa-local/online-recovery.mjs
node tools/qa-local/online-recovery.mjs --webrtc
node tools/qa-local/online-recovery.mjs --webtransport
node tools/qa-local/online-recovery.mjs --swap
node tools/qa-local/online-recovery.mjs --swap --webrtc
node tools/qa-local/online-recovery.mjs --swap --webtransport
```

| 工具 | 验收内容 |
| --- | --- |
| `hosted-training.mjs` | 从本地目录枚举受支持的地图与模式。检查同一渲染器、初始三秒倒计时、开火扣弹、计分板、暂停恢复、退出及线程数。`--offline` 在场景可玩后断网，退出前恢复。支持 `--map=hotel,nuketown`、`--mode=hardpoint`、`--repeat=2`。`--rotate` 配合 `--touch` 在第一局检查竖屏暂停、横屏手动恢复和竖屏退出。`--headed` 需独占前台验证真实鼠标锁 |
| `classic-report.mjs` | 访客从原菜单进入五张经典训练图，首图再来一局，核对升至 55 级、减少动态效果、保存与回到主页。支持 `--map=hotel` 或本机静态包 `--base=...`。通过缩短剩余时间预设胜负，不评测人机强度 |
| `training-lifecycle.mjs` | 本地模拟两个账号，在选好配装至入场之间切换，检查暂停换号、失焦、显卡恢复、结算与重新开局。`--realtime` 保留正常的单局模拟时长 |
| `online-actors.mjs` | WebRTC 两个客户端同局，对照敌我材质、远端武器、开火、伤害、死亡复活、原生访客中途加入和退房。默认训练仓库 |
| `online-viewmodel.mjs` | 九把主枪和手枪，核对自然出生容量、实际手臂和枪械网格、瞄具、开火、换弹、退房和恢复原生通道。指定枪 ID 可缩小范围，`--context` 加测显卡恢复。`--actions` 单独进行双人滑铲、近战与主副武器换弹验证，检查动作帧、伤害与弹量 |
| `flows.mjs` | 带 `GH_QA_ONLINE=standalone` 时使用桌面与模拟触屏双端遍历团队死斗和热点争夺。等候真实击杀及热点得分后通过测试接口结束，验证各结算一次。不加环境变量仍为原有团队死斗流程 |
| `online-cordon.mjs` | 需要十图服务。双人无尽尸潮、守点晚入、救援与观战。测试控制器临时保护房主或调整双人站位与血量，实际入场、感染者攻击及出局按游戏流程处理 |
| `online-cordon.mjs --pickup` | 只测限时守点。第二波移动到真实弹药箱旁。满备弹时先检查换弹后箱子消失、个人得分增加 25、备弹回到 150。原地补给耗尽后再打一次，检查备弹扣至 149。测试不写入角色弹量或物品位置 |
| `online-recovery.mjs` | 本地双端重连、恢复首枪和弹药确认。默认模拟 WebSocket 额外延迟和丢弃状态快照，另可直接运行 WebRTC 或 WebTransport 对照。注入的是应用层网络条件。`--swap` 只丢弃首次切手枪的命令，检查代管换弹、重连的步枪首发和随后手动切换手枪 |
| `cordon-renderer.mjs` | 无需启动服务。使用本地运动场资源与固定镜头，对照裁剪开启前后的屏幕像素及镜像，记录绘制次数和三角形数 |

原菜单单人脚本也可传 `--base=http://127.0.0.1:18193/`，指向已打好的本地静态包。以下命令不上传到任何平台。

```sh
node tools/package-toy.mjs --cordon-field --out bin/verify-local
python3 -m http.server 18193 --bind 127.0.0.1 --directory bin/verify-local
```

运动场镜头回放可直接运行以下命令。桌面测低档和高档，`--touch` 测移动低档和极高档。每档同机位比较裁剪前后的画面和提交量。`--cameras` 接收既有报告并重放相同机位。`--report` 仅核对已有记录。

```sh
node tools/qa-local/cordon-renderer.mjs --out=.local/integration/water-desktop
node tools/qa-local/cordon-renderer.mjs --touch --out=.local/integration/water-touch
node tools/qa-local/cordon-renderer.mjs --report=.local/integration/water-touch/report.json
```

## 从原房间验收完整战斗引擎

手动试玩时，运行 `./scripts/dev.sh -cordon-field -require-uid=false '-ice-servers=[]'`，再打开[联机战斗试用](http://127.0.0.1:19081/?online=engine&transport=webrtc)。它保留原大厅、账号和存档入口，进入房间后用独立场景和对局核心。`?online=standalone` 只替换联机角色与武器，默认路径供对照。试用要求回环地址。打包时 `apiOrigin` 留空的静态站只用于单人和地图检查。

自动验收前，另行运行 `go run ./tools/qa-local -cordon-field`。该服务监听 `127.0.0.1:18095`，需要测试身份。手动试玩使用的 `19081` 没有测试控制接口。

以下命令在项目根目录串行执行。脚本只连接回环测试端口，平台接口使用临时模拟身份。测试控制器可以调整站位、生命值及比赛时间。任一脚本报错时先看它打印的输出目录和 `report.json` 中的最后一步。

| 命令 | 验收内容 |
| --- | --- |
| `node tools/qa-local/network-play.mjs --require-stats` | 桌面和模拟触屏进入目录内全部团队死斗、热点争夺组合。按实际弹量变化和伤害事件核验双方个人结算。仅查一张图可加 `--map=killhouse` |
| `node tools/qa-local/network-play.mjs --shotgun` | M12 扩容配置第一枪多颗弹丸命中，第二枪射失。验证 2 发、1 中、1 次头部命中以及战报 50% |
| `node tools/qa-local/network-loadout.mjs` | 入房选 SCAR-H，局中换 VECTOR 扩容与副武器。验证本次生命保留原配置，真实重生后新枪械和弹量生效 |
| `node tools/qa-local/network-loadout.mjs --require-gear` | 核对两个席位实际看到的瞄具和弹匣。两把 SCAR-H 分别安装棱镜及机械瞄具。换枪和复活后对照服务器弹量，最后两张近景单独摆位拍摄。可加 `--high` 提高画质 |
| `node tools/qa-local/network-ten.mjs` | 十个本机 WebSocket 客户端，八个订阅外观，两个按旧格式运行。检查快照间隔、切枪、实际消息和逐人退出，无图形渲染 |
| `node tools/qa-local/network-legacy.mjs` | 从本地 Git 的 `8f4305f` 编译临时旧服务端，加载当前页面并开启两端对局。核验原厂外观回退、开火确认和离房，使用单独端口 |
| `node tools/qa-local/network-coop.mjs --require-stats --require-downed` | 运动场两种合作模式。验证装填、感染者击倒、救援、观战禁射、队友得分、私有倒地名单、小地图标记清理、结算与退出。可用 `SINGLE_MODE=cordon-relay` 单跑守点 |
| `node tools/qa-local/online-rounds.mjs --engine --require-stats` | 三局连续对战。验证旧快照拒收、错过开局时重连、人机接管开火不计入玩家、本局多个席位的统计隔离 |
| `node tools/qa-local/online-rounds.mjs --engine --require-stats --resume-result` | 客机在结算前断线，终局重连两次。只恢复本局射击数据，原战报和奖励不重放。再加 `--snapshot-first` 时先让终局快照进入引擎，扣留可靠结算，断线后从欢迎消息恢复 |
| `node tools/qa-local/network-recovery.mjs` | 带应用层延迟与快照丢弃的 WebSocket 断线恢复。再分别加 `--webrtc` 和 `--webtransport` 复查两种直连路径。增加 `--require-gear` 后核对双方不同的副武器改装、代管时回退和恢复后的第一枪 |
| `node tools/qa-local/network-settings.mjs` | 键位与画质切换、双指操作、竖屏保护、显卡上下文丢失和恢复。加 `--keyboard --headed` 可要求桌面窗口实际锁鼠 |
| `node tools/qa-local/network-waiting.mjs` | 房主打完一局，访客在结算后选房加入。确认房主保留战报、访客在等待页持续收到快照，下一局双方同场。加 `--reverse` 对调新战斗引擎与原引擎 |
| `node tools/qa-local/lobby-gear.mjs` | 桌面、模拟触屏实测首屏武器、后台并发、切换自选武器和枪匠。`--baseline` 用于记录原有同时加载的对照组 |
| `node tools/qa-local/network-layouts.mjs` | 桌面、平板与两种横屏手机，检查十个席位、房主开战、暂停菜单与同房恢复。可加 `--size=667x320` |
| `node tools/qa-local/report-layouts.mjs` | 真实十人名单和四人合作结算样例覆盖八种尺寸，逐栏滚动、切换分栏和检查文字遮挡。可加 `--size=1120x630` |
| `node tools/qa-local/unlock-layouts.mjs` | 在训练页面使用真实 HUD、记分板和默认按键，模拟收到多项奖励，验证短屏轮播、计时、切号清除与遮挡。仅检查表现层，不启动模拟器 |
| `node tools/qa-local/room-layouts.mjs` | 6 种尺寸下检查满员、长昵称、离线、换房主、己队、替换人机、换边、击杀与死亡标签和合作名单 |
| `node tools/qa-local/report-clock.mjs` | 旧入口在战报第一帧时间倒退时仍能正常完播军衔动画 |
| `node tools/qa-local/progression-play.mjs` | 原菜单两种联机入口，逐项对照实际开火、爆头、连杀、沙丘解锁、战报动画、主页与内存云档。两端停用旧成长计算，新引擎另停用原战报生成和旧 HUD 解锁接口。测试控制站位、生命、备弹及剩余时间，保留真实击杀和结算 |
| `node tools/qa-local/report-identity.mjs` | 以模拟档案检查结算中和结算后切号，旧成长和射击统计从页面删除，公共比分保留 |
| `node tools/qa-local/report-parity.mjs` | 使用同一组十人样本对照新旧战报，输出大屏和手机横屏截图 |
| `node tools/qa-local/report-isolated.mjs` | 只加载战报模块与样式，阻止请求旧游戏脚本、平台与对战服务，验证降动效、键盘、换号及中断重建。可加 `--base=http://127.0.0.1:18193/` 检查静态包 |
| `node tools/qa-local/network-cycle.mjs` | 一个标签页在训练仓库和酒店交替联机、单人。默认 16 次上场和退出，检查画布、光照、连接、线程与回收后的资源。`--quick` 只跑训练仓库 4 次。`--repeat=6 --heap-sample` 另记录 24 次进出的堆采样、节点和监听器。加 `--retainers` 跟踪已移除着色器程序、材质和 uniform 引用 |
| `node tools/qa-local/cross-map.mjs` | 在同一页面依次进入酒店、运动场和训练仓库两轮，记录 JS 堆、缓冲存储、位图和 Worker 生命周期。可加 `--touch` 或 `--base=http://127.0.0.1:18193/` 测静态包 |

已在 `127.0.0.1:18193` 启动含运动场的静态包时，可运行 `node tools/qa-local/renderer-catalog.mjs --base=http://127.0.0.1:18193/ --out=.local/integration/map-catalog`。它从运动场出发，通过漫游页的地图选择控件依次切换目录内的所有地图，核对相机和 WebGL 实际像素。

`--require-downed` 要求合作状态提供倒地名单。`--require-stats` 要求新版服务端真实返回私有统计。兼容未提供统计的旧服时，`network-play` 和 `network-coop` 可省略该参数。只有双方都缺失且战报显示「—」才允许按无数据处理。确认零发的玩家应看到 0 和 0%。

跨图脚本的峰值来自定期采样，会受回收时机影响。`Runtime.getHeapUsage` 的缓冲存储、WASM 容量与位图估算有重叠，应分别对照。出现重复关闭、未退出的 Worker 或跨来源请求需先排查，再讨论性能收益。

## 独立单人训练

启动上面的本地测试服后，依次执行以下命令。各次运行使用不同的输出目录，保留各自的截图与 `result.json`。

```sh
node tools/qa-local/standalone.mjs --map=killhouse --quality=low --out=.local/integration/standalone-desktop
node tools/qa-local/standalone.mjs --map=killhouse --quality=low --touch --lifecycle --out=.local/integration/standalone-touch
node tools/qa-local/training-inputs.mjs --out=.local/integration/inputs
node tools/qa-local/gunsmith.mjs --out=.local/integration/gunsmith-desktop
node tools/qa-local/gunsmith.mjs --touch --out=.local/integration/gunsmith-touch
node tools/qa-local/training-loadouts.mjs --out=.local/integration/loadouts-desktop
node tools/qa-local/training-loadouts.mjs --touch --out=.local/integration/loadouts-touch
node tools/qa-local/training-loadouts.mjs --compact-only --touch --out=.local/integration/compact-touch
node tools/qa-local/training-loadouts.mjs --m200-only --touch --out=.local/integration/m200-touch
```

`training-inputs.mjs` 在隔离的桌面和触屏浏览器中运行真实 Go WASM 对局，检查键鼠改键、冲突取消、一次射击和手雷回执、手柄暂停及掉线、切换开镜、陀螺仪和战绩表阻挡操作。模拟标准手柄与运动传感器，校验浏览器存储保持不变。可加 `--software` 或 `--base=http://127.0.0.1:端口/目录/`。输出 `result.json`，出错时保留截图。

`gunsmith.mjs` 逐个点选 10 把枪的 49 个槽位、138 个选项，检查装配结果、原厂复原、拖动、双击以及 WebGL 丢失与恢复前后的画面。刷新双枪链接并断网，桌面用 SCAR-H 和手枪，模拟触屏用手枪和 M200，验证开镜、开火确认、切枪及剩余弹药。可加 `--base=http://127.0.0.1:端口/目录/` 检查本地静态包。配装枚举与实战抽查分开运行，`node --test client/training-loadouts.test.js client/standalone-match.test.js` 会核对全部 1,917 种配装的链接和入局数据，并用真实 Go WASM 复现 144 Hz 切枪和 240 Hz 投雷紧跟开火的场景。

`training-loadouts.mjs` 依次验收 10 把枪的 27 套配置。它先检查默认进入训练不会下载 ACR、Vector、SCAR-H、Mk 14 和 M200。首次选择一个按需下载的模型只允许请求对应文件，随后断开测试浏览器网络。每局验证更换弹匣不会重启模拟线程、开镜显示、开火回执、弹量和备弹、换弹后首枪及所有人机的实际持枪。桌面硬件渲染时另对比 Vector 和 Mk 14 长按开火的表现。

`--compact-only` 只验收 VESPER 9、M12、STRIX 9 的七套配装。模型无需网络下载。每局会来回切换两把枪，检查握持模型、各自容量、剩余弹量与 Worker 生命周期。M12 的逐发装填与打断、逐帧射速、换弹交界时的开火通过 `node --test client/standalone-match.test.js` 对真实 WASM 验证。

`--m200-only` 只跑 M200 的 9 套配装，检查三种光学倍率、开火退镜、按住瞄准再次开镜、拉栓中排队换弹、弹量和换弹后首发。加 `--touch` 可模拟双指同时按瞄准和开火。使用 `--base=http://127.0.0.1:端口/` 可以验证本地托管的已打包目录。

恢复网络后退出并确认旧线程关闭。最后断网切回四把新枪，检查缓存和各自的弹匣选择。默认使用 Chrome 可用的图形设备，可加 `--software` 使用软件渲染，也可用 `--base=http://127.0.0.1:端口/目录/` 检查本地静态包。

`standalone.mjs` 直接打开 `training.html`，运行本地 Go WASM 模拟，不注入账号或存档。默认检查菜单停绘、十人开局、开火回执与弹量显示、换弹、投雷爆炸、暂停恢复和退出。键鼠端另验移动与开镜。脚本记录页面及 Worker 的请求，禁止旧引擎、大厅和联机传输模块，拦截跨源请求和本地 `/api/` 请求。也可用 `--base=http://127.0.0.1:端口/目录/` 指向同源静态包，保留末尾斜杠。

加上 `--lifecycle` 时，目录中至少要有两张可选训练地图。按以下顺序验收。

1. 首图准备完成后，仅将测试浏览器设为离线。开局、战斗和下述恢复过程均不得再请求网络资源。加上 `--touch` 还会同时操作左侧摇杆与右侧转向区。
2. 切到另一个 Chromium 标签页，确认失焦后模拟和绘制都暂停。返回并继续对战，再用 `WEBGL_lose_context` 触发显卡上下文丢失与恢复，检查暂停、重绘和原模拟线程继续运行。
3. 恢复网络后退出，按界面顺序切换到下一张地图，重新开局、开火并退出。每次退出或换图都须关闭原 Worker、清空角色和计时，仅保留菜单预加载的新 Worker。

这项离线测试只覆盖首图资源就绪后的对战。首次下载和换图仍需静态资源。触控及显卡恢复使用 Chromium 模拟，手机真机性能另行测量。

## 区分浏览器代码缓存与对局资源

在同一标签中按相同顺序换地图，再比较每轮最后一次退出。以下测试启用 `--heap-objects`，只在首轮、中间轮和末轮回到主页后取样。单轮只采一次。两组需要串行执行。

```sh
node tools/qa-local/hosted-training.mjs --map=hotel,killhouse --mode=tdm --repeat=6 --heap-objects --out=.local/integration/training-memory
node tools/qa-local/network-cycle.mjs --repeat=3 --retainers --heap-objects
```

查看 `report.json` 的 `heapObjects`。`usedSize` 和 `backingStorageSize` 是回收后主页面的堆及后备存储字节数。`codeBytes` 对 V8 标记为代码的节点累加自身大小。`object` 和 `native` 分别统计 JavaScript 与浏览器原生对象，不能将两者相加当作对局资源总数。浏览器版本可能改变节点名称或省略某些类型，缺少条目不能直接判定已经释放。

完整堆快照只在隔离测试进程的内存中短暂存在，报告仅记录预设类型的汇总值。抓取会造成停顿，建议与帧时间或弱网测量分开。`--heap-sample` 适合追踪分配位置，`--retainers` 适合检查退出后原场景或着色器是否仍被引用。测试路由拦截会影响 HTTP 缓存，不能据此估算玩家流量。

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
