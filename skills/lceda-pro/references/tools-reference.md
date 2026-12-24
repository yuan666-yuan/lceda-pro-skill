# lceda-pro 工具参数详解、配置表与已知限制（v5.6.0）

> 本文件收纳从根 `SKILL.md` 移出的逐工具细节、profile 配置项与已知边界，按需查阅。日常快速入口与强制约束见根目录 `SKILL.md`。

## 1. 原理图设计/抄画（`sch_probe_parts` + `sch_from_spec` + `spec_draft_validate`）

- **批量探测（v5.5）**：`sch_probe_parts` 接受 `parts: ["C8734", { query: "C14663", designator: "C1" }]`，一次并发返回真实 UUID、封装、排序后的全部引脚号/精确引脚名（可选 `includePinCoords:true` 返回符号局部坐标与出线边），同料号自动去重；`sch_from_spec` 在 `PIN_NOT_FOUND` 时直接附带模糊最接近候选引脚列表。

- 完整规格见 `references/schematic-copy.md`；看图生成 spec 草稿见 `references/schematic-from-image.md`；示例见 `examples/sch-spec-example.json`。
- `library` 推荐立创 C 编号（如 `C25744`=0402 10k、`C25804`=0603 10k、`C14663`=0603 100nF、`C8734`=STM32F103C8T6；注意 `C1523` 是 1nF 电容不是 10k 电阻）。
- 引脚格式 `"R1.1"` 或 `{"designator":"R1","pin":"1"}`，先按 `pinNumber` 再按 `pinName` 匹配。
- `layout`：`explicit` 用 `x/y`（锚点，0.01inch，y 向上），`auto` 按网络聚簇自动排布。默认吸附 10 网格（`options.snap:false` 关闭）。
- `wireMode`：`hybrid`（默认，电源/地用 `addNetFlag` 网络符号；需客户端 v4.1.83+，低版本自动退回短引线+标签并 warning）、`wires`、`labels`。
- 大 spec 用 `specFile`（绝对路径）避免命令行长度/转义问题。
- **多页/多单元/契约/几何（v5.8 第10段）**：`options.multiPage:true` 时 Bento 分区溢出先自适应 A3，仍溢出自动拆多页并给逐页 `pageSpecs` + 跨页同名标签，拆分网表与单页等价才放行（真实图页创建/逐页落图 UNMEASURED，按 `pageSpecs` 逐页调用并用 `page` 指定图页）；多单元器件写 `components[].units:[{suffix:'A',pins:[...],x,y},...]` 展开为 U1A/U1B 共用位号独立放置（排阻/分段连接器同理）；生成前自动生成引脚级连接契约（带 spec 哈希，stale 不许验新图），生成后核对见 `data.verification.contract`，`sync_to_pcb` 传 `contract`+`measuredNetlist` 做 sync 后核对（未传引脚级网表标 UNMEASURED）；独立几何校验（导线穿本体/标签压线/结点分支/文字包络，与生成器无共享几何函数）见 `data.verification.geometryCheck`；文字框为每字符 7 单位估算，实测 bbox 未核实标 UNMEASURED。
- **已验证外围电路块库（v5.8 第10段）**：`references/circuit-blocks/` 下 6 块（CH340 USB 转串口、ESP32 自动下载、Buck、LDO 3.3V、RS485、USB 防护），每块 JSON spec + `.verification.md` 验证记录；入库须过网表校验+零碰撞门禁（`scripts/lib/circuit_block_lib.js` 的 `validateCircuitBlock`），调用只能改端口映射与位号，改块内连接必须显式报出。实机验证 UNMEASURED。
- **必看核对**：`data.verification.netlist.ok === true` 且 `attempted === true`（`eda.sch_Netlist` 小写；`sch_SourceNet.getConnections` / `sch_SourceDrc.check` 未实现）。

## 2. PCB 关键工具运行细节

