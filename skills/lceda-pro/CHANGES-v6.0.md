# lceda-pro Skill v6.0（终版定型）变更日志

发布日期：2026-12-30  
版本号：`6.0.0`（升级自 `5.9.4`）  
工具规模：**39 个零依赖 Node 主工具**（29 画布/Source API + 10 离线 Node）+ 45 个可选离线 Python 辅助脚本 + 43 项审板  

v6.0 聚焦于将近期三块高复杂度实板（**先楫 HPM5E-EC-DEV 4 层 EtherCAT 212 件板**、**工业 IO 4 隔离域 5 页 A3 原理图 + 4 层 176 件板**、**墨芯 4 层阅读器**）及环境自检暴露的全部 17 项系统性缺陷与缺失能力一次性收口定型，在不破坏任何既有核心求解算法与 53 项离线基线回归测试的前提下完成架构加固。

---

## P0 — 致命稳定性与数据完整性修复（7 项）

1. **僵尸 `commandGroup` 事务护栏与重载探针**（根治 HPM5E 2694 线回滚事故）
   - 新增共享模块 `scripts/lib/command_group_guard.js`（`beginGuardedCommandGroup` / `commitGuardedCommandGroup` / `rollbackGuardedCommandGroup` / `detectOpenCommandGroup`），接入 `scripts/lceda-run.ps1` 及 `pcb_route` / `pcb_place` / `pcb_stitch` / `pcb_pour` / `pcb_reload_check`。
   - 遇 `CONFLICT` 立即硬报错 `COMMAND_GROUP_CONFLICT`（不再降级为 warning 继续在僵尸事务中画线）；提交失败硬报错 `COMMAND_GROUP_COMMIT_FAILED`；支持显式 `recoverCommandGroup: "commit" | "abort"`。
   - `pcb_reload_check` 在调用 `closeDocument()` 前主动探查挂起事务，一旦检出立即拒关并返回 `OPEN_COMMAND_GROUP_DETECTED`，防止未落盘数据在关闭标签瞬间整板清空。
2. **`pcb_board_setup` 板框线宽外扩回读补偿**
   - 计入 LCEDA Pro v4.1.x `getPrimitivesBBox` 包含线宽半宽（`±lineWidth/2`）的特性，按 `Math.min(rawErr, strokeAdjustedErr)` 校核并记录 `rawBBoxErrorMil` / `strokeWidthMil` / `strokeAdjusted`，避免 6 mil 板框误报超差与双重板框残留。
3. **`pcb_delivery_check` UTF-16LE + Tab BOM/CPL 自动解码**
   - 新增 `readTextAutoEncoding`（自动识别 `FF FE` UTF-16LE、`FE FF` UTF-16BE、`EF BB BF` UTF-8 BOM）与 `detectDelimiter`（`\t` / `,` / `;`），开箱支持 LCEDA Pro 原生导出 BOM/CPL 四方对账。
4. **异形多边形焊盘与 `pcb_route_plan` 完整障碍上下文**
   - `scripts/lib/pad_geometry.js` 新增 `['POLYGON' | 'POLY' | 'CUSTOM', ...]` 焊盘解析与 `fallbackBBox` 回退；`pcb_route_plan` / `pcb_route` / `pcb_review` 在 `!pg.valid` 时回退调用 `getPrimitivesBBox([padId])`。
   - `pcb_route_plan` 的 `routeContext` 补全 `arcs`、`fills`、`keepouts`（同时覆盖 `pcb_PrimitiveRegion` 与 `pcb_PrimitiveProhibitedRegion`）、`holes`（独立 NPTH + 槽孔/NPTH 焊盘）及 `safeSpacing`。
5. **电感禁布防误伤多脚连接器 & 禁布区安全外扩**
   - `pcb_pour` / `pcb_place` / `pcb_route_plan` / `pcb_review` 与 `rules/design-profile*.json` 为 `inductor` 增加 `maxPads: 4` 与 `excludeFootprintPatterns`（`RJ45/JACK/CONN/USB/HEADER/FPC/CARD/HDMI/DB9`），彻底消除 `^L\d` 误判 14-pin RJ45（如 `L8`）。
   - 晶振/电感 `innerBodyOnly` `padGapMil` 由 `6` 提升至 `12 mil`，规避 LCEDA Pro `ProhibitedRegion` 的 6 mil Safe Spacing 光晕误触自身焊盘。
6. **全部 8 个 `export_*` 工具前置拦截 `.` 隐藏目录**
   - `export_gerber` / `export_bom` / `export_pnp` / `export_netlist` / `export_step` / `export_pdf` / `export_project` / `export_board_image` 默认拒绝包含 `/(?:^|\/)\.[^\/]+/` 的输出路径并返回 `EXPORT_DOT_DIR_FORBIDDEN`（仅显式 `allowDotDir: true` 放行）。
7. **`lceda-run.ps1` 自动会话复用开关 `-AutoSession`**
   - 支持无 `-Session` 时自动创建并复用缓存会话，同时新增 `pcb_fanout` / `pcb_tidy_silk` / `pcb_teardrop` 的 profile 注入与命令帮助。

---

## P1 — 新增高频核心工具与隔离板/电源增强（6 项）

8. **新增 `pcb_fanout`（多层板 SMD 电源/GND 批量正交扇出 + EPAD 散热过孔阵列）**
   - 严格沿焊盘长轴外侧正交引出 `>= halfLong + vr + 3.5 mil`（零 `viaOnPad`），支持 `12/20 → 8/16` 自动降档、`clipPolygons` / `excludeZones`、`epadThermalVias` 自动阵列、完整 Safe Spacing 校验、`command_group` 护栏与 `via.modify` 刷新。
