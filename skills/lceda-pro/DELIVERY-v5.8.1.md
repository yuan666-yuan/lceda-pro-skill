# lceda-pro v5.8.1 审查改良交付说明

## 0. 基线文档阅读复述（已读 CHANGES-v5.8.md 全量及 DELIVERY-v5.8-final.md）
- 基线 `lceda-pro-v58-final-5.8.0.zip`（189 文件，版本 `5.8.0`，工具 `32`，审板 `43` 项）已落地第 1 段 `padGeometry()` 统一适配、第 2–8 段 P0/P1 工具收口、第 8.5 段 7 项验收返工、第 9 段差分耦合/BGA/river/gloss、第 10 段原理图多页/多单元/6 电路块/连接契约/独立几何校验/审板 39–43 项与交付软门禁、第 11 段三条外部桥接与 SPICE 断言门禁。
- 关键默认门禁：`allowCoupledDiff=false`、`allowViaInPad=false`、`allowRiverRouting=false`、`gloss=false`、`pushAndShove=false`、`multiStrategy=false`、`runDrcAfterApply=false`、`teardrops=false`、`maxFindings=0`。
- 基线测试口径：44 命令中 42 过（2 套 PowerShell 语法检查因 Linux 环境未跑）；全部第 9 段板与 dense 两档均为合成板口径；末尾 7 项 UNMEASURED（DRC 实机矩阵、导出枚举、第 9/10 段实机行为、第 11 段三条桥接实跑、PowerShell 实机、STM32 实机复跑）均需真实 LCEDA 客户端或外部仿真工具复验，本版保持原样未升级。

---

## 1. 改良清单（9 个审查方向逐项交代）

### 方向 1：第 9 段（上）差分耦合的合成板强度
- **查了什么**：审查 `scripts/lib/route_coupled_escape.js` 的 `centerlineVariants()`、扇入/扇出与间距统计口径，构造 220mil 宽禁布 + 异网焊盘 + 2800mil 长距离难板、非对称错位焊盘出口难板与跨层难板。
- **发现什么**：`centerlineVariants()` 仅尝试单一偏移 `4*pitchMil=80mil`，遇宽禁布直接 `COUPLED_NO_LEGAL_PATH`；非对称错位焊盘出口因耦合起点落在两焊盘之间造成扇入回折（turn>45°）失败；报告未给出耦合段覆盖率与全线最小间距。
- **改法**：扩展多尺度偏移 `[4,2,6,9,13,18,24]*pitchMil` × 两种 octile 变体 + 禁布包围盒 45° 绕行；新增 `trimPolylineEnds()` 对非对称错位焊盘自动前推/后退裁剪耦合起点/终点并组合独立扇出变体；`report.spacing` 新增 `coupledCoveragePct` 与 `fullPairMinSpacingMil`（只增不改）；跨层保持 `COUPLED_LAYER_MISMATCH`（不冒充跨层耦合）。
- **前后对比（合成难板，非实机）**：
  - 220mil 宽禁布 + 2800mil 长距离：改前 `FAIL (COUPLED_NO_LEGAL_PATH)` → 改后 `PASS (variant=detourMinus_18_0, dev=0%, skew=2.426mil, coupledCoverage=99.09%, 0 violations)`。
  - 非对称错位焊盘出口：改前 `FAIL (COUPLED_NO_LEGAL_PATH)` → 改后 `PASS (variant=straightFirst, dev=0%, skew=0mil, coupledCoverage=86.37%, 0 violations)`。
  - 复现用例：`scripts/test/v581_routing_audit.mock.js`（方向 1 两项）。

