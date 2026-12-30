---
name: lceda-pro
author: yuan666-yuan
description: "嘉立创 EDA 自动化；零依赖 Node 39 工具 + 45 Python 辅助，43 项审板。禁官方自动布局/布线；关键网手工，单调总线走 pcb_river_route，杂线走求解器+dryRun确认。v6.0：事务护栏防丢数据+扇出/丝印/泪滴工具+多隔离域铺铜+v4.1.x全闭环。"
---

# 嘉立创 EDA 专业版自动化（官方 lceda-pro CLI · v6.0）

本 Skill 仅通过官方 `lceda-pro` CLI（`doctor / open / invoke / session / mode / doc / format`）与**零依赖 Node 脚本**操作原理图/PCB；**禁止**第三方桥接与 GUI 点击。主流程不依赖 Python；`scripts/*.py` 为可选离线辅助（缺 Python 优雅降级）。

> **硬性边界与强制约束**
> 1. **双模式边界**：**抄画**忠实原图与指定料，不确定项必问用户并过 `spec_draft_validate.js` 清零 `uncertain`；**自主设计**先确认架构/选型/成本（`references/component-cost.md`）再建图，禁编造料号。
> 2. **禁用官方自动布局/布线**：严禁 `autoLayout`/`autoRouting`/`startAutoRouting`/`ULTRA_FAST`。布局用 `pcb_place`；关键网手工；单调总线用 `pcb_river_route`（底层 `scripts/lib/route_river_kit.js`）；仅杂线用 `pcb_route_solve` 候选，须 `pcb_route dryRun:true` + 人工确认落线。
> 3. **规格从板读取**：用 `pcb_inspect`/`pcb_route_plan` 读板框/叠层；无板框先 `pcb_board_setup` dryRun。
> 4. **确认、备份、事务与冻结**：改板前先只读 `plan` 确认，`implement` 自动备份；写入工具内置 `command_group` 事务护栏（遇 `CONFLICT` 立即硬拦截，禁吞错续写）；禁擅改冻结器件/丝印/坐标，多地网严禁混缝。
> 5. **冲突裁决与收尾铁律**：用户指令 > 本 `SKILL.md` > 参考规范；密脚板布线中途禁开 `teardrops:true`，须清零飞线后统一跑 `pcb_teardrop`；落盘超时一律 `outcome:"unknown"`、`retryAllowed:false`，先只读回读。

---

## 1. 前置检查（开干前跑一次）

```powershell
# 环境/清单自检与实机接入检查
node scripts/js/skill_doctor.js --text
lceda-pro doctor
lceda-pro mode query
```

> doctor 判据：退出码 0、`ok`/`connected`/`versionMatch` 为 true 且 `resultChannel != false`。

| 前置条件 | 要求 | 不满足时 |
|---|---|---|
| 客户端版本 | 桌面版 ≥ v4.1.70（`addNetFlag` ≥ v4.1.83，`getStackup` ≥ v4.1.93） | 请用户升级 |
| 运行模式 | 原理图在线可用；**PCB 画布要求 `OFFLINE` / `HALF_OFFLINE`** | 切离线/半离线并重启 |
| 文件权限 | 开启「外部交互 / 文件导出」 | 客户端设置中开启 |

---

## 2. 统一任务路由（按需只读 1–3 个文件）

