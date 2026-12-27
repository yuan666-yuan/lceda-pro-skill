# lceda-pro v5.9.3 变更记录（实机精修与河道工具化版）

> **定位**：全部改动均源自 `STM32CoreBoard`（64 器件 / 64 网络 / 2 层，嘉立创 EDA 专业版 v4.1.140 官方 DRC 0 错误）完整实机布线与制造导出过程中暴露出的真实缺陷与体验痛点。**零触碰已验证有效的 v5.9.2 求解器核心参数，零新增不稳定启发式，纯修复 + 防呆 + 工程化封装。**
> **硬红线不变**：零第三方 npm 依赖；绝不调用或触发 `autoLayout` / `autoRouting` / `startAutoRouting` / `ULTRA_FAST`；不做 GUI 点击。

---

## 一、实机硬 Bug 修复

1. **`scripts/js/pcb_pour.js`：2 脚电感/晶振内本体禁布几何修复 + 按层焊盘过滤**
   - **原问题**：`keepoutBoxFor()` 用包含丝印的 `getPrimitivesBBox()` 比较焊盘到四边距离，导致横放 2 脚电感（`L1`/`L2`）被错判为上下侧焊盘而在器件上下画出 5.6mil 细长禁布条、竖放插件晶振（`X1`）贴偏到侧边；同时背面层无 SMD 焊盘却仍按顶层焊盘裁切。
   - **修复**：
     - 2 脚器件直接按两焊盘中心连线主轴（`|dx| >= |dy|` 判左右，否则判上下）精确取两焊盘内侧夹缝，垂直轴采用对称包络裁剪自动剥离偏置丝印；
     - 3+ 脚器件改用焊盘联合包络归一化判边；
     - 按目标层过滤本层真实存在的焊盘：顶层 SMD 器件安装层严格避开焊盘（只扣内本体），背面无本器件焊盘层直接覆盖对称器件本体正下方（不外扩）。

2. **`scripts/js/export_bom.js`：PCB 页 BOM 导出可靠性与空表防呆**
   - **原问题**：焦点停在 PCB 页时 `source:"schematic"` 调用 `getBomFile()` 直接返回 `null`（不抛异常）导致未触发激活重试；`source:"pcb"` 硬编码了原理图专有的 `Convert to PCB=yes` 过滤，在 Pro v4.1.140 上把全部 64 个器件滤成 0 行空表且假报 `ok:true`。
   - **修复**：
     - 首次返回 `null`/`undefined` 时同样触发 `ensureOpen()` 激活目标文档并重试一次；
     - `source:"pcb"` 默认去掉 `Convert to PCB` 过滤并传入完整分组列（`No. / Quantity / Designator / Footprint / Value / Comment / Device / LCSC Part / Supplier / Manufacturer / Manufacturer Part`）；`source:"schematic"` 保持原有默认过滤以兼容既有测试；
     - 新增非零字节检查与 CSV 数据行数检查，空表直接返回 `EMPTY_BOM` / `EXPORT_FAILED`。

---

## 二、布线防呆、省孔正交铁律与河道工具化

3. **同网冗余平行环路 / 重叠线段硬拦截（`scripts/js/pcb_route.js` + `scripts/lib/route_river_kit.js`）**
   - 捕获实机中曾出现过的同网双路径闭合环路（如 `JTDO` 平行四边形）与共线重叠段：在 `verifyBatchGeometry()` 与 `pcb_route` `dryRun`/apply 均强制拦截信号网闭合环路（`SAME_NET_LOOP_VIOLATION`），地网豁免，电源网仅警告（除非显式 `forbidPowerLoop:true`）。

4. **正式注册声明式离线河道工具 `scripts/js/pcb_river_route.js`（第 33 个工具）**
   - 将 `scripts/lib/route_river_kit.js` 封装为标准化零依赖 CLI/模块工具，直接消费 `pcb_inspect` / `pcb_route_plan` JSON 快照，支持 `"U2.41" -> "J1.5"` 焊盘引用自动解析真实坐标（校验焊盘存在性与网名匹配，杜绝临场手写胶水脚本的坐标笔误/弹错路径），一站式执行 `buildParallelRiver` + `solveIsolatedGndPads` + 0.01mil 连续几何校验 + 同网环路检测 + 邻层正交检查 + 起终点连通锚定校验（`verifyRouteEndpoints`），直接输出 `pcb_route` 候选 JSON。

5. **固化「过孔能省则省，没办法换层则邻层正交」准则（适配 2/4/6 层）**
   - 写入 `SKILL.md`、`rules/design-profile.json`、`rules/design-profile-4layer.json`；
   - 在 `route_river_kit.js`（`checkCrossLayerOrthogonality`）、`pcb_route.js`（`quality.crossLayerParallel`）与 `pcb_review.js`（`routeNeatness` `subType: "crossLayerParallel"`）中对邻近信号层长距离同向平行重叠（≥120mil、横向距 ≤10mil、夹角 ≤15°）自动发出警告。

---

## 三、审板精准度打磨与跨平台打包

6. **`scripts/js/pcb_review.js` 消除两处实机误报**
   - `traceWidth`：升级密脚颈缩识别为**连通窄段链**（支持 0.5mm QFP 引脚经短折线进过孔的 2+ 段颈缩，总长 ≤60mil 降级为 `warning/neckDown`；长距离窄电源主干仍严格报 `error`）。
   - `keepout`：对配置了 `innerBodyOnly:true` 的电感/晶振，优先按画布上真实的 `KEEPOUT_<des>_*` 禁布区核对（无显式区域时按对称内本体 0 外扩核对），消除器件外侧 12mil 合法走线被 `+15mil` 放宽框误报为 `error` 的问题；天线等非内本体禁布维持原严格外扩口径不变。

7. **发布打包规范化**
   - 规范发布 `.zip` 全部使用 POSIX 正斜杠 `/` 路径分隔符，兼容 Windows / Linux / macOS 解压。
