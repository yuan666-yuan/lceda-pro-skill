# 墨芯阅读器（PCB3）— lceda-pro v5.9.3 导出与证据打包报告

## 0. 项目归属与展示声明

- **原理图来源**：立创开源广场「墨芯阅读器」开源项目。
- **展示说明**：本次为同一原理图下基于 `lceda-pro` skill `v5.9.3`（官方 CLI + 零依赖 Node 工具链，禁官方自动布局/自动布线）完成的 AI 自动布局布线实机案例展示与交付证据打包；本次操作仅执行**只读核查与官方 CLI 导出**，未改动任何布局、布线、铺铜或图元。
- **板框差异声明**：本次 `PCB3` 板框与原开源项目不同——原项目为 `98.5 × 62.0 mm` L 形板框，本次为 **`100.00 × 65.00 mm` 矩形板框**（Layer 11 中心线尺寸 `3937.01 × 2559.06 mil`；含 `6 mil` 板框线宽的实测包围盒为 `3943.01 × 2565.06 mil`，即 `100.15 × 65.15 mm`）。
- **工具与环境**：嘉立创 EDA 专业版桌面端 `v4.1.140`（`HALF_OFFLINE` 模式），`lceda-pro` skill `v5.9.3`，规范文件 `rules/design-profile-4layer.json`，目标文档 `PCB3`（UUID `276845541cb6e850`）。

---

## 1. 全量工具回读指标（零估算）

以下全部数字直接来自导出前对实时激活文档 `PCB3` 执行的 `pcb_inspect`、`run_drc`、`pcb_review` 与只读 API 回读。

### 1.1 基础规模与板框

| 指标 | 实测值 | 数据来源 |
|---|---|---|
| 器件总数 | **`110`** | `pcb_inspect` / `pcb_PrimitiveComponent.getAll()` |
| 网络总数 | **`74`** | `pcb_inspect` / `pcb_Net.getAllNetsName()` |
| 焊盘总数 | **`390`**（含 `386` 器件焊盘 + `4` 独立安装孔焊盘） | `pcb_PrimitivePad.getAll()` |
| 剩余飞线数 | **`0`**（`totalLength = 0`） | `pcb_inspect` / `pcb_Document.getRatlines()` |
| 铺铜区数 | **`6`**（`L1 Top GND`、`L2 Bottom GND`、`L15 Inner1_GND`、`L16 Inner2_PWR` 三分区 `3V3`/`+5V`/`VSYS`） | `pcb_PrimitivePour.getAll()` |
| 禁布区（Region）数 | **`13`** | `pcb_PrimitiveRegion.getAll()` |
| 填充/泪滴图元数 | **`365`**（热隔离岛内 `0` 个） | `pcb_PrimitiveFill.getAll()` |
| 板框尺寸（中心线 / 含线宽包围盒） | **`100.00 × 65.00 mm`**（`3937.01 × 2559.06 mil`） / 包围盒 `[-3.00..3940.01, -3.00..2562.06] mil`（`3943.01 × 2565.06 mil`，`100.15 × 65.15 mm`） | `pcb_inspect` / Layer 11 BBox |

### 1.2 层数与叠层（`pcb_Layer.getStackup()` 原始回读）

- **有效铜层数**：**`4` 层**（外层 `1 oz`，内层 `1 oz`，4 层均为 `SIGNAL` 正片层）。
- **总厚度回读**：`66.680 mil`（`1.694 mm`）。

| zIndex | Layer ID | 层名称 | 类型 / 材质 | 实测厚度（mil） | 介电常数 (`εr`) | 备注 |
|---:|---:|---|---|---:|---:|---|
| 3 | 5 | Top Solder Mask Layer | `SOLDER_MASK` | `0.394` | `3.3` | — |
| 1000 | 1 | Top Layer | `TOP`（铜，`1 oz`） | `1.379` | — | 主走线 + `GND` 铺铜 |
| 1001 | 361 | Dielectric1 | `FR4`（介质） | `59.449` | `4.5` | 2L→4L 切换占位值（见 §4） |
| 1001 | 15 | Inner1_GND | `SIGNAL`（铜，`1 oz`） | `1.378` | — | 整板完整 `GND` 参考平面 |
| 1002 | 362 | Dielectric2 | `PP`（介质） | `0.465` | `4.5` | 2L→4L 切换占位值（见 §4） |
| 1003 | 16 | Inner2_PWR | `SIGNAL`（铜，`1 oz`） | `1.378` | — | `3V3` 主平面 + `+5V` 岛 + `VSYS` 岛 |
| 1004 | 363 | Dielectric3 | `PP`（介质） | `0.465` | `4.5` | 2L→4L 切换占位值（见 §4） |
| 9000 | 2 | Bottom Layer | `BOTTOM`（铜，`1 oz`） | `1.378` | — | 辅助走线 + `GND` 铺铜 |
| 10000 | 6 | Bottom Solder Mask Layer | `SOLDER_MASK` | `0.394` | `3.3` | — |

