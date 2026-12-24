# lceda-pro v5.9.0 变更与验收记录

- **基线版本**：`5.8.1`（193 文件、32 工具、43 项审板）
- **目标版本**：`5.9.0`（32 个零依赖 Node 工具 + 45 个可选 Python 离线辅助脚本、43 项审板）
- **作者与许可**：`author: yuan666-yuan`（`SKILL.md` / `skill.yaml` / `package.json` 三处一致）；第三方 MIT 归属 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 原样保留（基线 5.8.1 包内未含独立 `YYY-LICENSE` 文件，MIT 声明位于 `THIRD-PARTY-NOTICES.md`）。
- **新增依赖声明**：
  - **Node.js 主工具链**：**0 个新增 npm 第三方依赖**（保持纯零依赖 CommonJS，实测 `Node v26.14.0`）。
  - **可选 Python 离线辅助链**：`Python 3.x`（实测 `Python 3.14.10`）；可选第三方库 `shapely>=2`（4 个铜区/功率几何审查 `.py`）与 `pypdf`（`layout_datasheet.py`）。无 Python 或缺可选库时，全部 32 个 JS 主工具与主流程 100% 正常运行，仅对应 Python 脚本降级不可用。
  - **零 GPL 代码引入**；不调用官方 `autoLayout` / `autoRouting` / `startAutoRouting` / `ULTRA_FAST`；无封装创建工具；无模式开关。

> **证据纪律声明**：本文所有测试、基准与对照数字均为**离线 / 合成板实测口径**，不代表嘉立创 EDA 专业版实机验证通过。所有涉及真实 EDA 客户端、官方 DRC、Gerber 圆弧导出、网页阻抗卡片实测与外部 SPICE 真跑项一律标注 `UNMEASURED`。

---

## 一、分阶段改动与实测验收数字

### 阶段 1：Python 工具链恢复

- **主要改动**：
  - 将 `v5.1-slim` 的全部 **45 个 `.py` 脚本**（含 `pcb_power_routing.py`、`pcb_style.py`、`pcb_route_audit.py`、`pcb_route_gate.py`、`place_opt.py`、`pcb_calc.py`、`pcb_finish.py`、`place_check.py` 及对应 `test_*.py`）恢复至 `scripts/`。
  - 新增 [references/js-python-division.md](references/js-python-division.md)（全量 45/45 文件用途、输入、输出、调用时机及重叠裁决表）与通用 [README.md](README.md)（注明 `Python 3.14.10` 实测版本及无 Python 降级边界）；在 [SKILL.md](SKILL.md) 增加 `4.3 JS / Python 分工表`。
  - 对与 JS 主工具功能重叠的 4 个 `.py`（`scripts/pcb_calc.py`、`scripts/pcb_route_gate.py`、`scripts/pcb_delivery_review.py`、`scripts/place_to_cli.py`）在文件头明确标注 `DEPRECATED (v5.9)` 并指向权威 JS 替代者，避免双口径分叉。
  - **一致性测试契约同步说明**：`scripts/test/check_consistency.js` 第 5 项原为 v5.4.1 遗留规则（断言 0 个 `.py` 与无 `README.md`），与阶段 1 恢复 45 个 `.py` 及新增 `README.md` 的结构目标冲突，故同步更新为校验 `README.md` 存在且 `scripts/*.py === 45`；同时 `scripts/lib/doc_consistency.js` 继续拦截文档中指向失效脚本和已废弃 `.py` 的引用（`v58_consistency.mock.js` 未改动且 5/5 通过）。
- **验收实测**：
  - `scripts/*.py` 数量：**45 / 45**
  - `python -m py_compile` 语法通过：**45 / 45**（`Python 3.14.10`）
  - `python -X utf8 -m unittest discover -s scripts -p "test_*.py"`：**102 项运行，97 通过，5 跳过（均因宿主机未安装可选依赖 `shapely>=2`：`test_pcb_charger_review`、`test_pcb_delivery_review.test_cluster`、`test_pcb_pour_keepout`、`test_pcb_power_routing`、`test_power_finish.test_stream`），0 失败**
  - 分工表覆盖：**45 / 45**