### 方向 2：BGA 逃逸的真实性
- **查了什么**：审查 `route_coupled_escape.js` 的 `bgaEscape()`，测试 0.8mm (31.5mil) 密 pitch 4×4 BGA、3×4 BGA 逃逸接普通求解器端到端布通、以及 4 个既有 GND 过孔占位逃逸通道。
- **发现什么**：当孔列净通道宽 `pitch - viaDiameter` 恰好仅够穿 1 条线（如 0.8mm pitch `viaChannel=17.5mil`，1 线需 12mil，2 线需 20mil）时，原 `shifts` 先试 `±trackPitch/2` 偏移，把内排逃逸线挤向下一排 dog-bone 孔位，导致 4×4 仅逃逸 `10/16`。
- **改法**：在单线通道区间（`w+2*clr <= viaChannel < 2w+3*clr`）优先走通道正中（`m=0`），并扩展外移通道 `±(pitchMil+half)`；`report` 新增 `channelUtilization{byLayer, viasTotal, viasPerInnerPad}`；盘中孔默认仍关。
- **前后对比（合成板，非实机）**：
  - 0.8mm (31.5mil) 4×4 BGA（dog-bone，盘中孔关）：改前 `10/16` → 改后 **`16/16`**（4 排全逃逸，`viaInPad.used=0`）。
  - 端到端（3×4 BGA 逃逸 → `pcb_route_solve` 连至 J1）：step1 `12/12`（8 vias）→ step2 **`12/12`** 全部布通、0 失败。
  - 4 个 GND 过孔占位通道（5×6 @40mil，2 内层）：`23/30`（7 脚因物理通道 20mil < 22mil 如实失败，0 间距违规）。

### 方向 3：river 等长能力
- **查了什么**：审查 `scripts/lib/route_river_gloss.js` 的 `riverRoute()`，`river-sdram-v58` 默认散布 `92.784mil` 的根因。
- **发现什么**：16 根 DQ 源/目标节距 40mil 收束进 24mil 河道，外侧网比中间网多出 `2*120*(√2-1) - 2*8*(√2-1) = 92.784mil` 扇入/扇出长度；原实现无等长机制。
- **改法**：保持默认 `equalizeLength=false`（不改变旧测试与基线 benchmark）；新增可选 `equalizeLength:true`：当源/目标节距大于 `w+clr+4` 且轴向净空足够时，在扇入/扇出前预留直段走廊，对短线插入振幅严格受限（`<= (localGap - w - clr)/2 - 0.5`）的 45° 微蛇形并逐网复查全组 `polylineViolations`；`report` 新增 `equalization` 字段。
- **前后对比（16 DQ 合成板，非实机）**：默认 `deltaMil=92.784mil` → 开启 `equalizeLength:true` 后 **`deltaMil=0.000mil`**（`withinTarget(20mil)=true`，插入 74 个凸包，全组 clearance 违规 0）。

### 方向 4：push-and-shove / gloss 连通性证明严密性
- **查了什么**：审查 `route_river_gloss.js` 的 `glossRoutes()` 与 `terminalsOf()`，构造中间顶点坐落同网过孔、同网 T 形支线、以及被推线段钉在同网过孔上的 4 个对抗用例。
- **发现什么**：**真实漏洞**——`terminalsOf()` 仅哈希每条折线的首末两点；改前在 `(300,100)` 放同网过孔时，`glossRoutes()` 切角删除 `(300,100)` 造成**过孔脱离走线断连，却仍报 `connectivity.unchanged=true`**。
- **改法**：新增 `isPinnedVertex()` 保护同网 via/pad/已有线端点/其它同网 route 交点（收光与推挤严禁删除或平移）；新增 `electricalConnectivityOf(routes, ctx)` 并查集电气连通图签名（覆盖所有端点/焊盘/过孔/T 支点/跨层过孔），`connectivity.unchanged` 要求端点集与连通图双重不变，另报 `pinnedVerticesProtected`、`disconnectedAnchorsAfter`、`clearanceRegressed`。
- **对抗用例前后对比**：改前过孔 `(300,100)` 被删除且假报 `unchanged=true`；改后保留 `(300,100)`（`pinnedVerticesProtected=2, graphUnchanged=true`）；人为构造脱孔断连时 `electricalConnectivityOf` 立即检出哈希变化与 `disconnectedAnchors=1`。

### 方向 5：第 10 段连接契约与几何校验的覆盖盲区
- **查了什么**：审查 `scripts/lib/sch_contract.js` 与 `scripts/lib/sch_geometry_check.js`。
- **发现什么**：
  1. 跨页同名网一条有 `netId`、另一条缺 `netId` 且引脚互不相交时，原 `identities.length > 1 || (disjoint && identities.length === 0)` 漏检；
  2. 实测网表仅有网络名、引脚全为空数组时未报 `pin-readback-missing`；
  3. 多单元器件（`U1A/U1B`）在 `sync_to_pcb` 后 PCB 侧合并回 `U1` 缺少位号映射；
  4. `sch_geometry_check.js` 经独立核验零 `require`、无共享几何函数；文字宽表与生成器每字符 7 单位在宽/窄字符上有 +30% / -54% 误差边界（均标 UNMEASURED）。
