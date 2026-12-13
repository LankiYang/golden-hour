# HANDOFF：接手维护指南

## 当前交接 · 2026-12-13

先读[本版发布说明](docs/releases/2026-12-13-perf-save.md)。Toy 与襄阳正式服已同步。新环境需运行 `node tools/field-assets.mjs` 恢复运动场，再使用 `--cordon-field` 打包。部署使用 `GH_CORDON_FIELD=1`，详见[服务器运维](docs/server.md)。玩家历史记录沿用 `9d7b030`，数据留在服务器。

## 以下为 2026-11-14 历史交接，旧入口和发版步骤已停用

本交接记录包含 **2026-11-14 17:00 +08:00** 宁波部署及 17:05 公网验收。运行代码提交为 `d7efdce7a00e135073b1d591553eb5b7af8184ab`；后续交接文档提交不属于运行二进制。本轮没有上传或提审 Toy，也不表示手机真机验收。先读本页，再按任务进入 [迭代记录](CHANGELOG.md)、[Toy 运行与发布](docs/toy.md)、[服务器运维](docs/server.md)、[协议](docs/protocol.md) 和 [性能记录](docs/performance.md)。

## 接手开发中的改动（2026-11-14）

以 `c6e22dc` 为基线，移除房间码、邀请链接和私密房流程；所有创建请求均生成公开房并自动开局，从大厅选房。房间内部 ID 与恢复凭据继续用于网络路由和安全重连。

新增 `client/touch-layout.js`、`touch-settings.js`：在原生「设置 → 操作」配置触屏布局，拖动位置、调整大小和透明度，支持保存、取消、恢复默认及存储失败提示。右半屏发起视角手势，独立触点归属避免多指重复转向；独立触屏灵敏度、开火拖动开关与安全区域边界用于训练和联机。Toy 打包白名单包含新模块，默认仍暂停联机。

大厅联机的桌面输入与跑步表现另有修复：`client/pointer-lock.js` 同时处理 Promise 与 Safari 的事件式 Pointer Lock，失败回原生暂停页，点击「继续」重新锁定；拖动瞄准由玩家明确选择。`client/locomotion.js` 恢复原版相机 / 枪动画的步频、方向、幅度和事件；预测位置按渲染帧插值，快照校正平移两个端点，大位移 / 重生重置旧误差。仅表现层改动，不改变服务器移动和命中裁决。

联机人机的核心交火已按原版单人 AI 迁移：感知视野 / 遮挡、重新露头反应、转枪与瞄准误差、点射停顿、散布和难度伤害 / 距离衰减；不再独立猜测强度参数。`npm run export-bots` 从实际 `dist/game.js` 导出人机配置与原版 JavaScript 瞄准对照轨迹，`bot_parity_test.go` 逐帧比较并校验构建哈希；上游构建变化后需重新导出。建房沿用原生难度（默认普通），加入者不能覆盖，目录 / 房间广播实际难度。真人既有武器规则未调整，服务端物理 / 命中盒 / 重生仍沿用联机实现，手雷、军犬和穿透尚未对齐；不能把核心交火对照通过写成全部单人行为完全一致。

以上改动已包含在本轮宁波发布的 `d7efdce` 中；Toy 平台记录保留各自的核查时间，不随独立服务器更新。

最新 Toy 接入：官方 skill / CLI v0.6.6 已安装并完成作者登录，已只读定位原作品绑定宣传片 `BV1drWB6wEyr`。`client/progress-ledger.js` 保存设备增长组件、显式旧档基线与枪匠配置；`native-progress.js` 恢复同一个原生档案、复用原成长公式，账号切换与失败授权隔离。`toy-weapons.js` 通过官方关注 + 视频点赞 / 投币 / 收藏状态控制额外两把主武器，作者本人按官方身份标记可测试；不以本地解锁布尔值或点击链接代替校验。官方声明在 `types/toy.d.ts`，来源与云键 / 额度 / 权益边界见 [Toy 文档](docs/toy.md)。每次更改原型桥后必须真实重新烘焙启动资源、重新 `export-bots`，不能手改哈希。

