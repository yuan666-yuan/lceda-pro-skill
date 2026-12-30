# JS / Python 分工表（45/45 离线 Python 工具链全量清单）

## 1. 总体架构分工

| 运行时 | 职责边界 | 权威性 | 缺失时行为 |
|---|---|---|---|
| **Node.js (JS，零依赖)** | 全部 39 个主工具：嘉立创 EDA API 交互（29 个画布/Source API，含 `pcb_fanout` / `pcb_tidy_silk` / `pcb_teardrop`）、确定性布线求解（`pcb_route_solve.js`）、河道路由（`pcb_river_route.js`）、落盘门禁（`pcb_route.js` / `pcb_route_gate.js`）、43 项审板（`pcb_review.js`）、工程计算（`pcb_calc.js`）、交付四方对账（`pcb_delivery_check.js`） | **主流程唯一权威** | 必需（Node.js ≥ 18） |
| **Python 3.x（可选辅助）** | 离线只读分析、`.epro2` 原生流几何解析、布线/布局风格审计、离线布局实验、BOM 现金流对比、PDF 数据手册提取、单元测试（共 45 个 `.py`） | 离线辅助与交叉校验；不直接写 EDA 画布 | 优雅降级：JS 主流程 100% 可用，Python 辅助不可用 |

> **重叠口径裁决**：凡与 `scripts/js/*.js` 功能重叠的 `.py` 脚本，一律以 JS 版本为权威，禁止两边各算一套；已废弃的 `.py` 在文件头显式标注 `DEPRECATED (v5.9)` 并说明替代者，仅作交叉校验或回归保留。

---

## 2. 45 个 Python 文件全量分工表（45/45 覆盖）

### 2.1 离线分析 / 审计 / 布局辅助脚本（28 个）

