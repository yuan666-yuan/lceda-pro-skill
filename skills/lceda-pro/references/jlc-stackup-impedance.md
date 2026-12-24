# 嘉立创官方阻抗神器桥接与叠层参数规范（v5.9）

> **核心原则**：嘉立创官方「阻抗计算神器」与「层压结构库」为**网页工具、无公开 API**。本 Skill 采用 **官方参数表 + 人工/浏览器查卡 + JSON 回填校验** 的显式桥接流程，**绝不假装可自动调用网页接口，也不将未验证的解析初筛值冒充板厂阻抗确认报告**。

## 1. 官方工具与权威口径（2026-12-24 核定）

| 资源 | 官方链接 | 用途 |
|---|---|---|
| **阻抗计算神器** | https://tools.jlc.com/jlcTools/index.html#/impedanceCalculatenew | 按选中叠构与目标阻抗反算最终线宽/线距 |
| **层压结构库** | https://tools.jlc.com/jlcTools/#/impedanceDefaultTemplate | 6709 种标准叠构（四层 1086 种），卡片直接带常用阻抗线宽线距 |
| **官方使用说明** | https://www.jlc.com/portal/q7i37381.html | 阻抗计算与下单参数口径说明 |
| **立创 EDA 设计说明** | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/impedance-calculation.html | 原理图/PCB 阻抗规则与约束落地说明 |

**嘉立创官方核心参数口径（内置于 `rules/jlc-stackups.json` 与 `scripts/lib/jlc_impedance_bridge.js`）：**
- 外层成品铜厚：固定 1oz 按 **1.6mil** 计算；
- 内层成品铜厚：0.5oz 按 **0.6mil**，1oz 按 **1.2mil**；
- 防焊油墨介电常数（DK）：**3.8**；
- 阻抗覆盖范围：单线 **20–90Ω**，差分 **50–150Ω**；
- 4–8 层默认板材：**南亚 NP-155F**；
- 叠构选择原则：优先选用 **叠构方案一**。

## 2. 标准操作步骤（网页查卡 → 回填 → 三处自动消费）

1. **选叠构**：打开[嘉立创层压结构库](https://tools.jlc.com/jlcTools/#/impedanceDefaultTemplate)，按层数/板厚/铜厚筛选，**优先选择叠构方案一**（如 4 层 1.6mm 选 `JLC04161H-7628` 或 `JLC04161H-3313`），记录叠层编号与卡片常用线宽/线距。
2. **算精确值**：打开[嘉立创阻抗计算神器](https://tools.jlc.com/jlcTools/index.html#/impedanceCalculatenew)，确认外铜 1.6mil、内铜 0.6/1.2mil、防焊 DK 3.8、板材南亚 NP-155F，输入目标阻抗（如单端 50Ω、USB 差分 90Ω、以太网/HDMI 差分 100Ω），抄录返回的线宽 `traceWidthMil` 与差分线距 `gapMil`。
3. **写回填 JSON 并校验**：按下方结构保存回填记录，用 `scripts/lib/jlc_impedance_bridge.js` 的 `validateBackfillRecord()` 校验格式、来源 URL、获取日期与官方阻抗范围（单端 20–90Ω / 差分 50–150Ω）：

```json
{
  "stackupCode": "JLC04161H-3313",
  "sourceTool": "嘉立创官方阻抗计算神器",
  "sourceUrl": "https://tools.jlc.com/jlcTools/index.html#/impedanceCalculatenew",
  "fetchedDate": "2026-12-24",
  "plan": "叠构方案一",
  "material": "南亚 NP-155F",
  "outerFinishedCuMil": 1.6,
  "innerFinishedCuMil": 0.6,
  "solderMaskDk": 3.8,
  "targets": [
    { "kind": "singleEnded", "targetOhm": 50, "layer": 1, "traceWidthMil": 6.42, "referenceLayers": [2], "tolerancePct": 10 },
    { "kind": "differential", "targetOhm": 90, "layer": 1, "traceWidthMil": 5.05, "gapMil": 5.0, "referenceLayers": [2], "tolerancePct": 10 }
  ]
}
```

4. **三处下游统一消费桥接数据**：
   - **差分线宽/间距计算**（`scripts/js/pcb_calc.js`）：`stackups` 返回全部 22 套已按官方口径重标的桥接种子（含 `outerFinishedCuMil`/`innerFinishedCuMil`/`solderMaskDk`/`material`/`bridgeSource`）；回填记录经 `jlc_impedance_bridge.resolveImpedanceTarget()` 直接输出精确差分线宽与线距。
   - **耦合差分目标**（`scripts/lib/route_coupled_escape.js`）：`coupledDiffPair()` 接收 `pair.impedanceBridge` + `pair.targetDiffOhm`，自动采用官方回填的 `traceWidthMil`、`gapMil`、`pitchMil = traceWidthMil + gapMil` 并在 `report.impedanceBridge` 留痕。
   - **审板阻抗判定**（`scripts/lib/review_checks_v58.js`）：`checkImpedanceDiscontinuity()` 接收 `board.impedanceBridge` / `opts.impedanceBridge`，核对高速/差分走线实测线宽与回填目标线宽偏差，超差报 `subType: "bridgeTargetMismatch"`。

## 3. 22 套桥接叠层种子状态（`rules/jlc-stackups.json`）

全部 22 套旧未验证蒸馏条目已于 `2026-12-24` 替换为官方口径桥接表：
- 4–12 层共 18 套：按官方口径对齐 `outerFinishedCuMil=1.6`（2oz 标注待核对）、`innerFinishedCuMil=0.6/1.2`、`solderMaskDk=3.8`、`南亚 NP-155F`（4–8 层）、`叠构方案一`，状态显式标 `BRIDGE_SEED_PENDING_WEB_BACKFILL`（待用户在网页神器查卡回填具体目标线宽/线距）。
- 2 层共 4 套：状态显式标 `BRIDGE_SEED_NON_CONTROLLED_2L`（2 层板常规不做受控阻抗，仅初筛）。
- 未验证静默蒸馏预设残留数：**0**。
