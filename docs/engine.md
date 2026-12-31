# Golden Hour FPS 引擎扩展指南

九张团队地图共用 Go 规则、出生、导航和伤害判定。联机由服务端推进，单人训练由浏览器内的 Go WASM 线程推进。运动场内容包另外提供无尽尸潮与限时守点。五张地图的经典训练在新入口使用本地 Go 模拟，包括军犬、飞扑与卧倒。旧入口留作对照。

## 从哪里改

| 目标 | 编辑入口 | 负责校验或执行的模块 |
| --- | --- | --- |
| 地图版本、可用模式、热点轮换 | [地图目录](../assets/maps/catalog.json) | [地图加载](../internal/game/map_assets.go)、[Catalog](../internal/game/catalog.go) |
| 团队死斗变体 | 地图目录顶层的 `teamVariants` | [变体规则和热点配置](../internal/game/content.go) |
| 新目标、复活条件、胜负规则 | 新建实现 `ModeRuntime` 的 Go 文件 | 每个房间由 `ModeRegistration.New` 创建独立实例 |
| 枪械参数 | [武器数值](../tools/weapon-source/balance.mjs) | [生成器](../tools/sync-weapon-catalog.mjs) 与渲染器适配脚本 |
| 枪械槽位、模型、配件与解锁 | [武器目录](../client/weapon-catalog.js) | Go 武器表、客户端枪匠与存档 |
| 首页和菜单 | [入口选择](../client/entry.js)、[独立启动](../client/boot-engine.js)、[大厅组装](../client/shell-runtime.js) | [菜单](../client/shell-menus.js)、[枪匠](../client/shell-gunsmith.js)、[设置](../client/shell-settings.js)、[进度](../client/shell-progress.js) |
| 地图、模式和大厅 | [共享能力表](../client/content-capabilities.js) | [RoomScene](../client/room-scene.js) 负责加载和释放。仅旧路径需要[兼容挂载器](../client/content-adapters.js) |
| 单人和联机共用的战斗 | [对局核心](../client/match-core.js) 与 [战斗画面](../client/match-view.js) | [本地模拟](../client/standalone-match.js) 绑定 Worker，[联机对局](../client/network-match.js) 绑定房间已经建立的连接 |
| 原菜单联机试用 | [OnlineGame](../client/online-game.js) 与 [房间会话](../client/room-session.js) | [模式选择](../client/network-mode.js)、[配装](../client/online-kit.js)、[联机战报](../client/network-report.js) |
| 单人场景与功能支持 | [场景目录](../client/maps/standalone.js)、[模式目录](../client/training-modes.js) | [大厅接入](../client/hosted-training.js)、[视图](../client/training-scene.js)、[本地对局](../client/standalone-match.js) |
| 第一人称与远端干员 | [模型资源](../client/combat-rigs.js)、[武器视图](../client/weapon-view.js)、[干员视图](../client/actor-view.js) | [单人场景](../client/training-scene.js) 和 [联机试用层](../client/online-presentation.js) |
| 第三人称配件 | [服务端外观](../internal/game/actor_gear.go)、[外观协议](../client/actor-gear.js) | [干员模型池](../client/actor-pool.js) 按当前枪型、配件和生命匹配。第一人称仍由实际装备回执驱动 |
| 战斗成长 | [击杀与挑战](../client/combat-progress.js)、[军衔与胜负奖励](../client/rank-progress.js)、[迷彩目录](../client/camo-catalog.js) | [档案适配](../client/native-progress.js) 调用纯计算模块，再向原菜单和当前身份的账本发布变更 |
| 原菜单结算页 | [对局投影](../client/hosted-training-report.js)、[联机核验](../client/network-report.js) | [战报组件](../client/ui/report-view.js) 和 [动效](../client/ui/report-animation.js) 共用单人及联机的同一份数据 |
| 单人可选玩法 | [训练目录](../assets/training/catalog.json) | [浏览器训练入口](../client/maps/training-catalog.js)、[Go 单人房间](../internal/game/solo.go) |