本轮全量 158 项 JavaScript 测试和 Go 全量测试通过；隔离 Chrome 测试 SDK 的账号 / 设备恢复与锁枪流程另行检查。模拟接口测试不等于真实 B站云写成功，正式宿主账号验收仍未完成。开发时点尚未部署，后续独立服务器发布与公网结果见下；本轮仍未上传或提审 Toy。

## 当前交付与现状

本次发布（2026-11-14）：按用户要求先更新宁波服务器并验收，再提交 GitHub。非 Toy 页面默认名统一为「干员」，跳过 Toy 授权并隐藏平台身份 / 榜单入口；本地成长继续保存。158 项 JavaScript 测试通过，Go 全量串行复验通过，服务器重新构建与本地 Linux amd64 产物校验值一致。首次并行 Go 检查遇到已知的混合 WT / RTC DataChannel 偶发 4 秒超时，未将串行通过描述为该问题已修复。

用户补齐连接信息后，严格核验主机并使用交互式密码登录，确认空服后于 17:00 切换新 release 与二进制。17:05 复核 active/running、原端口监听与续期 timer enabled，TLS 指纹未改变；旧应用和二进制保留回退。公网 Chrome 双客户端经 WebRTC 由 1 真人 / 9 人机变为 2 真人 / 8 人机，收到 651 个快照、140 次射击、3 次换弹、4 次击杀；原生锁鼠标、移动约 7.38 米、射击 30→28 与输入确认通过，SSE 目录正常，退出后服务归零，无页面异常或 Toy 请求。公网 WebTransport 成功建链未在本轮确认。

| 范围 | 已核实状态 |
| --- | --- |
| GitHub | `LankiYang/golden-hour`，默认分支 `main`，实查 `private=true`；本轮交付分支 `feat/mobile-layout-lobby`，通过 PR 交付，合并状态另查 |
| 源码基线 | 本地 HEAD 原为 `52f82f314c55a044730455a6af4a16ee60bf2dd5`；触控、稳定性、大厅及 SDK 改造已集中提交为 `5789264060a3e9edbc64c449e6b8b60035fd80ed`（`Add Toy SDK identity, cumulative kills, touch and lobby features`）并推送到私密 `main`。后续变更以 `git log` 为准 |
| Go 游戏服务 | 宁波 `114.66.0.56:8008`，当前 `toy-growth-d7efdce-20261114` 应用及 `golden-hour-server-d7efdce` 二进制；17:05 核查 active、0 玩家 / 0 房间，续期 timer enabled |
| Toy 标识 | 作品「随时随地cod」，ID `54263300497408`，slug `golden-hour` |
| 最近一次已观察 Toy 提审 | 用户确认提交暂停联机版本，返回 `auditing`；回执预览 <https://www.bilibili.com/toy/preview/author_rp8k4kvV/index.html>。此前 SDK 预览 `author_p45d5dw3` 为历史记录 |
| Toy 历史列表查询（00:24） | 作品级 `published`、可见性 `PUBLIC`；这不单独证明 SDK 版本通过审核，本轮没有重新查询 |
| Toy 历史入口实测（00:24） | <https://www.bilibili.com/toy/golden-hour/index.html> 静态读取和真实 Chrome 均显示 **“该内容已下架”**，没有游戏 iframe；与 CLI 列表状态不一致，原因未确认，本轮没有重新验收 |

**优先保留这项不一致：** 不要把作品列表 `published` 写成“新版已可玩”，也不要因 Toy 下架去重启正常的 Go 服务。本次授权包含源码、独立服务器及 GitHub 交付，不包括 Toy 再发布、撤审、改可见性或擅自恢复。后续需在平台确认具体审核/下架原因与当前版本；得到明确操作授权后再处理写操作。

GitHub 私密只限制仓库访问，不会收回外部克隆，不会自动隐藏服务器、Toy 作品或浏览器已下载的 JS / 素材。私密化也不改变素材版权和原作者权利。

最新加载优化：`client/startup-cache.js` 将材质拆成同一事务中的多条 IDB 记录，修复桌面约 154 MiB 超过单值上限导致每次重新生成；手机仅读取独立键下、上限 72 MiB 的缩小材质。`tools/optimize-loading.mjs` 接入 `assets/operators.bin`（两队模型、角色纹理、默认握枪姿势）和慢网优先的小包 `assets/grips.json`；两者与 armoury 一起由 `npm run bake-startup` 生成。构建哈希必须来自实际 `dist/game.js`，不能手改。测量与验证见 `docs/performance.md` 的 2026-11-14 记录。本轮公网验收确认军械、角色与角色纹理命中预烘焙，无 shader 错误；Toy 包未发布。

