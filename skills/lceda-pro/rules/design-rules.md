# 资深 PCB 工程师设计准则与工艺规范（v3.3 常见问题与对策与可制造性强化版）

本规范是 `lceda-pro` 端到端 PCB Skill 的工程基准，配套机器可执行配置见 `rules/design-profile.json`（2 层）和 `rules/design-profile-4layer.json`（4 层）。所有关键阈值均可按板型/工艺配置，无需改脚本。

> **核心理念**：量产级 PCB 绝不是“把飞线连完、DRC=0 就算及格”。70% 的走线过孔爆炸、GND 孤立铜区断连、高速串扰和视觉杂乱，**根源都在布局阶段**。资深硬件工程师坚持：**叠层确认 → 模块化紧凑分区与总线顺位布局（从源头消灭飞线麻花交叉与 GND 死角） → 丝印位号规范化 → 网络/约束规划 → 分级禁布 → AI 手工画线 → 铺铜缝合 → 31 项审板 + 官方 DRC → 三件套生产交付**。
>
> **用户强制约束：禁用嘉立创 EDA 的自动布局与自动布线。** 不得调用、触发、修改或绕过官方 `autoLayout`、`autoRouting`、`startAutoRouting`、`ULTRA_FAST`（旧 `pcb_auto_layout`/`pcb_auto_route` 已删除）。所有走线只能由 AI 按本规范、网表、封装、DRC 与 `routeContext` 自己决定路径，再用官方图元 API **逐段手工落线**（`pcb_route` 只接受显式 `routes`/`vias`）。

---

## 0. 端到端 PCB 工程闭环（两阶段安全关卡）

```text
【阶段一：只读体检 + 布局 + 约束规划】（用户拍板前不画一根线）
  sync_to_pcb（可选）→ pcb_inspect（读板框/层数/叠层铜厚）
  → pcb_place（分区/去耦/晶振/ESD/DCDC 环路/天线贴边/0-90-180-270° 旋转解缠）
  → pcb_route_plan（网络分类、IPC-2152 载流估算、自动差分对识别、开关节点/敏感模拟警示、禁布清单、routeContext）
  ═══▶ [强制人工确认关卡：确认电源/大电流线宽、地平面、差分对、开关/敏感网、禁布策略] ═══▶

【阶段二：约束落地 → 布线 → 铺铜缝合 → 审板 → 生产交付】
  pcb_rules（可选：同步 DRC 网络类/等长组）
  → pcb_diffpair（写入 DRC 差分对）
  → pcb_pour action=keepout（分级禁布：天线全层净空、晶振禁线保地、电感避涡流、安装孔退铜）
  → AI 自己读 routeContext，决定 45° 路径与过孔 → pcb_route dryRun:true 校验 → pcb_route confirmed:true,dryRun:false 落线
  → pcb_pour action=pour（铺铜 + 内缩板边防露铜 + 去孤立铜区）
  → pcb_stitch（高速/差分伴随回流地孔 + 板边屏蔽地孔 + 铜面网格缝合孔）
  → pcb_pour action=pour rebuild=true（铺铜重算把新缝合孔连进地铜）
  → pcb_review（31 项资深级电气/SI/PI/EMC/DFM 审板）
  → run_drc target=pcb（官方 DRC 终检）
  → export_gerber + export_bom + export_pnp（嘉立创打板 + SMT 生产三件套）
```

> **板子规格原则**：尺寸、铜层数、叠层厚度与铜厚一律从当前 PCB 读取（`pcb_Layer.getStackup()`，v4.1.93+），**绝不向用户索要**；单双面贴片、Mark 点、拼板工艺边按用户工程与制造设置处理。只有工程缺失闭合板框或 Board 时才提示用户补画。

---

## 1. 叠层与工艺基线（嘉立创 JLCPCB 生产能力）

