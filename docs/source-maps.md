# 三张 Source 地图的团队死斗适配

在「联机对战」选择「团队死斗」后可快速加入或自己建房。单人训练也提供这三张图。面对梯子宽面，站立向前移动即可攀爬，持续向前可踏上平台。横移或后退能脱离梯子。

| 地图 | 输入文件 | 双方出生点 | 可攀爬梯子 | 实际场景 |
|---|---|---:|---:|---|
| 训练仓库 Killhouse | `de_killhouse.zip` | 10 + 10 | 1 | [仓库及高台](../client/maps/previews/killhouse.webp) |
| 锈蚀地带 Rust | `dm_rust.zip` | 16 + 16 | 2 | [钢架与梯子](../client/maps/previews/rust.webp) |
| 坠机之地 Crash | `Crash_lite_12MB.zip` | 12 + 14 | 4 | [直升机残骸](../client/maps/previews/crash.webp) |

## 还原范围

- 从 BSP 读取地图面、地形、纹理坐标、光照、实体和物件放置数据。碰撞、可见几何与出生点共用米制坐标。训练仓库和锈蚀地带的外部游戏材质及模型未随 ZIP 提供，使用自制替代件。坠机之地读取了包内的 87 个模型实例，直升机本身由两段残骸组成。
- 个别外部摆件没有匹配模型，三图按表格顺序各略过 9、87、61 个实例。远景地形、替代物件和部分标记与原作有差异。原图的爆破触发器不参与团队死斗，玻璃按静态表面处理。地图包内的 `build.json` 记录源 BSP 的 SHA-256 和转换统计。
- 自动检查道具或相连道具组与场景三角面的接触。容差为 1 厘米，超出容差的短距离偏差连同碰撞一起校正，超过 45 厘米时停止生成以便人工检查。仍须实地检查悬挂件、堆叠物和楼梯，几何接触不能保证所有接头都准确。
- 梯子两侧的支架分别检测实际墙面。遇到镂空钢架时会加密采样，找到窄横梁后把支架接到梁上。若任意一侧找不到支撑面，导入会停止并报告位置。
- 实际放行的玩法由 `assets/maps/catalog.json` 决定。导入的地形、斜坡使用分段碰撞，机器人依赖可步行的导航图。梯子供玩家使用，机器人不会规划爬梯路线。
- 三个压缩包由用户提供，未附再分发许可。运行项目无需安装 Source 游戏或上传原始 ZIP。对外发布前需确认地图和包内资产的授权。

## 画质和渲染预算

导入器在物件定位之后，用最终场景的三角面计算静态遮挡和软阴影。墙面和地面复用原有光照图集，斜坡依照位移网格取样。道具沿用顶点色。不同表面使用原有标准材质的粗糙度和金属度参数，颗粒、磨损、锈迹在导入时生成。游戏中保留动态角色阴影，灯光数量、阴影贴图分辨率和纹理采样槽没有增加。

| 地图 | 原 GLB 字节 | 当前 GLB 字节 | 含天空及光晕的三角形 | 图元批次 |
|---|---:|---:|---:|---:|
| 训练仓库 | 4,276,248 | 3,815,792 | 66,611 | 48 |
| 锈蚀地带 | 4,278,164 | 3,708,300 | 86,239 | 39 |
| 坠机之地 | 10,938,472 | 10,003,804 | 229,706 | 93 |

烘焙写入前和 `npm run check-maps` 都会按地图核对原始预算，包括文件字节、解码后顶点与索引缓冲区字节、顶点、三角形、批次、贴图像素、采样槽和投影物件数。训练仓库的朝上平地只接收阴影。锈蚀地带蓝桶下面的木托盘沿用场景的木材批次和桶组的遮挡盒。

可把旧项目根目录传给 `node tools/source_bsp/previews.mjs --compare /path/to/before`。目录需要包含三张地图的 `assets/maps/<id>/1/manifest.json` 和 `scene.glb`。每张地图固定相机，使用 640 × 360 视口和 1024 像素 PCF 阴影，在同一个 WebGL 渲染器中预热并交替测量各 24 帧，统计包含投影在内的绘制调用和三角形，计时包含同步读回。该测试只覆盖静态地图，实际对战帧率还受设备、角色和特效影响。

## 本地重新生成

检出的版本已经带有成品。只有重新导入才需要 Python。当前转换器支持上表三份未压缩 VBSP 20/21 数据及其已知资源格式。工具按 BSP 文件名选择配方，输出到各自的开发版 `1` 目录。发布过的地图需要另开版本并更新目录。

```sh
npm ci
python3 -m venv .local/source-env
.local/source-env/bin/python -m pip install -r tools/source_bsp/requirements.txt
PYTHON=.local/source-env/bin/python npm run bake-source-maps -- \
  /path/to/de_killhouse.zip /path/to/dm_rust.zip /path/to/Crash_lite_12MB.zip
```

按 [QA 工具说明](../tools/qa-local/README.md) 安装 Playwright 和 Chromium 后生成选图卡。工具通过本地请求拦截直接读取刚生成的 GLB，用客户端加载器渲染。

```sh
.local/source-env/bin/python tools/source_bsp/test_bake.py
node tools/source_bsp/previews.mjs
npm run check-maps
npm run check-content
go test -count=1 -run 'TestSource|TestLadder' ./internal/game
node --test client/training-world.test.js client/map-picker.test.js
```

完整 Go 测试让角色沿所有敌对出生点之间的路线实走，检查出生遮挡、开局和七架梯子的落点。加 `-short` 会跳过逐条实走。还可在本地 QA 服务运行时用下列命令验证同一对客户端连续切换地图、开局、结算和退房。

```sh
TDM_MAPS=killhouse,rust,crash node tools/qa-local/flows.mjs
```
