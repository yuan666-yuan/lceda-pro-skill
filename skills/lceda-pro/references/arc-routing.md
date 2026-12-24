# 圆弧走线（Arc Routing / 圆角转弯）规范与 API 支持状态

## 1. 启用方式与默认行为

- **默认关闭（`arcRouting: false`）**：不开启时求解器与落盘器 100% 输出传统 45° 折线，与 5.8.1 逐段一致，零行为改变。
- **两种显式启用路径**：
  1. 全批开启：`options.arcRouting: true`（可选 `options.arcRadiusMil`，默认 `20mil`）。
  2. 按网类开启：`options.arcNetClasses: ["highSpeed", "diffPair"]`（仅对高速/差分等指定网类启用圆弧转弯，其余普通信号保持 45°）。

## 2. 几何校验、间距口径与自动回退 45°

1. **几何相切约束**：每个拐点处圆弧切点退距 `t = R * tan(θ/2)` 严格限制在相邻直段长度的 `45%` 以内（`R >= 2mil`），保证相切、圆心到两切点等距且两相邻转弯切点不重叠。
2. **间距与 DRC 口径**：
   - 圆弧按 ≤ 1.5mil 弦长精细离散后，复用统一 `route_geom.segmentViolations` + `route_drc.checkSegmentKeepouts` 校验异网焊盘、走线、过孔、多边形禁布区与板框边距。
   - `pcb_route.js` 的 `dryRun` 对携带 `primitives[]`（含 `type: "arc"`）的路由同样按弦段离散进入异网间距与禁布门禁；`pcb_review.js` 已原生读取 `pcb_PrimitiveArc` 并离散化检查间距/短路。
3. **自动退回 45° 与留痕**：
   - 若请求半径间距违规，依次尝试缩半径（`0.6R`、`0.35R`）；仍违规或直段过短则**自动退回原 45° 折角**并记录在 `arcReport.fallbacks[]`（含 `net`、`routeIndex`、`bendIndex`、`reason`、`revertedTo: "45deg"`）。
   - 若圆弧拼接后整线连通性或直段间距复查不通过，整线退回 `fallbackPoints` 原 45° 折线，**严禁带病落盘**。

## 3. 嘉立创 EDA API 与 Gerber 导出支持状态

| 项目 | 查证事实 | 状态 |
|---|---|---|
| **SDK API 签名** | 嘉立创 EDA 专业版 SDK（`references/quick-ref/pcb-primitives.md`）声明 `eda.pcb_PrimitiveArc.create(net, layer, startX, startY, endX, endY, arcAngle, lineWidth?, interactiveMode?, primitiveLock?)` 与 `getAll()` / `modify()` / `delete()` | SDK 文档已核对；**实机调用 `create()` 为 UNMEASURED** |
| **`arcAngle` 正负号方向约定** | 本模块内部采用标准数学约定（逆时针 CCW 为正、顺时针 CW 为负）；嘉立创桌面客户端不同版本下 `pcb_PrimitiveArc.create` 的 `arcAngle` 符号与端点顺逆时针映射尚未在实机验证 | **UNMEASURED** |
| **客户端无 `pcb_PrimitiveArc.create` 时的降级** | `pcb_route.js` 写盘前检测 `eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.create === 'function'`；不可用时自动退回该路由的 45° `fallbackPoints` 并通过 `pcb_PrimitiveLine.create` 落盘，同时输出明确 warning | 离线 mock 已测；实机 **UNMEASURED** |
| **Gerber 导出兼容性** | 标准 Gerber RS-274X 支持 `G02`/`G03` 圆弧插补（或由客户端导出时按圆弧/高密多段线输出）；嘉立创 EDA 专业版将 `pcb_PrimitiveArc` 导出为 Gerber 后的实际图元形式与板厂 CAM 验收表现 | **UNMEASURED**（投板前须用 Gerber 查看器核对圆弧连接处） |
