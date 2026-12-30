# lceda-pro

[![Version](https://img.shields.io/badge/version-6.0.0-blue.svg)](#)
[![Runtime](https://img.shields.io/badge/runtime-Zero--Dependency%20Node.js-green.svg)](#前置条件)
[![CLI](https://img.shields.io/badge/transport-Official%20lceda--pro%20CLI-orange.svg)](#核心设计原则与硬约束)
[![Tools](https://img.shields.io/badge/tools-39-brightgreen.svg)](#)
[![Review](https://img.shields.io/badge/board%20review-43%20items-brightgreen.svg)](#)
[![Tests](https://img.shields.io/badge/v6.0.0%20mock-54%2F54%20passed-brightgreen.svg)](#验证状态)

**嘉立创 EDA 专业版官方 CLI 驱动的 PCB / 原理图设计方法 Skill。** 39 个工具 + 45 个 Python 离线辅助工具，覆盖原理图抄画与自主设计、板框与叠层、智能布局、确定性布线、高速检查、工程计算、43 项审板、官方 DRC 与生产文件导出全流程。

这是一套**设计方法**，不是无头执行插件：关键网（电源 / 地 / 大电流 / 开关 / 晶振 / 差分 / 高速 / 模拟）手工或骨架引导，普通信号网由自研确定性求解器生成候选并经硬拦截与人工确认后落盘；**不用官方自动布局 / 自动布线，不用 Freerouting**。所有结论按 **PASS / FAIL / UNMEASURED** 三档证据分级，未实测的不宣称通过。

**通用 Agent Skill**，面向所有能读取 Skill 的 AI Agent，平台无关。

## 实机案例：STM32 核心板闭环（v5.9.2）

![STM32CoreBoard v5.9.2 布线完成](cases/stm32-v592/board-v592.png)

2 层 100.33 × 63.5 mm，64 器件 / 64 网络，0 剩余飞线；官方 DRC 126 项检查全部通过，Gerber / BOM / PickPlace 已导出。排针总线平行河道成束、统一 45° 倒角，顶层主导布线、底层短跳线。

完整证据包（工程文件、板图、DRC 截图、Gerber、BOM、贴片坐标、运行报告）：[cases/stm32-v592](cases/stm32-v592/README-case.md)

## 实机案例：墨芯阅读器四层板 AI 自动布局布线（v5.9.3）

![墨芯阅读器 PCB3 布线完成](cases/moxin-v593/board_PCB3.png)

同一原理图（立创开源广场「墨芯阅读器」开源项目，电路设计归原作者）下 AI 自动布局布线：4 层 100.0 × 65.0 mm，110 器件 / 74 网络，飞线 297 → 0；官方 DRC 8 大类全部 0 错误，43 项审板全部执行，Gerber / BOM / PickPlace 已导出。内层 GND/PWR 平面零信号线，USB 差分等长偏差 1.49 mil，424 条真实圆弧走线，天线四层净空，传感器热隔离岛。

完整证据包（工程文件、板图、Gerber、BOM、贴片坐标、运行报告）：[cases/moxin-v593](cases/moxin-v593/README-case.md)

## 实机案例：工业 IO 控制板许愿式自主设计（v5.9.4）

![工业 IO 控制板布线完成](cases/industrial-io-v594/board.png)

一句话需求，AI 自主完成原理图设计、选型、布局、布线与制造文件导出：STM32F407 主控、24V 转 5V/3.3V、双隔离 RS485、CAN、8 路光耦隔离输入、4 路继电器输出。4 层 100 × 80 mm，176 器件 / 115 网络，飞线 0，官方 DRC strict 0 错误，保存-重开幂等复核 diff 全 0，隔离带铜距全层实测，176/176 器件含立创料号。

完整证据包（板图、BOM、贴片坐标、Gerber、终检报告）：[cases/industrial-io-v594](cases/industrial-io-v594/README.md)

## 安装

**方式一：克隆仓库**

```bash
git clone https://github.com/yuan666-yuan/lceda-pro-skill.git
```

**方式二：下载 Release**

```bash
https://github.com/yuan666-yuan/lceda-pro-skill/releases/latest
```

下载最新版压缩包并解压，内含 `skills/lceda-pro/` 通用 Skill 本体。

**安装到 Agent**

将仓库内 `skills/lceda-pro/` 目录放入你的 Agent 技能目录（例如 `C:\Users\<用户名>\.agents\skills\lceda-pro\`，或对应工具的 skills 目录），重启 / 刷新 Agent 即可。Skill 本体与平台无关。

## 功能全景

| 领域 | 能力 |
|---|---|
| **原理图** | 看图抄画（模糊项清零门禁）、自主设计（架构 / 选型 / 成本分析后落地）、零碰撞门禁、Bento 功能分区、PinMux / 电源引脚校验、网表核对与失败回滚 |
| **板框与叠层** | `pcb_board_setup` 板框规划、叠层选择与 DRC 规则注入、板级 keepout 规划；官方 API 不可用时诚实降级为手工坐标清单 |
| **布局** | 力导向 + 模拟退火精修、IC 四向旋转进优化回路、200 mil 拥塞预估、多候选合法化、去耦 / 晶振 / ESD 绑定、功能分区与贴边约束 |
| **布线** | 自研确定性 A* 求解器、协商拥塞（PathFinder-lite）、rip-up 重布、QFP 分组逃逸、回流孔伴随、总线分组与 135° 梯形蛇形等长、关键网手工 / 骨架引导 |
| **铜皮与缝合** | 2/4 层铺铜、分级 EMC 禁布区、实心铜皮与散热过孔阵列、单地网精确缝合（防多地混缝） |
| **审板** | 43 项启发式审板：间距 / 短路 / 弱接头 / 悬空残尾 / 锐角 / 孤立铜区 / 去耦 / 晶振等，叠加官方 DRC 终检 |
| **高速** | 总线等长、差分对内差、时钟网离线核验；嘉立创官方阻抗桥接（计算神器 + 层压结构库；22 套叠层为官方口径种子，投板前查卡回填） |
| **工程计算** | 14 项 IPC 工程计算：线宽 / 载流、过孔载流、单端 / 差分阻抗、电气间距、传播延迟、PDN 目标阻抗等 |
| **导出与交付** | Gerber / BOM / CPL 生产三件套、BOM/CPL/原生/DNP 四方对账、SHA-256 交付清单 |

> 与无头执行插件的区别：执行层只把编辑器 API 包成工具、布线交给外部自动布线器；lceda-pro 提供的是设计决策、求解、审查与证据纪律——板子为什么这样布、审得严不严、结论有没有证据。

---

## 核心设计原则与硬约束

1. **纯官方通道，零第三方桥接**：仅调用官方 `lceda-pro` CLI 与零依赖离线 Node 脚本，不使用第三方 WebSocket 网关或 GUI 鼠标自动化；JS 主流程不依赖 Python（45 个 Python 离线辅助工具可选，缺失时优雅降级），不直接写 `.eprj3` 工程文件。
2. **禁用官方自动布局与自动布线**：绝不调用或间接触发 `autoLayout`、`autoRouting`、`startAutoRouting`、`ULTRA_FAST`。
   - **布局**：显式坐标优化 + 功能分区（`zones`）+ 模拟退火精修 + 几何合法化 + 官方飞线复读。
   - **关键网**（电源 / 地 / 大电流 / 开关 / 晶振 / 差分 / 高速 / 模拟）：手工路径或 `guidedRoutes` 骨架引导。
   - **普通信号网**：自研离线确定性 A* 求解器 `pcb_route_solve.js` 生成候选（默认 `viaClearanceStrict: true`），经 `pcb_route.js` 异网间距 / 短路硬拦截与人工确认后落盘。
3. **双模式原理图边界**：
   - **抄画模式**：严格忠实参考图与指定料号，模糊项必须过 `spec_draft_validate.js` 清零 `uncertain` 后才允许建图。
   - **自主设计模式**：用户授权前提下先输出架构、器件选型与成本分析，确认后再落地；严禁编造料号、参数或未核实报价。
4. **先规划后落盘，多地严禁混缝**：改板前只读 `plan` 获用户确认，`implement` 强制备份；严禁擅自改动冻结的封装 / 丝印 / 位号 / 坐标，多地网络（`GND` / `PGND` / `AGND`）严格单地网隔离缝合。
5. **三档证据纪律**：**PASS**（附命令与数据）/ **FAIL** / **UNMEASURED**；未跑官方 `run_drc` 不得宣称 DRC 通过，未实机验证不宣称实机通过。

---

## 能力全景与工具清单（共 39 个工具 + 45 个 Python 离线辅助工具）

### 1. 画布 / Source API 工具（29 个）

| 阶段 | 工具 | 核心职责 |
|---|---|---|
| **原理图** | `create_project` | 新建工程并成对创建原理图与 PCB |
| | `sch_probe_parts` | 批量并发探测立创编号/关键词，返回 UUID、封装与精确引脚表 |
| | `sch_from_spec` | 按确认 JSON 建图/抄画（零碰撞门禁、Bento 分区、PinMux 校验、网表核对、失败回滚） |
| | `add_component` / `wire_schematic` | 单个器件放置与单步正交连线 |
| **同步与板框** | `sync_to_pcb` | 原理图同步导入 PCB |
| | `pcb_board_setup` | 板框 / 叠层 / DRC 规则注入 / 板级 keepout 规划（能力探测，不可用时输出手工坐标清单） |
| | `pcb_inspect` | 只读采集板框、叠层铜厚、飞线与工艺下限，匹配 2/4 层规则档 |
| **布局与规则** | `pcb_place` | 力导向 + SA 精修、IC 旋转、拥塞预估、多候选、分区与绑定约束 |
| | `pcb_route_plan` | 网络分类、IPC-2152 载流估算、DRC 下限提取与 `routeContext` 生成 |
| | `pcb_rules` / `pcb_diffpair` | DRC 网络类 / 等长组 / 差分对定义同步 |
| **布线与铜皮** | `pcb_route` | 手工走线 / 过孔 / 实心铜皮 + 散热过孔阵列；异网间距/短路硬拦截与修复向量 |
| | `pcb_pour` | 2/4 层铺铜与分级 EMC 禁布区 |
| | `pcb_stitch` | 单地网 GND 缝合孔（`viaType=0`，防多地混缝） |
| | `pcb_fanout` | SMD 电源/地扇出与 EPAD 热过孔 |
| | `pcb_teardrop` | 泪滴生成，飞线未清零硬拦截 |
| | `pcb_tidy_silk` | 丝印避让整理与模块框 |
| **审查与制造** | `pcb_review` | **43 项启发式审板**（含弱接头、悬空残尾、高速可选检查） |
| | `run_drc` | 官方原理图 / PCB DRC 终检 |
| | `export_gerber` / `export_bom` / `export_pnp` | Gerber、BOM、贴片坐标（CPL）生产三件套 |

### 2. 零依赖离线 Node 工具（10 个，无需启动 EDA）

| 工具 | 核心职责 |
|---|---|
| `skill_doctor` | 环境与清单一致性体检（严格 doctor 判据） |
| `pcb_route_solve` | 确定性 A* 求解器：协商拥塞、rip-up、QFP 逃逸、回流孔伴随、总线蛇形等长、骨架引导 |
| `pcb_calc` | 14 项 IPC 工程计算器 + 嘉立创官方阻抗桥接计算 |
| `highspeed_check` | 高速总线、差分对内差与时钟网离线核验 |
| `pcb_route_gate` | 斜线统计与 3W 平行间距质量门禁 |
| `pcb_junction_audit` | 弱接头、悬空残尾、重复线与孤立过孔离线审计 |
| `pcb_delivery_check` | 交付验收 + BOM/CPL/原生/DNP 四方对账 + SHA-256 清单 |
| `inspect_to_inventory` | inspect / route_plan → snapshot / place / inventory 格式桥接 |
| `spec_draft_validate` | 抄画 spec 草稿校验，`uncertain` 未清零强制拦截 |

---

## 目录结构

```text
skills/lceda-pro/
├── SKILL.md            # 统一入口：硬约束、路由表、闭环纪律
├── tools.json / skill.yaml  # 机器可读工具清单（39 工具）
├── rules/              # 2/4 层规则档、设计规范、22 套叠层（官方口径种子）
├── scripts/
│   ├── lceda-run.ps1   # 官方 CLI 运行器
│   ├── js/             # 39 个零依赖 JS 工具（29 画布/Source API + 10 离线 Node）
│   └── test/           # 离线测试套件 + 合成基准板
├── references/         # 设计规范、验证阶梯、高速/多层规则等
├── guide/              # 官方 CLI 使用索引
└── examples/           # 抄画与手工走线示例 JSON
```

## 前置条件

- **操作系统**：Windows（PowerShell 5.1 / 7+）
- **Node.js**：推荐 LTS
- **嘉立创 EDA 专业版桌面端**：`≥ v4.1.70`
- PCB 画布工具要求客户端处于 `OFFLINE` / `HALF_OFFLINE` 模式，并开启「外部交互 / 文件导出」

## 自检

```powershell
node scripts/js/skill_doctor.js --text
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/detect-easyeda-cli.ps1 -Text
lceda-pro doctor
lceda-pro mode query
```

## 验证状态

- **离线验证（已执行）**：v5.7 新增布局 / 布线 / 原理图 / 板框四套测试 11 + 16 + 17 + 21 = 65 项全部通过；旧套件（一致性、高速、计算器、求解器、PCB 工具、原理图及 v5.1–v5.5 回归）全部通过；合成基准板布局代价较 v5.6 改善 5.3%–31.0%，布线旧五板数值与 v5.6 一致、无退化。
- **实机验证（历史记录，后续版本已完成 STM32 实机闭环，见上方实机案例）**：v5.7 尚未完成嘉立创 EDA 实机全流程验证；板框创建、DRC 规则注入、功能块标题等官方 API 可用性仍待实机确认。本文不宣称实机通过。

## 许可证

MIT。包内含 yyy-skill（MIT，Copyright © 2026 shizhiyuan）衍生内容，归属见包内说明。

作者：yuan666-yuan

## v5.8 新增能力

- **耦合差分对布线**：成对走线保持间距与等长，合成板验证间距偏差 0%、skew ≤2.426mil（合成口径，实机阻抗验证 UNMEASURED）。
- **BGA 逃逸**：≥3 排引脚逃逸，0.8mm pitch 4×4 合成板 16/16 逃出；盘中孔默认关闭并带工艺警告。
- **River 布线与等长**：显式开启 `equalizeLength` 时合成板散布 92.784mil → 0.000mil，零违规；默认关闭。
- **Push-and-shove / gloss**：推挤与切角优化，带电气连通性双重校验，防止优化造成断连。
- **连接契约校验**：原理图生成/同步后逐引脚核对设计意图，同名网络身份与快照新鲜度检查。
- **证据状态分级**：PASS / FAIL / UNMEASURED 之外细化 partial / unknown / not_in_source / stale，未验证项如实标注，不冒充通过。
- **审板 43 项**：新增 5 类检查，每类含阳性与阴性用例。
- **可靠性修复**：焊盘几何适配（官方 API 数组形状）、DRC 矩阵门禁、板框落盘回读、变更超时 unknown 语义、GND 孤岛闭环、安装孔硬禁区门禁。

## 实机验证状态（如实标注）

- STM32 核心板（64 器件 / 276 焊盘 / 64 网络）在嘉立创 EDA V4.1.128 实机运行：飞线 203 → 1，非 GND 网络 63/63 布通，布通率 99.5%。
- 该次运行官方 DRC **未签收**（74 项安全间距 + 2 项未连接），Gerber/BOM/PnP 导出当时未完成；上述问题已在 v5.8 逐项修复并通过离线验收（47 个测试命令 45 通过，2 项 PowerShell 语法检查待 Windows 实机复验）。
- v5.8.1 的 STM32 实机重跑闭环（DRC 干净 + 制造文件导出）已由 v5.9.2 完成签核（官方 DRC 126 项全部通过，证据见上方实机案例）。


## v6.0 新增能力

- **command-group 事务护栏**：僵尸命令组硬拦截 + 保存-重开重载探针，防布线/铺铜落盘丢失后误报完成。
- **三新工具**：`pcb_fanout`（SMD 电源/地扇出与 EPAD 热过孔）、`pcb_teardrop`（泪滴，飞线未清零硬拦截）、`pcb_tidy_silk`（丝印避让整理与模块框），工具总数 36 → 39。
- **铺铜增强**：自定义隔离区铺铜、裁剪多边形与 powerStrips 电源条。
- **几何与交付**：异形焊盘几何、交付检查编码/分隔符自动识别、隐藏目录导出拦截。
- **验证状态（如实标注）**：离线一致性 8/8、mock 54/54（Windows）、Python 122 项；三新工具与护栏的实机写入 UNMEASURED，未宣称实机通过。

## v5.9 新增能力

- **Python 工具链恢复**：45 个离线辅助工具（布线风格整理、电源布线、布局优化、交付审查、成本核算等）；JS 主流程不依赖 Python，无 Python 时优雅降级。
- **求解器三修**：同网合并去重、非 45° 非法角拦截、端点微短桩吸附，杜绝带病输出。
- **VIA_DEDUP 降级**：过孔去重冲突三招递进降级，不再整网撤回；keepout 三处口径统一。
- **默认参数回调**：heuristicWeight 回到 1.05，multiStrategy 密集板自动开启，大板裁剪保 5mil 网格。
- **内层默认平面**：4 层以上内层默认电源/地平面，可显式放行信号布线。
- **布局四修**：旋转进优化回路、接口朝向锁定、丝印压焊盘报错/压丝印允许、紧凑度代价项（HPWL 小幅回退已在 CHANGES 明示）。
- **圆弧走线**：默认关，显式开启，校验不过自动退回 45°。
- **官方阻抗桥接 + Gerber 轻量 LVS**：阻抗数值投板前查官方卡回填；LVS 查断铜/短铜。

## v5.9 验证状态（如实标注）

- 离线测试：v5.9.0 为 51/53 通过；v5.9.3 为 51/53 通过（2 个失败为 v5.9.0 既有问题），2 个 PowerShell 套件待 Windows 实机复验（UNMEASURED）；v5.8.1 基线 45/47。
- STM32 案例板（v5.9.2）实机闭环完成：64 器件 / 64 网络 / 0 飞线，官方 DRC 126 项全部通过，Gerber/BOM/PickPlace 已导出，证据见 [cases/stm32-v592](cases/stm32-v592/)。


#嘉立创EDA AI生态热身赛
