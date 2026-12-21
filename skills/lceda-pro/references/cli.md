# 官方 lceda-pro CLI 参考（本机 v4.1.128 实测）

> 权威来源：`lceda-pro --help`、`lceda-pro <cmd> --help`、`lceda-pro doc --help`。本文是 2026-12-14 在本机客户端上核对后的摘要；版本升级后以 `--help` 为准。

## 命令树（实测存在）

| 命令 | 作用 | 关键参数 / 返回 |
|---|---|---|
| `doctor` | 探测本地桥接端点与身份 | 无参数；`value: {endpoint, connected, bridgeVersion, versionMatch, resultChannel}` |
| `open` | 打开工程 / 空编辑器，创建 session | `--path <eprj/.eprj2/.eprj3/.elib>`（省略=空编辑器）、`--headless`（隐藏渲染）；`value: {sessionId, renderId, path, headless}` |
| `session list` | 列出会话 | `value: [{sessionId, renderId, status, headless, origin(cli/user), path, title}]` |
| `session close` | 关闭会话 | `--session <id>`、`--destroy`（连窗口一起关；批处理必须加） |
| `session abort` | 强杀会话 | `--session <id>`；会丢未保存内容，仅卡死时用 |
| `invoke` | 在 session 内执行 JS | `--session <id>`、`--code <js>` 或 `--code-file <file|->`、`--args <json对象>`、`--timeout <ms>`、`--fn`（默认 run）、`--extUuid`（默认 eda） |
| `functions` | 列出扩展 | `--session <id>` |
| `mode query` / `mode switch` | 运行模式 | `query` 返回 `{mode: OFFLINE|HALF_OFFLINE|ONLINE}`；`switch --target offline|half_offline`（在线模式固定不可切） |
| `activate` / `stop` | 激活/停止服务 | — |
| `doc api` | 查 eda.* 类/方法 | `--class-name`、`--method-name`、`--search`（search 不能与 class/method 同用） |
| `doc external` | 查 extension 注入 API | 需 session |
| `doc format` | 查 eprj3 文件格式类型 | `--class-name`、`--search` |
| `format validate` | 校验 eprj3 源文件 | `--file`、`--lenient`、`--no-schema`、`--max-problems` |

全局：`--help/-h`、`--search <kw>`、`--mcp stdio|http`、`--userData <dir>`。

## invoke 的语义（非常重要）

- `--code` / `--code-file` 的内容是 **async 函数体**：可以直接 `await`、`return`，参数从 `__CLI__.args` 读取。
- 官方定义：`ok:true` 只代表**代码跑完**，不代表业务成功；业务成败必须由脚本自己判断并体现在返回值里。
- `--args` 必须是 JSON 对象（数组会被 MCP 层拒绝）；省略时 `__CLI__.args` 为 `undefined`。
- 超时：默认 60s，最大 24h；超时返回 `REQUEST_TIMEOUT`，**代码不会被中断**，晚到的结果被丢弃。
- 源码大小：`--code` 走命令行，Windows 上限约 32KB；大脚本必须用 `--code-file`。
- 返回信封：
  ```json
  {"ok":true,"value":<脚本返回值>,"logs":[],"durationMs":12}
  {"ok":false,"error":{"code":"EXECUTION_ERROR","message":"...","cause":{...}}}
  ```

## 实测命令与返回（2026-12-14，v4.1.128）

```text
$ lceda-pro doctor
{"ok":true,"value":{"endpoint":"JLCEDAPro4357d330","connected":true,"bridgeVersion":"4.1.128.eafc08c8","versionMatch":true,"resultChannel":true},"logs":[],"durationMs":157}

$ lceda-pro mode query
{"ok":true,"value":{"mode":"ONLINE"},"logs":[],"durationMs":1}

$ lceda-pro open --headless
{"ok":true,"value":{"sessionId":"bcfc1487-baef-4cbf-aa9c-66b64861615e","renderId":3,"path":"","headless":true},"logs":[],"durationMs":659}

$ lceda-pro invoke --session <sid> --code "return {ok:true,echo:1}" --timeout 30000
{"ok":true,"value":{"ok":true,"echo":1},"logs":[],"durationMs":3}
```

## Windows 注意事项

- `lceda-pro.exe` 是 GUI 子进程应用：从 PowerShell/脚本启动时命令行会立刻返回，**stdout 异步写出**。要拿返回必须重定向到文件并轮询（本 Skill 的 `lceda-run.ps1` 已处理）。
- 路径统一用正斜杠 `/`，避免 Windows 反斜杠被 shell/JSON 双重转义。
- 超时后先 `session list` 看会话是否还活着；卡死用 `session abort`。
- 在线（ONLINE）模式下的桌面客户端仍能建 session，但画布编辑器模块是从 `pro.lceda.cn` 在线拉取的；网络被拦截（如 CloudWAF 418）时 `openDocument` 会永久挂起。此时只有 Source API 可用。

## 2026-12-15 补充：引号、profile、会话清理

- **`--args` 含空格时**：裸 `--args {"a":"b c"}` 会被 Windows argv 拆开，结果收到截断的 JSON（业务码 `INVALID_ARGS`）。要让整个 JSON 成为一个参数，例如 `--args "{\"a\":\"b c\"}"`；更稳的做法是用 `lceda-run.ps1 -ArgsJson '<json>'`（运行器内部用 `ConvertTo-WinArg` 逐参数转义，已实测空格/中文/regex 反斜杠均保留）。
- **`--code` 内联**：含中文/引号的代码容易在命令行解析阶段破坏 JSON 包（报 `code must call eda.*` 之类），统一用 `--code-file`，不要为省事内联。
- **`session close --destroy`**：会话会留在 `session list` 中（status=closed）；要彻底移除，再调用 `session abort --session <id>`。
- **profile 注入**：`lceda-run.ps1` 默认把 `rules/design-profile.json` 深合并进 `pcb_place/pcb_route/pcb_pour/pcb_review/sch_from_spec` 的 `args.profile`；`-ProfileFile` 换档，`-NoProfile` 关闭；`ArgsJson` 里的 `profile` 按叶子覆盖。`pcb_inspect` 不注入。
- **运行器比直接 invoke 多出的错误**：`INVALID_ARGS`（ArgsJson 非法）、`PROFILE_NOT_FOUND`、`PROFILE_INVALID`；这些是运行器本地校验，不会进入会话。
