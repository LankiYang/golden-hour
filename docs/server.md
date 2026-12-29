# 服务器部署与运维（襄阳正式服）

> **发布铁律（2026-12-08 用户明确确立，长期生效）**：
> **只要本次发版包含任何后端变动（`internal/`、`cmd/`、武器数值 / 人机配置 / 地图 `gameplay.json` / 联机协议），在 B 站 Toy 提审通过（`toy mylist --json` 中 `54263300497408` 变为 `status: "published"`）后，必须立刻执行 `GH_CORDON_FIELD=1 ./ops/deploy-xiangyang.sh <release-name>` 同步更新襄阳正式服并完成公网探活验收，严禁只提审前端却让服务端长期滞后或等用户再催！**
> 切服前记录在玩人数与房间并留好回退备份即可直接切换，无需因为有零星在线玩家而搁置已过审版本的后端同步。若仅有纯前端静态样式/存档改动且 `git diff` 确认 `internal/`、`cmd/`、`assets/maps/**/gameplay.json` 均无变动，可不重启服务端。

## 1. 当前正式部署总览（事实源）

| 项目 | 已核实值（2026-12-28） |
| --- | --- |
| 正式游戏主机 | **襄阳高防主力机** `111.170.156.109`（32 核 / 32G RAM / Ubuntu 24.04.4，50 Mbps 无限流量） |
| SSH 接入与指纹 | `ssh -o StrictHostKeyChecking=yes xiangyang-109`（`root@111.170.156.109:22`，ED25519 `SHA256:j6uU/pRSt/feDBHPAmicrVrpxRhveTKmBCFFJQnIWXU`） |
| 公网联机入口 | `https://111.170.156.109:8008`（TCP HTTPS/WSS + UDP HTTP/3 WebTransport）；WebRTC ICE UDP `:8009`；同机 STUN UDP `:443` |
| 非 API 入口重定向 | 访问 `https://111.170.156.109:8008/` 返回 `307` 重定向至 `https://www.bilibili.com/toy/golden-hour/index.html` |
| 精确允许来源 | `https://111.170.156.109:8008`、`https://www.bilibilitoy.com`（严禁放开 `*`） |
| systemd 单元 | `golden-hour.service`（用户 `golden-hour`）与 `golden-hour-stun.service`（UDP `:443`） |
| 当前活跃 Release | `/opt/golden-hour/releases/pvp-loadout-v115937-20261228`（2026-12-28 17:45 切换） |
| 应用目录符号链接 | `/opt/golden-hour/app` → `/opt/golden-hour/releases/pvp-loadout-v115937-20261228/source` |
| 运行二进制与校验 | `/opt/golden-hour/releases/pvp-loadout-v115937-20261228/server`（SHA-256 `737927e54edcf1600dd39bbb25724859c30245963915c17e5ab3d634e1ed788f`） |
| 上一可回退备份 | `/opt/golden-hour/backups/pre-pvp-loadout-v115937-20261228-20261228-174456`（旧版 `perf-save-20261213-1900`） |
| TLS 证书与热重载 | 复用本机 `cs2-ip-cert-renew.timer` 每 6 小时续期的 Let's Encrypt 短期纯 IP 证书，经 `/usr/local/bin/cs2-renew-ip-cert.sh` 自动调用 [ops/sync-ip-cert.sh](../ops/sync-ip-cert.sh) 原子同步至 `/etc/golden-hour/tls/111.170.156.109.{crt,key}`；Go 内置 `certutil.Reloader` 零停机热重载 |
| 管理令牌与封禁库 | `/etc/golden-hour/admin.env`（`0600 root`）；`/var/lib/golden-hour/moderation/bans.json`（持久化 UID/IP 双封） |
| 构建方式 | 襄阳机未装 Go 编译器，在开发机交叉编译 `GOOS=linux GOARCH=amd64 CGO_ENABLED=0`（Go 1.27.4，模块要求 Go 1.26+）后经 `rsync --link-dest` 上传 |
| 同机共存边界 | 襄阳同机承载 **随时随地CS**（Nginx TCP `:80/:443/:3245`、`cs2-web-perf*`、`cs2-ip-cert-renew.timer`）。运维 Golden Hour 时**严禁修改或重启 CS2 Nginx 与 CS2 服务**；`golden-hour-stun.service` 仅占 UDP `:443`，与 Nginx TCP `:443` 互不冲突 |