- **改法**：修补半缺 `netId` 漏检；新增 `pin-readback-missing`；`buildContract` 记录 `unitAliases` 并在 `verifyContractAfterSync` 自动归一核对；新增 5 项盲区测试（`v581_sch_blocks_audit.mock.js`）。

### 方向 6：电路块库 6 块的真实可用性
- **查了什么**：逐块核对 `references/circuit-blocks/*.json` 的引脚拓扑、器件料号与典型外围值。
- **发现什么**：
  1. **`esp32-auto-download.json` 严重拓扑错误**：`Q1.E` 误接 `ESP_IO0`、`Q2.E` 误接 `ESP_EN`，双三极管无拉低通路，无法进入下载模式；
  2. **5 块错贴 LCSC 料号**：`C14663`（100nF）错贴到 10uF/22uF/10nF，`C25744`（10k）错贴到 100k/20k/680Ω/120Ω；
  3. **`usb-protection.json` 防护顺序倒置**：保险丝 `F1` 位于 TVS `D1` 下游；
  4. **`buck-step-down.json`**：未说明 `MP1584EN` 实片 8 脚含 `FREQ` 脚。
- **改法**：修正 `esp32-auto-download.json` 交叉互锁拓扑并更新验证记录；修正 `usb-protection.json` 为 `VBUS_IN -> F1 -> D1/U1.VBUS/C1` 并更新验证记录；错贴料号全部改为 `*_UNMEASURED` 显式占位（仅 100nF 保留 `C14663`、仅 10k 保留 `C25744`）；`buck-step-down.json` 补注 `FREQ` 脚说明。6 块全部通过 `validateCircuitBlock()` 门禁，实机落图仍标 UNMEASURED。

### 方向 7：第 11 段三条桥接接口是否真能接
- **查了什么**：审查 `scripts/lib/bridge_result.js` 与 `references/external-bridges.md`，构造伪造 `real-run` 记录打校验器，检查 SPICE deck 模板静态语法。
- **发现什么**：
  1. 伪造 SPICE `real-run` 传空白 `logText: "   "` 且省略 `convergenceScan` 可绕过扫描判 `PASS`；
  2. 伪造 Gerber LVS 传 `netsExpected=0, padsExpected=0` 空检可判 `PASS`；
  3. `assertions[]` 重复 id、`targets/metrics` 矛盾限值 `min > max` 未报错；
  4. 缺少无 ngspice 下的 deck 静态语法检查。
- **改法**：`logText` 改为 `nonEmptyString()`；Gerber LVS 要求 `netsExpected >= 1 && padsExpected >= 1`；新增重复 id 与 `min > max` 拒绝；新增零依赖 `checkSpiceDeckStatic(deckText)` 并验证 `references/external-bridges.md` 内全部 3 份 SPICE 模板通过静态语法检查（结果保持 UNMEASURED）。

### 方向 8：第 8.5 段返工项复查（防假修）
- **查了什么**：逐项源码+运行复查 8a（BOOT0 profile）、8b（安装孔门禁）、8c（上下文门禁/multiStrategy/UNALIGNED apply）、8d（mutation_outcome 四工具 + DRC 写回映射），并在本机 Windows PowerShell 5.1 下实跑 `v55_wave1.mock.js` 与 `v56_upgrades.mock.js`。
- **发现什么**：8a–8d 业务逻辑均为真修；**但查出第 11 段 Linux 合并引入的真语法 bug**：`scripts/lceda-run.ps1` 第 314/343 行有两处未闭合 `if (...) {`，且 `const require` 定义在 4 个第 10 段 lib 初始化之前，导致 `lceda-run.ps1` 在 Windows PowerShell 5.1 直接解析失败（`MissingEndCurlyBrace`，`v55_wave1.mock.js` 挂）。
- **改法**：清理重复未闭合条件块，将 `const require` 移至 9 个 lib 初始化之后，保留 UTF-8 BOM。改后 `v55_wave1.mock.js`（4/4）与 `v56_upgrades.mock.js`（6/6）在 Windows PowerShell 5.1 全绿，并新增结构回归测试。

