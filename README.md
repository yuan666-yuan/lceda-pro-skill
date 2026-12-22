# lceda-pro

> lceda-pro 是设计方法 Skill：38 项审板、自研确定性求解器、关键网手工、证据分级；不用 Freerouting/官方自动布线。


[![Version](https://img.shields.io/badge/version-5.7.0-blue.svg)](#)
[![Runtime](https://img.shields.io/badge/runtime-Zero--Dependency%20Node.js-green.svg)](#前置条件)
[![CLI](https://img.shields.io/badge/transport-Official%20lceda--pro%20CLI-orange.svg)](#核心设计原则与硬约束)
[![Tests](https://img.shields.io/badge/offline%20tests-110%2F110%20passed-brightgreen.svg)](#验证与基准测试)
[![Benchmark](https://img.shields.io/badge/routing%20benchmark-72%2F72%20nets%20%7C%200%20violations-brightgreen.svg)](#验证与基准测试)

基于嘉立创 EDA 专业版**官方 `lceda-pro` CLI**（`doctor / open / invoke / session / mode / doc / format`）与**零依赖 Node.js 工具链**构建的端到端原理图 / PCB 自动化技能包。覆盖从**自主原理图设计 / 看图抄画 → PCB 同步与分区布局 → 确定性布线与实心铜皮 → 38 项审板与弱接头审计 → 官方 DRC → 四方交付对账与生产三件套导出**的全工程闭环。

---

## 核心设计原则与硬约束

1. **纯官方通道，零第三方桥接**：仅调用官方 `lceda-pro` CLI 与零依赖离线 Node 脚本，不使用第三方 WebSocket 网关或 GUI 鼠标自动化；**不依赖 Python**。
2. **禁用官方自动布局与自动布线**：绝不调用或间接触发 `autoLayout`、`autoRouting`、`startAutoRouting`、`ULTRA_FAST`。
   - **布局**：采用显式坐标优化 + 功能分区（`zones`）+ 几何合法化 + 官方飞线复读。
   - **关键网**（电源 / 地 / 大电流 / 开关 / 晶振 / 差分 / 高速 / 模拟）：手工路径或 `guidedRoutes` 骨架引导。
   - **普通信号网**：由自研离线确定性 A* 求解器 `pcb_route_solve.js` 生成候选（默认 `viaClearanceStrict: true`），仍须经 `pcb_route.js` 异网间距 / 短路硬拦截与人工确认后再落盘。
3. **双模式原理图边界**：
   - **抄画模式**：严格忠实参考图与指定料号，模糊项必须过 `spec_draft_validate.js` 清零 `uncertain` 后才允许建图。
   - **自主设计模式**：在用户授权前提下先输出架构、器件选型与成本分析（参考 `references/component-cost.md`），确认后再落地建图；严禁编造料号、参数或未核实报价。
4. **先规划后落盘，多地严禁混缝**：改板前必须执行只读 `plan` 获用户确认，`implement` 阶段强制备份工程；严禁擅自改动冻结的封装 / 丝印 / 位号 / 坐标，多地网络（如 `GND` / `PGND` / `AGND`）严格单地网隔离缝合，防止旁路保护、采样或隔离器件。
5. **三档证据纪律**：严格区分 **已验证**（附命令与数据）、**未执行** 与 **未确认**；未跑官方 `run_drc` 不得宣称 DRC 通过。

---

## 能力全景与工具清单（共 28 个零依赖工具）

### 1. 画布 / Source API 工具（19 个，经 `scripts/lceda-run.ps1` 或 `lceda-pro invoke` 执行）

| 阶段 | 工具 | 核心职责 |
|---|---|---|
| **原理图** | `create_project` | 新建工程并成对创建原理图与 PCB |
| | `sch_probe_parts` | **批量并发探测**任意立创编号/关键词，同料号去重，一次返回 UUID、封装与精确排序引脚表 |
| | `sch_from_spec` | 按确认 JSON 批量建图/抄画（默认电源/地网络符号、模糊引脚候选提示、网表核对、失败回滚） |
| | `add_component` / `wire_schematic` | 单个器件放置与单步正交连线 |
| **同步与探测** | `sync_to_pcb` | 将原理图同步导入 PCB |
| | `pcb_inspect` | 只读采集板框、叠层铜厚、飞线与工艺下限，自动匹配 2/4 层规则档 |
| **布局与规则** | `pcb_place` | 显式坐标优化 + `zones` 功能分区与贴边约束 + 去耦/晶振/ESD 绑定 + 丝印防压盘整理 |
| | `pcb_route_plan` | 7 类网络分类、IPC-2152 载流估算、DRC 下限提取与 `routeContext` 生成 |
| | `pcb_rules` / `pcb_diffpair` | 增量同步 DRC 网络类 / 等长组 / 差分对定义 |
| **布线与铜皮** | `pcb_route` | 手工走线 / 过孔 / **`fills[]` 原生实心铜皮 + 避障散热过孔阵列（`thermalVias`）**；内置异网间距/短路硬拦截（线/盘/孔/铜皮）、`suggestedFix` 偏移修复向量与 `onlyMissing` 共线裁剪增量补线 |
| | `pcb_pour` | 2/4 层铺铜与分级 EMC 禁布区（天线/晶振/电感/安装孔，自动避让排针与焊盘） |
| | `pcb_stitch` | 精确单地网 GND 缝合孔（`viaType=0`，防多地混缝，避让 THT 焊盘与 `hole2Hole` 下限） |
| **审查与制造** | `pcb_review` | **38 项启发式 PCB 体检**（含圆弧/`ARC` 复杂折线离散化、线-盘/盘-铺铜短路、可选高速 3 项、**同网擦边弱接头 `weakJunction`** 与 **悬空残尾/重复线 `danglingStub`**） |
| | `run_drc` | 官方原理图 / PCB DRC 终检（不可被启发式审板替代） |
| | `export_gerber` / `export_bom` / `export_pnp` | 导出 Gerber、BOM 与贴片坐标（CPL）生产三件套 |

### 2. 零依赖离线 Node 工具（9 个，无需启动 EDA）

| 工具 | 核心职责 |
|---|---|
| `skill_doctor` | 一键检测 Node.js、`lceda-pro` CLI、Python 状态（识别 Windows Store 占位符）及清单一致性 |
| `pcb_route_solve` | 确定性 A* 布线求解器（默认 `viaClearanceStrict: true`、`corridorFirst`、层感知启发式、rip-up 与剥洋葱重排、`busGroups` 蛇形等长、**`guidedRoutes` 骨架引导**、**`autoBatch` 空间分批裁剪**、**`autoNeckDown` 细脚渐缩**） |
| `pcb_calc` | 14 项 IPC-2221 / 2141 / 2221B 工程计算器（线宽/载流、过孔载流、单端/差分阻抗、电气间距、传播延迟、热过孔、EMI 20H/λ/20、PDN 目标阻抗） |
| `highspeed_check` | 高速总线、差分对内差与时钟网离线核验 |
| `pcb_route_gate` | RT-13 斜线统计与 3W 平行间距离线质量门禁 |
| `pcb_junction_audit` | 独立于官方 DRC 的同网弱接头、悬空残尾、重复回头线与孤立过孔离线审计 |
| `pcb_delivery_check` | 交付验收 + IPC-2221 功率细颈检查 + 开尔文采样检查 + 泪滴检查 + **BOM/CPL/原生/DNP 四方对账 + SHA-256 `delivery-manifest.json`** |
| `inspect_to_inventory` | `pcb_inspect` / `pcb_route_plan` → `snapshot / place / inventory` JSON 格式桥接 |
| `spec_draft_validate` | 看图抄画 spec 草稿校验（存在 `uncertain` 项强制拦截，清零后导出干净 spec） |

---

## 目录结构

```text
lceda-pro/
├── SKILL.md                          # 精简统一入口（≤14 KB：硬约束、路由表、闭环与提速纪律）
├── tools.json / skill.yaml           # 机器可读工具清单（与 scripts/js/*.js 1:1 严格对齐）
├── rules/                            # 2/4 层默认规则档与设计规范
│   ├── design-profile.json
│   ├── design-profile-4layer.json
│   ├── design-rules.md
│   └── tuning.md
├── scripts/
│   ├── lceda-run.ps1                 # 官方 CLI 运行器（单会话复用、大参数包装、-OutFile/-Summary 落盘摘要）
│   ├── lceda-pcb-e2e.ps1             # 两阶段（plan / implement）端到端编排脚本
│   ├── lceda-e2e-regression.ps1      # 隔离副本实机 E2E 回归与基线对比脚本
│   ├── detect-easyeda-cli.ps1        # Windows 客户端 CLI 与运行时探测脚本
│   ├── js/                           # 28 个零依赖 JS 工具（19 画布/Source API + 9 离线 Node）
│   └── test/                         # 11 套离线测试 + 一致性门禁 + 5 板合成路由基准
├── references/                       # 精选硬件规范与高频 API 分片索引（quick-ref/*）
├── guide/cli-for-ai*                 # 拆分后的官方 CLI 使用分片索引
└── examples/                         # 原理图抄画与手工走线最小示例 JSON
```

> **体量优化说明**：已移除数百份过期静态 API/格式快照（改为结合 `references/quick-ref/` 高频分片与本机 `lceda-pro doc api / doc format` ~130–200ms 现查）、不可用遗留脚本及重复历史日志，整包仅 **96 个文件 / ~1.71 MB**（压缩包 **597.9 KB**）。

---

## 前置条件

- **操作系统**：Windows（PowerShell 5.1 / 7+）
- **Node.js**：推荐 LTS / 最新版（当前在 `v26.14.0` 下验证）
- **嘉立创 EDA 专业版桌面端**：`≥ v4.1.70`（`addNetFlag` 需 `≥ v4.1.83`，`getStackup` 需 `≥ v4.1.93`；本机元数据核对版本为 `v4.1.128`）
- **运行模式与权限**：
  - 原理图 Source API 在线模式可用（支持 `-Headless`）
  - PCB 画布工具要求客户端处于 **`OFFLINE` / `HALF_OFFLINE`** 模式
  - 需在客户端设置中开启「外部交互 / 文件导出」

---

## 安装与自检

DeepSeek Harness（dsh）安装（npm）：

```bash
dsh plugin add dsh-lceda-pro-skill
```

或从 GitHub 安装：

```bash
dsh plugin --profile web add github:yuan666-yuan/lceda-pro-skill
```


将 `lceda-pro/` 目录放到你的 Agent 技能目录（例如 `C:\Users\<用户名>\.agents\skills\lceda-pro\`），然后执行：

```powershell
# 1. 环境与工具清单一致性体检（无需启动 EDA）
node scripts/js/skill_doctor.js --text

# 2. 探测客户端安装与运行模式（实机操作前）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/detect-easyeda-cli.ps1 -Text
lceda-pro doctor
lceda-pro mode query
