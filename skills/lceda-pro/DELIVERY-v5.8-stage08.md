# lceda-pro v5.8 第 1–8 段进度交付说明

> 状态：第 1–8 段实现完成并停止，不执行第 9–11 段，不升 5.8.0。全包版本保持 **5.7.0**。
> 本包不是 final 验收包：存在 1 个明确 FAIL 的 DRC 新专项测试，见“卡点与未完成”。
> 工具数：32（23 画布/Source API + 9 离线 Node）；审板仍为 38 项（第 10 段未做）。

## 1. 改动文件清单

### 第 2 段 P0-B
- 新增 `scripts/lib/route_drc.js`、`scripts/test/v58_route_drc_unit.mock.js`、`scripts/test/v58_p0b_route.mock.js`。
- 修改 `scripts/js/pcb_route.js`、`scripts/lceda-run.ps1`、`tools.json`、`skill.yaml`、`references/tools-reference.md`、`CHANGES-v5.8.md`。

### 第 3 段 P0-C
- 新增 `scripts/lib/mutation_outcome.js`、`scripts/test/v58_mutation_outcome.mock.js`、`scripts/test/v58_board_setup_p0c.mock.js`。
- 修改 `scripts/js/pcb_board_setup.js`、`pcb_route.js`、`pcb_pour.js`、`pcb_stitch.js`、`scripts/lceda-run.ps1`、`SKILL.md`、`CHANGES-v5.8.md`。

### 第 4 段坏账清理
- 新增 `scripts/lib/doc_consistency.js`、`scripts/test/v58_consistency.mock.js`。
- 新增同源 v5.6 fixture：`scripts/test/fixtures/v56_pcb_route_solve.js`、`scripts/test/fixtures/highspeed_check.js`。
- 修改 `scripts/test/check_consistency.js`、`scripts/test/v57_routing.mock.js`、`SKILL.md`、`THIRD-PARTY-NOTICES.md`、`tools.json`。
- 修改 `references/{dfm,e2e-regression,emi-emc,engineering-calc,interfaces,kelvin-sensing,known-limits,layout,memory,multi-sheet,pitfalls,power-modules,power-return,quality-gates,stackup-2-6,tools-reference,upstream-distillation}.md`。
- 仅注释/warning：`scripts/js/{inspect_to_inventory,pcb_calc,pcb_route_gate,skill_doctor}.js`。

### 第 5 段密集求解器
- 修改 `scripts/js/pcb_route_solve.js`、`scripts/test/route_benchmark.js`、`references/batch-routing.md`、`tools.json`、`skill.yaml`。
- 新增 `scripts/test/v58_dense_solver.mock.js`、`scripts/test/v58_dense_benchmark.js`。
- 修改 `CHANGES-v5.8.md`。

### 第 6 段分类与 GND
- 修改 `scripts/js/{pcb_route_solve,pcb_route,pcb_route_plan,pcb_review,pcb_place,pcb_rules,pcb_stitch}.js`。
- 新增 `scripts/lib/gnd_island.js`、`scripts/test/v58_net_classify.mock.js`、`scripts/test/v58_gnd_island.mock.js`。
- 修改 `scripts/lceda-run.ps1`、`tools.json`、`skill.yaml`、`references/tools-reference.md`、`CHANGES-v5.8.md`。

### 第 7 段布局、审板与证据
- 新增 `scripts/lib/evidence_status.js`、`scripts/test/v58_evidence_status.mock.js`、`scripts/test/v58_place_usability.mock.js`、`scripts/test/v58_review_report.mock.js`。
- 修改 `scripts/js/pcb_place.js`、`scripts/js/pcb_review.js`、`rules/design-profile.json`、`rules/design-profile-4layer.json`。
- 修改 `scripts/lceda-run.ps1`、`tools.json`、`skill.yaml`、`SKILL.md`、`CHANGES-v5.8.md`。

### 第 8 段（上）
- 新增 `scripts/test/v58_pour_regions.mock.js`、`scripts/test/v58_drc_write_map.mock.js`、`scripts/test/v58_teardrops.mock.js`。
- 修改 `scripts/js/pcb_pour.js`、`scripts/js/pcb_board_setup.js`、`scripts/js/pcb_route.js`、`tools.json`、`skill.yaml`、`references/tools-reference.md`、`CHANGES-v5.8.md`。

