# v4.0 质量关卡与证据纪律（学习两套参考 skill 后写进本 skill 的可执行口径）

> v5.6 补充：三值判定（PASS / FAIL / UNMEASURED）、证据失效传播、双轮重载幂等与改版影响分析见 [verification-ladder.md](verification-ladder.md)。

> 参考来源（仅思路）：
> - `yyy-skill`（MIT）：`references/compact-routing.md` RT-13/RT-14、`references/pcb-workflow.md`
>   三条铁律、`references/known-limits.md` 三档报告；本包对应实现为 `scripts/js/pcb_route_gate.js`（含原 `pcb_spacing.py` 的 3W 初筛）。
> - 用户提供的 `pcb-revision-release` 2026-11-21 版：§7.0.1 五条工整性强制约束、§7.1.0 完成判据、
>   §7.1.1 候选回退、§8 证据覆盖、§12 收尾标准。
>
> 这些是工程纪律，不是新的 EDA API；**本 skill 仍禁用官方 autoLayout/autoRouting/startAutoRouting/ULTRA_FAST**。
> 本文件是 v4.0 新增文档；不改原 31 项历史判定。

## 1. 五条工整性强制约束（2026-11-21 pcb-revision-release §7.0.1 的摘要）

> 触发任意一条，即使 `run_drc` = 0 也不能算布线收工。

| # | 强制约束 | 本 skill 能先筛的 | 仍必须人工/实机 |
|---|---|---|---|
| 1 | 阶梯碎折/无故绕弯/直角锐角/普通信号无故 >2 次换层 | `pcb_review` 的 `routeNeatness`（stairStep/detour）、`acuteAngle`、`rightAngle`、`viaBudget`、`highSpeed` | 是否有物理/时序必要；圆弧/复杂折线支持有限 |
| 2 | 成组总线散乱单飞 | 求解器 opt-in `busGroups`/`busReport`；`busLength`、`diffPairHighSpeed`、`clockNet`、`crosstalk3W` | 真实通道、等长、差分/阻抗/参考面仍要按器件手册与叠层核 |
| 3 | SMD 焊盘斜拉/角落斜出/酸角/偏心细颈 | `padExit`、`acuteAngle`、`rightAngle` | 真实铜形并回读；细间距/BGA 扇出可能需要交互工具 |
| 4 | 电源用细线串接/宽铜犬牙/孔阵切出细颈 | `traceWidth`、`viaBudget`、`viaSize`、`annularRing`；`pcb_calc.js width/current/via/path`；`power` 规则 | 必须按完整路径的最窄截面×铜厚×层/孔数/温升来算；`path --complete` 只覆盖输入环节，非实测 |
| 5 | 丝印居中跨座/同名混淆/压焊盘 | `silkscreen`（可读性/丝印压盘等）、`overlap` | 实际板面正/反面、壳体后的可见性、装配后阅读方向 |

**注意**：本 skill 的 review 全部是**启发式离线几何**；不是认证、不是仿真。上表是“先筛 + 必复核路径”，
不是“检查通过 = 强制约束全清”。

## 2. 三档报告纪律（不把没做的检查写成通过）

写结论前，每条验收都必须落到三档之一（用户可按自己的叫法，但不要混）：

| 档 | 含义 | 写法示例 |
|---|---|---|
| **已验证** | 真的跑过/读过/量过，附命令/文件/坐标/数值 | `pcb_review capBody 1 条（finding #..）；` `pcb_calc width 1.375mm` |
| **未执行** | 有这项检查，但本环境/本轮没跑 | `未执行：热仿真；未执行：实机 DRC（未连画布）` |
| **未确认** | 跑了但输入缺口大/结论不确定 | `未确认：J1 持续电流，手册未给；按 2A 假设，待确认` |

- **DRC=0 / 飞线=0 不能证明布局布线合理**，也不能替代载流、回流、参考、时序、EMF/EMC、装配与实板。
- “跳过”不丢人；把没跑的检查写成通过才是事故。**本轮只写本轮真正跑过的检查**。
- 任何无法由离线输入证明的结论，要明确写未确认或需实机，不得把合成板/公式结果当实板通过。

## 3. 候选与回退（从 2026-11-21 §7.1.1/7.1.4 摘要）

