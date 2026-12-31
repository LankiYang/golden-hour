# 随时随地cod · Golden Hour

[进入 B 站正式版](https://www.bilibili.com/toy/golden-hour/index.html) · [FPS 引擎扩展指南](docs/engine.md) · [原菜单训练与引擎迁移](docs/standalone-training.md) · [地图和模式](docs/maps-and-modes.md)

正式服提供五张对战地图和一张合作地图。核弹小镇支持团队死斗和热点争夺，运动场支持无尽尸潮和限时守点。联机由 Go 服务端裁决，支持 WebTransport、WebRTC 和 WebSocket。

[Toy 运行与发布](docs/toy.md) · [联机协议](docs/protocol.md) · [性能记录](docs/performance.md) · [独立入口浏览器验收](docs/benchmarks/engine-shell-20261231.md)

当前开发版另含「训练仓库」「锈蚀地带」「坠机之地」「贫民窟」，可在联机和单人训练的团队死斗中选择。九张对战地图在联机和标准单人训练中共用 Go 的 5 对 5 规则、导航、战斗和出生逻辑。地图来自用户提供的 BSP，发布前需另行核实授权。详见[导入与验证](docs/source-maps.md)。

## 构建当前版本

本机开发首页已切换到独立客户端。它复用原来的菜单、操作、账号和进度流程，大厅、枪匠和对局共用一张画布。完整目录的单人训练有 19 种地图及模式组合，包括 5 张图的经典训练。双入口发布包仍以兼容版为默认。独立包可以不包含 `dist/game.js`、旧启动器和原生干员包。

独立静态包可按以下命令在本机生成。最后一个参数留空时关闭联机，适合验收单人和静态资源。若要打联机包，请使用已配置的 HTTPS 对战服务地址。单独添加 `--engine` 不会改变正式服或已有发布包。

```sh
npm ci
node tools/field-assets.mjs
node tools/check-content.mjs --engine --cordon-field
node tools/package-toy.mjs --engine --cordon-field --out bin/engine-playtest --api-origin ''
```

兼容构建保留旧大厅和渲染器。

```sh
npm ci
node tools/field-assets.mjs
npm run package-toy -- --cordon-field --api-origin https://game.example.com:8008
```

> **线上发布重要提醒**
> - `npm run package-toy` 已移除硬编码默认后端地址；未传 `--api-origin` 且未设置 `GH_API_ORIGIN` 时，默认写入 `data-api-origin=""`（**纯单人版、关闭联机**）。向线上发布联机版前，必须显式指定后端 HTTPS Origin 并在预览中确认联机大厅可连通。
> - 仅修改或公开 GitHub 仓库不会自动影响已发布的 B 站 Toy 或正在运行的独立游戏服务端；反之，Toy 前端过审后也不会自动更新 Go 服务端。涉及后端协议、数值或 `gameplay.json` / `world.json` 变更时，须在前端过审后同步部署服务端。
> - 生产部署脚本、systemd 服务、TLS 证书与管理员密钥不在公开仓库维护，请始终放在仓库外部或被 `.gitignore` 忽略的本地目录中，切勿提交。

发布包写入 `bin/toy`。本地启动同一套十图目录时使用下方命令。普通九图开发可跳过资源恢复，直接看[本地试玩](#本地试玩)。

## CORDON 合作模式

正式版仅启用运动场。若需开发双图，在本项目与相邻的 `cordon-local` 工程安装依赖，运行 `node tools/bake-cordon.mjs`，再使用不带 `-cordon-field` 的本地开发服务。重烘焙会改变本机资源，建议与正式版复现分开进行。

```sh
./scripts/dev.sh -cordon-field -require-uid=false
```

从[本地联机大厅](http://127.0.0.1:19081/?pvp)选择「无尽尸潮」和地图。支持快速开始或 1–4 人建房。清场后整备 5 秒，靠近补给自动拾取。开局有一次无人机扫描，默认按 H 发射。上方受阻时保留次数。升空后扫描 25 秒，沿八字航线巡逻并自动返航。每击杀 8 名感染者补充一次，最多积累 3 次。L 开关手电。滑铲可以踢击前方感染者，3.2 秒内连续击杀有额外奖励。清场后无人机自动投送补给，扫描期间会排队等候。

运动场也可选择「限时守点」，波间整备 3 秒。小队在 180 秒内依次守住 A、B、C 各 12、16、20 秒。离开或圈内出现感染者时进度暂停，多人同时在圈内不加速。原生小地图显示补给、信标和 9 米内的感染者，扫描期间显示全部感染者。

在支持反射的画质档位下，街道路面、草地和停车场使用实时平面反射。低画质关闭反射时不进行额外绘制。

## 本地试玩

安装 Go **1.26+** 后，在仓库根目录使用 POSIX Shell 运行以下命令。Windows 可使用 Git Bash。无需前端构建或安装 npm 依赖。

```sh
./scripts/dev.sh
```

打开[本机首页](http://127.0.0.1:19081/)，从原菜单选择「联机对战」。选择地图和模式后，点击「快速加入」即可加入公开对局、接替人机。没有可加入的公开房间时自动建房，补满 10 个席位并开始 3 秒倒计时。主动「创建房间」保持编队状态，由房主点击开战。大厅直接选房不会替房主开局。房间均公开，不再提供房间码、邀请链接或私密房流程。进入战场后使用 WASD、鼠标左键开火、右键瞄准、Shift 冲刺、空格跳跃、C 蹲下、R 换弹、1/2 切枪、Tab 战绩、Esc 释放鼠标。

`npm run dev`、`make run` 和 `./scripts/dev.sh` 无参启动时均允许免登录联机，仅监听本机 `127.0.0.1` 的 19081（HTTP）、19643（HTTPS 和 WebTransport）和 19644（WebRTC）端口。脚本优先使用 Go 运行当前源码，找不到 Go 工具链时才尝试 `bin/golden-hour-server`。

传入任意服务端参数后，脚本保留回环地址作为默认值，并沿用 Go 服务默认的 UID 校验。若需本机免登录测试，显式传入 `-require-uid=false`，请勿对外开放这些端口。

灰港隔离区仅在独立试玩服务中提供，普通联机大厅不加载「合作僵尸」。该模式支持 1–4 人在灰港隔离区共同抵御尸潮、恢复供电和通信并撤离。烘焙与启动命令见[灰港本地试玩](docs/design/grayharbor/README.md#本地试玩)。

本机开发自动生成有效期 13 天的 ECDSA 证书，保存在被 Git 忽略的 `.local/`。浏览器通过 `serverCertificateHashes` 校验证书指纹，不需要安装根证书或跳过浏览器安全提示。开发页面必须使用本机 localhost / 127.0.0.1；发给异地好友需要按下文部署 HTTPS 公网服务器。

限制鼠标锁定的内嵌窗口会自动切换到拖动瞄准，避免开局停在暂停页；按住鼠标拖动视角。独立桌面浏览器使用标准 Pointer Lock；手机和平板使用下述触屏操作，不请求鼠标锁定。

Windows 对局内会取消 Ctrl+D、Ctrl+Shift+S 等游戏绑定键组合的浏览器默认动作，不阻断游戏接收按键；菜单和输入框保留正常编辑行为，F11 / F12、Esc 与浏览器退出操作仍可用。战斗画布阻止右键菜单、辅助键导航、拖放和文本框选。失焦、切后台或鼠标锁定丢失时清空键鼠 / 触屏状态并暂停本机操作；返回后点击「继续」，不会自动开火或延迟抢回鼠标。网页无法屏蔽操作系统或扩展提前接管的全局截图 / 鼠标手势；这类行为需在对应浏览器或工具中按站点关闭。

联机客户端兼容 `datagrams.writable` 和 Safari 较新的 `datagrams.createWritable()` 接口，并接收 TypedArray / ArrayBuffer 快照。服务器显式通告 WebTransport 会话的初始流与数据额度，避免 Safari 在握手后一直等待流创建。配置请求最多等待 5 秒，首次入房时每个协议的建链时限各为 12 秒，退出操作最多等待 500 毫秒。

首次加入按 WebTransport、WebRTC、WebSocket 的顺序尝试可用协议。房间不存在等业务错误会直接提示。WebRTC 的可靠通道传房间和战斗事件，无序且不重传的通道传输入与快照。三种连接的玩家可以同房对战，继续由 Go 服务端裁决。房间状态会显示实际连接方式。需要优先测试 WebRTC 时，可打开 `http://127.0.0.1:19081/?transport=webrtc`。

检测到连接中断后，客户端在 14 秒内最多尝试 4 轮恢复，等待重试和切换协议的时间都计入时限。优先重试上次连接，若 UDP 协议失败则优先尝试服务器允许的 WebSocket。握手后收到包含本玩家的有效快照才算恢复成功，超时后回到大厅。

### 公开房间大厅

- 大厅通过 SSE 推送房主呼号、阶段、真人 / 人机数量和可加入状态；不是轮询。只在前台打开大厅且未入房时保持订阅，返回大厅重新获取当前列表。
- 快速加入由服务端在同一把锁内选房并占位，优先填充真人更多的可加入公开房；满房不会超员，多人同时点击不会各自重复建房。进行中加入只替换人机，不重置比分或比赛时间。
- 主动创建房间等待房主开战，结算后也由房主开始下一局；快速加入新建的房间自动开战。玩家从大厅按房主昵称选房，房间内部标识仅用于连接与重连，不作为玩家需要输入或分享的代码。
- 服务端为断线玩家保留席位，对战保留 20 秒，运动场合作模式保留 60 秒。目录人数包含预留席位。全部真人断线后房间暂时隐藏，运动场连续无人在线 30 秒会提前回收。席位保留时限与客户端自动重试时限分别计算。
- 房间已满或已回收时，点选该房间会明确报错，不偷偷改为加入别的房间。目录暂时不可用时仍可快速加入或创建房间；跨站连接仍须通过浏览器证书与来源校验。

## 手机和平板

联机对战和单人训练均支持横屏触屏操作。竖屏显示旋转提示，并暂停本机操作；转回横屏后点击「继续」。联机比赛不会因此暂停。

- 左侧模拟摇杆控制方向与步行速度，带中心死区；仅从右半屏空白区域发起滑动转向。触点捕获后可连续滑过中线，不会切换为移动。
- 按住「开火」连续射击，按住开火键拖动也能转向，可与左摇杆双指同时操作。
- 「瞄准」「冲刺」「蹲下」点按切换；「跳跃」「换弹」「切枪」「检视」接入对应的原生动作。
- 「战绩」点按打开或关闭可滚动的战绩面板；「暂停 / 继续」使用原生暂停菜单。浏览器支持时提供「全屏」按钮。
- 单人与联机均支持「近战」。单人团队死斗提供「手雷」，默认按 G、Q、手柄 LB / L1 或点触屏按钮投掷，每次出生有 2 枚。酒店、地下变电站、装卸货场、国际航站楼和核弹小镇的「经典训练」还提供「军犬」和「飞扑」，静止时按飞扑键可趴下。联机隐藏这三项。
- 菜单、设置、枪匠和房间列表可触摸滚动；常用战斗键至少 44px，HUD 为摇杆和右手按键让位，并支持设备安全区域。
- 在「设置 → 操作 → 自定义摇杆与按键布局」拖动全部战斗控件和功能键；可逐个调整位置、大小及透明度，保存后刷新可恢复。取消或返回不应用草稿，恢复默认也需保存；存储不可用时明确提示仅本次生效。
- 转向灵敏度独立于鼠标设置，瞄准时平滑降低转向速度。可关闭开火键拖动瞄准；独立视角触点与开火同时使用时只应用一组视角位移，避免双重转向。
- 松手、触点取消、切后台、失去焦点、旋转及退出对局会清理相关触屏输入。触屏与实体键盘/鼠标使用独立状态，不会因抬起手指释放仍按住的实体按键。

原型的输入接入由 `tools/adapt-touch.mjs` 唯一匹配补丁生成，已纳入 `npm run optimize`，重复运行不会重复修改。改动原型构建后需重新适配该补丁并运行 `npm run bake-startup`，不可仅修改预烘焙文件的构建哈希。

## 已实现

- 原生主菜单联机入口、原生枪匠装备、原生暂停页和战斗 HUD；没有独立悬浮入口或替换 HUD。
- 实时公开房间大厅、原子快速加入、自建房间由房主开战；从大厅选房，移除房间码、邀请链接及私密房流程。最多 10 名真人，两队各 5 个席位。
- 版本化地图资产、独立玩法实例与通用 GLB 加载器；暮色酒店、地下变电站、装卸货场、国际航站楼、核弹小镇、训练仓库、锈蚀地带、坠机之地和贫民窟均支持团队死斗。进入地图时显示加载进度，退出释放外部地图资源并恢复酒店场景。详见 [地图与模式架构](docs/maps-and-modes.md)。
- 空位自动由 Go 服务端人机补满；真人接替人机，离开后自动补位，断线保留的 20 秒内由 AI 代打。人机沿各地图独立的导航图寻路，核心交火逻辑按原版单人 AI 对齐，由服务端裁决碰撞、弹药、伤害和重生。最后一名真人离开或过期后回收房间。
- 房主断线后由其他在线玩家接任。客户端使用随机会话凭据自动重连，旧连接关闭时不会踢掉恢复后的会话。
- 3 秒倒计时、8 分钟 / 40 分团队死斗、双方比分、击杀播报、Tab 战绩、结算与再次准备开局。
- 服务端 60 Hz 固定步长移动与碰撞，30 Hz 二进制快照；10 人快照 664 字节。
- 客户端预测与服务端校正、远端角色 100 ms 插值、武器 / 站姿 / 装填 / 存活状态同步。
- 十把枪械、服务端射速 / 弹药 / 换弹判定、墙体遮挡、爆头、关闭友伤、重生保护、3 秒重生、脱战回血。
- 最多 200 ms 的目标命中盒回溯；射手位置始终来自服务端。客户端不能提交位置、伤害值或命中结论。
- 精确 Origin 校验、有限的消息 / 房间 / 会话容量、发送速率限制、慢客户端处理、退出确认，以及静态文件访问白名单。

[独立启动器](client/boot-engine.js)加载 [Three.js 运行时](client/three-runtime.js)和[大厅](client/shell-runtime.js)。[单人](client/standalone-match.js)和[联机](client/network-match.js)共用[战斗核心](client/match-core.js)、[画面](client/match-view.js)、武器与 HUD。经典单人通过 Go WASM 支持飞扑、卧倒和军犬，无需连接联机服务。兼容入口继续由 `client/native-runtime.js` 读取旧包，通过 `client/legacy-play.js` 接入相同房间和账号流程。

本地服务的 `/renderer.html?map=favela` 可独立浏览地图，`/training.html?map=favela` 可体验独立 5v5 单人训练。参见[已完成与待办](docs/standalone-training.md)。操作、画质档位和扩展接口见[渲染入口](docs/engine.md#渲染入口)。

**本机完整试玩**　在仓库根目录执行 `node tools/field-assets.mjs`，再运行 `./scripts/dev.sh -cordon-field -require-uid=false -match-history=false -combat-evidence=false '-ice-servers=[]'`。打开[首页](http://127.0.0.1:19081/)即可使用新引擎。需要对照时可打开[旧大厅](http://127.0.0.1:19081/?runtime=legacy)或[旧大厅与旧训练](http://127.0.0.1:19081/?training=native)。同源 Go 服务加 `-engine-only` 后只分发独立入口，无法用查询参数切回旧包。该开关不改变身份要求。详见[架构和复测](docs/standalone-training.md)。

联机人机使用原版视野锥、可见性与声音感知、失去目标后的最后可见位置、转枪收敛和移动目标误差、反应时间、短点射 / 停顿、散布及武器距离衰减。创建房间沿用原生设置中的人机难度，默认普通；之后加入不覆盖，全房间共用，并在大厅和房间原有文字中显示。原版普通难度包含 0.8 伤害倍率，不再使用原先近乎瞬间锁定、持续满射速的简化逻辑。Go 单人模拟器与联机共用移动、命中盒、射击和重生逻辑。单人团队死斗另有玩家手雷规则，联机尚未开放手雷、军犬和穿透。

`npm run export-bots` 从实际原型导出 `internal/game/bot_profiles.json`，并执行未改写的原版瞄准代码生成对照轨迹；测试逐帧核对 Go 结果及实际构建哈希。更新上游原型和优化产物后需重新导出，不能手改哈希绕过校验。

## 低配性能与显卡

原生「设置 → 画面」显示当前 WebGL 渲染器、实际硬件 / 软件类型、创建策略、上下文状态、FPS、画质与渲染分辨率。本次 Windows Chrome 实测使用 Intel Iris Xe / ANGLE Direct3D11 硬件加速；历史性能测量见 [性能记录](docs/performance.md)。若浏览器不公开显卡信息，会显示类型未知，不把隐私屏蔽误报为显卡加速。网页只能提供 GPU 偏好，不能指定核显 / 独显或绕过被禁用的硬件加速。

- 创建 WebGL 2 时依次请求高性能硬件、默认硬件、允许软件的兼容策略；同一画布不反复创建上下文。策略名表示请求，实际是否为软件以渲染器检测为准；部分浏览器即使接受严格请求也可能返回 SwiftShader。没有 GPU 仍可运行，不增加强制阻止或确认步骤。
- 显卡上下文丢失时清空输入并暂停本机操作；浏览器恢复后重建后处理、阴影、FX 图集及环境捕获，等画面可用后再显式继续。恢复期间暂停页显示等待状态，恢复失败会明确提示。联机服务器的比赛继续运行。

- 首次升级会将旧的高画质默认值迁移到自动画质、关闭运动模糊，保留武器、音量、灵敏度等设置。此后手动选择的画质会保存。
- 「特效质量」与「渲染分辨率」独立：分辨率默认 100%，桌面滑杆支持 50%–125%，触屏设备支持 50%–100%。切换特效档位不会修改缩放。胶片颗粒和瞄准边缘模糊默认关闭，可以分别开启。
- 「抗锯齿」默认增强，在显卡支持时启用最多 4× MSAA，并在最终合成时平滑轮廓。「自动」在低 / 中特效下只使用边缘滤波，可在帧率吃紧时选用。
- 酒店压低逆光雾和泛光，补亮室内暗处。友军上身为蓝灰色，敌军上身为暖橙色并带斜纹，蓝白友军标记只在视线未被墙体阻挡时显示。
- 「酒店木门框」可切换大厅东侧 4712 号房入口的木门框材质。高清档按需加载两张 WebP，采用 [Poly Haven Dark Wood](https://polyhaven.com/a/dark_wood) 的 CC0 实拍材质，凹凸与粗糙度分别打包在第二张贴图的 R 和 G 通道。
- 自动模式桌面从中特效起步，触屏、低核心数 / 小内存 / 软件渲染设备从低特效起步。优先降低阴影、光照与后处理；低特效仍在前台对局持续掉帧时，才每次降低 10 个百分点分辨率，自动最低 70%，不抬高用户已手动设置的更低值。有启动宽限与切换冷却，菜单、后台及单帧尖峰不会触发降档。
- 低 / 中特效分别使用 512px / 5 Hz、1024px / 10 Hz 阴影，关闭泛光、AO、地面反射和光束 / 体积光。「自动」抗锯齿在这两档关闭 MSAA。高 / 极高保留完整局部照明和更丰富特效，仍可手动选择。
- 对局最多渲染 60 FPS，菜单 30 FPS，暂停 / 结算 20 FPS，后台 5 FPS。小地图 10 Hz；低画质 PvP 装饰物物理 30 Hz，玩家预测与服务端碰撞仍为 60 Hz，快照仍为 30 Hz。
- 服务端射线与移动碰撞复用 4 米空间网格和查询戳，避免全图扫描与每次查询建立临时集合；客户端预测复用候选缓存与数值网格键。移动输入固定 25 字节，发送缓存复用；快照队列保持只保留最新状态。

复现服务端基准：`go test ./internal/game -run '^$' -bench Hotel -benchmem`。对照数据、适用范围与验证记录见 [性能记录](docs/performance.md)。浏览器诊断仅保存在本页 DOM，不上传。

仅在维护旧兼容入口时，原型使用打包文件，渲染层改动由 `npm run optimize` 顺序执行唯一匹配补丁。`tools/adapt-effects.mjs` 接入独立分辨率、阴影刷新与灯光预算，最后由 `tools/adapt-weapon-balance.mjs` 同步武器数值。重复运行不会重复修改。更换上游构建后需重新适配补丁与地图导出。

在资产桥接与启动预烘焙完成后，`node tools/adapt-clarity.mjs` 可重放画面选项和木门框材质标记，再运行 `npm run export-bots` 刷新对照数据的构建指纹。

## 启动缓存与预编译

静态资源按内容生成版本 URL，使用一年不可变缓存、gzip 和 ETag；HTML 每次校验版本，房间配置与健康接口不缓存。服务器启动时读取并压缩公开资源，运行中不重复压缩；编辑前端文件后请重启服务，使新版本 URL 生效。私钥、仓库、测试文件及 Go 源码不会进入公开资源表。

武器缩略图、轮廓图与迷彩预览已预烘焙在 `assets/armoury.json`，首次启动也直接复用。材质像素首次生成后在空闲时写入 IndexedDB，下次启动直接恢复，保留 UV、色彩空间与过滤参数。缓存按游戏构建哈希隔离，更新后自动重建；存储被禁用、缓存损坏或空间不足时回退到原始生成流程。不会缓存账号、房间或比赛状态。

材质缓存现在按纹理拆分记录，在同一事务中完整读写，避免桌面约 154 MiB 数据超过 Chromium 单条值限制而始终保存失败。手机使用独立缓存键和 72 MiB 上限，只保存缩小后的约 66 MiB 材质，不读取桌面像素包。

`assets/operators.bin` 预生成两队角色网格、角色布料 / 迷彩纹理与默认武器握枪姿势；数据逐字节保留原版模型和像素，不存储动画状态。纹理采用无损预测以配合 HTTP gzip，传输约 3.9 MiB，和酒店构建并行下载；额外等待最多 75 ms，未及时完成或资源缺失时走原生生成路径。约 5 KiB gzip 的 `assets/grips.json` 独立优先下载，使慢网也能复用握枪求解。非预生成配件组合和调试调参仍执行原生求解。网格、像素和姿势均绑定实际渲染器哈希，更新后必须重新烘焙。

武器材质使用 `compileAsync` 并行准备，在进入菜单前等候编译完成，避免逐把同步阻塞；修复了启动时额外生成一把默认步枪的问题。上下文丢失期间等待恢复，并在恢复后重新编译，不继续轮询失效的旧程序；真实编译失败会保留错误而非假装成功。加载阶段变化会刷新等待时间，后台停留不计为启动失败。WebGL 程序属于当前显卡和上下文，浏览器会管理驱动编译缓存，应用不存储跨设备 GPU 二进制。

更新武器模型、迷彩或上游构建后，先运行 `npm run optimize`，再运行 `npm run bake-startup`，打开工具输出的本机地址，等「启动资源预烘焙完成」。工具会更新预烘焙文件并记录构建哈希；重启 Go 服务即可生效。哈希不匹配的预生成资源会安全回退。

## 文件结构

```text
cmd/server/              Go 启动入口、配置、退出信号
internal/transport/      HTTP/3、WebTransport、WebRTC 信令与 DataChannel、连接生命周期
internal/game/           房间、服务端模拟、命中与比赛、二进制协议
assets/maps/            版本化地图包：场景 GLB、碰撞、导航、出生点、许可
assets/embed.go         地图 JSON 权威数据嵌入 Go 二进制
internal/certutil/        开发证书生成、复用和指纹
client/net.js            连接选择、重连、共享协议与预测接入
client/webrtc.js         WebRTC 双 DataChannel 适配、背压与取消
client/simulation.js     与 Go 同步的固定步长预测
client/engine.js         3D 原型适配、远端角色、武器反馈
client/maps/             通用 GLB 加载、地图 HUD、退出恢复与资源释放
client/telemetry.js      自动画质、帧耗时与显卡诊断、小地图/装饰物降频
client/performance-policy.js  自动画质策略、启动宽限与冷却
client/bootstrap.js      启动预加载、本地缓存恢复、异步编译任务
client/startup-cache.js  材质像素与武器图像缓存校验
client/startup-geometry.js  无损模型、像素与握枪姿势编解码
client/desktop-input.js  对局快捷键保护、完整输入清理和显式恢复
client/webgl-context.js  GPU 优先创建、有界诊断与上下文资源恢复
client/touch-input.js    独立触屏输入状态、摇杆死区与模拟量归一化
client/touch-controls.js + touch-controls.css  多点触控、横屏布局与旋转提示
assets/armoury.json      预烘焙武器与迷彩图像
assets/operators.bin + grips.json  原版角色模型、布料像素与默认握枪姿势
client/lobby.js          大厅 SSE 订阅、前后台生命周期与可信后端地址
client/pvp.js + pvp.css  接入原生菜单、公开大厅、房间编队与房主开战
docs/protocol.md         网络协议与权威边界
tools/export-map.mjs     从原型重新导出碰撞地图与导航图
tools/bake-map.mjs       离线烘焙变电站 GLB、碰撞、导航与可复用道具库
tools/map-bundles.mjs    校验版本、资源哈希与发布清单
tools/export-bot-profiles.mjs  从原版导出人机难度、武器规则和瞄准对照轨迹
tools/optimize-renderer.mjs  原型渲染层的可重放性能补丁
tools/optimize-startup.mjs   启动缓存与预编译的可重放补丁
tools/optimize-loading.mjs   角色模型、布料与握枪求解预生成接入
tools/adapt-touch.mjs       原生输入与触屏控制器的可重放接入补丁
tools/fix-minimap.mjs       敌我关系变化时重建原生小地图标记并释放旧动画
tools/adapt-desktop-input.mjs  原生输入门控、菜单编辑与鼠标锁定补丁
tools/adapt-webgl.mjs         原生上下文工厂、编译恢复与环境捕获补丁
tools/adapt-mobile-memory.mjs  手机启动纹理、图集与环境捕获预算补丁
tools/adapt-effects.mjs       独立渲染分辨率、特效分档与阴影/局部照明预算
tools/bake-startup.mjs       从原生渲染器预烘焙武器与迷彩图像
tools/package-toy.mjs        Toy 公开资源白名单打包、后端和分享地址配置
```

更新酒店构建后，运行 `node tools/export-map.mjs` 并打开 http://localhost:3001/，等待「已导出」提示。碰撞数据写入 `assets/maps/hotel/1/world.json`。变电站先运行 `npm ci && npm run bake-map`，由创作源码离线生成资产，浏览器只加载 GLB；再运行 `npm run check-maps` 和测试。发布后的地图需创建新版本，详细规范见 [地图与模式架构](docs/maps-and-modes.md)。

## B站 Toy

`npm run package-toy` 将公开资源构建到 `bin/toy`，默认生成纯单人训练包（`data-api-origin=""`）。构建**联机版**时必须通过 `--api-origin` 或环境变量 `GH_API_ORIGIN` 指定后端 HTTPS Origin；含运动场的版本需同时加上 `-- --cordon-field`。包使用相对路径，入口包含实际渲染器哈希。完整打包、发布前核对与在线影响说明见 [Toy 说明](docs/toy.md)。

Toy 页面来自 `https://www.bilibilitoy.com`。服务端通过 `-origins` 精确允许该来源跨域读取配置、房间目录和交换信令，玩家进入大厅后可按房主昵称选房。

### Toy 身份与累计击杀

非 B站 Toy 页面直接使用默认名字「干员」，不加载或请求 Toy 身份，原生首页保留本地成长，不显示平台登录 / 排行榜入口；联机房主名和玩家名也使用同一默认名字。B站 Toy 宿主仍使用 SDK 昵称及云档 / 互动核验。

完整成长云档将首页原生等级 / 经验 / 战绩 / 武器精通、枪匠配置与解锁账本跨设备合并，旧本地成长可在档案页主动导入，匿名击杀不回填榜单。KR-7、STRIX 9 初始可用；部分武器通过官方 SDK 核验关注作者及 [宣传视频](https://www.bilibili.com/video/BV1drWB6wEyr) 的互动状态解锁。沿用原生菜单，不改变等级或迷彩公式。数据模型、官方类型出处与校验边界见 [Toy 文档](docs/toy.md)。

- 单人训练可以匿名进入，匿名击杀不上榜。进入联机、点击「同步 B站身份」或使用需要授权的功能时，页面才通过官方 Toy SDK 调用 `getUserProfile()`。首次授权由平台确认。正式版联机需要 SDK 返回账号标识（当前通常为 `toyOpenId`）。原生干员名、玩家卡与联机昵称使用 SDK 昵称，房间标题为房主昵称加「的房间」。
- 榜位 `1`、周期 `all` 为当前 Toy 用户的联机与单人训练累计击杀。联机只接受服务端可靠 `kill` 事件的回合号与绝对击杀计数；重复事件和旧回合不重复计入，恢复连接时以当前席位计数建立基线，不补计断线代打的击杀。标准单人训练同样使用房间事件，独立计入训练成绩。经典训练包装原生击杀、结算、重开与退出生命周期，包含最后一杀及结束慢动作期间的击杀。
- `submitScore` 是历史最高绝对值，不是增量。个人云档按浏览器组件分别保存 `{online,training}`，批量读取后求和再提交，避免两个设备覆盖同一个总计。云档组件按 SDK 返回的 Toy OpenID 隔离，同浏览器通过可用的 Web Locks 合并；不使用昵称标识账号。联机 hello 只携带 B 站 Toy SDK profile 返回的 SDK UID；当前 SDK 若没有单独的 `uid` / `mid` 字段，就使用同一 profile 返回的 `toyOpenId` 作为 SDK UID。页面、昵称、URL、本地存储和玩家手填值都不能代替它。平台未提供任何 SDK UID 或本地存储不可用时，未同步击杀仅在当前页面保留，界面明确提示。Toy 云档每个用户 / 作品最多 128 个键，组件用一个键，达到平台限制时保留待同步并报错，不擅自删除历史组件。
- 每杀只更新本地计数；正常结算、提前退出、页面隐藏和手动同步时才写云档与榜单。榜单读取有缓存，仅打开或手动刷新，不轮询；错误不伪装成空榜或同步成功，限流后不会紧接重试。关闭页面时网络发送不保证完成，有稳定标识的本地待同步组件会在下次授权后恢复。超过 Toy 整数分数上限时保留实际累计，不截断成假榜分。
- 作者预览禁止 SDK 写入；未具备作品身份上下文时诚实提示仅本地存档，不注入伪身份或绕过限制。

### 手机 WebView 启动预算

`startupPolicy` 在加载原型前结合移动 UA、UA Client Hints、粗指针及 iPad 桌面 UA 识别手机 / 平板。手机不读取或复制桌面原始像素缓存，常规材质、迷彩和图形 Canvas 使用 512px 边长预算，环境捕获使用 128px 立方体、特效图集使用 1024px；骨骼等按像素索引的数据纹理不做全局缩放。首次创建渲染器即使用低预算，自动画质沿用同一设备判断；旧高画质设置不会在 ready 后重新分配大目标，当次访问中仍可手动调整。桌面缓存和画质选择保留。

## 验证与构建

新增地图、武器或玩法时，先看[引擎扩展指南](docs/engine.md)。十图打包需要 Go 1.26 和 Node.js，打包时会从当前版本生成离线模拟器。下面的校验包含运动场与训练目录。

```sh
npm ci
node tools/field-assets.mjs
npm run check-content
npm run check-content -- --cordon-field
go test ./...
go test -race -timeout 30m ./...
go vet ./...
npm test
mkdir -p bin
CGO_ENABLED=0 go build -buildvcs=false -trimpath -o bin/golden-hour-server ./cmd/server
```

测试覆盖真实 QUIC / HTTP/3 两客户端联机、WebTransport 与 WebRTC 混合对战、真实 ICE / DTLS / SCTP、WebRTC 单人开局和九个人机、可靠事件与二进制输入快照、命中击杀结算、跨传输会话恢复、退出确认、信令跨源与非法请求拒绝，以及人机、物理、枪械和 Go/JS 预测一致性。浏览器单元测试还覆盖自动切换、建链超时、资源取消和发送队列上限。race 检查需要本机 C 编译器。

## 公网运行

使用受信任 CA 签发的域名证书，为 WebTransport 同时开放 **TCP 和 UDP 的同一个端口**，并为 WebRTC 开放 **UDP 8444**（`-rtc-addr` 可改）。普通 HTTP 反向代理不会自动代理 WebTransport，也不会代理 WebRTC 的 ICE 数据端口；`/api/rtc/offer` 是同源 HTTPS 信令接口，可以随页面通过反向代理。

以下两个示例均启用十图，保留默认 UID 校验，并允许 Toy 作品 iframe 的来源。打包时的 `--api-origin` 须与所用示例的 `-public-url` 完全一致，包括非默认端口。九图部署省略 `-cordon-field`，并使用对应的九图前端包。

直接运行二进制时，请在仓库根目录先执行 `node tools/field-assets.mjs` 恢复并校验运动场资源。

```sh
./bin/golden-hour-server \
  -cordon-field \
  -addr=:443 \
  -http-addr= \
  -public-url=https://game.example.com \
  -origins=https://game.example.com,https://www.bilibilitoy.com \
  -rtc-addr=:8444 \
  -rtc-public-ip=203.0.113.10 \
  -cert=/etc/golden-hour/fullchain.pem \
  -key=/etc/golden-hour/privkey.pem
```

将示例 `203.0.113.10` 替换为服务器实际公网 IP。直接绑定公网 IP 的主机可省略 `-rtc-public-ip`，位于 NAT / Docker 后时需设置，并将公网 UDP 端口原样映射到 `-rtc-addr`。同一个 Go 进程提供 `/api/config`、`/connect`、`/api/rtc/offer` 和 WebSocket 接口 `/api/socket`。正式证书模式要求关闭明文 HTTP 开发端口，不返回开发指纹。启用默认 UID 校验时，直接访问后端首页会跳转到 B 站 Toy。

只配置直连不能穿过所有网络限制。需要 TURN 中继时，通过 `GH_ICE_SERVERS` 环境变量或 `-ice-servers` 设置标准 ICE server JSON，例如：

```sh
export GH_ICE_SERVERS='[{"urls":["stun:turn.example.com:3478"]},{"urls":["turns:turn.example.com:5349?transport=tcp"],"username":"short-lived-user","credential":"short-lived-secret"}]'
```

该配置会下发浏览器并用于 Go 端 ICE；请使用可供游戏客户端使用的限时 TURN 凭据。TURN 服务需另行部署，实际可达性取决于该服务和网络配置。

Docker 构建会自动恢复和校验运动场资源，不读取宿主机的 `.local/`。镜像默认提供九图，传入 `-cordon-field` 后启用运动场。请确保容器用户（UID 65532）可读取挂载的证书和私钥。

```sh
docker build -t golden-hour .
docker run --rm -p 8443:8443/tcp -p 8443:8443/udp -p 8444:8444/udp \
  -v /etc/golden-hour:/certs:ro golden-hour \
  -cordon-field -addr=:8443 -http-addr= \
  -public-url=https://game.example.com:8443 \
  -origins=https://game.example.com:8443,https://www.bilibilitoy.com \
  -rtc-public-ip=203.0.113.10 \
  -cert=/certs/fullchain.pem -key=/certs/privkey.pem
```

`GET /api/health` 返回在线人数、房间数和服务端 tick；`GET /api/rooms` 提供公开房间摘要，`GET /api/rooms/events` 推送实时目录。房间存在于单个进程内存中，重启后清空；多实例需按房间路由到同一个进程。Go 服务不包含账号、按水平匹配与持久化战绩；Toy 端另以官方 SDK 保存当前用户的累计击杀。本版不包含 PvP 军犬、投掷物、近战和动态环境破坏同步。

游戏名称、角色与原有美术素材版权归其各自权利人所有。
