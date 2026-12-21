# 布线工程依据与量产美学规范（v3.3）

本文件把嘉立创 EDA 官方 Wiki 的布线/高速设计材料整理成可执行检查项，并说明 `pcb_route`、`pcb_review`
和 `pcb_route_plan` 里哪些规则已由代码落地、哪些仍需人工确认。它是工程检查表，不是 SI/EMC 仿真结论。

> **用户硬规则**：禁用嘉立创自动布局/自动布线（`autoLayout`/`autoRouting`/`startAutoRouting`/`ULTRA_FAST`）。所有走线只由 AI 按本文件与工程数据，自己给出显式 routes/vias，再由 `pcb_route` 用官方图元 API 落线。本文件不提供任何“自动布线”操作步骤。

## 0. 官方材料（2026-12-15 查阅）

| 主题 | 官方 URL |
|---|---|
| PCB 设计走线指导（图片型指南，标题：走线六大要素/要点/常见错误） | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/routing-guidance.html |
| 两层板设计规范 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/two-layer-board-specification.html |
| 四层板 PCB Layout 设计规范指导 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/four-layer-board-layout.html |
| PCB 设计中电流与线宽的关系（含 IPC-2152 表格与过孔载流经验） | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/electricity&wire.html |
| 高速 PCB 设计中串扰分析与抑制（3W/5W、保护地线等） | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/crosstalk-analyis-and-suppression.html |
| 了解回流路径 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/return-current-path.html |
| 高速 PCB 设计中过孔效应与优化 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/via-hole-effect.html |
| 了解特性阻抗 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/characteristic-impedance.html |
| 什么是阻抗匹配 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/impedance-matching.html |
| 什么是差分信号 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/difference-pairs.html |
| 等长调节的作用与思考 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/homometic-regulation.html |
| PCB 铺铜 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/copper.html |
| PCB 设计时板边为什么要打地过孔 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/gnd-via.html |
| PCB 设计中的安全间距 | https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/safety-spacing.html |

> Wiki 页面自身注明了部分内容由 AI 辅助整理。具体数值仍应以板厂当前工艺、器件 datasheet、协议规范和工程 DRC 为准。
> 标准层面可对照 IPC-2152（载流）、IPC-2221（通用设计）及接口协议规范。

## 1. 布线前必须满足的条件

1. **网络表完整、原理图与 PCB 已同步**；不能凭猜测给网络安排电源/地/差分角色。
2. **叠层和铜厚已从工程读取**，而不是套用 2 层/4 层假设：
   - 铜厚随叠层变化；官方四层板文章提醒内层常见 0.5oz，外层与内层载流/散热能力不同。
   - 走线宽度、间距和过孔要取「设计规则（阻抗计算结果）」「板厂工艺下限」「工程 DRC 最小值」中的较大者。
3. **最终布线/铺铜前应有 11 号层闭合板框**。手工走线不依赖自动引擎，没有板框仍可先画，但板边和铺铜边界没有验收依据。
   - `pcb_place` 在没有板框时按器件包围盒外扩 200mil 只是布局兜底；最终交付前必须补闭合板框。
4. **关键约束已经有人工确认**：电源/大电流的线宽和铜厚、差分对、阻抗目标、禁布器件、层方向。
   没有阻抗计算值时，不把「走线连完」当成「阻抗已控制」。
5. 高密度板先决定「层方向/参考平面/禁布区」再路由；等长、包地、保护线等是最后阶段的手工精修，不能靠任何自动引擎代替。

## 2. 布局对布线的约束（官方材料对应）

- **两层板**（官方《两层板设计规范》）：
  - 优先单面布局；至少主要器件和主控同面，降低层间交叉。
  - 关键信号优先走最短路径；顶层能直连就顶层直连。
  - 底层尽量为完整地铜，不要在底层随意割裂；顶层空白处也铺 GND 并打孔连到地。
  - 电源尽量宽、短、在顶层优先处理；电源线避开敏感信号并保持间距。