### 阶段 2：求解器三修（同网合并 / 非 45° 漏网 / 微短桩）

- **主要改动**：
  - 新增 [scripts/lib/route_postprocess.js](scripts/lib/route_postprocess.js)：严格 45° 方向校验与非法角修复（`dirIndexStrict`、`exact45Connectors`、`repairIllegalAngles`）、`<1mil` 端点微短桩吸附与细间距中间倒角对称展宽（`snapMicroStubs` M1/M2）、同网同层重叠合并去重（`mergeSameNetLayerSegments`）、135° 回折锐角平滑（`smoothAcuteJunctions`）、同网擦边弱接头检测与实接修复（`detectWeakJunctions`、`repairWeakJunctions`）、连通性快照不变量校验（`netConnectivitySnapshot`）与单网出参前自检门禁（`postprocessNet`）。
  - 集成至 [scripts/js/pcb_route_solve.js](scripts/js/pcb_route_solve.js)：修复 `connectorShapes`、`tryGoalConnector`、`aExit`/`bExit` 与 `autoNeckDown` 的非 45° 漏网源头；每网出参前过自检门禁，检出且修不掉即标 `failed` 并写明原因，杜绝带病输出 `solved`。
  - 新增测试 [scripts/test/v59_stage2_solver_fixes.mock.js](scripts/test/v59_stage2_solver_fixes.mock.js)。
- **验收实测（离线合成口径）**：
  - 新增专项测试：**13 / 13 通过**（要求 ≥12 项），覆盖 `132.61°` 非法角复现拦截、`0.28/0.3mil` 微短桩吸附、连通性不变、同网重叠合并、135° 汇接与弱接头修复。
  - STM32 等价合成批次复跑：`batch1 = 11/0`（5.8.1 下限 8/3）、`batch3 = 11/0`（5.8.1 下限 9/2）、`fanA = 4/0`（= 4/0）；`illegalAngles = 0`、`microStubs(<1mil) = 0`、`duplicateOverlaps = 0`、`acuteAngles = 0`、`weakJunctions = 0`。

### 阶段 3：`VIA_DEDUP_CONFLICT` 三招降级 + Keepout 三处口径统一

- **主要改动**：
  - 在 [scripts/lib/route_drc.js](scripts/lib/route_drc.js) 新增统一多边形/矩形禁布规范化与距离判定（`normalizeKeepout`、`normalizeKeepouts`、`keepoutAppliesTo`、`pointInPolygon`、`pointToPolygonDist`、`segToPolygonDist`、`checkSegmentKeepouts`、`checkViaKeepouts`；并修复标量点到线段距离 `pointSegDist2D` 供所有多边形判定复用）。
  - 将统一 keepout 口径同步接入三处：[scripts/js/pcb_route_solve.js](scripts/js/pcb_route_solve.js)、[scripts/lib/route_geom.js](scripts/lib/route_geom.js)、[scripts/js/pcb_route.js](scripts/js/pcb_route.js)（支持画布 `eda.pcb_PrimitiveProhibitedRegion.getAll()` 与 `args.keepouts`）。
  - 在 `pcb_route_solve.js` 实现 `VIA_DEDUP_CONFLICT` 三招递进降级：**① `skip_merge`（跳过该孔合并）→ ② `nudge_via`（微调孔位偏移）→ ③ `relocate_adjacent`（换相邻合法孔位）**，三招皆败才显式标 `failed` 并留痕 `stats.dedup.degradations[]`、`stats.dedup.byStrategy`、`solvedItem.viaDedupDegradations[]` 与 `warnings`；同步修复 v5.8 遗留的 `ox = duplicate.x` 负网格索引 bug。
  - 新增对照文档 [references/keepout-drc-matrix.md](references/keepout-drc-matrix.md)（三处离线口径 vs 官方 DRC Prohibited Region，所有官方实机行为明确标 `UNMEASURED`）。
  - 新增测试 [scripts/test/v59_stage3_dedup_keepout.mock.js](scripts/test/v59_stage3_dedup_keepout.mock.js)。
