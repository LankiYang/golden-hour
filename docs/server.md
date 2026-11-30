# 服务器部署与运维

**当前迁移目标（2026-11-30 · 襄阳纯 IP 直连）**：已在襄阳高防主力机 `111.170.156.109`（32 核 / 31G RAM / Ubuntu 24.04.4，SSH 别名 `xiangyang-109`）部署独立 Golden Hour 服务端（`/opt/golden-hour/releases/xiangyang-20261130/server`，二进制 SHA-256 `b6e736cf83d9652acf502a392a4a5322db93bb268a2bf022e53d5f97ca32b9c7`）与同机 STUN 服务（`golden-hour-stun.service`，UDP `:443`，SHA-256 `fb2a38eeae96e003f708ad87f4f1613de0fdb43e2bdd5b13f015496e3c8ab3c3`）。直接复用本机由 `cs2-ip-cert-renew.timer` 每 6 小时自动续期的受信任 Let's Encrypt IP 证书（经 [sync-ip-cert.sh](../ops/sync-ip-cert.sh) 原子同步至 `/etc/golden-hour/tls/111.170.156.109.{crt,key}`，Go 服务端内置 `certutil.Reloader` 实现无停机热重载）。对外直接暴露 `https://111.170.156.109:8008`（TCP HTTPS/WSS + UDP HTTP/3 WebTransport）与 UDP `:8009`（WebRTC ICE），并从宁波完整迁移了 `/etc/golden-hour/admin.env` 与 `115` 条持久封禁记录（`/var/lib/golden-hour/moderation/bans.json`）。同机 CS2 Nginx（TCP `:80/:443/:3245`）未受影响。公网直连验收（不跳过证书校验）已全部通过：受信任 IP TLS、STUN UDP `:443`、WebTransport UDP `:8008`、WebRTC UDP `:8009`、WebSocket TCP `:8008` 与 CORS 预检均正常。

**历史发布（2026-11-24）**：Toy `54263300497408`（slug `golden-hour`）审核通过，正式版 `54263300497408-v60115` 的入口配置及渲染器、M200、联机模块和地图目录均与送审包校验一致。宁波正式服已切换至 `/opt/golden-hour/releases/m200-shot-ack-20261124-b6e166a`，运行源码 `b6e166a1c79426e9851ba25d85f4b0ffa430d7ed`，二进制 SHA-256 `ee0dee845e104753c8e38beeb8de955aa6d4beae4b4001bcf43fa3a7124eacbb`。切换前 11 名玩家 / 3 个房间；按用户授权中断并更新。切换后健康检查、TLS 指纹、systemd 重启计数和正式公网对局通过；回退目录 `/opt/golden-hour/backups/production-m200-shot-ack-20261124-b6e166a`。预览三图桌面与 WebKit 触屏流程通过；正式环境三图 WebRTC、酒店中途加入 WebSocket 及 M200 首枪确认通过。丢包模拟为独立本地验收，不代表公网链路的丢包实测。测试仅使用隔离合成身份和内存云档，未写入真实玩家存档。详见[本次发布记录](releases/2026-11-24-m200.md)。

443 WebSocket 备用通道已于 2026-11-22 上线。156.225.18.250 仅代理游戏 HTTPS 信令和 WebSocket；WebRTC 对局仍通过 UDP 直连宁波。备用入口覆盖来源头，Go 仅信任该代理 IP。下面为已生效的游戏精确路由：

```nginx
location = /api/socket {
    proxy_http_version 1.1;
    proxy_set_header Host 156.225.18.250;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_ssl_name cod.apikeygame.top;
    proxy_ssl_server_name off;
    proxy_ssl_verify on;
    proxy_ssl_verify_depth 3;
    proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
    proxy_hide_header Alt-Svc;
    proxy_buffering off;
    proxy_connect_timeout 5s;
    proxy_read_timeout 75s;
    proxy_pass https://114.66.0.56:8008;
}
```

