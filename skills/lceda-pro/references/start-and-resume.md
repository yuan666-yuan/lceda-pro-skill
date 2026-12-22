# 开工先看进度：三路分流、续跑与重载验收（v5.6）

> **来源**：蒸馏自 `agent-eda-flow v2.0.0`（commit `a7cad6f8`，MIT）的 Step 0「进度优先三路分流」、`docs/architecture-and-workflow.md` 的「基线→计划→小批修改→保存/重载→验收→交接」。已改写成 `lceda-pro` 官方 CLI 口径；不引入其 Python 引擎或 `roadmap` 命令（本 skill 没有这些命令）。
>
> **适用时机**：新会话、续会话、改版/返工、用户说「接着做」时。**先只读，后规划，最后才写。**

## 1. 三步只读分诊（不改画布）

1. **先读工程里的 `design-record.md`**（有就按 `references/design-record.md` 的冻结约束与进度表接着做；没有就把本轮基线记进去）。
2. **读现场**：`pcb_inspect`（`-OutFile snapshot.json -Summary`）看 `boardSpec`、器件数、飞线 `rats.total`、走线统计。
3. **读缺口**：`pcb_route_plan`（`-OutFile plan.json -Summary`，只读）看 `routeContext.ratlines` 与每个网的 `willRoute` / `ratlines`，列出缺口。

只读命令不会改设计；不要一上来 `sync_to_pcb`、`pcb_place` 或 `sch_from_spec`。

## 2. 三路分流判定表

| 现场证据（只读） | 当前阶段 | 下一步 / 不要做什么 |
|---|---|---|
| 无工程、无板、无器件（`NO_BOARD` / `NO_COMPONENTS`） | **空白**：从需求与三张总账开始 | 先 `sch_probe_parts` 核实库与脚位、确认方案，再 `sch_from_spec`；参见 `pre-design-ledger.md` |
| 工程**已有原理图**（用户这么说，或已有器件/网表），PCB 尚未同步或无器件 | **原理图已完成/在改** | **严禁推倒重画**。只读核对网表/器件后 `sync_to_pcb` → `pcb_inspect` → 进入布局；不再全量 `sch_from_spec` |
| PCB 已有器件与布局，但 `rats.total > 0`、部分网缺线、或有 `onlyMissing` 未完成项 | **布局/布线半成品** | 从**缺失关口**续跑：`pcb_route_plan` → 按网补线（先 `dryRun:true` 再确认落线）→ 铺铜/缝合/审板/DRC；不要整体重排或重放旧批次 |
| `rats.total == 0` 但尚未铺铜/审板/DRC/导出 | **收尾** | `pcb_pour` → `pcb_stitch` → `pcb_review` → `run_drc` → 验收/导出/签核；改过任何对象就重跑到当前证据 |
| 已有生产文件与签核记录 | **交付态** | 只做只读复核与对账；没有用户授权不要改板；若改版，则把旧证据标失效（见 `verification-ladder.md`） |

> 规则优先级：**用户当前指令 > 工程现场证据 > 历史记录/对话记忆**。历史 UUID、旧行号不能当新的写入路由。

## 3. 续跑前的基线（改了还能回去）

1. 大改前另存备份：复制工程目录或走 `lceda-pcb-e2e.ps1 -Phase implement` 的自动备份；记录 **路径、字节数、SHA-256**。
2. 记录起点：`pcb_inspect` snapshot、`pcb_route_plan` 摘要、最近一次 `pcb_review` / `run_drc` 的结论与时间。
3. 把「本轮授权范围 + 冻结项（封装/坐标/朝向/丝印/位号/脚位）+ 允许改的网络」写进 `design-record.md`。
4. **备份不是回滚承诺**：`session abort` 会丢未保存内容；客户端里类似 `doc reload` 的行为可能是保存后关闭再打开（不是放弃修改）。V5.5 CLI **没有 `doc reload` 子命令**（需要时先 `lceda-pro --help` 现查）；要重载请用保存 → `session close` → `open --path` 重开，且先有独立备份。

## 4. 小批修改 → 读回 → 重载 → 再加下一批

- 一次只做一个可读回的小批次（一个网、一组器件、一种动作）；批次名称写进进度表。
- 每批结束立刻读回：`pcb_inspect` / `pcb_route_plan` / `pcb_review` 的**新快照**，核对数目、坐标、网名、是否与计划一致。
- 写盘后不要只信返回值（`ok:true` 只表示代码跑完）。**保存 → 关闭会话 → 用 `lceda-pro open --path ...` 重开 → 再 `pcb_inspect` 复读**；至少做一轮，关键交付做两轮并比较前后计数/拓扑一致（「双轮重载幂等」）。比较 `components / nets / ratlines / vias` 计数和网表集合；不要只比文件名。
- 每轮把实际证据append进 `design-record.md` 的「分批进度」与「验证证据」；旧的 PASS 在依赖变动后要标失效并重测。
- 超时/不确定结果：先 `lceda-pro session abort --session <id>`（会丢未保存内容）后按 `references/cli.md` 重开，**先读现场确认上次写没写进去**；只补未完成项，不整批盲重放。

## 5. 改版/ECO 的最小影响分析（蒸馏自上游模块契约）

只要改了器件、值、料号、网名、脚位或 DNP 状态，就把下列项列入「必须重测」：

| 改动对象 | 必复查 |
|---|---|
| 电源模块 | 反馈分压比/输出电压、EN 有效极性、输入/输出是否同一域、去耦是否还在、前级有没有被 DNP 断开 |
| 数字接口 | MCU 实际 PinMux/复用功能、网名与实际脚位、必配测试点、与固件头文件（如 `board_pins.h`）是否一致 |
| 模拟通道 | 双运放 A/B 子单元有没有互换、输入/输出端点是否仍连通、是否串入别的网、负载/测试点是否匹配 |
| 重复通道/阵列 | 各通道拓扑是否同构、通道间是否短路、共享驱动芯片容量是否超限（如 ULN2003 7 路/颗） |
| 所有改动 | 旧网表/DRC/审图/交付证据全部标记「失效」；只复用与新改对象无关的检查，并写明理由 |

改版必须能给出 **diff（旧→新）与受影响清单**；`lceda-pro` 没有内建模块契约引擎，能用的是网表快照对比 + 逐项人工复核（见 `verification-ladder.md`）。**别把「改了一个阻值」当成只需要跑 DRC。**

## 6. 开工自检清单

- [ ] 已读 `design-record.md`，确认授权范围与冻结项
- [ ] 只读 `pcb_inspect` 得到当前器件/网络/飞线基线
- [ ] 只读 `pcb_route_plan` 列出缺口与确认项
- [ ] 未对已有原理图做无授权的全量重画
- [ ] 大改前有备份与 SHA-256，改后能给出 diff
- [ ] 每批有读回；关键交付有保存→重开→复读（两轮）证据
- [ ] 结论区分 已验证 / 未执行 / 未确认（见 `quality-gates.md`、`verification-ladder.md`）
