# 玩家封禁操作手册

本手册支持**账号 UID、单个 IP、UID + IP 双重封禁**，以及查询、踢出、限时封禁和解除封禁。日常封禁通过后台即时生效，**不需要重启游戏服务**。

> 襄阳正式服当前版本（`mw-lobby-balance-20261208`）完整支持 UID/IP 双封、在线玩家查询、即时踢出、私密回执落盘与最近 60 秒战斗复核（`evidence`）。旧 JSON 封禁数组可继续读取，真实 UID/IP、回执与操作记录仅保留在服务器私密目录，**禁止提交到仓库、skill 或聊天文档**。

## 0. 标准封禁处理清单（运维速查）

1. **公网房间初筛（只读，无需 SSH）**：先查公开目录确认目标呼号是否在某房间当房主或在线，评估同房正常玩家人数：
   ```sh
   curl -fsS https://111.170.156.109:8008/api/rooms
   ```
2. **远程免密查询真人列表**：确认同 IP 下是否还有其他正常玩家，拿到目标真实 `uid` 与 `ip`：
   ```sh
   ssh -o StrictHostKeyChecking=yes xiangyang-109 "python3 /opt/golden-hour/app/ops/moderate.py --local-insecure players"
   ```
3. **判断封禁粒度（勿直接一律双封）**：
   - **仅封账号（`--uid`）**：玩家举报个人违规、未观察到换号刷房脚本、或来源疑似共享出口（校园网 / 运营商 NAT / VPN）时，**仅封 `--uid`**。
   - **UID + IP 双封（`--uid` + `--ip`）**：确认存在批量脚本 / 换号绕过行为，且 `players` 中已核实没有同 IP 无辜玩家时，再加封 `--ip`。
   - 参数边界：`--scope both|uid|ip` **只能**搭配 `--name-contains` 使用；手工传 `--uid`（与可选 `--ip`）时**不要**传 `--scope`。
4. **先 Dry-Run 预览，再 `--apply` + `--receipt` 落盘**：
   ```sh
   # 先预览请求内容（不加 --apply 不会写入或踢人）
   ssh -o StrictHostKeyChecking=yes xiangyang-109 "python3 /opt/golden-hour/app/ops/moderate.py --local-insecure ban --uid 'ACCOUNT_UID' --reason '封禁原因'"

   # 确认目标无误后执行永久封禁，并保存 600 权限私密回执（路径必须尚不存在）
   ssh -o StrictHostKeyChecking=yes xiangyang-109 "python3 /opt/golden-hour/app/ops/moderate.py --local-insecure ban --uid 'ACCOUNT_UID' --reason '封禁原因' --apply --receipt /root/ban-\$(date +%Y%m%d-%H%M%S).json"
   ```
5. **封后即时验收（零中断确认）**：
   - 核对执行输出中 `"state": "applied"`；
   - 再查 `players --name-contains '<昵称>'` 应为空数组 `[]`；
   - 再查 `https://111.170.156.109:8008/api/rooms`，确认目标已移出房间（若原为房主，房主已自动转移给同房其他真人，其余玩家对局继续运行）；
   - 再查 `bans` 确认目标 `uid`（与可选 `ip`）已持久化写入，永久封禁的 `until` 为 `0001-01-01T00:00:00Z`。

## 1. 登录与准备（免密配置或交互登录后使用）

从维护机使用已经核验的 SSH 主机记录登录襄阳正式机（ED25519 主机指纹 `SHA256:j6uU/pRSt/feDBHPAmicrVrpxRhveTKmBCFFJQnIWXU`，见 [服务器运维文档](server.md)）；**不要把密码、SSH 私钥或后台令牌写进命令、skill、文档和 Git**。

已配置 `~/.ssh/config`（`Host xiangyang-109` → `111.170.156.109:22`、`User root`、`IdentityFile ~/.ssh/id_ed25519`）与 `~/.ssh/known_hosts` 的维护机，可直接从本机单条执行 `ssh -o StrictHostKeyChecking=yes xiangyang-109 'python3 /opt/golden-hour/app/ops/moderate.py --local-insecure ...'`；若交互登录**游戏服务器内**操作，可先定义便捷函数：

```sh
# 使用支持 TLS 1.3 的 Python 3，无第三方依赖；凭据仅在服务器读取。
ghban() {
  python3 /opt/golden-hour/app/ops/moderate.py --local-insecure "$@"
}

ghban players
ghban bans
```

默认访问 `https://127.0.0.1:8008`，读取 `/etc/golden-hour/admin.env` 中的 `GH_ADMIN_TOKEN`。以该文件的所有者（生产为 root）执行，文件权限须为 `600` 或更严格。工具不执行 env 文件内容，不使用代理、不跟随跳转，也不输出令牌。

