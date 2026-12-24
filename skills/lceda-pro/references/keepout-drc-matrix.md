# 禁布区（Keepout）与嘉立创官方 DRC Prohibited Region 对照表

本表说明 v5.9 在 **求解器（`pcb_route_solve.js`）**、**手写路由/耦合/河道校验（`scripts/lib/route_geom.js`）**、**落盘前门禁（`pcb_route.js` dryRun）** 三处统一的禁布多边形避让口径（均共用 `scripts/lib/route_drc.js` 的 `normalizeKeepout` / `checkSegmentKeepouts` / `checkViaKeepouts`），并与嘉立创 EDA 官方 DRC `Prohibited Region` 规则做差异对照。

> **证据声明**：本工具链内部三处的一致性已通过离线单元测试验证；**嘉立创 EDA 官方 DRC 对 Prohibited Region 的全部实机边界行为均标 `UNMEASURED`**，不得宣称已与官方 DRC 完全对齐，实机以 `run_drc(target:"pcb")` 为最终裁决。

---

## 1. 本 Skill 内部三处统一口径

| 维度 | `pcb_route_solve.js`（求解器） | `route_geom.js`（手写/耦合/河道） | `pcb_route.js`（dryRun 门禁） |
|---|---|---|---|
| **共享几何核心** | `route_drc.js` (`normalizeKeepouts` / `pointToPolygonDist`) | `route_drc.js` (`checkSegmentKeepouts` / `checkViaKeepouts`) | `route_drc.js` (`checkSegmentKeepouts` / `checkViaKeepouts`) |
| **支持形状** | 矩形 (`minX/maxX/minY/maxY`, `x1/x2/y1/y2`) + 任意多边形 (`points`/`polygon`/`source`) | 同左 | 同左（同时读 `eda.pcb_PrimitiveProhibitedRegion.getAll()` 与 `args.keepouts`） |
| **层过滤** | `layers[]` / `layer`（未指定则全铜层） | 同左 | 同左 |
| **`ruleTypes` 映射** | `5` 禁走线、`5/6` 禁过孔、`7` 禁铺铜（未指定全禁） | 同左 | 同左 |
| **默认避让净距** | 铜边到禁布多边形边界 ≥ `clearanceMil`（禁布自带 `clearanceMil` 时优先） | 同左 | 同左（`args.keepoutClearanceMil` 可显式覆盖为 `0` 对齐边界侵入判据）；侵入（`gap ≤ 0.05mil`）报 `short`，间距不足报 `clearance` |

---

## 2. 本 Skill 口径 vs 嘉立创官方 DRC Prohibited Region 差异对照

| 检查项 | 本 Skill 统一口径（离线已测） | 嘉立创官方 DRC `Prohibited Region` | 状态 |
|---|---|---|---|
| **边界净距定义** | 默认要求铜边距禁布多边形外沿 ≥ `clearanceMil`（更保守）；可显式设 `keepoutClearanceMil: 0` 只拦侵入 | 实机历史现象观察为 `clearance=0`（仅当铜实际压入/接触禁布多边形边界时报错），具体版本差异未全量实测 | **UNMEASURED** |
| **`pcb_pour(action:"keepout")` `ruleTypes:[5,7]` 生效范围** | `5` 拦截走线与过孔、`7` 拦截铺铜/填充 | 官方 `ruleTypes` 枚举（5=禁布线、6=禁过孔、7=禁铺铜等）在不同客户端版本下的精确组合行为 | **UNMEASURED** |
| **多边形带圆弧边（ARC）** | 当前按顶点折线多边形求精确点/段距离 | 官方 `ProhibitedRegion` 含弧边多边形的真实离散/解析碰撞判据 | **UNMEASURED** |
| **通孔焊盘/过孔跨层禁布** | 过孔默认视为全层通孔，任一层命中 `ruleTypes` 即避让 | 官方对仅单层禁布区拦截通孔过孔 vs 盲埋孔的实机判定 | **UNMEASURED** |
| **器件焊盘豁免（`excludePads`）** | `pcb_pour` 建禁布时按 `excludePads` 避开自身焊盘生成多边形 | 官方 DRC 对器件自身焊盘落入周边禁布区是否触发误报 | **UNMEASURED** |
| **最终签核权威** | dryRun 通过仅证明符合本 Skill 统一避让口径 | **必须以真实客户端 `run_drc(target:"pcb")` 为最终放行门禁** | **UNMEASURED** |