### 2026-12-28 Toy 正式版 v158792

17:58 确认 B 站正式页面已切换至 v158792。发布源码为 `763f9a1`，标签为 `v2026.12.28-v158792`。本次加入移动端安全区域及容器适配。上表中的服务端目录沿用 v115937 名称，重新编译的程序与运行进程 SHA-256 相同，未重复重启。

正式页复测覆盖首页、训练选图、联机列表和地图目录。正式 CDN 的 80 个文件与发布包一致。使用隔离账号模拟旧档升级和断网恢复，未对真实玩家云存档写入测试数据。恢复运动场资源时执行 `node tools/field-assets.mjs restore`。

### 2026-12-28 配件同步（`pvp-loadout-v115937-20261228`）

B 站 Toy 已发布 v115937，襄阳仍运行 12 月 13 日的服务端。旧服忽略了 KR-7、VESPER 9、M12 和 STRIX 9 的配件。用正式包对应的 `a68fa7c` 独立构建服务端，保留六图和身份校验。未更新 Toy 或玩家存档。十把枪的进房、出生和换弹容量在本地验证通过。

17:41 首次切换前 8 人、4 个房间。新进程 20 秒内未通过探活，已回退并确认旧服务恢复。未查明首次启动延迟的原因。两次隔离启动均在 5 秒内就绪。核对全部 236 个运行文件和程序校验值后，17:45 复用已验证的发布目录重新切换，切换前 1 人、1 个房间。两次切换均中断当时的对局。

新 PID 为 `3982396`，验收时 `NRestarts=0`。第 5 秒公网探活成功。进程校验值与上表一致，六张地图、Toy 跨域、非法来源拒绝、首页跳转和管理接口均已核对。回退到上一版会重新引入四把枪的配件问题。

### 2026-12-13 发布记录（`perf-save-20261213-1900`）

参阅[本版发布与复现](releases/2026-12-13-perf-save.md)。

B 站 Toy 状态从 `auditing` 变为 `published` 后，19:01 切换到通过测试的 Go 优化版。保留 `GH_CORDON_FIELD=1` 六图组合和身份校验。启用多房间并行计算、大厅列表缓存和按客户端能力选择的紧凑快照。切换时有 23 名玩家和 7 个房间，重启中断了原有对局。第 2 秒公网健康检查通过。

正式服二进制与候选包 SHA-256 一致。公网地图目录与本地验收结果一致。B 站正式页面确认登录身份并显示 4 个公开房间，返回主页可见已同步的成长档案。真实账号未进行结算写入测试。升级、断网重试和跨设备恢复采用隔离存档验证。

如需回退服务端，使用 `./ops/deploy-xiangyang.sh --rollback /opt/golden-hour/backups/pre-perf-save-20261213-1900-20261213-190124`。此操作会重启游戏，目标为 `field-nuketown-20261213`，不回退 Toy 页面或云档。

### 2026-12-13 发布记录（`field-nuketown-20261213`）

[本次发布](releases/2026-12-13-field.md)保留 `9d7b030` 的对局记录。服务端使用 `-cordon-field`，只启用运动场合作地图。部署脚本通过 `GH_CORDON_FIELD=1` 启用 [运动场暂存步骤](../ops/stage-field.sh)。未设置该变量会退回五图配置。

切换前 15 人、7 个房间。首次启动遇到 `200/CHDIR`，本地 `umask 077` 导致服务账户无法进入暂存目录。修复后 PID 为 1397225，验收时 `NRestarts=0`。公网配置、地图目录、地图 SHA-256、CORS、重定向、STUN 与管理接口均已核对。后续部署在切换前以服务账户核验访问权限。请勿放宽凭据、封禁库和私有对局历史目录的权限。

