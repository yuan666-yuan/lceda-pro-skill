# 四层以上：SI/PI、铺铜与走线美学红线（v5.6 蒸馏）

> **来源**：`agent-eda-flow v2.0.0`（MIT）的 `pcb-01`～`pcb-06`、`AGENTS.md` 的多层板红线。它们是上游在 4 层工业板上的**实证经验**，不是所有板/所有叠层的绝对定律；涉及本板参数一律用 `pcb_inspect` / 板厂回执 / 器件手册确认。
>
> **先读**：`layout.md`、`stackup-2-6.md`、`routing-guidelines.md`、`emi-emc.md`。本文件只补「上游多出的那部分」。

## 1. 叠层与参考面

- 4 层首选 **L1 信号 / L2 完整地 / L3 电源 / L4 信号**（S-G-P-S）。**L2 不分割、不开槽、不走线**；L4 高速线不得跨 L3 的电源分割缝。要不要 6 层按 `stackup-2-6.md` 的选层表，不为了「层多」而上 6 层。
- 6 层常见 `S-G-S-P-G-S`：每个信号层紧邻完整参考面；两相邻信号层若都必须有走线，尽量正交并拉大间距。8 层及以上按真实叠层逐段核对上下参考与跨层回流，不能套 4/6 层数字。
- **晶振/屏蔽电感**：在外层可以不做铺铜（露出内层地是正常现象），但**不要挖穿其正下方的 L2_GND**；晶振四周用一圈地孔做屏蔽（上游案例：晶振 L3 挖空窗外扩到地孔环，避免孤立地条谐振）。ST AN2867 / TI SLVA477 可作原始依据。
- **高压**：220VAC 或 1500Vrms 隔离区按安规/板厂要求全层挖空 + 物理铣槽；共地光耦（没有独立隔离电源）下方不要割断地平面；强弱电间距不能让低压分支绕近高压区来「抄近路」。
- 全正片 **SIGNAL + 正片 POUR**，不要内层负片 PLANE（上游实测：负片在加异网过孔/重载时容易产生不可见 anti-pad 问题）；铺铜优先级、孤岛与 `pour` 检查用 V5.5 已有 `pcb_pour` + `pcb_review(pour/stitching)` 闭合。

## 2. 操作顺序：先信号，后扇出（反直觉但关键）

上游 450 器件四层板的教训：**普通信号布线前先给全板电源/地焊盘打满「dog-bone」过孔，会堵死细间距 QFP/QFN 的出线通道**，逼信号走内层把电源平面切碎，还会产生落在电源铜外的悬空孔。

正确顺序（上游四层工艺）：

1. 先定电源/地的多边形疆界（连续、少碎片、相邻岛留足的隔离沟）；
2. 锁关键网/差分/晶振/RF 的顶层短路径；
3. 先布完外层普通信号并做 45° 美学清洗；
4. **最后**才在去耦电容外侧预留的净空中打过孔/粗 Short 扇出，打前确认该孔落在对应电源铜皮内（上游用 `zone.buffer(-18).contains(via)` 类似的几何包含判据）；
5. 铺铜 → 缝地 → 重建 → 审板 → 官方 DRC → 双轮重载复读。

V5.5 没有上游的 `zone contains via` 自动判据，也没有「内层零信号」的专用 gate：只能人工/看 `pcb_inspect` 的分布并用 `pcb_route_plan` 禁布/规则约束落实；**做不到的结论写未测**。

## 3. 45° 走线美学（上游量化门禁的等价物）

上游把下列当硬门禁（本 skill 用 `pcb_review` / `pcb_route_gate` 先筛，仍要人看图 + `run_drc`）：

- 非 0°/45°/90° 的「蜘蛛爪」斜线 = 0；锐角（酸角）= 0；90° 硬直角倒 45° 角；**微阶梯**（上游阈值 <12mil）能合并就合并；同层同网共线重叠段合并；只接 ≤1 个外层的单层过孔、残桩、悬空残端删除。
- 改线的 45° 倒角/合并**要跳过焊盘与过孔上的顶点**，别为了好看贴着焊盘边切出酸角或破坏阻焊堤。
- 层方向：4 层可把 L1 主水平、L4 主垂直分流；不要为省几段线把外层绕成蛇形。关键网（电源/地/开关/晶振/差分/高速/模拟）始终由人工定路径，普通信号可先用 V5.5 `pcb_route_solve` 出**候选**，仍要 `pcb_route dryRun:true` → 人工确认 → 落线。
- 过孔成本：普通信号避免为微调走线层数「乒乓」；每多一个过孔/换层就多一份寄生与返流风险。V5.5 `highSpeed` 的 `signalMaxViasPerNet` 与 `viaBudget` 类 review 条目可先筛。
- `pcb_review` 里可直接对应：`routeNeatness` / `acuteAngle` / `rightAngle` / `viaBudget` / `busLength` / `diffPairHighSpeed` / `clockNet` / `crosstalk3W` / `returnVia` / `parallelSpacing` / `capBody` / `weakJunction` / `danglingStub`；阈值见 `rules/design-profile*.json` 的 `review` 段，不要为了过门禁而放宽它。

