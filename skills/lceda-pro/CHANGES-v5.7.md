# lceda-pro v5.7.0 升级记录

日期：2026-12-22（Asia/Shanghai）  
基线：用户提供的 `lceda-pro-skill-v5.6.0.zip`，另存完整源码与 SHA-256 基线后修改。  
证据级别：本文件中的数字均来自零依赖 Node 离线 mock / 合成板实跑。**未在嘉立创 EDA 实机执行的项目一律为 UNMEASURED。**

## 1. 架构与硬约束复核

- 仍为官方 `lceda-pro` CLI + 零依赖 Node；未引入 Python、第三方 npm 依赖或 `.eprj3` 直写。
- `package.json` 的 CommonJS 作用域修复逐字节未变。
- 未修改 `pcb_route`、`pcb_review`、`pcb_pour`、`pcb_stitch` 的现有行为。
- 生产脚本没有新增官方自动布局/自动布线调用；文档和 mock 中仅保留禁用说明及“不得调用”的反向断言。
- 关键网仍默认手工；求解器只产候选，落线仍须 `pcb_route dryRun:true` + 人工确认。
- 既有输出结构只新增字段；`negotiation:false` 用冻结计时对 v5.6 做包含 `stats.elapsedMs` 的严格 `deepStrictEqual`。
- 版本已同步到 `5.7.0`：`SKILL.md`、`skill.yaml`、`tools.json`。工具数 28→29（20 画布/Source API + 9 离线 Node）。
- `pcb_board_setup` 内嵌叠层值复用本 skill v5.6 的既有表；原表上游为 `agent-eda-flow`，**MIT License，Copyright 2026 Jeason Liu**。源码已注明，未新搬其代码或数据表。

## 2. 源码核对后与指令描述的差异

1. **包内没有 `README.md`**，且现有 `check_consistency.js` 明确把它列为应清理文件。因此没有为版本号新建 README；版本同步到实际存在的三份清单，避免破坏原一致性门禁。
2. v5.6 的 `review.returnViaMaxDistMil` 不是统一 80mil：2 层档为 80mil、4 层档为 70mil。本版未改审板工具；求解器建议默认按指令使用 80mil，可用 options/profile 覆盖。
3. v5.6 `pcb_pour` 只按器件 categories/bbox 创建矩形 Region，不能直接消费任意板边、方向性或高压多边形。本版遵守“不得修改 pcb_pour”的范围限制，输出 `pcbPourProfile`、`pcbPourArgs` 和逐条 `proposedRegions`，并明确每条的 `applicationStatus`；不宣称任意多边形已自动落盘。
4. `v56_upgrades.mock.js` 有两处把版本硬编码为 `5.6.0` 的断言，与升级到 `5.7.0` 必然冲突。仅将这两处改为“版本不低于 5.6 且 tools/skill.yaml 一致”，所有 v5.6 功能断言保留。这是唯一的范围外既有文件修改，未改任何生产工具行为。
5. `references/tools-reference.md` 仍有前版“28 个工具”的历史计数；因本版只允许在 references 新增一篇说明，未改该范围外文件，其 SHA-256 列入未变清单。机器可读权威以 `tools.json` 的 29 个工具为准，新增 `references/v57-upgrade.md` 也已明确计数。

## 3. 修改与新增文件

### 修改

- `scripts/js/pcb_place.js`：IC 旋转进入精修、确定性局部搜索、拥塞网格、Top-K 多候选和单调/超时回退。
- `scripts/js/pcb_route_solve.js`：history/present 协商、逃逸段消费、回流孔建议、135° 梯形蛇形与 profile 默认源。
- `scripts/js/pcb_route_plan.js`：仅升级 padExits 为同侧单排 QFP/SOIC 成组逃逸，增加 escapeGroups/escapeFailed。
- `scripts/js/sch_from_spec.js`：落盘前碰撞审计/门禁、auto 一次重试、Bento-lite 功能框与 API 降级。
- `scripts/js/spec_draft_validate.js`：PinMux、电源/地引脚和去耦启发式，缺数据显式 UNMEASURED。
- `scripts/js/sync_to_pcb.js`：仅增加同步前后快照与 diff 字段；importChanges/force/save/verify 语义不变。
- `rules/design-profile.json`、`rules/design-profile-4layer.json`：新增 v5.7 默认参数。
- `scripts/test/route_benchmark.js`：保留原五板入口，新增 `--v57` 七板入口及两块构造板。
- `SKILL.md`、`skill.yaml`、`tools.json`：版本、29 工具、参数与路由说明。
- `scripts/test/v56_upgrades.mock.js`：仅上述两处版本断言兼容维护。