### 2026-12-08 发布记录（`mw-lobby-balance-20261208`）

- **配套 Toy 状态**：Toy `54263300497408`《随时随地cod》于 2026-12-07 23:35 提审（预览回执 `author_jxiGU2xB`），随后过审为 `status: "published"`（`mtime: 1796657752`），正式入口 `https://www.bilibili.com/toy/golden-hour/index.html`。
- **更新内容**：10 枪权威服务端武器平衡与人机配置（`internal/game/*`，含 `arsenal.go`、`game.go`、`m200.go`、`rpk.go`、`bot_profiles.json`），同步最新前端资源与 `ops/moderate.py`。
- **切换前快照**：3 名真人 / 2 个房间（`国际航站楼 TDM` 2 人、`暮色酒店 TDM` 1 人）。
- **验证结果**：
  - 本地 `go test -count=1 ./...`（`certutil` / `game` / `transport`）与 `npm test`（400/400）全过；
  - 新进程 PID `933810`、`active (running)`、`NRestarts=0`、内存 ~248 MiB；
  - 监听 TCP/UDP `:8008`、UDP `:8009`、STUN UDP `:443` 正常，同机 CS2 Nginx 未受影响；
  - 公网受信任 IP TLS（不跳过证书校验）`/api/health`、`status=ok`、`tickRate=60`、`/api/config`、`/api/rooms` 全部 200；
  - CORS 精确允许 `https://www.bilibilitoy.com`（`GET 200` / `OPTIONS 204`），非法来源返回 `403`；根路径 `307` 跳转 B 站正式页；
  - `bans.json`（115 条）与 `moderate.py --local-insecure players` 正常，切服后已有真实玩家经 WebRTC 重连入房（`暮色酒店 TDM`、`国际航站楼 Hardpoint` 均正常运行）。

---

## 2. Toy 提审与服务端联动标准流程（SOP）

每次发布都按以下闭环执行，**不要把“前端提审”和“后端更新”割裂成两次容易遗忘的事**：

1. **发版前判别后端是否变更**：
   ```sh
   git status --short
   git diff --stat internal/ cmd/ assets/maps/
   ```
   凡涉及 `internal/`、`cmd/` 或 `assets/maps/**/gameplay.json`、`assets/maps/catalog.json`，即标记为 **「含后端变更，过审后必更襄阳服」**。
2. **全量验证并打包 Toy**：
   ```sh
   node tools/field-assets.mjs
   npm test
   npm run check-maps
   go test -count=1 ./...
   npm run package-toy -- --cordon-field
   ```
   按 [Toy 发布说明](toy.md) 完成 `toy_doctor.py` 自检、预览验收与用户批准提审（`toy update 54263300497408 bin/toy --json --yes`）。
3. **跟踪审核状态，过审立刻更服**：
   - 提审返回 `auditing` 后，每隔 1～2 分钟用 `toy mylist --json` 核查状态（或按需检查；历史实测常在 1～5 分钟内过审）。
   - 一旦确认 `54263300497408` 变为 **`status: "published"`**：
     - **若本次含后端变更**：**立即执行**
       ```sh
       GH_CORDON_FIELD=1 ./ops/deploy-xiangyang.sh <release-name>
       ```
       选择一个全新的发布目录名。脚本会自动完成测试、交叉编译、校验、增量上传、备份、原子切换、重启与全量公网探活验收。
     - **若服务端仅兼容旧前端（如先升 Go 再等 Toy 过审会破坏旧玩家）**：务必等 `published` 再切服；**若服务端向后兼容旧前端且用户要求先上服**，可提前切服。无论哪种情况，**Toy 过审后绝不允许服务端仍停留在旧代码**。
4. **验收回执**：记录新 Release 名、二进制 SHA-256、回退备份目录、新 PID、`NRestarts=0`、公网 `/api/health` 与 CORS/封禁检查结果，并同步更新本节记录。