- **验收实测（离线合成口径）**：
  - 新增专项测试：**10 / 10 通过**（要求 ≥8 项），覆盖三招降级各 ≥1 项、三招全败显式留痕、`KEY3/PC6/PA5` 合成三网同批冲突（静默撤回 = 0）、多边形禁布三处避让与 `ruleTypes` 口径一致。

### 阶段 4：默认参数回调 + 网格策略

- **主要改动**：
  - [scripts/js/pcb_route_solve.js](scripts/js/pcb_route_solve.js) 将 `heuristicWeight` 默认值由 `1.25` 回调至 **`1.05`**；保留 `traceSafety = viaClearanceStrict ? Math.min(1.5, grid * 0.2) : 0`（5mil 网格下额外 1.0mil 裕量，避免折线 45° 离散化后贴边触发官方 DRC，已在 `references/batch-routing.md` 注明）。
  - 保持 `viaClearanceStrict: true` 默认开启，在 [SKILL.md](SKILL.md) 与 [references/batch-routing.md](references/batch-routing.md) 明确布不通降档重试顺序：**① 先开 `multiStrategy` → ② 再放宽 `viaClearanceStrict` → ③ 最后才降线宽/间距口径**，每档留痕并在报告声明。
  - `multiStrategy` 选用**按条件自动开启**策略（`shouldAutoMultiStrategy(inp)`：未显式指定时，当普通待布网数 `>= 20` 且（总焊盘 `>= 60` 或最小焊盘间距 `<= 25mil`）自动开启；稀疏小板保持单轮快速求解）。
  - 修正大板网格策略：`solveCore` 与 `solveBatched` 优先裁剪活跃包围盒（或自动分批裁剪 `boardBox`）以保持 `5mil` 网格，不再默认把整板放粗到 `10mil`；`negotiation: false` 保持与 v5.6 逐字段兼容。
  - 新增测试 [scripts/test/v59_stage4_defaults_grid.mock.js](scripts/test/v59_stage4_defaults_grid.mock.js)。
- **验收实测（离线合成口径）**：
  - 新增专项测试：**5 / 5 通过**（含 `heuristicWeight=1.05` 断言、`multiStrategy` 自动开/关两路断言、`SKILL.md` 降档顺序断言）。
  - 合成 4000×3000mil 大板 + `19.7mil` pitch QFP 逃逸：**`16 / 16`（100%）**，实测 `gridMil = 5`、`gridCrop.cropped = true`。

### 阶段 5：内层默认平面策略 + 布局四修

- **主要改动**：
  - **内层默认平面**（[scripts/js/pcb_route_solve.js](scripts/js/pcb_route_solve.js)、[scripts/js/pcb_review.js](scripts/js/pcb_review.js)）：4 层及以上板默认将内层视作电源/地平面、不布普通信号线（默认 `innerSignalSegments = 0`）；确需内层布信号须显式设 `allowInnerSignalRouting: true`（或焊盘/总线组本身在内层），结果记录 `stats.innerLayerPolicy`；审板对 4+ 层内层信号线报 `severity: 'info'`（`subType: 'innerPlaneSignal'`），不报死错。
  - **布局四修**（[scripts/js/pcb_place.js](scripts/js/pcb_place.js)、[scripts/js/pcb_review.js](scripts/js/pcb_review.js)）：
    1. 元件 0/90/180/270° 旋转纳入 `simulate()` 主优化循环参与代价评估（IC 旋转默认开）。
    2. 接口元件朝向锁定：自动识别 `USB`/`HDMI`/`RJ45` 等连接器并按开口朝向板边锁定朝向，禁止旋转循环翻转，并在 `data.interfaceOrientation` 列出锁定清单与未识别连接器（`unrecognizedConnectors`）。
    3. 丝印分级口径：丝印压焊盘/铜箔在 `pcb_review.js` 升级为 `severity: 'error'`（布局惩罚保持硬约束 `1e6`）；密集时丝印压丝印允许（`pcb_review` 零 error/warning，布局降至软惩罚 `200`）；元件零重叠仍由 `legalize` 严格保证。
    4. 布局紧凑度：代价函数新增活跃包围盒紧凑度项（`costWeights.compactnessMil: 0.15`）并输出 `data.compactness.{before, after}`。
  - 新增测试 [scripts/test/v59_stage5_inner_place.mock.js](scripts/test/v59_stage5_inner_place.mock.js)。