服务端启动时读入目录，检查默认组合、模式 ID、出生点和目标位置。`/api/catalog` 与入房校验共用同一份兼容关系。浏览器用适配器筛选可展示的内容。地图和规则配置随 Go 构建生效，修改后要重新构建并重启服务。

## 渲染入口

在项目根目录运行 `./scripts/dev.sh -cordon-field -require-uid=false '-ice-servers=[]'`。以下链接使用只监听本机的开发服务，访客可以联机。自动验收使用另一套[本机测试服务](../tools/qa-local/README.md)，需要测试身份。正式站点的身份校验保持不变。

| 入口 | 用途 | 生命周期 |
| --- | --- | --- |
| [独立首页](http://127.0.0.1:19081/) | 从原菜单进入联机或单人。单人支持 9 个团队死斗、3 个热点争夺、5 个经典训练，另有 2 个运动场玩法 | 大厅、枪匠和对局轮流使用一个 WebGL 2 上下文。退出后恢复大厅和当前设置 |
| [兼容大厅](http://127.0.0.1:19081/?runtime=legacy)与[原版训练](http://127.0.0.1:19081/?training=native) | 比较同一张地图的两套渲染路径 | 双入口服务支持对照，独立构建不提供旧包 |
| [独立开发页](http://127.0.0.1:19081/training.html?map=favela&quality=high) | 5v5 团队训练、双枪、枪匠和操作调试 | 独立创建 WebGL 2 和本地模拟，不加载 `dist/game.js`。配装和战绩仅供本页调试 |
| [独立地图漫游](http://127.0.0.1:19081/renderer.html?map=hotel) | 检查发布目录中的 glTF 场景与酒店第 3 版 | 不启动大厅、模拟、对战网络或账号 |
| [兼容大厅内的角色对照](http://127.0.0.1:19081/?online=standalone&transport=webrtc) | 用原大厅、原房间接入独立远端干员与第一人称武器 | 仅回环地址启用。`?actors=standalone` 可单测远端干员 |
| [兼容大厅内的战斗对照](http://127.0.0.1:19081/?online=engine&transport=webrtc) | 从旧房间切到独立相机、角色、武器、输入、音效、HUD 与预测 | 保留原大厅，方便单独定位战斗差异。只接受已启用多人服务的回环地址 |

[独立入口](../client/boot-engine.js)并行加载 Three.js、菜单与联机会话，再由 [shell-runtime.js](../client/shell-runtime.js)装配设置、音频、操作、成长、枪匠与大厅。玩家仍在同一套 HTML 和菜单中操作。[对战入口](../client/pvp.js)为两条路径创建同一套连接、身份、进度与房间服务。仅兼容入口通过 [bootstrap.js](../client/bootstrap.js)传入 [legacy-play.js](../client/legacy-play.js) 的旧运行时适配器。新功能通过显式参数和菜单回调接入，独立入口无需读取 `window.GH`。

本机双入口开发服务默认选择新大厅。正式双入口保持原默认值。仅分发独立客户端时，Go 原始资源目录用 `-engine-only`，静态打包用 `node tools/package-toy.mjs --engine --cordon-field --api-origin '' --out bin/engine-playtest`。空 API 地址只提供单人。两种产物共用[资源清单](../internal/transport/engine-files.json)，模型资源名和 HTML 地址规则不同。不能将 Toy 产物直接当作 Go 的 `-root`。新增依赖请核对静态导入、动态导入与 Worker 路径，运行 `node tools/check-content.mjs --engine --cordon-field`。详见[验收记录](benchmarks/engine-shell-20261231.md)。

[原菜单导航](../client/ui/menu-router.js) 将页面、按键、点击、返回栈和可见性回调集中管理。训练和联机的选图页沿用现有菜单结构。添加页面时注册处理器，把未消费的动作留给宿主，避免每个页面另行包装键盘入口。入口实现见 [training-picker.js](../client/training-picker.js) 和 [online-lobby.js](../client/online-lobby.js)。

[独立大厅](../client/shell-stage.js)持有画布与渲染时钟，向[停机坪](../client/maps/operator-stage.js)传入干员和背景。干员从当前获准配装取主武器，使用对局骨骼、握点和大厅专属服装。枪匠与对局通过[渲染器借用接口](../client/render-surface.js)接管画布，归还时按最新画质与尺寸恢复。菜单武器预览不修改玩家生命或战斗装备。兼容入口保留[旧适配器](../client/maps/operator-lobby.js)。

独立入口按配装通过[模型加载器](../client/weapon-model.js)获取主武器。涂装解码与模型下载可以并行，默认枪不需要读取涂装包。大厅、对局和枪匠各自管理 GPU 纹理，在会话内共享原始像素。兼容入口继续使用[武器安装器](../client/combat-models.js)按需预热。

各入口都经 [three-runtime.js](../client/three-runtime.js) 注册同版本 Three.js r180。独立页请求单独的浏览器构建。GLTFLoader 与渲染器共用构造函数和资源编号。修改 Three 版本时先确认宿主版本，再从锁定依赖运行 `npm run vendor-map-loader`。

[map-scene.js](../client/maps/map-scene.js) 共用下载校验、解码、材质、天空、阴影和资源释放。正式对战由 [gltf-scene.js](../client/maps/gltf-scene.js) 额外负责场景切换、可破坏玻璃和宿主状态恢复。独立端由 [scene-viewer.js](../client/scene-viewer.js) 管理相机、帧调度和上下文恢复。只有无动画、无水面的独立场景可以在相机静止时停绘。对战保留角色和动态阴影的更新节奏。

### 联机与训练怎样共用战斗

1. [训练选择](../client/training-picker.js) 和 [房间场景](../client/room-scene.js) 都按目录解析地图版本和模式能力。未选择的场景、小地图和感染者渲染模块按需加载。内容标识、校验值或版本不匹配会在加载阶段报错。
2. [房间会话](../client/room-session.js) 持有账号绑定、网络连接、重连与战绩记账。[联机引擎](../client/online-game.js) 为每张地图借用一次大厅画布，为每局新建预测、输入、战报和帧调度。退出时按相反顺序清理。加载时收到的最终名单可以先保留，地图验证后只呈现一次。
3. [对局核心](../client/match-core.js) 消费可靠事件和快照。底层可以是浏览器内 Go WASM 或远端服务。联机暂停停掉本机操作，服务器继续。新视图复用训练的绘制和音效代码，保留联机独有的远端插值、场景就绪确认和断线恢复。
4. [枪械配装](../client/online-builds.js) 以服务器确认的枪械参数为准。发射表现可提前播放，命中、弹量、击杀及奖励须等服务器确认。个人射击统计仅用于战报，见[协议](protocol.md)。新增玩法需要在 [networkMode](../client/network-mode.js) 确认客户端适配器和地图能力都可用，再加入联机测试。

### 结算页与成长

- [成长规则](../client/online-kills.js)按房间、局次、席位和已确认击杀数计奖。占点贡献可以增加记分板得分。成长奖励只计可归属给玩家的击杀与胜负奖励。合作模式展示该局表现，不写团队经验。任何渲染、页面重建和回房操作都不能再次计奖。
- 复用 `#pg-end` 和原按钮的点击代理。新战报将确认后的军衔、武器精通和当局勋章交给组件，使用一次性界面数据。切枪不会抹掉前一把武器已获得的迷彩。未收到可信终局名单时保留可核实的比分，不补造奖励。
- [菜单时钟](../client/report-clock.js)把原菜单的帧时间交给当前战报。切页、隐藏和重开释放动画。减少动态效果时立即显示终值。对局中切换账号会清除原账号的成长节点、精准度和开火数，公共记分板保留。[原路径适配](../client/native-report.js)在原对局准备时预取同一份战报视图，沿用宿主的结束回调。模块未加载或没有已绑定的对局时，保留原版生成器。
- [射击统计](../client/shot-stats.js)只接受本人成绩中的有效计数。旧战斗代码通过[回合记录](../client/round-record.js)区分恢复席位与新入场，独立联机由[网络战报](../client/network-report.js)处理，独立单人从本地模拟读取。三者共用[击杀勋章](../client/match-medals.js)。爆头勋章按致命击杀计算，一次击杀前有多次头部命中也只算一次。
- [武器挑战](../client/weapon-challenges.js)负责条件与进度计算。[旧界面适配](../client/rpk-challenges.js)保留原入口和武器政策。结算只读上一局确认的成长与精通，加载期间同步到的其他设备击杀不会计入本局。新增挑战时同时核对枪匠、武器访问政策、局内通知、结算以及旧档恢复。
- [纯页面检查](../tools/qa-local/report-isolated.mjs)独立验证战报。实际对局交给当前菜单管理焦点、解除鼠标锁和跳转。结束后返回房间无需中途展示首页。

### 接入新的内容

- `trainingByMap` 读取发布目录。独立单人还要通过 `standaloneSceneSupported` 和 `trainingAdapter`。合作模式必须声明角色资源集。模拟端再次校验地图、版本、场景哈希及模式。经典训练只在支持该能力的单人地图启用，禁止用联机命令切入。
- 地图适配器提供场景准备、恢复及释放。酒店使用 [独立灯光与材质](../client/maps/hotel-standalone.js)，联机仍保留原酒店的活动道具和物理。为地图新增镜像或离屏通道时，每个相机要独立更新可见范围，切换到无反射档位后释放渲染目标。
- 联机的 [RoomScene](../client/room-scene.js) 先核对目录，再装载地图和模式。地图声明 `sharedActorLayer` 后才能挂共享干员。模式声明 `independentActors` 前必须能在没有原生骨骼的座位上完成雷达、命中、物理和观战。更换场景或退房时取消正在解码的模型并清理当前层。资源超时或不兼容时按层保留原画面。
- [远端角色](../client/online-actor-view.js) 与碰撞代理共用一次插值采样。第一人称只借用现有渲染通道的场景和相机。换枪和换弹读取当前槽位与服务端确认的配件，未就绪期间继续显示原模型。`RoomSession` 和 `Engine` 仍拥有网络、生命、输入、弹量、命中与结算。禁止再启动一套联机模拟或让展示层发送开火命令。

### 地图数据、出生与动作时钟

- [地图服务](../internal/transport/map_responses.go) 启动时序列化只读的地图定义和目录，保留普通与 gzip 两种正文。`dataRevision` 标记地图定义的内容，场景资产仍由版本与资源摘要检验。增加一个版本号相同、碰撞不同的构建时，目录中的内容号也会改变。预压缩仅覆盖 HTTP 地图和目录，不改变帧快照或静态模型。新入房时先对照连接配置的 `catalogRevision`，命中同一内容号就复用原数据。过期、场景不匹配及 HTTP 409 合计只允许强刷一次。见[目录与缓存协议](protocol.md#map-discovery-and-reuse)。
- [选点逻辑](../internal/game/team_spawn.go) 允许在出生点标注 `"role": "reserve"`。倒计时优先使用普通点，空间不足才考虑预备点。两者都要满足安全和间距约束。开打后预备点与普通点同等参与选点。
- [近战时序](../client/session-timing.js) 供训练和联机表现读取。训练按模拟时间在命中点发出一次操作，联机从当前动作进度取样，不在武器层重复发消息。滑铲从移动模式判断，不能只用蹲姿判断。旁观时镜头过近的感染者只在观战视角临时隐藏。

[射击散布](../client/shot-pattern.js) 让本地霰弹枪的显示射线使用已确认配装的散布值，和 [Go 弹道](../internal/game/combat_aim.go) 共用一份[回归样本](../internal/game/testdata/shot-pattern.json)。每次扣扳机仍只向模拟提交一条消息。远端射击事件没有配装和随机种子，仍展示枪管方向。联机恢复时由[装备恢复](../client/weapon-recovery.js)按权威快照对齐枪槽和换弹状态，旧动作不能补发已经丢失的换枪指令。

### 检查地图与画质

在本地 Go 服务的相同端口访问 `/renderer.html?map=favela&quality=high&dpr=1`。拖动鼠标环视，滚轮推拉，WASD 移动，Q/E 降低或升高，Shift 加速，R 复位，H 隐藏或显示界面。触屏设备可单指环视、双指捏合推拉。双击画布可恢复界面。地图选择器只加载选中场景。桌面极高档对普通不透明表面的颜色贴图使用 −0.35 级 mip 偏移，保留三线性过滤和原有采样次数。光照贴图、透明边缘和自定义着色器沿用原设置。移动端沿用现有纹理和像素预算。

`camera=x,y,z,yaw,pitch,fov` 用米、弧度和垂直视场角度数表示，旋转顺序为 YXZ。`ui=0` 隐藏工具栏。首帧后可用 `window.mapViewer.stats()` 查看最近一帧的绘制次数、三角形、资源数和上下文状态。可复验的同机位截图与计时命令见[渲染回归](../tools/qa-local/README.md#独立渲染和画面对照)，实测结果见[场景渲染对照](benchmarks/renderer-20261230.md)。

## 示例一　给酒店加一个 120 秒、12 分的速战模式

把以下字段合入 `assets/maps/catalog.json` 的顶层，与 `maps` 同级。

```json
{
  "teamVariants": [
    { "id": "blitz", "name": "速战", "timeLimit": 120, "scoreLimit": 12 }
  ]
}
```

将现有酒店条目的 `modes` 改为 `["tdm", "hardpoint", "blitz"]`，保留已有的 `hardpoints`。运行 `npm run check-content`，输出中只有酒店应出现 `blitz`。重新启动本机服务，在大厅选择酒店和速战。新模式沿用 5 对 5、人机补位、出生策略和团队 HUD。时间以秒计，分数为 1 到 65535 的整数。仓库默认目录没有启用此示例。

如果要在酒店单人训练中启用速战，先从原训练组的 `maps` 移出酒店，再复制该组为独立组，只保留酒店，并在组内 `modes` 追加 `{"id":"blitz","name":"速战"}`。每张图仅能属于一个训练组，组内所有地图都要支持所列玩法。未登记训练组的地图只要支持 `tdm`，就自动获得标准团队死斗和四档难度。其他未登记地图会从训练列表隐藏。仅需要保留原型玩法的训练组设置 `classic: true`，它在菜单中追加独立入口。

## 示例二　接入一张地图

1. 按[地图包规范](maps-and-modes.md#地图包)准备 `assets/maps/<id>/<version>/`。在同一坐标系导出场景、碰撞、导航、双方出生点和锚点。发布过的版本保留，修改几何时新建版本目录。
2. 在 `maps` 中追加类似 `{"id":"arena","version":"1","modes":["tdm"]}` 的条目。地图和模式 ID 使用小写字母、数字、下划线或短横线，以字母或数字开头，最多 32 个字符。每张发布地图都显式列出允许的玩法。
3. 常规 GLB 使用 `clientScene: "gltf"`。需要地图卡片时在 `client/maps/map-profiles.js` 登记预览资源，核对 Go 静态白名单和 Toy 包。新场景类型通过 `registerMapScene` 注册，只有经典训练的外部地图还需要 `prepareTrainingWorld`。
4. 启用热点时把 `hardpoint` 加入该图的 `modes`。以下片段展示轮换顺序，前两项各引用 `gameplay.json` 中唯一的锚点，第三项直接使用地图坐标。实际位置必须匹配新图，至少设三个互异的中心点，半径须大于零。

```json
{
  "hardpoints": [
    { "name": "北门", "anchor": "hp-1", "radius": 5 },
    { "name": "中庭", "anchor": "hp-2", "radius": 6 },
    { "name": "南楼", "pos": [2, 3.8, 12], "radius": 4.5 }
  ]
}
```

团队死斗每队至少提供 5 个互不重叠、可站立的出生点。需要人机分路时，在 `gameplay.json` 的 `anchors` 中设置 `tdm-lanes` 数组，放入 2 至 8 个导航节点的精确三维坐标。所有出生点都要能走到每个交战点。进入目录时统一校验并构建路径表，详见[人机寻路](../internal/game/bot_navigation.go)。Source 导入器在 [navigation.py](../tools/source_bsp/navigation.py) 中保存选点，重新烘焙会核对高度和连接数。

运行 `npm run check-maps` 和 `npm run check-content`。启动一局，检查出生方向、楼层高度、遮挡、导航连通、占点顺序和退出后的资源释放。

## 新增一类玩法

参考 [热点争夺](../internal/game/hardpoint.go)。在 `ModeRuntime` 中实现地图约束、阵营、出生、目标更新、命令处理、复活、结算和快照。将每局计时器和占领进度放在实例中。需要定制掉线保留和中途加入策略时，实现 [reconnectPolicy 或 lateJoinPolicy](../internal/game/room_admission.go)。

在 `mapRegistry.teamModes()` 注册对战玩法的工厂。独立合作地图沿用 `NewFieldHub` 和 `cordonModes` 的入口。当前房间校验上限为 10 人、2 队。复用已有 HUD 时填写对应的 `ClientAdapter`，新 HUD 通过 `registerModeAdapter` 注册。适配器的 `prepare(context)` 响应取消信号并返回释放函数。新增浏览器文件时同步检查 `internal/transport/static.go` 和 `tools/package-toy.mjs` 的资源清单。

至少测试两个房间互不影响、强制加入不支持的地图被拒绝、断线恢复、切出场景后无残留，以及胜负条件只结算一次。目录示例覆盖在 [content_test.go](../internal/game/content_test.go)。

## 装备与投射物

1. 在 [equipment.go](../internal/game/equipment.go) 注册装备 ID、冷却、库存回执和使用函数。通过 `ModeRegistration.Equipment` 给玩法配置每次出生的额度。只在训练里启用时，在 [soloModes](../internal/game/solo.go) 里配置即可。例如标准训练的 `tdm` 分配两枚 `frag`。地图只提供场景与碰撞。
2. 房间在 `modeState.equipment` 下发授权。客户端在 [session-equipment.js](../client/session-equipment.js) 将装备映射到操作、库存字段与表现。键鼠、触屏和手柄从 [action-policy.js](../client/action-policy.js) 读取同一份操作权限。HUD 和样式跟随权限。
3. 动画出手时发送 `use-equipment`，附装备 ID、回合和方向。Go 检查角色、库存、冷却和回合，按每条命记录使用数。[projectile.go](../internal/game/projectile.go) 管理房间内的飞行实例，具体装备提供碰撞步进和效果。玩家阵亡保留已出手的投射物，回合结束时清空。
4. 补测跨房间隔离、死亡与重生、切枪不补库存、无授权时的输入以及退场清理。新装备若需新的动画或操作，仍要实现对应的原生渲染和输入绑定。

## 新增或调整武器

1. 在 [武器目录](../client/weapon-catalog.js) 增加 `wireId`、模型、解锁策略及配件选项。每个配件槽的第一项是出厂件，也是旧档默认值。保持现有槽位、配件顺序和协议上限 `[4, 6, 10]` 不变。增加第 11 把枪时要追加协议版本，核对客户端声明、服务端允许范围及旧客户端回退测试。
2. 在 [数值表](../tools/weapon-source/balance.mjs) 设置近远伤害 `stats.dmg`、衰减区间 `stats.range`、每分钟射速 `stats.rpm`、最远射程 `reach`、换弹秒数 `reload`、散布 `spread` 和人机交战距离 `botDistance`。采用 `extendedBuild` 的枪械还要填写 `hipBloom` 和每个非出厂配件的 `attachments`。其中 `mag`、`reserve` 是绝对弹量，其余字段为倍率。无数值影响的配件填 `{}`。生成器会检查配件 ID 和允许的字段，再导出服务端配置。
3. 常规导入枪械沿用 `model("文件名.glb")`，共用原生步枪动作。在 [装配参数](../client/weapon-rigs.js) 填写 GLB 节点、镜具和枪口坐标及世界模型握点，单位为米。在 [第一人称握持](../client/first-person-grip.js) 校准手腕、配件握姿及换弹接触点，位置单位为毫米。第一人称、枪匠和世界模型共用装配流程，M200 另有栓动和瞄准逻辑。
4. [独立第一人称](../client/weapon-view.js) 和 [第三人称](../client/actor-view.js) 根据模型和动作定义装配。同步确认 [预设解析](../client/weapon-presets.js)、[角色挂点](../client/weapon-sockets.js)、近远景、复活后外观和 [同步协议](protocol.md#第三人称武器外观)。兼容入口中的旧经典训练与原生联机继续使用 `dist/game.js` 的动作，仍要为兼容入口提供原生武器定义并核对后坐和换弹。通过以下命令生成 Go 表和资源。渲染器有变化时，按预烘焙工具输出打开本机地址，等其完成再进行下一步。提交变更前核对 AI、握枪、缩略图和启动包均由新构建生成。

```sh
npm run sync-weapons
npm run optimize
npm run export-bots
npm run bake-startup
npm run bake-weapon-icons -- --all
cp .local/weapon-icons/armoury.json assets/armoury.json
node tools/bake-startup-pack.mjs
```

### 武器缩略图

[缩略图生成器](../tools/bake-weapon-icons.mjs)在离线浏览器里调用[对局和枪匠共用的模型加载器](../client/weapon-model.js)，按目录的原厂配装绘制剪影、线稿与透明彩色卡片。它直接从工作目录读取模型，不需要启动游戏服务，也不加载旧引擎。浏览器依赖的安装方法见[本机验收](../tools/qa-local/README.md#准备)。

- 新武器或旧图重复时，运行 `npm run bake-weapon-icons`。默认只补缺图或与已有枪相同的图。只改了某把枪的模型时，使用 `npm run bake-weapon-icons -- --weapon vector`，可重复传入 `--weapon`。统一风格时使用 `--all`。
- 先查看 `.local/weapon-icons/comparison.png`。确认轮廓、枪口方向和默认配件后再复制同目录的 `armoury.json`。只更新缩略图无需重新运行旧引擎的烘焙步骤。保留手雷、迷彩色样和版本标识。
- [图集检查](../tools/armoury-icons.mjs)根据配件目录生成旧大厅所需的原厂查找键。旧工具重新生成色样时保留实际模型的图标。独立构建只保留普通 ID 和对应彩色卡片。运行 `npm run check-content` 和 `node --test tools/armoury-icons.test.mjs` 检查缺失、重复、图像尺寸和新旧入口的一致性。

## 构建和回归

运行 `node --experimental-vm-modules tools/bench-menu.mjs` 检查首页的静态依赖，也可以在末尾传入本地打包目录。该工具不执行游戏代码，列出引入六个场景模块时增加的文件数、字节与逐文件 gzip 后的大小。真实下载时序、帧时间和内存需要浏览器另测。

[成长基准](../tools/bench-progression.mjs)用内存访客档比较本地 Git 基线与当前源码，核对解锁和实际写入内容后再计时。运行 `node tools/bench-progression.mjs`，结果口径见[本轮验收](benchmarks/engine-20261231.md#同步击杀开销)。

建议使用 Go 1.26.12、Node.js 24 和锁文件安装依赖。修改 Go 模拟或运动场模拟数据后，使用 `npm run build-solo` 更新离线产物。普通地图和训练目录可独立更新，重新构建 Go 服务和静态包即可。

```sh
npm ci
node tools/field-assets.mjs
npm run build-solo
npm run check-content
npm run check-content -- --cordon-field
npm run check-content -- --engine --cordon-field
make check
go test ./...
npm test
npm run package-toy -- --cordon-field --out bin/verify
npm run package-toy -- --engine --cordon-field --api-origin '' --out bin/verify-engine
```

`check-content` 读取真实 Go 目录并对照客户端场景、模式、训练组合、武器顺序与渲染资源指纹。十图命令行打包从当次源码重新编译离线程序，结果直接写入产物目录。示例未指定联机地址，发布联机版前请按 [Toy 说明](toy.md) 设置后端。浏览器双人联机、武器存档和触屏布局的手动验收入口见 [本地整合测试](../tools/qa-local/README.md)。