### 新增

- `scripts/js/pcb_board_setup.js`
- `scripts/test/v57_placement.mock.js`
- `scripts/test/placement_benchmark.js`
- `scripts/test/v57_routing.mock.js`
- `scripts/test/v57_schematic.mock.js`
- `scripts/test/v57_board_setup.mock.js`
- `references/v57-upgrade.md`
- `CHANGES-v5.7.md`

## 4. 布局：算法、默认值与理由

### 实现

- `allowIcRotation` 默认改为 `true`；锁定、fixed、天线不转，连接器仍由独立开关和贴边长轴规则约束。
- 力导向之后，对前 `topK=3` 个 restart 分别合法化、旋转和精修。移动集为平移、交换、+90° 旋转；旋转后焊盘、courtyard 和 stickies 几何重算。
- 同一代价函数包含加权 HPWL、交叉、拥塞、重叠/出框/禁布/分区/贴边大惩罚，以及去耦电源脚、晶振主控和 stickies 距离。
- 精修保留最优合法解；代价变差回退。精修前合法时，wall-clock 截断统一回退精修前合法解，避免同 seed 输出随机器负载变化；初解非法时不得丢弃精修已找到的合法解。保存 false/异常返回 SAVE_FAILED，save:false 以 persistence=NOT_REQUESTED 区分。
- 200mil 网格按飞线需求和可用面积/12mil pitch 估容量，输出 max/mean/hottest5；明确不是实际布通率。
- `candidates` 按真实总代价升序，含 HPWL、交叉、congestionMax、重叠、出框、旋转 IC 数；`candidateIndex` 选择候选。

### 默认参数

| 参数 | 默认值 | 理由 |
|---|---:|---|
| `placement.topK` | 3 | 保留多起点收益，避免 8 个 restart 全精修的成本 |
| `refinement.iterations/maxTimeMs` | 240 / 1500ms | 确定工作量上限 + 安全时间上限 |
| `initialTemperatureMil/cooling` | 80 / 0.985 | 早期跳出局部最优，后期趋稳 |
| `translationRadiusMil` | 80 | 局部精修而非推倒重排 |
| `congestion.cellMil/routingPitchMil` | 200 / 12 | 指令指定箱宽；容量估计与常见布线通道同量级 |
| `congestion.max/mean/overloadWeightMil` | 120 / 20 / 80 | 热点优先，同时惩罚持续超容量 |
| `costWeights.overlap/outOfBounds` | 1e9 | 几何硬违规不能被 HPWL 收益抵消 |
| `keepout/zone/edge` | 1e6 | 保留禁布、分区、贴边约束 |
| `decoupling/crystal/stickyDistanceMil` | 0.5 / 0.8 / 0.08 | 关键电气距离优先于普通伴随微调 |

### 四板 benchmark（独立复跑）

统一对照代价：`HPWL + 45×cross + 120×congestionMax + 20×congestionMean + 1e9×(overlap+OOB)`。