| 工艺项 | 1oz 标准工艺（35µm） | 2oz 厚铜工艺（70µm） | 资深工程师工程推荐值 |
|---|---|---|---|
| 最小线宽 / 线距 | 3.5–4 mil（0.09–0.10mm） | 6.3 mil（0.16mm） | **6 mil / 6 mil**（4 层密板可用 5/5 mil）；绝不贴极限 |
| 最小机械钻孔 / 过孔外径 | 0.15mm（6mil）/ 0.25mm（10mil） | 0.20mm / 0.35mm | 信号 **12/20 mil**（0.3/0.5mm）；4 层也用 12/20（JLC 免费打样过孔建议 >11.8/17.7mil，10/18 不满足） |
| 最小过孔焊环（Annular Ring） | ≥ 3 mil（极限） | ≥ 4 mil | **≥ 4 mil**（`(外径 - 孔径) / 2 ≥ 4mil`，防止钻偏破环断连） |
| 铜箔 / 走线距板边退让 | 铣边 ≥ 0.25mm（10mil）；V-Cut ≥ 0.4mm（16mil） | ≥ 0.4mm | 走线/过孔 **≥ 12–15 mil**；铺铜 `insetMil=12~15`；内电层 **20 mil**（20H 原则减边缘辐射） |
| 器件本体距板边 | 推荐 ≥ 1mm（40mil） | ≥ 1mm | 常规器件 **40 mil**；连接器/板边天线按封装要求悬出或贴边 |

### 1.1 IPC-2152 载流参考表（外层，温升 ΔT = 10°C / 20°C）

| 持续电流 | 1oz 外层（ΔT=10°C） | 1oz 外层（ΔT=20°C） | 2oz 外层（ΔT=10°C） | 过孔数量参考（12/20mil 单孔约 0.8–1.0A） |
|---|---|---|---|---|
| ≤ 0.5A | 6–8 mil | 5–6 mil | 6.3 mil（工艺下限） | 1 个信号孔 |
| 1.0A | 15–18 mil | 10–12 mil | 8–10 mil | 1 个电源孔（16/28mil）或 2 个 12/20mil 孔 |
| 2.0A | 35–40 mil | 24–28 mil | 18–20 mil | ≥ 2 个电源孔（16/28mil）并联 |
| 3.0A | 60–65 mil | 40–45 mil | 30–35 mil | ≥ 3 个电源孔或 2 个大电流孔（20/36mil），优先整块覆铜 |
| ≥ 5.0A | 建议覆铜/开窗加锡/2oz | ≥ 80 mil | ≥ 55 mil | 多孔阵列 + 整面电源/地铜皮 |

> 内层散热能力约为外层的 **50%**，同等电流下内层走线宽度应加倍（或直接用完整内电层）。`pcb_route_plan` 会自动读取 `getStackup()` 铜厚并在报告中标注每条电源/大电流网络的估算载流能力。

---

## 2. 量产级布局美学、电气分区与防孤立铜区空间规范（Layout Architecture & Aesthetics）

1. **信号流向与五大功能模块聚拢（先机械、后接口、再核心、最后外围成组）**：
   - **机械与基准件锁定**：安装孔（`MH*`/`H*`）、定位孔、结构件、测试点（`TP*`）优先锁定（`primitiveLock` 或 `fixedPatterns`）；改版保留所有已锁定器件。
   - **接口与天线贴边**：连接器（`J*`/`USB*`/`CON*`/`HDR*`/`DC*`/`SW*`）与天线（`ANT*`/`U_ANT`/`AE*`）贴板边放置；长条排针的长轴必须与所贴板边平行，天线远离连接器、金属壳、电感与时钟（`antennaKeepawayMil ≥ 120mil`）。
   - **接口防护单向链路不可颠倒**：`连接器焊盘 → TVS/ESD 保护管 → 串联匹配/共模电感 → 主控 IC`（高速信号须直穿 ESD 焊盘，禁止绕 stub）。
   - **电源入口与稳压簇聚拢**：电源输入口（USB/DC）→ 保险丝/防反 → LDO/DCDC 稳压芯片（`VR*`/`U_PWR`）及其输入输出滤波电容紧聚同区，禁止把稳压管与输入输出大电容散落到板子对角。
   - **外围人机与无源成对绑定**：`LED + 限流电阻`、`按键/开关 + 上拉电阻/消抖电容`、`I2C/总线成组上拉电阻` 自动识别为紧耦合子模块（`passivePairWeight`），并排对齐放置，绝不允许位置分散分散为无序分布。