| 任务场景 | 优先工具 / 命令 | 按需阅读文档（不整包加载） |
|---|---|---|
| **环境自检 / CLI 排错** | `skill_doctor.js --text`（`--live --strict`）、`scripts/detect-easyeda-cli.ps1 -Text -Doctor` | `references/cli.md`、`references/errors.md`、`references/pitfalls.md` |
| **自主设计原理图 / 选型控本** | `sch_probe_parts` → 方案确认 → `sch_from_spec`（`-Headless`）→ `run_drc(sch)` | `references/pre-design-ledger.md`、`references/schematic-rules.md`、`references/component-cost.md`、`references/electrical-audit.md` |
| **看参考图抄画原理图** | `spec_draft_validate.js` → `sch_probe_parts` → `sch_from_spec`（`-Headless`） | `references/schematic-from-image.md`、`references/schematic-copy.md` |
| **端到端 PCB（布局→布线→铺铜→导出）** | `scripts/lceda-pcb-e2e.ps1`（`plan` / `implement`） | `references/batch-routing.md`、`references/tools-reference.md`、`references/layout.md` |
| **分批工整布线（河道优先 + A\* 兜底）** | `pcb_route_plan` → `pcb_fanout` → 单调总线 `pcb_river_route.js` → 杂线 `pcb_route_solve.js` → `pcb_route` | `references/batch-routing.md`、`references/routing-guidelines.md` |
| **工程计算（线宽/过孔/阻抗/间距/PDN）** | `node scripts/js/pcb_calc.js <cmd>`（`stackups` / `--stackup`） | `references/engineering-calc.md`、`references/stackup-2-6.md`、`references/jlc-stackup-impedance.md` |
| **离线走线门禁 / 弱接头残尾审计** | `pcb_route_gate.js` / `pcb_junction_audit.js` / `pcb_review` | `references/quality-gates.md`、`references/tools-reference.md` |
| **原理图审图 / 交付对账 / SHA-256** | `pcb_delivery_check.js <snap> --export-dir <dir> --write-manifest <file>` | `references/electrical-audit.md`、`references/manufacturing-signoff.md`、`references/power-modules.md`、`references/kelvin-sensing.md`、`references/dfm.md` |
| **开工分诊 / 续跑 / 跨会话状态** | 只读 `pcb_inspect`→`pcb_route_plan` 判阶段；已有原理图不重画 | `references/start-and-resume.md`、`references/verification-ladder.md`、`references/design-record.md` |
| **高速总线 / 差分对 / 时钟 / EMC / 多层** | `pcb_route_solve.js`（`busGroups`）+ `highspeed_check.js` / `pcb_review` | `references/multilayer-design-rules.md`、`references/memory.md`、`references/interfaces.md`、`references/emi-emc.md` |
| **外部桥接 / 实机回归 / 上电排查** | 外部导出回读（UNMEASURED）；`scripts/lceda-e2e-regression.ps1`；上电排查仅只读诊断 | `references/external-bridges.md`、`references/e2e-regression.md`、`references/bringup-troubleshooting.md`、`references/pcb-design-pitfalls.md` |
| **查 eda.* API / 源格式** | 查 `references/_quick-reference.md`；生僻项 `lceda-pro doc api/format --search <词>` | `references/_quick-reference.md`、`references/api.md`、`guide/cli-for-ai.md` |

---

## 3. 核心工程闭环与提速纪律

### 3.1 端到端 PCB 两阶段闭环

```text
【阶段一：只读规划】（默认不改器件、不画线）
  sync_to_pcb(可选) → pcb_inspect → pcb_place(dryRun:true) → pcb_route_plan
  ═══▶ [人工确认：电源/地线宽、关键网、禁布区] ═══▶

【阶段二：分阶段确认落盘】（自动备份，单会话复用；每阶段停下报指标看画布）
  ① 示范核心：pcb_rules → pcb_pour(keepout) → 多层板先 `pcb_fanout` 扇出电源/地 → 晶振+粗电源地+主河道 → 停下确认
  ② 河道与杂线：单调总线 `pcb_river_route` → 杂线 `pcb_route_solve`(支持双间距矩阵) → `pcb_route`(dryRun→confirmed，含 `powerStrips[]`) → 停下确认
  ③ 铺铜收尾：pcb_pour(含 `customPours[]`) → pcb_stitch(`clipPolygons/excludeZones`) → 飞线清零后 `pcb_teardrop` → `pcb_tidy_silk`
  ④ 终检交付：pcb_review(43项) → pcb_reload_check(含僵尸事务探针) → run_drc(pcb) → [通过+签核+四方对账] → export_gerber/bom/pnp/project/board_image(非.目录)
```

### 3.2 工整布线与提速铁律（省孔正交 + 三级路由）