### 第 8 段（下）
- 新增 `scripts/js/export_netlist.js`、`scripts/js/export_step.js`、`scripts/js/export_pdf.js`。
- 新增 `scripts/test/v58_place_constraints.mock.js`、`scripts/test/v58_exports.mock.js`。
- 修改 `scripts/js/pcb_place.js`、`scripts/js/export_bom.js`、`rules/design-profile.json`、`rules/design-profile-4layer.json`。
- 修改 `tools.json`、`skill.yaml`、`SKILL.md`、`references/tools-reference.md`、`CHANGES-v5.8.md`。
- 新增本说明 `DELIVERY-v5.8-stage08.md` 与 `evidence/` 测试原文。

## 2. 全部测试运行结果

最终全量命令与退出码如下。**完整逐行 stdout/stderr 原文**见 `evidence/stage08-tests.txt`；各阶段历史原文也保留在 `evidence/stage02-tests.txt` 至 `stage07-tests.txt`。

| 命令 | 退出码 |
|---|---:|
| `node scripts/test/check_consistency.js` | 0 |
| `node scripts/test/highspeed_bus.mock.js` | 0 |
| `node scripts/test/pcb_calc.mock.js` | 0 |
| `node scripts/test/pcb_route_solve.mock.js` | 0 |
| `node scripts/test/pcb_tools.mock.js` | 0 |
| `node scripts/test/sch_from_spec.mock.js` | 0 |
| `node scripts/test/v51_fixes.mock.js` | 0 |
| `node scripts/test/v53_upgrades.mock.js` | 0 |
| `node scripts/test/v54_upgrades.mock.js` | 0 |
| `node scripts/test/v55_wave1.mock.js` | 0 |
| `node scripts/test/v55_wave2.mock.js` | 0 |
| `node scripts/test/v56_upgrades.mock.js` | 0 |
| `node scripts/test/v57_board_setup.mock.js` | 0 |
| `node scripts/test/v57_placement.mock.js` | 0 |
| `node scripts/test/v57_routing.mock.js` | 0 |
| `node scripts/test/v57_schematic.mock.js` | 0 |
| `node scripts/test/v58_pad_geometry.mock.js` | 0 |
| `node scripts/test/v58_route_drc_unit.mock.js` | 0 |
| `node scripts/test/v58_p0b_route.mock.js` | 0 |
| `node scripts/test/v58_mutation_outcome.mock.js` | 0 |
| `node scripts/test/v58_board_setup_p0c.mock.js` | 0 |
| `node scripts/test/v58_consistency.mock.js` | 0 |
| `node scripts/test/v58_dense_solver.mock.js` | 0 |
| `node scripts/test/v58_dense_benchmark.js` | 0 |
| `node scripts/test/v58_net_classify.mock.js` | 0 |
| `node scripts/test/v58_gnd_island.mock.js` | 0 |
| `node scripts/test/v58_evidence_status.mock.js` | 0 |
| `node scripts/test/v58_place_usability.mock.js` | 0 |
| `node scripts/test/v58_review_report.mock.js` | 0 |
| `node scripts/test/v58_pour_regions.mock.js` | 0 |
| `node scripts/test/v58_drc_write_map.mock.js` | **1** |
| `node scripts/test/v58_teardrops.mock.js` | 0 |
| `node scripts/test/v58_place_constraints.mock.js` | 0 |
| `node scripts/test/v58_exports.mock.js` | 0 |
| `node scripts/test/placement_benchmark.js` | 0 |
| `node scripts/test/route_benchmark.js --v57` | 0 |
| `node scripts/test/route_benchmark.js --v58` | 0 |

汇总：**37 个命令，36 个退出码 0，1 个退出码 1**。所有通过项均为离线测试/合成板，不是实机证据。

## 3. Benchmark 原文数值

### placement benchmark

| board | HPWL | cross | congMax | congMean | overlap | OOB | comparisonCost |
|---|---:|---:|---:|---:|---:|---:|---:|
| dense-qfp | 2710.23 | 0 | 0.151 | 0.008 | 0 | 0 | 2728.447 |
| connector-bus | 7529.8 | 1 | 0.438 | 0.036 | 0 | 0 | 7628.055 |
| decoupling-cluster | 102.3 | 0 | 0 | 0 | 0 | 0 | 102.3 |
| congested-2layer | 2730.91 | 0 | 0.111 | 0.011 | 0 | 0 | 2744.406 |

### route benchmark --v57