- **板子规格**：尺寸/层数/叠层铜厚一律从当前 PCB 读取（`pcb_inspect.data.boardSpec`、`pcb_route_plan.data.board.stackup`），绝不向用户索要。
- **`pcb_place`**：显式坐标优化 + **v5.5 `zones` 功能分区约束**（`{ id, rect:[minX,minY,maxX,maxY], designators/patterns, edge, marginMil }`）+ 合法化（不调用官方 `autoLayout`）。非 dry-run 写回门禁查 `overlap.pairs`、越界与 `keepoutViolations`（含安装孔硬禁区）：任一 >0 返回 `PLACEMENT_NOT_LEGAL` 且零写入；dryRun 只报告。`ratlines.before/after` 来自官方 `getRatlines`。
- **`pcb_route_plan`**：只读（建议配 `lceda-run.ps1 -OutFile <path> -Summary` 落盘防撑爆上下文）。产出 7 类网络分类、IPC-2152 载流估算、`board.planRules`、`powerCandidates`、`routeContext`。
- **`pcb_route_solve`（离线 Node 求解器，v5.5）**：
  - 默认 `viaClearanceStrict: true`、`heuristicWeight: 1.25`、`corridorFirst: true`、`ripUp: true`（含剥洋葱重排）、`autoNeckDown: true`（粗线进窄焊盘自动渐缩，参数 `minNeckWidthMil`/`neckDownMaxLenMil`）。
  - 支持 `guidedRoutes`（关键网骨架引导：`{ net, widthMil, layer, from, to, waypoints, lockLayer, waypointToleranceMil }`，优先布线且不参与 rip-up）和 `options.autoBatch: true`（按空间聚类自动分批 + `cropMarginMil` 外扩裁剪障碍物）。
  - 无 `guidedRoutes` 且无 `allowBusGroup` 时，关键网默认拒解并标 `manualRequired`。
  - **v5.8 第 9 段（上）差分耦合 + BGA 逃逸**：`diffPairs:[{id,pNet,nNet,pFrom,pTo,nFrom,nTo,widthMil,pitchMil,layer,centerWaypoints?}]` 恒定中心距同层成对候选 + 相位凸包补长，报告 `coupledDiffReport`（耦合段间距偏差、skew；扇出/凸包段不计入间距统计并标注 `measuredOn`）；`options.allowCoupledDiff` **默认关**，关时整对 `manualRequired`。`bgaEscapes:[{id,pads,pitchMil,escapeDirection?,escapeLayers,widthMil,clearanceMil}]` 支持 ≥3 排逃逸（外排直出、内排 dog-bone 落孔+内层通道），候选只到阵列外逃逸点（`escapeOnly`，不是整网布通）；`allowViaInPad` **默认关**，显式开启必报树脂塞孔/电镀填平工艺成本警告且只作兜底。
  - **v5.8 第 9 段（下）river + gloss**：`riverGroups:[{id,nets:[{net,from,to}],pitchMil,widthMil,layer}]` 整束同向等距候选，报告 `riverReport` 组内长度散布（不做蛇形等长）；`options.allowRiverRouting` **默认关**。`options.gloss:true` 布后消除可压缩小折线，`pushAndShove:true` 时挡路异网候选段可整段平移让位（间距/禁布校验不过就放弃）；`glossReport.connectivity` 给出收光前后端点多重集哈希证明连通性不变。以上全部只产候选，须 `pcb_route dryRun:true` + 人工确认；实机/官方 DRC 均 UNMEASURED。
  - 参数详解与分批协议见 `references/batch-routing.md`。