---

## 3. 一键部署、只读检查与回退（`ops/deploy-xiangyang.sh`）

仓库已提供标准运维脚本 [ops/deploy-xiangyang.sh](../ops/deploy-xiangyang.sh)，涵盖只读检查、安全部署与一键回退：

```sh
# 1) 只读查看襄阳正式服状态 + 证书有效期 + 在线房间 + B站 Toy 过审状态
./ops/deploy-xiangyang.sh --status

# 2) 标准发布（Node 核对武器目录 → go test → 交叉编译 linux/amd64 → 同步源码与 gameplay.json →
#    SHA-256 校验 → 备份旧版本与 unit → 原子切链重启 → 20s 内探活与全项验收）
GH_CORDON_FIELD=1 ./ops/deploy-xiangyang.sh <release-name>

# 若刚刚已完整跑过 go test -count=1 ./...，可跳过重复测试：
GH_CORDON_FIELD=1 ./ops/deploy-xiangyang.sh <release-name> --skip-tests

# 3) 紧急一键回退（传入发布输出中的 BackupDir 路径）
./ops/deploy-xiangyang.sh --rollback /opt/golden-hour/backups/pre-<release>-<timestamp>
```

### 排查枪匠与 PvP 弹量不一致

1. 在与 B 站正式包对应的工作目录运行 `./ops/deploy-xiangyang.sh --status`。其中 `WeaponCatalog` 比较当前工作目录和服务器发布目录中的 `client/weapon-catalog.js`。若有差异，先核对 B 站正式页实际引用的版本。开发分支也可能尚未发布。
2. 将 `BinarySHA256` 与下方对应版本的发布记录核对。该值来自正在执行的进程。新部署会先核对 Go 生成表与客户端目录，重启后再比对运行进程和本次构建的校验值。仅凭健康接口返回正常无法判断武器版本。
3. 运行 `go test -count=1 ./internal/game -run '^TestPvP(MagazinesThroughSpawnAndReload|MidroundMagazineTiming)$'`，检查入房回包、出生和换弹后的容量。进房前已装配的弹匣应在首次出生生效，包括中途加入。倒计时或战斗中改装则在下次出生时应用。

### 部署脚本背后的关键安全保证（手工排障对照）

1. **绝不覆盖运行中目录或二进制**：每次发布写入独立 `/opt/golden-hour/releases/<release-name>/{server,source}`，保留旧目录供秒级回退。
2. **原子切换符号链接与 unit**：用 `ln -sfn ... /opt/golden-hour/.app.next && mv -Tf /opt/golden-hour/.app.next /opt/golden-hour/app` 原子切换页面/资产根；用临时文件 + `mv -f` 更新 `/etc/systemd/system/golden-hour.service` 中的 `ExecStart` 二进制路径（完整保留 `-root`、`-addr`、`-cert`、`-key`、`-require-uid=true`、`-ban-file`、`-trusted-proxies`、`EnvironmentFile=/etc/golden-hour/admin.env`、`GH_ICE_SERVERS` 等全部参数）。
3. **仅改 `golden-hour.service`，绝不动以下受控文件/服务**：
   - `/etc/golden-hour/admin.env`
   - `/etc/golden-hour/tls/111.170.156.109.{crt,key}`
   - `/var/lib/golden-hour/moderation/bans.json`
   - `golden-hour-stun.service`、`cs2-ip-cert-renew.timer` 与同机 CS2 Nginx / CS2 服务。
4. **本地 `ops/golden-hour.service` 模板** 与服务器实际 unit 保持同步（见 [ops/golden-hour.service](../ops/golden-hour.service)）。

### 踩过的坑（必须牢记）

