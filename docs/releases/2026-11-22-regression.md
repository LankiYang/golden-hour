# 2026-11-22 发布验证

## 候选范围

整合反作弊 PR #6、战斗可读性和动画模型，以及工作区现有的三图、网络、输入和界面修复。公开地图仅暮色酒店 v2、地下变电站 v4、装卸货场 v2；灰港/PVE 实验开关保持关闭。原工作区未提交内容完整保留，产物来自隔离工作树。

修复备用入口下所有玩家共用一个 IP 限流桶的问题，三个协议统一可信代理识别。每 IP 32 条活跃连接；48 个终端经同一可信代理测试通过。封禁文件首次不存在时仍能持久化。

## 已完成测试

- JavaScript 全量 297 项、地图 16 项资源校验、Go 全量、go vet 和竞态检查通过。
- 本机多网卡环境曾复现混合协议测试握手超时。测试客户端限定 loopback 后，混合协议竞态连续 10 轮及全量竞态通过；只改变测试地址选择，未放宽超时或改动生产传输。
- 真实 Chromium 和 Go 服务三图 WT/RTC 混合同房、房主开战、非房主拒绝、9 人机补位、中途加入、强断线同身份恢复、每向 60ms 延迟及 20% 状态丢包、权威击中反馈、结算一次、再战不重复记成长、退房清理通过。
- 10 个 WebSocket 协议客户端同 IP 同房，300 轮输入全部确认、发送队列归零；封禁踢出且落盘、解封重进通过。不是 10 个完整渲染客户端的设备帧率测试。
- 隔离模拟 SDK 的旧档迁移、等级/战绩/精通/迷彩成就/配装、刷新恢复、多设备合并、账号隔离、写失败恢复及去重 8 项通过。未写真实玩家云档。
- Chromium 9 种窗口尺寸（320×480 至 1920×1080）、WebKit 4 种手机平板尺寸：首页、大厅、房间、地图卡、训练、设置、三种输入、触屏布局、枪匠、排行榜、解锁、暂停、结算及重复结算布局检查通过。
- 桌面和手机尺寸各三图进出 3 轮，共 18 轮。退房后几何体 264、贴图 215 稳定，手机尺寸预热后 JS heap 约 43.6–44.9 MiB。短程模拟不代表真机长时间无闪退，也不包含浏览器和驱动总内存。

## Toy 包及边界

作品 ID 54263300497408，slug golden-hour 保持不变。95 文件、约 49 MiB，包含全部三图和新角色/枪模。bundle SHA256：f123dd7a4dbd614d07820e7eeb53a1d5b6d7fb96fdb96134101a4f9ea84c6bf2。doctor 无 ERROR/WARN。

作者预览：https://www.bilibili.com/toy/preview/author_Y5MkpINS/index.html 。真实 CDN 的桌面三图训练无页面或 shader 错误；地图 GLB 来自 B站 www.bilibilitoy.com。当前作者预览浏览器未取得平台 UID，明确提示授权，不将此环境描述为真实云写或已登录联机验收。

UID 由客户端携带 SDK profile 标识，Go 校验格式、会话一致性和封禁；尚非服务端可验签票据，不能宣称杜绝自写客户端伪造 UID。

## 审核与部署回执

- 提审回执 auditing，预览 https://www.bilibili.com/toy/preview/author_W3LyWtE1/index.html 。随后作品状态 published；正式版本 54263300497408-v57485，公开 index 的配置指纹及下载器、大厅、渲染器均与送审包一致。
- GitHub PR #7 已合并：https://github.com/LankiYang/golden-hour/pull/7 。发布源码 eff37bb548fb46337dc5d704c520f384228b023a；main 合并提交 a5ba8a71dd966896b2111db21f91f81d90bbbe37。
- 2026-11-22 02:32:14 +08:00 切换 /opt/golden-hour/releases/gameplay-20261122-eff37bb。切换前 36 玩家 / 5 房间，按用户授权立即中断并更新。新进程 PID 809016、NRestarts=0，60Hz 与三个协议、原端口监听正常，TLS 指纹未变。
- 远端 Go 全量与 vet 通过，服务器重建二进制与本地 Linux 产物逐字一致。源码包 SHA256 05f9c00c39941fce25a61e75a2d4e9b140333e0c9059a66f3162ebc7bedf58d4；二进制 SHA256 0ff0248c22f9184c72c92f0eea2e672d83bfe681f3c09f36b35d2b1372c19f60。
- 备用 IP 入口增加游戏精确 WebSocket 路由和覆盖来源头，经 nginx -t 后平滑 reload；宁波只信任 156.225.18.250/32。其他站点、DNS 与证书未更改。管理 API 授权只读通过，备用公网入口不转发管理路由。
- 公网正式页三图建房/房主开战/枪模/弹药显示/退出通过；WebKit 844×390 触屏尺寸强制 WebSocket 加入 RTC 对局，正确显示 2 真人 / 8 人机。真实 CDN WebKit 三图训练也通过；为避开平台“请在 App 中使用”的手机浏览器弹窗，宿主采用桌面 Safari UA，未冒充 App 真机结果。
- 额外十个真实协议客户端：5 WebRTC + 5 WebSocket 同房，各 300 轮输入全确认，发送队列均归零；测试点 RTC RTT 37–48ms、WS RTT 97–112ms。缺少 UID 的连接明确拒绝。测试使用合成身份，不读写玩家云档，全部测试房间退出后已清理。
- 服务回退：/opt/golden-hour/backups/production-20261122-eff37bb。入口回退：备用机 /root/golden-hour-ingress-20261122。原应用、二进制、单元和证书指纹记录均保留。

正式入口：https://www.bilibili.com/toy/golden-hour/index.html 。旧页面需刷新一次以载入 UID 入场与新的联机模块。
