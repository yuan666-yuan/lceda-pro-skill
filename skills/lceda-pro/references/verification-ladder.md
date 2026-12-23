# 验证阶梯：PASS / FAIL / UNMEASURED 三值判定与失效传播（v5.6）

> **来源**：蒸馏自 `agent-eda-flow v2.0.0`（MIT）的 `W01_VERIFICATION`、`W02_ARTWORK_LVS`、`W03_NATIVE_VERIFICATION`、`W04_SPICE_VERIFICATION`、`W05_CANDIDATE_OPTIMIZER`、`W06_MODULE_CONTRACTS`、`docs/architecture-and-workflow.md`。
>
> 这不是新工具。它是**怎么写结论、哪些不能写成通过**的纪律；配合 `quality-gates.md` 的三档报告（已验证 / 未执行 / 未确认）使用。

## 1. 三值判定（不要只有「通过/不通过」）

| 判定 | 含义 | 证据要求 |
|---|---|---|
| **PASS** | 本项必需检查真的跑过，覆盖了声明范围，且满足判据 | 命令、输入（文件/版本/哈希）、输出、范围（板/层/网络） |
| **FAIL** | 已证实存在违反 | finding 编号/坐标/网络/数值；能复现 |
| **UNMEASURED** | 缺工具、缺输入、格式/指令未覆盖、后端不支持，或只做了估算 | 写明缺什么、哪部分是「未测」；**不得默认为通过** |

规则：有 FAIL 优先（不能拿别的通过抵消）；全部必需项 PASS 才可放行该范围。报告固定写：**范围 → 覆盖 → 证据 → 缺失（missing）**。上游常用 `PASS=0 / FAIL=1 / UNMEASURED=2` 的退出码约定（本 skill 没有统一实现；按所用工具的实际返回读）。

## 2. 本 skill 的验证阶梯（逐级如实标注）

| 级别 | 证明什么 | V5.5 可用手段 | 它**不能**证明什么 |
|---|---|---|---|
| L0 读回/自洽 | API 执行后对象仍在、字段合法、网表核对 | `sch_from_spec` 的 `verification.netlist`、`pcb_inspect`、`pcb_route_plan` 快照 | 物理正确、制造正确 |
| L1 离线几何门禁 | 已知规则的启发式检查 | `pcb_review`（38 类）、`pcb_route_gate`、`pcb_junction_audit`、`highspeed_check`、`pcb_calc`、`spec_draft_validate`、`pcb_delivery_check` | 真实铜形、SI/PI 仿真、安规认证；每个检查都有 its own 覆盖范围 |
| L2 官方原生检查 | 官方 DRC/ERC + 实际网表 | `run_drc`（必须真跑）、`sch_from_spec` 网表逐脚核对 | 布局美学、载流、对外接口的 EMC、实物 |
| L3 制造包与对账 | 导出的文件与应装/采购/坐标集合一致，可追溯 | `export_gerber/bom/pnp` → `pcb_delivery_check --export-dir ... --write-manifest ...` | **Gerber 铜形与网表一致**（那是 L4） |
| L4 实铜 LVS（上游 W2） | 从 Gerber/钻孔重建铜岛/孔壁，对照端点验短路/断路/偏移 | **本包没有实铜几何/LVS 引擎 → 写 UNMEASURED**；v5.8 第 11 段已定义 Gerber 对接与连通性回读格式（[external-bridges.md](external-bridges.md) §2），未真跑前仍 UNMEASURED | 也不能替代原生 DRC 或上电 |
| L5 数值仿真（上游 W4） | 有指标的 SPICE 验收（数值阈值 + 逐项结果） | **本包没有内建 SPICE**；v5.8 第 11 段已定义 ngspice 桥接与断言门禁（[external-bridges.md](external-bridges.md) §1），未真跑前仍 UNMEASURED；`pcb_calc`/`highspeed_check` 是公式/规则估算 → 只能写「估算，不是仿真」 | 仿真通过 ≠ 实板通过；缺后端要 UNMEASURED |
| L6 实板 | 上电、TDR、功能、温升、EMC/安规 | 本轮通常未做 → 未执行 | 前面所有级别都不能自动升级为实板通过 |

