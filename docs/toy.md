# B站 Toy：运行模型、SDK 与发布说明

## 1. Toy 是什么，代码在哪里运行

Toy 是 B站托管的 HTML / JavaScript 可交互作品。玩家打开 B站入口，外层页面再加载作品 iframe；它不是把 Go 程序部署到 B站，也不是从 GitHub 实时运行源码。

本项目有三条独立链路：

1. **入口与前端托管**：正式分享地址为 `https://www.bilibili.com/toy/golden-hour/index.html`。实际游戏文档运行在 `https://www.bilibilitoy.com` 的版本化 iframe 内；路径形态为 `/toy/golden-hour/<version>/index.html`。包内引用必须能在该子路径下解析。
2. **独立游戏后端**：启用联机时，浏览器直连配置好的独立 HTTPS 后端请求配置、房间目录和信令，并建立 WebTransport、WebRTC 或 WebSocket 连接。Go 服务独立部署，负责房间、移动、命中、伤害、弹药、重生与比分裁决。**Toy 审核只托管前端包，不会自动更新 Go 服务端**；只要存在后端改动，前端过审上线后需同步更新后端服务。
3. **平台身份与存档**：官方 Toy JS SDK 通过宿主提供 B站昵称、当前 Toy 的稳定 OpenID、云档和排行榜；这与 Go 对局服务是不同能力。联机时浏览器必须先读取 SDK profile，并且只把 profile 返回的 SDK 账号标识放进 `hello.uid`；当前 SDK 若没有单独的 `uid` / `mid` 字段，就使用同一 profile 返回的 `toyOpenId` 作为 SDK UID。昵称、URL、本地存储和玩家手填值都不能替代 SDK UID。Go 服务保存 UID 用于会话校验与风控管理。

不要把令牌、Cookie、证书私钥或其他秘密写入前端。已经上传给 Toy 或由服务器公开提供的 HTML、JavaScript、图片和数据都会交付给浏览器客户端。

## 2. 生成公开前端包

> [!IMPORTANT]
> **线上发布前必读（防止误发或前后端脱节）**
> 1. **必须显式指定联机后端地址**：`tools/package-toy.mjs` 不再硬编码默认服务器地址。未传 `--api-origin` 且未设置 `GH_API_ORIGIN` 时，打包产物会写入 `data-api-origin=""`（纯单人模式，点击联机提示暂未开放）。发布线上联机版本前，务必核对 `bin/toy/index.html` 中的 `data-api-origin` 为正确的生产 HTTPS Origin，并在预览中实测联机大厅连通。
> 2. **仓库改动与线上运行相互独立**：修改、清理或公开 GitHub 仓库不会自动改变线上已发布的 Toy 包或正在运行的 Go 服务端；同样，Toy 审核通过只更新静态前端，不会重启或更新 Go 服务端。凡改动涉及 Go 服务端代码、武器数值、协议或地图 `gameplay.json` / `world.json`，前端过审后必须同步部署服务端，避免线上前后端版本不匹配。
> 3. **私密运维配置不入公开库**：生产服务器的部署脚本、systemd 配置、TLS 证书与管理员密钥保存在本地或服务器私密目录（不被 Git 跟踪）。换机发布或运维前需自行同步私密部署配置，严禁提交到公开仓库。

在仓库根目录使用 Node.js 运行打包脚本。十图版还需要 Go 1.26，命令行打包会从当前源码编译离线模拟器，直接写到产物目录。九图包和本机 Go 服务均使用仓库中的 `assets/training/solo.bin`，进入相应训练模式才加载，修改玩法后请按[引擎扩展指南](engine.md)更新它。

```sh
node tools/field-assets.mjs
npm run package-toy -- --cordon-field --api-origin https://game.example.com:8008
```

也可通过环境变量 `GH_API_ORIGIN` 提供联机后端地址：

```sh
GH_API_ORIGIN=https://game.example.com:8008 npm run package-toy -- --cordon-field
```

- 普通 `npm run package-toy` 只包含九张基础地图，不含运动场；不要将基础包连到已开放运动场的正式服。
- 未设置 `--api-origin` 和 `GH_API_ORIGIN`（或显式传入空字符串 `--api-origin ''`）时，默认生成纯单人训练包。
- 参数以 `node tools/package-toy.mjs --help` 为准；空 `data-api-origin` 是关闭标记，不会回退到 Toy 所在域名；原生开发页未设置该属性时仍可使用同源后端。非空 `--api-origin` 必须是完整 Origin，不能含路径、查询参数或登录信息，公网必须 HTTPS（localhost HTTP 开发除外）。

脚本依据 `tools/package-toy.mjs` 的显式白名单复制入口、汉化、渲染器、武器和地图资源、浏览器模块及 CSS，将实际渲染器 SHA-256 写入 `data-bundle`，并注入 `data-api-origin`。它使用临时目录生成完整包再原子替换输出，旧输出内的杂项不会被保留。