| 板 | 版本 | HPWL | 交叉 | congMax | 重叠/OOB | 对照代价 | 耗时 ms |
|---|---|---:|---:|---:|---:|---:|---:|
| dense-qfp | v5.6 | 3436.92 | 11 | 0.201 | 0/0 | 3956.265 | 23.8 |
|  | v5.7 | 2710.23 | 0 | 0.151 | 0/0 | 2728.447 | 136.9 |
| connector-bus | v5.6 | 7460.09 | 12 | 0.447 | 0/0 | 8054.414 | 15.6 |
|  | v5.7 | 7529.80 | 1 | 0.438 | 0/0 | 7628.055 | 90.1 |
| decoupling-cluster | v5.6 | 109.66 | 0 | 0 | 0/0 | 109.660 | 11.3 |
|  | v5.7 | 102.30 | 0 | 0 | 0/0 | 102.300 | 70.7 |
| congested-2layer | v5.6 | 2837.61 | 4 | 0.158 | 0/0 | 3036.863 | 12.4 |
|  | v5.7 | 2730.91 | 0 | 0.111 | 0/0 | 2744.406 | 76.5 |

总代价改善：dense-qfp **31.03%**、connector-bus **5.29%**、decoupling-cluster **6.71%**、congested **9.63%**。4/4 零重叠零出框，4/4 改善 ≥5%，无退化板。connector-bus 的 HPWL 增加 1% 内，但交叉 12→1，统一总代价仍改善；精修使离线耗时增加，属于效果优先的有界开销。

## 5. 布线：算法、默认值与理由

### 实现

- **PathFinder-lite**：争抢格点 history 每轮只增，A* 原边代价乘 `1+historyWeight×history`，再加 presentPenalty×当前冲突；轮次沿用 ripUpRounds，关键网/骨架网不拆，变差仍回滚。
- **QFP/SOIC 逃逸**：同器件同侧单排密脚成组分配互斥、顺序不交叉锚点；整组原子成功或报 escapeFailed，不留半组。求解器输出逃逸段并从端点继续。
- **回流孔**：只输出 suggestedReturnVias，不混入 vias；检查板边、焊盘、走线、禁布、孔壁/孔环间距，找不到或地网歧义则 returnViaMissing。
- **梯形蛇形**：默认 trapezoid135，转角 ≤45°，平行/斜向相邻段按法向距离执行 ≥3W（包含紧邻枚举段，连续共线才排除），违规回滚；legacy 保留旧几何。autoBatch 汇总建议/缺失与完整 negotiation schema，并采用子批实际 returnViaMaxDistMil。

| 参数 | 默认值 | 理由 |
|---|---:|---|
| `negotiation` | true | 让反复争抢的通道积累历史代价；false 完整回到 v5.6 |
| `negotiationHistoryIncrement` | 1 | 每轮可解释、可复核的固定增量 |
| `historyWeight` | 0.35 | 避免瓶颈立即永久排斥，同时促使后续轮换路 |
| `presentPenaltyMil` | 40 | 当前冲突比历史冲突更直接，但仍由 A* 比较绕行收益 |
| `returnViaSuggestions/MaxDistMil` | true / 80mil | 与指令和 2 层审板口径对齐，只建议不打孔 |
| `returnViaMinSignalVias` | 2 | 普通网至少两次换层才默认增加建议开销 |
| `serpentineStyle` | trapezoid135 | 消除 legacy 直角补偿；legacy 可回归旧结果 |
| `padEscapeGroupMinPins/DensePitchMil` | 4 / 50mil | 覆盖 QFP/SOIC 周边密脚，不进入 BGA 多排 |
| `padEscapeRowToleranceMil/LengthMil` | 3 / 0 | 容忍坐标量化；0 沿用既有出线长度 |
| `padEscapeDirection` | straight | 默认直出，可配置 45° 斜出 |

### 七板 benchmark（独立复跑）