| # | 文件 | 状态 / 权威归属 | 用途 | 输入 | 输出 | 调用时机 | 依赖 |
|---|---|---|---|---|---|---|---|
| 1 | `scripts/bom_cost.py` | 独立辅助 | 对比多套技术合格 BOM 的批量现金采购成本 | 报价 JSON / BOM 清单 | 批量总价对比报告（stdout/JSON） | 选型与降本评审阶段 | 标准库 |
| 2 | `scripts/drc_triage.py` | 独立辅助 | 对实测 DRC 报告做只读分类归因与优先级分诊 | 官方 DRC 导出 JSON/文本 | 分类汇总与修复优先级 | 跑完 `run_drc` 后排查大量违规 | 标准库 |
| 3 | `scripts/gerber_inventory.py` | 独立辅助 | 将 PCB 清单与导出 Gerber ZIP 做文件级交叉核对 | PCB inventory JSON + Gerber ZIP | 缺层/多余层核对报告 | `export_gerber` 后交付签核前 | 标准库 |
| 4 | `scripts/layout_datasheet.py` | 独立辅助 | 从本地芯片 PDF 数据手册提取带页码引用的布局布线建议 | 本地 PDF 文件 + 关键词 | 带页码的候选布局条目 | 新器件原理图/布局规划前 | 可选 `pypdf` |
| 5 | `scripts/pcb_calc.py` | **DEPRECATED**（以 `scripts/js/pcb_calc.js` 为准） | IPC-2221/2141 工程计算器（历史交叉校验保留） | CLI 子命令参数（mm/mil） | 计算结果文本/JSON | 仅交叉校验；生产用 `pcb_calc.js` | 标准库 |
| 6 | `scripts/pcb_charger_review.py` | 独立辅助 | 只读审查充电/功率板顶层散热盘、GND 簇与采样禁布 | `.epro2` / `.epru` / `.epcb2` | 热焊盘与采样禁布审查 findings | 充电/大电流功率板布局布线后 | 可选 `shapely>=2` |
| 7 | `scripts/pcb_connections.py` | 独立辅助 | 从 `.epro2` 原生流提取只读连接清单（不做连通推导） | `.epro2` / PCB 记录流 | 网络与连接对象 inventory | 离线审板前数据盘点 | 标准库 |
| 8 | `scripts/pcb_delivery_review.py` | **DEPRECATED**（以 `scripts/js/pcb_delivery_check.js` 为准） | EasyEDA Pro 交付物只读审计（Shapely 复核保留） | `.epro2` + 导出目录 | 交付完整性交叉复核报告 | 仅 Shapely 复核；主门禁用 `pcb_delivery_check.js` | 可选 `shapely>=2` |
| 9 | `scripts/pcb_finish.py` | 独立辅助 | 只读统计原生泪滴、走线圆弧、网络颜色、铜区与线型 | `.epro2` / PCB 记录流 | 收尾工艺画像 JSON | 投板前工艺收尾复查 | 标准库 |
| 10 | `scripts/pcb_geometry.py` | 核心基础库 | `.epro2` 与 PCB 记录流的只读几何解析与初筛库 | `.epro2` ZIP / PCB 记录 | 文档、层映射、铜线段几何对象 | 被多个离线审计 `.py` 导入复用 | 标准库 |
| 11 | `scripts/pcb_kelvin.py` | 交叉校验（主门禁为 `scripts/js/pcb_delivery_check.js`） | 只读筛查分流电阻开尔文采样引脚配对 | `.epro2` / snapshot JSON | 采样引脚对与潜在混接提示 | 电流采样回路审板复查 | 标准库 |
| 12 | `scripts/pcb_net_profile.py` | 独立辅助 | 只读提取铜线、过孔、引脚、规则与等长组平面几何画像 | `.epro2` / PCB 记录流 | 网络平面几何画像报告 | 高速/等长网离线分析 | 标准库 |
| 13 | `scripts/pcb_pour_keepout.py` | 离线审计（执行权威为 `scripts/js/pcb_pour.js`） | 离线复核覆铜与禁布多边形排斥几何 | `.epro2` / keepout JSON | 禁布重叠与排斥审计报告 | 铺铜后离线几何复核 | 可选 `shapely>=2` |
| 14 | `scripts/pcb_power_routing.py` | 独立辅助 | 只读审查电感下方走线、功率路径与预留电源层 | `.epro2` / PCB 记录流 | 功率布线与预留层审查报告 | 电源/DCDC 布线完成后复核 | 可选 `shapely>=2` |
| 15 | `scripts/pcb_route_audit.py` | 离线补充（主审计为 `scripts/js/pcb_junction_audit.js`） | 基于 `pcb_geometry.py` 对 `.epro2` 命名铜线做走线诊断 | `.epro2` / PCB 记录流 | 走线段诊断清单 | 从 `.epro2` 离线复查铜线质量 | 标准库 |
| 16 | `scripts/pcb_route_gate.py` | **DEPRECATED**（以 `scripts/js/pcb_route_gate.js` 为准） | RT-13 斜线与受保护基线门禁（保留 `.epro2` 交叉校验） | 候选 mm JSON / `.epro2` | 退出码 0/1/2 + 门禁 JSON | 仅 `.epro2` 交叉校验；主门禁用 `pcb_route_gate.js` | 标准库 |
| 17 | `scripts/pcb_spacing.py` | 离线补充（主检查为 `pcb_route_gate.js` / `pcb_review.js`） | RT-04 同层直线平行命名铜线 3W 间距初筛 | `.epro2` / PCB 记录流 | 平行间距违规清单 | 高速/密集走线离线 3W 复核 | 标准库 |
| 18 | `scripts/pcb_style.py` | 独立辅助 | 只读审查布局对齐与走线工整度（全部按 mm 输出） | `.epro2` / snapshot JSON | 布局与走线风格审阅报告 | 人工审板前风格自检 | 标准库 |
| 19 | `scripts/pcb_trace.py` | 独立辅助 | 只读端点链式追踪筛查（不冒充完整铜皮连通推导） | EasyEDA Pro 导出记录 | 端点链与孤立段提示 | 排查可疑断头/悬空线 | 标准库 |
| 20 | `scripts/place_check.py` | 离线辅助（落盘权威为 `scripts/js/pcb_place.js`） | 矩形板框上的离线器件布局距离与越界校验 | 布局 JSON（mm） | 违规与间距报告 | 离线调试 `place_opt.py` 结果时 | 标准库 |
| 21 | `scripts/place_fanout.py` | 独立辅助 | 评估轴对齐 SMD 焊盘首排过孔扇出容量（mm） | 焊盘/封装尺寸参数 | 首排可打孔数与几何余量 | BGA/QFP/密脚扇出可行性预估 | 标准库 |
| 22 | `scripts/place_opt.py` | 离线辅助（主布局工具为 `scripts/js/pcb_place.js`） | 纯标准库离线布局质量评分与坐标实验优化 | 布局 JSON（mm） | 评分与候选坐标 JSON | 不连 EDA 做快速布局方案推演 | 标准库 |
| 23 | `scripts/place_rats.py` | 独立辅助 | 对比两份布局快照（mm）上的 EasyEDA 焊盘级飞线（mil） | 两份布局快照 + 飞线 JSON | 飞线长前后对比统计 | 评估布局改动收益 | 标准库 |
| 24 | `scripts/place_to_cli.py` | **DEPRECATED**（以 `scripts/js/pcb_place.js` 为准） | 把离线布局 JSON 转为 EDA CLI 可执行 JS 片段 | 布局 JSON（mm） | 临时 JS 代码文件 | 仅历史参考；落盘请用 `pcb_place.js` | 标准库 |
| 25 | `scripts/placement_side.py` | 独立辅助 | 管理器件板面归属（`top`/`bottom`/`both` 贯穿包络） | 器件侧别与包围盒数据 | 碰撞包络与面别校验辅助 | 双面贴片布局离线检查 | 标准库 |
| 26 | `scripts/sch_pages.py` | 离线辅助（建图权威为 `scripts/js/sch_from_spec.js`） | 离线多页原理图分组盘点（候选视图，非正式网表/BOM） | 原理图导出/spec JSON | 多页分组与位号重复审计 | 多页原理图审图阶段 | 标准库 |
| 27 | `scripts/shunt_entry.py` | 独立辅助 | 筛查分流电阻两相对矩形 SMD 焊盘的进线对称性 | CLI snapshot JSON + 器件位号 | 分流焊盘进线对称性 findings | 精密电流采样布局布线复核 | 标准库 |
| 28 | `scripts/silkscreen_values.py` | 独立辅助 | 基于归一化 EDA 清单规划与审计丝印 Value 标签 | 归一化 inventory JSON | 丝印标签规划/审计报告 | 丝印整理与可读性复核阶段 | 标准库 |

