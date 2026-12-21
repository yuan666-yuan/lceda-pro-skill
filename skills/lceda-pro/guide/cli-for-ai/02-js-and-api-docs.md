# EasyEDA Pro CLI 指南：执行 JS 脚本与查询 API 文档（§6–§7）

## 6. Executing JavaScript

`invoke` runs a piece of JavaScript inside a given session. It is the core capability of the CLI: through it, the whole extension API is reachable.

### 6.1 Minimal Call

```shell
easyeda-pro invoke --session <SESSION_ID> --code "return 1 + 1"
```

```json
{
	"ok": true,
	"value": 2,
	"logs": [],
	"durationMs": 4
}
```

### 6.2 Use Code Files

Long code is hard to maintain when written inline. Save it as a `.js` file and pass it in:

```shell
cat > probe.js <<'EOF'
const out = {};
out.client = eda.sys_Environment.isClient();
out.version = eda.sys_Environment.getEditorCurrentVersion();
out.projectCount = (await eda.dmt_Project.getAllProjectsUuid()).length;
return out;
EOF

easyeda-pro invoke --session $S --code-file probe.js
```

> Current CLI: prefer `--code-file probe.js` (or `--code-file -` to read stdin) for file-based
> sources. `--code` is limited by the OS command-line length (~32 KB on Windows); an oversized
> value fails at spawn with `ENAMETOOLONG` and no JSON envelope.

### 6.3 Essential Options

| Option | Description |
| --- | --- |
| `--timeout <ms>` | Timeout of a single invocation in ms: integer `1-86400000`, default `60000`. On expiry the CLI stops waiting but the code is **not** interrupted and its late result is discarded. Raise it for batch operations |
| `--code-file <path>` | Read the source from a file (`-` = stdin). Use it for large/generated sources: the OS command-line limit (~32 KB on Windows) is enforced before the CLI starts and an oversized `--code` fails at spawn with `ENAMETOOLONG` and no JSON envelope |

### 6.4 Passing Arguments

`--args` passes JSON into the code, which reads it through `__CLI__.args`:

```shell
easyeda-pro invoke --session $S \
  --args '{"designator":"R1","x":1000,"y":800}' \
  --code 'const a = __CLI__.args; return a.designator + "@" + a.x + "," + a.y;'
```

```json
{
	"ok": true,
	"value": "R1@1000,800",
	"logs": [],
	"durationMs": 6
}
```

### 6.5 Code Contract

The supplied code is treated as an async function body, so:

- Use `return` to produce a result; the value is serialized to JSON and sent back.
- `await` may be used directly.
- Prefer forward slashes in paths (`C:/Users/...`), to avoid escaping problems when passing through different shells.

```javascript
// Recommended path style
const DIR = 'C:/Users/username/Documents/EasyEDA-Pro/projects/MyBoard/';
```

### 6.6 Retrieving Files

Some export APIs return `File` or `Blob` objects, for example screenshots, BOMs, STEP files, and netlists. To send such content back through JSON, convert it to a Base64 string first:

```javascript
function toB64(b) {
	return new Promise((res) => {
		const fr = new FileReader();
		fr.onload = () => res(String(fr.result).split(',')[1] || '');
		fr.readAsDataURL(b);
	});
}
```

The example below gets a schematic PNG file and converts it to Base64:

```javascript
const f = await eda.sch_ManufactureData.getPngFile('MySchematic', { width: 1400 });
return { name: f.name, size: f.size, b64: await toB64(f) };
```

### 6.7 Writing Files

A simpler approach is to write files straight into the project directory with the `SYS_FileSystem` APIs:

```javascript
const f = await eda.pcb_ManufactureData.get3DFile('MyBoard', 'step', ['Component Model'], 'Outfit', true);
await eda.sys_FileSystem.saveFileToFileSystem(
	'C:/Users/username/Documents/EasyEDA-Pro/projects/MyBoard/MyBoard.step',
	f,
	undefined
);
// Parameters: uri, fileData, fileName.
// There is no `force` argument; check the returned boolean and, when overwrite
// behavior matters, delete the existing file first with deleteFileInFileSystem.
```

Frequently used file-system APIs:

| API | Description |
| --- | --- |
| `saveFileToFileSystem(uri, fileData, fileName?)` | Writes a file. If `uri` ends with `/` it is treated as a directory and `fileName` decides the final name; otherwise `uri` is a complete file name and `fileName` is ignored. Returns a boolean; there is no `force` parameter |
| `readFileFromFileSystem(uri)` | Reads a file, returning a `File` object |
| `listFilesOfFileSystem(folderPath, recursive?)` | Lists a directory |
| `deleteFileInFileSystem(uri, force?)` | Deletes a file |
| `getProjectsPaths()` / `getEdaPath()` / `getLibrariesPaths()` | Returns the various root directories |


## 7. Querying API Documentation

The extension API has several hundred classes. Its documentation is organized by progressive disclosure: list the classes first, then the methods of one class, then the full signature of a single method.

### 7.1 List All Classes

```shell
easyeda-pro doc api
```

The command returns `value.types`, an array of `{ name, comment, visibility }` covering
classes, interfaces, enums and types. Class names are grouped by domain prefix:

| Prefix | Domain |
| --- | --- |
| `DMT_` | Document tree / project / board / schematic / PCB / editor control |
| `SCH_` | Schematic primitives (Component / Wire / Pin / Text / Drc / Netlist / ManufactureData) |
| `PCB_` | PCB primitives (Component / Pad / Line / Via / Polyline / Pour / Drc / ManufactureData / Layer / Net) |
| `LIB_` | Device library (Device / Symbol / Footprint / Classification) |
| `SYS_` | System (FileSystem / Dialog / Window / Setting / Environment / MessageBus) |
| `E*_` | Enumerations |

### 7.2 List the Methods of a Class

```shell
easyeda-pro doc api --class-name DMT_Project
```

```json
{
	"ok": true,
	"value": {
		"title": "Document tree / Project management class",
		"methods": [
			{ "name": "createProject", "comment": "Create Project" },
			{ "name": "openProject", "comment": "Open project" },
			{ "name": "getCurrentProjectInfo", "comment": "Get detailed properties of Current project" }
		],
		"callPath": "dmt_Project"
	}
}
```

The `callPath` field is the property name of the class on the `eda` object, so methods of `DMT_Project` are called as `eda.dmt_Project.createProject(...)`.

### 7.3 Read the Full Signature of a Method

```shell
easyeda-pro doc api --class-name DMT_Project --method-name createProject
```

```json
{
	"ok": true,
	"value": {
		"title": "Create Project",
		"params": [
			{ "name": "projectFriendlyName", "type": "string", "description": "Project friendly name", "required": true },
			{ "name": "projectName", "type": "string", "description": "Project name; must be unique; letters a-z, digits and hyphens only; auto-generated when omitted", "required": false },
			{ "name": "teamUuid", "type": "string", "description": "Team UUID; omitted means personal project" },
			{ "name": "folderUuid", "type": "string", "description": "Folder UUID; omitted means the root folder" },
			{ "name": "description", "type": "string", "description": "Project description" },
			{ "name": "collaborationMode", "type": "EDMT_ProjectCollaborationMode", "description": "Collaboration mode" },
			{ "name": "fileFormat", "type": "EDMT_ProjectFileFormat", "description": "Project file format, EPRJ3 by default; only effective in the client's semi-offline / fully-offline mode" }
		],
		"returns": { "type": "string | undefined", "description": "Project UUID, if it is undefined creation fails" },
		"isAsync": true,
		"example": "...(a directly runnable example)..."
	}
}
```

Many methods ship with a directly runnable example, but not all. Check the returned JSON for
an `example` before relying on one; when it is absent, derive the call from the parameter types
instead.

### 7.4 Inspect an Enumeration

```shell
easyeda-pro doc api --class-name EPCB_LayerId
```

```json
{
	"ok": true,
	"value": {
		"name": "EPCB_LayerId",
		"comment": "Layer ID",
		"values": [
			{ "name": "TOP", "value": 1, "description": "Top layer" },
			{ "name": "BOARD_OUTLINE", "value": 11, "description": "Board Outline layer" }
		]
	}
}
```

### 7.5 Query the Design File Format

The design file format reference is queried through the `doc format` subcommand. See section 9.4 for usage.

```shell
easyeda-pro doc format
```

```shell
easyeda-pro doc format --class-name TMSchComponent
```