| 板 | v5.6 / negotiation off | v5.7 | 总长变化 | 过孔变化 |
|---|---|---|---:|---:|
| simple-signal | 8/8，10962.84mil，25.5ms | 8/8，10962.84mil，29.0ms | 0% | 0→0 |
| dense-mcu | 16/16，18379.87mil，4 孔，361.5ms | 16/16，同长/同孔，440.8ms | 0% | 0 |
| keepout-antenna | 8/8，12256.71mil，30.1ms | 8/8，同长，41.5ms | 0% | 0→0 |
| congested-2layer | 14/14，20359.19mil，12 孔，269.8ms | 14/14，同长/同孔，363.9ms | 0% | 0 |
| sdram-4layer | 26/26，48048.32mil，DQΔ193.96，143.2ms | 26/26，同长/同 DQΔ，171.6ms | 0% | 0→0 |
| negotiation-bottleneck（off→on） | 2/3，2039.11mil，25.1ms | **3/3**，3103.38mil，24.8ms | 见说明 | 0→0 |
| qfp-escape（off→on） | 6/6，4500mil，11.5ms | 6/6，4500mil，6.4ms | 0% | 0→0 |

五块旧板布通率、长度、过孔和弯折不降且数值完全相同，退化 0%。瓶颈板总长度增加 52.2% 是因为由 2 条变成 3 条已布通网络；按已布通网平均长度从 1019.56→1034.46mil，仅增加 **1.46%**，且布通率提高。七板 angle/turn/zero/connectivity/padClearance/viaClearance 全 0，`--v57 --gate` 退出 0。

## 6. 原理图：算法、默认值与理由

- 落盘前审计器件 bbox、导线穿器件/异网脚、标签/电源符号及估算文字框；`collisionReport{errors,warnings,counts}` 带对象对和坐标。
- `collisionGate='error'|'warn'|'off'` 默认 error；explicit 未显式指定时只 warn，auto 默认 error 并按 `autoRetryGapScale=1.5` 重试一次。文字按字符数/字高/宽系数估算，不等于客户端实测。
- Bento-lite 按聚簇与 POWER/CONTROL/INTERFACE/ANALOG/DRIVER 分框，`components[].block` 优先；框内货架、框间留白、重叠/出界检查，溢出给 pageBounds/拆页建议。
- 框和标题只有 Source Rectangle/Text API 明确成功才记 primitiveId；不支持时只报坐标和 UNMEASURED。
- PinMux 只消费 spec/probe 的 pinFunctions，不内置 MCU 库；UART/SPI/I2C/CAN 模式表可覆盖，缺数据不猜。
- IC 电源/地未接、去耦未挂对应轨等为启发式 warning；重复位号、空网、未连接器件旧行为保留。

`blockPadding=20`、`blockTitleHeight=30`、`blockWidth=520`：保留框标题/留白并控制单页框宽；A3 自适应和多页不在本版。

## 7. 板框层：算法、默认值与理由

- 新工具 `pcb_board_setup` 支持矩形/圆角/多边形、mil/mm、面积/周长/bbox、安装孔边距计划。
- 默认 dryRun；`dryRun:false` 必须 `confirmed:true`。已有板框无 `replace:true` 拒绝，replace 先报告旧尺寸。
- 只探测官方 Polyline/DRC API；创建后回读闭合、层号和 bbox 误差。不可用/失败返回 API_UNAVAILABLE + GUI 坐标 + UNMEASURED。
- `sync_to_pcb` 新增 added/removed components、renamedSuspects、added/removed nets、componentsWithoutFootprint；异常/空快照不伪造空集合，实机状态与 mock 可比状态分离。
- stackupCheck 对照层数、铜厚、介质；rulePlan 与 `pcb_calc` 同公式/同输入对照，属于计算建议而非板厂承诺。
- DRC 写入先 plannedWrites/concreteChanges，写后回读；false/异常/不一致返回 DRC_WRITE_UNCONFIRMED，板框保存失败给 partialFailures=outlineWrite，save:false 的持久化为 NOT_REQUESTED/UNMEASURED。
- keepout 默认板边 40mil、连接器估算 200mil；高压仅在 spec/profile 显式声明网络与 clearance 时生成，不猜电压。

## 8. 全量离线回归（实际执行）