- **四层板**（官方《四层板 PCB Layout 设计规范指导》）：
  - 常用叠层要让高速信号紧邻完整 GND 参考面；核心器件放底层时同理。
  - 保持线宽、介质厚度、铜厚和参考平面连续；避免高速线跨电源/地平面的分割。
  - 阻抗线到同层铺铜距离可用约 3W 以减小对阻抗的影响；共面参考做的阻抗线，GND 过孔约 150–300mil 间隔（<λ/20~λ/10）。
  - 高速接口的目标差分阻抗示例：USB2.0 90Ω±15%、USB3.x 90Ω±10%、HDMI 100Ω±15%、PCIe 85Ω±15%、
    以太网 100Ω±15%、LVDS 100Ω±10%、射频 50Ω±10%。这些是接口典型目标，**实际以协议/板厂计算为准**。
- **布局就近**：去耦电容贴 IC 电源脚并先经电容再进引脚；晶振与负载电容围成最小环路；DC-DC 的输入电容、电感、续流二极管和输出电容围成最小热环路；输入连接器→ESD/TVS→串阻尼/共模→主控；天线净空。
- **对电流线宽负责**：官方《电流与线宽》的 IPC-2152 值是在指定温升/铜厚/环境下得到的。`pcb_route_plan` 里的
  `estimatedCurrentA` 是近似值，不是保证值。>2A 时优先整块铺铜、开窗加锡或并联过孔。
- **过孔电流**：官方经验是 20/10mil 过孔约 0.8A、24/12mil 约 1A、32/16mil 约 1.3A（极限参考）；多个过孔要
  均匀分布，不能假设平均分流。大电流路径应在 `pcb_route_plan` 中确认所需过孔数量。

## 3. 布线执行规则

### 3.1 几何与优先级

- 先短、直地连接关键网络（电源、时钟、差分、敏感信号），再普通信号；最后用铺铜处理 GND。
- 走线以 **45° 拐角**为主，避免锐角；不要反复 90° 直角绕行。AI 自己画 path 时遵守这一点；`pcb_route` 的默认校验只接受水平/垂直/45°段、每处转角 ≤45°，显式 `allowRightAngle:true` 才允许 90°，锐角始终拒绝。
- 线宽不要突宽突窄；必须变宽时从焊盘/过孔处渐变。不要低于板厂/工程 DRC 的下限。
- 尽量缩短线长、减少换层和 via 数量；每一层尽量只有一个主方向（如 Top H / Bottom V），但不要机械到让走线绕远。

### 3.2 串扰与并行

官方《高速 PCB 设计中串扰分析与抑制》要点：

- **3W/5W 规则**：相邻信号线中心距 ≥3×线宽可显著降低串扰；要求高的关键网络可用 5W。它是经验规则，
  精确值要看叠层与仿真。
- 减少长距离平行走线；相邻层走线尽量正交；必要时用参考地隔开或换层打断长耦合。
- **保护地线（Guard Trace）**必须两端及中间多点接地；官方给出的地过孔间距参考是「信号最高频率在介质中导波波长的 1/20」
  量级；浮空护线没有屏蔽作用。
- 可制造/DRC 的线距下限不等于高速串扰已满足。`pcb_review` 目前只做启发式检查，
  不能替代串扰仿真。

### 3.3 回流路径与过孔

- 官方《了解回流路径》：回流路径是完整回路的一部分；优先保持完整连续的地/电源参考平面，避免跨分割；
  差分信号的回流相互抵消，但仍需要连续参考面。
- 如果在分割区上跨线，地回流必须绕行。应避免分割；不得已时在分割处放置高频桥接电容（官方举例 100nF），
  **不要用 0Ω 电阻**替代高频回流；最好还是改层/改线避开分割。
- 换层会改变参考平面；高速信号换层应在信号过孔附近放置 GND 回流孔。`pcb_stitch returnVia` 能按几何避障补这类孔，
  但需要先有 GND 铺铜/平面；AI 自己画线时也应优先把过孔放在合适位置。
- 官方《过孔效应》提醒：高频下过孔有寄生电容/电感、stub 谐振和阻抗不连续；减少换层、采用小过孔/合适焊盘、
  GND 缝合、必要时背钻/盲孔；>5Gbps 的过孔 stub 需按接口和叠层单独建模。AI 手工走线也不能自动保证这些。