后台使用 TLS 1.3；如果本机旧版 Python/LibreSSL 不支持，工具会明确报错。优先 SSH 登录服务器执行；也可换用带 OpenSSL 1.1.1+ 的新版 Python，不要降低后台 TLS 版本。

`--local-insecure` 只允许数字回环地址，用于已经 SSH 登录到正确服务器后的本机 HTTPS 管理请求。远程 HTTPS 默认校验证书；该选项不能用于公网 IP 或域名。不要用前端页面调用这些接口。

`players` 仅列出真人，含仍在断线保留期的席位：

| 字段 | 用途 |
| --- | --- |
| `uid` | 封禁所用账号标识；不是昵称，也不是局内编号 |
| `ip` | 服务端识别的最近一次入场来源地址 |
| `name` | 昵称，仅用于人工定位，可被玩家修改 |
| `roomId` / `playerId` | 帮助对应房间与临时席位，不能当账号 UID |
| `connected` / `host` | 当前是否连接、是否房主 |

## 查询历史玩家与对战

更新到支持 `history` 的 Go 版本后，联机房间会保留每个真人的进房、重连、离房和实际参赛记录。即使只进过大厅房间、已经离线或后来改名，也能按当时的昵称找回账号。多个账号使用同一昵称时，查询会分别返回各自的 UID。

```sh
# 单字模糊搜索。多个昵称条件匹配任意一个。
ghban history --name-contains '顶' --name-contains '頂'
ghban history --name-contains '云' --name-contains '雲'

# 找到账号后，跨昵称查看该账号的历史对战摘要。
ghban history --uid 'ACCOUNT_UID' --event match_end --limit 0
ghban history --room 'ROOM_ID' --since '2026-12-12T15:00:00+08:00' --before '2026-12-12T17:00:00+08:00'
```

昵称查询忽略大小写和全角差异，简体、繁体可分别指定。结果按时间从新到旧排列，默认显示最新 100 条，同时返回匹配总数。`--limit 0` 读取全部匹配记录。时间未写时区时按 UTC 处理。记录包含当时的昵称、UID、服务端识别的来源 IP、地图、模式、房间和席位。

同一个房间的 `roomCreatedAt`、`roomId` 和 `matchRound` 标识同一场对战。每段连接有 `match_start`，结束时有 `match_end`。结算、主动退出、踢出、断线和正常停服都保留已打部分。重连后的记录在同一场中使用新的 `generation`，断线托管期间的战绩不计入玩家摘要。爆破模式的多个小回合计入同一场。记录按武器汇总服务端接受的开火、命中和爆头，另外统计命中在线真人的射击数、弹丸数及爆头弹丸数。霰弹的命中射击数按开火次数计，弹丸命中数单独列出。完整结算还记录比分与胜方。摘要用于人工复核，逐帧瞄准与逐发细节继续通过下节的短时证据查询。

管理令牌和持久封禁文件均配置时默认开始记录，可用 `-match-history=false` 关闭。归档在封禁文件同级的 `history/`，正式服为 `/var/lib/golden-hour/moderation/history/`。每天按 UTC 切分，重启时继续保留旧文件。归档通过 SSH 在主机本地读取，无公网查询接口。目录权限为 700，文件权限为 600。自定义归档位置时用 `history --history-dir` 指向对应目录。

此功能从启用后开始记账。普通连接日志只有房间和席位，无法生成上线前的历史名单。游戏服在后台分批同步记录，正常停服会排空队列。异常中止可能留下只有开始、没有结算的记录。写入失败或积压溢出会在服务日志标记。旧档案默认保留，备份时一并保存此目录和权限。

## 复核可疑战斗

更新到支持战斗记录的 Go 服务后，可用下列命令复核联机 PvP。使用完整昵称查询有多个账号命中时，工具会要求改用 UID 或房间席位。UID 查询返回最近一个有记录的席位。房间号和席位编号可从 `ghban players` 取得。

```sh
ghban evidence --name '匿名干员'
ghban evidence --uid 'ACCOUNT_UID'
ghban evidence --room 'ROOM_ID' --player-id 42
```

记录以最后一次战斗记录为终点，最多覆盖最近 60 秒。服务端每秒采样 5 次真人玩家的位置和已接收的瞄准输入，另外保存最多 512 次被服务器接受的射击，包含瞄准角、实际回溯帧、命中弹丸和首个命中目标。时间戳为 Unix 毫秒。回溯帧、爆头数和转向都需要结合网络、设备、人机目标与上下文判断。这些数据供人工复核，不会触发踢出或封禁。

记录置于进程内存，最后一次采样或射击后最多可查 10 分钟。达到 768 个席位时先淘汰最早更新的记录，重启清空。记录不含来源 IP 和断线恢复凭据。需要留案时以 `umask 077` 将查询输出保存到服务器私密目录。服务配置了管理令牌时默认启用，`-combat-evidence=false` 可关闭。