2. **三大高频/低阻抗黄金环路绑定（`pcb_place` 已内置）**：
   - **真去耦电容贴 IC 电源脚 + GND 焊盘朝外**：仅识别跨接「电源网 + 地网」的 2 脚去耦电容，紧贴对应 IC 电源焊盘（2 层 ≤ 100mil，4 层 ≤ 80mil）；**电容电源端朝向 IC 引脚、GND 端朝向外侧开阔区**，既保证“电源主干 → 电容焊盘 → IC 电源脚”顺序，又让一排去耦电容的外侧 GND 焊盘直接汇入连续地铜，杜绝 GND 焊盘被信号线阻断成孤立铜区。
   - **晶振紧贴 MCU 时钟脚 + 负载电容对称护卫**：`Y*/X*` 强绑定到 MCU 的 `XTAL/OSC` 引脚（≤ 120–150mil），两颗负载电容对称贴在晶振两侧且 GND 端共地回 MCU GND，确保 0 过孔最短时钟环路。
   - **DCDC 开关功率热环路最小化**：`SW`/`LX`/`PH`/`BOOT` 节点赋予最高布局权重（3.5），强制功率 IC、输入高频电容、功率电感、续流管、输出电容紧聚同侧；`FB`/`VSENSE` 反馈采样远离电感与 `SW` 铜皮。
3. **排针/总线顺位旋转解缠（从布局源头砍掉 70% 换层过孔。）**：
   - 2 层板过孔爆炸的头号元凶是**排针/接插件朝向反了导致 8~20 根总线飞线呈 X 型麻花交叉**。
   - `pcb_place` 对未锁定的排针/连接器与外围器件评估 `0° / 90° / 180° / 270°` 四向离散旋转，同时联立优化 **加权飞线长度（HPWL） + 实际飞线交叉数（`ratlineCrossings`）**，自动把排针翻转到与主控引脚顺序顺接的方向；多颗主控/IC 默认保持同向（`allowIcRotation: false`）以便统一识别 Pin 1 基准。
4. **量产成品板视觉秩序：阻容成排成列（Bank Alignment）与统一朝向**：
   - 成品商业板之所以极具可读性，关键在于**网格秩序与平行留白**：
     - 同一 IC 侧边或同一功能簇内的 2 脚阻容感（0402/0603/0805），必须吸附到**同行（共 Y 轴中心线）或同列（共 X 轴中心线）阵列**（`bankAlignToleranceMil`），并尽量保持等间距（`bankUniformPitch`）。
     - 同一排阻容必须保持**统一长轴朝向**（横排一律竖放 `90°/270°`，竖列一律横放 `0°/180°`），严禁同一排里横七竖八混放（既丑陋又在回流焊时增加立碑风险）。
5. **空间利用率、扇出走廊与 2 层板 GND 贯通预留**：
   - **合理板面密度区间**：器件总投影面积 / 板框面积推荐控制在 **20% ~ 50%**（2 层板）或 **24% ~ 58%**（4 层板）。密度 `< 16%` 说明板框过大、器件散漫浪费空间（`pcb_place` 会启用紧凑聚拢引力 `compactPullWeight` 并给出紧凑板框尺寸建议）；密度 `> 56%` 则在 2 层板上极易掐断底层 GND 回流通道。
   - **IC 扇出与铺铜呼吸走廊**：高引脚数 IC（≥16 脚）四周强制预留 `icCourtyardExtraMil`（默认 2 层 `35mil`）扇出与下地过孔走廊，阻容阵列外侧预留 `gndCorridorExtraMil` 地铜灌注通道，保证后续顶/底层 GND 覆铜能顺畅灌入每一颗 SMD GND 焊盘。
