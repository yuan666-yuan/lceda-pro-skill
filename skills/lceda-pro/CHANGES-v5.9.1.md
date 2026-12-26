# lceda-pro v5.9.1 变更与验收记录（STM32 密脚与布线工整度改良版）

- **基线版本**：`5.9.0`（32 个零依赖 Node 工具 + 45 个可选 Python 离线辅助脚本、43 项审板）
- **目标版本**：`5.9.1`（工具数 / Python 脚本数 / 审板项数不变；零新增依赖；不调用官方自动布局/自动布线）

> **证据纪律声明**：本次所有 benchmark 与回归数字均为**离线 Node / 合成板实测口径**；涉及真实嘉立创 EDA 客户端画布落盘与官方 DRC 的表现仍标 `UNMEASURED`，待实机复验。

---

## 一、改良项（针对 v5.9.0 在 STM32 实测不如 v5.1 的根因逐项修复）

1. **修复 2 层板 `multiStrategy` 顶/底层惩罚倒置 Bug（消除满屏打孔钻底层）**
   - 修改 [scripts/js/pcb_route_solve.js](scripts/js/pcb_route_solve.js)：2 层板 `layerFactor` 固定以 `primaryLayer`（默认 Layer 1）为主层、底层始终保持 `bottomCostFactor`（1.6×）护地惩罚，不再随 `reverse-layer-heuristic` 反转 `layers=[2,1]` 而把底层当主层；`solveMultiStrategy` 策略选优代价同步纳入底层走线护地惩罚 `botLen * (bottomFactor - 1)`。
   - **实测效果**：`dense-qfp-v58` 底层占比从 **74.7% → 19.8%**、过孔 **84 → 60**；`dense-realistic-v58` 底层占比从 **78.9% → 22.4%**、过孔 **86 → 56**，同时保持 `50/52` 布通与 **0 违规**。

2. **补全 0.5mm 密脚平行微错位（`MICRO_STUB`）三级几何吸收**
   - 修改 [scripts/lib/route_postprocess.js](scripts/lib/route_postprocess.js)：在 `snapMicroStubs` 新增策略 M3a（相邻转折段平移对齐拉直）、M3b（微错位紧邻未锁定焊盘时直线安全入盘，减少 2 个多余拐弯）与 M3c（锁定端点展宽为规范 `≥1.5mil` 45° S-jog）。
   - **实测效果**：在不放宽 `<1.0mil` 零容忍门禁的前提下，STM32 LQFP48（0.5mm = 19.685mil 脚距）模拟板 `MICRO_STUB` 误杀从 **5 条 → 0 条**。

3. **未布密脚逃逸走廊软保护 + 错排扇出过孔禁入 + 逃逸段精确连续几何避障**
   - 修改 [scripts/js/pcb_route_solve.js](scripts/js/pcb_route_solve.js)：
     - 预解析 `pad → padExit` 走廊，对尚未布通的异网密脚施加软避让惩罚（`escapeCorridorPenaltyMil=500`，半径 `clearance + widthMil + traceSafety`）并在 `viaUnsafe` 标记相邻未布脚的过孔禁入区（`clearance + viaDiameter/2 + width/2 + 0.25`），防止先布网贴着邻脚打孔或拦腰切断扇出，形成错排平行扇出；
     - `pad → padExit` 逃逸检验改用连续几何距离（`routeGeom.segmentViolations`），消除 0.5mm 脚距在 5mil 粗网格采样与斜段 `traceSafety` 下的量化误杀，同时严格拦截真碰撞；
     - 非 legacy 模式下默认 `ripUpRounds` 从 6 提升至 8（`negotiation:false` 保持 6 与 v5.6 逐字节兼容）。
   - **实测效果**：STM32 LQFP48 2 层模拟板布通率从 **13/24 (54.2%) → 19/24 (79.2%)**，`escapeFailed` **3 → 0**、`MICRO_STUB` **5 → 0**、底层占比 **13.9%**、`viaClearance` 违规 **0**。

4. **回调布局紧凑度权重 + 默认 Profile 锁定 IC 不乱转**
   - 修改 [scripts/js/pcb_place.js](scripts/js/pcb_place.js)：`compactnessMil` 默认由 `0.15` 回调至 `0.06`（`connector-bus` HPWL `7606.28 → 7571.40`、最大拥塞 `0.46 → 0.446`，Stage 5 全部 13 项测试通过）。
   - 修改 [rules/design-profile.json](rules/design-profile.json) 与 [rules/design-profile-4layer.json](rules/design-profile-4layer.json)：默认设 `placement.allowIcRotation: false` 与 `compactnessMil: 0.06`（需要自动旋转 IC 时显式传 `allowIcRotation: true`）。

5. **主提示词与分批布线文档回归“工整平行河道”导向**
   - 修改 [SKILL.md](SKILL.md)（严格 `≤ 14 KB`）与 [references/batch-routing.md](references/batch-routing.md)：强化 2 层顶层主导、底层短跳线护地、按引脚物理顺位每批 5–12 网分批布线，纠偏整板 `autoBatch` 一锅端倾向，保留三档降级顺序纪律。

---

## 二、5.9.0 vs 5.9.1 离线基准对照（合成口径）

| 合成板 | 5.9.0 布通 / 过孔 / 底层占比 / 违规 | 5.9.1 布通 / 过孔 / 底层占比 / 违规 |
|---|---|---|
| `STM32-LQFP48-2L`（0.5mm 24 网） | 13/24 · 18 孔 · 13.3% · 0 违规（5 `MICRO_STUB` + 3 `escapeFailed`） | **19/24** · 28 孔 · **13.9%** · **0 违规**（0 `MICRO_STUB`, 0 `escapeFailed`） |
| `STM32-LQFP48-4L`（0.5mm 24 网） | 14/24 · 16 孔 · 18.1% · 0 违规（3 `MICRO_STUB` + 4 `escapeFailed`） | **18/24** · 22 孔 · **14.6%** · **0 违规**（0 `MICRO_STUB`, 0 `escapeFailed`） |
| `dense-qfp-v58`（52 网） | 50/52 · 84 孔 · **74.7%** · 0 违规 | **50/52** · **60 孔** · **19.8%** · **0 违规** |
| `dense-realistic-v58`（276 焊盘/52 网） | 50/52 · 86 孔 · **78.9%** · 0 违规 | **50/52** · **56 孔** · **22.4%** · **0 违规** |
| `dense-mcu`（16 网） | 16/16 · 4 孔 · 9.3% · 0 违规 | **16/16** · **4 孔** · **9.3%** · **0 违规** |