**前次发布（2026-11-22 02:32:14 +08:00）**：Toy v57485 已通过审核且正式 iframe 资源与送审包一致。随后切换宁波至 gameplay-20261122-eff37bb，源码 eff37bb548fb46337dc5d704c520f384228b023a（GitHub PR #7 已合并，main a5ba8a71dd966896b2111db21f91f81d90bbbe37，代码树一致）。切换前 36 玩家 / 5 房间，按用户明确授权中断；新进程 PID 809016、NRestarts=0，TLS 指纹未变。持久封禁目录 /var/lib/golden-hour/moderation，管理令牌仅存服务器受限环境文件；可信代理仅 156.225.18.250/32。回退目录 /opt/golden-hour/backups/production-20261122-eff37bb。详见 [本次发布记录](releases/2026-11-22-regression.md)。

公网三图 WebRTC 开局退出、WebKit 触屏尺寸强制 WebSocket 中途加入通过；另外十个协议客户端（5 RTC + 5 WS）同房各 300 轮输入全部确认、发送队列归零，测试点 RTC RTT 37–48ms、WS RTT 97–112ms。测试仅使用独立合成身份、不写真实云档，房间清理通过。这不是全网延迟保证，也不是手机 App 实机测试。旧页面需刷新载入新版后再联机。

**历史发布（2026-11-19 21:34:09 +08:00）**：Toy 正式版本 `54263300497408-v54422` 已过审，公开资源校验与送审包一致。按用户授权，宁波服务随即切换至 `/opt/golden-hour/releases/gameplay-20261119-regression`。切换前 14 名玩家 / 7 个房间。切换后通过正式页验收三图公网 WebRTC 对局、酒店中途加入和退出。回退目录为 `/opt/golden-hour/backups/production-gameplay-20261119-v54422`。见 [本次发布记录](releases/2026-11-19-regression.md)。

**手机流量备用入口（2026-11-19）**：<https://156.225.18.250/cod/> 已接入同一个宁波正式进程。备用机只代理 HTTPS 页面、房间目录和 WebRTC 信令，对局由客户端通过 UDP 直连宁波 `114.66.0.56:8009`。IP 入口使用受信任的 IP 证书及现有续期 timer，回源也验证正式域名证书。宁波未重启，DNS 未改。B 站已发布版本仍指向旧地址。

金华、深圳移动，桂林电信和武汉联通的同一批探针访问备用首页与联机配置均返回 200。旧正式域名在这些探针上出现 DNS 超时或连接重置。公网 Chromium 和 iPhone 尺寸的 WebKit 已验证建房、开局和退出，实测 UDP 直连往返约 55–59 毫秒。探针测的是 HTTPS，WebRTC 覆盖范围以实机对局结果为准。

备用机的 `golden-hour-stun.service` 在 UDP 443 提供地址发现。备用 API 的配置给客户端下发 STUN 地址，游戏数据不经过这个服务。已部署的独立页在 `/cod/rtc2/assets/` 下为当前服务版本补发修复后的 `webrtc.js`。它会在已取得公网候选的情况下结束等待，避免部分 WebKit 卡在 ICE 收集阶段。宁波发布包含该修复的客户端后可移除专用模块覆盖路径。

B 站网络修复预览为 <https://www.bilibili.com/toy/preview/author_fT576s92/index.html>。Chromium 和 iPhone 尺寸的 WebKit 在实际嵌入页均完成建房、开局与退出。独立手机浏览器只能单人训练；B 站 Toy 页面联机必须先由 SDK 读取 UID 并完成授权。此次只生成预览。

备用机改动限于 IP 站点的两个游戏配置文件 `/etc/nginx/snippets/golden-hour-ip-443.conf`、`/etc/nginx/snippets/golden-hour-ip-origin.conf`，由 `/etc/nginx/sites-available/freeship26-ip` 的 HTTPS 站点引用。回退时只移除该站点的游戏 include 及上述两个文件，保留同机站点和证书配置，执行 `nginx -t` 后平滑 reload。修改前的站点备份位于备用机 `/root/golden-hour-ip-entry.nkXkYB/`。