9. **新增 `pcb_tidy_silk`（布线收尾独立丝印整理 + Layer 3/4 模块框/电压接口标注）**
   - 独立于布局阶段运行，螺旋避让全板焊盘/过孔并隐藏冗长 Value；支持自动按焊盘裁剪的模块边框与接口/电压文字（严格使用已验证的 13 参 `PCB_PrimitiveString.create` 且保证 `fontFamily` 非空）。
10. **新增 `pcb_teardrop`（清零飞线后整板 DRC 安全梯形泪滴）**
    - 强制在飞线清零后执行（`realRats > 0` 默认返回 `OPEN_RATLINES_BLOCK_TEARDROP`，避免密脚布线中途过早加泪滴堵死通道）；自动跳过 `< 14 mil` 密脚焊盘与禁铜区，过 Safe Spacing 异网检查后自动 `rebuildAllCopperRegions()`。
11. **`pcb_pour` 新增 `customPours[]` 自定义多边形/矩形分岛铺铜**
    - 面向多隔离域地平面与分岛电源面，支持任意矩形/多边形顶点、优先级、填充模式与板边退让。
12. **`pcb_stitch` 新增 `clipPolygons[]` / `excludeZones[]` 与多隔离域保护**
    - 避让 `pcb_PrimitiveProhibitedRegion` 与异网 `pcb_PrimitiveFill`；`GROUND_LOOP_NO_PROJECTED_IMPROVEMENT` 严格收束到 `gndPadVia` / `islandRecovery`（或传 `allowWithOpenRats: true` 放行），不再阻塞 `perimeter` / `grid` / `returnVia`。
13. **`pcb_route` 新增声明式 `powerStrips[]` 粗电源铜皮条**
    - 输入折线点列与 `widthMil`，自动展开为 45° 八角倒角 `pcb_PrimitiveFill` 并经过完整 Safe Spacing 与确认门禁落盘。

---

## P2 — 求解器、原理图、布局与差分对精修（5 项）

14. **`pcb_route_solve` 3 项精准修补**
    - 修复 `solveStage9`（`gloss: true`）忽略 `inp.netPlan` 导致收光跳过的问题。
    - `contextIncompleteError` 增加 `cropBox` 过滤，局部裁剪布线不再误报域外网络缺失。
    - 新增显式 opt-in 双间距矩阵（`useSafeSpacingMatrix: true` 或 `trackToTrackMil` / `trackToPadMil` / `trackToViaMil`），根治 0.4/0.5 mm 密脚单一膨胀封死，默认关闭 100% 保持既有求解行为不变。
15. **`sch_from_spec` & `sch_probe_parts` & `export_board_image(schematic)`**
    - `sch_from_spec`：`addNetFlag` / `addNetLabel` / 短桩端点自动吸附 `GRID`（10），离格引脚自动插正交折腿消除 `NETOBJECTONGRID`；空 `dev.name` 安全回退；新增 `spec.annotations[]` 支持中文字标注与模块说明框。
    - `sch_probe_parts`：增强缺省 `dev`/`name` 容错并输出 `pin1Side`。
    - `export_board_image`：扩展 `target: "pcb" | "schematic"` 与 `page` 参数，支持直接导出原理图 PNG 视觉复核。
16. **`pcb_place` 板边连接器合法外探**
    - 新增 opt-in `allowEdgeOverhang` / `edgeOverhangMaxMil` / `edgeOverhangPatterns`，支持 USB-C / RJ45 / TF / HDMI 等连接器合理伸出板边而不再触发越界报错。
17. **`pcb_diffpair` 协议公差与自定义规则配置安全写入**
    - 新增可选 `lengthToleranceMm` / `protocol`（`usb-fs`/`usb-hs`/`can`/`rs485`/`rgmii`/`ethercat`），通过 `saveRuleConfiguration` 另存自定义配置再 `overwriteCurrentRuleConfiguration` 激活，彻底绕开系统内置配置只读锁。

---

## P3 — 审板降噪、体检增强与文档定型（3 项）

18. **`pcb_review` 4 层内层扇出与小电流支路降级**
    - 4+ 层板若电源/地网已有内层铺铜，短距（`<= 100 mil`）且 `>= 10 mil` 直连内层过孔的 SMD 扇出线由 `error` 降级为 `warning`（`subType: "planeFanout"`）；接入 2 脚 `R/LED/D/FB` 的小电流采样/指示支路降级为 `warning`（`subType: "lowCurrentBranch"`）；仍严格保留工艺底线与长干线报错。
19. **`skill_doctor` Windows 真实 Python 路径探测**
    - 遇到 `WindowsApps/python.exe` 应用商店占位程序或未入 PATH 时，自动扫描 `D:\Python3*` / `C:\Python3*` / `%LOCALAPPDATA%\Programs\Python\Python3*`，真实识别已装 Python 并标注回退来源。
20. **清单、文档与坑点全面对齐**
    - 统一升版至 `6.0.0`（`tools.json` / `skill.yaml` / `package.json` / `plugin.json` / `SKILL.md` / `README.md`）。
    - 修正 `references/js-python-division.md`（39 工具）与 `references/manufacturing-signoff.md`（43 项审板）旧数字；在 `references/pitfalls.md` 固化「LCEDA Pro v4.1.x 五大实板血泪坑」。