- **验收实测（离线合成口径）**：
  - 新增专项测试：**13 / 13 通过**（要求 ≥12 项）。
  - 合成 4 层板默认内层信号线段数：**`0`**（显式开启 `allowInnerSignalRouting: true` 后可正常走内层）。
  - 合成离散布局板改前/改后对照：
    - 器件活跃包围盒面积：`2,327,500 mil²` → **`52,597.87 mil²`**（压缩 97.7%）
    - 总飞线长 HPWL：`5,840 mil` → **`437.01 mil`**（缩短 92.5%）
    - 元件重叠：`0`

### 阶段 6：圆弧走线

- **主要改动**：
  - 新增 [scripts/lib/route_arc.js](scripts/lib/route_arc.js)：将 45°/90° 拐角转为相切圆角圆弧，逐弧做弦采样异网焊盘/走线/过孔/禁布区间距校验，支持半径收缩重试，校验不过自动退回 45° 并写入 `arcReport.fallbacks[]`，每网复查首尾连通性。
  - 集成至 [scripts/js/pcb_route_solve.js](scripts/js/pcb_route_solve.js)（默认 `arcRouting: false`，支持全局显式开启或按 `arcNetClasses: ['highSpeed', 'diffPair']` 指定网类开启）与 [scripts/js/pcb_route.js](scripts/js/pcb_route.js)（`dryRun` 弦采样间距校验 + 落盘调用 `eda.pcb_PrimitiveArc.create`，无 API 时自动退回 45° 直线并留痕）。
  - 新增参考文档 [references/arc-routing.md](references/arc-routing.md)（查清 SDK `PCB_PrimitiveArc.create` 签名；实机 `create()` 调用、`arcAngle` 符号约定与 Gerber G02/G03 导出均诚实标 `UNMEASURED`）。
  - 新增测试 [scripts/test/v59_stage6_arc_routing.mock.js](scripts/test/v59_stage6_arc_routing.mock.js)。
- **验收实测（离线合成口径）**：
  - 新增专项测试：**10 / 10 通过**（要求 ≥8 项）。
  - 默认关闭时抽查 3 块 benchmark（`simple-signal`、`keepout-antenna`、`sdram-4layer`）：与 5.8.1 **逐段完全一致**且无额外圆弧字段。
  - 合成板 `keepout-antenna` 开启圆弧前后对照：
    - 45° 折线：转弯数 `25`、总长 `12256.71 mil`、违规数 `0`
    - 开启圆弧：圆弧数 `25`（剩余 45° 折角 `0`）、总长 `12235.19 mil`（缩短 `21.52 mil`）、违规数 `0`

### 阶段 7：嘉立创官方阻抗桥接 + Gerber 轻量 LVS + SPICE 真跑探测