| board | solved/total | vias | length(mil) | bends | angle | turn | zero | conn | padClr | viaClr |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| simple-signal | 8/8 | 0 | 10962.84 | 9 | 0 | 0 | 0 | 0 | 0 | 0 |
| dense-mcu | 16/16 | 4 | 18379.87 | 65 | 0 | 0 | 0 | 0 | 0 | 0 |
| keepout-antenna | 8/8 | 0 | 12256.71 | 25 | 0 | 0 | 0 | 0 | 0 | 0 |
| congested-2layer | 14/14 | 12 | 20359.19 | 64 | 0 | 0 | 0 | 0 | 0 | 0 |
| sdram-4layer | 26/26 | 0 | 48048.32 | 64 | 0 | 0 | 0 | 0 | 0 | 0 |
| negotiation-bottleneck | 3/3 | 0 | 3103.38 | 11 | 0 | 0 | 0 | 0 | 0 | 0 |
| qfp-escape | 6/6 | 0 | 4500 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

### route benchmark --v58 新增合成板

- `dense-qfp-v58`：**50/52 solved，84 vias，46290.11 mil，162 bends**。
- 两个失败网：`V58_SIG46`、`V58_SIG49`，均为 NO_PATH，保留结构化 where/suggestedFix。
- angle/turn/zero/conn/padClr/viaClr 与同网孔边距违规均为 **0**。
- 该板是合成 benchmark，不能据此宣称实机 52 网改善。

## 4. PowerShell 与禁用项检查

Windows 实跑原文：

```text
PS_SYNTAX_OK scripts/detect-easyeda-cli.ps1
PS_SYNTAX_OK scripts/lceda-e2e-regression.ps1
PS_SYNTAX_OK scripts/lceda-pcb-e2e.ps1
PS_SYNTAX_OK scripts/lceda-run.ps1
PS_PARSEFILE_OK scripts/lceda-run.ps1
```

禁用官方自动布局/布线调用扫描仅命中既有注释/禁止声明：

```text
pcb_route.js: 注释中的 startAutoRouting / ULTRA_FAST 禁止声明
pcb_route_plan.js: routingEngine/manual 禁止声明
pcb_route_solve.js: 注释中的 ULTRA_FAST 禁止声明
```

没有新增 `eda.*.autoLayout/autoRouting/startAutoRouting` 调用。`sch_from_spec.js` 的旧自研 `autoLayout` 函数未修改、未当成官方 API。

## 5. 卡点与未完成

### FAIL：DRC 新专项

`scripts/test/v58_drc_write_map.mock.js` 连续三次失败，已按防死循环规则停止，未进行第四次重试：

1. `SyntaxError: Unexpected token ';'`：测试夹具括号错误，已修括号。
2. `AssertionError: 未知叠层 code: TEST-2L`：改用预设 `JLC-2L-1.6MM`。
3. `TypeError: Cannot read properties of undefined (reading 'differentialWidth')`：配置访问路径仍错误，定位后停止，未改测试期望或放宽判定。

DRC 生产代码旧 21 项回归通过，但该专项不能记 PASS。建议后续独立重写夹具，不沿用本次错误路径。

### 未执行阶段

- 第 9 段上/下：差分耦合、BGA 逃逸、River、Push-and-Shove/Gloss。
- 第 10 段：原理图引擎、审板 43 项、连接契约、独立几何检查。
- 第 11 段：桥接接口与全包升版 5.8.0。

上述均未实现，版本因此保持 5.7.0。

## 6. UNMEASURED（实机待 Sus 复验）

- 原 74 项 Safe Spacing 是否都在 dryRun 阶段拦截，以及 2 项 No Connection 最终 DRC。
- 真实 Safe Spacing 原始矩阵结构、单位和官方 run_drc 映射。
- 实机 226→53 幽灵飞线、真实 R-source 板框、变更超时恢复与持久化。
- 实机 52 网求解器改善、BOOT/JTAG 分类、GND 19→8 及 U2.31 闭环。
- 布局超时/参考坐标、372 findings 序列化上限、真实 proposedRegions、泪滴与 DRC。
- 差分/净距/网络类真实配置路径。
- 安装孔/热实测、库存价格、netlist 内容核网、STEP 模型与 PDF 页面内容。

所有 mock、离线计算和合成 benchmark 均未包装成上述实机验证。

## 7. 包结构

```text
lceda-pro-v58-stage08-progress.zip
└── lceda-pro/
    ├── SKILL.md
    ├── skill.yaml
    ├── tools.json
    ├── package.json                 # 仍为 {"type":"commonjs"} 的 CommonJS 范围
    ├── CHANGES-v5.8.md
    ├── DELIVERY-v5.8-stage08.md
    ├── THIRD-PARTY-NOTICES.md      # yyy MIT 署名保留
    ├── scripts/
    ├── references/
    ├── rules/
    └── evidence/                    # 各阶段全部测试原始输出
```

顶层仅一个 `lceda-pro/` 目录，ZIP 内路径使用正斜杠。
