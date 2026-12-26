# 分批布线 + routeContext 精简协议（v3.7）

目的：解决整板手工布线慢、上下文爆炸的问题。分工不变质：**关键网手工保质量，普通信号网用本 skill 自研求解器生成候选，落线仍走 `pcb_route` 显式 routes/vias + dryRun + 人工确认。**

> v3.5 更新（求解器加速 / 合法性修复）：`pcb_route_solve` 内部换成定长 TypedArray +
> 手写堆的 A*，每步只允许直行 / ±45°（转角 ≤45°，与 `pcb_route` 默认规则一致）；
> 网格原点锚定起点、终点 3×3 邻域做 45° 小连接，非对齐坐标也输出严格合法的段。
> 新增 `heuristicWeight`(默认 1.05)、`viaClearanceStrict`(默认 false)、`stats`。
> 详细基准与改动见 `CHANGES-v5.7.md`。`pads[].width/height/layerIds` 仍然要带全，
> 没有宽度会退回默认 20mil，密间距焊盘会被过度遮挡。

> v3.6 更新（rip-up & reroute）：`pcb_route_solve` 在按顺序布完之后，只要某普通信号网
> **布不通** 或 **绕行比 lengthMil / 曼哈顿参考长 > `ripUpDetourRatio`（默认 1.8）**，
> 就清空已布信号铜做一条「虚拟试探路径」找挡路的已布普通信号网（最多 `ripUpMaxBlockers`
> 默认 3 个）→ 拆掉 trigger+blockers → 先布 trigger 再按原相对顺序重布 blockers →
> 总代价（失败 1e9 + 走线长 + viaPenalty×过孔 + turnPenalty×弯折）严格更优才接受，
> 否则回滚。最多 `ripUpRounds`（默认 3）轮。**关键网（class≠signal）不触发、不可拆**；
> `ctx.lines/vias` 的原有铜是固定障碍，永远不拆。`ripUp:false` 时输出与 v3.5 完全一致。
> 新增离线基准 `scripts/test/route_benchmark.js`（4 块合成板）；详见 `CHANGES-v5.7.md`。

> v3.7 更新（高速总线，opt-in）：`pcb_route_solve` 新增 `busGroups`（`options` 或 input 顶层）：
> 同组网络整组相邻布、`layer` 同层优先、`pitchMil`、布完 `busReport` 报组内长度差；
> 超阈值对短线做 45° 蛇形补偿（相邻 45° 斜段垂直间距 ≥3W），绕不下在 `warnings` 明确说明；
> `kind:'diffPair'` 差分对同层并尝试 P 路线平移副本（等长/弯折同步）。
> 关键网（时钟/差分）默认仍 `manualRequired`；只有 `allowBusGroup:true` 且网在 busGroups 中才布。
> `pcb_review` 新增 `highSpeed` 配置的 `busLength` / `diffPairHighSpeed` / `clockNet` 3 项。
> 详见下方第 6 节与 `CHANGES-v5.7.md`。

> 强制约束澄清（v3.4 变更，需用户确认）：禁用的是嘉立创官方自动布局/自动布线
> （`autoLayout`/`autoRouting`/`startAutoRouting`/`ULTRA_FAST`，绝不调用）。
> `pcb_route_solve` 是本 skill 自己的离线确定性算法，不调用官方引擎、不碰画布；
> 它只产出候选 JSON。若用户本意是「禁一切自动生成几何」，删掉求解器即可，
> 其余分批协议对纯手工布线同样适用。

## 1. 网络分工

| 类别 | 谁布 | 说明 |
|---|---|---|
| 电源/地/大电流/开关节点 | AI/人工手工 | 线宽、环路、铺铜关系复杂，求解器默认拒绝 |
| 晶振/差分/高速/模拟敏感 | AI/人工手工 | 0 孔、等长、回流、3W 等约束求解器不保证 |
| 普通信号 | `pcb_route_solve` 候选 | 数量最多、最耗时间；审板兜底，不合格手工修 |
| 求解器返回 `manualRequired`/`failed` | 转手工 | 不放宽 clearance 硬挤 |