### 1.3 走线段数、各层占比与内层信号线条数

- **走线图元合计**：直线段 **`744`** 条（`pcb_PrimitiveLine`）+ 真实圆弧 **`424`** 条（`pcb_PrimitiveArc`）= 合计 **`1,168`** 条走线图元；总走线长度 **`75,640.91 mil`**（`1,921.28 mm`）。
- **内层信号线条数**：**`0`**（`L15 Inner1_GND` 直线 `0` / 圆弧 `0`；`L16 Inner2_PWR` 直线 `0` / 圆弧 `0`）。

| 铜层 | 直线段数（占比） | 真实圆弧数（占比） | 走线图元合计（占比） | 走线总长 mil / mm（占比） |
|---|---:|---:|---:|---:|
| `L1 Top Layer` | `626`（`84.14%`） | `346`（`81.60%`） | `972`（`83.22%`） | `55,102.23 mil` / `1,399.60 mm`（`72.85%`） |
| `L2 Bottom Layer` | `118`（`15.86%`） | `78`（`18.40%`） | `196`（`16.78%`） | `20,538.68 mil` / `521.68 mm`（`27.15%`） |
| `L15 Inner1_GND` | `0`（`0.00%`） | `0`（`0.00%`） | `0`（`0.00%`） | `0.00 mil` / `0.00 mm`（`0.00%`） |
| `L16 Inner2_PWR` | `0`（`0.00%`） | `0`（`0.00%`） | `0`（`0.00%`） | `0.00 mil` / `0.00 mm`（`0.00%`） |
| **合计** | **`744`**（`100%`） | **`424`**（`100%`） | **`1,168`**（`100%`） | **`75,640.91 mil` / `1,921.28 mm`**（`100%`） |

### 1.4 过孔总数分类统计（`238` 个，全部为通孔 `viaType = 0`）

- **按孔径/外径规格**：`24/12 mil` × **`130`**、`22/12 mil` × **`85`**、`20/10 mil` × **`18`**、`18/10 mil` × **`5`**（合计 `238`）。
- **按网络类别拆分（GND / 电源 / 信号）**：

| 类别 | 过孔数 | 占比 | 逐网络明细（全部来自 `pcb_PrimitiveVia.getAll()`） |
|---|---:|---:|---|
| **GND（地）** | **`128`** | `53.78%` | `GND`: 128（含散热阵列 `U1.9`×6 / `U9.9`×6 / `U2.41`×9 / `U10.9`×2、`X1` 屏蔽环×9、高速回流孔、板边/网格缝合孔及孤立焊盘逃逸孔） |
| **电源（Power）** | **`54`** | `22.69%` | `3V3`: 24、`+5V`: 7、`BAT+`: 7、`VSYS`: 6、`$1N291`（VMAIN）: 4、`VGH`（+15V）: 3、`VGL`（-15V）: 3（注：`$1N139` 为 0 孔） |
| **信号（Signal）** | **`56`** | `23.53%` | `I2C_SCL`: 7、`I2C_SDA`: 5、`$1N247`: 5、`RTC_INT`: 4、`PWR_KEY_N`: 3、`DM`: 2、`USB_DP`: 2、`USB_DM`: 2、`RESE`: 2、`SD_CMD`: 2、`$1N146`: 2、`SD_D0`: 2、`SD_PWR`: 2、`$1N52`: 2、`$1N54`: 2、`$1N5`: 2、`ACC_INT1`: 2、`PWR_HOLD`: 2、`KEY1`: 2、`KEY2`: 2、`KEY3`: 2 |
| **合计** | **`238`** | `100.00%` | `128 + 54 + 56 = 238` |

### 1.5 USB 差分对长度与偏差

| 差分对名称 | 正端（P）实测长度 | 负端（N）实测长度 | 长度偏差（Skew） | 规则上限 | 官方差分 DRC |
|---|---|---|---|---|---|
| **`USB_MCU`**（`USB_DP` / `USB_DM`） | `1794.953 mil`（`45.592 mm`） | `1793.464 mil`（`45.554 mm`） | **`1.489 mil`**（`0.038 mm`） | `10.0 mil`（`0.254 mm`） | **0 错（通过）** |
| **`USB_RAW`**（`DP` / `DM`） | `369.773 mil`（`9.392 mm`） | `370.196 mil`（`9.403 mm`） | **`0.423 mil`**（`0.011 mm`） | `10.0 mil`（`0.254 mm`） | **0 错（通过）** |

---