| 坑 | 现象与根因 | 规避措施（已固化进脚本） |
| --- | --- | --- |
| **切勿用 `bin/toy/assets` 当服务端 `-root/assets`** | Go `loadStatic()` 启动时会将磁盘 `assets/maps/**/gameplay.json` 与二进制内嵌的 `assets.Maps` 逐项比对，缺失会直接 `panic: open .../hotel/2/gameplay.json: no such file or directory` 导致启动失败（2026-12-08 实战踩过） | 服务端 `source/assets/` 必须直接从仓库 `assets/` 同步（排除 `embed.go`），并通过 `rsync --link-dest=<当前app目标>` 硬链未变大地图文件，传输仅几百 KB 且零冗余磁盘占用；脚本上传前强制校验各图 `gameplay.json` 存在 |
| **启动加载地图碰撞体需约 5 秒** | `systemctl restart golden-hour` 后进程需加载 735 个静态碰撞体与压缩静态资源，前 2～4 秒 `:8008` 尚未监听，立刻 `curl` 会报 `Connection refused` | 重启后循环探活 `/api/health` 最长 20 秒，看到 `"status":"ok"` 再做 CORS/端口/封禁验收 |
| **襄阳 SSH 短时间高频连发会断连** | 连续快速发起多条独立 `ssh xiangyang-109` 命令时，偶尔出现 `Connection closed by 111.170.156.109 port 22` | 使用单条 **SSH ControlMaster** 复用连接并带 2s 退避重试（`deploy-xiangyang.sh` 已内置），禁止为了图省事关闭 `StrictHostKeyChecking` |
| **进程内存态房间** | 房间、比分、断线保留席位与战斗取证均存放在单进程内存中，重启会立即断开当前对局并清空房间 | 切服前先打印 `HEALTH_BEFORE` / `ROOMS_BEFORE` 记录影响范围，只在确认发布或过审同步时重启 |

---

## 4. 日常只读检查与封禁速查

```sh
# 1) 公网只读检查（无需 SSH，默认严格校验 Let's Encrypt IP 证书）
curl -fsS https://111.170.156.109:8008/api/health
curl -fsS https://111.170.156.109:8008/api/rooms

# 2) 一键综合状态（服务器 + 证书 + 房间 + B站 Toy 审核状态）
./ops/deploy-xiangyang.sh --status

# 3) 远程查看服务日志（严禁把含玩家 UID/IP 的原始日志直接贴入公开仓库）
ssh -o StrictHostKeyChecking=yes xiangyang-109 'journalctl -u golden-hour -n 50 --no-pager'

# 4) 在线真人查询与实时封禁（不需要重启服务，完整操作见 docs/moderation.md）
ssh -o StrictHostKeyChecking=yes xiangyang-109 'python3 /opt/golden-hour/app/ops/moderate.py --local-insecure players'
ssh -o StrictHostKeyChecking=yes xiangyang-109 'python3 /opt/golden-hour/app/ops/moderate.py --local-insecure bans'
```

---

## 5. UID 入场、管理接口与证书机制

- **UID 强校验（`-require-uid=true`）**：正式服只接受官方 Toy SDK profile 返回的 `toid_v1_kNN_<44位>` 格式 UID；纯数字、过短、`-bot-` 后缀或前端伪造昵称一律拒入。当前协议为格式/会话一致性/封禁校验，尚未接入 B 站服务端签名票据。
- **管理员接口（仅回环使用，不开放 CORS）**：令牌存放在 `/etc/golden-hour/admin.env`（`GH_ADMIN_TOKEN`，严禁写入前端或仓库），支持 `GET /api/admin/players`、`GET /api/admin/bans`、`POST /api/admin/kick`、`POST /api/admin/ban`（UID / IP 双封与限时封禁）、`POST /api/admin/unban`、`POST /api/admin/evidence`（最近 60 秒战斗取证）。操作统一通过 `ops/moderate.py`，详见 [玩家封禁操作手册](moderation.md)。
- **可信代理（`-trusted-proxies=156.225.18.250/32`）**：仅信任历史备用代理 IP 传递的 `X-Forwarded-For`；直连玩家忽略伪造头，直接取 socket 真实 IP，防止限流绕过或误封。
- **TLS 证书自动续期**：本机 `cs2-ip-cert-renew.timer` 每 6 小时运行 `/usr/local/bin/cs2-renew-ip-cert.sh` 向 Let's Encrypt 续期 `111.170.156.109` 6 天短期 IP 证书，续期完成后自动触发 `/opt/golden-hour/ops/sync-ip-cert.sh` 原子覆盖 `/etc/golden-hour/tls/111.170.156.109.{crt,key}`；Go 进程每 30 秒由 `certutil.Reloader` 热加载，**全程零停机、无需重启 `golden-hour.service`**。