## 代码在哪里，应该改什么

| 路径 | 职责 |
| --- | --- |
| `cmd/server/`、`internal/transport/` | Go 进程、静态白名单、精确 Origin、WebTransport、WebRTC 与信令 |
| `internal/game/` | 权威移动/命中/伤害、房间、人机、公开目录与原子快速加入 |
| `client/net.js`、`client/webrtc.js`、`client/simulation.js` | 传输、重连、输入和快照、预测；双传输保持同一房间协议 |
| `client/pvp.js`、`client/engine.js`、`client/lobby.js` | 原生菜单与画面适配、实时大厅、进入/退出对局 |
| `client/touch-*`、`client/desktop-input.js`、`client/webgl-context.js` | 输入与图形生命周期保护 |
| `client/toy-account.js`、`client/toy-menu.js` | 官方 SDK 身份、云档、榜单和原生 UI |
| `client/online-kills.js`、`client/training-kills.js` | 联机可靠绝对计数去重与单机原生结算统计 |
| `dist/game.js`、`index.html`、`i18n-zh.js`、`assets/armoury.json` | 原型、页面、本地化和预烘焙资源；不要当作可随意重写的空白模板 |
| `tools/` | 可重放原型补丁、优化、地图导出、启动资源烘焙和 Toy 公共包打包 |
| `ops/` | 当前服务与证书续期实现，不含线上证书和密钥 |

### 必须保留的行为

- 原生菜单、枪匠、HUD 和暂停/继续逻辑；不再叠第二套控制 UI。
- 服务器裁决位置、命中、弹药、伤害、比分；客户端不提交伤害结论。
- 公开大厅 SSE，不轮询；快速加入原子选房占位，补齐 10 席，真人替换人机不中断比赛。
- 玩家/房间没有自定义改名输入，SDK 昵称用于干员名，房间显示房主昵称加“的房间”。匿名仍可玩，但不上榜、不回填。
- 联机只记可靠绝对击杀进度，不把二进制快照再计一次；回合去重、重连基线不算 AI 代打。训练必须包含最后一杀和结束慢动作中的击杀。
- 云档和排行榜按结算、离开、隐藏和手动操作同步；不逐杀请求，不把 SDK 失败显示成同步成功，不用昵称当账号 ID。
- 手机启动预算从第一帧生效，不能在 ready 后回写约 154 MiB 桌面原始材质缓存或被旧极高设置重新抬高。保留竖屏暂停、双指控制、失焦输入清理和 WebGL 恢复后的显式继续。

## 本地开发与验证

已验证 Node 测试可运行；项目没有 npm 包依赖，不需要为了运行测试创建无用 lockfile。Go 要求 1.26+，服务器验证工具链为 1.27.4。

```sh
node --version
go version
npm test
go test ./...
go run ./cmd/server
```

本地访问 <http://localhost:8080/>；指定 `?transport=webrtc` 可验证 WebRTC 路径。桌面若在倒计时后显示暂停页，点击「继续」触发浏览器要求的手势锁定；受限内嵌窗口可主动选择拖动瞄准，手机横屏用触控。Windows 本机曾有 Go 工具链资源限制；若命中已知问题，不反复重跑同一失败，使用有权限的 Linux 构建环境，记录环境差异。race 需要 C 工具链，不能用普通测试通过冒充 race 通过。

只有修改原型、补丁或预烘焙相关内容时，才按顺序执行并复核真实画面：

```sh
npm run optimize
npm run bake-startup
npm test
```

`optimize` 会修改产物，不是只读检查；不要在纯文档整理时无故运行。补丁匹配失败应修复实际生成流程，不能手改哈希假装烘焙成功。

## GitHub 提交与推送

新维护机先通过 GitHub 官方登录获得仓库权限，不在 remote URL 中嵌 Token：

```sh
gh auth login
gh auth status
git clone https://github.com/LankiYang/golden-hour.git
cd golden-hour
git switch main
git pull --ff-only
```