注意事项：

- **上传 `bin/toy`，绝不上传整个仓库或整个 `bin`。** `.local`、证书、Go 源码、测试、`.git`、`node_modules` 都不是 Toy 页面资源，不应进入包。
- `dist/game.js` 必须已存在；脚本不会编译、优化或重新烘焙渲染器。若本次修改了原型或预烘焙资源，先按 [README](../README.md) 完成对应产物流程，再打包。
- 包内使用相对资源路径；不要改为 `/assets/...`、`/client/...` 等站点根路径。目录根应只有明确的 `index.html` 入口。若以后引入前端路由，优先 hash 路由。
- 分享使用带 `index.html` 的正式入口。不生成房间邀请码或链接入房参数；联机开放时从大厅按房主昵称选房。
- 打包只写本地产物，**不会上传、提交审核或更新 Go 服务**。

## 3. 发布流程概览（自检 → 预览 → 提交）

使用官方 Toy CLI 管理发布，命令参数以当前安装版本的 `toy --help-json` 为准：

1. 检查账号与现有作品：`toy whoami --json`、`toy mylist --json`。正常迭代始终更新现有作品 ID，保留已发布的 `slug`，不删除重建。
2. 核对打包产物 `bin/toy/index.html` 中的 `data-api-origin` 是否已注入目标生产后端 HTTPS Origin（切勿误将空值单人包当作联机版提交），并对 `bin/toy` 做内容预检（相对路径、入口、体积、SDK 调用节奏）。
3. 先仅生成预览（不带 `--yes`）：`toy update <toy-id> bin/toy --json`，在浏览器及 B站容器中核验加载、单人训练、**联机大厅与进房**、移动端横竖屏、安全区与 SDK 能力。
4. 预览验收通过后再用同一份包体提交审核：`toy update <toy-id> bin/toy --json --yes`。
5. 若本次发布包含 Go 后端或地图权威数据（`gameplay.json` / `world.json`）变更，待前端审核通过（`status: published`）后立刻同步部署游戏服务端，再复核公网健康接口与联机对局。

## 4. 后端、来源许可与证书诊断

跨源请求由实际 iframe 发出，Origin 通常为 `https://www.bilibilitoy.com`，不是地址栏中的外层 `www.bilibili.com`。服务端须通过 `-origins` 精确允许该来源及必要的后端自身 Origin，对 `/api/config`、`/api/rooms`、`/api/rooms/events` 和 WebRTC 信令执行精确来源许可及 CORS / OPTIONS 校验，不要放开成任意来源。前端也仅信任 HTML 中配置的后端 Origin，不允许远端配置把 SDP 重定向到另一台服务器。

前端的 `--api-origin` 应与后端的 `-public-url` 一致。例如，后端为 `https://game.example.com:8443` 时，使用 `-origins=https://game.example.com:8443,https://www.bilibilitoy.com`。正式服保留默认 UID 校验。

十图前端使用 `--cordon-field` 打包，服务端启动时也须传入 `-cordon-field`。直接部署 Go 服务时先在项目根目录运行 `node tools/field-assets.mjs`。Docker 在构建时完成恢复和校验，无需挂载本机 `.local/`。两种部署方式默认都只开放九张基础地图。