- `pcb_review` 的 `highSpeedMaxVias=2` 只是启发式；真正的过孔 stub/阻抗需要 SI 分析。

### 3.4 差分对

- 同一差分对的 P/N 必须成对定义（`pcb_diffpair`），用**相同的线宽、间距、层、过孔结构**布线；
  尽量减少过孔，避免单端绕行产生对内偏斜。
- 差分对之间（如 USB2.0 90Ω、百兆网 100Ω）用接口规定的目标阻抗，**不是板子层里手动填的数字**；
  规则值应来自阻抗计算或板厂叠层参数。profile 的 `diffPair` 线宽/间距只是默认值，本 Skill 没有阻抗计算器。
- 对外层差分线，按官方四层板文章的精神保持完整参考平面；必要时在两侧打 GND 缝合孔。
- 等长只在有明确时序/相位要求的组内做：官方《等长调节》指出它通常在最后阶段处理，且绕线本身会带来串扰；
  常见差分对内误差引用 ±10mil，但应以协议/接口芯片要求为准。`pcb_diffpair` 只写入 DRC 差分对定义；
  **AI 要自己按等长/成对/同层/同过孔结构手工走线**（`pcb_route` 只落显式路径）；`pcb_review` 的 `diffPairMaxSkewMil` 是启发式门限。

### 3.5 铺铜、地孔与板边

- 官方《PCB 铺铜》：大电流场合用实心铜；避免孤立铜区/悬浮铜；铺铜后必须做官方 DRC。
- GND 铜应尽量覆盖全板并均匀；高频/天线区域按设计净空或禁铺；不要把敏感模拟区与数字噪声区强行用整块铜连在一起。
- 板边地过孔（屏蔽围栏）用于抑制 EMI、提供低阻抗地回路，并在机械上也加固；`pcb_stitch perimeter` 用自动避障生成。
- 20H 原则用于电源层相对地层内缩；官方安全间距页也给「约 1mm 或 ≥20mil、优先 40mil」的工程建议。
  是否使用取决于叠层和完整 GND 平面，不能代替阻抗/EMC 分析。
- 官方安全间距提醒：极限工艺不要挑战；常用过孔尽量选择板厂标准尺寸。v3.1 会从工程 DRC 读出
  **最小**线宽、最小孔径和外径、孔到孔间距，再把 profile 目标值抬高到这些下限以上。

## 4. 量产成品板布线美学与本 skill 的代码落地（v3.3）

### 4.1 成品板视觉可读性四要素（避免仅满足连通性的无序布线）
1. **焊盘正交中心出线（Axial Center Fanout）**：所有矩形 SMD 焊盘必须沿主轴正交出线 `≥ 12mil`（`pcb_route_plan.data.routeContext.padExits` 已预计算每个 SMD 焊盘的 `axis` 与推荐逃逸点 `exitX/exitY`），再接 45° 斜线段，杜绝斜角撕裂焊盘。
2. **总线成组总线通道布线（Bus River Routing）**：同组总线（`routeContext.busGroups`）按引脚顺位平行等距走成整齐“布线通道”，共用 45° 折弯轮廓；每 `4~5` 根紧密伴行线留一道 `≥ 24mil` 的铺铜走廊，让顶/底层 GND 铜皮能穿过总线带。
3. **极简折线（Minimal Bends）**：两点连接优先 1 段直连或 2~3 段单折狗腿线（`H-45°-H` / `V-45°-V`），禁止开阔区走出锯齿阶梯线（`routeNeatness` 核查）。
4. **2 层板“顶层走线、底层护地”**：顶层承担 `≥ 75%~85%` 走线；底层仅作 `≤ 220mil` 的正交短过桥跳线，绝不在底层拉长线割裂 GND 参考面，且**顶层高速/时钟/差分线下方 0 跨底层跳线槽**（`groundSlot` 核查）。