## 2. 最常用命令

先从 `ghban players` 复制目标的真实 UID 和 IP，替换示例里的 `ACCOUNT_UID` 和 `203.0.113.10`。示例 IP 是文档专用地址，不是实际玩家。

### UID + IP 双重封禁（推荐用于已确认的作弊账号）

```sh
# 先展示将执行的操作；不会封禁。
ghban ban --uid 'ACCOUNT_UID' --ip '203.0.113.10' --reason '确认作弊'

# 永久封禁，同时保存私密回执；回执文件名须未被使用。
ghban ban --uid 'ACCOUNT_UID' --ip '203.0.113.10' --reason '确认作弊' \
  --apply --receipt /root/ban-20261122-001.json

ghban bans
```

双封是**两个独立限制，命中任意一个就拒绝入场**：该 UID 换 IP 仍不能进入；该 IP 换 UID 也不能进入。所有当前匹配连接会立即移出房间，房主自动转移，空位沿用原有补位流程。仅正常玩家被保留的房间会继续运行；无真人房间会清理。

### 只封账号、只封 IP、限时封禁

```sh
# 只封 UID；改昵称也不能绕过。
ghban ban --uid 'ACCOUNT_UID' --reason '确认作弊' --apply

# 只封精确 IP。
ghban ban --ip '203.0.113.10' --reason '此来源持续刷入' --apply

# 双封 24 小时；到期后自动允许，不需要重启或手动清表。
ghban ban --uid 'ACCOUNT_UID' --ip '203.0.113.10' \
  --seconds 86400 --reason '确认作弊，封禁一天' --apply
```

`--seconds 0` 或省略表示永久；`3600` 表示一小时，`86400` 表示一天。重复封同一 UID/IP 会**替换该项的理由与到期时间**；不要无意把永久封禁改成临时封禁。

IP 封禁会影响同一公网出口下的其他账号，包括共享 Wi-Fi、校园网、手机运营商 NAT 或 VPN 出口。先核对 `players` 中同 IP 的玩家；需要控制影响时可先使用临时 IP 封禁。此功能只支持精确 IPv4/IPv6，不支持网段封禁。

### 快速处理 HackBot / HVHRoom 昵称群体

```sh
# 名称包含匹配，忽略大小写；两个条件为“任一匹配”。
ghban players --name-contains HackBot --name-contains HVHRoom

# 展示匹配账号及 IP，确认没有误匹配；缺少 UID/IP 时整批停止。
ghban ban --name-contains HackBot --name-contains HVHRoom \
  --scope both --reason '确认刷入或作弊'

# 执行本次查询中匹配玩家的双重封禁。
ghban ban --name-contains HackBot --name-contains HVHRoom \
  --scope both --reason '确认刷入或作弊' --apply \
  --receipt /root/ban-20261122-batch-001.json
```

`--scope both` 为双封；`uid` 为只封账号（昵称批量操作默认值），`ip` 为只封 IP。昵称筛选不能与手填 `--uid/--ip` 混用。预览与执行会分别查询当前玩家，执行前名单可能变化；若要固定目标，请复制 UID/IP 后逐项执行。昵称只用于找到当时在线的标识，不是永久的昵称黑名单，也不会自动封禁未来出现的同名玩家。

### 解除封禁或仅踢出

```sh
# 解除两个限制。
ghban unban --uid 'ACCOUNT_UID' --ip '203.0.113.10' --apply

# 只解账号：IP 限制仍在。
ghban unban --uid 'ACCOUNT_UID' --apply

# 只解 IP：UID 限制仍在。
ghban unban --ip '203.0.113.10' --apply

# 只踢出，不写入封禁表；玩家可以重新加入。
ghban kick --uid 'ACCOUNT_UID' --apply
ghban kick --ip '203.0.113.10' --apply
```

所有写操作不加 `--apply` 都只展示目标。解除双封时需要明确解除 UID 和 IP 两项；离线账号可直接通过已留存的 UID/IP 操作，不需要等待上线。

## 3. 执行结果与验证

1. 执行输出中 `state: applied` 表示后台已确认；`failed` 表示请求失败；`unknown` 表示连接/响应异常、结果待核对。批量是逐目标执行，不是整批事务，部分成功会返回非零退出码并保留逐项结果。
2. 用 `ghban bans` 核对 UID 和 IP 各自存在、理由与到期时间正确。永久封禁的 `until` 为零时间 `0001-01-01T00:00:00Z`；查询不列已到期项目。
3. 用 `ghban players` 核对已无目标连接，正常玩家和房间仍在。双封可能移除同出口其他账号，这是 IP 封禁语义。
4. 客户端重新加入时，协议应拒绝入场（HTTP 403 或封禁错误事件）。WebTransport、WebRTC、WebSocket 三种入口均受同一规则限制；不需要切换传输或刷新来“激活”封禁。
5. 请求超时或返回异常时先查 `bans`，工具不会自动重试写请求。回执、玩家列表和封禁表含隐私，保留在服务器私密目录，不上传公共仓库。

