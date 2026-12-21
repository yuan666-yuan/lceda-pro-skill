# PCB 配置手册（v3.3）

「配置」= 用 `rules/design-profile*.json` 规则档 + `pcb_review` / `run_drc` 实测证据，把你的板型与工艺偏好固化下来，而不是反复改脚本。

## 三层配置入口

1. **全局默认档**：`rules/design-profile.json`（2 层板）、`rules/design-profile-4layer.json`（4 层板）。`lceda-pcb-e2e.ps1` 会根据当前 PCB 实际铜层数自动选档。
2. **单次局部覆盖**：所有支持 profile 的工具（`pcb_place` / `pcb_route_plan` / `pcb_rules` / `pcb_diffpair` / `pcb_route` / `pcb_pour` / `pcb_stitch` / `pcb_review` / `sch_from_spec`）都支持 `args.profile`，按叶子节点深合并覆盖。
3. **指定自定义档**：`lceda-run.ps1 -ProfileFile <你的.json>` 或 `lceda-pcb-e2e.ps1 -ProfileFile <你的.json>`；`-NoProfile` 关闭自动注入。

## 端到端标准配置闭环

```powershell
# 阶段一：体检 + 布局预演 + 布线前计划（不改线）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-pcb-e2e.ps1 `
  -Project "C:/work/demo.eprj3" -Phase plan

# 人工审核计划（电源/大电流线宽、开关节点、差分对、禁布区）后：
# 阶段二：约束落地 → 禁布 → 布线 → 铺铜 → 缝合地孔 → 审板 → 官方 DRC → 导出三件套
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-pcb-e2e.ps1 `
  -Project "C:/work/demo.eprj3" -Phase implement -Confirmed -ExportDir "C:/work/mfg"
```

1. 看 `pcb_inspect` 基线（器件数、网络数、板框、叠层铜厚、初始飞线长度）。
2. 看 `pcb_place` 的 `hpwl.before → after`、旋转优化收益、去耦/晶振/ESD 绑定结果与重叠数（必须为 0）。
3. 看 `pcb_route_plan` 报告，重点核对 `powerCandidates`（疑似电源）、`switchingNets`（开关节点）、`analogSensitiveNets`、`diffPairs`、`keepoutComponents` 与 IPC-2152 载流提示。
4. 执行阶段二后，看 `pcb_review` 的 31 项体检与 `run_drc` 官方违规，按“问题 → 规则落点”精准调参，并把每次有效改动记入 `rules/tuning-log.md`。

## 常见问题 → 配置落点速查