### 方向 9：全包一致性与文档诚实度扫尾
- 全包版本号同步 `5.8.1`（`SKILL.md`、`skill.yaml`、`tools.json`、`package.json`），工具数 `32`、审板检查 `43` 一致；`SKILL.md` 14297 bytes ≤ 14336 上限；`doc_consistency` 扫描 117 文件死链 0、坏脚本引用 0；`pad_geometry.js` 与 5.8.0 SHA-256 逐字节一致；零新增 npm 依赖、无 Python、无新增官方自动布局/布线调用。

---

## 2. 全量测试运行结果原文（47/47 PASS，0 FAIL）

```text
PASS [check_consistency.js]: ALL 8 CONSISTENCY CHECKS PASSED
PASS [highspeed_bus.mock.js]: ALL 8 HIGH-SPEED BUS TESTS PASSED
PASS [pcb_calc.mock.js]: ALL 8 PCB CALC TESTS PASSED
PASS [pcb_route_solve.mock.js]: ALL 16 ROUTE SOLVE TESTS PASSED
PASS [pcb_tools.mock.js]: ALL 38 PCB MOCK TESTS PASSED
PASS [placement_benchmark.js]: congested-2layer | v5.7 | 2730.91 | 0 | 0.111 | 0.011 | 0 | 0 | 2744.406 | 68.664
PASS [route_benchmark.js]: sdram-4layer (SDRAM 高速总线板) | 26/26        | 0    | 48048.32    | 64    | 143.2 | 0     | 0    | 0    | 0    | 0      | 0      | 193.96 | 0     | 0
PASS [sch_from_spec.mock.js]: ALL MOCK TESTS PASSED
PASS [v51_fixes.mock.js]: ALL 5 V5.1 FIX TESTS PASSED
PASS [v53_upgrades.mock.js]: ALL 6 V5.3 UPGRADE TESTS PASSED
PASS [v54_upgrades.mock.js]: ALL 4 V5.4 UPGRADE TESTS PASSED
PASS [v55_wave1.mock.js]: ALL 4 V5.5 WAVE-1 TESTS PASSED
PASS [v55_wave2.mock.js]: ALL 6 V5.5 WAVE-2 TESTS PASSED
PASS [v56_upgrades.mock.js]: ALL 6 V5.6 UPGRADE TESTS PASSED
PASS [v57_board_setup.mock.js]: ALL 21 V5.7 BOARD SETUP TESTS PASSED (MOCK ONLY; LIVE API UNMEASURED)
PASS [v57_placement.mock.js]: ALL 11 V5.7 PLACEMENT TESTS PASSED
PASS [v57_routing.mock.js]: ALL 16 V57 ROUTING TESTS PASSED
PASS [v57_schematic.mock.js]: ALL 17 V5.7 SCHEMATIC TESTS PASSED
PASS [v58_board_setup_p0c.mock.js]: ALL 7 V5.8 P0-C BOARD SETUP TESTS PASSED (MOCK ONLY; LIVE UNMEASURED)
PASS [v58_bridge_result.mock.js]: ALL 22 V5.8 BRIDGE RESULT TESTS PASSED
PASS [v58_consistency.mock.js]: ALL 5 V5.8 CONSISTENCY FIXTURE TESTS PASSED
PASS [v58_coupled_bga.mock.js]: 13 tests passed
PASS [v58_dense_benchmark.js]: ok - v5.8 dense-realistic-v58：6mil/276 焊盘合成板完整计账、几何门禁通过（合成，非实机）
PASS [v58_dense_solver.mock.js]: ALL 9 V58 DENSE SOLVER TESTS PASSED
PASS [v58_drc_write_map.mock.js]: ALL 6 V5.8 DRC WRITE MAP TESTS PASSED (MOCK ONLY)
PASS [v58_evidence_status.mock.js]: ALL 8 V5.8 EVIDENCE STATUS TESTS PASSED
PASS [v58_exports.mock.js]: ALL 17 V5.8 EXPORT TESTS PASSED (MOCK ONLY)
PASS [v58_gnd_island.mock.js]: ALL 11 V5.8 GND ISLAND TESTS PASSED
PASS [v58_mutation_outcome.mock.js]: ALL 5 V5.8 P0-C MUTATION OUTCOME TESTS PASSED (MOCK ONLY)
PASS [v58_net_classify.mock.js]: NET CLASSIFY: 8/8 passed
PASS [v58_p0b_route.mock.js]: ALL 5 V5.8 P0-B ROUTE INTEGRATION TESTS PASSED (MOCK ONLY; LIVE UNMEASURED)
PASS [v58_pad_geometry.mock.js]: ALL 17 V5.8 P0-A PAD GEOMETRY TESTS PASSED
PASS [v58_place_constraints.mock.js]: ALL 6 V5.8 PLACE CONSTRAINT TESTS PASSED (MOCK ONLY)
PASS [v58_place_usability.mock.js]: ALL 6 V5.8 PLACE USABILITY TESTS PASSED
PASS [v58_pour_regions.mock.js]: ALL 7 V5.8 PROPOSED REGION TESTS PASSED (MOCK ONLY)
PASS [v58_review_report.mock.js]: REVIEW REPORT: 9/9 passed
PASS [v58_review_v58.mock.js]: REVIEW V58: 14/14 passed
PASS [v58_river_gloss.mock.js]: 13 tests passed
PASS [v58_route_drc_unit.mock.js]: # 27 named tests passed
PASS [v58_sch_contract.mock.js]: SCH CONTRACT: 10/10 passed
PASS [v58_sch_geometry.mock.js]: SCH GEOMETRY: 7/7 passed
PASS [v58_sch_multipage.mock.js]: SCH MULTIPAGE: 20/20 passed
PASS [v58_stage85_rework.mock.js]: ALL 8 V5.8 STAGE-8.5 REWORK TESTS PASSED (MOCK ONLY)
PASS [v58_teardrops.mock.js]: ALL 5 V5.8 TEARDROP TESTS PASSED (MOCK ONLY)
PASS [v581_bridge_stage85_audit.mock.js]: 6 tests passed
PASS [v581_routing_audit.mock.js]: 10 tests passed
PASS [v581_sch_blocks_audit.mock.js]: 8 tests passed
=== FULL TEST SUMMARY: 47/47 passed, 0 failed ===
```