## 2. 分批协议（每批 5–10 个普通信号网）

```text
pcb_route_plan（全板，只读）
  -> 按区域/功能簇把普通信号网分批（同簇优先，跨簇长线放后面）
  -> 每批：
       1. 精简 routeContext（见 §3）
       2. node scripts/js/pcb_route_solve.js <batch-input.json> > batch-routes.json
       3. 看 solved/manualRequired/failed；failed 转手工清单，不重试硬挤
       4. pcb_route dryRun:true 校验候选（quality 七项预检）
       5. 人工确认本批 -> pcb_route confirmed:true 落线
       6. pcb_review + run_drc 复核本批；不合格只修/回滚本批，不动已确认批次
  -> 全部批次完成 -> pcb_pour -> pcb_stitch -> pcb_pour rebuild -> pcb_review -> run_drc
  -> 投板签核（references/manufacturing-signoff.md）-> 导出三件套
```

回滚本批：落线前已由 e2e 备份关卡备份工程；单批出问题优先用备份恢复后重跑该批，
不要在已坏的铜上叠改。批次 routes 文件保留命名 `routes-batchNN.json`，便于对照。

## 3. routeContext 精简（只喂当前批次）

整板 routeContext（数百焊盘 + 全部飞线）不要整包喂给模型或求解器。按批次裁剪：

- `pads`：本批网络的焊盘 + 批次包围盒外扩 300mil 内的其他焊盘（障碍）
- `lines`/`vias`：包围盒外扩 300mil 内的已有铜（障碍）；已布批次的铜必须包含
- `keepouts`/`padExits`：只保留与包围盒相交、本批焊盘对应的条目
- `boardBox`：保留真实板框（求解范围与板边内缩靠它）
- `ratlines`：求解器不依赖，可删；给 AI 看时只留本批网络

裁剪后求解器网格规模随批次面积走，速度与成功率都比整板求解好。

## 4. 求解器参数配置