## 4. 服务配置与保存位置

配套服务需要：

```text
GH_ADMIN_TOKEN=<从受限 EnvironmentFile 读取，不写在命令行>
-ban-file=/var/lib/golden-hour/moderation/bans.json
-trusted-proxies=156.225.18.250/32
```

路径以线上 systemd 实际参数为准，不要误用旧示例 `/var/lib/golden-hour/bans.json`。后台令牌为空时管理接口关闭。工具会检查 `capabilities.persistent`；未配置 `-ban-file` 时拒绝执行不能持久保存的封禁和解封。

- 保存采用权限 `600` 临时文件、同步写入和原子替换；一次双封先保存两项，再踢人。保存失败则恢复原有内存状态，并返回 HTTP 500。
- 使用与旧版相同的 JSON 数组。旧 `uid` 条目保留；新增 `ip` 条目单独存储。双封不是 UID/IP 必须同时命中的组合键。
- 重启加载封禁表；文件有非法条目时启动报错，避免忽略坏记录后意外放行。不要在服务运行时直接修改或覆盖 JSON，内存不会自动重读。
- 备份与恢复须保留现有条目、文件所有者和权限。恢复文件需要按发布规程安排重启；日常通过管理接口操作无需重启。包含 IP 的新封禁文件不能交给只支持 UID 的旧二进制使用，回退时需要保留新版本封禁执行能力。

来源 IP 从服务端 socket 或已配置的可信代理链取得，客户端 JSON 中自报的 IP 不生效。代理必须正确覆盖 `X-Forwarded-For`，服务只信任明确配置的代理；不能设为 `0.0.0.0/0` 或 `::/0`。若 `players` 中大家都是代理 IP，先修复来源识别。管理接口禁止封禁已配置代理、游戏公网地址、回环、未指定、组播和广播地址，防止误伤整个入口。IPv4 映射 IPv6（如 `::ffff:203.0.113.10`）会规范为 IPv4，同一 IP 的不同表示不能绕过。

现有 UID 来自客户端协议字段；目前没有 B 站服务端可验证票据。账号/IP 双封是执行工具，不能宣称已解决 UID 伪造；同时换 UID 和 IP 仍可能绕过。

## 5. 管理接口速查

全部接口需要 `Authorization: Bearer <token>`。管理响应不缓存，不开放浏览器跨域；不要把令牌放进 URL、前端包体或分享的请求截图。

| 方法 / 路径 | JSON 内容或返回 |
| --- | --- |
| `GET /api/admin/capabilities` | `version: 1`、`targets: ["uid","ip"]`、`dualMatch: "any"`、`persistent` |
| `GET /api/admin/players` | 私密真人列表；不含断线恢复密钥 |
| `POST /api/admin/evidence` | 只读战斗记录。使用 `uid`、`name` 或 `roomId` 加 `playerId` |
| `GET /api/admin/bans` | 当前有效封禁条目数组 |
| `POST /api/admin/ban` | `{"uid":"ACCOUNT_UID","ip":"203.0.113.10","durationSeconds":0,"reason":"确认作弊"}` |
| `POST /api/admin/unban` | `{"uid":"ACCOUNT_UID","ip":"203.0.113.10"}` |
| `POST /api/admin/kick` | `{"uid":"ACCOUNT_UID"}` 或 `{"ip":"203.0.113.10"}`，或同时指定 |

写请求需 `Content-Type: application/json`。`uid/ip` 至少提供一项；未知字段、额外 JSON 对象、非法 IP、负时长或溢出时长均会被拒绝。最大时长为 `9223372036` 秒。成功返回 `{"ok":true}`；解封不存在的条目也可成功（幂等）。

## 6. 本地维护验证

在仓库根目录执行：

```sh
go test ./...
go vet ./...
go test -race ./internal/game ./internal/transport
python3 -m unittest discover -s ops -p 'test_moderate.py' -v
```

测试使用虚构 UID 与文档 IP，不连接正式服，也不会修改现有封禁表。

2026-11-22 本地验证：Go 全量测试、vet 和 race 检查通过，工具的 11 项自动测试通过。真实 QUIC、ICE/DTLS/SCTP 与 WebSocket 连接验证了双封踢出、正常玩家保留、房主迁移、重连拒绝及解封后重新加入；快捷工具还对独立 Go 服务实际执行了双封、限时封禁、分别解封和重启持久化验证。代理来源使用本地测试头模拟，全程没有更新或重启正式服。