6. **丝印可读性与防歧义规范（`pcb_place` 自动整理 + `pcb_review` 核查）**：
   - **严禁丝印上焊盘**：任何位号（`R1`/`C5`/`U1`）不得压在裸露贴片/通孔焊盘上（制板时会被阻焊开窗截断导致残缺不可读）。
   - **至多两个阅读方向**：全板位号旋转角严格统一为 **`0°`（水平正读）或 `90°`（垂直左旋正读）**，严禁出现 `180°`/`270°` 倒置字或斜角字。
   - **去杂讯与归属无歧义**：紧凑板默认在丝印层隐藏冗长的 `Value`/`Name` 型号值（保留在装配图与 BOM 中），只保留清晰位号（阻容字高 `30~32mil`/线宽 `5mil`，IC 字高 `38~40mil`/线宽 `6mil`）；每个位号必须紧贴自身器件本体空旷侧，绝不允许停在两颗器件正中间造成读图归属歧义。
7. **纯几何零重叠合法化与官方飞线回读验证**：
   - 力导向、旋转解缠、成排对齐之后执行纯几何合法化；非 `dryRun` 若仍有重叠或越界直接返回 `PLACEMENT_NOT_LEGAL` 拒绝写回。
   - 必须同时核对 `data.legalize.afterPairs === 0`、`data.crossings`（飞线交叉数下降）与官方 `getRatlines` 的 `data.ratlines.before/after`（真实飞线总长下降）。

---

## 3. 分级禁布策略（关键 SI/EMC 区分。）

**严禁把天线、晶振、电感、磁珠一刀切挖通所有层。**不同器件的电磁场机理完全不同：

| 器件类别 | 识别模式 | 2 层板禁布策略 | 4 层板禁布策略 | 工程原因 |
|---|---|---|---|---|
| **天线 / RF 辐射体** | `^ANT`、`^U_ANT`、`^AE\d`、`^RF_?ANT` | **全层** `[2,5,6,7,8]`，外扩 `80mil+`（按模块手册调大），排除自身馈电焊盘 | **全 4 层** `[2,5,6,7,8]`（含 Inner1/Inner2 挖空），排除自身馈电焊盘 | 任何铜皮/走线进入天线净空区都会导致失谐、效率骤降 |
| **晶振 / 谐振器** | `^Y\d`、`^X\d`、`^XTAL` | 顶层本体 `[5]` 禁无关走线（排除自身焊盘）；底层 `[5]` **禁走线但保留完整 GND 铺铜** | 顶层本体 `[5]` 禁无关走线；**严禁挖空 Inner1 完整 GND 参考面。** | 晶振下最怕无关噪声线串扰；下方完整地平面反而是最佳 EMI 屏蔽层，挖空内层地会形成缝隙天线 |
| **功率电感 / 变压器** | `^L\d`、`^T\d` | 安装层 `[5,7]` 禁线禁铜（降涡流损耗）；对层 `[5]` 禁走线 | 安装层 `[5,7]` 禁线禁铜；Inner1 `[5]` 禁走线（非屏蔽大功率电感如需挖内层地，显式将 `otherRuleTypes` 设为 `[5,7,8]`） | 防止漏磁耦合进敏感信号线（尤其 `FB`/时钟/ADC），并减少顶层铜皮涡流发热 |
| **安装孔 / 螺丝孔** | `^MH\d`、`^H\d` | 顶/底层 `[5,7]` 退让 `35–40mil`（按 M2/M3 螺帽外径） | 全层 `[5,7,8]` 退让 `40mil` | 防止拧紧金属螺丝压破阻焊造成电源/信号短路 |

> `pcb_pour` 默认开启 `refreshSkillKeepouts: true`：器件移动后重跑 `pcb_pour action=keepout` 会自动删除旧的 `KEEPOUT_*` 区域并按新坐标重建，绝不碰用户手动创建的自定义禁布区。

---

## 4. 量产级 AI 手工布线美学、过孔预算与高速回流规范（禁用自动布线）