| 参数 | 默认 | 何时调 |
|---|---|---|
| `gridMil` | 5 | **v5.9 不默认放粗到 10mil**：全板超 360000 格时优先自动裁剪活动包围盒（`gridCropMarginMil=240`）保 5mil 网格，仍超限则自动按空间分批分区裁剪保 5mil；仅单批仍超限或显式 `allowGridCoarsen:true` 才放粗 |
| `clearanceMil` | 6 | 必须 ≥ 工程 DRC/板厂下限，不得为布通调小 |
| `viaPenaltyMil` | 180 | 过孔太多调大；实在布不通且人工同意才调小 |
| `turnPenaltyMil` | 25 | 拐弯太碎调大；绕行太远调小 |
| `bottomCostFactor` | 1.6 | 2 层护地：底层跳线太长调大 |
| `nearObstaclePenaltyMil` | 3 | 贴障走线多调大 |
| `maxExpansions` | 500000（v3.4 为 250000） | 单次 A* 的扩展上限；v3.5 单次扩展比 v3.4 快 ~13x，等价墙钟可给到 500k。仍超限就分批/缩范围，不要靠无限加预算 |
| `heuristicWeight` | **1.05**（v5.9 从 1.25 回调） | 1.0 = 精确最短代价；1.05 = 兼顾速度与低绕行；>1.2 易引发非必要绕远 |
| `viaClearanceStrict` | **true**（默认开） | 过孔按盘径(`viaDiameterMil/2 + clearance + 0.25`)全层严格避障，走线附带 `traceSafety = min(1.5, grid*0.2)`（5mil 网格下 1.0mil，防斜段中点次格违规）。布不通降档顺序：**先 `multiStrategy` → 再放宽 `viaClearanceStrict` → 最后才降线宽/间距口径**，每档须留痕 |
| `multiStrategy` | 按密集阈值自动开启（未显式传值时） | 当待布普通网数 ≥ 20 且（总焊盘 ≥ 60 或 最小邻盘距 ≤ 25mil）时自动开启；简单板自动保持单轮快跑；显式 `true`/`false` 始终覆盖自动判定 |
| `ripUp` | true（v3.5 无此行为） | false = 完全关掉 rip-up，回到 v3.5 的逐网贪心顺序。排障/复现基线时用 |
| `ripUpDetourRatio` | 1.8 | 绕行比阈值：`该网已布总长 / 曼哈顿参考长`。曼哈顿参考长 = 该网 MST 各边 `|dx|+|dy|` 之和。调大=少触发（更省时间），调小=更激进地重排 |
| `ripUpRounds` | 3 | 最多重布轮数（每轮 = 拆一组→重布→比代价）。没找到可拆挡路网时不算一轮 |
| `ripUpMaxBlockers` | 3 | 每轮最多拆几个挡路的普通信号网（按虚拟试探路径上的 clearance 冲突采样次数排序） |
| `busGroups` | 不传（null） | v3.7 新增，opt-in。数组：`{id, kind:'bus'|'diffPair', nets:[...], layer?, pitchMil?, maxDeltaMil?, maxSkewMil?, viaLengthMil?, serpentine?}`。不传=与 v3.6 完全一致 |
| `allowBusGroup` | false | 只有显式 true 且网在 `busGroups` 里，时钟/差分等 critical 网才由求解器布候选；默认仍 `manualRequired` |
| `busViaLengthMil` | 20 | 长度等长统计时每个过孔的折算长度（mil/孔），group.viaLengthMil 可覆盖 |
| `busMaxDeltaMil` | 200 | 总线组最大长度差阈值（mil），group.maxDeltaMil 可覆盖；超阈值触发蛇形补偿/报告 withinTolerance=false |
| `diffPairMaxSkewMil` | 20 | 差分对内长度差阈值（mil），group.maxSkewMil 可覆盖 |
| `busPitchMil` | 30 | 目标中心距（pitch），group.pitchMil 可覆盖；写进 busReport 并在差分对里量 avgSpacing/spacingJumps |
| `busSerpentine` | true | 是否允许 45° 蛇形长度补偿；false = 只报告不绕。group.serpentine=false 可单组关 |

返回里新增 `stats: { elapsedMs, gridMil, nx, ny, layers, astarCalls, expansions, heapPushes, solved, failed, manualRequired, heuristicWeight, ripUp }`；
`stats.ripUp = {enabled, detourRatioLimit, maxRounds, maxBlockers, attempts, accepted, rolledBack, history[]}`，
`history[]` 每条含 `{round, trigger, kind:'failed'|'detour', blockers[], beforeCost, afterCost, accepted}`。
`solved[].expansions` 可看哪个网最费搜索。排障先看 `stats.expansions` 和 `failed[].reason`。

调参记录写 `rules/tuning-log.md`（日期、改动、证据、结论），没有对比数据不盲调。

## 5. 效果预期（实话）

- 求解器保证：连通、45°、clearance 膨胀避障、过孔克制、失败明确说明。
- 求解器不保证：总线布线通道美学、等长、阻抗、3W 串扰、回流完整性——这些靠
  `pcb_route` quality 预检 + `pcb_review` + 官方 DRC + 人工看图。
- 与手工版对比时用同一套指标：飞线清零数、过孔数、review 通过项、耗时。
- v3.6 的 rip-up 只是把「顺序贪心」改成「有限轮数的小范围重排」：它不会凭空创造通道，
  也不保证全局最优（NP-hard）；找不到虚拟试探路径/挡路网、或重布更差时仍回滚到原结果。
  离线基准见 `CHANGES-v5.7.md`（4 块合成板：simple-signal / dense-mcu /
  keepout-antenna / congested-2layer）。


## 6. v3.7 高速总线：busGroup（求解器）+ highSpeed（pcb_review）

### 6.1 求解器 busGroup（opt-in；不传 = v3.6 行为不变）

