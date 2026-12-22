---
name: lceda-pro
author: yuan666-yuan
description: "嘉立创 EDA 自动化；零依赖 Node，29 工具，38 项审板。禁用官方自动布局/布线；关键网手工，普通网候选须 dryRun + 确认。v5.7：布局精修、协商布线、零碰撞原理图、板框计划。"
---

# 嘉立创 EDA 专业版自动化（官方 lceda-pro CLI · v5.7.0）

本 Skill 仅通过官方 `lceda-pro` CLI（`doctor / open / invoke / session / mode / doc / format`）与**零依赖 Node 脚本**操作原理图/PCB；**禁止**第三方桥接、GUI 点击与鼠标自动化，不依赖 Python。

> **硬性边界与强制约束**
> 1. **双模式边界（抄画严守原图 / 设计先确认方案）**：
>    - **抄画实现**：忠实原图与指定料，看不清项必问用户并过 `spec_draft_validate.js` 清零 `uncertain`，不擅改料。
>    - **自主设计**：用户授权新设计/选型/降本时，先给架构、选型与成本（`references/component-cost.md`），确认后再用 `sch_from_spec` 建图；严禁编造料号、参数或报价。
> 2. **禁用官方自动布局/自动布线**：严禁 `autoLayout`/`autoRouting`/`startAutoRouting`/`ULTRA_FAST`。布局用 `pcb_place` 显式坐标；**关键网**（电源/地/开关/晶振/差分/高速/模拟）手工定路径；普通信号网可用 `pcb_route_solve` 出候选，仍须 `pcb_route dryRun:true` + 人工确认再落线。
> 3. **规格从板读取**：用 `pcb_inspect` / `pcb_route_plan` 读板框/叠层；无板框先用 `pcb_board_setup` dryRun 计划，确认后创建。
> 4. **确认、备份与冻结约束**：改板前先跑只读 `plan` 确认，`implement` 自动备份；严禁擅改冻结封装/丝印/位号/坐标，多地网（`GND`/`PGND`/`AGND`）严禁跨网混缝旁路保护/采样/隔离器件。
> 5. **冲突裁决与增量恢复**：用户当前指令 > 本 `SKILL.md` 硬约束 > 参考规范；超时或部分失败时重读画布/网表仅补未完成项，不盲目重放。

---

## 1. 前置检查（开干前跑一次）

```powershell
# 一键检查 Node / lceda-pro CLI / 工具清单一致性
node scripts/js/skill_doctor.js --text
# 实机操作前再核对运行中的客户端与模式
lceda-pro doctor
lceda-pro mode query
```

> v5.6 doctor 判据：退出码 0、`ok`/`connected`/`versionMatch` 为 true 且 `resultChannel` 不为 false；缺字段不算成功。

| 前置条件 | 要求 | 不满足时 |
|---|---|---|
| 客户端版本 | 桌面版 ≥ v4.1.70（`addNetFlag` 需 ≥ v4.1.83，`getStackup` 需 ≥ v4.1.93） | 请用户升级，不自行安装 |
| 运行模式 | 原理图 Source API 在线可用；**PCB 画布工具要求 `OFFLINE` / `HALF_OFFLINE`** | 请用户切离线/半离线并重启 |
| 文件权限 | 客户端开启「外部交互 / 文件导出」 | 请用户在客户端设置中开启 |

---

## 2. 统一任务路由（按需只读 1–3 个文件）