- **`pcb_route`（手工落线与实心铜皮器，v5.5）**：
  - 接受显式 `routes` / `vias` / **`fills[]`**（支持 `rect:[minX,minY,maxX,maxY]` 或 `points`，调官方 `eda.pcb_PrimitiveFill.create`，可选 `thermalVias:{spacingMil,marginMil,holeMil,diameterMil}` 自动避障打散热/过流孔）。
  - **异网间距/短路拦截 + `suggestedFix` 偏移向量**：校验线-线、线-焊盘、线-过孔、过孔-铜、孔-孔、**铜皮-焊盘/线/孔**；违规默认返回 `CLEARANCE_VIOLATION` 并附带 `{ dx, dy, shiftMil, hint, suggestLayerSwitch }`。
  - **v5.8 P0-B 两档 DRC**：旧 `clearance` 继续表示 fab floor；`engineeringClearance` 按项目 Safe Spacing 的 track/pad/via/throughHole 10 对矩阵逐对判定。必须看 `dryRunGate`：矩阵缺失或不完整时为 `UNMEASURED`，不得把 fab PASS 当项目 DRC PASS。矩阵 `UNALIGNED` 时 apply 须显式传 `confirmUnalignedDrc:true`，否则返回 `DRC_UNALIGNED_CONFIRMATION_REQUIRED` 零写入；`confirmed:true` 不替代该确认，真实矩阵形状仍 UNMEASURED。
  - **可选官方 DRC 与飞线口径**：`runDrcAfterApply:true` 在落线后执行官方 DRC，`officialDrc.violations[]` 尽可能映射 `routeIndex/viaIndex` 并给 `suggestedFix`。`remaining.rats` 保留原始回读；真实非零数看 `realRats`，`zeroLengthGhosts>0` 时必须以重开回读为准。
  - **增量补线**：`onlyMissing: true` 自动跳过已无飞线网络及画布已有重复段/重复孔（`skipDuplicateSegments`）。
  - **分类覆盖**：BOOT strap 不再仅凭名称加粗为 switching；JTAG/SWD 为 `lowSpeed`，线宽/过孔与预算同普通信号，不套高速 3W/回流规则。`netClass` 与 `profile.netClass` 支持精确/正则覆盖，显式 args 优先。
  - **可选泪滴**：`teardrops:true` 为 pad-track/via-track 生成四点梯形，默认长度 ≥12mil/2W 且锥角 ≤45°；dryRun 只计划，密脚或异网铜皮溢出逐项跳过，不强行覆盖。`applied.teardrops` 独立计数，可交 `pcb_delivery_check` 核查覆盖率。
  - 支持 `clearExisting:true`、显式 `viaType:0`、7 项美学/SI 预检（`strictQuality:true` 强拦截）。
- **`pcb_diffpair`**：创建 PCB DRC 差分对定义（beta），不覆盖冲突。实际差分布线与等长须手工或经 `pcb_route_solve`（`busGroups` 显式 opt-in）生成候选、经 `pcb_route` 校验并人工确认后落线，**严禁调用官方自动布线引擎**。
- **`pcb_pour`**：2 层默认 top/bottom GND；4 层默认 top/bottom/inner1 GND + inner2 主电源，20H 内缩；分级 EMC 禁布（天线/晶振/电感/安装孔，不误判排针 `H1/H2`、塌陷本体不盖盘）。
  - `proposedRegions` 支持 board_setup 的 `polygon.source` M/L/Z 或 R、points、rect，按 pour/keepout 和指定层创建；dryRun 先报面积/层/重叠，非 dryRun 必须 `confirmed:true`。非法/自交整批拒绝，写后回读 ID。