## 4. 高速、差分、回流

- **差分对**：先按叠层算 `w/s`（`pcb_calc.js zdiff --stackup ...`）；两条线等长、等距、等过孔数（`vias(P)=vias(N)`）；长度补偿只允许放在允许的直连段，用 135° 梯形波/小蛇形（上游案例 skew ≤10mil，具体按接口容差）；**严禁在源到负载的直连走廊蛇形绕线**。
- **换层**：差分换层成对打孔；高速单端换层在附近配伴随 GND 回流孔（V5.5 `pcb_stitch` 的 `returnVia` 模式与 `pcb_review` 的 `returnVia` 可做；上游案例 80~105mil，V5.5 默认 `returnViaMaxDistMil:80` — 用项目实际约束覆盖）。
- **零残桩**：TVS/ESD 穿焊盘直通布线、射频并联 DNP 电容「切向骑线」不拉分叉残桩（Stub=0）；射频线按 `pcb_calc` + 板厂阻抗算线宽并打地孔墙；`pcb_review` 的 `danglingStub` / `antenna` / `diffPair` 可先筛。
- **总线**：成组总线尽量同层成束、等距（3W，V5.5 `parallelSpacing` 可先筛；高速网络另有 `crosstalk3W`），不要在 QFP 角部散成单飞；长度组用 `highspeed_check.js busLength` 核对，不把「布线器通得过」当等长通过。
- **铺铜/跨分割**：高速或差分不得跨电源层分割缝、不得靠拆分地平面「解决干扰」；参考面换层必须同步检查回流路径。`pcb_review(groundSlot)` / `pcb_route_plan` 可辅助；不覆盖所有跨分割场景 → 未测的要写。
- **电源路径**：大电流/脉冲节点按 `pcb_calc path/current/via` 算最窄截面，入口/TVS 接地/EP 散热孔用低感短粗 + 多孔并联；PDN 目标阻抗用 `pcb_calc pdn` 估算，不是仿真。

## 5. 丝印、装配与可制造性

- **dense-clean 原则**（上游）：高密 0402/0603 板在放不下时，可隐藏微小阻容的位号来做到 `silk_issues==0`，但保留 IC/接口/开关/TP/电感/晶振/≥0805 的清晰可读位号；BOM/CPL/iBOM 不受隐藏影响。V5.5 没有同名自动策略：丝印由 `pcb_place`/`pcb_review(silkscreen)` 检查，必要时人工决定隐藏哪些。
- 丝印不压焊盘/过孔/板边，字号 ≥ 工艺下限；极性/1 脚标记/二极管方向必须可读；正反面文字方向正确（背面不能镜像）。
- 器件旋转/双面：背面 SMD 只与真实通孔焊盘/安装孔避让（不把整个 THT 本体投影当 Keepout）；外壳、螺母、安装孔（如 M3）按机械图留压碎区。
- 光学定位点/安装孔进 BOM/网表并同源画进原理图；不要把手工孤立焊盘留到 PCB 阶段。V5.5 `pcb_delivery_check` 检查与实际导出/BOM/CPL/DNP 对账。
- 每轮改版都重跑 `pcb_review` → `run_drc` → `pcb_delivery_check`；**先画图再看总审，不要反过来**。

## 6. 哪些不是 V5.5 的自动能力（写报告前必看）

- 上游 `agent-eda` 的 `specctra DSN + Freerouting`、`gloss_tracks`、自动扇出、拆分电源岛、自动地孔矩阵等，是它自己 Python 引擎的能力；**本 skill 只学规则，不承诺同名的自动工序**。
- V5.5 的 `pcb_route_solve` 是离线求解器，输出永远只是候选：`dryRun → 人工确认 → 落线`；关键网手定路径，禁用任何官方自动布线。
- 行文中出现的数字（如 20mil 线宽、80mil 回流孔、10mil skew、3 个 TVS 地孔）是上游**特定叠层/板子的实证**，不能当所有板的通用阈值；以本板 `pcb_inspect`、`rules/design-profile*.json`、手册与板厂要求为准。
