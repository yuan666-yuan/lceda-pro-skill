# 错误处理约定与错误码

## 1. 两层判定（必须都判）

```text
CLI 信封 ok=false        → 桥接/会话/脚本层失败，脚本没跑起来或被杀
CLI 信封 ok=true
  └─ value.ok=false      → 业务失败：参数、前置条件、API 拒绝、落盘失败
  └─ value.ok=true       → 成功
```

- **只判 CLI `ok:true` 会漏掉所有业务失败**（官方明确：`ok:true` 只代表代码跑完）。
- 业务失败时 `value.project` 仍是操作后的工程状态快照，必须原样展示给用户，便于判断是「没改」还是「改了一半」。
- 运行器退出码：`0` 成功、`2` CLI 层失败、`3` 业务层失败。

## 2. CLI 层错误码（官方常量，实测/源码核对）

| code | 含义 | 处理 |
|---|---|---|
| `SESSION_NOT_FOUND` | sessionId 不存在/已关闭 | 重新 `open` |
| `SESSION_CLOSED` / `SESSION_DEAD` | 会话已关/渲染进程死亡 | `session abort` 后重开 |
| `SESSION_QUEUE_FULL` | 会话队列满（前一条 invoke 卡住） | 先 `session list` 确认，卡死则 abort；不要连环重试 |
| `REQUEST_TIMEOUT` | invoke 超时；代码**未中断**，晚到结果被丢弃 | 调大 `--timeout` 或拆分步骤；先查会话状态 |
| `SYNTAX_ERROR` | 脚本语法错误 | 用 `node --check` / `new Function` 自检；确认是 async 函数体 |
| `EXECUTION_ERROR` | 脚本抛异常 | 看 `error.message`；本 Skill 绝大多数异常已被脚本捕获成业务错误 |
| `FUNCTION_NOT_FOUND` / `EXTENSION_NOT_FOUND` | `--fn`/`--extUuid` 不对 | 本 Skill 只用默认 `run` + `eda`，不改这两个参数 |
| `INVALID_ARGS` | `--args` 不是 JSON 对象/参数非法 | 传 `{"k":v}`；Windows 下含空格的 JSON 要整体作为一个 argv（`--args "{\"a\":\"b c\"}"`），容易出错时用 `lceda-run.ps1 -ArgsJson` |
| `CODE_TOO_LARGE` | `--code` 超过命令行限制 | 改用 `--code-file` |
| `RESULT_TOO_LARGE` / `RESULT_NOT_SERIALIZABLE` | 返回值过大/含不可序列化对象 | 脚本里只返回纯 JSON；大列表要 slice |
| `UNKNOWN_COMMAND` / `UNKNOWN_FLAG` | 命令/参数拼错 | 以 `lceda-pro <cmd> --help` 为准 |
| `NEED_SESSION` | 该命令缺 `--session` | 先 `open` |

## 3. 业务层错误码（本 Skill 约定）

