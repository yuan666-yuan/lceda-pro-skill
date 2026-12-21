# EasyEDA Pro CLI 指南：硬约束、准备、CLI 命令参考（§1–§5）

## When to Use

Read this document and follow its workflow when the user request matches one of the following intents:

- "Drive EasyEDA Pro from the command line / with a script"
- "Draw a schematic or PCB automatically through the API"
- "Generate an EasyEDA Pro project file (`.eprj3`) directly"
- "Export a netlist, BOM, Gerber, STEP, or screenshot from an EasyEDA Pro project"
- Any other request that requires operating the EasyEDA Pro editor programmatically

> **Recommended setup: semi-offline mode with a local project.** Run the desktop client in semi-offline mode and create a local `.eprj3` project, then operate that project through the CLI and its APIs. Do not have the AI read or write the `.eprj3` files directly: the editor keeps them in two-way sync, so concurrent disk edits can race the editor and corrupt the project.


## 1. Hard Facts and Constraints

| Constraint | Description |
| --- | --- |
| Product | EasyEDA Pro desktop client. The browser / online edition does **not** support the desktop CLI session features described here |
| Executable | Everything is provided by the client executable. The same binary starts the GUI and serves the CLI |
| Editor runtime | Commands that act on an editor window talk to it through the desktop runtime. Only one endpoint is active at a time. `--help`, `doctor`, `doc api`, `doc format` and `format validate` work without a running editor |
| Session | One editor window equals one session. `open` creates a session and returns its session ID; all later commands need that ID |
| Programmatic backend | The running editor is treated as a programmable backend. Anything you can do with the GUI can generally be done from a script |
| Design format | `.eprj3` is a folder-based project format with two-way sync: editor saves land on disk immediately, and disk edits are re-read by the editor |
| Response envelope | **Every** command returns the same JSON envelope. Only the top-level `ok` field must be checked |
| Version reference | This document is based on the Windows client. The CLI help header prints the exact version |

### 1.1 Capabilities