---

## 3. Benchmark 前后对比表（全部合成口径，非实机）

| 测试板 | v5.8.0 基线 | v5.8.1 改良后 | 违规（angle/turn/zero/conn/padClr/viaClr） |
|---|---|---|---|
| 旧 7 板（simple/dense-mcu/keepout/congested/sdram/negotiation/qfp） | 8/8, 16/16, 8/8, 14/14, 26/26, 3/3, 6/6 | 逐板数值完全一致（无回归） | 全 0 |
| `dense-qfp-v58`（4mil/104 焊盘，合成） | 50/52, 84 vias, 46290.11mil | 50/52, 84 vias, 46290.11mil | 全 0 |
| `dense-realistic-v58`（6mil/276 焊盘，合成） | 50/52, 86 vias | 50/52, 86 vias | 全 0 |
| `coupled-diff-v58`（基础合成板） | 2/2, dev 0%, skew 0mil | 2/2, dev 0%, skew 0mil | 全 0 |
| 差分难板 1A（220mil 宽禁布+2800mil，合成） | **FAIL** (`COUPLED_NO_LEGAL_PATH`) | **PASS**（dev 0%, skew 2.426mil, cov 99.09%） | 全 0 |
| 差分难板 1B（非对称错位出口，合成） | **FAIL** (`COUPLED_NO_LEGAL_PATH`) | **PASS**（dev 0%, skew 0mil, cov 86.37%） | 全 0 |
| `bga-escape-v58`（5×8 @40mil，escapeOnly） | 40/40, 32 vias | 40/40, 32 vias | 全 0 |
| BGA 难板 2A（0.8mm/31.5mil 4×4 dog-bone） | 10/16 | **16/16**（0 via-in-pad） | 全 0 |
| BGA 端到端 2B（3×4 逃逸 → 普通求解器） | 未测 | step1 12/12 → step2 **12/12** | 全 0 |
| `river-sdram-v58`（16 DQ 默认，合成） | 16/16, 散布 92.784mil | 16/16, 散布 92.784mil（默认兼容） | 全 0 |
| `river-sdram-v58`（`equalizeLength:true`） | 不支持 | 16/16, 散布 **0.000mil**（74 凸包） | 全 0 |