开发后检查范围，运行受影响的验证，显式暂存必要源码与文档后提交并正常推送。不要 `--force` 覆盖他人提交，也不要为了推送清空工作区。

```sh
git diff --stat
git add README.md HANDOFF.md CHANGELOG.md docs client internal tools ops index.html i18n-zh.js assets dist package.json
git diff --cached --name-only
git commit -m "Describe the verified change"
git push -u origin HEAD
gh repo view LankiYang/golden-hour --json isPrivate,defaultBranchRef,url
```

- `.local/`、`bin/`、`node_modules/`、日志等由 `.gitignore` 排除。不要使用 `git add -f` 上传证书、私钥、OAuth 缓存、生成的 EXE、Toy 包、截图或测试会话数据。
- GitHub 私密访问依赖有权限的 GitHub 登录；服务器 SSH 密钥和 Toy CLI OAuth 是另两套身份，不能相互替代。
- 本次 Windows 的系统代理为 `127.0.0.1:7890`，Git 直连 github.com:443 失败。只在维护机确有该代理时使用单命令 `git -c http.proxy=http://127.0.0.1:7890 ...`；不要把这台机器的地址写成全局团队配置，也不要关闭 SSL 校验。可用 `-c credential.helper= -c 'credential.helper=!gh auth git-credential'` 为该命令使用已有 gh 登录，不打印 Token。
- 本轮推送 `feat/mobile-layout-lobby` 并向 `main` 创建 PR，不直接覆盖或合并 `main`。推送后核对远端功能分支与本地 SHA，以及仓库 `private=true`；记录运行代码 `d7efdce` 与后续文档提交的区别。这不等于 Toy 提审。

## 三种发布互不替代

1. **GitHub 同步**：源码与文档推入私密功能分支并创建 PR；合并到 `main` 是另一个动作，不会自动更新服务器或 Toy。
2. **Go 服务部署**：按 [服务器运维](docs/server.md) 准备候选、验证、空服切换和实际联机验收；重启会清空房间。
3. **Toy 前端发布**：按 [Toy 文档](docs/toy.md) 打包、预检、生成预览，让用户看过后明确批准，再带 `--yes` 提审；提交不等于审核通过，也不保证正式 URL 当前可访问。

## 已有证据与尚未验证的边界

- 上一轮实际执行：107 项 JS 测试通过，Linux Go 全量测试通过并构建；Toy iframe 中真实 WebRTC 1 人+9 人机，可靠 `round` / `kills` 事件，退出后归零；匿名战后累计仍为 0。
- 历史 Windows Chrome / Intel Iris Xe、软件 WebGL 绘制、手机 UA / 触控仿真、WebGL 丢失恢复等细节见 [迭代记录](CHANGELOG.md)；不要混写为完整手机真机矩阵。
- **尚需真实账号验收：** 登录后 SDK 昵称、授权、个人云档写入、双模式累计上榜与跨设备恢复。作者预览禁止写入，已观察缺少 Toy 上下文；不伪造 OpenID、宿主身份或榜分来“跑通”。
- Toy 训练和云档由客户端提交，不是防作弊排行榜或奖励结算依据。多人实时权威战斗并不等于云端成绩可信。
- 尚未部署 TURN，不能保证所有受限网络直连。自签证书仍需客户端信任，换证可能重新提示；自动续期会重启服务。
- Toy 正式入口本次下架页面与作品列表状态冲突，需要平台侧原因或版本回执；本次未扩大范围修复，也未把当前正式入口记为通过。

## 交接时的安全底线

仓库内只记录路径、公开入口、用途与操作步骤。密码、PAT、OAuth Cookie、完整环境、TLS/SSH 私钥均保留在受控凭据系统，不写入文档或提交。曾经在聊天或公开位置暴露的凭据需要独立轮换；改私密不是撤回泄露，也不能未经验证就禁用现有登录方式。

本轮本地服务已在空服时更新；Chrome 单人训练与 WebRTC 联机均验证开火（30→26），联机画布锁定、冲刺与事件式锁定失败重试正常，未记录页面异常，退出后 0 玩家 / 0 房间。Toy 包含 35 个公开文件，doctor 无 ERROR，仅提示 31 个 JS/CSS 文件名不含内容指纹；这是更新缓存建议，未因此更改构建配置或发布。