- **主要改动**：
  - **嘉立创官方阻抗桥接**：
    - 升级 [rules/jlc-stackups.json](rules/jlc-stackups.json) 至 `v2-official-bridge`，完整纳入官方 4 个入口链接（阻抗计算神器 `https://tools.jlc.com/jlcTools/index.html#/impedanceCalculatenew`、层压结构库 `https://tools.jlc.com/jlcTools/#/impedanceDefaultTemplate` 6709 种标准叠构/四层 1086 种、使用说明 `https://www.jlc.com/portal/q7i37381.html`、设计说明 `https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/impedance-calculation.html`）与官方口径（外层 1oz 成品固定 `1.6mil`、内层 `0.5oz=0.6mil / 1oz=1.2mil`、防焊 `DK=3.8`、单线 `20–90Ω` / 差分 `50–150Ω`、4–8 层默认 `南亚 NP-155F`、优先 `叠构方案一`）。**22 / 22 套叠层已标注官方来源与状态，但 `er`/`prepreg` 等具体数值尚未换成官方卡片实算值，仍属未验证种子数据（状态 `BRIDGE_SEED_PENDING_WEB_BACKFILL`）；投板前必须按层压结构库选叠构、阻抗计算神器查线宽线距后回填，不得直接按种子数值投板。**
    - 新增 [scripts/lib/jlc_impedance_bridge.js](scripts/lib/jlc_impedance_bridge.js) 并重写 [references/jlc-stackup-impedance.md](references/jlc-stackup-impedance.md)（明确网页工具无公开 API，写清「层压库选叠构 → 计算神器查线宽线距 → JSON 回填 → 自动校验」操作流程）。
    - 三处下游全部改接桥接数据：① [scripts/js/pcb_calc.js](scripts/js/pcb_calc.js)（`stackups`/`z0`/`zdiff` 输出官方口径与 `bridgeSource`，新增 `bridge` 回填校验与目标解析子命令）；② [scripts/lib/route_coupled_escape.js](scripts/lib/route_coupled_escape.js)（`coupledDiffPair` 消费 `impedanceBridge` 驱动线宽/中心距并拦截非法回填）；③ [scripts/lib/review_checks_v58.js](scripts/lib/review_checks_v58.js)（`checkImpedanceDiscontinuity` 按回填目标线宽校验高速/差分线宽，`subType: 'bridgeTargetMismatch'`/`'bridgeInvalid'`）。
  - **Gerber 轻量 LVS**：新增 [scripts/lib/gerber_lvs.js](scripts/lib/gerber_lvs.js)，零依赖解析 RS-274X 铜层（D01 走线、D03 焊盘、G36/G37 铺铜多边形）与 Excellon 贯通钻孔，构建 2D/过孔铜几何连通域并与网表对照输出 `opens`（断铜）、`shorts`（短铜）、`unmappedPads`（漏铜焊盘）、`floatingDomains`（孤立铜域），明确声明轻量定位、不冒充商业完整 LVS。
  - **SPICE 真跑探测**：新增合成 RC 低通滤波测试电路 [examples/spice-rc-lowpass-v59.cir](examples/spice-rc-lowpass-v59.cir) 并通过 `bridge_result.checkSpiceDeckStatic()` 静态语法与 SHA-256 锚定；实测探测宿主机未安装 `ngspice`/`ltspice`/`xyce` 命令行仿真器，**未用 mock 冒充真跑**，已通过 `bridge_result.validateSpiceResult()` 验证无真跑记录时严格压回 `UNMEASURED` 并拦截伪造 `PASS`。
  - 新增测试 [scripts/test/v59_stage7_impedance_lvs_spice.mock.js](scripts/test/v59_stage7_impedance_lvs_spice.mock.js)。
- **验收实测（离线合成口径）**：
  - 新增专项测试：**13 / 13 通过**（阻抗桥接 5 项 + Gerber LVS 6 项含故意断铜/短铜/多边形短路/漏焊盘 + SPICE 静态与环境探测 2 项）。
  - SPICE 真跑结果：**`UNMEASURED`**（卡点：当前 Windows 宿主机无 `ngspice`/`ltspice`/`xyce` CLI 可执行文件；已备好可直接运行的 `examples/spice-rc-lowpass-v59.cir` 与校验器 `scripts/lib/bridge_result.js`）。

### 阶段 8：版本、文档、全量审计与打包

