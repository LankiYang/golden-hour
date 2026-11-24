# Dust II · 项目素材重建

当前目录版本为 **v13**，接续 v12 的高低差重建。路线由 `tools/map-source/dust2-layout.mjs` 中 30 个手工区域描述，场景、材质、碰撞、导航、出生位和包区均由本项目烘焙。

高度比例参考 [StarKnightt/counter-strike-in-browser](https://github.com/StarKnightt/counter-strike-in-browser) 的 `tools/build_map.py`。该项目提供 Blender 生成的 A 区模型，项目代码采用 MIT 许可；它仅覆盖 A 区，不能作为完整 Dust II 的精确测量模型。本项目仅参考标高关系：A 点 0 米、A 小道 / Catwalk +2.5 米、Pit −2.4 米、CT 区 −3.5 米，下层隧道设为 −1.5 米。原项目贴图等资产另有各自许可。

连续地表网格表现坡度，移动碰撞以 1 米网格的台阶近似坡面，最大上行台阶受生产移动逻辑的 0.42 米限制。当前是自制的 Dust II 风格路线与高度近似，并未完成全图原版尺度、枪线和坡度的逐点对照。

v13 在所有墙体与掩体生成后，用实际角色碰撞验证导航：移除 69 个被掩体占据的节点、233 条穿墙连线和 1 条超过上台阶限制的上行连线，保留 6,568 个导航节点。全部出生位仍可到达 A/B 点。新增回归检查覆盖每个节点和连线的净空，以及 Catwalk、A 小道、Pit 至 A 坡、CT 中路、CT 至 A、下层隧道的双向步行。

`world.json` 保存服务端与客户端共用的碰撞和导航；`gameplay.json` 保存自制出生位、A/B 锚点和安放体积。场景、清单、碰撞与目录必须作为同一版本生成并重新编译服务器；已发布为不可变缓存的版本号不可重复改写。

重新生成：

```sh
npm run bake-dust2
npm run check-maps
node --test tools/dust2-elevation.test.mjs
```

本地验证入口：

```sh
go run ./cmd/server -dust2-preview -require-uid=false \
  -addr 127.0.0.1:8653 -http-addr 127.0.0.1:8281 -rtc-addr 127.0.0.1:8654 \
  -public-url https://127.0.0.1:8653 -origins http://127.0.0.1:8281
```

试玩入口：<http://127.0.0.1:8281/?pvp&v=13>。URL 参数便于辨识预览；实际地图版本以服务端目录为准。
