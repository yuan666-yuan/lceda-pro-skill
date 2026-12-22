# lceda-pro v5.7 四面升级说明

本文记录 v5.7.0 的算法契约、默认参数和验证边界。实现仍只使用官方 `lceda-pro` CLI 与零依赖 Node；没有引入 Python、第三方 Node 依赖或工程文件直写，也没有新移植 `agent-eda-flow` 代码或数据表。`pcb_board_setup` 为适配 invoke 环境而复用本 skill v5.6 已有叠层数值，已在源码保留上游 MIT / Copyright 2026 Jeason Liu 署名。

## 1. 不变的安全边界

- 不调用官方自动布局/自动布线；布局只通过显式器件坐标写回，布线求解器只生成候选。
- 电源、地、大电流、开关、模拟敏感、高速、差分和晶振等关键网仍默认 `manualRequired`；只有既有 `guidedRoutes` / `allowBusGroup` 显式通道才生成候选。
- 所有候选仍须经过 `pcb_route dryRun:true` 的异网间距/短路门禁，再由人工确认落线。
- `suggestedReturnVias` 只是建议，不会混入 `vias`，实际打孔仍走 `pcb_stitch` 或人工流程。
- `pcb_board_setup` 默认 `dryRun:true`；板框创建、DRC 规则写入与功能框标题的官方 API 实机可用性均为 **UNMEASURED**。

## 2. 布局：旋转、精修、拥塞与多候选

### 2.1 优化顺序

原有 restart 力导向、stickies、连接器贴边、zones、天线排斥与合法化流程保留。v5.7 取前 `placement.topK=3` 个 restart，分别执行合法化、既有旋转后处理和确定性精修，再按同一个真实代价函数升序排列 `candidates`。`candidateIndex=0` 选择最优项，也可显式选择其它候选。

精修移动集为单器件平移、两器件交换、合格 IC 旋转 90°。`allowIcRotation` 默认改为 `true`；锁定、`fixed`、天线和连接器不会被当作普通 IC 旋转。旋转后重新计算焊盘坐标、courtyard 与 stickies 几何。输出 `rotatedIcs` 记录位号和前后角度。

### 2.2 代价与单调兜底

总代价包括：加权 HPWL、飞线交叉、拥塞、硬违规、stickies/去耦/晶振距离。硬违规使用大惩罚，正常优化结果仍必须零重叠、零出框。精修前保存当前最优合法解；最终同口径代价变差时回退并写 `refinement.reverted` / `warnings`。

默认参数（2/4 层 profile 与脚本内置 fallback 一致）：

| 参数 | 默认值 | 理由 |
|---|---:|---|
| `placement.topK` | 3 | 比较多起点而不把 8 个 restart 全部做昂贵精修 |
| `placement.refinement.iterations` | 240 | 小中板离线精修的确定性工作量上限 |
| `placement.refinement.maxTimeMs` | 1500 | 每个候选有界；超时返回当前最优合法解 |
| `initialTemperatureMil` / `cooling` | 80 / 0.985 | 允许早期跳出局部最优，后期趋稳 |
| `translationRadiusMil` | 80 | 精修局部几何而非推倒重排 |
| `costWeights.overlap/outOfBounds` | 1e9 | 重叠和出框不可由 HPWL 收益抵消 |
| `keepout/zone/edge` | 1e6 | 保留禁布、分区与贴边硬约束 |
| `decouplingDistanceMil/crystalDistanceMil/stickyDistanceMil` | 0.5/0.8/0.08 | 电气关键距离优先于一般 stickies 微调 |

相同输入、相同 seed 与配置应产生相同布局；耗时字段和实机 API 回读不属于纯几何确定性输入。若精修前已是合法解，wall-clock 截断时统一提交精修前最优合法解，`refinement.revertReason='time-limit-deterministic-fallback'`，提交的精修计数清零；若初解非法而精修已找到合法解，超时保留当前最优合法解，绝不换回非法初解。`save:false` 的 persistence 为 NOT_REQUESTED；保存返回 false/异常时返回 SAVE_FAILED 和部分写入证据。