1. **先读增强版 `routeContext` 再画线**：
   - 运行 `pcb_route_plan` 读取 `netPlan`、`routeContext.pads`、`routeContext.padExits`（SMD 焊盘正交中心扇出锚点）、`routeContext.busGroups`（成组总线布线通道清单）、`routeContext.decouplingOrder`（电源先经去耦焊盘再入芯片清单）、`routeContext.viaBudget` 与 `routeContext.groundStrategy`。
2. **五条量产布线工整度与回流强制约束（严禁“只要连上就行”的蜘蛛网布线）**：
   - **强制约束 1 — 严禁阶梯乱拐与无故绕远（No Stair-Steps / Detours）**：两点之间优先「直连」或「单次 45° 折线（`H→45°→H` 或 `V→45°→V`，至多 2~3 段）」直达；严禁在开阔区走出 `≥4` 次交替折弯的锯齿阶梯线，普通两点线长/直线距离绕行比 `detourRatio ≤ 1.85`。`pcb_route` 自动合并共线碎段并在 `dryRun` 中拦截阶梯与大绕行。
   - **强制约束 2 — 总线成组总线通道布线与灌铜留缝（Bus River-Routing + GND Pour Channels）**：按 `routeContext.busGroups` 识别的同组信号（如 `PA0..7`、`SPI_*`、`OLED_*`、`SWD`）必须保持等间距平行同轮廓伴行（禁止散成杂乱斜线）；在 2 层板上，每伴行 `4~5` 根紧密总线必须留出 `≥ 24mil` 的 **GND 灌铜通道**，防止长排紧密总线把顶/底层地铜彻底完全阻断。
   - **强制约束 3 — SMD 焊盘正交中心扇出（Axial Pad Center Exit）**：走线进出矩形贴片焊盘必须从焊盘中心沿主轴方向直出至少 `≥ 12mil`（参考 `routeContext.padExits` 给出的 `exitX/exitY`）后再做 45° 转弯，**严禁从矩形焊盘角落 45° 斜撕出线**（既丑陋又产生酸蚀角与 0402/0603 回流焊立碑偏拉）。
   - **强制约束 4 — 2 层板顶层主导 + 底层完整参考地 + 严格过孔预算（Via Budget & Unbroken Bottom GND）**：
     - **2 层板铁律**：**Top 层为主走线层（占总信号线长 ≥ 75%~85%）**，**Bottom 层保留为连续完整 GND 参考面**。需要跨线时，只在底层走**极短正交过桥跳线（单段跳线 `≤ 220mil`）**，走完立刻回到顶层，严禁在底层拉长线把地平面切成碎片。
     - **过孔硬预算**：晶振网络（`XTAL/OSC/HSE/LSE`）**强制 `0` 过孔**（必须顶层最短对称直连，且正下方底层严禁穿任何信号线）；高速/差分对 `≤ 2` 个过孔（换层处 `45mil` 内必配伴随 GND 回流孔）；普通单条 2 脚信号 `≤ 2` 个过孔，全板信号平均过孔数 `≤ 1.5 孔/网`。
   - **强制约束 5 — 高速信号 0 跨槽回流、3W 防串扰与电源先经电容拓扑**：
     - **0 跨分割（Zero Slot-Crossing）**：2 层板上，顶层高速线（`CLK/SCK/USB_DP/DM/SWCLK/SDIO/ETH`）正下方**严禁跨越底层异网跳线割出的地槽**。`pcb_route(dryRun)` 与 `pcb_review(groundSlot)` 会直接对高速线跨底层跳线做几何相交报错。
     - **3W 平行防串扰**：高速/时钟/晶振走线与相邻同层信号平行伴行超过 `80mil` 时，中心距必须 `≥ 3×线宽（3W）`（晶振建议 `5W` 或包地）。
     - **去耦必经焊盘**：电源主干必须遵循 `电源干线 → 去耦电容焊盘 → IC 电源引脚`，严禁从电源干线直接 T 分支进芯片而把去耦电容晾在支路末端。