- 先固定硬约束（机械、电气、安规、手册、阻抗/载流/功率回路/回流、工艺/装配）；违反硬约束的候选直接淘汰。
- 只比较有明确区别的候选；**工整的改善不能抵销硬约束失败**；没有实质收益时保留改动较少的有效方案。
- 每批写之前检查计划路径，写后读回/重铺/重开，对比真实铜形与基线；发现可修问题继续返工。
- 若候选无法同时满足硬约束与工整：保留有效进度+未完成项，不把局部说成整板完成，也不靠放宽 clearance 硬过。
- 本 skill 的求解器输出只是**候选 routes/vias**：
  它 **不调用官方自动布线**；必须先 `pcb_route dryRun:true` → 人工确认 → `pcb_route` 落线 →
  `pcb_review` + `run_drc`（+必要人工目检）。**不要**把 raw A* 网格输出当成已验收的整板布线。

## 4. 与 yyy-skill 的 RT-04 / RT-14 对应（v4.0 新增的两个 review 子集）

### `capBody`（RT-14 子集；warning）

- 检：位号（designator） 形如 `C`/`EC`/`CT`/`CDEC`/`CAP`+数字的 2 脚电容，若**同层**走线穿过其两焊盘之间的空隙
  （按两 pad 内缘留 0.25mil 缩进）→ `category:'capBody', subType:'betweenPads'`，带 `component/net/layer/at`。
- 不检：非轴对齐（旋转斜放）电容、异层、圆弧/复杂本体、焊盘同为多层的电容；也不检同网特殊连接是否“必要”。
  报出后人工判断并改走线；同网也不得借道（yyy RT-14）。阈值无，缩进固定 0.25mil。
- 只在 `checks` 含 `capBody` 时跑（默认 profile.checks 已含）。

### `parallelSpacing`（RT-04 子集；warning）

- 只看 `classifyNet(net)==='signal'` 的普通信号；同层、平行（角度差 ≤5°）、重叠长度 ≥ `RV.parallelSpacingMinMil`（默认 80mil）、
  中心距 `< max(widthA,widthB) × RV.parallelSpacingFactor`（默认 3，即 3W；同宽时中心差 3W = 铜边净距 2W）→
  `category:'parallelSpacing'`，带 `parallelMil/centerGapMil/target3WMil`。每个 net-pair+layer 只报一次。
- **不是最终判定**：同组/差分/阻抗/串扰有依据时按项目约束；不检查弧、近似平行、跨层耦合、同网折返；
  不替代 SI 仿真。`crosstalk3W` 原检查（orig 31 项之一，只 highSpeed）保留原判定不变。
- `data.routingMetrics.parallelSpacingHits` 会累计命中数。

## 5. 读回与独立复核的最小要求

- 结论对应当前工程/当前版本；保存/重开/重铺后的最终铜形为准。改了文件就要重新验证受影响范围。
- 报告应给：范围（板号/层/网络）、证据（命令、finding、数值/坐标）、未执行项、未确认项。
- 独立视角复核（另一个 agent/检查者）可以只读地看最终源；没有时做作者复查并声明“不是独立复核”。
- 不要为了“过”删 `failOn`、放宽 clearance、降低线宽或排除对象；那会破坏真实约束。
- 相关可调参数已加进 `rules/design-profile*.json` 的 `review` 段：
  `parallelSpacingFactor:3`、`parallelSpacingMinMil:80`；其余 `capBody` 无阈值。

## 6. 本次没有从参考材料吸收的大块（避免范围失控）

- BOM 比价/选型/整板成本（`bom_cost.py`、3.1.1 节等）：不是本 skill 的工具范围。
- 空白板单 USB 首烧、固件下载/透传、外设实板调试：本 skill 不做固件。
- KiCad/Altium 接入助手、Proteus 流程：本 skill 只做嘉立创 EDA 专业版官方 CLI。
- 28 个 yyy Python 脚本中的大部分、420 篇 API 类文档/46 篇格式文档：未整包搬运（只移植了 pcb_calc）。
- 泪滴/弧线/网络配色、电感全层禁线/专用电源层、开尔文/充电器专项、双面试摆等：属更大的功率板/外观专项，
  本次没有降级实现或放宽验收；已有的 `pcb_review` 原项 `keepout` 等保持原样。