| 任务场景 | 优先工具 / 命令 | 按需阅读文档（不整包加载） |
|---|---|---|
| **环境自检 / CLI 排错** | `node scripts/js/skill_doctor.js --text`（`--live --strict` 严判）、`scripts/detect-easyeda-cli.ps1 -Text -Doctor` | `references/cli.md`、`references/errors.md`、`references/pitfalls.md` |
| **自主设计原理图 / 选型控本** | `sch_probe_parts` → 方案确认 → `sch_from_spec`（`-Headless`）→ `run_drc(sch)` | `references/pre-design-ledger.md`、`references/schematic-rules.md`、`references/component-cost.md`、`references/electrical-audit.md` |
| **看参考图抄画原理图** | `spec_draft_validate.js` → `sch_probe_parts` → `sch_from_spec`（`-Headless`） | `references/schematic-from-image.md`、`references/schematic-copy.md` |
| **端到端 PCB（布局→布线→铺铜→审板→导出）** | `scripts/lceda-pcb-e2e.ps1`（两阶段 `plan` / `implement`） | `references/batch-routing.md`、`references/tools-reference.md`、`references/layout.md` |
| **快速批量布线（普通信号 + 关键网骨架）** | `pcb_route_plan`（`-OutFile -Summary`）→ `pcb_route_solve.js`（`autoBatch`/`guidedRoutes`）→ `pcb_route`（`onlyMissing`） | `references/batch-routing.md`、`references/routing-guidelines.md` |
| **工程计算（线宽/过孔/阻抗/间距/热/PDN）** | `node scripts/js/pcb_calc.js <cmd>`（`stackups`；`z0/zdiff --stackup`） | `references/engineering-calc.md`、`references/stackup-2-6.md`、`references/jlc-stackup-impedance.md` |
| **离线走线门禁（RT-13 斜线 / 3W 间距）** | `node scripts/js/pcb_route_gate.js <file.json>` | `references/quality-gates.md`、`references/routing-guidelines.md` |
| **同网弱接头 / 残尾 / 孤立过孔审计** | `node scripts/js/pcb_junction_audit.js <file.json>` 或 `pcb_review`（含第 37/38 项） | `references/tools-reference.md`、`references/quality-gates.md` |
| **原理图电气审图 / 替料与供电风险核查** | 只读审核，不擅自改电路 | `references/electrical-audit.md`、`references/pcb-design-pitfalls.md` |
| **交付验收 / 功率 / 开尔文 / 四方对账 / SHA-256** | `node scripts/js/pcb_delivery_check.js <snap.json> --export-dir <dir> --write-manifest <file>` | `references/manufacturing-signoff.md`、`references/power-modules.md`、`references/kelvin-sensing.md`、`references/dfm.md` |
| **开工分诊 / 续跑 / 跨会话改板状态** | 先只读 `pcb_inspect`→`pcb_route_plan` 判阶段；已有原理图不重画；维护设计记录与恢复检查点 | `references/start-and-resume.md`、`references/verification-ladder.md`、`references/design-record.md` |
| **高速总线 / SDRAM / 差分对 / 时钟 / EMC / 多层** | `pcb_route_solve.js`（`busGroups` + `allowBusGroup:true`）+ `highspeed_check.js` / `pcb_review` | `references/multilayer-design-rules.md`、`references/memory.md`、`references/interfaces.md`、`references/emi-emc.md` |
| **实机端到端回归测试** | `scripts/lceda-e2e-regression.ps1 -Project <样板> -BaselineFile <基线>` | `references/e2e-regression.md` |
| **上电就烧 / 新板排查** | 只读诊断，**不运行改板工具** | `references/bringup-troubleshooting.md`、`references/pcb-design-pitfalls.md` |
| **查 eda.* API / 工程源格式** | 高频查 `references/_quick-reference.md`；生僻 API / 源格式直接现查 `lceda-pro doc api --search <词>` / `lceda-pro doc format --search <词>` | `references/_quick-reference.md`、`references/api.md`、`guide/cli-for-ai.md` |

---

## 3. 核心工程闭环与提速纪律

### 3.1 端到端 PCB 两阶段闭环

```text
【阶段一：只读规划】（默认不改器件、不画线）
  sync_to_pcb(可选) → pcb_inspect → pcb_place(dryRun:true) → pcb_route_plan
  ═══▶ [人工确认：电源/大电流线宽、关键网、差分对、禁布区] ═══▶

【阶段二：确认落盘】（自动备份工程，单会话复用）
  pcb_place(dryRun:false) → pcb_rules → pcb_diffpair → pcb_pour(action:keepout)
  → 关键网手工定路径；普通信号网按批次跑 pcb_route_solve.js(离线, viaClearanceStrict:true)
  → 每批：pcb_route(dryRun:true 含异网间距/短路拦截) → 人工确认 → pcb_route(confirmed:true)
  → pcb_pour(action:pour) → pcb_stitch → pcb_pour(action:rebuild)
  → pcb_review(38项,含弱接头/残尾) → run_drc(target:pcb) → [均通过 + 投板签核 + 四方对账] → export_gerber/bom/pnp
```