**连接故障排查（2026-11-18 19:45–19:56 +08:00）**：用户反馈 B 站正式页面大厅离线。正式进程仍为 PID `690166`、`active/running`、`NRestarts=0`，初次排查 16 名玩家 / 4 个房间，内存约 172 MiB；后续仍有玩家在线。维护 Mac 与昆明服务器请求正式域名均在 TLS 阶段被重置。对同一宁波 IP/端口进行诊断时，携带 `apikeygame.top` 下的 SNI 被重置，无 SNI 或无关 SNI 可握手；后二者仅为关闭证书验证的诊断，不能作为玩家方案或受信任 HTTPS 证明。宁波本机域名证书验证正常，有效期至 2027-02-12。Cloudflare 只读记录确认 `cod.apikeygame.top` 是直接指向 `114.66.0.56` 的灰云 A 记录，2026-11-14 创建后未修改，当前没有经过香港。证据指向公网链路中的域名相关 TLS 拦截，具体拦截设备尚未确认。正在核对用户之前使用的香港转发服务器；排查期间未重启游戏、修改 DNS 或切换版本。不得将 SSH 转发下的验收成功当作公网入口已恢复。

**当前发布（2026-11-18 18:52:46 +08:00）**：经用户明确授权立即更新并接受中断对局，正式服已切换并重启。实际切换前为 6 名玩家 / 2 个房间；运行源码提交 `4f5c4d90888389b6c3a88770ca80f0bb3538e050`，应用目录指向 `/opt/golden-hour/releases/three-maps-keybindings-retry-20261118/source`，二进制为同 release 下的 `server`，启动 PID 为 `690166`。目录已验证仅有暮色酒店、地下变电站、装卸货场；健康接口为 `ok`、60Hz，TCP/UDP 8008 与 UDP 8009 正常监听。受信任域名 TLS 验证通过，证书指纹未变，续期 timer 保持启用，独立预览服务保持运行。回退备份为 `/opt/golden-hour/backups/production-three-maps-keybindings-retry-20261118-185240/`，新增版本选择配置为 `/etc/systemd/system/golden-hour.service.d/zzzz-three-maps-keybindings-retry.conf`。本次 Toy 提交后已审核上线，平台状态为 `published`，实际公开版本 `54263300497408-v52926` 的资源指纹及大厅模块已与提交包核对一致。双客户端完成三图 WebRTC 对局验收；HTTPS 信令经维护机 SSH 转发，未据此证明本机公网直连 HTTPS 或 WebTransport 恢复。详情见 [本次发布记录](releases/2026-11-18-three-maps.md)。

以下 2026-11-14、2026-11-15 的发布时间与测试数据保留为历史记录，当前版本以本段和部署位置表为准。

发布时间：**2026-11-14 17:00 +08:00**，公网验收及服务复核完成于 **17:05 +08:00**。本次已实际更新并重启宁波游戏服务；运行源码提交为 `d7efdce7a00e135073b1d591553eb5b7af8184ab`，后续部署文档提交不属于该运行二进制。项目入口见 [README](../README.md)，发布分工见 [HANDOFF](../HANDOFF.md) 和 [Toy 说明](toy.md)。

本次发布包含公开大厅 / 触屏布局、桌面输入 / 动画、启动缓存与预烘焙、原版人机核心交火对齐、Toy 成长云档与互动解锁，以及非 Toy 默认名「干员」。已通过用户授权的密码登录并严格核验主机，确认 0 玩家 / 0 房间后原子切换。仅更新独立服务器；没有上传或提审 Toy，真实 Toy 账号云写仍待正式宿主验收。

**后续发布（2026-11-15 12:14 CST）**：生产 TLS 使用 `cod.apikeygame.top` 的受信任证书，`golden-hour.service` 精确允许 B 站 Toy Origin。Toy 版本 `54263300497408-v49221` 已通过审核并上线，服务端也已切换到 `/opt/golden-hour/releases/toy-review-5c5c112-20261115` 与 `/opt/golden-hour/bin/golden-hour-server-toy-review-5c5c112-20261115`。重启前用户明确接受中断对局。切换后 `/proc/<pid>/exe`、systemd 生效参数、健康状态、CORS/API config、空房间目录及监听端口已核实；服务器本机验证 TLS 域名有效。随后健康快照为 5 名玩家 / 1 个房间，房间目录可见活跃公开对局。回退快照和旧应用目标记录在 `/opt/golden-hour/backups/deploy-toy-review-5c5c112-20261115-retry1/`。维护 Mac 到公网 8008 的 curl 和浏览器访问仍 reset，因此本轮未完成切换后的独立公网 WT/RTC 客户端实战验收；请从玩家浏览器再次验证两种传输。

## 当前部署位置

