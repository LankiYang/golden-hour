# 服务器部署与运维

发布时间：**2026-11-14 17:00 +08:00**，公网验收及服务复核完成于 **17:05 +08:00**。本次已实际更新并重启宁波游戏服务；运行源码提交为 `d7efdce7a00e135073b1d591553eb5b7af8184ab`，后续部署文档提交不属于该运行二进制。项目入口见 [README](../README.md)，发布分工见 [HANDOFF](../HANDOFF.md) 和 [Toy 说明](toy.md)。

本次发布包含公开大厅 / 触屏布局、桌面输入 / 动画、启动缓存与预烘焙、原版人机核心交火对齐、Toy 成长云档与互动解锁，以及非 Toy 默认名「干员」。已通过用户授权的密码登录并严格核验主机，确认 0 玩家 / 0 房间后原子切换。仅更新独立服务器；没有上传或提审 Toy，真实 Toy 账号云写仍待正式宿主验收。

## 当前部署位置

| 项目 | 已核实值 |
| --- | --- |
| 现行游戏服务器 | 宁波 `114.66.0.56`，SSH `root@114.66.0.56:22`；本机未安装全局 `ningbo` 别名 |
| 系统 | Ubuntu 24.04.4 LTS，主机 `ser039721921423` |
| 独立游戏入口 | <https://114.66.0.56:8008/> |
| 服务账号 / 单元 | `golden-hour` / `golden-hour.service` |
| 页面根目录 | `/opt/golden-hour/app`，当前指向 `/opt/golden-hour/releases/toy-growth-d7efdce-20261114` |
| 正在使用的二进制 | `/opt/golden-hour/bin/golden-hour-server-d7efdce` |
| 运维文件 | `/opt/golden-hour/ops/`；基础单元 `/etc/systemd/system/golden-hour.service`，本次新增 `golden-hour.service.d/20-release.conf` 指向新二进制 |
| TLS 状态 | `/var/lib/golden-hour/tls/current`；发布目录的 `.local` 链接到此处 |
| 编译工具链 | `/opt/golden-hour/toolchain/go/bin/go`，实测 Go 1.27.4 linux/amd64；模块要求 Go 1.26+ |
| Node | 服务器实测 v24.19.0；不是 Go 游戏服务的运行时依赖 |
| 端口 | TCP 8008：HTTPS；UDP 8008：HTTP/3 / WebTransport；UDP 8009：WebRTC ICE |
| 明文开发端口 | 生产启动参数 `-http-addr=`，关闭开发 HTTP 页面 |

最初部署请求曾指向昆明；**当前实测运行在宁波**，不据此声称昆明仍有游戏实例或已清理旧实例。其他服务器和本机上同机运行的项目不属于本游戏部署范围，不要覆盖 nginx 默认站点或停止其他服务。不能因改了 GitHub 可见性，就认为服务器或 Toy 前端也变成私有。

## 核查结果与启动边界

- `golden-hour` 为 `active/running`，游戏服务和证书 timer 均为 `enabled`。
- `/api/health` 返回 `status=ok`、`players=0`、`rooms=0`、`tickRate=60`，支持 WebTransport 与 WebRTC；`/api/rooms` 返回空目录。这是核查时的快照，不是容量或全天可用性保证。
- `ss` 确认 TCP/UDP 8008 和 UDP 8009 正在监听。本轮公网 Chrome 双客户端实际使用 WebRTC：创建时 1 真人 / 9 人机，加入后 2 真人 / 8 人机，收到 651 个快照、140 次射击、3 次换弹和 4 次击杀，比分 1:3。原生画布鼠标锁定、移动约 7.38 米、射击弹药 30→28、输入 ack 106 均通过；SSE 目录同步，退出后 0 玩家 / 0 房间，无页面异常或 Toy SDK 请求。WebTransport 本轮没有公网成功建链证明；此前已知混合 WT / RTC 偶发握手超时仍未解决。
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