### 2.2 Python 单元测试套件（17 个）

| # | 文件 | 覆盖目标 | 运行方式 | 实测状态（Python 3.14.10，仅标准库） |
|---|---|---|---|---|
| 29 | `scripts/test_bom_cost.py` | `bom_cost.py` | `python -X utf8 -m unittest discover -s scripts -p "test_*.py"` | PASS |
| 30 | `scripts/test_pcb_calc_copper.py` | `pcb_calc.py` 铜厚层映射 | 同上 | PASS |
| 31 | `scripts/test_pcb_charger_review.py` | `pcb_charger_review.py` | 同上（需可选 `shapely>=2`） | SKIPPED（缺 `shapely`） |
| 32 | `scripts/test_pcb_delivery_review.py` | `pcb_delivery_review.py` | 同上（部分用例需 `shapely>=2`） | PASS（1 用例 skip 缺 `shapely`） |
| 33 | `scripts/test_pcb_finish.py` | `pcb_finish.py` | 同上 | PASS |
| 34 | `scripts/test_pcb_kelvin.py` | `pcb_kelvin.py` | 同上 | PASS |
| 35 | `scripts/test_pcb_net_profile.py` | `pcb_net_profile.py` | 同上 | PASS |
| 36 | `scripts/test_pcb_pour_keepout.py` | `pcb_pour_keepout.py` | 同上（需可选 `shapely>=2`） | SKIPPED（缺 `shapely`） |
| 37 | `scripts/test_pcb_power_routing.py` | `pcb_power_routing.py` | 同上（需可选 `shapely>=2`） | SKIPPED（缺 `shapely`） |
| 38 | `scripts/test_pcb_route_gate.py` | `pcb_route_gate.py` | 同上 | PASS |
| 39 | `scripts/test_pcb_sides.py` | `placement_side.py` | 同上 | PASS |
| 40 | `scripts/test_pcb_spacing.py` | `pcb_spacing.py` | 同上 | PASS |
| 41 | `scripts/test_pcb_style.py` | `pcb_style.py` | 同上 | PASS |
| 42 | `scripts/test_pcb_trace.py` | `pcb_trace.py` | 同上 | PASS |
| 43 | `scripts/test_place_escape.py` | `place_fanout.py` | 同上 | PASS |
| 44 | `scripts/test_power_finish.py` | `pcb_finish.py` / 功率收尾边界 | 同上（流式用例需 `shapely>=2`） | PASS（1 用例 skip 缺 `shapely`） |
| 45 | `scripts/test_sch_pages.py` | `sch_pages.py` | 同上 | PASS |

> 汇总：45/45 `.py` 均通过 `python -m py_compile`；仅标准库环境下 `unittest discover` 运行 **102 tests：97 passed，5 skipped（均因可选 `shapely` 未装），0 failed**。