3. **提交与预检闭环（`pcb_route`）**：
   - 先 `pcb_route({routes,vias,dryRun:true})`：除基础 45°/线宽/过孔下限硬校验外，还会输出 `data.quality`（`padExit`、`stairStep`、`detour`、`bottomJumper`、`viaBudget`、`slotCrossing`、`crosstalk3W` 七项美学与 SI 预检清单）；修复告警后再以 `confirmed:true, dryRun:false` 落线。

---

## 5. 铺铜与精准防孤立铜区过孔缝合（PI / EMI 闭环，拒绝乱打孔）

1. **铺铜规范（`pcb_pour`）**：
   - 2 层板：Top + Bottom 整板 `GND` 实心铺铜，内缩板边 `12mil`，`preserveSilos: false`（自动剥离死铜孤立铜区）；兼容客户端区域名为空时的几何包围盒幂等去重。
   - 4 层板：`Inner1` 整面连续 `GND`，`Inner2` 整面主电源（`20mil` 20H 内缩），外层辅铺 `GND`。
2. **精准克制的地孔缝合（`pcb_stitch` v3.2：优先解救孤立铜区地焊盘，杜绝百孔泛滥）**：
   - **优先级 1 — SMD 地焊盘就近下地孔（`gndPadVia` 模式，v3.2 新增）**：自动扫描全板去耦电容、IC、ESD 的单面 SMD `GND` 焊盘；若 `55mil` 内无下地孔，优先沿焊盘朝外方向 `20~42mil` 处打入专属短路径下地过孔，**确保每一颗 GND 焊盘都能直通底层主地平面，彻底消灭 GND 断连孤立铜区。**
   - **优先级 2 — 高速/差分换层伴随回流地孔（`returnVia` 模式）**：在高速换层过孔 `25~45mil` 内补打高频回流地孔。
   - **优先级 3 — 克制的板边围栏与稀疏网格（`perimeter` `140mil` + `grid` `260mil`，总预算 `maxVias: 90`）**：严格核对 11 号层真实板框折线（避开圆角板边 DRC）与通孔钻孔间距，避免无实际作用的满板打孔。

---

## 6. 31 项资深审板体检（`pcb_review`）与终检双质量关卡

`pcb_review` 提供 31 项覆盖 **布局美学 / 布线工整度 / 高速回流 SI / PI / EMC / DFM** 的启发式体检（与官方 `run_drc` 构成双质量关卡）：

| 维度 | 检查项 | 默认质量关卡 | 说明 |
|---|---|---|---|
| 致命电气 | `short`、`ratline`、`viaOnPad`（异网） | **ERROR** | 走线相交、过孔碰异网线、未连飞线、异网盘中孔 |
| 工艺制造 DFM | `acuteAngle`、`traceWidth`、`annularRing`、`traceClearance`、`viaSize`、`copperEdge`、`overlap`、`bounds` | `acuteAngle` / `traceWidth` / `annularRing` 为 **ERROR** | 含 T 节酸蚀陷阱、按 1oz/2oz 动态核对最小线宽/线距、过孔焊环 ≥ 4mil、铜距板边 ≥ 12mil、器件重叠与真实越界 |
| 布局美学与可读性 | `spaceUtilization`、`placementAlignment`、`gndPadAccess`、`silkscreen` | WARNING | 板面空间利用率、阻容成排对齐率、SMD GND 焊盘四向逃逸防孤立铜区预检、丝印压焊盘/倒置字/归属歧义检查 |
| **布线美学与高速回流（v3.2 新增）** | `viaBudget`、`groundSlot`、`padExit`、`routeNeatness`、`crosstalk3W` | WARNING | 晶振 0 过孔与全板过孔密度预算、2 层底层长线割地与**顶层高速线跨底层跳线断回流**、SMD 焊盘正交中心扇出、锯齿阶梯线与大绕行比、高速/时钟 `3W` 平行串扰核查 |
| SI / EMC | `keepout`、`returnVia`、`highSpeed`、`diffPair`、`crystal`、`antenna`、`rightAngle`、`analogGround` | `keepout` 为 **ERROR** | 分级禁布、高速换层伴随地孔、差分等长与过孔对称、晶振与负载电容环路及 v3.3 走线长、天线靠边净空、v3.3 模拟地/数字地单点桥接 |
| PI 电源完整性 | `decoupling`、`pour`、`stitching` | WARNING | 真去耦电容距离 + v3.3 电源脚完全无去耦电容（`missingNearPowerPin`）、目标层铺铜与缝合覆盖 |

