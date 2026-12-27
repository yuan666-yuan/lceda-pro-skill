# lceda-pro（嘉立创 EDA 专业版通用 Agent Skill）

基于嘉立创 EDA 专业版官方 `lceda-pro` CLI（`doctor / open / invoke / session / mode / doc / format`）与零依赖 Node.js 工具链的端到端原理图/PCB 自动化、工程审查与离线辅助技能包。

> **硬性红线**
> - **禁用官方自动布局与自动布线**：严禁调用或触发 `autoLayout` / `autoRouting` / `startAutoRouting` / `ULTRA_FAST` 及菜单等价物。
> - **关键网手工 / 普通网候选受控**：电源、地、时钟、差分、射频等关键网保持手工/半自动；普通信号网才走自研离线求解器 `pcb_route_solve.js` 生成候选，且必须经过 `pcb_route(dryRun:true)` 与人工确认门禁方可落盘。
> - **不做 GUI 点击 / 鼠标自动化 / 第三方非官方桥接**；不做封装创建工具，不做模式开关。

## 环境依赖与降级边界

| 组件 | 要求 | 说明与降级边界 |
|---|---|---|
| **Node.js** | ≥ 18（已于 `v26.14.0` 离线实测） | **核心必需**。33 个主工具（23 个 EDA 画布/Source API 工具 + 10 个离线 Node 工具）均为零第三方 npm 依赖。 |
| **嘉立创 EDA 专业版桌面端** | ≥ v4.1.70（`addNetFlag` ≥ v4.1.83，`getStackup` ≥ v4.1.93） | 实机操作必需；PCB 画布工具要求 `OFFLINE` 或 `HALF_OFFLINE` 模式并开启外部交互/导出权限。 |
| **Python 3.x（可选）** | Python 3.x（实测 `Python 3.14.10`） | **仅用于 `scripts/` 下 45 个离线分析/风格/审计/布局辅助 `.py` 脚本与测试**。**无 Python 时，全部 33 个 JS 主工具与完整原理图/PCB 自动化主流程 100% 正常运行**，仅离线 Python 辅助脚本降级为不可用。 |
| **可选 Python 三方库** | `shapely>=2`（用于 4 个几何/铜区审查 `.py`）、`pypdf`（用于 `layout_datasheet.py`） | 未安装时其余纯标准库 `.py` 脚本正常运行，需 Shapely 的 4 个脚本及其测试自动跳过/不可用。 |

## JS / Python 分工概览

- **JS 主工具链（33 个，`scripts/js/*.js`）**：负责全部嘉立创 EDA API 交互、声明式河道生成与确定性布线求解、落盘干跑门禁、43 项审板、IPC/阻抗计算与交付四方对账——**主流程唯一权威**。
- **Python 离线辅助链（45 个，`scripts/*.py`）**：负责 `.epro2` 原生流离线分析、布局/走线风格审阅、DRC 分诊、Gerber 清单核对、BOM 现金流对比、PDF 手册提取与交叉校验。完整 45/45 分工、输入输出及重叠裁决见 [references/js-python-division.md](references/js-python-division.md)。

## 快速开始

```powershell
# 1. 环境与工具链离线自检
node scripts/js/skill_doctor.js --text

# 2. 实机前置检查（需运行嘉立创 EDA 专业版）
lceda-pro doctor
lceda-pro mode query

# 3. 端到端两阶段 PCB 流程（先只读 plan，确认后再 implement）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-pcb-e2e.ps1 -Project "C:/work/demo.eprj3" -Phase plan
```

## 离线测试

```powershell
# 全量 JS 离线测试与合成板基准
Get-ChildItem scripts/test/*.js | ForEach-Object { node $_.FullName }

# 离线 Python 语法检查与单元测试（需要 Python 3.x）
python -X utf8 -m unittest discover -s scripts -p "test_*.py"
```

> 证据纪律：所有离线 mock 与合成板测试结果仅代表离线逻辑正确性，不等价于嘉立创 EDA 实机通过；实机未验证项一律标注 `UNMEASURED`。

## 归属与许可

- Author: `yuan666-yuan`
- 第三方 MIT 归属声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
