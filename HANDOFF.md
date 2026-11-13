# HANDOFF：接手维护指南

本交接记录对应 **2026-11-14** 的源码与文档同步；不是重新部署、重新提审或真机验收的证明。先读本页，再按任务进入 [迭代记录](CHANGELOG.md)、[Toy 运行与发布](docs/toy.md)、[服务器运维](docs/server.md)、[协议](docs/protocol.md) 和 [性能记录](docs/performance.md)。

## 当前交付与现状

| 范围 | 已核实状态 |
| --- | --- |
| GitHub | `LankiYang/golden-hour`，`main`；本次已通过 GitHub API 设置 `private=true`，不是 fork，无需删仓重建 |
| 源码基线 | 本地 HEAD 原为 `52f82f314c55a044730455a6af4a16ee60bf2dd5`；触控、稳定性、大厅及 SDK 改造已集中提交为 `5789264060a3e9edbc64c449e6b8b60035fd80ed`（`Add Toy SDK identity, cumulative kills, touch and lobby features`）并推送到私密 `main`。后续变更以 `git log` 为准 |
| Go 游戏服务 | 宁波 `114.66.0.56:8008`，当前 `toy-sdk-20261113` 应用及 `golden-hour-server-toy-sdk` 二进制，核查 active、0 玩家 / 0 房间，续期 timer enabled |
| Toy 标识 | 作品「随时随地cod」，ID `54263300497408`，slug `golden-hour` |
| Toy 提审记录 | 上一轮用户已确认提交 SDK 版，返回 `auditing`；对应预览 <https://www.bilibili.com/toy/preview/author_p45d5dw3/index.html> |
| Toy 本次列表查询 | 作品级 `published`、可见性 `PUBLIC`；这不单独证明本次 SDK 版本通过审核 |
| Toy 正式入口实测 | <https://www.bilibili.com/toy/golden-hour/index.html> 在本次静态读取和真实 Chrome 中均显示 **“该内容已下架”**，没有游戏 iframe；与 CLI 列表状态不一致，原因未确认 |

**优先保留这项不一致：** 不要把作品列表 `published` 写成“新版已可玩”，也不要因 Toy 下架去重启正常的 Go 服务。本次授权是源码、文档、私密仓库维护，不包括再发布、撤审、改可见性或擅自恢复 Toy。后续需在平台确认具体审核/下架原因与当前版本；得到明确操作授权后再处理写操作。

GitHub 私密只限制仓库访问，不会收回外部克隆，不会自动隐藏服务器、Toy 作品或浏览器已下载的 JS / 素材。私密化也不改变素材版权和原作者权利。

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

本地访问 <http://localhost:8080/>；指定 `?transport=webrtc` 可验证 WebRTC 路径。受限浏览器会用拖动瞄准，手机横屏用触控。Windows 本机曾有 Go 工具链资源限制；若命中已知问题，不反复重跑同一失败，使用有权限的 Linux 构建环境，记录环境差异。race 需要 C 工具链，不能用普通测试通过冒充 race 通过。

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
git push origin main
gh repo view LankiYang/golden-hour --json isPrivate,defaultBranchRef,url
```

- `.local/`、`bin/`、`node_modules/`、日志等由 `.gitignore` 排除。不要使用 `git add -f` 上传证书、私钥、OAuth 缓存、生成的 EXE、Toy 包、截图或测试会话数据。
- GitHub 私密访问依赖有权限的 GitHub 登录；服务器 SSH 密钥和 Toy CLI OAuth 是另两套身份，不能相互替代。
- 本次 Windows 的系统代理为 `127.0.0.1:7890`，Git 直连 github.com:443 失败。只在维护机确有该代理时使用单命令 `git -c http.proxy=http://127.0.0.1:7890 ...`；不要把这台机器的地址写成全局团队配置，也不要关闭 SSL 校验。可用 `-c credential.helper= -c 'credential.helper=!gh auth git-credential'` 为该命令使用已有 gh 登录，不打印 Token。
- 推送后核对远端 `main` 与本地提交 SHA，以及仓库 `private=true`。这是交付核对，不等于部署或 Toy 提审。

## 三种发布互不替代

1. **GitHub 同步**：源码与文档进入私密 `main`，不会自动更新服务器或 Toy。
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