| 套件 | 通过数 |
|---|---:|
| check_consistency | 6/6 |
| highspeed_bus | 8/8 |
| pcb_calc | 8/8 |
| pcb_route_solve | 16/16 |
| pcb_tools | 38/38 |
| sch_from_spec | 9/9 |
| v51_fixes | 5/5 |
| v53_upgrades | 6/6 |
| v54_upgrades | 4/4 |
| v55_wave1 | 4/4 |
| v55_wave2 | 6/6 |
| v56_upgrades | 6/6 |
| **v57_placement** | **11/11** |
| **v57_routing** | **16/16** |
| **v57_schematic** | **17/17** |
| **v57_board_setup** | **21/21** |
| **合计** | **181/181，16/16 套件退出 0** |

另外：`placement_benchmark --gate` 通过；`route_benchmark --v57 --gate` 通过；v5.6 原五板 benchmark 单独复跑通过。

## 9. 已知限制与必须实机验证

- **UNMEASURED**：官方 Polyline 板框创建/替换/保存、DRC 规则实际写入、Source 功能框矩形与标题 API、真实叠层读回、真实同步 diff。
- 所有布局/布线数字来自合成板，不是实板布通率、官方 DRC 或生产签核；候选仍须 pcb_route dryRun 和人工确认。
- 拥塞是需求/面积代理；原理图文字与连接器朝向是估算；PinMux/去耦是启发式，不替代 datasheet/ERC。
- 现 pcb_pour 不支持任意 polygon 禁布计划；只支持计划中的器件 bbox/profile 子集，其余须 GUI 或后续受控扩展。
- v5.8 再做：BGA 多排逃逸/盘中孔、差分耦合布线、总线河道成组布线、多单元器件、A3/多页、高压铣槽、伴生扩展。
- SPICE、实铜 LVS、实板 SI/PI、官方 run_drc 继续 UNMEASURED。

## 10. 范围外文件 SHA-256 未变清单

以下 92 个范围外既有文件与 v5.6 基线逐字节一致；`v56_upgrades.mock.js` 是第 2 节单独披露的唯一例外。生产禁改工具 `pcb_route.js`、`pcb_review.js`、`pcb_pour.js`、`pcb_stitch.js` 均在清单内。