---

## 6. 故障快速定位

| 现象 | 先查什么 |
| --- | --- |
| Toy 大厅离线 / 请求失败 | 先在维护机跑 `curl -fsS https://111.170.156.109:8008/api/health` 与 `./ops/deploy-xiangyang.sh --status`；区分服务宕机、证书到期（查 `cs2-ip-cert-renew.timer`）还是浏览器 CORS（检查 `Origin: https://www.bilibilitoy.com`） |
| 服务重启后启动失败 / 反复重启 | 立刻查 `ssh xiangyang-109 'journalctl -u golden-hour -n 30 --no-pager'`；常见为缺失 `assets/maps/**/gameplay.json` 或权限不可读；无法秒修则直接 `./ops/deploy-xiangyang.sh --rollback <backup>` |
| 玩家反映枪械数值 / 弹匣 / 射速与端内不一致 | 核对 `./ops/deploy-xiangyang.sh --status` 的 `BinarySHA256` 与最新 `git log`，确认 Toy 过审后是否漏了同步更新襄阳 Go 服务端 |
| WebTransport 失败但 WebRTC 可用 | 查 UDP `:8008` 是否监听、网络运营商是否限速 UDP/QUIC；客户端会自动回落 WebRTC（UDP `:8009`）与 WebSocket（TCP `:8008`） |
| WebRTC 建链失败 | 查 `golden-hour-stun.service`（UDP `:443`）、UDP `:8009` 监听与 `-rtc-public-ip=111.170.156.109`；受限对称 NAT 网络自动回落 WebSocket |
| Toy 首页下架但后端正常 | 属 B 站平台侧状态，用 `toy mylist --json` 核查，**切勿重启 Go 服务端代替排查** |
| 身份 / 云档 / 排行榜不同步 | 属 B 站 Toy SDK 宿主链路，见 [docs/toy.md](toy.md)；Go 服务端不存储云档与榜单 |

---

## 7. 历史部署与迁移记录（归档）

- **2026-12-06**：襄阳上线 `arsenal-v2-20261206`（10 枪军械库 V2，二进制 SHA-256 `01d9e3a36759ccb870cf33cd211826b8f9eb94eb9e337ad10cda6e01b17f51a1`）；备份目录 `/opt/golden-hour/backups/pre-arsenal-v2-20261206-214551`。
- **2026-12-03**：襄阳上线 `terminal-v4-20261203`（国际航站楼 V4 + 热点争夺 + RPK-74M）。
- **2026-11-30（迁移至襄阳纯 IP 直连）**：Golden Hour 从宁波 `114.66.0.56` + 境外备用反代 `156.225.18.250` 正式迁至襄阳高防主力机 `111.170.156.109`（首个 release `xiangyang-20261130`，同机部署 `golden-hour-stun.service` UDP `:443`，复用 Let's Encrypt 短期 IP 证书并实现 `certutil.Reloader` 热重载，完整迁移 `/etc/golden-hour/admin.env` 与 115 条 `bans.json`）。原宁波主机 `114.66.0.56`（`cod.apikeygame.top:8008`）已退出 Golden Hour 正式生产，不再用于发版。
- **2026-11-14 ~ 2026-11-24（历史宁波阶段）**：详见归档发布记录 [2026-11-24 M200](releases/2026-11-24-m200.md)、[2026-11-22 回归](releases/2026-11-22-regression.md)、[2026-11-19 回归](releases/2026-11-19-regression.md)、[2026-11-18 三图](releases/2026-11-18-three-maps.md)。
