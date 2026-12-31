# 独立训练与引擎解耦

## 试玩

首次在干净工作目录运行时，先执行 `npm ci` 和 `node tools/field-assets.mjs`。后者从仓库的 `content/cordon-field/1` 校验并恢复运动场资源，已有不同内容时会停止。然后在仓库根目录运行以下命令。开发服务只监听本机，允许访客试玩。[自动验收服务](../tools/qa-local/README.md)使用另外的端口和模拟身份。

```sh
./scripts/dev.sh -cordon-field -require-uid=false -match-history=false -combat-evidence=false '-ice-servers=[]'
```

[独立入口验收](benchmarks/engine-shell-20261231.md)记录本轮的浏览器、构建和存档检查。[上一轮报告](benchmarks/engine-20261231.md)保留旧大厅内的对战迁移数据。

**玩家入口**　从[本机首页](http://127.0.0.1:19081/)选择「单人训练」或「联机对战」。两者共用原有菜单、枪匠、设置、结算、身份和进度逻辑。独立入口从启动到退出都不加载 `dist/game.js`。完整目录有 10 张图、19 个单人组合。未装运动场时有 9 张图、17 个组合。

**联机试用**　创建房间后由房主开战，快速加入直接匹配。服务端按配置检查身份和配装。联机与本机模拟共用对局核心，合作模式使用专用表现层。纯静态构建没有配置 API 地址时，首页只提供单人玩法。

| 原菜单训练 | 支持范围 | 结算和成长 |
| --- | --- | --- |
| 团队死斗 | 暮色酒店、地下变电站、装卸货场、国际航站楼、核弹小镇、训练仓库、锈蚀地带、坠机之地、贫民窟，5v5 一名本地玩家加九名人机 | 沿用确认击杀和原有胜负奖励 |
| 热点争夺 | 酒店、航站楼、核弹小镇 | 占点贡献计入个人得分。经验仍由原有击杀与胜负规则结算 |
| 无尽尸潮、限时守点 | 已包含运动场的版本，本地一人对抗感染者 | 显示该局个人分、连杀与合作统计，不写团队战绩和武器经验 |
| 经典训练 | 暮色酒店、地下变电站、装卸货场、国际航站楼、核弹小镇 | 本机 Go WASM 计分，支持飞扑、卧倒、军犬和同一战报页面 |

**开发入口** [独立训练页](http://127.0.0.1:19081/training.html?map=favela&quality=high)用于直接调试团队死斗、武器和操作。[地图漫游](http://127.0.0.1:19081/renderer.html?map=hotel)可单看地图。两页不依赖 `dist/game.js`。独立训练页不读写玩家云档，不提供额外的联机入口。

单人训练无需登录 B 站或连接对战服务器。首次加载和更换未缓存的内容时，仍需从静态站点读取资源。准备完成后，碰撞、人机、计分与开火都在本机执行。模拟线程在发出就绪事件前若遇到临时下载错误，200 毫秒后只重试一次，两次共用 45 秒上限。退出会取消重试。收到就绪事件后不会自动重建对局。断网冷启动仍取决于浏览器缓存。

### 入口和回退

| 运行环境 | 首页选择 |
| --- | --- |
| 双入口开发服务，回环地址且带本地开发标记 | 默认独立入口。也可用 [`?runtime=engine`](http://127.0.0.1:19081/?runtime=engine) 明确选择 |
| 双入口开发服务，回归旧行为 | [`?runtime=legacy`](http://127.0.0.1:19081/?runtime=legacy) 进入旧大厅。若单人也要用旧实现，使用 [`?training=native`](http://127.0.0.1:19081/?training=native)。旧诊断参数仍从兼容大厅进入 |
| 双入口正式构建 | 默认使用兼容入口。渲染参数不授予身份，也不能修改对战地址 |
| 独立静态包或 Go 服务开启 `-engine-only` | 直接运行 `client/boot-engine.js`。旧脚本没有打包，URL 参数不能回退。切回旧版需要替换构建或改回服务启动选项 |

[经典模式](../internal/game/solo_classic.go)以本地团队死斗为基础，额外处理角色姿态与[军犬逻辑](../internal/game/solo_k9.go)。每队同时最多一只军犬，充能 80 秒，部署时长上限 40 秒。默认键位可用 X 或 Z 改变姿态，B 或 3 召唤军犬，触屏也有对应操作。军犬的追踪、扑击和受击由模拟端判断，[经典模式视图](../client/modes/classic-view.js)只驱动画面、提示和小地图。普通死斗和多人房间不会启用这些规则。

静止时按姿态键会卧倒，有移动输入时会飞扑。桌面下方等低矮位置允许匍匐通过。无法起身时，屏幕会提示「上方有遮挡，爬出后起身」。爬出遮挡区后可再次按姿态键，若只够蹲姿高度则先蹲起。

### 原菜单与存档边界

1. [加载器](../client/hosted-training.js) 在点击时申请鼠标锁，暂停大厅绘制。独立 HUD 在独立样式范围内渲染，沿用大厅的键位、触控布局、灵敏度、开镜偏好和音量。训练期间只借用原画布，不额外创建 WebGL 上下文。
2. [大厅对局](../client/hosted-training-game.js) 在读取已解锁主副配装时绑定本局账号。枪匠在暂停阶段修改的方案下局才生效。模型准备、Go 线程预热和首帧呈现完成后才确认开局。加载中失焦会等待焦点恢复，真正暂停时本地模拟停止。触屏训练转到竖屏会暂停，回到横屏后由玩家点击「继续」。竖屏提示层也提供返回主菜单。
3. [战绩监听](../client/hosted-training-progress.js) 只接收本线程的有效席位、回合、已确认击杀和最终名单。只用最终名单确认经验，重复击杀、预测、快照及老对局迟到消息均不能重复发奖。加载时更换已登录账号会退出选图，局中换号即使切回原用户也不会把之后的成长记给当前用户。匿名开始训练无需等待登录。
4. [结算适配](../client/hosted-training-report.js) 在现有战绩页内生成[三列战报](../client/ui/report-view.js)，小屏保留切栏。进入战报、重播和切栏都不写档。切换账号会清除上一账号的成长与射击统计，保留公共比分。缺最终名单时只显示能确认的对局数据。再开局时重读配装，更换模拟线程。退出后释放画面、控件和本局监听，按当前画质和窗口尺寸恢复大厅的分辨率、阴影和输入。
5. `weapon-camo.js` 只借用允许的迷彩图像，独立枪械涂装与遮罩由当前场景管理，保留瞄具、铭文和枪口。动态涂装高光仍有差异。没有改存档结构。

### 计奖和配装归属

- 共享的 [击杀](../client/combat-progress.js) 和 [结算](../client/rank-progress.js) 逻辑可在不调用旧引擎的击杀与奖励函数时运行。显示的 XP 拆成计入成长的得分、胜利或完赛奖励。按同一序号回放不能再解锁或加分。
- [配件和迷彩条件](../client/weapon-challenges.js)供枪匠与战报共用。已确认的迷彩和配件在原 HUD 消息栏显示。小屏逐项轮换，打开记分板期间保留剩余显示时间，换号或新开局清空。手雷、军犬和近战击杀增加总击杀，不能额外增加任何枪械的精通。
- 本局武器增量来自本局实际确认的击杀。跨设备同步可以改变个人总进度。即使累计击杀一次增加多次，只有能识别的最后一次记入对应武器。战报读取老玩家全配件权益及永久配件记录，用于判断黑曜石等迷彩。
- [原生进度适配器](../client/native-progress.js)保留访客自己的主武器选择。已登录用户的配装不会覆盖访客选择，导入访客档仍需玩家主动操作。[存档协议](toy.md)沿用已有版本和键格式。
- 开火统计只能来自当前席位的模拟结果。独立单人也在本地开启射击统计，出膛前取消或拒绝的开火仍可有预测动画，但不能计入最终开火数。若终局名单迟到超过两秒，单人先保存已确认击杀，展示已有信息并结束本局记账。迟到数据不能再发奖或回放旧提示。
- [联机战报](../client/network-report.js)只接受本回合本席位的射击汇总。断线重连允许补显示统计，不能凭欢迎消息领取奖励。没有统计时显示横线，有效的零次开火显示 0。

### 独立开发页的操作与战绩

从训练页或暂停界面右上角的「操作」进入设置。自动识别和手动选择都支持鼠标键盘、屏幕触摸和标准手柄。切换「调整开镜偏好」只编辑对应设备的操作习惯。「操作方式」决定实际使用的设备。对每种设备可分别选按住或点按开镜，也能启用开火时自动开镜。

- 键鼠可通过「自定义键位」设置键盘、鼠标侧键和滚轮。冲突时可以取消，确认替换才会移除旧绑定。暂停默认用 Esc。按住战绩键（默认 Tab）查看两个队伍。
- 触屏左手摇杆移动，右半屏开始滑动转向，手指划过中线后仍然控制视角。触屏开镜默认点按切换。轻触顶部比分打开战绩，再点一次收起。战绩展开后会清除旧的按住动作并停止陀螺仪转向。
- 陀螺仪可设为关闭、仅开镜生效或始终开启。运动权限受浏览器、安全连接和上层容器限制，授权要由用户主动操作触发。
- 标准手柄的 LT、RT 分别瞄准、开火，Y 切枪，View 查看战绩，Start 暂停或继续。连接和恢复后先松开按键、放开扳机并将摇杆回中，防止误触。摇杆死区、转向速度和纵轴反转可以调整。

本页读取当前浏览器中已有的键位、设备和转向偏好。改动只在本次页面有效，刷新时恢复。训练没有写入账号、云存档、成长、枪匠方案或原版操作设置。完整的移动按钮布局编辑和游戏平台授权仍在原入口。

### 战斗反馈

开场数字由 Go 对局阶段和剩余时间决定。命中、爆头、消灭、连杀与受击方向使用对局事件。霰弹命中同一帧合并播放一次确认音。方向标记优先取弹道或爆炸方向，同步跟随玩家转向。显示至多三个来袭方向，复活后清空。

小地图按地图的导航间距生成一次平面图，多层通道合并显示。没有规则网格时使用碰撞体平面。地图以本地玩家为中心，金色标记本人、蓝色箭头标记队友。敌方开火时短暂标出枪口位置，1.25 秒后消失，标记不会跟踪玩家。暂停、查看战绩和结算共用同一张表，按得分、击杀和阵亡排序。结束时用最终房间数据校准快照之间发生的最后一杀。

### 武器与配装

在独立开发页选择一把主武器和 STRIX 9。点「枪匠」改装当前枪，拖动或用方向键旋转，双击或按 Home 复位。可直接开始训练，也可按 Esc 或「返回配装」换枪。「恢复原厂」仅重置当前这把枪。

[试用 SCAR-H 全息镜与 30 发弹匣](http://127.0.0.1:19081/training.html?map=favela&quality=high&gunsmith=1&weapon=scar&optic=scarholo&muzzle=scarquiet&underbarrel=scarvgrip&magazine=scar30&stock=scarlight&other-weapon=pistol&other-magazine=ext) · [试用 VESPER 9 全息镜与 48 发弹匣](http://127.0.0.1:19081/training.html?map=killhouse&gunsmith=1&weapon=smg&optic=holo&muzzle=suppressor&underbarrel=laser&magazine=ext&stock=light)

当前目录共有 49 个可用槽位、138 个选项，包含原厂件和空位。按每把枪的可选项相乘再求和，共 1,917 种单枪配装，不计迷彩和双枪排列。手枪没有枪托槽。界面用原厂方案作为数值对照，「后坐动作」指第一人称动画幅度，伤害与实际射击判定仍由 Go 决定。

高亮的武器负责出场，搭配栏显示另一把枪及其容量。键盘用 `1` 取主武器、`2` 取副武器、`Q` 来回切换，触屏点「切枪」。随身两把枪分别保留弹量，切换不会重启模拟、读取文件或重新生成模型。M12、STRIX 9、Mk 14 和 M200 每次按下只发射一发，其余武器支持按住连射。

页面只在本次打开期间记住每把枪最近成功使用的配装，链接使用 `weapon`、`optic`、`muzzle`、`underbarrel`、`magazine` 和 `stock` 记录配装，省略的字段沿用原厂值。搭档参数使用 `other-` 前缀。`gunsmith=1` 在页面准备好后打开枪匠。无效选项只回退该槽。旧链接默认搭配原厂 STRIX 9，单独指定手枪则配 KR-7。该开发入口独立于正式解锁策略，不读写玩家存档、枪匠方案和成长数据。

| 直接试玩 | 瞄具 | 弹量 / 备弹 | 换弹时间 |
| --- | --- | --- | --- |
| [KR-7 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=ar&magazine=std) | 反射式 | 30 / 150 | 2.1 秒 |
| [RPK 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=rpk&magazine=rpk40) | 机械 | 40 / 120 | 3.2 秒 |
| [RPK 弹鼓](http://127.0.0.1:19081/training.html?map=favela&weapon=rpk&magazine=rpk75) | 机械 | 75 / 150 | 4.2 秒 |
| [ACR 6.8 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=acr&magazine=acr30) | 机械 | 30 / 150 | 2.2 秒 |
| [ACR 6.8 扩容](http://127.0.0.1:19081/training.html?map=favela&weapon=acr&magazine=acr45) | 机械 | 45 / 180 | 2.53 秒 |
| [SCAR-H 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=scar&magazine=scar20) | 机械 | 20 / 100 | 2.5 秒 |
| [SCAR-H 扩容](http://127.0.0.1:19081/training.html?map=favela&weapon=scar&magazine=scar30) | 机械 | 30 / 120 | 2.9 秒 |
| [Vector .45 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=vector&magazine=vec25) | 机械 | 25 / 150 | 1.85 秒 |
| [Vector .45 扩容](http://127.0.0.1:19081/training.html?map=favela&weapon=vector&magazine=vec40) | 机械 | 40 / 200 | 2.183 秒 |
| [Mk 14 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=mk14&magazine=mk1420) | 机械 | 20 / 100 | 2.6 秒 |
| [Mk 14 扩容](http://127.0.0.1:19081/training.html?map=favela&weapon=mk14&magazine=mk1430) | 机械 | 30 / 120 | 3.016 秒 |
| [VESPER 9 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=smg) | 机械 | 32 / 160 | 1.7 秒 |
| [VESPER 9 扩容](http://127.0.0.1:19081/training.html?map=favela&weapon=smg&magazine=ext) | 机械 | 48 / 240 | 1.87 秒 |
| [VESPER 9 快换](http://127.0.0.1:19081/training.html?map=favela&weapon=smg&magazine=fast) | 机械 | 32 / 160 | 1.36 秒 |
| [M12 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=shotgun) | 机械 | 6 / 30 | 每发 0.4 秒 |
| [M12 扩容](http://127.0.0.1:19081/training.html?map=favela&weapon=shotgun&magazine=ext&other-weapon=pistol&other-magazine=ext) | 机械 | 8 / 30 | 每发 0.33 秒 |
| [STRIX 9 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=pistol) | 机械 | 15 / 75 | 1.3 秒 |
| [STRIX 9 扩容](http://127.0.0.1:19081/training.html?map=favela&weapon=pistol&magazine=ext&other-weapon=m200&other-optic=m200long&other-magazine=m200ext) | 机械 | 23 / 115 | 1.43 秒 |
| [M200 原厂](http://127.0.0.1:19081/training.html?map=favela&weapon=m200&optic=m200scope&magazine=std) | 原厂 3× | 5 / 25 | 2.8 秒 |
| [M200 扩容](http://127.0.0.1:19081/training.html?map=favela&weapon=m200&optic=m200long&magazine=m200ext) | 远望 4.65× | 8 / 40 | 3.164 秒 |
| [M200 快换](http://127.0.0.1:19081/training.html?map=favela&weapon=m200&optic=m200prism&magazine=m200fast) | 棱镜 2.34× | 5 / 25 | 2.324 秒 |

M200 的三种瞄具和三种弹匣可以任意搭配。上表列出三个例子。按住瞄准键射击，枪栓复位后自动重新开镜。下一发需要松开再按开火键，实际射速由 Go 控制。拉栓中按一次换弹会在 1.25 秒动作结束后开始换弹。暂停冻结动作时间，死亡、近战或投雷会清除待执行的换弹。

M12 在新版团队训练中逐发装填。每装入一发，Go 扣减一发备弹并更新弹管。枪内有弹且完成上次射击的冷却后，可开枪中断装填。切枪、近战和投雷时保留已装入的弹药。扩容沿用整管 2.64 秒，分为八次装填。该行为由非合作的单人 Worker 启用，运动场、旧版训练、联机玩家和人机仍然整管换弹。

团队训练首次进入时准备地图、单人模拟、手臂、握姿与人机使用的 KR-7、RPK、VESPER 9、M12。VESPER 9、M12 和 STRIX 9 由 [compact-model.js](../client/compact-model.js) 根据项目握姿与枪型数据在本地生成，无额外模型及纹理请求。ACR、Vector、SCAR-H、Mk 14、M200 按需加载，在同一页面内每把枪仅需成功下载一次。切换同一把枪的配件时共用原始模型与纹理，按需组装当前几何。切换到另一把枪后，释放上一个非人机武器的渲染资源，保留已验证的文件内容。切回时可以离线重新解码。新枪下载失败可继续使用原配装或重试。

切换成功后才更新按钮与链接。切换配装无需重载地图或重启模拟线程。开局时向 Go 发送配件 ID，等首个装备正确的快照再打开 HUD。实际弹量、备弹和换弹时间由 Go 决定。开镜动画按配装控制，机械瞄具使用模型的准星。

## 依赖和生命周期

| 模块 | 职责 | 所有权和限制 |
| --- | --- | --- |
| [training.js](../client/training.js) | 组装页面、输入、时钟、声音、画面和对局 | 页面持有渲染环境，离开时取消加载并统一清理 |
| [maps/standalone.js](../client/maps/standalone.js) | 训练、漫游共用目录筛选和默认场景 | 目录决定地图和模式可用性，展示配置仅提供推荐场景和相机 |
| [training-session.js](../client/training-session.js) | 协调准备、开局、帧循环、暂停、结算、换图、重开 | 同一时刻最多一局和一个帧循环，上一局的迟到事件不能传给新局 |
| [standalone-match.js](../client/standalone-match.js) | 预热本地 Worker、验证地图版本及模式、构造入局消息 | 在成功交给对局核心前负责取消和清理，准备就绪后等用户开局 |
| [match-core.js](../client/match-core.js) | 处理输入预测、快照、弹药确认及权威事件 | 通过参数接收连接、地图、模式和入局回调，不需要 DOM、Three.js、Worker 或大厅 |
| [training-controls.js](../client/training-controls.js)、[training-input.js](../client/training-input.js) | 输入采样、设备切换、手势和手柄边沿 | 复用项目的键位、开镜偏好、摇杆与陀螺仪逻辑，停止时清除物理按键状态 |
| [training-settings.js](../client/training-settings.js)、[training-keys.js](../client/training-keys.js) | 设备设置与键位冲突处理 | 复用原版绑定规则，训练页只修改内存中映射 |
| [training-feedback.js](../client/training-feedback.js)、[training-hud.js](../client/training-hud.js) | 命中优先级、来袭方位、播报、倒计时 | 来袭角度和声音共用同一个方向计算函数 |
| [training-tactics.js](../client/training-tactics.js)、[radar-plan.js](../client/maps/radar-plan.js) | 双队战绩、小地图和敌方开火位置 | 复用对局时钟，小地图至多 20 Hz，实时战绩仅在展开时刷新 |
| [training-audio.js](../client/training-audio.js) | 枪声、脚步、交互和空间声像 | 限制 16 路并发，优先保留本人射击和命中提示，暂停清音。远端开火事件缺少配件信息，消音效果仅用于本地武器 |
| [training-scene.js](../client/training-scene.js) | 组合地图、人物、武器、玻璃和特效 | 只接收所需的地图与碰撞世界，画面和 HUD 分别接收对局事件 |
| [compact-model.js](../client/compact-model.js) | VESPER 9、M12 和 STRIX 9 模型及握持定位 | 每种配置合并为一个网格，动件通过顶点属性分组 |
| [compact-view.js](../client/compact-view.js) | 短枪握持与动作 | 第一与第三人称共享动件时序，枪机、护木和套筒独立运动 |
| [m200-profile.js](../client/m200-profile.js) | 瞄具倍率、开镜时间、镜圈过渡和拉栓动作 | 旧入口和独立视图共用纯计算函数，独立页无需加载旧枪械控制器 |
| [m200-view.js](../client/m200-view.js) | 驱动第一、第三人称的枪栓 | 每个实例独立控制位移和旋转，复用几何体和贴图 |
| [weapon-presets.js](../client/weapon-presets.js) | 按武器目录和各槽位的 ID 校验并缓存配装 | 仅按需生成，基础预设清单供快速选择和回归测试使用 |
| [training-loadout-menu.js](../client/training-loadout-menu.js) | 在原有配装页切换快速选择和完整枪匠 | 只在当前页面记住每把武器的配装，等待模型准备成功再切换 |
| [training-loadouts.js](../client/training-loadouts.js) | 解析入口参数并组装开局配件 | 依据武器目录选择消息字段，不传伤害和弹药数值 |
| [attachment-profiles.js](../client/attachment-profiles.js) | 中文名称、准星、倍率、后坐动作和枪口效果 | 老枪的弹量和计时预览与 Go 对照，实际开局只发送 ID |
| [gunsmith-preview.js](../client/gunsmith-preview.js) | 展示当前装备的三维模型 | 复用游戏绘图上下文与装备网格，静止时停绘，不渲染地图 |
| [carbine-model.js](../client/carbine-model.js)、[rifle-model.js](../client/rifle-model.js) | 组装 KR-7 及六把导入枪械 | 共用原始材质，按配件槽位选取几何 |
| [combat-rigs.js](../client/combat-rigs.js) | 管理手臂、握姿、共用枪械和本地变体 | 两槽均准备成功才切换。手臂共用贴图，退出训练先释放视图再释放共享资源 |
| [weapon-model.js](../client/weapon-model.js) | 校验枪械和配件，合并共享几何 | 场景持有模型。第一人称持有私有动画材质和手臂，第三人称持有远景简化模型，退出时先释放视图再释放共用资源 |

单人模拟和原联机入口共用 [snapshot-codec.js](../client/snapshot-codec.js) 解析快照、[join-hello.js](../client/join-hello.js) 构建入局数据。原入口保留兼容导出。玻璃碰撞与画面依据同一套 [glass-state.js](../client/glass-state.js) 规则分别消费事件。弹孔不会解除碰撞，只有确认整块破碎后才放行。

M200 开镜使用同一台场景相机，根据实际放大倍率换算视野并同步调整转向灵敏度。开镜过程中模型逐步让位给 HUD 镜圈，无需第二次渲染地图。详见 [training-scene.js](../client/training-scene.js)。[standalone-match.js](../client/standalone-match.js) 按瞄具传入移动预测参数和动作时长，通用对局核心只处理操作和计时。调整配件时须与 [Go 的武器数值和开镜判定](../internal/game/m200.go) 对照。

丢失 WebGL 上下文时，[scene-disposer.js](../client/scene-disposer.js) 解绑旧的 GPU 资源，保留位图、骨架和静态批次的裁剪信息。新材质如果通过 `onBeforeCompile` 注入额外纹理，应通过 `shaderTextures` 列出它们。恢复后由原来的渲染器和模拟线程继续工作。

### 开火和装填边界

- `shotAck` 只表示开火请求已处理。单人训练还要对照最新快照的冷却、Go 可提前接收的五步缓冲和实际剩余子弹。模拟落后时最多为一次有效点按保留 150 毫秒。暂停、切换武器、换弹、复活或超时会取消排队。自动武器松手后不会继续补射。M12 的逐发装填和射击冷却分开计算。

- 只有本地适配器启用 `waitForShotAck`。连续开火保留至多一帧、最多四个模拟步长的时间差。同一把枪上一发还没确认时，暂缓下一次预测，避免在帧率突变时重复占用 Go 唯一的提前开火缓冲。如果切枪或投雷紧跟最后一发，保留一次操作，确认扣弹后再发出，避免取消 Go 缓冲中的射击。暂停和复活会取消尚未发送的操作。迁移联网时须按往返延迟重新验证。
- [Go 对局](../internal/game/game.go) 在换弹截止时间使用和开火相同的微秒容差。[快照](../internal/game/protocol.go) 中活动的换弹计时至少为 1 毫秒，避免弹量入账前 HUD 提前放行下一枪。客户端只接受 Go 发来的 `reloadStep` 启用逐发动画。
- 一局结束退出或重新开局会新建 Worker。Chrome 正常启用缓存、相关资源已缓存时验证过同图断网重开。禁用缓存再断网仍可完成当前对局，但无法保证退出后再次加载 Worker。首次进入和未缓存的新地图仍需静态资源。

## 增加一套独立武器配置

1. 核对武器目录中的模型和配件 ID，确认 [weapon-sockets.js](../client/weapon-sockets.js) 有握把、枪口与瞄具定位。复用这些数据时无需引入第一人称动作模块。
2. 校准第一人称开镜、手指、换弹动作和第三人称持枪、枪口、远景几何。在武器目录中登记可选件并补充名称和视觉参数，无需枚举每一种组合。如人机也会使用，在训练模型池中登记原厂模型。
3. 对照真实 Go WASM 的入局配装与换弹反馈。新增弹匣或弹鼓后检查首发、补弹、备弹和换弹后的首发，再验证切换时不重复下载或遗留独立材质。

## 增加一种连接方式

1. 由适配器准备版本匹配的地图、连接和握手参数，传给 `createMatchCore`。等画面准备完再调用 `start()`。连接发布 `event`、`snapshot`、`disconnected`，提供 `input`、`send` 和 `leave`。
2. 连接可以实现 `setPaused` 冻结本地模拟。真正的联机房间会继续运行，接入前需要单独验证暂停、后台恢复、断线重连和中途加入。登录鉴权及房间选择留在联机入口。
3. 用可控的连接与时钟测试首帧、重复启动、启动失败、迟到事件和资源释放，再用真实客户端复测。打包测试会检查独立页是否重新引入原生引擎、联机传输或平台账号代码。

## 回归验证

在项目根目录执行。浏览器测试使用隔离服务，依次运行，Playwright 和浏览器路径见[环境说明](../tools/qa-local/README.md)。

```sh
npm test
go test ./...
npm run check-content -- --cordon-field
node tools/qa-local/standalone.mjs --map=killhouse --quality=low --lifecycle --out=.local/qa-desktop
node tools/qa-local/standalone.mjs --map=favela --touch --lifecycle --out=.local/qa-touch
node tools/qa-local/training-inputs.mjs --out=.local/qa-inputs
node tools/qa-local/gunsmith.mjs --out=.local/qa-gunsmith
node tools/qa-local/gunsmith.mjs --touch --out=.local/qa-gunsmith-touch
node tools/qa-local/training-loadouts.mjs --out=.local/qa-loadouts
node tools/qa-local/training-loadouts.mjs --touch --out=.local/qa-loadouts-touch
node tools/qa-local/training-loadouts.mjs --compact-only --touch --out=.local/qa-compact
node tools/qa-local/training-loadouts.mjs --m200-only --touch --out=.local/qa-m200
node tools/qa-local/training.mjs --map=favela
node tools/qa-local/renderer.mjs --scope=viewer
node tools/qa-local/transports.mjs
```

本地运动场资源位于 `.local/cordon`，未随源码提交。缺少它时部分测试会跳过，运动场内容校验也需要这份资源。

本轮已验证键鼠和模拟触屏在资源就绪后断网对战、双指移动和转向、失焦暂停、WebGL 恢复、换图后上一局 Worker 关闭。训练仓库自然结算 35 比 40，点击「再来一局」后计分重置、弹药回满且首枪收到确认。航站楼及核弹小镇玻璃已使用实际地图的碰撞和渲染数据做程序化验证。

此前 P3 验收在 Chrome 进入 8 张独立团队地图并检查 9 名人机、倒计时和雷达。另用真实 Go WASM 完成三局 5v5，将事件在 Chrome 回放给战斗界面与音效模块，核对命中、方向、连杀、复活和结算。手柄与陀螺仪使用模拟输入。音效峰值使用浏览器离线音频渲染测量，实体设备听感和性能仍需要实测。

## 原菜单中的独立联机对局

- **房间和开局**　[OnlineGame](../client/online-game.js) 只接手对局。场景和画布可以跨局复用。第一帧可见后确认就绪，重连或切到后台时进入可恢复的暂停状态。中途入场若在地图装载时已经结束，保留当局的可靠终局消息和奖励回执，装载后走同一结果页。第一次进入已结束的房间不会补领上一局。团队和热点玩法把新到的玩家留在编队页，参赛者仍能查看成绩。等待中重新连接会保留各自的页面。
- **选图和换队**　快速加入和建房对照服务端目录，旧选项下架时刷新一次并提示重选。已经加入或已被真人占满的队伍不能重复加入，有普通人机的对方队伍仍可换入。回合结束后的队伍表标明击杀与死亡。
- **配装和换枪**　[联机配装](../client/online-kit.js) 区分菜单方案、当前生命实际持枪与服务端确认规格。首局按握手选择主枪，团队模式局中修改在下次出生应用。恢复原席位沿用手持槽位和剩余弹量。合作模式的波间复活保留手持槽位，缩小弹匣时优先把溢出的子弹转入备弹，新一场再使用选定主枪。
- **其他玩家的枪**　完整联机试用由服务端按 [外观协议](protocol.md#第三人称武器外观) 告知当前实际持枪的可见配件。两把相同枪型可以装不同的弹匣、瞄具。模型池只为当前快照中有需求的配件加载几何，同款共用，随角色切换或退出释放。先用原厂模型过渡，随后配件到达不重置枪口火光与枪机动作。死亡和切枪时保留当前画面中仍在显示的枪械，直至插值追上对应动作。人机接管、重连、明确切回原厂时清除不再适用的外观。未传迷彩、背包、存档或等待复活的下一套配置。
- **命中与观战**　[联机画面](../client/online-match-view.js) 复用训练 HUD、声音、武器和干员。自己的开火回声不会再次触发枪声和后坐力。运动场观战使用队友视角，切换目标不改变本人战绩。倒地队友在原雷达上用金色十字提示，救援资格由服务端判断。
- **结算与账号**　[联机战报](../client/network-report.js) 读取本席位的实发、命中与头部命中数。一发多弹丸最多算一次命中。旧服不提供数据、数字不合法或账号已切换时显示「—」。重连可以补回已结束这一局的计数，统计本身不能触发成长写入。房间建立和写入前核验当前身份，迟到的旧账号回执失效。

## 当前边界与剩余迁移

- 独立大厅、训练和联机均能在缺少旧包的目录中构建。旧大厅与烘焙工具仍在仓库中，用于回退与对照。联机实测采用本机测试身份和控制器，尚未切换正式站点。
- 原生联机在本机可通过 [`?online=standalone`](http://127.0.0.1:19081/?online=standalone&transport=webrtc) 试用新手臂、武器和干员。原有服务器仍决定命中、弹量和移动。未适配的动作、缺少模型和功能不兼容时使用原有画面。该对照入口不订阅外观消息，远端按武器 ID 展示原厂模型。完整引擎连旧服务端也使用此回退。
- [独立酒店特效](../client/maps/hotel-standalone-effects.js)在较高画质下加入受预算控制的静态平面反射和窗光。动态人物不会出现在该反射中。旧版交互道具、灯光、材质和军犬动作仍可能有细节差别。
- [酒店场景](../client/maps/hotel-standalone.js)负责室内外环境贴图的预处理和回收。生成两份反射纹理后马上释放预处理用的临时资源，保留用于上下文恢复的原图。[地图释放器](../client/scene-disposer.js)负责回收普通投影物体的深度材质，不销毁大厅和其他场景的渲染器。
- 发布前仍需移动真机帧时间、显存与首载检查，真实平台授权、云同步冲突、公网拥堵、不同传输与内置浏览器验证。保留可回退版本。