**核心红线**：`pcb_review.passed`（业务 ok）≠ 官方 DRC 通过；`run_drc` = 0 ≠ 走线工整/阻抗正确/EMC 通过；导出了 Gerber/BOM/CPL ≠ 制造包正确。每条结论只写它真正证明的层级。

## 3. 证据失效与重测（改一行也要想清楚）

- 每条 PASS 记下它依赖的输入：工程文件/snapshot 的 SHA-256、工具版本（`tools.json` 的 version）、参数、范围。
- **输入变了 → 依赖该输入的结论失效**：不能重贴上次的「通过」。上游的 `spec_sha256` + `agent_build_manifest.json` 就是干这个的；本 skill 用 `design-record.md` 记录 hash 与时间。
- 只重跑**受影响范围**，但必须显式说明为什么其他项不受影响。改动涉及网表、器件值/料号、封装、层叠、规则或导出文件时，不能只重跑一个 `run_drc`。
- 交付前的导出文件、哈希、设计记录/冻结约束要指向**同一版本**；跨版本/跨机器不要复用旧产物（上游硬规定：「跨版本对照必须从干净目录重新生成」）。
- **候选优化**：先固定硬约束（机械/电气/安规/手册/工艺/回流）；违反硬约束的候选直接淘汰；美观不能抵销硬约束失败；无实质收益时保留改动少的有效方案。每个候选走同一套确定性门禁、同样的时间/预算，再比较——不要用不同尺子挑「更好看」的那个。

## 4. 双轮重载幂等（上游 `double_reload_idempotent` 的等价做法）

1. 保存 → 关闭会话 → `lceda-pro open --path ...` 重开。
2. 重新 `pcb_inspect` / `pcb_route_plan`；比对 `components / nets / ratlines / vias` 计数与关键网表集合、关键坐标。
3. **再做第二轮**同样的保存-重开-复读；两轮读回一致才算「保存/重载幂等」。非 0 的差异（对象增加/丢失/网名变了）就是持久化或导出的问题，必须查。
4. 对比的是内容，不只是文件大小/名字；导出文件用 `pcb_delivery_check` 的 SHA-256 清单核对。

## 5. 改版影响分析（上游模块契约的清单化）

上游的 `module_contracts.py` 是结构化校验器；本 skill **没有**等价引擎，但可以按它的四类逐项人工/网表核对：

- **电源**：反馈分压比是否还对（输出计算）、EN 有效极性、使能/输入是否同域、输出端去耦是否在位、磁珠/0Ω/DNP 是否把反馈或负载断开。
- **数字接口**：MCU 型号与引脚复用；信号角色 ↔ 引脚 ↔ GPIO ↔ 必配测试点；与固件头文件/引脚表（如 `board_pins.h`）双向核对「改脚后固件也改了吗」。
- **模拟通道**：双运放/多单元芯片 A/B 单元不能互换；输入/输出端点仍连通；不得串入别的网；负载/测试点/偏置是否匹配。
- **重复通道**：各通道拓扑同构（不因位号重编/改网名放过）、通道间无短路、共享驱动芯片容量不超（如一颗 ULN2003 最多 7 路）。
- **通用**：缺数据来源的模块写「未确认」，不能静默放行；改前后做网表/参数 diff，列出受影响模块、失效证据与要重测项（`design-record.md` 可当 ECO 记录）。

## 6. 交付报告模板（最少写这些）

```markdown
范围：工程/版本、板、层、网络、本轮授权；目标文件 SHA-256
已跑并 PASS：<检查> — <命令/输出摘要> — <输入 hash/时间>
FAIL：<finding 编号/坐标/网络/数值/复现命令>
UNMEASURED（缺什么）：实铜 LVS（无几何后端）、SPICE 数值验收（无仿真器）、实板 TDR、EMC…
未确认：<信息缺口、假设、待用户确认>
失效/重测：<因本次改动而失效的旧证据 + 已重跑范围>
```

- 写「跳过」「未测」「未确认」都不丢人；**把没跑的写成通过才是事故**。
- DRC 通过 ≠ 电气设计正确；还要按电源、模拟、RF、USB、热、布线/制造、固件和实板逐项补证（上游 `architecture-and-workflow.md` 的清单）。