---

## 4. 未完成清单与 UNMEASURED 清单

- **未完成/跳过项**：无（全部 9 个审查方向已完成并经测试覆盖，无 3 次重试跳过项）。
- **UNMEASURED 清单（原样保留，无升级）**：
  1. DRC 矩阵真实结构/unit 位置/「74 项 dryRun 拦下」——需实机采样 `getCurrentRuleConfiguration`。
  2. `export_pdf`/`export_netlist` 枚举、Gerber 导出包是否含钻孔、仿真网表 API——未核实。
  3. 第 9 段差分/BGA/river/gloss 实机落线、官方 DRC、差分阻抗、盘中孔工艺、河道时序/串扰。
  4. 第 10 段多页真实图页创建/A3/跨页标签落盘、文字实测 bbox、电路块实机落图、平面分割/电压/参考层/antipad 实机数据、爬电表与标准对齐、sync 后引脚级回读。
  5. 第 11 段三条桥接一条未真跑：ngspice deck、Gerber LVS 几何引擎、KiPI/OpenEMS/热求解（本版仅补无 ngspice 下的静态语法检查，不升级实跑结论）。
  6. `lceda-run.ps1` 语法检查已在本机 Windows PowerShell 5.1 通过（修复了 5.8.0 的未闭合大括号 bug），但真实 `lceda-pro invoke` 运行时注入与实机交互仍为 **UNMEASURED**（需 Sus 电脑实机复验）。
  7. `place`/`route_plan`/`mutation_outcome` 等实机行为、STM32 实机重跑 DRC 干净与导出闭环。

---

## 5. 与基线 5.8.0 的 Diff 概要（+4 新增，18 修改，0 删除）

- **新增（4）**：
  - `DELIVERY-v5.8.1.md`（本交付说明）
  - `scripts/test/v581_routing_audit.mock.js`（方向 1–4 专项，10 测试）
  - `scripts/test/v581_sch_blocks_audit.mock.js`（方向 5–6 专项，8 测试）
  - `scripts/test/v581_bridge_stage85_audit.mock.js`（方向 7–8 专项，6 测试）
- **修改（18）**：
  - `scripts/lib/route_coupled_escape.js`（方向 1 多尺度/盒绕障+非对称裁剪+覆盖率；方向 2 单线通道居中+通道利用率）
  - `scripts/lib/route_river_gloss.js`（方向 3 可选 `equalizeLength`；方向 4 钉住顶点保护+并查集电气连通图）
  - `scripts/lib/sch_contract.js`（方向 5 半缺 `netId` 漏检、空引脚回读拦截、多单元 PCB 归一）
  - `scripts/lib/bridge_result.js`（方向 7 空 `logText`/零网 LVS/重复 id/矛盾限值拦截 + `checkSpiceDeckStatic`）
  - `scripts/lceda-run.ps1`（方向 8 修复 5.8.0 合并引入的双重未闭合 `if` 语法错误与 `require` 定义顺序，保留 UTF-8 BOM）
  - `references/circuit-blocks/{esp32-auto-download,ch340-usb-uart,buck-step-down,ldo-3v3,rs485-interface,usb-protection}.json` 及 `esp32-auto-download.verification.md`、`usb-protection.verification.md`（方向 6 拓扑/顺序/料号修正）
  - `SKILL.md`、`skill.yaml`、`tools.json`、`package.json`、`CHANGES-v5.8.md`（方向 9 升版 `5.8.1` 与变更追加）
- **未动证明**：`scripts/lib/pad_geometry.js` SHA-256 = `1D61F797A6E887EC15EC2BE0612168C66C71ACF254CF034F507A04C97363E353`（与 5.8.0 逐字节一致）；`DELIVERY-v5.8-final.md` 保留未动；`author: yuan666-yuan` 与 `THIRD-PARTY-NOTICES.md` 完整保留。