| 项目 | 已核实值 |
| --- | --- |
| 现行游戏服务器 | 宁波 `114.66.0.56`，SSH `root@114.66.0.56:22`；本机未安装全局 `ningbo` 别名 |
| 系统 | Ubuntu 24.04.4 LTS，主机 `ser039721921423` |
| 独立游戏入口 | <https://cod.apikeygame.top:8008/>；受信任证书针对域名 |
| 服务账号 / 单元 | `golden-hour` / `golden-hour.service` |
| 页面根目录 | /opt/golden-hour/app → /opt/golden-hour/releases/m200-shot-ack-20261124-b6e166a/source |
| 正在使用的二进制 | /opt/golden-hour/releases/m200-shot-ack-20261124-b6e166a/server |
| 运维文件 | /opt/golden-hour/ops；当前版本由 golden-hour.service.d/zzzzzzzzzz-m200-shot-ack-20261124.conf 选择；管理令牌仍位于受限 `/etc/golden-hour/admin.env` |
| TLS 状态 | `/var/lib/golden-hour/tls/current`；发布目录的 `.local` 链接到此处 |
| 编译工具链 | `/opt/golden-hour/toolchain/go/bin/go`，实测 Go 1.27.4 linux/amd64；模块要求 Go 1.26+ |
| Node | 服务器实测 v24.19.0；不是 Go 游戏服务的运行时依赖 |
| 端口 | TCP 8008：HTTPS；UDP 8008：HTTP/3 / WebTransport；UDP 8009：WebRTC ICE |
| 明文开发端口 | 生产启动参数 `-http-addr=`，关闭开发 HTTP 页面 |

最初部署请求曾指向昆明；**当前实测运行在宁波**，不据此声称昆明仍有游戏实例或已清理旧实例。其他服务器和本机上同机运行的项目不属于本游戏部署范围，不要覆盖 nginx 默认站点或停止其他服务。不能因改了 GitHub 可见性，就认为服务器或 Toy 前端也变成私有。

## 核查结果与启动边界

- `golden-hour` 最近核查为 `active/running`，游戏服务和证书 timer 均为 `enabled`。2026-11-24 切换后新进程为 PID `892928`、`NRestarts=0`；玩家与房间数量会随在线活动变化。
- `/api/health` 报告 `status=ok` 和 `tickRate=60`，支持 WebTransport 与 WebRTC。只有新发布前实时确认 0 玩家 / 0 房间，才可进行重启；这里记录的值不是持续可用性保证。
- `ss` 确认 TCP/UDP 8008 和 UDP 8009 正在监听。2026-11-24 正式包验收覆盖三张地图、M200 武器状态、WebRTC 开局、酒店中途加入时的 WebSocket 回退、服务端弹药确认及缺失 UID 拒绝；测试房间退出后已确认清理。独立本地验收另模拟状态丢包，并检查开火确认、换弹后首枪和重连首枪。此模拟不等于公网链路丢包或延迟测试；本轮没有完成真实 Toy 账号云档写入验收。
- 服务仅允许已配置的精确来源，包括 `https://114.66.0.56:8008` 与 `https://www.bilibilitoy.com`。不要为了跨域报错放开 `*`。
- systemd 使用 `Restart=on-failure`、独立用户、只读系统保护、`/var/lib/golden-hour` 写权限及启动前证书检查。当前完整参数以 [服务文件](../ops/golden-hour.service) 和机器实际配置为准。
- 房间、比分与断线保留状态都在单进程内存中；重启会中断连接并清空房间。不能直接加第二个进程做无状态负载均衡，需先实现房间粘性路由。

候选在宁波通过 158 项 JavaScript 测试与 Go 全量串行测试，服务器重新构建的二进制与本地 Linux 产物一致。公开资源实测使用预烘焙军械和角色，无 shader 错误。发布校验值：

```text
源码提交  d7efdce7a00e135073b1d591553eb5b7af8184ab
源码包    e3ee657915f015420b3b60a91c1126e83631a9421fc29f5727dffeb1faac6bf6
二进制    b9888bcd146292fc3506af6120bfcedb78d4c96663ca0a52a9e9be363af5adc9
渲染器    5c5c112f76f1017784126e6912e239ad779110ce9c2b0c3a91c54f8f386d2af3
```

## UID 入场与反作弊管理