1. **单会话 + 摘要落盘**：复用 `-Session -KeepSession`；大查询用 `-OutFile -Summary`，大参数走 `-ArgsFile`，重跑用 `onlyMissing:true`。
2. **省孔与邻层正交（2/4/6 层）**：过孔能省则省（借通孔免费换层、单调总线 0 孔直达），换层与邻层正交；`pcb_route`/`pcb_river_route` 自动拦同网环路并告平行重叠。
3. **三级布线（河道为主，A\* 兜底）**：
   - **T1 关键网手工**：晶振 0 孔等长对称；2 层电源 `5V 24–28mil` / `3V3 20–24mil`（密脚颈缩 `10–12mil`）/ SMD 地扇出 `16–18mil`。
   - **T2 单调河道**：无交叉总线用 `pcb_river_route.js`（自动查焊盘、≥3W、统一 45° 倒角、组间 `28–30mil` 地通道、跳线≤220mil、0.01mil 校验）。
   - **T3 杂线补刀**：跨区杂线走 `pcb_route_solve`（≤2 孔/网，`viaClearanceStrict` 默认开；降档：先开 `multiStrategy` → 放宽 `viaClearanceStrict` → 降线宽/间距）。
4. **分步停顿 + 先探测后建图**：陌生料号先 `sch_probe_parts`；按「示范核心 → 河道/杂线 → 铺铜 DRC」分段看图确认。

### 3.3 常用执行命令

命令模板见 `references/cli.md`；大参数一律走 `-ArgsFile`。

---

## 4. 工具速查表（`tools.json` 为机器可读权威，共 39 个）

### 4.1 画布 / Source API 工具（29 个，经 `lceda-run.ps1` / `lceda-pro invoke` 执行）

| 工具 | 作用 | 必须复核的结果字段 |
|---|---|---|
| `create_project` / `add_component` / `wire_schematic` | 建工程、放器件、连线 | `ok`、`project` |
| `sch_probe_parts` | 并发探测 UUID/封装/引脚名/pin1Side | `summary.found`、`missing`、`pinSummary` |
| `sch_from_spec` | 按 JSON 建图（网格对齐/功能框/`annotations[]`/多页 A3/网表/连接契约/几何校验） | `verification.netlist.ok`、`verification.contract`、`collisionReport` |
| `sync_to_pcb` | 原理图同步 PCB + 前后差异报告 | `ok`、`diff`、`warnings` |
| `pcb_inspect` | 只读事实底稿（板框/铜厚/飞线/下限） | `boardSpec`、`rats.total` |
| `pcb_board_setup` | 板框(含线宽补偿)/叠层/规则/禁布计划（默认 dryRun） | `outlineStages`、`readback`、`outcome` |
| `pcb_place` | 多候选布局 + IC 旋转 + 板边连接器外探 + 拥塞预估 | `overlap.pairs`(0)、`candidates`、`congestion` |
| `pcb_route_plan` | 7 类规划 + Safe Spacing + 完整障碍(`arcs/fills/keepouts/holes`) + QFP 逃逸 | `requiresConfirmation`、`routeContext`、`escapeFailed` |
| `pcb_rules` / `pcb_diffpair` | 规则/等长组/差分对定义（支持协议公差与自定义规则另存） | `created`、`conflicts`、`failed` |
| `pcb_fanout` | 多层 SMD 电源/地批量正交扇出 + EPAD 热孔阵（12/20→8/16，隔离区裁剪） | `summary.placed`、`epadVias`、`outcome` |
| `pcb_route` | 线/孔/`fills[]`/`powerStrips[]`（事务护栏+Safe Spacing+`via.modify` 刷新） | `dryRunGate`、`remaining.realRats`、`outcome` |
| `pcb_pour` / `pcb_stitch` | 分级禁布/铺铜/`customPours[]` + 单地缝合(`clipPolygons/excludeZones`) | `created/skipped`、`counts.byMode` |
| `pcb_teardrop` / `pcb_tidy_silk` | 清零飞线后安全梯形泪滴；布线收尾位号规整 + Layer 3/4 模块框/接口标注 | `created/skipped`、`tidyCount`/`labels` |
| `pcb_review` | 43 项体检（弱接头/残尾/高速/跨分割/酸角/爬电/散热/4层扇出降级） | `passed`、`failedCategories` |
| `run_drc` / `pcb_reload_check` | 官方终检与保存重开幂等复核（关闭前探查僵尸事务） | `data.pcb.pass`、`diff` |
| `export_gerber` / `bom` / `pnp` / `netlist` / `step` / `pdf` / `project` / `board_image` | 官方生产/3D/PDF/工程副本与 PCB/原理图 PNG 导出（自动拦 `.` 隐藏目录） | `savedPath`、`exists`、`file.size` |