```json
{
  "options": {
    "layers": [1, 2, 3, 4],
    "allowBusGroup": true,
    "busGroups": [
      { "id": "DQ", "kind": "bus", "nets": ["DQ0", "DQ1"],
        "layer": 1, "pitchMil": 60, "maxDeltaMil": 200, "viaLengthMil": 20 },
      { "id": "CLK", "kind": "diffPair", "nets": ["CLK_P", "CLK_N"],
        "layer": 3, "pitchMil": 30, "maxSkewMil": 20 }
    ]
  }
}
```

- 整组规划：`signalReqs` 按 `busGroups[].nets` 的顺序相邻成块布（不传 busGroups 时顺序不变）。
- 同层优先：`layer` 给层号时先只允许该层布线（via 只准换到该层），布线失败才回退任意层。
  `pitchMil` 是目标中心距（写进 `busReport`；差分对量 `avgSpacingMil`，超 `spacingToleranceMil` 报）。
- 整组布完自动 `busReport.groups[]`：`lengths[]`（lengthMil / viaCount / lengthWithViasMil）、
  `maxNet` / `minNet` / `maxDeltaMil` / `thresholdMil` / `withinTolerance`、`serpentine`。
- 长度差 > `maxDeltaMil` → 对最短网做 45° 蛇形：`NE 45° → 平顶 → SE 45° → 回基线` 的小包；
  `gap = ceil(3W*sqrt2)`，相邻 45° 斜段垂直间距 ≥3W；每包用 solver 的 blocked 网格（pad/异网铜/
  禁布/板边，膨胀=clearance+w/2）逐点采样，通不过就换幅度/方向/段，不放宽 clearance。
  绕不下/只够一部分：`serpentine.status='failed'|'partial'`、`addedMil` 如实写，`warnings[]`
  写「绕不下……不硬绕」，短线保持原样，**不硬绕**。
- 差分对成对：`kind:'diffPair'`、`nets:[P,N]`。先同层独立布；若 P 的整条路线平移后正好落到
  N 两个端点且平移后的路径过 clearance → N 用 P 的平移副本（`busReport...companionCopy:true`，
  等长且每个弯折同步，平均中心距=平移量）；失败则保留各自 A* 结果，再按 `maxSkewMil` 用蛇形补短线。
- **关键网**：`allowBusGroup:true` 且网在 busGroups 里才进布线；否则时钟/差分/高速…仍 `manualRequired`。
- 返回新增顶层 `busReport`（`enabled, viaLengthMil, groups[], summary{...}`）；不改
  `routes/vias/solved/manualRequired/failed/warnings` 原形状。**不传 busGroups 时 `busReport=null`，
  输出与 v3.6 逐字节一致**（4 块原基准已验证）。

### 6.2 `pcb_review` 的 highSpeed 高速检查（新增 3 项，原 31 项判定不变）

传 `highSpeed: {busGroups, diffPairs, clockNets[, options]}`，并在 `checks[]` 含新名
（默认 profile 已加 `busLength` / `diffPairHighSpeed` / `clockNet`）时运行：

| 类别 | 输入 | 默认阈值 | 说明 |
|---|---|---|---|
| `busLength` | `busGroups:[{id,nets,maxDeltaMil?}]` | 200mil（`busMaxLengthDeltaMil`） | 每网长度 = 走线长 + 过孔数×`viaLengthMil`（默认 20/孔）；报组内 max−min；超限 ERROR，`maxNet/minNet/maxLengthMil/minLengthMil` 列出最长/最短 |
| `diffPairHighSpeed` | `diffPairs:[{name,pNet,nNet,pitchMil?,maxSkewMil?,spacingToleranceMil?,spacingJumpMil?,maxSpacingJumps?}]` | `maxSkewMil` 20；tolerance 2；jump 5；允许 0 处突变 | 对内长度差（含 via 折算）超限 → `subType:'lengthSkew'`；给 `pitchMil` 时平均中心距偏离 ±tolerance → `averageSpacing`；间距偏离 pitch > `spacingJumpMil` 的连续采样段数 > `maxSpacingJumps` → `spacingJump`；全 ERROR |
| `clockNet` | `clockNets:[{net,maxLengthMil?,maxVias?,spacingFactor?}]` | length 4000mil、via 2、3W(factor 3) | 长度（含 via 折算）/过孔数/与相邻异网同层线的最小中心距；三类超限均 ERROR，`subType=length|viaCount|spacing` |

