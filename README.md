# lceda-pro-skill

面向 **嘉立创 EDA 专业版（EasyEDA Pro / `lceda-pro` CLI）** 的 AI Agent Skill：实现从 PCB 体检、布局、布线、铺铜、缝合地孔、工程计算、审板到 DRC 与生产文件导出的端到端自动化工作流。

> **设计红线**：绝不调用嘉立创官方 `autoLayout` / `autoRouting` / `startAutoRouting` / `ULTRA_FAST`。关键网（电源、晶振、高速/差分）保持手工/半自动规划；普通信号网可由自研离线求解器 `pcb_route_solve` 生成候选，经 `dryRun` 与人工确认后再由 `pcb_route` 显式落线。

## 核心特性

- **20 个自动化与分析工具**：涵盖原理图抄画、PCB 快照（`pcb_inspect`）、模块化布局（`pcb_place`）、布线规划（`pcb_route_plan`）、显式落线（`pcb_route`）、铺铜与禁布（`pcb_pour`）、地孔缝合（`pcb_stitch`）、36 项审板（`pcb_review`）、官方 DRC 与 Gerber/BOM/PNP 导出。
- **自研离线布线求解器（`pcb_route_solve`）**：基于 `TypedArray` + 二叉堆的 8 向 45° A* 求解，支持 `rip-up & reroute` 与 `busGroup`（整组同层、45° 蛇形等长、差分对平移）。
- **零依赖工程计算器（`pcb_calc`）**：支持 IPC-2221 线宽/载流、过孔载流、单端/差分阻抗、爬电间距、延迟、热阻、PDN 目标阻抗与电源路径评级。
- **融合知识库与工具链（v5.0+）**：完整并入 `yyy-skill` v1.0.0（MIT）设计规范、API/格式快照与 Python 审查脚本；v5.1 新增零依赖 Node 数据桥接 `inspect_to_inventory.js`，打通 `pcb_route_plan` / `pcb_inspect` 与 `yyy` 工具链。
- **v5.1 实机避坑加固**：默认 `viaType=0`（THROUGH）、跳过 THT 插件地焊盘、矩形焊盘 bbox 与孔间距校验、排除多脚排针误判安装孔、`clearExisting` 原子重布、`-ArgsFile` 与超 10 KB 自动 `--code-file` 包装规避 Windows 32 KB 命令行上限。

## 快速安装

1. 从 [Releases](../../releases) 下载最新的 `lceda-pro-skill-v5.1.zip` 并解压。
2. 将解压后的 `lceda-pro/` 目录放入你的 Agent Skill 目录，例如：
   ```text
   ~/.agents/skills/lceda-pro/
   ```
3. 先阅读根目录 `SKILL.md`；涉及 `yyy` 知识库与 Python 工具时，查阅 `references/yyy-integration.md` 的任务路由表。

## 运行环境

- **Windows**（推荐）+ 嘉立创 EDA 专业版（官方 `lceda-pro` CLI，v4.1.70+）
- **Node.js**（运行 `pcb_route_solve`、`pcb_calc`、`inspect_to_inventory` 与离线 mock 测试）
- **Python 3.12**（可选，仅在调用内嵌 `yyy` Python 审查脚本时需要）

## 离线测试

```bash
node scripts/test/pcb_tools.mock.js
node scripts/test/v51_fixes.mock.js
node scripts/test/pcb_route_solve.mock.js
node scripts/test/highspeed_bus.mock.js
node scripts/test/pcb_calc.mock.js
node scripts/test/sch_from_spec.mock.js
```

## 变更记录与致谢

- 最新变更见 [CHANGES-v5.1.md](CHANGES-v5.1.md)（历史版本：`CHANGES-v3.4.md` ~ `CHANGES-v5.0.md`）。
- 本项目融合的 `yyy-skill` v1.0.0 遵循 **MIT License**（Copyright © 2026 shizhiyuan），完整声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) 与 [YYY-LICENSE](YYY-LICENSE)。
