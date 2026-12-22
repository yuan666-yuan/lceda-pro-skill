# 上游蒸馏记录：两份 2026-12 GitHub 技能/工程（v5.6.0）

> 记录日期：2026-12-22（Asia/Shanghai）。本文件是 v5.6 升级的来源、取舍与边界，方便以后复核；不是运行时依赖。

## 来源快照

| 来源 | 快照 | 许可 | 规模 |
|---|---|---|---|
| [Annmlo/JLC_CLI_SKILL](https://github.com/Annmlo/JLC_CLI_SKILL) | `main` @ `3f506859660c2749620db336941ffb276c8dcacc`（2026-12-13） | 仓库未声明 LICENSE（仅作思路/事实核对，不逐字搬运其脚本） | 4 个文件：SKILL.md / README.md / agents/openai.yaml / scripts/check.ps1 |
| [linxi27667/agent-eda-flow](https://github.com/linxi27667/agent-eda-flow) | `main` @ `a7cad6f85288a42f9f742947bf2d7c6166f50125`（2026-12-19） | MIT（Copyright 2026 Jeason Liu） | ~739 文件；Python 引擎 51 CLI / 53 MCP + 16 篇硬件手册 + 扩展 |

本地快照：`research/upstream/JLC_CLI_SKILL-main/`、`research/upstream/agent-eda-flow-main/`（仅作研究，不随 skill 发布）。

## 我们采用了什么（以及落在哪）

### 从 JLC_CLI_SKILL（小而硬：只做接入验证）

| 采用 | 落点 |
|---|---|
| 先找**运行中的编辑器**同一个可执行文件，再 PATH / 常见目录 | `scripts/js/skill_doctor.js` `runningEditorPaths()`；`scripts/detect-easyeda-cli.ps1` 的 `Get-RunningEditorPaths` + 运行中优先排序 |
| `doctor` 的严格判据：**退出码 0 + 信封 ok + connected + versionMatch 都为 true + resultChannel 不为 false**；缺字段/空输出不算成功 | `skill_doctor.js` `evaluateDoctor()` / `--live --strict`；`detect-easyeda-cli.ps1 -Doctor` 的 `doctor.passed/reasons/versionMatch/resultChannel` |
| 找不到程序先定位本机安装；不要一上来要求用户给路径；不打开工程、不改画布、不做写操作 | 原 `detect-easyeda-cli.ps1` 已有，保留；`skill_doctor --live` 也只读 `doctor`/`mode query` |
| 「版本不匹配就用同一安装目录的 CLI」 | doctor 输出 `source: running-editor / PATH / common-dir` 与 `versionMatch` reasons；失败给具体下一步 |

### 从 agent-eda-flow（只蒸馏适合官方 CLI 的方法，不搬 Python）

| 采用 | 落点 |
|---|---|
| **进度优先三路分流**：已有原理图不推倒重画；半成品从缺口续跑；空白才建图 | 新 `references/start-and-resume.md` |
| 基线 → 计划 → 小批动作 → 保存/重载读回 → 证据 → 交接；超时不盲重放 | `start-and-resume.md`、`design-record.md`、`quality-gates.md` |
| 「三张总账」+ Datasheet 五站取数 + 六层外围壳 + 降额/介质表 + 原理图零碰撞门禁 | 新 `references/pre-design-ledger.md` |
| 22 套嘉立创叠层预设（h/Dk/铜厚）；`pcb_calc.js` 支持 `--stackup` | 新 `rules/jlc-stackups.json`、`scripts/js/pcb_calc.js` 的 `stackups`/`z0 --stackup`/`zdiff --stackup`、新 `references/jlc-stackup-impedance.md` |
| 验证三值判定（PASS / FAIL / UNMEASURED）、证据失效传播、双轮重载幂等、候选优化硬约束优先、模块契约式的改版影响分析、四种验证层级（实铜 LVS/SPICE 只承认「本 skill 未测」） | 新 `references/verification-ladder.md` |
| 4 层+ 的叠层/回流/晶振禁布/高压挖空/后置扇出/45° 美学/差分与伴随回流孔/铺铜跨分割/丝印与装配红线 | 新 `references/multilayer-design-rules.md`；已有工具对应项见该文末节 |
| 上游红线：禁用官方自动布局/自动布线；关键网人工定路径；普通信号只接受候选 + 确认 | 与本 skill 原有硬约束一致，未放宽 |

### 明确**没有**采用的

- **不引入真 Python 依赖或 `agent-eda` CLI / MCP / `.eprj3` 直写引擎**：本 skill 仍只走官方 `lceda-pro` CLI，0 新增 Node 依赖；现有 28 个 JS 工具数量不变。
- **不引入其自带路由/自动布局/Freerouting/DSN/QFP 自动扇出/Freerouting gloss**：V5.5 明确禁用官方 autoLayout/autoRouting；普通信号只能用本 skill 已有 `pcb_route_solve` 候选 + `pcb_route dryRun` + 人工确认。
- **不做实铜 Gerber LVS 与 SPICE 验收**：上游有 Shapely/ngspice 依赖，本 skill 的「零依赖 Node」与场景不匹配 → 在 `verification-ladder.md` 中把它们标为 **UNMEASURED**，不夸口。
- **不搬上游的 `.eproj3` 解析、22 套叠层之外的价格/工艺/料号「金句」**：料号、价格、C 编号、工厂能力会过时 → 只留选型原则，数值以手册/板厂回执为准。
- **未把上游的 `doc reload` 行为当成本 skill 的命令**：V5.5 的 CLI 命令树里没有 `doc reload`；只保留「先备份、重开再读回」的通用做法。
- **未运行上游仓库测试、未实测其 17 套 SI/PI、22 套叠层或四个案例**：本文件中的数值是其仓库自述，不是本机复验结论。

## v5.6 改了什么（可核对）

1. 修复：给 `skill/` 增加 `package.json`（`{"type":"commonjs"}`），修复 v5.5 安装为 ESM 插件后，`skill/scripts/js/*.js` 被 Node 按 ESM 解析导致 `require is not defined` 的问题（实测：修复前 `node skill_doctor.js` 无法启动，修复后 `--text` 正常）。
2. `skill_doctor.js`：运行中的编辑器优先、`doctor` 严格判据、`--strict`（失败退出 2）；`tools.json` / `skill.yaml` 清单计数修正为 28。
3. `pcb_calc.js`：新增 `stackups` 命令与 `--stackup`（`z0` / `zdiff`，外层微带）；新增 `rules/jlc-stackups.json`（22 套）。
4. `detect-easyeda-cli.ps1`：运行中优先、`doctor` 增加 `exitCode/versionMatch/resultChannel/passed/reasons`、Windows 下用 `System.Diagnostics.Process` 取可靠退出码；保留 UTF-8 BOM。
5. 新参考 6 篇：`start-and-resume.md`、`pre-design-ledger.md`、`jlc-stackup-impedance.md`、`verification-ladder.md`、`multilayer-design-rules.md`、`upstream-distillation.md`。
6. 更新 `SKILL.md` 路由/版本、`tools.json` / `skill.yaml` / `package.json` / `README.md` / locale 到 `5.6.0`；新增 `scripts/test/v56_upgrades.mock.js`。
7. 保留 **v5.5 原样备份**：`lceda-pro-work/backup-dsh-plugin-lceda-pro-v55-before-v56-20261222/`。

## 复核入口

- 上游：`https://github.com/Annmlo/JLC_CLI_SKILL`、`https://github.com/linxi27667/agent-eda-flow`
- 上游内部出处：`agent-eda-flow` 的 `skills/agent-eda-flow/SKILL.md`（6 阶段/红线）、`docs/W0x_*.md`（验证证据）、`src/agent_eda_flow/si_pi_engine.py`（叠层表）、`sch-00`/`pcb-06`（硬件手册）。
- 本 skill 自测：`node scripts/test/check_consistency.js`、`node scripts/test/v56_upgrades.mock.js` 及全部 `*.mock.js`。
