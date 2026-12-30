# Golden Hour FPS 引擎扩展指南

九张对战地图的标准团队死斗共用 Go 规则、出生、导航和战斗逻辑。联机在服务端运行，单人训练在浏览器 Worker 里运行。两者都用同一套房间、快照和场景生命周期。五张原有地图另提供「经典训练」，由原型的 JavaScript 循环保留军犬和飞扑。

## 从哪里改

| 目标 | 编辑入口 | 负责校验或执行的模块 |
| --- | --- | --- |
| 地图版本、可用模式、热点轮换 | [地图目录](../assets/maps/catalog.json) | [地图加载](../internal/game/map_assets.go)、[Catalog](../internal/game/catalog.go) |
| 团队死斗变体 | 地图目录顶层的 `teamVariants` | [变体规则和热点配置](../internal/game/content.go) |
| 新目标、复活条件、胜负规则 | 新建实现 `ModeRuntime` 的 Go 文件 | 每个房间由 `ModeRegistration.New` 创建独立实例 |
| 枪械参数 | [武器数值](../tools/weapon-source/balance.mjs) | [生成器](../tools/sync-weapon-catalog.mjs) 与渲染器适配脚本 |
| 枪械槽位、模型、配件与解锁 | [武器目录](../client/weapon-catalog.js) | Go 武器表、客户端枪匠与存档 |
| 地图场景、HUD 和大厅 | [适配器注册](../client/content-adapters.js) | [RoomScene](../client/room-scene.js) 负责装载和释放 |
| 单人可选玩法 | [训练目录](../assets/training/catalog.json) | [浏览器训练入口](../client/maps/training-catalog.js)、[Go 单人房间](../internal/game/solo.go) |

服务端启动时读入目录，检查默认组合、模式 ID、出生点和目标位置。`/api/catalog` 与入房校验共用同一份兼容关系。浏览器用适配器筛选可展示的内容。地图和规则配置随 Go 构建生效，修改后要重新构建并重启服务。

## 渲染入口

- 对战和训练从 `index.html` 启动。[bootstrap.js](../client/bootstrap.js) 定位宿主，注册宿主已有的 Three.js，等待原生对象就绪，再调用 `startGame(runtime)`。[native-runtime.js](../client/native-runtime.js) 负责解析宿主调试表。引擎、输入、模式和装备接收当前会话的依赖。加接口时在适配层明确传递字段或操作，保持模拟可独立测试。
- 地图漫游从 `/renderer.html?map=favela` 启动。它独立创建 WebGL 2 上下文，按发布目录列出 glTF 地图，不启动旧包、大厅、音频、物理、网络或训练 Worker。酒店仍走原生场景。可从支持团队死斗的地图跳转至独立训练。
- 单人团队死斗从 `/training.html?map=favela&quality=high` 启动。独立入口复用 Go WASM 单人模拟、地图、角色和握持资源，不加载 `dist/game.js`。详见[阶段交接](standalone-training.md)。

三个入口都经 [three-runtime.js](../client/three-runtime.js) 注册同版本 Three.js r180。只有独立页请求单独的浏览器构建。GLTFLoader 与渲染器共用构造函数和资源编号。修改 Three 版本时先确认宿主版本，再从锁定依赖运行 `npm run vendor-map-loader`。

[map-scene.js](../client/maps/map-scene.js) 共用下载校验、解码、材质、天空、阴影和资源释放。正式对战由 [gltf-scene.js](../client/maps/gltf-scene.js) 额外负责场景切换、可破坏玻璃和宿主状态恢复。独立端由 [scene-viewer.js](../client/scene-viewer.js) 管理相机、帧调度和上下文恢复。只有无动画、无水面的独立场景可以在相机静止时停绘。对战保留角色和动态阴影的更新节奏。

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
4. 第一人称武器动画仍由打包后的 `dist/game.js` 提供。新增枪型仍需通过可重复运行的适配脚本提供原生武器定义，核对后坐轨迹和换弹动画。通过以下命令生成 Go 表和资源。渲染器有变化时，按预烘焙工具输出打开本机地址，等其完成再进行下一步。提交变更前核对 AI、握枪、缩略图和启动包均由新构建生成。

```sh
npm run sync-weapons
npm run optimize
npm run export-bots
npm run bake-startup
node tools/bake-startup-pack.mjs
```

## 构建和回归

建议使用 Go 1.26.12、Node.js 24 和锁文件安装依赖。修改 Go 模拟或运动场模拟数据后，使用 `npm run build-solo` 更新离线产物。普通地图和训练目录可独立更新，重新构建 Go 服务和静态包即可。

```sh
npm ci
node tools/field-assets.mjs
npm run build-solo
npm run check-content
npm run check-content -- --cordon-field
make check
go test ./...
npm test
npm run package-toy -- --cordon-field --out bin/verify
```

`check-content` 读取真实 Go 目录并对照客户端场景、模式、训练组合、武器顺序与渲染资源指纹。十图命令行打包从当次源码重新编译离线程序，结果直接写入产物目录。示例未指定联机地址，发布联机版前请按 [Toy 说明](toy.md) 设置后端。浏览器双人联机、武器存档和触屏布局的手动验收入口见 [本地整合测试](../tools/qa-local/README.md)。