结果进同一 `findings[]`（`category`/`severity`/`message` + 数值字段）与 `summary.byCategory`，
并另给 `data.highSpeedMetrics`（busGroups / diffPairs / clockNets 的测量数值）；不传 `highSpeed` 时
新增检查不跑、`highSpeedMetrics=null`，原 31 项结论不变。阈值默认值来源见 `CHANGES-v5.7.md`。

## 7. v5.8 密集板多策略与上下文契约

- `options.multiStrategy:true` 启用原始顺序、困难度优先、反向层启发式等候选；`strategyRetries` 默认 3（最小 2）。先比较失败网数，再比较长度/过孔/转弯代价，结果见 `stats.multiStrategy`。默认 false；`negotiation:false` 即使显式传 multiStrategy 也仍走 v5.6 兼容路径。
- 困难度由端点 pin 数、最近异网焊盘距离、逃逸失败记录计算；关键网、guided 和 busGroup 不因此变成自动布网。
- `routeContext.expectedCopperNets`（别名 `existingCopperNets`）声明实际既有铜网。`pcb_route_plan` 默认产出该声明（实际读到的 lines/vias 铜网集合）与 `contextComplete`，裁剪上下文时必须保留声明：声明中的电源/地/晶振/时钟铜若在 `lines/vias` 缺失，求解器返回 `CONTEXT_INCOMPLETE`；`contextComplete:false` 缺声明同样拒绝。`options.requireContextComplete:true` 强制要求声明，默认 false。`includeGeometry:false` 时不产出声明且 `contextComplete=false`，直接送求解器会被门禁拒绝。
- 同网过孔按 `holeToHoleMil` 默认 10mil 做孔边距去重；只能以合法 45°、非零长且满足原 clearance 的改接合并，否则 `VIA_DEDUP_CONFLICT`，不输出断线候选。统计见 `stats.dedup`。
- `failed[]` 新增 `where` 与 `suggestedFix`；`ripUpNets` 只来自真实 rip-up history，无证据时为人工复核，不伪造挡路网。
- `route_benchmark.js --v58` 在旧 7 板后追加 `dense-qfp-v58` 合成 2 层 52 普通网板（4mil/104 焊盘，标注合成）；`v58_dense_benchmark.js` 另跑 `dense-realistic-v58` 新档（6mil/276 焊盘/52 网，密度对照实机量级，仍为合成板）。失败网如实输出，不把合成板当实机证据。

## 8. v5.9.1 密脚（STM32 0.5mm QFP）与布线工整度改良

- **2 层主层锁定顶层（修复顶/底惩罚倒置）**：`multiStrategy` 中的 `reverse-layer-heuristic` 不再把 Layer 2（底层）误当主层；`layerFactor` 固定以 `primaryLayer`（默认 Layer 1）为主层、底层始终保持 `bottomCostFactor` 护地惩罚，策略选优代价同步计入底层长度额外惩罚，消除 75%+ 走线钻底层与过孔暴涨问题。
- **未布密脚逃逸走廊软保护（`reserveEscapeCorridors` 默认开，`escapeCorridorPenaltyMil=500`）**：对尚未布通的异网 `pad → padExit` 扇出段施加软避让与禁止打孔区（半径 `clearance + viaDiameter/2 + width/2 + 0.25`），强制先布线顺引脚外侧错阶扇出、不再拦腰切断邻脚或紧贴邻脚打孔堵死逃逸。
- **逃逸段精确连续几何避障**：`pad → padExit` 改用连续几何距离校验（不再叠加斜段 `traceSafety` 与 5mil 粗网格四舍五入偏移），消除 0.5mm 脚距合法直线扇出的 `escapeFailed` 误杀，同时严格拦截真碰撞。
- **0.5mm 脚距微错位（`MICRO_STUB`）三级消除**：`route_postprocess.js` 补全平行微错位台阶（`dBefore === dAfter` 且中间夹 `<1mil` 45° 段，如 `0.707mil`）的相邻段对齐拉直（M3a）、焊盘内安全直线入盘（M3b）与锁定端点 45° S-jog 展宽（M3c），保持 `<1mil` 零容忍门禁不变，不再误杀已布通的 STM32 引脚。
- **工整布线推荐**：STM32/密脚板优先按引脚物理顺位分小批（每批 5–12 网）提交求解器以维持平行总线河道；若单批仍需极简清爽画风可显式传 `multiStrategy:false`；仅在普通顺序布不通时再按降档顺序依次开启 `multiStrategy` → 放宽 `viaClearanceStrict`。