- 版本号统一升至 **`5.9.0`**：`SKILL.md` / `skill.yaml` / `tools.json` / `package.json` 四处一致。
- 工具数（`32`）、审板项数（`43`）、Python 离线辅助脚本数（`45`）全包一致；`SKILL.md` 体积 `14281 bytes`（≤ 14336 bytes 限制）。
- 全包 Markdown 相对链接死链扫描：**`0`**；公开文档（`README.md`、`SKILL.md`、`skill.yaml`、`tools.json`、`CHANGES-v5.9.md`、`references/tools-reference.md`）已清除旧宿主平台专用名称，定位通用 Agent Skill。
- 全量离线测试汇总：
  - JS 离线测试套件：**`51 / 53` 通过，2 个 PowerShell 套件（`v55_wave1`、`v56_upgrades`）在本机无 PowerShell 未跑成，标 `UNMEASURED`**。口径说明：5.8.1 基线为 **`45 / 47`**（同 2 个 PowerShell 套件 `UNMEASURED`）；v5.9 新增 6 个测试套件共 **64 项新断言**（超过 ≥46 项下限）全部通过，基线 45 个已通过套件零回归。不得宣称「53/53 全部通过」，除非附 Windows 实机 PowerShell 实跑证据。
  - Python 离线工具链：`py_compile` **`45 / 45` 通过**；`unittest` **`102` 项中 `97` 通过、`5` 跳过（缺可选 `shapely>=2`）、`0` 失败**。

---

## 二、5.8.1 vs 5.9.0 离线基准对照表（合成口径）

### 2.1 布线基准（`route_benchmark.js` 与 `v58_dense_benchmark.js`）

| 合成板 | 5.8.1 布通 | 5.9.0 布通 | 5.8.1 总长 (mil) | 5.9.0 总长 (mil) | 5.9.0 几何/间距违规 | 备注 |
|---|---:|---:|---:|---:|---:|---|
| `simple-signal` | 8/8 | **8/8** | 10962.84 | **10962.84** | 0 | 逐段一致，零回归 |
| `dense-mcu` | 16/16 | **16/16** | 18379.87 | **18379.87** | 0 | 逐段一致，零回归 |
| `keepout-antenna` | 8/8 | **8/8** | 12256.71 | **12256.71** | 0 | 开圆弧后 12235.19mil / 25 弧 / 0 违规 |
| `congested-2layer` | 14/14 | **14/14** | 20359.19 | **20359.19** | 0 | 逐段一致，零回归 |
| `sdram-4layer` | 26/26 | **26/26** | 48048.32 | **48048.32** | 0 | DQ Δ=193.96mil，Addr/Clk Δ=0 |
| `dense-qfp-v58` | 50/52 | **50/52** | — | — | 0 | 不低于 50/52 门槛 |
| `dense-realistic-v58` | 50/52 | **50/52** | — | — | 0 | 276 焊盘/6mil，不低于 50/52 门槛 |

### 2.2 布局基准（`placement_benchmark.js`，离线合成口径）

| 合成板 | 5.8.1 HPWL | 5.9.0 HPWL | 5.8.1 重叠/越界 | 5.9.0 重叠/越界 | 说明 |
|---|---:|---:|---:|---:|---|
| `dense-qfp` | 2710.23 | 2729.13（**+0.7% 回退**，交叉 0→2、congMax 0.151→0.172） | 0 / 0 | **0 / 0** | 紧凑度项使外包更收紧，HPWL 付出代价 |
| `connector-bus` | 7529.80 | 7606.28（**+1.0% 回退**） | 0 / 0 | **0 / 0** | 接口连接器朝向锁定的取舍代价 |
| `decoupling-cluster` | 102.30 | **101.10** | 0 / 0 | **0 / 0** | HPWL 进一步缩短 |
| `congested-2layer` | 2730.91 | 2814.03（**+3.0% 回退**） | 0 / 0 | **0 / 0** | 紧凑度+接口锁定的取舍代价 |

> **布局性能回退明示**：4 块合成板中 3 块 HPWL 变差（dense-qfp +0.7%、connector-bus +1.0%、congested-2layer +3.0%），仅 decoupling-cluster 变好。这是新增紧凑度代价项与接口朝向锁定换来的取舍（外包收紧、接口朝外），不是无代价优化；后续版本需在保持紧凑与朝向约束的前提下把 HPWL 拉回。