### 4.2 零依赖离线 Node 工具（10 个，`node scripts/js/<tool>.js`）

| 工具 | 作用 |
|---|---|
| `skill_doctor` | 检测 Node/`lceda-pro` CLI/清单一致性（运行中编辑器优先、`--live --strict`） |
| `pcb_river_route` | 声明式平行河道与孤立 GND 搜孔（查焊盘坐标、0.01mil/环路/正交/端点校验，输出 `pcb_route` JSON） |
| `pcb_route_solve` | A*+拥塞+逃逸+蛇形；差分/BGA/river/gloss/multiStrategy 默认关（只产候选） |
| `pcb_calc` | 15 项 IPC-2221/2141/2221B 工程计算器（`stackups`/`--stackup`） |
| `highspeed_check` | 高速总线离线检查（`busLength` / `diffPairHighSpeed` / `clockNet`） |
| `pcb_route_gate` | RT-13 斜线统计与 3W 平行间距离线质量门禁 |
| `pcb_junction_audit` | 同网弱接头、悬空残尾、重复回头线与孤立过孔离线审计 |
| `pcb_delivery_check` | 交付验收 + 功率/开尔文/泪滴 + BOM/CPL/原生/DNP 四方对账 + SHA-256 清单 |
| `inspect_to_inventory` | `pcb_inspect` / `pcb_route_plan` → `snapshot/place/inventory` 桥接转换 |
| `spec_draft_validate` | 草稿结构/PinMux/电源引脚完整性校验（缺数据标 UNMEASURED） |

### 4.3 JS / Python 分工表

| 运行时 | 职责边界 | 权威性与降级 |
|---|---|---|
| **JS（39 工具，`scripts/js/*.js`）** | 全部 EDA API 交互、扇出/河道/求解、落盘护栏、泪滴/丝印、43 项审板与交付对账 | **主流程唯一权威**（零依赖 Node） |
| **Python（45 脚本，`scripts/*.py`）** | 离线 `.epro2` 分析、风格整理、DRC 分诊、Gerber/BOM/PDF 辅助 | 可选离线辅助；缺 Python 降级；重叠以 JS 为准（`references/js-python-division.md`） |

---

## 5. 返回判定与证据纪律

1. **两层判定**：先看 CLI 信封 `ok`，再看业务 `value.ok`，成功须复核上表必看字段。
2. **三档结论**：区分 **已验证**（附证据）、**未执行**、**未确认**；未跑 `run_drc` 不得宣称通过，DRC=0 ≠ 工整/SI 通过。
3. **超时/未确认**：`REQUEST_TIMEOUT` 先 `session abort` 再重开；`partial`/`unknown`/`not_in_source`/`stale` 均属 UNMEASURED。

| 输出 | 能证明 | 不能证明 |
|---|---|---|
| inspect / route dryRun | 当次快照、候选几何及两档门禁 | 官方 DRC、连通、可制造性、签核 |
| 官方 DRC / pcb_review | 规则或启发式检查结果（不完整仍 UNMEASURED） | 布局工整、SI/PI、热与全部工艺能力 |
| 导出 | 文件存在、大小与清单哈希 | 内容正确、可生产、BOM 库存/价格 |

---

## 6. 参考索引（精选按需读取）

- 工具/分工/质量：`references/tools-reference.md`、`references/js-python-division.md`、`references/keepout-drc-matrix.md`、`references/arc-routing.md`、`batch-routing.md`、`quality-gates.md`、`rules/design-profile*.json`。
- 原理图/PCB/交付：`references/schematic-copy.md`、`schematic-rules.md`、`layout.md`、`power-return.md`、`manufacturing-signoff.md`、`external-bridges.md`。
- CLI/API/排错：`references/cli.md`、`api.md`、`errors.md`、`known-limits.md`、`references/_quick-reference.md`、`references/upstream-distillation.md`。
