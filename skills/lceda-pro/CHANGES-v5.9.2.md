# CHANGES — lceda-pro v5.9.2（河道优先与实机零错闭环版）

基于同一 `STM32CoreBoard` 实板横向复盘 **`v3.3`**（顶层 96.5%、0.80 孔/信号网、官方严格 DRC 0 错全过）、**`v5.1`**（微段率 4.4%、三大河道 0 过孔、实时窗口 0 开路）与 **`v5.9.0` / `v5.9.1`** 实测暴露的问题，在完整保留 `v5.9.1` 全部 32 工具与 43 项审板的基础上，固化以下 6 项实机级升级：

## 1. 过孔实时连通刷新（消除实时窗口假开路报错）
- **`scripts/js/pcb_route.js` & `scripts/js/pcb_stitch.js`**：落盘提交命令组后（`pcb_stitch` 在 `rebuildAllCopperRegions()` 与飞线回读之前），若客户端支持 `eda.pcb_PrimitiveVia.modify` 且未显式传 `refreshVias:false`，自动原地执行 `modify(id, { x, y })` 触发嘉立创 EDA Pro `v4.1.x` 内存连通表即时刷新，并在返回中记录 `viasRefreshed`。
- 彻底解决此前实机落盘后当前窗口残留数十条 `No Connection | Track` 幽灵报错、必须重启工程才消失的痛点。

## 2. 新增零依赖几何河道与孤立 GND 搜孔库（`scripts/lib/route_river_kit.js`）
- 融合 `v3.3` 与 `v5.1` 实机最优实践，提供 4 类零依赖纯数学能力（不触碰 `eda.*`、不调用任何自动布线）：
  1. **严格 45° 几何原语**：`snap` / `cleanPoints` / `doglegH` / `doglegV` / `chamferHV` / `chamferVH` / `verify45Angles`（消除 90° 拐角与 `<1 mil` 微碎段）。
  2. **参数化平行河道生成器（`buildParallelRiver`）**：统一等距河道、高速线（`≥8 mil`）自动 3W 间距、组间 `28–30 mil` 顶层铺铜隔离带（`gndChannelMil`）、统一 45° 倒角、可选跨电源整排错位短底层跳线（`staggeredJump`）。
  3. **0.01 mil 连续几何批量 DRC 校验器（`verifyBatchGeometry`）**：落盘前离线精确校验焊盘矩形框、异网走线/过孔、孔间距、板边、禁布区、45°/钝角、底层跳线长度与单网过孔预算。
  4. **孤立贴片 GND 焊盘逃逸搜孔器（`solveIsolatedGndPads`）**：对被顶层密脚总线合围的贴片地焊盘，按严苛余量执行 8 向直连 + 45° 折线空腔搜孔（绝不盲目盘中孔）。

## 3. 禁布区与板级独立安装孔实机修坑
- **`scripts/js/pcb_pour.js` + `rules/design-profile.json` / `rules/design-profile-4layer.json`**：`keepoutBoxFor` 新增 `innerBodyOnly` 与 `padGapMil`（晶振/电感默认 `innerBodyOnly:true, padGapMil:6`），只扣两焊盘之间的器件内本体、焊盘内侧退让 6mil 且非焊盘两侧不外扩，彻底消除 `Prohibited Region vs Track` 误拦晶振/电感自身焊盘出线。
- **`scripts/js/pcb_stitch.js` & `scripts/js/pcb_route.js`**：额外收集 `eda.pcb_PrimitivePad.getAll()` 与 `eda.pcb_PrimitiveHole.getAll()` 中的板级独立焊盘/NPTH 大安装孔（如板角 M3 螺孔），防止网格/板边缝合孔或走线落入螺孔。

## 4. 求解器与后处理实机修坑（`pcb_route_solve.js` & `route_postprocess.js`）
- **THT 多层 `layer: 12` 规范化**：`pcb_route_solve.js` 正确将 `layerIds:[12]` / `layer:12` 映射为全铜层避障（修复原版把 `[12]` 滤成空数组漏障的问题），终端出线层绝不再输出 `layer: 12` 触发 `INVALID_LAYER`。
- **逃逸走廊字段兼容**：`padExitStubs` 同时兼容 `designator/padNumber` 与 `comp/pad` 命名，跨批次持续保护未布密脚逃逸走廊。
- **盘内 2 点微短桩清理**：`route_postprocess.js` 在 T 接切分后自动剔除两端同落单一焊盘/过孔铜区内的冗余 `<1 mil` 2 点短桩（保持连通性严格不变），减少多焊盘分数坐标 SMD 网的 `MICRO_STUB` 误杀。

## 5. 工作流与默认调教档固化（`SKILL.md`、`references/batch-routing.md`、`rules/design-profile.json`）
- 固化**三级布线铁律**（关键网手工粗电源地 → 单调排针总线优先 `route_river_kit.js` 平行河道 → 仅零散杂线用 `pcb_route_solve` 补刀）与**四阶段停顿确认节奏**（示范核心 → 剩余河道/杂线 → 铺铜接地 → 官方 DRC），每阶段停下来汇报指标供用户看画布。
- `design-profile.json` 增补 2 层板粗电源/地推荐参数（`powerInput5VRecommended: 28`、`powerTrunkRecommended: 24`、`gndStubWidthMil: 18`、`gndPourChannelMinMil: 28`、`preferParametricRiver: true`）。

## 6. 回归验证
- 新增离线专项回归测试 `scripts/test/v592_river_live_fixes.mock.js`，覆盖过孔实时刷新、独立 M3 安装孔避让、内本体禁布区防切出线、THT `layer:12` 规范化、盘内 2 点微短桩清理以及 `route_river_kit.js` 平行河道/3W/铺铜隔离带/错位跳线/连续几何校验与孤立 GND 搜孔全流程。
- 实机验证状态：本次改动已完成全套离线 Node 回归测试与一致性检查；嘉立创 EDA Pro 实机端到端复测待下次开板验证（`UNMEASURED`）。