### 3.2 布线提速铁律

1. **单会话 + 摘要落盘**：先 `open` 复用 `-Session <sid> -KeepSession`（省 10–30s）；`pcb_inspect`/`pcb_route_plan` 加 `-OutFile <json> -Summary`，避免巨型 JSON 撑爆上下文。
2. **先探测后建图**：陌生料号先跑 `sch_probe_parts` 一次并发拿齐引脚名，零试错进 `sch_from_spec`。
3. **求解器提速**：普通网开 `options.autoBatch:true` 自动分批裁剪；关键网传 `guidedRoutes` 骨架途经点，自动 45° 避障与 `autoNeckDown` 细脚渐缩。
4. **增量落盘 + 查现 API**：大参数走 `-ArgsFile`，重跑加 `onlyMissing:true`；冷门 API/格式现查 `lceda-pro doc api/format`。

### 3.3 常用执行命令

```powershell
# 一键两阶段编排（自动单会话复用 + 自动选 2/4 层 profile + 改板前强制备份）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-pcb-e2e.ps1 -Project "C:/work/demo.eprj3" -Phase plan
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-pcb-e2e.ps1 -Project "C:/work/demo.eprj3" -Phase implement -Confirmed -ManualRoutesFile "C:/work/routes.json" -ExportDir "C:/work/mfg"

# 单步执行（复用会话，大路线用 -ArgsFile）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-run.ps1 -Tool pcb_route -ArgsFile "C:/work/batch1.json" -Session <sid> -KeepSession
```

---

## 4. 工具速查表（`tools.json` 为机器可读权威，共 29 个）

### 4.1 画布 / Source API 工具（20 个，经 `lceda-run.ps1` / `lceda-pro invoke` 执行）

| 工具 | 作用 | 必须复核的结果字段 |
|---|---|---|
| `create_project` / `add_component` / `wire_schematic` | 建工程、放器件、连线 | `ok`、`project` |
| `sch_probe_parts` | 并发探测 UUID/封装/引脚名 | `summary.found`、`missing`、`pinSummary` |
| `sch_from_spec` | 按 JSON 建图（零碰撞门禁+功能框+网表核对） | `verification.netlist.ok`、`collisionReport`、`blocks` |
| `sync_to_pcb` | 原理图同步 PCB + 前后差异报告 | `ok`、`diff`、`warnings` |
| `pcb_inspect` | 只读事实底稿（板框/铜厚/飞线/下限） | `boardSpec`、`rats.total` |
| `pcb_board_setup` | 板框/叠层/规则/板级禁布计划（默认 dryRun） | `capabilities`、`outline`、`stackupCheck`、`keepoutPlan` |
| `pcb_place` | 多候选布局 + IC 旋转 + 局部精修 + 拥塞预估 | `overlap.pairs`(0)、`candidates`、`congestion`、`rotatedIcs` |
| `pcb_route_plan` | 7 类规划 + DRC 下限 + 成组 QFP 逃逸锚点 | `requiresConfirmation`、`routeContext.padExits`、`escapeFailed` |
| `pcb_rules` / `pcb_diffpair` | 同步规则/等长组/差分对定义 | `created`、`conflicts`、`failed` |
| `pcb_route` | 线/孔/`fills[]`+散热孔（`onlyMissing`/`suggestedFix`） | `clearance.passed`、`applied.fills`、`remaining` |
| `pcb_pour` / `pcb_stitch` | 分级禁布/铺铜/重算 + 单地缝合（防混缝） | `created/skipped`、`counts.byMode` |
| `pcb_review` | 38 项体检（含弱接头/残尾/高速 3 项） | `passed`、`failedCategories` |
| `run_drc` | 官方终检（不可替代） | `data.pcb.pass`、`failedItems` |
| `export_gerber` / `export_bom` / `export_pnp` | 导出生产三件套 | `savedPath`、`exists`、`file.size` |

### 4.2 零依赖离线 Node 工具（9 个，`node scripts/js/<tool>.js`）