- Open or create projects, and manage multiple editor windows (sessions).
- Execute JavaScript inside the editor, which gives access to the entire [extension API](https://prodocs.easyeda.com/en/api/reference/pro-api.html).
- Query the extension API reference and the design file format reference.
- Return results as uniform JSON, so scripts and AI agents can parse them.
- Run as an [MCP](https://modelcontextprotocol.io/) server, so it can be used directly as a tool by an AI Agent.

### 1.2 Concepts

| Concept | Description |
| --- | --- |
| Session | One editor window. Created by `open`, which returns the session ID |
| Invocation | A piece of JavaScript executed inside a given session through `invoke` |
| Editor runtime | The local service provided by the client process. The client executable communicates with the editor through it |

### 1.3 Source APIs (Preferred for Building Designs)

Use the **Source** API (`SCH_SourceDocument`, `SCH_SourcePrimitiveComponent`, ...) to build and
edit designs. It is fast, does not render the canvas on every write, gives exact geometry control,
and does not merge or snap wire endpoints, so endpoints must match exactly.

**Public schematic Source classes.** There
is no implicit "current page" in the Source layer: document-level methods take an identity
object carrying `projectId`, `schematicName` and `pageName`, while `waitForPersistReady` takes
just `projectId`:

| Class | `callPath` | Methods |
| --- | --- | --- |
| `SCH_SourcePrimitiveComponent` | `sch_SourcePrimitiveComponent` | `add` `addNetFlag` `update` `updateAttribute` `replace` `remove` `removeNetFlag` `get` |
| `SCH_SourcePrimitiveWire` | `sch_SourcePrimitiveWire` | `add` `remove` `removePinWires` |
| `SCH_SourcePrimitiveAttribute` | `sch_SourcePrimitiveAttribute` | `addNetLabel` `updateNetLabel` `removeNetLabel` |
| `SCH_SourcePin` | `sch_SourcePin` | `getGeometry` `setNoConnect` |
| `SCH_SourceDocument` | `sch_SourceDocument` | `getPersistState` `waitForPersistReady` `getFunctionGroups` `transformFunctionGroup` `removeFunctionGroup` |
| Primitive helpers | `sch_SourcePrimitiveArc` / `...Circle` / `...Polygon` / `...Rectangle` / `...Text` | Add / remove primitives (verify signatures with `doc api`) |

`SCH_SourcePin.getGeometry()` returns `side`, `length`, `direction` and `bodyBBox` for every
pin, which is what you need to route wires correctly. Read pin geometry with this API;
never compute pin coordinates yourself.

**Async semantics.** `ok:true` from a Source `add` / `update` means only that the change was
written to the Source data. Netlist, DRC and region queries refresh **asynchronously**,
typically in about one second. For immediate verification use the Source `get` /
`getGeometry` methods; otherwise wait about one second and retry. A stale snapshot taken
right after a write is not a failed write.

**Wait APIs: four different barriers, do not conflate them.**

| API | What it waits for | When to use |
| --- | --- | --- |
| `SCH_SourceDocument.waitForPersistReady({ projectId, docIds?, timeoutMs? })` | Source data flushed to disk for a folder project: `pendingDocs` empty and `pendingManifest` false | After Source writes, before reading `.esch2` / `.epcb2` from disk, closing a project, or handing files to another process. `timeoutMs` defaults to `30000`, max `120000` (invalid values fall back to `30000`). `PERSIST_TIMEOUT` is retryable (raise `timeoutMs` up to the cap); `PERSIST_FAILED` is a real failure; `INTERNAL_ERROR` is a kernel error; cloud / non-folder projects return `{ notApplicable: true }`, which is success. `getPersistState({ projectId })` is the non-blocking snapshot |
| `SCH_Document.waitForAllDocsConsistent()` | Canvas / topology rebuild after schematic edits | Before DRC, netlist, region or rendered-image queries that read the rebuilt canvas |
| `DMT_Project.waitForReady()` | Project tree populated | After `createProject()` / `openProject()`, before reading the tree back with `getCurrentProjectInfo()` |
| `DMT_EditorControl.waitForDocumentReady(tabId)` | A document / tab finished opening | After `openDocument()`, before interacting with that tab |

Disk flush and canvas rebuild are independent chains; choose the barrier for the side your
next operation depends on, and do not use a fixed sleep as a substitute.

**PCB and DMT Source classes have no callable signatures in `doc api`** (marked @alpha or
absent from the help namespace). Verify them with the installed client before use; never copy a
signature from a document. Use the schematic Source classes above.


## 2. Rules and Verification Checkpoints

Follow these rules when acting on the user's behalf:

1. **Use `invoke` for all editor scripting.** The CLI opens all permissions by default, so scripted code can read and write local files and access system interfaces without any extra flags. Mind the ~32 KB OS command-line limit and use `--code-file` for large sources.
2. **Use forward slashes in paths** (`C:/Users/...`). Backslashes are easily mangled when passed through shells and JSON.
3. **Only write inside the project directories.** Confirm the target is inside `APP_PROJECT_DIR` before writing.
4. **Never compute pin coordinates yourself.** Read them back with `SCH_SourcePin.getGeometry()`

5. **Batch large component sets.** Invoke in batches of 20 to 25 components so the timeout budget stays comfortable.
6. **Wait for the editor to settle.** Prefer readiness barriers over fixed sleeps, and use the right one: `SCH_SourceDocument.waitForPersistReady({ projectId })` for disk flush, `SCH_Document.waitForAllDocsConsistent()` for the canvas rebuild before DRC / netlist / rendering, `DMT_Project.waitForReady()` for the project tree, and `DMT_EditorControl.waitForDocumentReady(tabId)` for a tab (section 1.3).
7. **Verify every key command.** Check `ok` in the response, and check that artifacts exist on disk, before moving on or reporting completion.
8. **Keep evidence.** Persist the returned JSON of each step to disk.
9. **Close sessions.** Run `session close --destroy` when a session created by the CLI is no longer needed, so windows do not pile up. Never close or abort a session the user opened unless they ask for it: closing destroys its window and may discard unsaved edits.
10. **Discover, do not guess.** Read `--help` before running a command, and `doc api` / `doc format` before writing API or design-file code. The installed client is the only authority; older examples and online pages may lag.
11. **Announce long operations** to the user before running them.


## 3. Information to Confirm with the User

Before executing, confirm the following with the user:

1. Target project directory (or the project to open).
2. What to build or export (schematic, PCB, netlist, BOM, Gerber, STEP, screenshot, ...).
3. Whether an existing project should be modified, or a new project created.
4. Values that require user decisions (project friendly name, project name, description, and similar) -- do not invent them.

Also remind the user that GUI-only steps (for example, importing an `.eext` extension) can only be performed by the user, and that the online edition is not supported.


## 4. Environment Preparation

### 4.1 Locate the Executable

The command-line client is built into the EasyEDA Pro desktop client and does not need a separate installation. Download and install the client from the [download page](https://easyeda.com/page/download).


The executable is `easyeda-pro` (the domestic edition is named `lceda-pro`). All examples
below use `easyeda-pro`.

After installation, the executable is usually located at (Windows x64 shown here):

```
C:/Program Files/easyeda-pro/easyeda-pro.exe
```

The installer adds that directory to the system `PATH`, so the executable normally works directly in a terminal. If the command is not found, either add the installation directory to `PATH`, or use the full path to the executable.

Specific versions are available from the [client release history](https://prodocs.easyeda.com/en/faq/client-version/) page.

Verify the executable before anything else. The first line of the help output is the product name and version:

```shell
easyeda-pro --help
```

> If the executable is missing entirely, stop and ask the user to install the EasyEDA Pro desktop client. Do not attempt to download or install it yourself.

### 4.2 Verify the Runtime Environment

```shell
easyeda-pro doctor
```

```json
{
	"ok": true,
	"value": {
		"endpoint": "EasyEDAProf126dbc1",
		"connected": false,
		"bridgeVersion": null,
		"versionMatch": null,
		"resultChannel": null
	},
	"logs": [],
	"durationMs": 207
}
```

- `connected: false` means no editor is running. Open an editor window and the field becomes `true`.
- If the endpoint never becomes connected, tell the user to launch EasyEDA Pro manually, then retry.

The same environment can be inspected from inside a script:

```javascript
return {
	isClient: eda.sys_Environment.isClient(),
	isHalfOfflineMode: eda.sys_Environment.isHalfOfflineMode(),
	version: eda.sys_Environment.getEditorCurrentVersion()
};
```

- `SYS_Environment.isClient()` determines whether the current environment is the desktop client.
- `SYS_Environment.isHalfOfflineMode()` determines whether the client runs in semi-offline mode.
- `SYS_Environment.getEditorCurrentVersion()` returns the current editor version.

### 4.3 Project Storage Directory

In semi-offline / fully-offline mode the overseas client's data directory is:

```
%USERPROFILE%\Documents\EasyEDA-Pro
```

Confirm the actual directory from the installed client's `config.json` rather than assuming
this path.

The `config.json` file in that directory records path configuration. `APP_PROJECT_DIR` holds the project directory list:

```json
{
  "APP_PROJECT_DIR": [
    "C:\\Users\\username\\Documents\\EasyEDA-Pro\\projects",
    "C:\\Users\\username\\Documents\\EasyEDA-Pro\\example-projects"
  ]
}
```

The `SYS_FileSystem` APIs are constrained by the client's path whitelist, which is based on these roots and their subdirectories; `SYS_FileSystem.getProjectsPaths()` returns the same list from inside a script. Windows opened by `open` carry a session id that can bypass the whitelist for CLI-driven invocations. Writing exported artifacts into `projects\<project name>\` remains the path of least resistance.

### 4.4 Response Envelope

All commands return the same JSON structure:

```json
{
	"ok": true,
	"value": {},
	"logs": [],
	"durationMs": 12
}
```

On failure:

```json
{
	"ok": false,
	"error": {
		"code": "EXECUTION_ERROR",
		"message": "..."
	}
}
```

Normally only the outermost `ok` field needs to be checked when processing the result.
Two exceptions: for `invoke`, `ok:true` means the code ran, not that the business
operation succeeded (inspect `value`); for `format validate`, `ok:true` can coexist with
`value.ok:false` when validation errors were found (inspect `value.summary` / `value.problems`).


## 5. Command Reference

### 5.1 Viewing Help

```shell
easyeda-pro --help
```

```
EasyEDA Pro 4.1.x.abcdef01

Usage:
  easyeda-pro <command> [options]
  easyeda-pro [global flags]

Commands:
  activate          Bring the server window up and focus it (--new-window <boolean>)
  open              Open a project and return its session id; .eprj3 folder projects
                    stay in two-way sync; without --path open a bare editor
                    (--headless for a hidden render)
  stop              Gracefully stop the server
  doctor            Probe the endpoint and report its identity

  session/          Manage sessions (every editor window has one: CLI- or user-opened)
    list            List sessions (origin cli/user, project path, window title)
    close           Close any session; --destroy also closes the window
    abort           Force-kill a session (last resort; unsaved edits are lost)

  mode/             Manage the run mode
    switch          Switch offline <-> half_offline (global, immediate, persisted)
    query           Report the current mode (offline / half_offline / online)

  invoke            Invoke a registered function by name
                    (source runs on the editor command space)
  functions         List extensions known to the session (--session <id>)

  doc/              Query the editor API reference (eda / external / format)
    api             Query the eda namespace progressively (surface / class / method),
                    or find classes/methods by keyword with --search
    external        Query the external namespace (extension-injected; needs a session)
    format          Query the design-format reference progressively, or --search

  format/           Format-data utilities
    validate        Validate a complete eprj3 source file (structure, JSON, headers,
                    required fields, cross-atom references and grouping)

Global flags:
  --help              Show help for any command:  easyeda-pro <command> --help
  --search <query>    Fuzzy-search commands when unsure of the name
  --mcp stdio|http    Start MCP server (details: easyeda-pro --mcp --help)
```

### 5.2 Search the API

Search API classes, methods and design-format types by keyword:

```shell
easyeda-pro doc api --search createBoard
easyeda-pro doc format --search stroke
```

`doc api --search` returns `{ name, comment, visibility, matchedMethods }`, so a query such as
`createBoard` resolves to `DMT_Board` with `matchedMethods: ["createBoard"]`. Use English
keywords, then open the exact class / type with `--class-name` and `--method-name`.
### 5.3 Subcommand Help

Every command documents its own usage through `--help`:

```shell
easyeda-pro open --help
```

```
open

Open a project and return its session id; .eprj3 folder projects stay in two-way sync with the editor (disk edits reload automatically, editor saves land on disk automatically); without --path open a bare editor (visible window; --headless for a hidden render)

Usage:
  easyeda-pro open [--path <value>] [--headless <boolean>]

Options:
  --path       Project file path (.eprj/.eprj2/.eprj3/.elib); omit to open a bare editor with no project
  --headless   Open without a visible window (hidden render); default opens a GUI window (default: false)
```

```shell
easyeda-pro invoke --help
```

```
invoke

Invoke a registered function by name (source runs on the editor command space). ok:true means the code ran, not that the operation succeeded

Usage:
  easyeda-pro invoke --session <value> [--code <value>] [--fn <value>] [--args <value>]
                     [--timeout <value>] [--code-file <value>]

Options:
  --session    Session id (string, or positive integer)
  --code       Source snippet (async function body), reads args via __CLI__.args; an OS command-line
               limit (~32 KB on Windows) is enforced before the CLI starts; use --code-file for large sources
  --fn         Function name (default: run)
  --args       Call arguments as a JSON object (e.g. '{"a":1}'), exposed as __CLI__.args; non-object values are rejected
  --timeout    Invocation budget in ms (integer, 1-86400000; default 60000). On expiry the code is NOT interrupted and its late result is discarded
  --code-file  Read source from a file instead of --code (use '-' for stdin)
```

The remaining subcommands work the same way, for example `easyeda-pro session list --help`, `easyeda-pro mode switch --help`, `easyeda-pro format validate --help`, `easyeda-pro doc api --help`, or `easyeda-pro --mcp --help`.

### 5.4 Managing Sessions

`open` opens a new editor window and returns its session ID:

```shell
easyeda-pro open
```

```json
{
	"ok": true,
	"value": {
		"sessionId": "9aca2242-79bb-4e2b-9d03-754316927f96",
		"renderId": 1,
		"path": "",
		"headless": false
	},
	"logs": [],
	"durationMs": 1381
}
```

A project path can be supplied, and `--headless` opens the window hidden:

```shell
# Open a specific project (.eprj3 folder projects sync in both directions automatically)
easyeda-pro open --path "C:\Users\username\Documents\EasyEDA-Pro\projects\MyBoard\MyBoard.eprj3"
```

```shell
# Hidden window (no GUI rendering)
easyeda-pro open --headless true
```

Opening a project does not open its pages. Before operating document-layer primitives or starting
autorouting, open the target schematic page or PCB with `DMT_EditorControl.openDocument()` and wait
for `waitForDocumentReady()`; the document-layer APIs act on the open document.

List existing sessions:

```shell
easyeda-pro session list
```

```json
{
	"ok": true,
	"value": [
		{
			"sessionId": "9aca...",
			"renderId": 1,
			"status": "alive",
			"headless": false,
			"origin": "cli",
			"path": null,
			"title": "EasyEDA Pro - V4.1.x"
		},
		{
			"sessionId": "3c66...",
			"renderId": 4,
			"status": "alive",
			"headless": false,
			"origin": "cli",
			"path": "C:\\...\\FMT_Test\\FMT_Test.eprj3",
			"title": "FMT_Test | EasyEDA Pro"
		}
	]
}
```

Close any session. `--destroy` controls whether the window is also closed:

```shell
easyeda-pro session close --session 9aca2242-79bb-4e2b-9d03-754316927f96 --destroy
```

> For a CLI-opened **visible** window, `session close` ends the session but leaves
> the window open and usable unless `--destroy` is passed; windows the user opened are destroyed
> by default. In scripts and any `open` loop, always pass `--destroy` so windows do not pile up.
> `session abort --session <id>` is the last resort for a stuck session: it force-kills the window,
> discards unsaved edits, and also removes user-opened windows from the list.

### 5.5 Running as an MCP Server

The CLI can run as an MCP server and be used directly as a tool by an AI Agent:

```shell
# Local client (Claude Code / Cursor, etc.)
easyeda-pro --mcp stdio
```

```shell
# Remote / browser-based agent
easyeda-pro --mcp http --port 3030 --token <token> --host 127.0.0.1 --cors <origin>
```

| Option | Description |
| --- | --- |
| `--host <addr>` | Bind address, default `127.0.0.1` |
| `--port <port>` | Listen port, default `3030` |
| `--token <token>` | Bearer token required on every request |
| `--cors <origin>` | Allowed CORS origin |

To expose `--mcp http` beyond localhost, bind an explicit `--host` and set `--token`; an open port without a token exposes the editor to every client that can reach it.