## 9. v5.9.2 河道优先三级布线与实机零错闭环（融合 v3.3 + v5.1 实测经验）

实机复盘（同一 STM32 核心板对比 `v3.3` / `v5.1` / `v5.9.0` / `v5.9.1`）表明：对 MCU 四边直连排针等**单调无交叉总线**，离散网格 A\*（`pcb_route_solve`）先天容易产出大量 `<15 mil` 锯齿短段与贴边微折；而「**全局走廊规划 + 参数化平行河道**」可将 `<15 mil` 微段率从 `17%–21%` 降至 `4%–6%`，信号网平均过孔压到 `≤1.0 孔/网`。

### 9.1 三级布线分工（禁止把单调主河道直接丢给 A\*）

| 层级 | 适用网络 | 推荐方式与核心标准 |
|---|---|---|
| **T1 关键网（手工）** | 晶振、电源主干、差分对、高敏感模拟 | 晶振 0 过孔且同组尽量等长对称；2 层板电源推荐 `5V 24–28mil`、`3V3 20–24mil`（0.5mm 密脚短颈缩 `10–12mil`）、SMD GND 扇出 `16–18mil` |
| **T2 单调平行河道（`route_river_kit.js`）** | MCU 四边 ↔ 排针、并排控制线、整排跨电源总线 | 调用零依赖库 `scripts/lib/route_river_kit.js`：`buildParallelRiver` + `doglegH/V` + `chamferHV/VH`；统一 45° 倒角（`ch=25–45mil`）、高速线（`≥8mil`）出盘 60mil 内扩至 ≥3W（`26–29mil`）、组间留 `28–30mil` 顶层铺铜隔离带、跨电源主干整排错位短跳线（`staggeredJump`，底层 `≤220mil`）、全批过 `verifyBatchGeometry`（0.01mil 连续几何校验） |
| **T3 零散杂线兜底（`pcb_route_solve`）** | 跨区散点、按键/LED 尾线、绕障收尾 | 小批 5–10 网求解；信号网严控 `≤2 孔/网`；v5.9.2 已修掉 THT `layer:12` 错层与多脚分数坐标盘内 2 点微短桩 |

### 9.2 分阶段停顿与实时零错闭环

1. **四阶段节奏（每段停下来让用户看画布，不一口气闷头跑完）**：
   - `① 示范核心`（晶振 + 电源主干 + 1 组主排针河道）→ 汇报线宽、过孔数与通道布局，等用户确认；
   - `② 剩余河道与杂线` → 汇报绕行比、底层占比与超 2 孔信号网，等用户确认后再铺铜；
   - `③ 铺铜与接地`：`pcb_pour`（晶振/电感默认 `innerBodyOnly:true, padGapMil:6` 只扣两焊盘间内本体，不切自身焊盘出线）→ `pcb_stitch`（已纳入板级独立焊盘与 NPTH 螺孔避让）→ 局部被合围的孤立贴片 GND 焊盘用 `route_river_kit.solveIsolatedGndPads` 精准搜孔；
   - `④ 实时连通刷新与官方 DRC`：`pcb_route` / `pcb_stitch` 落盘后默认执行 `pcb_PrimitiveVia.modify(id, { x, y })` 实时刷新 EDA 内存连通图（消除 `v4.1.x` 实时窗口 0 长度飞线与假开路报错），再跑 `pcb_review` + `run_drc`。