### 4.2 工具链各环节代码落地
- `pcb_place`：五大功能簇聚拢、排针顺位翻转消灭飞线麻花交叉、阻容成排对齐且 GND 焊盘朝外、丝印避焊盘规整、纯几何零重叠合法化。
- `pcb_route_plan`：输出 `board.planRules`（叠层铜厚 + 工程 DRC 下限）以及增强版 `routeContext`（含 `pads`、`padExits`、`busGroups`、`decouplingOrder`、`viaBudget`、`groundStrategy`、`ratlines`、`lines`、`vias`）。
- `pcb_route`：**只执行 AI 明确提交的 `routes`/`vias`**（零自动布线调用），自动合并共线冗余折点，并在 `dryRun` 与落线前输出 `data.quality` 七项美学/SI 预检（`padExit`、`stairStep`、`detour`、`bottomJumper`、`viaBudget`、`slotCrossing`、`crosstalk3W`）。
- `pcb_stitch`：新增 `gndPadVia` 模式优先为单面 SMD GND 焊盘打就近下地孔（彻底消灭孤立铜区 GND），配合 `returnVia` 高速伴随回流孔、真实板框折线避让与克制的总孔数预算（默认 2 层 `maxVias: 90`）。
- `pcb_review`（31 项体检） + 官方 `run_drc`：构成最终几何、美学与回流完整性双质量关卡。走线连完 ≠ SI/EMI/阻抗/热设计通过。v3.3 新增去耦缺失（`decoupling.missingNearPowerPin`）、晶振网络总走线长（`crystal.traceLength`）与模/数地单点桥接（`analogGround`）三项启发式检查。

### 4.3 v3.3：EMC 生活案例 → PCB 检查项（摘自 `references/pcb-design-pitfalls.md` §4）

《生活中的EMC》把 EMC 说成两句通俗表述：**不吵别人（EMI 发射）+ 不怕别人吵（EMS 抗扰度）**；分析框架是「骚扰源 → 耦合途径 → 敏感体」。对应到 PCB：

- 雷击浪涌 Surge → 电源/接口入口留浪涌保护与足够电气间隙/爬电距离（电路保护器件需人工确认，本 Skill 不设计电路）；
- 吹风机 EFT → 感性负载接口加吸收/滤波，敏感走线远离接口与噪声回流路径；
- 微波炉 2.45GHz 干扰 WiFi 2.4GHz → 天线净空（`pcb_pour` 全层禁铜）、射频源远离时钟/敏感模拟；改 5GHz 是规避不是设计；
- 充电器开关噪声让触摸屏乱跳 → 开关电源噪声耦合到高阻模拟输入：敏感线短/包地、远离开关节点与电感、参考地完整；
- 冬天静电 ESD（常见整机试验档位 接触 ±4kV / 空气 ±8kV）→ 接口 TVS/ESD 阵列贴近连接器、先保护后进芯片（`pcb_place` 的 `esdPatterns` 绑定）；高速口选低电容 ESD 器件；
- CCC/CE/FCC 是整机认证，不是 PCB DRC 的替代品；**布局布线的启发式检查不等于 EMC 通过**，仍需预兼容测试。

## 5. AI 手工布线仍不能替代的人工验证工作

- 叠层与目标阻抗设计、阻抗计算、USB/HDMI/以太网等协议专用约束。
- 等长/等时/相位匹配、差分对内/对间长度匹配、蛇形绕线、串扰与反射仿真。
- 大面积铺铜的载流热分析、电源完整性、地弹/EMI 评估、安规耐压/爬电距离。
- 高密度 BGA/细间距器件扇出、盲埋孔/背钻/反焊盘优化、过孔 stub 建模。
- 任何 `pcb_review` 启发式未通过或官方 DRC 有错误时的修复。**必须在最终答复中如实说明没有做这些验证。**

## 5. v3.4 分批布线与求解器

关键网手工、普通信号网可用自研求解器 `pcb_route_solve` 生成候选、分批 5–10 网、routeContext 精简、每批 review/DRC。完整协议见 `references/batch-routing.md`。求解器不是嘉立创官方自动布线，落线仍走 `pcb_route` dryRun + 人工确认。