## 2. 导出前强制门禁复核结果

### 2.1 官方 `run_drc`（`target: "pcb"`, `strict: true`）

- **执行状态**：`ok: true`｜`state: "passed"`｜`pass: true`｜`complete: true`｜耗时 `1,902 ms`。
- **检查分类数**：**`8` 大类**｜**总错误数：`0`**｜`failedItems: 0`｜`items: []`。

| DRC 规则分组 | 错误数 |
|---|---:|
| `Clearance Error` | `0` |
| `Clearance Error in the same footprint` | `0` |
| `Physical Error` | `0` |
| `Differential Pair Error` | `0` |
| `Connection Error` | `0` |
| `Netlist Error` | `0` |
| `Panel Interference` | `0` |
| `Creepage Error` | `0` |
| **合计** | **`0`** |

### 2.2 43 项 `pcb_review` 体检结论

- **执行状态**：`ok: true`｜`reviewChecksV58.checkCount = 43`｜`unmeasured = []`｜耗时 `42,304 ms`。
- **综合判定**：`passed: false`（总记录 `1,191` 项，`droppedFindings = 0`；在 `failOn = [acuteAngle, ratline, short, traceWidth, keepout, annularRing]` 中**仅命中 `traceWidth = 5`**，其余 5 项硬失败类别均为 `0`）。
- **全量分类计数（如实记录）**：
  - **硬失败类（`failOn`）**：`acuteAngle = 0`、`ratline = 0`、`short = 0`、`keepout = 0`、`annularRing = 0`、**`traceWidth = 5`**（明细：`+5V` 最小 `10 mil` 属 `R28.2` 100 kΩ 检测支路；`3V3` / `GND` 最小 `6 mil` 属热隔离岛刻意控导热走线；`PWR_HOLD` `8 mil` / `PWR_KEY_N` `10 mil` 属 <1 mA 逻辑控制线被 `^PWR` 正则误归类为 power）。
  - **告警类**：`danglingStub = 770`、`weakJunction = 176`（离线审计仅扫描 `pcb_PrimitiveLine` 未解析 424 条 `pcb_PrimitiveArc` 切点所致，已由官方 DRC `Connection Error = 0` 交叉证伪）、`padExit = 83`、`rightAngle = 35`、`routeNeatness = 27`、`viaSize = 24`（`20/10` 与 `18/10` 局部细孔）、`viaOnPad = 23`（4 颗芯片散热焊盘内散热孔）、`decoupling = 20`、`crosstalk3W = 9`、`viaBudget = 8`、`parallelSpacing = 7`、`crystal = 2`、`diffPair = 2`（仅 `USB_RAW` `DP` 0 孔 vs `DM` 2 孔对称告警，无等长差告警）、`returnVia = 0`、`duplicateOverlaps = 0`。

---

## 3. 官方 CLI 导出结果与 `export_bom` v5.9.3 修复实机验证