生产后端应使用受信任 CA 签发的 TLS 证书（域名证书或受信任 IP 证书），并开放 WebTransport（TCP + UDP）与 WebRTC ICE（UDP）端口，详见 [README 公网运行](../README.md#公网运行) 与 [联机协议](protocol.md)。

按症状区分故障：

| 症状 | 检查重点 |
| --- | --- |
| 静态资源 404 / 只见空白 | 看 iframe 内的实际文档、资源 URL 和错误；确认上传的是 `bin/toy`、入口在根、没有站点根绝对资源路径。 |
| 配置 / 大厅离线、提示证书错误 | 先区分浏览器 TLS 拒绝与 CORS 拒绝；核验后端证书链、有效期与主机名/IP SAN。 |
| HTTPS 可访问但 CORS / 预检 403 | 查看实际请求 Origin、端口与服务端 `-origins`，核对信令方法和 Content-Type；能在独立标签打开页面不证明跨源许可正确。 |
| 大厅可读但无法进入对局 | 继续看 WebTransport 支持和 UDP 端口、WebRTC 信令及 ICE UDP 端口、NAT / 防火墙。普通 HTTP 反代不会自动转发 QUIC 或 ICE。 |
| 在大厅找不到好友房间 | 所有新房均为公开房；刷新大厅并核对房主昵称、是否仍有真人连接及是否已回收，不再使用房间码。 |
| 切后台后目录停止 | 大厅只在前台、打开大厅且未入房时订阅 SSE，返回时重新取当前目录；不是后台轮询。 |

WebTransport 不可用或建链失败时客户端会自动回退 WebRTC，再回退 WebSocket；房间不存在等业务错误不会靠切换协议重复请求。

## 5. SDK 身份、累计击杀与云档

### 5.1 加载与身份

`client/toy-account.js` 仅在 Toy 上下文准备官方 SDK：`https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js`。准备阶段检查 `setCloudStorage`、`submitScore` 能力，首页和单人训练均不请求账号身份。进入联机、主动同步身份或使用需授权的功能时才调用 `getUserProfile()`，同一页面内复用已确认的联机身份。云档读回后、合并和提交成绩前还会调用 SDK 复核 OpenID。账号发生变化时停止同步，原账号可用本机待同步存档在重新授权后恢复。

原生干员名、玩家卡与联机昵称使用 SDK 昵称，不再提供玩家 / 房间改名输入，房间标题由房主昵称派生。不能把昵称当稳定账号标识。独立页面、未登录、拒绝授权、SDK 不可用或缺少 Toy 作品上下文时仍可匿名进行单人训练；**联机必须先完成 SDK 身份读取，匿名不能进入房间**。匿名击杀不上榜，后来授权也不回填。匿名可以读总榜，但不能保存个人成绩。

### 5.2 计分语义

- 使用榜位 `board: 1`、累计周期 `period: "all"`，总分为联机与单人训练累计击杀之和。
- 联机只从可靠服务端 `kill` 事件读取本回合 `round` 与自己的绝对 `kills`，按高水位差值累计；重复事件和旧回合不重复记分。重连以恢复席位计数建立基线，不补算断线期间人机代打的击杀。快照、队伍比分和渲染击杀播报不是记分依据。
- 单人训练包装原生击杀、重开、结算和退出生命周期，包含最终一杀及结束慢动作中的击杀，不把联机渲染计数当作单机击杀。
- `submitScore({ board: 1, score: total })` 提交的是**历史绝对累计值，不是本局增量**。平台保留最高成绩，不能把每局击杀直接当总分。重复提交同分仍会消耗额度。

### 5.3 云档组件与恢复边界

每个浏览器组件使用一个 `gh_kills_v1_<component>` 云键，字符串值保存 `{online,training}`。授权后批量读取各组件；本组件逐项取最大值合并，其他组件求和，再将总累计提交榜单，避免不同设备覆盖同一个总计。写入本组件后重新读取确认，再提交榜分；不能把尚未确认的云写宣称为已同步。

有稳定 Toy OpenID 时，待同步本地组件按该标识隔离；同浏览器在 Web Locks 可用时合并并发更新。联机 hello 只使用 SDK profile 返回的账号标识；当前 SDK 仅返回 `toyOpenId` 时，它同时作为 SDK UID 和云档隔离键。不会从 URL、昵称、本地存储或玩家输入读取 UID。若平台未提供任何 SDK 账号标识，联机按钮会拒绝入场并提示先完成正式 Toy 授权；本地存储被禁用或写入失败时，界面提示待同步数据仅在当前页面保留；再次授权是身份边界，不能按相同昵称拼接账号。

Toy 云档每用户 / 作品最多 128 个键，每个浏览器组件占一个键；平台约束以当前 SDK 文档为准。达到键额度时保留待同步数据并报错，不自动删除旧设备组件。现有代码支持的榜单整数分数上限为 `16777215`；超出时保留真实累计并显示错误，不截断成假分数。云档 / 榜单错误不能伪装成空榜或“同步成功”。

### 5.4 调用节奏与限流处理

作者预览缺少作品上下文时，点击「同步 B站身份」会提示「作者预览 · 仅本地存档」。此时首页数值属于游客。正式宿主首次读取失败后，可在首页点击「重新读取」，成功前禁止往云端写入。不要通过导入游客进度来排查读取失败。

在仓库根目录运行 `node tools/check-toy-save-upgrade.mjs <新包目录> <旧包目录> [更多旧包目录]`，脚本使用内存 SDK 和模拟原生档案验证旧档升级、结算去重、写入失败后刷新重试、另一设备恢复及配装与精通保持。

| 时机 | 当前行为 |
| --- | --- |
| 页面加载 | 准备 SDK、检测能力；不轮询云档，不自动写成绩。 |
| 授权 / 读取身份 | 读取昵称、批量云组件及个人榜位，恢复当前账号累计；不导入匿名击杀。 |
| 每次击杀 | 只更新本地计数 / 可用的本地待同步存储，不逐杀写云档。 |
| 回合结算、训练重开 / 退出、离开联机 | 触发有待同步数据时的云档与成绩同步。 |
| 页面隐藏 / `pagehide` | 尝试采样最后计数并同步；关页网络发送不保证完成，有稳定标识及可用本地存储时可在下次授权恢复。 |
| 「同步成绩」 | 手动触发同一同步流程。 |
| 打开榜单 / 「刷新榜单」 | 首次读取后复用缓存，手动刷新才重取；不定时轮询。成功同步会使榜单缓存失效。 |

云存储及排行榜额度按 Toy 共享。`307044` 表示请求过于频繁；当前实现遇到 `307044` 会进入本地冷却，保留待同步数据并允许稍后在正常事件或手动操作时再试，不立即连环重试。榜单读取失败同样展示错误。

## 6. 容器与安全区适配

- **模块**：`client/toy-container.js`（由 `client/bootstrap.js` 在启动早期挂载到 `globalThis.GHToyContainer`，与 `client/toy-account.js` 复用同一个 `loaders` `WeakMap` 加载官方 `toy-sdk.js`）。
- **容器能力调用**：仅在 Toy 环境且 `isSupport` 返回 `true` 时接入：
  - `onContainerChange`：实时监听 `deviceType` / `viewport` / `orientation` / `immersive` / `safeArea`，退出/关页时在 `pagehide` 自动退订；
  - `getContainerState`：在尚未收到首次推送时主动补拉一次初始容器状态（不覆盖已到达的新推送）；
  - `setContainerMode`：在 `client/screen-orientation.js` 的 `requestLandscape()` 中优先调用 `{ orientation: "landscape", immersive: true }`（手机端横屏须同时开启沉浸态）。
- **Web 降级与 CSS 统一变量**：Web 端 / 独立页 / 旧客户端安全降级为零值。所有安全区统一收口至 `--gh-safe-{top,right,bottom,left} = max(env(safe-area-inset-*, 0px), var(--toy-safe-*, 0px))`（`--menu-safe-*` 与 `--touch-safe-*` 均指向它），覆盖大厅、二级菜单、枪匠、暂停、结算、触屏按键、键位编辑器、加载页、弹窗及非触屏边缘 HUD；`#safe` 本身保持全高以确保准星始终居中对齐射击射线。

## 7. 成长云档与互动解锁模型

`types/toy.d.ts` 取自 [官方 SDK 文档](https://www.bilibili.com/toy/publish/sdk) 的类型声明；运行时从官方 CDN 加载 SDK。

`tools/adapt-progression.mjs` 暴露原版存档桥，`client/native-progress.js` 将恢复结果写回原生档案对象。首页等级、经验、场次、胜场、胜率、总击杀与武器精通 / 爆头 / 迷彩都按原版规则显示；枪匠配件、迷彩及选用主武器也保存。联机可靠击杀和最终回合结果复用原版成长函数，不给重连期间 AI 代打补奖励。

成长存档与原累计击杀榜各有语义：匿名成长仍保存本机，玩家可在原生「击杀排行榜」档案页明确选择「导入这台设备的旧进度」；导入不回填榜分，不自动归属给第一次登录的账号。云档读取失败时保留本地试玩成长，不能当作已云保存。账号切换会立即撤下前账号的档案和武器权益。

云模型如下，JSON 字符串写前校验不超过 1024 字节，仍受每用户 / 作品 128 键额度限制：

| 键 | 内容与合并规则 |
| --- | --- |
| `gh_growth_v1_<device>` | 本设备新增经验、场次、胜场、击杀、各枪击杀与爆头；同组件逐项取高水位，不同设备相加 |
| `gh_legacy_v1_<device>` | 玩家主动导入的旧档基线；跨设备逐字段取最大值，避免同一旧档重复累加；总击杀至少覆盖保留的各枪击杀之和 |
| `gh_loadout_v1_<device>` | 配件、迷彩、主武器及修订时间；按时间、设备 ID 确定最新配置，设备间不覆盖同一个云键 |
| `gh_unlocks_v1_<device>` | 单调递增的已解锁武器与配件紧凑位图账本（跨设备只做并集、永不回退）；老用户过往解锁与新解锁永久保留，只有未来新增武器/配件才需新解锁 |
| `gh_kills_v1_<device>` | 原有 `{online,training}` 累计击杀榜组件，语义保持不变 |

本地 pending 按稳定 Toy OpenID 隔离；同浏览器使用可用的 Web Locks 串行合并。设备时钟会影响配置最新版本选择，成长计数不依赖设备时间。没有稳定 OpenID 时 pending 仅在当前页面保留。不会为了腾位置删除旧设备云键；满额、坏档、未知 schema、写失败和写后未确认都会保留错误 / 待同步状态。

KR-7 与 STRIX 9 始终可用；部分武器在枪匠装备时通过官方 `getAuthorRelation()` 与 `getVideoUserActions()` 校验互动状态，未满足时经官方 `navigate` 跳转对应页面并在完成后手动重新校验（不后台轮询）。