账号/IP 双重封禁、在线 UID/IP 查询、批量处理、限时封禁、解除和验证步骤见 [玩家封禁操作手册](moderation.md)。配套新接口的部署状态以该手册为准；不要将旧版 UID 接口误当成已支持 IP 封禁。

生产服务默认使用 `-require-uid=true`。联机大厅、公开房间、快速加入、创建房间和单人训练开始前都必须由 B 站 Toy SDK `getUserProfile()` 完成账号授权。联机客户端把 SDK profile 返回的 `toyOpenId` 作为 `hello.uid` 发送。生产服只接受当前官方格式（`toid_v1_kNN_` 加 44 位 URL-safe 内容）；纯数字、过短和附加 `-bot-` 后缀的身份会在入场前拒绝。Go 服务不会把昵称当账号，也不接受玩家输入框、URL 或本地存储里的 UID。当前协议仍是客户端携带字段，服务端只能校验格式、会话一致性和封禁状态；要从密码学上阻止自写客户端生成外形合法的 UID，仍需要 B 站签发票据或后端验证接口。

生产模式把 8008 上所有非 API、非联机传输的网页和静态资源请求重定向到 `https://www.bilibili.com/toy/golden-hour/index.html`。服务器端口只保留联机 API 与传输，游戏页面和资产由 B 站 Toy 提供；玩家必须从 B 站 Toy 页面进入并完成资料授权。本地开发证书模式不启用该重定向。

管理员接口仅在设置 `-admin-token`（或 `GH_ADMIN_TOKEN`）时启用，均使用 `Authorization: Bearer <token>`：

```text
POST /api/admin/kick   {"uid":"123"}
POST /api/admin/ban    {"uid":"123","durationSeconds":3600,"reason":"作弊"}
POST /api/admin/unban  {"uid":"123"}
GET  /api/admin/bans
```

`ban` 会立即关闭目标连接、移出房间并持久化到 `-ban-file /path/bans.json`；`durationSeconds: 0` 表示永久封禁。配套新版本还支持 `ip` 字段、UID/IP 独立双封和私密玩家查询，完整命令见 [操作手册](moderation.md)。管理员接口不开放 CORS，令牌不能写入 Toy 前端。握手边缘还按 IP 限制活跃连接数（当前每 IP 32 条），并对 IP 与 UID 的入场请求限速；这只能降低灌满房间的成本，不能代替 UID 票据校验。

正式备用入口 156.225.18.250 必须覆盖 X-Forwarded-For 为 remote_addr，Go 以 -trusted-proxies=156.225.18.250/32 仅信任这一台代理。直连转发头忽略；可信链从右向左解析，畸形或超长头回退 socket 地址。WT、RTC、WebSocket 统一处理，避免备用入口所有玩家共享限流桶，同时阻止终端伪造来源。

## 日常只读检查

从已配置 SSH 访问的维护机执行；首次连接应通过可信渠道核验主机指纹，不能仅因别名存在就假定身份可信。本轮核验的 ED25519 指纹为 `SHA256:L+eQOA77q2QJc2SAw0D+1ANiaxRrVuqpNb5w1ihtO+4`。口令仅通过交互式输入使用，不写入文件或命令行；不假定维护机已安装历史密钥或 SSH 别名。以下先将 `GH_KNOWN_HOSTS` 替换为包含已核验主机记录的文件绝对路径：

```sh
GH_KNOWN_HOSTS=/absolute/path/to/verified-known-hosts
gh_ssh() {
  ssh -F /dev/null -o StrictHostKeyChecking=yes \
    -o UserKnownHostsFile="$GH_KNOWN_HOSTS" root@114.66.0.56 "$@"
}
gh_ssh 'systemctl status golden-hour --no-pager -l'
gh_ssh 'readlink -f /opt/golden-hour/app'
gh_ssh 'systemctl show golden-hour -p ExecStart -p ActiveState -p SubState'
gh_ssh 'systemctl list-timers golden-hour-cert-renew.timer --no-pager'
gh_ssh 'journalctl -u golden-hour -n 100 --no-pager'
gh_ssh 'curl --fail --silent --show-error --insecure https://127.0.0.1:8008/api/health'
gh_ssh 'curl --fail --silent --show-error --insecure https://127.0.0.1:8008/api/rooms'
```