所有制造文件均经官方 `lceda-pro` CLI（`lceda-run.ps1`）直接导出至 `C:\Users\21652\Desktop\lceda-pro-case-moxin-v593\`，全程未点击 GUI。

### 3.1 `export_bom` v5.9.3 修复专项验证（PCB 页焦点直出）

- **调用条件**：当前激活焦点严格停留在 `PCB3` 页，参数 `{"source": "pcb", "fileType": "csv", "fileName": "BOM_moxin_PCB3"}`，未切换至原理图页，未使用任何绕过手段。
- **工具回读结果**：
  - `ok: true`、`retriedAfterActivate: false`（首次直接成功，无激活重试）
  - 编码与格式：带 BOM (`FF FE`) 的 `UTF-16LE` 制表符分隔文本，大小 **`9,748 B`**
  - 字段列（11 列完整）：`No.`, `Quantity`, `Designator`, `Footprint`, `Value`, `Comment`, `Device`, `LCSC Part`, `Supplier`, `Manufacturer`, `Manufacturer Part`
  - **数据行数与器件对账**：
    - 合并分组后 BOM 数据行数：**`55` 行**（按 `export_bom` v5.9.3 默认 `PCB_DEFAULT_COLS` 按封装/阻容值/型号/LCSC 料号合并同类项）
    - 全部 55 行 `Quantity` 求和：**`110`**
    - 全部 55 行展开唯一位号数：**`110`**（`missingInBom = 0`，`extraInBom = 0`，与 `PCB3` 实测 `110` 颗器件 **100% 精确一致**）
  - **验证结论**：**v5.9.3 `export_bom` 修复在 PCB 页焦点直出场景下实机验证通过**（无 0 行空表问题，列完整，110/110 位号全覆盖）。

### 3.2 全部交付文件清单与校验

| 文件名 | 导出方式 | 大小（字节） | 实测内容核验 | SHA-256 |
|---|---|---:|---|---|
| `ProPrj_moxin_PCB3_v593.epro2` | 官方 `eda.sys_FileManager.getProjectFile`（只读导出当前工程副本，不动原工程） | `711,106` | 含 `project2.json`（`43,483 B`）与 `墨芯阅读器.epru`（`5,365,854 B`）；注：Pro v4.1.140 官方单文件工程扩展名为 `.epro2` | `9E2D47EBEBCC4D706E7EC8D33C38B3822EAC2E3113FF3EC73DEA5BCBCF755621` |
| `Gerber_moxin_PCB3.zip` | `export_gerber`（`unit: mm`） | `306,912` | 共 17 文件：4 铜层（`GTL`/`G1`/`G2`/`GBL`）、阻焊（`GTS`/`GBS`）、丝印（`GTO`/`GBO`）、钢网（`GTP`）、板框（`GKO`）、钻孔（`PTH`/`NPTH`/`Via` 3 份 `.DRL` + `GDD`）、`GDL`、飞针测试 JSON | `C9F39C59C57A5A6438D9FAE8E53507F76BDBCF131EC07F4183A12D1631A58498` |
| `BOM_moxin_PCB3.csv` | `export_bom`（`source: pcb`, `csv`） | `9,748` | `55` 分组数据行，`sum(Quantity) = 110`，110/110 位号零遗漏零多余 | `708AB6504BF84B11CAC8AC6511763B471C1383267E33F0849EE47BBB2AA5E946` |
| `PickAndPlace_moxin_PCB3.csv` | `export_pnp`（`csv`, `unit: mm`） | `42,784` | `110` 数据行，110/110 位号零遗漏零多余 | `4DCF634C7CDEAD77FA80093C7F1145F9D53B7D8322EFE032B7EA910A2D058DE6` |
| `board_PCB3.png` | 官方只读 `zoomToBoardOutline` + `dmt_EditorControl.getCurrentRenderedAreaImage` | `1,021,924` | 实机渲染画布 PNG，已视觉核验清晰完整（四层铜区、水滴圆弧、天线净空与热隔离岛均可见） | `8F64C16F907810F98256EE5377E3796C3C68E6F9389AE0130DDE86AD78AC6E22` |
| `run-report-moxin.md` | 本报告 | 见目录 | 含全部实测数字、导出核验与 UNMEASURED 清单 | — |

### 3.3 截图生成情况说明

- **板图截图**：已由官方只读 API `eda.dmt_EditorControl.getCurrentRenderedAreaImage()` 生成并保存为 `board_PCB3.png`（非 GUI 点击、非伪造）。
- **DRC 通过界面截图**：**缺失（未生成）**。嘉立创 EDA 官方 CLI / 扩展 API 不提供 DRC 侧边栏 UI 窗口截图接口；按硬约束禁止 GUI 点击且严禁伪造截图，DRC 通过凭证以 §2.1 官方 `run_drc (strict: true)` 实机回读为准。

---

## 4. UNMEASURED（未测量 / 未执行 / 需人工复核项）

1. **叠层介质厚度与 90 Ω 阻抗实测**：`pcb_Layer.getStackup()` 读出 2 层转 4 层残留占位介质厚度（`59.449 / 0.465 / 0.465 mil`）；`USB_MCU`（`10 / 6 mil`）系按 `7628` 压合估算，未做嘉立创官网实际层压型号阻抗核验与 SI 仿真（**UNMEASURED**）。
2. **原理图 DRC**：本次导出前严格门禁仅对 `PCB3` 执行 `run_drc (target: "pcb", strict: true)`，未执行原理图侧 DRC（**UNMEASURED**）。
3. **BOM 商业与料号属性**：`export_bom` 回读显示 `stock = UNMEASURED`、`price = UNMEASURED`、`libraryTypeUnmeasured = 110`，另有 `20` 颗器件缺少 LCSC 料号字段（`missingLcsc = 20`，如 `TP1`/`TP2` 等测试点或原生封装件），`invalidLcsc = 0`。
4. **`pcb_review` 显式高速规则段**：因未传入 `highSpeed.busGroups / diffPairs / clockNets` 外部配置，`highSpeedEvidence.status = UNMEASURED (not_in_source)`。
5. **盘中孔工艺与报价**：`U1.9` / `U9.9` / `U2.41` / `U10.9` 散热盘含过孔，过孔塞油或树脂塞孔的板厂工艺与费用属 **UNMEASURED**。
6. **生产前 CAM 与外部仿真**：未执行 Gerber CAM 人工复审、SI/PI/热仿真及 3D 外壳装配干涉检查。
7. **DRC 面板 UI 截图**：缺失（官方 CLI 无对应截图 API）。