---

## 三、未完成清单与原因

1. **SPICE 外部仿真器真跑（阶段 7）**：
   - **卡点**：当前 Windows 宿主机未安装 `ngspice` / `ltspice` / `xyce` 命令行仿真器，无法产生真实仿真进程日志。
   - **状态**：已备齐合成网表 [examples/spice-rc-lowpass-v59.cir](examples/spice-rc-lowpass-v59.cir) 并通过静态语法检查与 `validateSpiceResult()` 门禁测试，真跑结论诚实标 **`UNMEASURED`**，待有 `ngspice` 环境时按 `ngspice -b examples/spice-rc-lowpass-v59.cir` 执行并回填真跑结果。
2. **5 项依赖 `shapely>=2` 的 Python 单元测试（阶段 1）**：
   - **卡点**：宿主机 Python 3.14.10 环境未安装可选第三方库 `shapely>=2`。
   - **状态**：全部 45/45 `.py` 语法通过，97/97 标准库单元测试通过，该 5 项按内置 `unittest.skip` 优雅跳过（0 失败），不影响 JS 主流程。
3. **22 套嘉立创叠层网页卡片具体线宽/线距实卡回填（阶段 7）**：
   - **卡点**：嘉立创阻抗计算神器与层压结构库为网页交互工具、无公开 API，离线打包阶段无法直接抓取 22 套官方卡片计算值。
   - **状态**：22/22 套叠层已统一替换为官方口径（1oz 外层 1.6mil / 内层 0.5oz=0.6mil, 1oz=1.2mil / 防焊 DK 3.8 / NP-155F / 叠构方案一）并标 `BRIDGE_SEED_PENDING_WEB_BACKFILL`（2 层标 `BRIDGE_SEED_NON_CONTROLLED_2L`），回填与校验链路（`jlc_impedance_bridge.js` + 三处下游）已 100% 接通并通过测试。

---

## 四、`UNMEASURED` 清单（严禁宣称已通过）

1. **嘉立创 EDA 专业版实机运行与官方 DRC**：本升级全流程仅在离线 Node/Python 环境完成，未连接真实客户端；所有 `lceda-pro invoke` 实机行为、STM32 重跑布通率与官方 DRC 均为 `UNMEASURED`。
2. **官方 DRC `Prohibited Region` 实时判定细节**：见 [references/keepout-drc-matrix.md](references/keepout-drc-matrix.md)，客户端 `ruleTypes` 位掩码边界、多边形边距离容差与 `clearance=0` 报告机制为 `UNMEASURED`。
3. **圆弧图元实机落盘与 Gerber 导出**：见 [references/arc-routing.md](references/arc-routing.md)，`eda.pcb_PrimitiveArc.create()` 实机参数响应、`arcAngle` 顺逆时针符号约定、实机 DRC 与 Gerber `G02/G03` 导出均为 `UNMEASURED`。
4. **嘉立创官方阻抗计算神器网页实卡回填值**：当前 22 套为官方参数口径种子，具体目标阻抗（50Ω/90Ω/100Ω）对应的网页实算线宽/线距需按 [references/jlc-stackup-impedance.md](references/jlc-stackup-impedance.md) 查卡回填后方可用于投板签核。
5. **SPICE 实机仿真真跑**：无本机 `ngspice`，仿真断言实跑结果 `UNMEASURED`。
6. **Gerber LVS 实机导出包检验**：离线已测 RS-274X/Excellon 合成样本（6/6 通过），对嘉立创 EDA 真实导出 Gerber 压缩包（含复杂负片层/热风焊盘/泪滴）的兼容性 `UNMEASURED`。
7. **2 个实机 PowerShell 端到端回归脚本**（`scripts/lceda-e2e-regression.ps1`、`scripts/lceda-pcb-e2e.ps1` 实机执行）：需真实运行中的嘉立创 EDA 客户端，标 `UNMEASURED`（与 5.8.1 基线口径一致）。