### 6.1 v3.3 三项新检查（用户 2026-12-17 提供的材料）

- `decoupling.subType='missingNearPowerPin'`（WARNING）：IC 的某个电源网络上**完全没有** 2 脚「电源↔GND」去耦电容（有电容但距离太远仍由原距离检查负责）。对应「每个电源引脚配一个去耦电容，紧贴引脚放置」。
- `crystal.subType='traceLength'`（WARNING）：晶振网络总铜线长（直线段/折线段求和）> `review.crystalTraceMaxLengthMil`（默认 400mil）。和「晶振到 IC 距离 / 负载电容距离 / 0 过孔」互补，直接量化「晶振走线太长」。
- `analogGround`（WARNING）：同时存在独立命名的模拟地（默认 `^AGND|^GNDA|^ANALOG_?GND|^GND_?ANALOG`）与数字地（`^DGND|^GNDD|^DIGITAL_?GND|^GND_?DIG`）却没有跨接两者的单点桥接器件（0Ω / 磁珠 / Net-Tie）→ 提示；桥接器件多于 1 个 → 提示可能的多点接地环路。**优先完整地平面 + 物理分区，只有确需分地才单点桥接**（把地盲目割碎会造回流槽）。
- **仍需人工**：BGA 扇出与返修空间、封装选错（焊盘/轮廓/脚数/散热焊盘）、钢网开口——`pcb_review` 没有这些输入，`references/pcb-design-pitfalls.md` 已把它们列为人工核对项。

---

## 7. 生产交付三件套（JLCPCB 打板 + SMT）

官方 `run_drc` 0 错误 + `pcb_review` 通过后，必须输出完整制造包并落盘核验文件存在：
1. **Gerber 制板包**（`export_gerber` → `Gerber.zip`，单位 mm，4:5 格式）
2. **BOM 物料清单**（`export_bom` → `BOM.xlsx` / `BOM.csv`，过滤 `Add into BOM=yes` & `Convert to PCB=yes`）
3. **CPL 贴片坐标文件**（`export_pnp` → `PickAndPlace.xlsx` / `PickAndPlace.csv`，单位 mm）

---

## 8. 参考标准与来源

- **IPC-2152**：*Standard for Determining Current-Carrying Capacity in Printed Board Design*（线宽/铜厚/温升载流标准）
- **IPC-2221B / IPC-7351B**：通用印制板设计标准与焊盘图形规范
- **JLCPCB Manufacturing & Assembly Capabilities**：<https://jlcpcb.com/capabilities/pcb-capabilities>
- **Henry Ott, *Electromagnetic Compatibility Engineering*** & **Rick Hartley / Eric Bogatin SI & Return-Path Principles**（晶振下保完整地平面、高速换层伴随回流地孔、20H 原则、开关电源热环路最小化）
- **嘉立创 EDA 专业版官方 Extension API 文档**（已通过 `lceda-pro doc api` 与官方 schema 逐一核对）
- **嘉立创 EDA 官方 Wiki**：走线指导、两层/四层板设计规范、串扰/回流路径/过孔/差分/等长/阻抗/铺铜/安全间距页；
  完整链接与工程摘要见 `references/routing-guidelines.md`。
- **用户提供（2026-12-17）**：《PCB设计十大常见错误》《PCB布局七大黄金法则》《PCB设计八大低级错误》《电路板排查顺序》《PCB阻焊油墨选绿色的原因》《生活中的EMC》。
  已规范化摘编到 `references/pcb-design-pitfalls.md`（设计常见问题与对策）与 `references/bringup-troubleshooting.md`（上电排查）；这些是科普素材，阈值仍以标准/器件手册/板厂工艺为准。