- **`pcb_stitch`**：自动化 GND 缝合孔（`gndPadVia` / `islandRecovery` / `returnVia` / `perimeter` / `grid`），默认 `viaType=0`、跳过 THT 多层 GND 焊盘、避让矩形焊盘与 `hole2Hole` DRC 下限。`islandRecovery` 构建 GND 岛/ratline 图并逐点报告未闭环；有真实飞线且预计无改善不写，实际无改善用官方 delete 回滚本批 via/stub。via-in-pad 默认关，显式开启且外部候选失败后才使用并标 DFM/成本 UNMEASURED。
- **`pcb_review`（43 项体检）**：
  - 包含基础 SI/PI/EMC/DFM + 高速 3 项（`busLength` / `diffPairHighSpeed` / `clockNet`）+ `capBody` / `parallelSpacing` + **`weakJunction`（第 37 项同网擦边弱接头）** + **`danglingStub`（第 38 项悬空残尾/重复回头线）** + v5.8 新增 5 项：**`splitPlaneCrossing`（第 39 项跨分割参考面）**、**`acidTrap`（第 40 项酸角）**、**`creepageClearance`（第 41 项按电压爬电/间隙，电压数据缺失标 UNMEASURED 不猜电压）**、**`thermalViaDensity`（第 42 项散热孔密度）**、**`impedanceDiscontinuity`（第 43 项阻抗突变：线宽突变/参考层变化/焊盘下未挖空）**。平面分割/电压/参考层/antipad 数据经 args（`planeSplits`/`netVoltages`/`referenceLayers`/`antipads`）传入，缺数据项列入 `data.reviewChecksV58.unmeasured` 不进 findings。
  - 已支持 `pcb_PrimitiveArc` 与含 `ARC` 复杂折线离散化、`trace-pad`、`pad-pour`（已铺铜区）及铺铜间距规则检查。仍不能替代官方 `run_drc`。
  - **阶段阈值预设（`stage/projectStage`）**：内置 `prototype`（minAnnularRingMil 4、密度 0.10–0.65、对齐比 0.4、diffPairMaxSkewMil 50）与 `signoff`（minAnnularRingMil 5、密度 0.16–0.56、对齐比 0.6、diffPairMaxSkewMil 30、silkMinFontSizeMil 32）开箱可用；两份 design-profile 同步带 `review.stages`，profile 可逐项覆盖。不传阶段默认阈值不变；`failOn` 两档均不放宽。未知阶段返回 `UNKNOWN_REVIEW_STAGE`。
- **导出三件套（与 `tools.json` 逐项一致）**：
  - **`export_netlist`**：必填 `outputDir`；可选 `source`（pcb/schematic，默认 pcb）、`fileName`（默认 Netlist）、`netlistType`（默认 JLCEDA_PRO，枚举值 UNMEASURED，结果带 `netlistTypeStatus`）、`board`。官方 getNetlistFile 落盘后 `exists=true && size>0` 才成功，失败给 UNMEASURED 与 `manualExportPath`。
  - **`export_step`**：必填 `outputDir`；可选 `fileName`（默认 Board）、`autoGenerateModels`（默认 true）、`board`。官方 get3DFile 导出 STEP，落盘存在且非零才成功。
  - **`export_pdf`**：必填 `outputDir`；可选 `source`（pcb/schematic，默认 pcb）、`fileName`（默认 Board）、`outputMethod`（默认 MULTI_PAGE_PDF，枚举值 UNMEASURED，结果带 `outputMethodStatus`）、`showOutlineOnly`（默认 false）、`displayAttributesAsMenu`（默认 true）、`watermark`、`graphPageConfig`、`board`。原理图 PDF 路径 UNMEASURED，只给手动导出路径。

- **`pcb_delivery_check` 可选软门禁（v5.8 第10段）**：输入带 `bomLines`（含 `priceTiers` 阶梯价/`extendedLibrary` 扩展库标记）、`boardQty`、`smtChangeFeePerPart`、`interfaces` 时核算 BOM 阶梯价+SMT 换料费、空白板 USB 首烧预警（有 MCU 无下载桥/DFU）、标准接口线序与防反插清单，结果在 `softGates`；软门禁只出 warning/info 不改变交付判定，价格/清单数据缺失标 UNMEASURED 不编价格。`softGates:false` 可关闭。

## 3. 配置档（`rules/`）速查

- 默认档：`rules/design-profile.json`（2 层）、`rules/design-profile-4layer.json`（4 层）。
- `lceda-run.ps1` 自动深合并默认档与 `-ArgsJson` 中的 `profile`；`-ProfileFile` 换档，`-NoProfile` 关闭。