这里 `--insecure` **仅用于已经通过 SSH 身份验证的服务器本机 loopback 健康检查**，用于避开该本机地址和自签信任问题；不是公开客户端方案，不要全局关闭 TLS 验证。玩家应核对公网地址后按浏览器流程信任证书，长期生产建议采用已满足备案及服务商要求的域名和受信 CA 证书。

日志可能含玩家和会话相关信息；不要直接把原始日志、口令、SSH 私钥、TLS 私钥或完整环境变量上传仓库或聊天。

## 受信任证书配置进展（2026-11-14 17:30 +08）

用户要求消除 Safari 的证书警告，已实际尝试直接为 `114.66.0.56` 签发 IP 证书，尚未成功。现网仍使用下节的自签证书，未切换证书、重启游戏或修改 DNS。

- [Let's Encrypt 的 IP / 六天证书已正式开放](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)，当前 ACME 目录提供 `shortlived` profile。IP 验证需要 HTTP-01 或 TLS-ALPN-01，不能使用 DNS-01。
- 已核验官方 lego 5.6.0 Linux amd64 发布包 SHA256 `f02fc11b6f56b97e387fa7caa0268f86f5a336953b22458e6430e4651fea439a`，客户端位于 `/opt/golden-hour/acme/bin/lego`；测试 ACME 账号只保留在服务器 root 专用的 `/opt/golden-hour/acme/staging`，不复制私钥或账号数据到仓库。
- TCP 443 原本没有监听者，短时独立 TLS 探针确认普通连接实际可达，并用既有证书完成本机验证。不能将旧的“443 不可用”概括为所有 TLS 流量均不可达。但使用 IP 反向域名 SNI 的 `acme-tls/1` 握手被重置；不带 SNI 的同一 ALPN 握手成功。Let's Encrypt staging 的真实 TLS-ALPN-01 验证也返回 `Connection reset by peer`。
- TCP 80 的外网请求被上游 Apache 重定向至 `http://183.136.132.24`。17:39 另行实际尝试 staging HTTP-01：为本游戏临时新增独立的 IP 证书校验路径，本机原有站点文件保留；签发机构最终返回 `403 unauthorized`，读取的仍是 `183.136.132.24` 页面（响应超过大小限制）。临时 nginx 配置在退出时删除，语法检查与平滑 reload 通过。
- 临时 443 探针已停止，游戏 PID 保持不变，8008 / 8009 与原证书续期 timer 正常，玩家 / 房间为 0。

下一步需要服务商放行 IP 证书的标准验证，或提供可用于该服务器且可管理 DNS 的域名后改用 DNS-01。正式证书取得前不安装生产续期 timer，也不将测试环境证书用于玩家入口。正式切换后需用默认系统信任的 Safari / Chrome 和不带 `--cacert` / 跳过校验参数的 HTTPS 请求重新验收，不能用隔离浏览器的 SPKI 例外充当受信任证书证明。

用户后续确认服务商为小鸡云。官网 <https://www.xiaojiyun.com/>，控制台入口 <https://www.xiaojiyun.com/clientarea>，登录页 <https://www.xiaojiyun.com/login>。用户完成平台登录后，已只读核查宁波实例（`servicedetail?id=12915`）：安全组 `admin` 包含全 TCP 入站、HTTP 80、HTTPS 443 等放行规则；实例「设置」仅见挂载 ISO / 启动项，没有网站白名单入口。结合普通 443 TLS 可达及两种真实 ACME 验证失败的证据，不再重复添加放行规则。

已准备技术工单草稿，用户于 **2026-11-14 18:23 +08:00** 自行提交。列表已核实 **工单 `#089247`**，标题「宁波 114.66.0.56：请协助放行 Let’s Encrypt IP 证书验证」，关联宁波高防云 D型，技术部门，当前 **待处理**。可从 <https://www.xiaojiyun.com/supporttickets> 查看后续回复。本轮未修改安全组，正式证书尚未签发；等待服务商说明上游放行方式后再继续签发、安装和自动续期验收，不把提交工单写成已经解决证书问题。

备用服务器 `156.225.18.250:443` 的公开端点已用默认信任校验通过；证书为 Let's Encrypt `YE2` 签发，SAN 是该 IP，有效期为 2026-11-13 23:02:50 UTC 至 2026-11-20 15:02:49 UTC。这只能证明该端点证书受信任，不代表已核查其续期配置或取得宁波的证书；证书不能因替换端口就用于另一个 IP。用户尚未选择迁移游戏，未在备用服务器创建游戏服务或复制其私钥。

## 自签证书自动续期

实现文件：[续期脚本](../ops/renew-certificate.sh)、[service](../ops/golden-hour-cert-renew.service)、[timer](../ops/golden-hour-cert-renew.timer)。

- ECDSA P-256，自签有效期 13 天，包含公网 IP、loopback 和 localhost SAN。核查时有效期为 **2026-11-13 04:40:32 UTC 至 2026-11-26 04:40:32 UTC**，请重新运行检查获取实时日期。
- 每天服务器时区 03:00、15:00 检查，随机延迟最多 10 分钟，`Persistent=true` 会补跑错过的触发。
- 剩余超过 3 天、SAN 和公私钥匹配时不续期、不重启。到期窗口或检查不满足时生成新目录，在锁内原子切换 `current`。
- 正常续期成功后重启正在运行的游戏；`ExecStartPre` 调用 `--no-restart`，避免递归重启。
- 换证会改变浏览器信任与 WebTransport 指纹；玩家可能需要重新确认。自动续期不等于可信 CA，也不是零中断续期。

```sh
gh_ssh 'openssl x509 -in /var/lib/golden-hour/tls/current/dev-cert.pem -noout -dates -ext subjectAltName'
```

下述命令**有写入或中断风险**，须先确认维护窗口、当前玩家和房间数，不属于日常探活：

```sh
gh_ssh 'systemctl start golden-hour-cert-renew.service'
gh_ssh 'systemctl restart golden-hour'
```

手动启动续期任务也会检查是否进入续期窗口，不保证每次都换证。不要为了测试直接删除当前证书或把私钥复制到源码目录。

## 后续服务端发布流程

### 联机身份与反作弊配置

生产进程默认以 `-require-uid=true` 启动。Toy 页面完成授权后，客户端从
SDK profile 读取稳定 UID 并在 `hello` 中发送；独立页面、昵称、URL 参数和
本地存储都不能作为联机身份。服务端会校验 UID 格式、封禁表、断线恢复的
身份一致性和重复活动会话，并对 WebTransport / WebRTC 握手同时按 IP 与 UID
限流。`-require-uid=false` 只适合本地兼容测试，不应作为正式服配置。

可选的运维参数如下：

```text
-admin-token=<bearer token>   或 GH_ADMIN_TOKEN
-ban-file=/var/lib/golden-hour/moderation/bans.json
```

管理员接口使用 `Authorization: Bearer <token>`：

```text
POST /api/admin/kick   {"uid":"..."}
POST /api/admin/ban    {"uid":"...","durationSeconds":3600,"reason":"..."}
POST /api/admin/unban  {"uid":"..."}
GET  /api/admin/bans
```

`durationSeconds: 0` 表示永久封禁。封禁文件在首次写入时自动创建，使用
临时文件和原子替换；不要把 token、封禁文件或任何 SDK 凭据提交到仓库。

当前 UID 是会话准入和重复连接控制，不是签名票据。自写客户端仍可能伪造
UID；后续若要把身份绑定到 B 站账号，需要接入服务端可验证的 B 站票据或签名。

以下为后续维护流程；本轮已按候选校验、空服切换、公网双客户端验收执行，实际路径与结果见上。

1. 在私密仓库中完成代码、测试与本地提交，记录确切 commit。**不能仅由目录名推定它等于后续文档提交的 SHA**；本轮运行代码为 `d7efdce`，按用户要求先部署验收、后推 GitHub。
2. 在新的唯一 `releases/<release-name>` 目录准备完整应用源码 / 公开资源，校验传输结果。不要覆盖当前 `app` 的目标目录进行半更新，也不要上传开发机 `.local`、`bin`、凭据或缓存。
3. 复用服务器受控 TLS：新发布目录 `.local` 链接到 `/var/lib/golden-hour/tls/current`。检查 `golden-hour` 用户对资源和证书的读取权限，密钥仍保留原有受限权限。
4. 在候选源码目录验证并构建，使用唯一候选二进制路径，不覆盖运行中的 ELF。示例中 `RELEASE_DIR` 与 `NEXT_BINARY` 必须先设置为本次候选的绝对路径：

```sh
export RELEASE_DIR=/opt/golden-hour/releases/<release-name>
export NEXT_BINARY=/opt/golden-hour/bin/<release-binary>
# 用真实发布名替换尖括号；下列命令在服务器执行。
GOTOOLCHAIN=local GOMEMLIMIT=512MiB GOMAXPROCS=2 CGO_ENABLED=0 \
  /opt/golden-hour/toolchain/go/bin/go -C "$RELEASE_DIR" test -p 1 ./...
GOTOOLCHAIN=local GOMEMLIMIT=512MiB GOMAXPROCS=2 CGO_ENABLED=0 \
  /opt/golden-hour/toolchain/go/bin/go -C "$RELEASE_DIR" build \
  -buildvcs=false -trimpath -o "$NEXT_BINARY" ./cmd/server
```

5. 本机从 Git 克隆构建通常保留 VCS 元数据；上传到服务器且不含 `.git` 的构建使用 `-buildvcs=false`。先保留旧应用链接、旧二进制和旧服务配置，明确回退目标。
6. 核实在线玩家与房间，确认维护窗口；更新服务二进制路径与资源链接时保持一致。用临时符号链接加 `mv -T` 原子切换 `app`。只有服务配置改变才 `daemon-reload`，之后受控重启并观察实际健康。
7. 验证 HTTPS 首页、API 配置、目录/SSE、真实 WebRTC 或 WebTransport、十人补位、输入和退出；不能仅凭 systemd active 声称游戏可玩。复核证书 timer 仍启用，退出验证房间。
8. 记录发布 commit、目录、二进制、操作时间、验证结果和剩余限制。服务器更新**不等于 Toy 包体更新**，另走 [Toy 两阶段发布](toy.md)。

### 回退

本轮回退备份为 `/opt/golden-hour/backups/deploy-d7efdce-20261114/`，保留旧应用目标、基础 unit、切换前状态和证书校验记录。旧目录 `/opt/golden-hour/releases/toy-sdk-20261113` 与旧二进制 `/opt/golden-hour/bin/golden-hour-server-toy-sdk` 均保留。若需回退，确认玩家影响后将 `app` 原子切回备份 `app-target` 中记录的目录，移除本轮新增 `/etc/systemd/system/golden-hour.service.d/20-release.conf`，执行 `daemon-reload` 并重启游戏，再做相同公网验收；基础 unit 本轮未修改。TLS 指纹切换前后比较一致，不随应用回退替换证书。

候选异常时，先确认当前玩家影响，使用发布前记录的旧链接、旧二进制和旧 unit 恢复同一组资源；需要时 `daemon-reload` 后重启，再做相同探活与真实联机检查。历史 `public-lobby-20261113` 等目录保留在 releases 中，但本次未重新验收所有旧目录，不可把存在当作可用性保证。不要回退、删除或重新生成 TLS 私钥来“修复”应用版本问题。

## 故障定位

| 现象 | 先查什么 |
| --- | --- |
| IP 首页不可达 | systemd / 日志、TCP 8008 监听、主机与供应商防火墙、证书 SAN 和有效期 |
| Toy 首页显示下架而 IP 后端正常 | 平台入口与作品/版本状态；这是不同系统，不应重启 Go 代替核实 Toy 下架原因 |
| Toy 大厅离线 / 跨站信令失败 | 浏览器证书信任、真实 iframe Origin、服务允许来源及具体网络错误；不能先断定全是证书 |
| WebTransport 失败但 WebRTC 可用 | UDP 8008、QUIC/浏览器支持、指纹有效期；通用 HTTP 反代不代理 QUIC |
| WebRTC 建链失败 | HTTPS offer、UDP 8009 与公网 IP、ICE 可达性；TURN 未单独部署，受限网络不能保证直连 |
| 手机加载后白屏或重新加载 | 按 [性能记录](performance.md) 与原始手机日志定位；保留移动启动预算，不能因桌面正常否定真机反馈 |
| 单人/联机后控制状态异常 | 失焦/旋转/锁定状态、输入归零、原生暂停恢复；不要用刷新页面掩盖状态问题 |
| 身份或成绩不同步 | 先区分 Toy 宿主上下文、登录授权、云档错误与限流；Go 房间服务不负责 Toy 账号和排行榜存储 |