| 工具 | 作用 |
|---|---|
| `skill_doctor` | 检测 Node/`lceda-pro` CLI/清单一致性（v5.6：运行中编辑器优先、`--live --strict`） |
| `pcb_route_solve` | 确定性 A* + 协商拥塞 + 逃逸段 + 回流孔建议 + 135° 蛇形（仍只产候选） |
| `pcb_calc` | 15 项 IPC-2221/2141/2221B 工程计算器（`stackups`/`--stackup` 叠层预设） |
| `highspeed_check` | 高速总线离线检查（`busLength` / `diffPairHighSpeed` / `clockNet`） |
| `pcb_route_gate` | RT-13 斜线统计与 3W 平行间距离线质量门禁 |
| `pcb_junction_audit` | 同网弱接头（圆头擦边细颈）、悬空残尾、重复回头线与孤立过孔离线审计（独立于 DRC） |
| `pcb_delivery_check` | 交付验收 + 功率 IPC-2221 + 开尔文 + 泪滴 + BOM/CPL/原生/DNP 四方对账 + SHA-256 清单 |
| `inspect_to_inventory` | `pcb_inspect` / `pcb_route_plan` → `snapshot/place/inventory` JSON 桥接转换 |
| `spec_draft_validate` | 草稿结构/PinMux/电源引脚完整性校验（无引脚功能数据标 UNMEASURED） |

---

## 5. 返回判定与证据纪律

1. **两层判定**：先看 CLI 信封 `ok`（`false` = 会话/超时/语法错误），再看业务 `value.ok`，最后**成功也要复核**上表必看字段。
2. **三档结论**：报告区分 **已验证**（附证据）、**未执行**、**未确认**。**未跑官方 `run_drc` 不得宣称 DRC 通过**；**DRC=0 不等于工整与 SI 仿真通过**。
3. **超时纪律**：`REQUEST_TIMEOUT` 后代码可能仍在客户端跑，先 `lceda-pro session abort --session <id>` 再重开，不要连环重试。

---

## 6. 参考索引（精选按需读取）

| 文件 | 内容 |
|---|---|
| `references/tools-reference.md` / `known-limits.md` | 逐工具参数详解、`rules/` 配置表与能力边界 |
| `references/batch-routing.md` / `routing-guidelines.md` | 分批布线、`routeContext` 裁剪、`pcb_route_solve` 参数与量产美学规范 |
| `references/schematic-from-image.md` / `schematic-copy.md` / `schematic-rules.md` / `multi-sheet.md` / `component-cost.md` | 看图生成 spec、`sch_from_spec` 完整规格、原理图/多页规范与选型控本 |
| `references/cli.md` / `api.md` / `errors.md` / `pitfalls.md` | CLI 信封、已核对 `eda.*` API、错误码与本机踩坑记录 |
| `references/quality-gates.md` / `engineering-calc.md` / `dfm.md` | 质量门禁、三档证据、`pcb_calc` 公式与工艺 DFM |
| `references/layout.md` / `power-modules.md` / `power-return.md` / `kelvin-sensing.md` | 模块化布局、功率回路/回流与开尔文采样规范 |
| `references/memory.md` / `interfaces.md` / `emi-emc.md` / `stackup-2-6.md` | 高速存储、接口差分、EMC 与 2–6 层叠层方案 |
| `references/electrical-audit.md` / `pcb-design-pitfalls.md` / `bringup-troubleshooting.md` | 电路级只读审图、十大 PCB 常见错误与上电排查 |
| `references/manufacturing-signoff.md` / `design-record.md` | 投板签核表（含孔工艺/四方对账）与跨会话设计记录模板 |
| `references/e2e-regression.md` / `scripts/lceda-e2e-regression.ps1` | 实机隔离副本 E2E 回归指南与脚本 |
| `references/v57-upgrade.md` | v5.7 四面算法、参数、兼容开关、离线证据与 UNMEASURED 边界 |
| `references/_quick-reference.md` / `guide/cli-for-ai.md` | 拆分后的高频 API / CLI 分片索引（冷门项直接用 `lceda-pro doc api/format` 现查） |
| `tools.json` / `skill.yaml` / `rules/design-profile*.json` | 机器可读工具清单与 2/4 层默认规则档；v5.6 蒸馏记录见 `references/upstream-distillation.md` |
