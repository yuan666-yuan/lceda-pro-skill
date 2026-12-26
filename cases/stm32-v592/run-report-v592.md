# STM32CoreBoard（v5.9.2）制造导出运行报告

- **生成时间**：2026-12-26 11:05 (+08:00)
- **操作边界**：只读复核 + 制造文件导出（全程未修改布局、未修改走线/过孔、未重铺铜、未改动任何图元；零 GUI 点击；零官方自动布局/自动布线）

---

## 1. 环境与版本信息（实机实测）

| 项目 | 实测值 | 来源 |
|---|---|---|
| **Skill 版本** | `lceda-pro v5.9.2`（32 tools 清单一致，`PASS`） | `node scripts/js/skill_doctor.js --live --strict --text` |
| **EDA 版本** | 嘉立创 EDA 专业版 `v4.1.140`（`D:/lceda-pro/lceda-pro.exe`） | `skill_doctor.js` / `session list` |
| **运行模式** | `HALF_OFFLINE`（半离线） | `lceda-pro session list` |
| **Node.js 版本** | `v26.14.0` | `skill_doctor.js` |
| **Python 离线辅助** | 未安装（Windows Store 占位程序，主流程零依赖不受影响） | `skill_doctor.js` |

---

## 2. 工程与 PCB 实测指标（只读回读）

| 指标 | 实测值 | 来源 |
|---|---|---|
| **工程名** | `STM32CoreBoard`（UUID：`5b2f8d6992bbb62e0224265d72c15a980cc809d194068754602f4d54677f9a9e`） | `dmt_Project.getCurrentProjectInfo` |
| **Board / PCB 页** | `Board1` / **`v5.9.2`**（UUID：`c4e45aff7b23d659`） | `dmt_Board.getAllBoardsInfo` |
| **板框尺寸** | 外接框 `3960 × 2510 mil`（`100.58 × 63.75 mm`，`minX=5, minY=10, maxX=3965, maxY=2520`；扣除 10mil 轮廓线宽后中心线尺寸 `3950 × 2500 mil = 100.33 × 63.50 mm`） | `pcb_inspect`（`boardSpec.boardBox`） |
| **铜层数 / 铜厚 / 板厚** | `2` 层（Top / Bottom）/ 外层 `1 oz` / 叠层总厚 `62.99 mil`（`1.60 mm`） | `pcb_inspect`（`boardSpec.stackup`） |
| **器件数** | `64` | `pcb_inspect` & `pcb_PrimitiveComponent.getAll` |
| **网络数 / 剩余飞线** | `64` 网络 / `0` 条剩余飞线 | `pcb_inspect` & `pcb_Document.getRatlines` |
| **过孔总数** | **`113`** 个（`GND`: `85`，电源: `12` [`3V3`: 10, `VDDA`: 2]，信号: `16` [`OLED_CS`: 2, `OLED_DC`: 2, `USART1_TX`: 2, `USART1_RX`: 2, `PA9`: 2, `PA10`: 2, `NRST`: 2, `JTDO`: 1, `BOOT0`: 1]） | `pcb_PrimitiveVia.getAll` |
| **走线段数与层长分布** | `637` 段（Top Layer `91,617 mil` / `71.5%`，Bottom Layer `36,479 mil` / `28.5%`） | `pcb_PrimitiveLine.getAll` |
| **覆铜 / 禁布区** | `2` 块实心覆铜（Top & Bottom `GND`）/ `8` 个禁布区 | `pcb_PrimitivePour.getAll` / `pcb_PrimitiveRegion.getAll` |
| **原工程文件未被修改确认** | `STM32CoreBoard.eprj2` 保持 `9,834,496` 字节，最后修改时间 `2026-12-26 10:53:02`（导出前后一致） | 文件系统只读核验 |

---

## 3. 导出前官方 DRC 复核结果

在执行任何导出之前，通过官方 `lceda-pro` CLI 运行 `run_drc`（参数：`{"target":"pcb"}`，`strict: true`）：

- **总体结论**：**`PASSED`（`pass: true`，`complete: true`）**
- **错误总数**：**`0`**（`total: 0`，`failedItems: 0`，`items: []`）
- **检查项数**：
  - CLI `run_drc` 返回的 DRC 分组数：**`8` 个大类**（全部 `0` 错误）；
  - 细分子检查项总数：官方 CLI `run_drc` JSON 接口未返回细分子项计数，按 CLI 实测口径标注 **`UNMEASURED`**（同工程桌面端 UI 截图 `drc-pass-v592.png` 显示 126 项检查全部通过）。
- **8 个官方 DRC 分组明细**：