### 2.3 拥塞预估

`placement.congestion.cellMil=200` 将板框分箱；网飞线段经过的箱累计需求，按箱内扣除器件占用后的面积与 `routingPitchMil=12` 估算容量。报告 `max`、`mean`、超容量和最热 5 箱，并将超容量计入代价。

**这是布局阶段的启发式需求/面积预估，不是实际布线结果，也不是已验证布通率。**

## 3. 布线：协商、QFP 逃逸、回流孔和蛇形

### 3.1 PathFinder-lite

`options.negotiation` 默认 `true`。在既有 A* / rip-up 上增加固定板框原点的 history 网格：争抢格点每轮增加 `negotiationHistoryIncrement=1`，history 只增不减；边代价使用原代价乘 `1 + historyWeight×history`（默认 0.35），再加 `presentPenaltyMil=40` 乘当前占用冲突数。轮次仍受 `ripUpRounds` 限制，关键网和骨架引导网不参与 rip-up，代价不降仍回滚。

`stats.negotiation` 增加 rounds、historyCells、maxHistory、accepted、rolledBack 及逐轮 history 摘要。`negotiation:false` 是 v5.6 兼容总开关：关闭本版协商与默认后处理，也不新增 v5.7 输出字段。autoBatch 同样执行严格兼容对照；开启新功能时汇总各批 negotiation、suggestedReturnVias 和 returnViaMissing。

### 3.2 单排 QFP/SOIC 成组逃逸

`pcb_route_plan` 将同器件、同侧、密间距引脚作为一组分配逃逸锚点，锚点互斥并按引脚顺序不交叉；无法分配的焊盘进入 `escapeFailed`。求解器把逃逸段作为候选路线的一部分，从逃逸端点继续 A*，首段方向继承逃逸方向。profile 默认 `padEscapeGroupMinPins=4`、`padEscapeDensePitchMil=50`、`padEscapeRowToleranceMil=3`、`padEscapeLengthMil=0`（0 表示沿用既有正交出线长度）、`padEscapeDirection='straight'`，可改为 45° 斜出。

本版只处理单排周边引脚；BGA 内圈多排逃逸和盘中孔留到 v5.8。逃逸候选仍不是落盘结果。

### 3.3 回流孔伴随建议

默认 `returnViaSuggestions:true`、`returnViaMaxDistMil:80`、`returnViaMinSignalVias:2`。高速/差分显式候选及达到换层次数阈值的普通网，会在合法几何位置生成 `suggestedReturnVias`，包含地网、坐标和距信号孔距离；找不到位置时进入 `returnViaMissing`，不会硬塞。

源码核对：v5.6 的 `review.returnViaMaxDistMil` 在 2 层档为 80mil、4 层档为 70mil；v5.7 求解器建议按本指令统一以 80mil 为默认，可显式覆盖。未修改 `pcb_review` 或 `pcb_stitch`。

### 3.4 135° 梯形蛇形

`serpentineStyle:'trapezoid135'` 为默认，`'legacy'` 保留旧算法。梯形段只允许正交/45°方向和不超过 45°的转角，相邻蛇形间距至少 3 倍线宽；空间不足必须报告失败，不能缩小间距硬凑。成对恒定间距耦合布线不在本版。

## 4. 原理图：零碰撞、功能框与 PinMux

### 4.1 碰撞门禁

`collisionGate:'error'|'warn'|'off'` 默认 `error`。审计器件本体、导线与器件/异网引脚、标签/电源符号，以及位号和值的估算文字框。器件重叠和导线穿异网引脚是 error；文字贴近等是 warning。`collisionReport` 返回 errors、warnings、counts 与对象坐标。

