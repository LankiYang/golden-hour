# 本地整合实测

这些工具启动真实 Go 游戏和 Chromium 客户端，测试房间、地图、武器和存档兼容。所有服务仅监听 `127.0.0.1`。浏览器内注入合成身份和隔离的 Toy 云接口，**不代表真实 B站授权、真实云存储或公网链路验收**，也不修改线上数据。生产构建不包含此目录；不要将测试控制端口映射到公网。

## 准备

在仓库根目录使用 Go、Node.js，并安装项目依赖与测试浏览器。Playwright 仅供本地验收，不写入游戏生产依赖：

```sh
npm ci
mkdir -p .local/integration
npm install --prefix .local/qa --no-save playwright
.local/qa/node_modules/.bin/playwright install chromium
export GH_PLAYWRIGHT_MODULE="$PWD/.local/qa/node_modules/playwright/index.mjs"
```

已有 Playwright 时也可将 `GH_PLAYWRIGHT_MODULE` 指向其 `index.mjs`。已有 Chrome 时可选设置 `GH_CHROME_PATH`，例如 macOS 的 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`；否则使用 Playwright 安装的 Chromium。

## 运行

先在一个终端启动测试服：

```sh
go run ./tools/qa-local
```

HTTP 为 `127.0.0.1:18095`，控制接口为 `18096`，WebTransport 为 UDP/TCP `18468`，WebRTC 为 UDP `18469`。证书由项目本地工具生成在被忽略的 `.local` 目录。控制接口能调整本地房间状态，仅用于缩短回合、固定射击目标；它不属于生产服务器。

再在另一个终端**依次**执行（同时运行会争抢浏览器前台，影响输入与自动暂停）：

```sh
node tools/qa-local/shots.mjs
node tools/qa-local/flows.mjs
node tools/qa-local/weapons.mjs
node tools/qa-local/layouts.mjs
```

每个脚本失败均以非零状态退出。JSON 报告和截图在 `.local/integration/`，不提交 Git。按 Ctrl+C 停止本地测试服。

| 脚本 | 验证内容 |
|---|---|
| `shots.mjs` | 同房 WebTransport 与 WebRTC；主动丢弃部分快照并延迟部分开火发送；20 发对应 20 个权威伤害；换弹、重连后首枪确认 |
| `flows.mjs` | 五地图正确过滤模式，三张 TDM 房主开战、非房主拒绝与模型渲染；两张爆破中途加入、下一回合入场、键盘重绑安放/取消、触屏拆除、最终只结算一次 |
| `weapons.mjs` | 新账号配件锁、RPK 原厂 40 发及真实模型、9 击杀含 3 爆头解锁、模拟云同步刷新、75 发弹鼓联机扣至 74、旧档 XP/战绩/配件权益迁移 |
| `layouts.mjs` | 首页、大厅、房间、训练、设置、键鼠/触屏/手柄切换、触屏布局编辑、枪匠、排行榜、解锁、暂停与结算；320×480 至 1920×1080 共九尺寸 |

布局脚本主要检查按钮在视口内可触及、遮挡、结算页重建和键盘标签切换；小屏的较长设置内容允许在面板内滚动，并非所有设置同屏铺开。可用 `SINGLE_SIZE=390x844 node tools/qa-local/layouts.mjs` 单独复测尺寸；`ENGINE=webkit` 是可选 WebKit 布局回归，需另装对应浏览器，不等于 Safari 真机验收。

## 自动回归与资源校验

```sh
npm test
go test ./...
go vet ./...
go test -race ./internal/game ./internal/transport
python3 -m unittest discover -s ops -p 'test_*.py'
npm run check-maps
go test ./internal/game -run '^$' -bench 'BenchmarkMapWork/(sublevel-07-defusal|dust2)/RoomTick' -benchtime=5000x -benchmem
```

基准是本机固定 tick 的人工负载，不能用来承诺生产容量。真实 Toy 容器授权与多设备云并发、移动真机 GPU/内存、10 真人公网拥堵和 VPN/NAT 仍需对应环境验收。完整本次结果见 [整合记录](../../docs/releases/2026-11-24-local-integration.md)。
