# 独立训练阶段交接 · 2026-12-30

## 当前可用

启动项目服务，访问 `/training.html?map=favela&quality=high` 或从地图漫游页进入。默认首页和联机仍沿用原入口。独立页支持目录内标有 tdm 的 glTF 地图，使用 Go WASM Worker 驱动 5v5。支持 KR-7、开镜、射击、换弹、手雷、近战、重生、暂停和退出。训练成绩只在本局显示。

- `client/training.js` 管理页面和对局生命周期，`training-scene.js` 组织场景，`render-surface.js` 与漫游页共享 WebGL 上下文创建逻辑。
- `standalone-match.js` 负责预测、输入、快照和权威事件。原入口和独立入口共用 `solo-connection.js`。手雷飞行与玻璃状态也复用同一份逻辑。
- `actor-view.js`、`view-arms.js`、`weapon-view.js` 使用仓库模型、骨骼和握持数据。第一与第三人称共用步枪几何，远处步枪使用简化模型。启动包仍整包下载，仅解码手臂相关内容。

## 已验收

- Chromium 实测 Killhouse 低档十人开局、移动、瞄准、射击、换弹、投雷爆炸、暂停恢复和退出。Favela 高档已进入对局并查看腰射和开镜。模拟层另测 Killhouse、Rust、Crash、Favela，四图均收到手雷轨迹和库存扣减。
- Go 全套测试、make check、常规及运动场内容校验、地图预算通过。Node 首轮打包测试有变量重名，修正后 Toy 七项单独重跑通过。后续局部修复有专项测试，最终合并版全量回归仍待执行。

## 下一步

1. 在最终提交上重跑 `npm test`。按 [QA 环境说明](../tools/qa-local/README.md) 启动 18095 端口的 Go 服务，执行以下命令。优先验证触屏、完整结算再开一局、切换地图、失焦和 WebGL 上下文恢复。复测航站楼及核弹镇的玻璃破坏和通行。
2. 补齐其他武器、配件及其动作。当前本地固定 KR-7，远端统一显示卡宾枪。按真实武器 ID 分配模型后再开放换枪。完善独立 HUD、空间音效、触控布局和战绩同步。
3. 继续迁移大厅、酒店、其他模式和联机。正式版仍依赖旧包，在对齐前保留原入口。
4. 桌面和移动真机测同机位帧时间、显存、首载及画面对照。云端 SwiftShader 无法证明真机 FPS 提升。评估分离手臂下载，避免重复打包贴图。

```sh
node tools/qa-local/standalone.mjs --map=killhouse --quality=low
node tools/qa-local/standalone.mjs --map=favela --touch
node tools/qa-local/training.mjs --map=favela
node tools/qa-local/renderer.mjs --scope=viewer
```