| 审板/实测现象 | 改 profile 哪里 | 资深工程师建议 |
|---|---|---|
| 电源/大电流线太细或温升过高 | `widthMil.power`、`widthMil.highCurrent`、`netPatterns.highCurrent` | 先看 `pcb_route_plan` 的铜厚与 IPC-2152 估算；>2A 优先覆铜或 ≥35mil |
| 细间距 IC 引脚处粗电源线进不去 | `widthMil.power`、`widthMil.signal`，或 AI 把引脚附近拆成更窄的短线段（显式 routes） | 主干仍按类宽；没有自动颈缩引擎，不要为了走通把整条电源线改细 |
| 手工布线后间距 DRC 报错 | 调 `widthMil.*`，并按 `routeContext` 重画 AI 的 routes/vias | 调整走法或线宽从“问题→规则落点”修；不能靠事后自动加宽 |
| 去耦电容离 IC 太远 | `placement.decouplingMaxDistanceMil`、`placement.decouplingWeight` | 2 层 ≤100mil，4 层 ≤80mil；确保电容两端接电源+地 |
| v3.3 `decoupling.missingNearPowerPin`：IC 电源脚整条网络没有去耦电容 | 不是阈值项：在原理图网络里给该电源网加一只 2 脚 C（另一脚接 GND），或核对电容网络是否接错 | 视频口径「每个电源引脚配一只，紧贴引脚」；有电容但太远走原距离检查 |
| v3.3 `crystal.traceLength`：晶振网络走线太长 | `review.crystalTraceMaxLengthMil`（默认 400mil） | 优先缩短晶振与 MCU 的物理距离；不要为了过检把 400 调得很大 |
| v3.3 `analogGround`：AGND/DGND 无单点桥接 / 多点桥接 | `netPatterns.analogGround`、`netPatterns.digitalGround`（网名正则） | 优先完整地平面 + 物理分区；确需分地时在 ADC 或电源处用 0Ω/磁珠/Net-Tie 单点桥接；确认不是网名误分 |
| 晶振/负载电容距离超标 | `placement.crystalWeight`、`loadCapWeight`、`crystalMaxDistanceMil` | 晶振紧靠 MCU，负载电容紧靠晶振，下方保持完整地平面 |
| 4 层板晶振/电感下不需要或需要挖内层铜 | `pour.keepout.categories.crystal` / `inductor` 的 `layers` 与 `otherRuleTypes` | 晶振下**切勿**挖空 Inner1 地；大型非屏蔽功率电感可按需在 `inductor.otherRuleTypes` 加 `7,8` |
| 天线净空不够（如 ESP32 / 蓝牙模块手册要求 5mm+） | `pour.keepout.categories.antenna.marginMil`、`placement.antennaKeepawayMil` | 5mm ≈ 200mil；天线净空必须保持 `layers: "all"` 和 `[2,5,6,7,8]` |
| 高速/差分换层缺少伴随地孔（`returnVia` 告警） | 跑 `pcb_stitch`（默认含 `returnVia` 模式）；调 `via.groundStitch.returnViaRadiusMil` | 每组高速换层过孔旁 30–60mil 内应有 GND 回流孔 |
| 差分对长度差超标（`diffPair`） | `review.diffPairMaxSkewMil` | USB FS 可放宽到 50mil；USB HS / MIPI / DDR 应收紧到 10–25mil，由 AI 自己按显式路线微调蛇形线 |
| 2oz 铜板报线宽/线距过小 | 无需手动填铜厚（从 `getStackup()` 自动读）；调 `widthMil.signal: 8`、`clearanceMil.signal: 8` | 嘉立创 2oz 极限 6.3mil，工程推荐 ≥8mil |
| 过孔焊环报 `annularRing` 错误 | `via.*.hole` / `diameter` | 保证 `(diameter - hole) / 2 ≥ 4mil`（如 12/20mil、10/18mil） |
| 器件方向不想被自动旋转 | `placement.allowRotation: false` 或把位号加入 `placement.fixedPatterns` | 机械件/连接器/已定版器件建议直接在 EDA 锁定（`primitiveLock`） |
| 增量改版不想破坏原有走线和布局 | 锁定不动器件 + `-Incremental` + 只给新增/改动的显式 routes/vias | 手工流程不会自动删线：先读 `routeContext.lines/vias`，只补改动网络；不调用自动布线 |

## 配置日志模板（写入 `rules/tuning-log.md`）

```markdown
## YYYY-MM-DD / <板名>（<2/4层，铜厚>）
- 改动: <具体 profile 路径与前后数值>
- 证据: hpwl X → Y；未布通网 N；pcb_review 0 errors（warnings: ...）；官方 DRC 0 errors
- 结论: 保留 / 回退；遗留需人工精修项
```

## 强制约束（禁止的配置行为）

- **禁止为了“看起来通过”而删空 `review.failOn`**（尤其是 `short` / `ratline` / `acuteAngle` / `annularRing` / `keepout`）。
- **禁止把 `routing.autoConfirm` 全局改成 `true` 绕过布线前确认**（仅无人值守批处理且经用户显式授权才允许）。
- **禁止向用户索要当前工程已有的板框/层数/铜厚**：永远优先从当前 PCB 实测读取。