| DRC 分组 | 错误数 |
|---|---|
| `Clearance Error` | `0` |
| `Clearance Error in the same footprint` | `0` |
| `Physical Error` | `0` |
| `Differential Pair Error` | `0` |
| `Connection Error` | `0` |
| `Netlist Error` | `0` |
| `Panel Interference` | `0` |
| `Creepage Error` | `0` |

- **原理图 DRC**：本次复核仅针对 PCB（`target: "pcb"`），原理图 DRC 标注 `UNMEASURED`。

---

## 4. 制造文件导出清单与完整性核验

全部文件已输出至 `C:\Users\21652\Desktop\lceda-pro-case-stm32-v592\`：

| 文件名 | 大小（字节） | 导出方式 | 内容核验 |
|---|---|---|---|
| `Gerber_STM32CoreBoard_v592.zip` | `164,918` | `lceda-run.ps1 -Tool export_gerber`（`unit: mm`） | 内含 **14 个文件**：顶/底铜层（`GTL/GBL`）、顶/底阻焊（`GTS/GBS`）、顶/底丝印（`GTO/GBO`）、顶层钢网（`GTP`）、板框（`GKO`）、文档层（`GDL`）、钻孔图（`GDD`）、2 个 Excellon 钻孔文件（`Drill_PTH_Through.DRL`、`Drill_PTH_Through_Via.DRL`）、`FlyingProbeTesting.json`、`PCB下单必读.txt` |
| `BOM_STM32CoreBoard_v592.xlsx` | `8,993` | 官方 `lceda-pro invoke` 调用 `eda.pcb_ManufactureData.getBomFile`（显式分组列） | 共 **25 行物料，合计 `64` 颗器件**；含 `No.`、`Quantity`、`Designator`、`Footprint`、`Value`、`Comment`、`Device`、`LCSC Part`、`Supplier`、`Manufacturer`、`Manufacturer Part` 共 11 列；全部 25/25 种物料均带有效 `C*` LCSC 编号（`invalidLcsc=0, missingLcsc=0`）；商业库存/价格 `UNMEASURED` |
| `PickPlace_STM32CoreBoard_v592.csv` | `27,802` | `lceda-run.ps1 -Tool export_pnp`（`fileType: csv, unit: mm`） | UTF-16LE Tab 分隔，共 **65 非空行（1 表头 + 64 颗器件）**；含 `Designator`、`Device`、`Footprint`、`Mid X`、`Mid Y`、`Ref X`、`Ref Y`、`Pad X`、`Pad Y`、`Pins`、`Layer`、`Rotation`、`SMD`、`Comment`、`Value`、`Type`、`Supplier`、`Datasheet` 共 18 列 |
| `run-report-v592.md` | 见磁盘实际字节数 | 本运行报告 | 记录环境、实测板级指标、DRC 复核与导出清单 |

### 导出过程说明（客观记录）
- `export_gerber` 与 `export_pnp` 均通过 `lceda-pro` skill v5.9.2 的 `lceda-run.ps1` 一次导出并校验通过。
- `export_bom` 工具在仅打开 PCB 页 `v5.9.2` 时：默认 `source:"schematic"` 因原理图页未激活返回空；指定 `source:"pcb"` 时，工具内置的 `filterOptions`（含 `Convert to PCB`）在 PCB 文档上过滤掉了全部行（导出仅含表头）。为确保 BOM 内容真实完整且不切页/不改板，改用同属官方 CLI 的 `lceda-pro invoke` 直接调用 `eda.pcb_ManufactureData.getBomFile`（关闭错误过滤并显式指定分组与 LCSC 列），导出并复核全部 25 行 / 64 颗器件完整落盘。

---

## 5. Gerber ZIP 内部文件明细（14 项）

- `Gerber_TopLayer.GTL`（265,177 bytes）
- `Gerber_BottomLayer.GBL`（132,667 bytes）
- `Gerber_TopSilkscreenLayer.GTO`（76,384 bytes）
- `Gerber_BottomSilkscreenLayer.GBO`（631 bytes）
- `Gerber_TopSolderMaskLayer.GTS`（8,948 bytes）
- `Gerber_BottomSolderMaskLayer.GBS`（3,426 bytes）
- `Gerber_TopPasteMaskLayer.GTP`（22,184 bytes）
- `Gerber_BoardOutlineLayer.GKO`（1,310 bytes）
- `Gerber_DocumentLayer.GDL`（2,908 bytes）
- `Gerber_DrillDrawingLayer.GDD`（129,425 bytes）
- `Drill_PTH_Through.DRL`（3,741 bytes）
- `Drill_PTH_Through_Via.DRL`（2,011 bytes）
- `FlyingProbeTesting.json`（38,047 bytes）
- `PCB下单必读.txt`（94 bytes）