| code | 触发场景 | 建议动作 |
|---|---|---|
| `INVALID_ARGS` | 缺必填参数/类型不对 | 按 tools.json 补参数 |
| `NEED_CONFIRMATION` | `pcb_route` 非 dryRun 未传 `confirmed:true`，且未显式 `autoConfirm:true` / `profile.routing.autoConfirm:true` | 先跑 `pcb_route_plan`，确认手工 routes/vias 清单；`dryRun:true` 不需要确认，写回时才传 `confirmed:true` |
| `INVALID_SPEC` | `sch_from_spec` 的 spec 结构/字段错误、位号重复、引脚引用格式不对 | 按 `references/schematic-copy.md` 修正 components/nets |
| `MISSING_POSITION` | `layout=explicit` 但有些器件缺 x/y | 补坐标，或改用 `layout:"auto"`；`data.missing` 会列出缺坐标位号 |
| `PIN_CONFLICT` | 同一引脚被多个网络引用 | 检查 networks 是否重复/写错；一个引脚只能属于一个网络 |
| `UNKNOWN_COMPONENT` | 网络引用了 components 里不存在的位号 | 补 components 或改网络里的位号 |
| `SPEC_READ_FAILED` | `specFile` 不存在/无权限/不是合法 JSON | 检查绝对路径和外部交互权限；或把 spec 内联到 args.spec |
| `READBACK_FAILED` | Source 写入后回读不到器件/引脚 | 重试一次；确认客户端版本；必要时查看 warning 与 `data.rollback` |
| `NO_PROJECT` | session 里没有打开的工程 | `open --path` 或先 `create_project` |
| `NO_BOARD` / `NO_SCHEMATIC` / `NO_PCB` | 工程结构缺失 | 先 `create_project`；或检查 `doc api` 类名后的工程树 |
| `DEVICE_NOT_FOUND` | 库里搜不到器件 | 换关键字/立创 C 编号；确认系统库已就绪（冷启动 2s） |
| `PIN_NOT_FOUND` | 位号/引脚名不匹配 | 用 `lib_Symbol.getGeometry` 或 `sch_SourcePrimitiveComponent.get` 的 `pins[]` 看实际 `pinNumber/pinName`；`sch_SourcePin.getGeometry` 偶发挂起，慎用 |
| `INVALID_ROUTE` | 手工 routes 几何不合格：零长度/相邻重复点、非水平/垂直/45°段、默认不允许的 90° 转角、锐角/折回、缺少 points 或 net | 按 `value.message` 给出的 routes[i]/points[k] 修路径；用 0.25° 标称容差；默认不要 90°，用两段 45° 倒角 |
| `MANUAL_ROUTING_REQUIRED` | `pcb_route` 没有收到 routes/vias（旧自动布线入口已删除） | 先读 `pcb_route_plan.routeContext`，AI 自己设计路径，再传 `routes`/`vias`；不能靠重新调用恢复自动布线 |
| `UNKNOWN_NET` | 手工 route/via 的 net 不在当前 PCB 网络表中 | 用 `pcb_route_plan.netPlan[].net` 精确网络名；检查是否选错工程/未 sync |
| `INVALID_LAYER` | 手工 route 的 layer 不是启用铜层 | 用 `pcb_route_plan.board.activeCopper` 的层 ID（1 顶层、2 底层…） |
| `NOT_FOUND` | wire_schematic 找不到指定器件 | 检查位号、图页、是否已放器件 |
| `INVALID_PARAM` | 入参枚举非法（如 pcb_pour 的 action/fillMethod） | 按 tools.json 改为允许值 |
| `NO_COMPONENTS` | PCB 上没有器件 | 先 `sync_to_pcb` |
| `NO_MOVABLE_COMPONENTS` | 所有器件都被锁定/fixed/only/fixedPatterns 排除 | 调整 `fixed`/`only`/profile，或解锁器件 |
| `PLACEMENT_NOT_LEGAL` | `pcb_place` 非 dry-run 的布局结果仍有重叠/越界，**未写回**；或合法化失败 | 固定更少/更多关键器件、提高 `placement.legalizeMaxIterations`，或先跑 `dryRun:true` 调 `fixed`；不要把带重叠的位置当完成 |
| `ROUTE_QUALITY_REJECTED` | `pcb_route` 开启 `strictQuality:true` 时检出 `padExit`/`stairStep`/`detour`/`bottomJumper`/`viaBudget`/`slotCrossing`/`crosstalk3W` 等美学或高速回流缺陷，**未落线** | 阅读 `data.quality.issues`，修正斜撕焊盘、阶梯乱拐、2 层底层长线割地、晶振打孔或高速跨底层跳线槽后再提交 |
| `NO_BOARD_OUTLINE` | `pcb_pour` / `pcb_stitch` 找不到 11 层板框且无器件包围盒兜底（`pcb_route` 手工落线不检查板框） | 最终铺铜/板边验收前在 11 号层画闭合板框；`pcb_place` 的 200mil 包围盒兜底不能代替交付板框 |
| `POUR_DISABLED` | `profile.pour.enabled=false` | 确认是否要铺铜；要铺就打开该开关 |
| `CREATE_FAILED` | 创建 API 返回 undefined | 查重名/在线登录态/权限 |
| `OPEN_DOC_FAILED` | openDocument/activateDocument 失败 | 文档 UUID 是否属于当前工程；重试一次 |
| `CANVAS_API_UNAVAILABLE` | 报「没有相关订阅 / 扩展 API 不可用」 | **画布编辑器模块未加载**：在线模式+网络不可达时必然出现；让用户切离线/半离线并重启客户端（GUI-only） |
| `API_UNAVAILABLE` | `pcb_diffpair` 发现当前客户端没有 `pcb_Drc.getAllDifferentialPairs` 或 `createDifferentialPair`；或其它新 API 不可用 | 升级到支持差分对定义的客户端；或在 EDA 里手动定义。不要假装已创建 |
| `IMPORT_FAILED` | `importChanges` 返回 false | PCB 是否激活、force 是否 true、原理图是否有变更 |
| `EXPORT_FAILED` | Gerber/BOM 返回空或抛错 | PCB/原理图是否激活；外部交互权限 |
| `SAVE_FAILED` | `saveFileToFileSystem` 返回 false | 父目录是否存在/可写、外部交互权限是否开启 |
| `SOURCE_ERROR` | Source API 返回 `{ok:false,error:{code,message}}` | 透传 `error.message`；常见 `PARAM_INVALID/PARAM_CONFLICT/PARAM_REQUIRED/NOT_FOUND` |
| `EXECUTION_ERROR` | 未分类异常 | 读 message/stack；必要时截图会话状态 |

运行器 `lceda-run.ps1` 还可能在 CLI 层返回：`INVALID_ARGS`（ArgsJson 非法）、`PROFILE_NOT_FOUND`（-ProfileFile 路径不存在）、`PROFILE_INVALID`（profile JSON 非法或不是对象）。这些不来自 `invoke` 脚本。

## 4. 停手与重试策略

- **不要盲目重试**：`openDocument` 在在线+断网时是「永久挂起」，重试只会堆积窗口。先判环境（`mode query` / 网络可达性）。
- `waitForPersistReady` 的 `PERSIST_TIMEOUT` 可加大 `timeoutMs` 重试；`PERSIST_FAILED` 是真故障，重试无效。
- DRC 的 `INCOMPLETE_RESULT` **不得当作通过**：返回 `complete:false`，交人工复核。
- 导出后必须核验文件存在（脚本已做 `existsPathInFileSystem`）；`save` 返回 true ≠ 磁盘已更新。
- `sch_from_spec` 的 `value.ok:true` 但 `data.verification.netlist.ok:false` 视为**核对失败**，先修 spec/连线，不要继续 `sync_to_pcb`。
- 任何失败都带着 `project` 快照回报，并明确「未修改 / 已部分修改（哪些 ID 已创建）」。