文字框按字符数、字体高度和宽度系数估算，**估算不等于客户端实测文字尺寸**。`explicit` 未显式指定门禁时只 warn，不打回用户坐标；`auto` 默认 error，并按 `autoRetryGapScale=1.5` 自动重试一轮，仍失败则返回清单。

### 4.2 Bento-lite 功能框

auto 布局按信号聚簇和器件类别分为 POWER、CONTROL、INTERFACE、ANALOG、DRIVER；`components[].block` 显式指定优先。输出 `blocks[]` 的名称、成员位号和包围盒，检查框间重叠与页面溢出。溢出给扩大 `pageBounds` 或拆页建议，不静默挤压。

框标题只通过 Source 文本 API 创建；API 不可用时只报告框坐标并 warning。标题 API 实机能力为 **UNMEASURED**。A3 自适应和多页拆分留到 v5.8。

### 4.3 PinMux 与电源完整性

`spec_draft_validate` 仅消费 spec 或 `sch_probe_parts` 提供的 `pinFunctions` / pins 元数据，不内置 MCU 数据库。网名中的 UART/SPI/I2C/CAN 等模式可用参数覆盖；同一物理脚的显式多功能占用或功能不匹配会指出具体引脚。无数据时返回 **UNMEASURED**，不猜功能。

IC 电源/地脚未接网、去耦候选未接可识别电源轨或电源轨未见同轨去耦会给出启发式 warning。该检查不能替代数据手册、ERC 或实测。

## 5. 板框、同步差异、叠层规则与板级禁布

新增画布工具 `pcb_board_setup`，工具总数 28→29。它支持矩形/圆角/多边形 outline、单位换算、旧板框保护、`replace:true`、`confirmed` 和 dryRun；输出旧/新包围盒、面积、周长、capabilities 与校验结果。已有板框未指定 replace 时拒绝覆盖。

板框创建只探测并调用官方 `pcb_PrimitivePolyline` 能力。不可用或失败时返回 `API_UNAVAILABLE` 与 GUI 手工坐标清单，状态为 **UNMEASURED**，绝不直写 `.eprj3` 或假装创建成功。安装孔只输出计划和孔边距校验。

`sync_to_pcb` 保持 `importChanges`、force/save 语义不变，新增 addedComponents、removedComponents、renamedSuspects、addedNets、removedNets、componentsWithoutFootprint。疑似改名使用同封装同位置启发式；读不到的字段标 UNMEASURED。

`stackupCheck` 对照工程 `getStackup` 与 22 套预设/显式输入，差异如实列出。`rulePlan` 使用与 `pcb_calc` 相同的阻抗公式生成计算建议，不是板厂承诺；DRC 写入先探测能力，写不了只给人工填表计划。写入已尝试但返回 false、异常或回读不一致时返回 `DRC_WRITE_UNCONFIRMED`；板框保存失败与 `save:false` 分别给出部分失败/NOT_REQUESTED 证据，不把画布回读等同于持久化。

`keepoutPlan` 包含板边带、连接器插拔净空估算，以及仅在显式声明高压网络和间距时生成的爬电计划。板边带默认使用 `board.edgeClearanceMil=40`，连接器四向净空估算默认 `pour.keepout.connectorClearanceMil=200`，朝向可由 `connectorDirections` 显式覆盖。源码核对发现 v5.6 `pcb_pour` 只能按器件类别/bbox 创建矩形区域，不能消费任意板边或高压多边形；因此本版输出对齐的 profile 片段和逐条计划，并明确 application 状态，未修改 `pcb_pour`，也不宣称这些任意多边形已自动落盘。

## 6. 本版明确不做

BGA 多排逃逸/盘中孔、差分耦合布线、总线河道成组布线、多单元器件拆分、A3 自适应/多页、高压铣槽、伴生扩展、SPICE 和实铜 LVS 均留到 v5.8 或后续版本。SPICE、实铜 LVS、实机 DRC 与实板 SI/PI 继续为 **UNMEASURED**，除非另有真实证据。
