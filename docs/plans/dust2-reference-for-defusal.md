> 历史方案记录：本次合入使用 dust2/13 的项目自制近似地图，不包含 Valve 原版几何或贴图。当前实现以 [项目素材方案](dust2-project-materials.md) 和资产 LICENSE.txt 为准，下文原图导入方案未实施。

# Dust II 爆破地图参考调研

本文记录早期路线调研。当前制作依据见 [CS2 Dust II 原图复刻设计](dust2-replica.md)。

调研日期：2026-11-22
目标：为本项目原创爆破地图提取可验证的空间与交战原则，不复用 Dust II 的几何布局。

## 参考范围

路线标注依据是一个公开的 CS:GO Dust II 俯视交互图。仓库源码给出 CT、T 出生区，Long、Pit、Short、Zig、X-Box、Suicide、Upper/Lower Tunnels、Window、Ninja 等区域的标注位置和多边形坐标。该文件发布于 2017 年，图底图托管在 Imgur，本次执行环境无法读取底图像素。因此以下内容用于路线拓扑分析，不把它当作当前 CS2 版本的精确测绘，也不从中推断米制距离和到点秒数。 [交互图项目](https://github.com/Nakilon/map-de_dust2) · [标注源码](https://raw.githubusercontent.com/Nakilon/map-de_dust2/master/index.html)

## 空间结构

Dust II 的进攻不是三条互不相干的平行走廊。T 出生区向外分成 Long、Mid 与 Upper Tunnels 三组路线。Mid 进一步连到 Short/Catwalk 和 CT Mid 一侧，使队伍能争夺中路后转 A，也能用中路压力牵制防守轮转。Upper Tunnels 把进攻导向 B。防守方从 CT 一侧通过中路和出生区周边在两包点之间轮转。

```mermaid
flowchart LR
  T[T 出生区] --> L[Long Doors]
  L --> LA[Long]
  LA --> A[A 包点]
  T --> M[Mid / Suicide]
  M --> S[Short / Catwalk]
  S --> A
  M --> CM[CT Mid]
  CM --> CT[CT 出生区]
  CT --> A
  CT --> B[B 包点]
  T --> UT[Upper Tunnels]
  UT --> B
```

| 路线组 | 进攻选择 | 空间作用 |
| --- | --- | --- |
| Long → A | 走外侧长路线，需通过 Long Doors 并处理 Pit、平台与包点的视线 | 提供较远距离的对枪和明确的推进承诺，防守能以枪线和投掷物延缓 |
| Mid → Short → A | 争夺中路后上 Short，或先施压再转点 | 让中路控制具有跨点价值；A 的到达方向不只来自 Long |
| Upper Tunnels → B | 通过弯折的室内通道进入较紧凑的包点 | 与 Long 的开放枪线形成不同战斗节奏，进攻队需要处理出口和近距离角落 |
| CT Mid 与包点连接 | 防守在 A、B 和中路间换位 | 轮转路线会经过可能暴露的位置，离开原位也意味着放弃部分信息和空间 |

这些路线事实来自标注图上的区域与连接关系。关于“长距离”“较紧凑”和防守轮转代价的描述是据路线形态作出的玩法解释，不是游戏内实测数值。

Valve 的 CS:GO 重制说明提供了具体场景案例。B 隧道引入自然光，减少暗角。B 的车辆挪位并加宽窗口，改善掩体周边的移动。A 移除了包点背墙的暗门洞和影响探身的落水管。电线杆等轮廓保留在可玩区域外。北线变电站用这些案例校对角色可读性、门口通行和外景资产布置。 [Valve Dust II 重制说明](https://www.counter-strike.net/dust2/)

## 对原创地图有用的原则

1. **路线要互相咬合。** 至少一条中部路线应同时影响两个包点的进攻和防守信息。这样中路控制才是可争夺的资源，而不是从出生区通往单一包点的过道。
2. **两包点需要不同的攻防问题。** 一个点可以围绕开放视线、远距离投掷物和分阶段推进组织；另一个点可以更紧凑，围绕入口控制、近距离交叉火力和回防入口组织。不能只把同一种场地镜像两遍。
3. **交叉路线也要有代价。** 转点路线应经过可被观察或争夺的区域。若侧路完全安全且无信息损失，防守会失去判断意义；若转点必须穿过唯一窄门，假打和回防又会变成硬性惩罚。
4. **入口的战斗形态要有区别。** 长入口、中路穿越、短距离通道可以分别承担对枪、烟雾封锁和近点清角。路线差异必须来自几何和视线，而不是地面上画不同颜色的线。
5. **命名应对应可读地标。** Dust II 的 Long、Pit、X-Box、Window、Tunnels 等称呼把抽象路线分解为玩家能快速报点的空间节点。原创地图应让关键转角、掩体、窗洞和高低差各自容易辨认。

这些原则用于验证原创地图，不要求照搬 Dust II 的 T 出生区、A/B 点方位、Long/Short/Tunnels 命名或建筑造型。

## 放到本项目中的约束

项目已把地图和模式分开。地图包保存场景、碰撞、导航、阵营出生点和命名锚点；`ModeRuntime` 支持模式校验、每 tick 更新、命令处理、结束判断及状态快照。文档列出的 `site-a`、`site-b` 锚点可用于筛选适配爆破模式的地图。 [地图与模式接口](../maps-and-modes.md)

当前 `gameplay.json` 的锚点是坐标点，足以标记出生候选和包点中心，但没有多边形或体积区域表达“允许安放炸弹的地面范围”。正式烘焙爆破地图前，需要给 A/B 安放区定义可校验边界，并检查区内可站立、无遮挡交互、无穿墙安放，且攻防双方都能经有效路径到达。包点范围不能只用一个中心点替代。

地图白盒首轮应先验证阵营出生路线、关键交战口的视线、到 A/B 的路程差、两条包点轮转路径、安放区边界和拆弹站位。几何通过后再做场景资产；每次改墙、门、窗和掩体都要重新核对碰撞、子弹遮挡和导航。

## 来源

- [Nakilon/map-de_dust2](https://github.com/Nakilon/map-de_dust2)：仓库说明其为 CS:GO `de_dust2` 交互图，仓库时间为 2017 年。
- [index.html 标注源码](https://raw.githubusercontent.com/Nakilon/map-de_dust2/master/index.html)：本次直接检查了区域名和多边形坐标。
- [Valve Counter-Strike 2 官网](https://www.counter-strike.net/cs2)：用于确认当前产品语境为 CS2；该页面没有提供 Dust II 平面图或精确地图资料。
- [Valve Dust II 重制说明](https://www.counter-strike.net/dust2/)：CS:GO 版本的设计目标和 A、B、中路局部改造图。
- [本项目地图与模式说明](../maps-and-modes.md)：核对地图包、锚点和 `ModeRuntime` 的实现边界。