| 文件 | SHA-256（v5.6 = v5.7） |
|---|---|
| examples/route-manual-example.json | aafa69647ff155bf2d75f940abdc0d6bebbf159c38b31fd895f223608aad4915 |
| examples/sch-spec-example.json | 3de8b83aaf2a267b14d64e9d795387b57bc7ba77ab8e046a945df16cf2490730 |
| guide/cli-for-ai/01-constraints-and-commands.md | c8687b761aca01a68ab1ce6f67e9003f80e6e1b4c1e9ea111796e8ca7541f468 |
| guide/cli-for-ai/02-js-and-api-docs.md | 162e8fa526f36d82ee810e10992f2c541824ea835f168c98205cf2acb7bee951 |
| guide/cli-for-ai/03-workflow-sch-api.md | afd99ace266547c838d7ca1acb8b81143df113a818a97251f7e4b981a8be2863 |
| guide/cli-for-ai/04-workflow-source-format.md | 2acb461f086679a29aac1c326bd7d48ffeeb3ebe310629f9db4e3c861555346e |
| guide/cli-for-ai/05-cheatsheet-and-troubleshoot.md | 6e81b3229195c49bd3c6b449347677425d2d5c04b59277039c712fdda5b68769 |
| guide/cli-for-ai.md | 8e5c0b0b64caf49396b92ebc76b81c6022cbc1c6fc70b3a949502ca9124df8a4 |
| package.json | 8aac7ec9d56c321fb59bdfe939c9dea0c2271e34c51dc449f32db25ddba80004 |
| references/api.md | 8b738599b83c79711c2ee0a4eb62d0be7cc4e8f483efae8b31c6f6845dc78775 |
| references/batch-routing.md | f80b158725a99456723b7c0cc7354c01e416ca3352957399e6b454d5430d2050 |
| references/bringup-troubleshooting.md | 3a49cb43089e020f757f3defe03368fd42214e2ef9f0e043d7569ce93a53d9ed |
| references/cli.md | c8ae453a15aa54211038859101d8702a183f8d108dc5aeaf18d7bdce4c37e21c |
| references/component-cost.md | d2a9041b4fc87ec77333b900c656b65d7a53acc5bd72a27c5fd1562f92cfde09 |
| references/design-record.md | 53c8729554e6e9851434735f4969a170868acac239f33290d43f4c5c81f6ceab |
| references/dfm.md | c8984b3bef61a435d703c4c0f69ad585d6c6ed62604863330346dd15b225592d |
| references/e2e-regression.md | 0b379aad95e232ddf4b70943780a5caada61726397903f52438a21f781fa85c9 |
| references/electrical-audit.md | 4a2ca2e176b40272cbd226e6efaa0383b1c19e9f145ab6c12790746a0bed8509 |
| references/emi-emc.md | 76d1d37616cb04c9f7114070024679e0d3d9b31af579840cd64afaee830041be |
| references/engineering-calc.md | 59fce7f51f82cd0e771b38a09efc94a497d899ad4f5bf1a278e928ee377335f9 |
| references/errors.md | f1424109a61f11eb4c440992a437e312e73cfcee4ba98a89dc0fc0537b87c18e |
| references/interfaces.md | 57d2d5fe766bb1f99f31189c8035ee83d3ea32e0b8ce3c7c2428e249041b38c4 |
| references/jlc-stackup-impedance.md | 0b455bfcf40cbd39eb4705e2abf72fc6cd869e75e8d9d8fbdf2b469aa8a5ef21 |
| references/kelvin-sensing.md | 5536ff57096c8645853fad317fd03e714113d5bd10f1dbd3786cdc9b16bf7810 |
| references/known-limits.md | 924909f407a2312feee07289d1be35982693067f0bd5d374f3afd4103de5885c |
| references/layout.md | 95fd09307299947266efcd38975f85a743d4a4ee677997ec54a28f9a6167e9b6 |
| references/manufacturing-signoff.md | 29c690f0335fb826c7c9a421f9bc81f2e5a551f74e5e5a4736e6f82d469610cd |
| references/memory.md | c0ee30e0e94857187db3f5af1c51f3dba3d8646c14e5b9e5d28e75404993b76e |
| references/multi-sheet.md | 8dafbd7565a433fad569f096d34468182d80cbdfa699ce17a426c25aa8df5d32 |
| references/multilayer-design-rules.md | 1353b2fc6e617d8135f867a7b36e52336efd94ae5dfa1c74febb7d819d1a88dd |
| references/pcb-design-pitfalls.md | db575dc8d4818ab1b7ddc2467c7e38289b708d1adaff5c8c0a7bb0d5d9b49349 |
| references/pitfalls.md | ae87613a3869231eb0e8d2b5eb6b8a59393ed54eb1db151eeb1df15df82ef489 |
| references/power-modules.md | ee807030f04c542804cc35acf73c2c55c9e71e04fa5ae8528244373f28fe8ca6 |
| references/power-return.md | 156f33be7584bf29f3b4b8fa61a8afe81efbf3e73735ce3314fe577442710062 |
| references/pre-design-ledger.md | c02dc72dadeed5f1f15c562996a37db2d6e2a5b169afe7ac370f753cf7d98983 |
| references/quality-gates.md | 12e756a0b440f44aa103f97a628e43ae36976eaa9c8e796ac0d56e6334db7097 |
| references/quick-ref/dmt-and-eda.md | deed5fbc0a856d066a1f68b299f323260230fa5d54a876f03efb272f1d213bf8 |
| references/quick-ref/lib-and-sys.md | f59d940f6a75d458b0ee1c1ecfdebd84911e46cd900f9d2cd3deca668eb6294f |
| references/quick-ref/other.md | b1d38178b25e21757bc80ebb88e407a87521aa0aabd34eb0f35c0e7c9e7a40ec |
| references/quick-ref/pcb-doc-drc-layer.md | ddff75558e66e1ac5e0ab5618032ae38f75cfab10229130f8d8ddab56f06c7cf |
| references/quick-ref/pcb-primitives.md | 19bdca7e25c4038e97ce70715f3caf6d1a71fd8540a850fbb06987c46e8510aa |
| references/quick-ref/sch-api.md | 4931f22dfa04b27255cb3ad889802cdf1218022e654ea9879ff4ca69f4354d2e |
| references/routing-guidelines.md | 33b373fba2a97f827fe7441b1b3f9946c0104b31665314afb8a2d339bb66a0d8 |
| references/schematic-copy.md | cdf7abe1f161aca48cf4f3c7447b1f52d3bbb2b7b92c8fc8872a98f2e3fa8b2d |
| references/schematic-from-image.md | 2af0fb117df7073f6188cbb63d274ebc076027241e0346a5578ecefaef40b16e |
| references/schematic-rules.md | a0b39a3ae3698b9688572e69016d8d4932bd71dc154c3c8c096669d9babd9c55 |
| references/stackup-2-6.md | a3f90291b1bb7f659395dc05f830563afaa4a1377fd8ab16be72c76bd9c14182 |
| references/start-and-resume.md | d441c622ae10308f425d670de6cf35157545d04db216f385a422dd7f66760598 |
| references/tools-reference.md | da51a25f872c718b589de27833736051ed8a9f1c08ff1b67af005a22cdec04ff |
| references/upstream-distillation.md | 567a2a21b856ba4d89dc66de2a7f01cda6c9eb04ab653c41dd739a9de1b23176 |
| references/verification-ladder.md | 5953e1d833ead7c67c24143f5993fb49b742de94097be0bc136fd041365cfb59 |
| references/_quick-reference.md | 88358ebb255067c7bdaab1afef772df126f6638e67612307abd065ea9583c9e8 |
| rules/design-rules.md | 4190763e9ac05b9f8d1f8fc7acf3779dc11cb314e09958b2140395321af69483 |
| rules/jlc-stackups.json | 5cbac1e68b2b5bef72d074d6e164e4f94516178bf2d4bcedc01a5783807535eb |
| rules/tuning.md | 345bf8d175f2806c14fc8c9721be44149faf538a91ffc526025b6087686dc7a8 |
| scripts/detect-easyeda-cli.ps1 | 536caedd2aea1c3d2bf9d82c26586e78971acb51b4663823f3d5cfd1677b54ef |
| scripts/js/add_component.js | cca3cfbf8a431aea2a78830ddb689fd449f558db8d43c7cf63e2aef5f2ede363 |
| scripts/js/create_project.js | 9c468f24e0902cc5d8dbb2c858f82ad250baee2ddfb959ca0183244764de9044 |
| scripts/js/export_bom.js | e371de94c284b26d1d24b0551022bbef9ad2fcde06fdf618ec4b139cd0096587 |
| scripts/js/export_gerber.js | 5985f369e5280f6dfe46e149bfe1693f9c6e838cc04e89e3bada1759bc1da35d |
| scripts/js/export_pnp.js | 03f776049f760f30239c90d52bb5bc4507c29750ac867e0d96ba3a9cc4a3ba46 |
| scripts/js/highspeed_check.js | 2fc0b3b6087413ba1940b4f130b4e733cd302b78b09f41498af66b60e908bc68 |
| scripts/js/inspect_to_inventory.js | 549f167d87d19f1a61c19304d79613d5806abcf61d597c4d81999fb9a0b1c77d |
| scripts/js/pcb_calc.js | e822508e6c2aa086c00193b85f32399a18cd0099ac7d3a2e450d92f2ef45844b |
| scripts/js/pcb_delivery_check.js | 03818d0e7ee5401e01a3d40cacd7a40ff8d4fb8de55f22bb3e3beb517e455f8d |
| scripts/js/pcb_diffpair.js | 7223db3e923af317bd85a4e452fa68cc27f35db9c26173a4039e68712820bba2 |
| scripts/js/pcb_inspect.js | a9779ced5a2ecc894d8072f92721d81c5909c6c0b47176b36d1f6bde26ca607c |
| scripts/js/pcb_junction_audit.js | 0591df2145354cffce65021d2824d6c44244a9cf69a3b26de537d7e9824c9632 |
| scripts/js/pcb_pour.js | bfd014b13bb0d887fecf01c3ad29c833af8f5c0e5cd95858d7009982054340e4 |
| scripts/js/pcb_review.js | 739016aff4fe65e2b8d7577fb2e24b7c6c3f1868dc432cf8723f633b0c5ad452 |
| scripts/js/pcb_route.js | 6cf19fb2df96578b6dd3f6a1a6643dd47a0ad822452103a1e30fcd21bfeeafcc |
| scripts/js/pcb_route_gate.js | d90defaf519146429c2704e593b4852afb493aec2bc495f43608c96f6f0fc074 |
| scripts/js/pcb_rules.js | 053ca6d38931a2134fc15b89e0fe00c8b2b7aebd5f4203bd7695bc2d63371edb |
| scripts/js/pcb_stitch.js | 24de972c7053bbd1b43fa3a52ddea93dc2340bba53eadbe7fa670e9a46e7a9d2 |
| scripts/js/run_drc.js | d42ce2fe9186dfcf5d1cbc2b4ff46f0a1e7cc5b3eddcfb20b7e884cc4c2424a5 |
| scripts/js/sch_probe_parts.js | 01efe6a33b29021520315bd7c50b458c9cf022fe247a7275b92f531ad09bdfd4 |
| scripts/js/skill_doctor.js | 0dc572b65a0c0caa987300c5614156a6c8cc89715821a10fb3b7814dc1811ca8 |
| scripts/js/wire_schematic.js | 0909b3e9003b98ebe835522e5739a0553b2ba165c8a27eca99489481dd6f33c9 |
| scripts/lceda-e2e-regression.ps1 | 6730aef2f78ea2274e25aa917b7812842d8f6e15bab89a5abdf9ab227235b3d1 |
| scripts/lceda-pcb-e2e.ps1 | 543cb0194a5632a898d80292dbf4098eb5fe056bbb6d04afe06d0bcdcfe3dc69 |
| scripts/lceda-run.ps1 | 2a3353de056d4db90f357de318697a311b7013325b24a01f7739b087b4fef950 |
| scripts/test/check_consistency.js | 8e845251aa472988d273d4241f6971536dac688184f52da6f847e875b2c10d7d |
| scripts/test/highspeed_bus.mock.js | cf37b976c98ba21ee099c0110c810e671ad1f2148e94dc7e4eeaaf79f4d5491b |
| scripts/test/pcb_calc.mock.js | 0f1b21bde39e9657ec5aef916a112e951fac76ffca1e39fa5ec7c4024af8af18 |
| scripts/test/pcb_route_solve.mock.js | 9499d13a2ac225c60f84c59e6858632ca61304c477deaacba2d9a70084331c91 |
| scripts/test/pcb_tools.mock.js | 822d3829d3172fc3fdae14826f070f7b32ddcbee2cd0c9ea381a12966fa8c38b |
| scripts/test/sch_from_spec.mock.js | 29e6ef8e14b4359bb0fe2896acb68d851ec46e29bf5972a4b417f52b9ae8839c |
| scripts/test/v51_fixes.mock.js | e6741f28eb4e6ce0bb6715206e7d2d35e4f53e34639275932582f1f5e1c6821b |
| scripts/test/v53_upgrades.mock.js | 1b2a702c2ea990136842c28688779309dcaebda8531584bf3438a89e6c2bc1fb |
| scripts/test/v54_upgrades.mock.js | 5372c3723bb108e8d0c20e01c0b9d4d31b60dd24b6acea11244399a3e0e0ec29 |
| scripts/test/v55_wave1.mock.js | 32f555d5cbeac59c2351f2ee2ae83a66ee4ca54fe56485e66c0456b90b98b972 |
| scripts/test/v55_wave2.mock.js | 1eec95b75e8e94b41ee243c0a4fcd05a40d67b9c8f693ddf3d19be8586131f85 |