| 调整目标 | 配置路径 |
|---|---|
| 各网类线宽 / 大电流正则 | `widthMil.*` / `netPatterns.highCurrent` |
| 过孔尺寸（孔/盘 mil） | `via.*`（signal 12/20、power 16/28、highCurrent 20/36） |
| 去耦/晶振距离与晶振总长 | `placement.decouplingMaxDistanceMil` / `crystalMaxDistanceMil` / `review.crystalTraceMaxLengthMil` |
| 模/数地桥接网名 | `netPatterns.analogGround` / `netPatterns.digitalGround` |
| 禁布器件与规则类型 | `pour.keepout.componentPatterns` / `layers` / `ruleTypes`（`[5,7]`） |
| 高速/差分/审板失败门禁 | `netPatterns.highSpeed` / `diffPairs` / `review.checks` / `review.failOn` |

## 4. 已知限制与证据边界

- **离线 vs 实机**：离线 Node 测试覆盖全部工具逻辑与 5 块合成基准板；真板实机回归请使用 `scripts/lceda-e2e-regression.ps1` 在隔离副本上跑完整闭环并与黄金基线对比。不要把离线 mock 或部分实机当作全链路保证。
- **全零依赖 Node 工具链**：全部 32 个工具均通过零依赖 Node / 官方 `lceda-pro` CLI 运行，不依赖 Python；日常高频离线检查直接跑 `node scripts/js/*.js`。
- **物理 SI/EMC 仿真**：本 Skill 提供几何/等长/间距/3W/过孔/回流检查与 IPC 估算公式，**不做**三维电磁场/信号完整性/阻抗实测仿真；高速阻抗与叠层必须以板厂叠层报告和实测为准。
- **API 现查**：写扩展代码时优先用 `lceda-pro doc api --search/--class-name` 或 `lceda-pro doc format --search` 核对当前客户端真实签名；高频类见 `references/quick-ref/` 分片。
- **headless 截图**：headless 下 `zoomToRegion` 可能不生效，截图仅作人工参考，不作为坐标验收依据。

## 5. v5.6 新增（`pcb_calc` / `skill_doctor` / `detect-easyeda-cli.ps1`）

- **`pcb_calc.js stackups [--layers N]`**：列出 `rules/jlc-stackups.json` 的 22 套嘉立创叠层预设（h/Dk/外内铜厚）；
  `z0` / `zdiff` 新增 `--stackup <代码>`，仅外层 `microstrip` 自动带出 `h/t/er`；显式 `--h/--t/--er` 会覆盖预设。
  `--type stripline` 仍要显式几何（不套 `--stackup`）。`stackups` 让命令总数变为 15（原 14 项不变）。
  预设只是设计初筛；`z0`/`zdiff` 仍是近似式，详见 `references/jlc-stackup-impedance.md`。
- **`skill_doctor.js --live`**：优先探测**运行中编辑器**同一安装目录的 CLI；新增 `lceda.source` / `running`、`doctorVerdict` 与 `gate`。
  doctor 严格判据：退出码 0、信封 `ok`、`value.connected`、`value.versionMatch` 均为 true，且 `value.resultChannel` 不为 false。
  加 `--strict`（隐含 `--live`）时该判据不通过或未找到客户端 → **退出码 2**；不加 `--strict` 的 `--live` 仍只报告、退出码 0。
- **`detect-easyeda-cli.ps1`**：`-Doctor` 现在多输出 `exitCode` / `versionMatch` / `resultChannel` / `passed` / `reasons`，
  并优先选运行中的编辑器；`-Text` 会打印「发现来源」。它用 `System.Diagnostics.Process` 取可靠退出码（`Start-Process -PassThru` 在本机对 `lceda-pro.exe` 取不到 `ExitCode`）。
- **安装态修复**：`skill/package.json` 固定 CommonJS 作用域；插件根仍为 ESM。这样安装为 ESM 插件后 `node scripts/js/...` 才能直接运行。
