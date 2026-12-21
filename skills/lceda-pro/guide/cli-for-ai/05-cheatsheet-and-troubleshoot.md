# EasyEDA Pro CLI 指南：速查表、完整脚本示例与排错（§11–§13）

## 11. Cheat Sheet

### 11.1 Commands

| Purpose | Command |
| --- | --- |
| Overview | `easyeda-pro --help` |
| Fuzzy-search commands | `easyeda-pro --search <keyword>` |
| Usage of a command | `easyeda-pro <command> --help` |
| Probe the endpoint | `easyeda-pro doctor` |
| Open a window | `easyeda-pro open [--path <project>] [--headless <bool>]` |
| List sessions | `easyeda-pro session list` |
| Close a session | `easyeda-pro session close --session <id> --destroy` |
| Force-kill a stuck session | `easyeda-pro session abort --session <id>` |
| List extensions in a session | `easyeda-pro functions --session <id>` |
| Query / switch run mode | `easyeda-pro mode query` / `easyeda-pro mode switch --target half_offline\|offline` |
| List classes | `easyeda-pro doc api` |
| Find classes/methods by keyword | `easyeda-pro doc api --search <keyword>` |
| List methods | `easyeda-pro doc api --class-name <class>` |
| Read a method | `easyeda-pro doc api --class-name <class> --method-name <method>` |
| Inspect an enum | `easyeda-pro doc api --class-name <EEnum>` |
| Query external API | `easyeda-pro doc external --session <id> [--class-name <group>]` |
| Inspect a format | `easyeda-pro doc format [--class-name <type>]` / `--search <keyword>` |
| Validate generated eprj3 source | `easyeda-pro format validate --file <path> [--lenient] [--no-schema]` |
| Execute JS | `easyeda-pro invoke --session <id> --code "..." [--code-file <path>] [--args '<json>'] [--timeout <ms>]` |
| Run as MCP | `easyeda-pro --mcp stdio` / `easyeda-pro --mcp http --port 3030 --host 127.0.0.1 --token <t> --cors <origin>` |

### 11.2 Frequently Used APIs

| Domain | Class | Frequently used methods |
| --- | --- | --- |
| Project | `DMT_Project` | `createProject` `openProject` `getCurrentProjectInfo` `waitForReady` (project tree) |
| Board / drawing | `DMT_Board` `DMT_Schematic` `DMT_Pcb` | `createBoard` `createSchematic` `getAllBoardsInfo` |
| Editor | `DMT_EditorControl` | `openDocument` `waitForDocumentReady` (tab) `zoomToAllPrimitives` `getCurrentRenderedAreaImage` |
| Device library | `LIB_LibrariesList` `LIB_Device` | `getSystemLibraryUuid` `search` |
| Schematic Source (preferred) | `SCH_SourcePrimitiveComponent` (`sch_SourcePrimitiveComponent`) | `add` `addNetFlag` `update` `updateAttribute` `replace` `remove` `removeNetFlag` `get` |
| | `SCH_SourcePrimitiveWire` (`sch_SourcePrimitiveWire`) | `add` `remove` `removePinWires` |
| | `SCH_SourcePrimitiveAttribute` (`sch_SourcePrimitiveAttribute`) | `addNetLabel` `updateNetLabel` `removeNetLabel` |
| | `SCH_SourcePin` (`sch_SourcePin`) | `getGeometry` `setNoConnect` |
| | `SCH_SourcePrimitiveArc` / `...Circle` / `...Polygon` / `...Rectangle` / `...Text` | Add / remove primitives |
| Source document / disk flush | `SCH_SourceDocument` (`sch_SourceDocument`) | `getPersistState` `waitForPersistReady({ projectId, docIds?, timeoutMs? })` `getFunctionGroups` `transformFunctionGroup` `removeFunctionGroup` |
| Canvas waits | `SCH_Document` | `waitForAllDocsConsistent` (canvas rebuild) `save` `getElementsInRegion` - `getPrimitiveAtPoint` / `getPrimitivesInRegion` are `@alpha` and not in help (public versions are on `PCB_Document`) |
| Schematic checks / exports | `SCH_Drc` `SCH_ManufactureData` | `check` `getNetlistFile` `getBomFile` `getPngFile` |
| PCB / DMT Source (@alpha) | `PCB_SourcePrimitiveComponent` `DMT_SourceProject` `DMT_SourceSchematic` `DMT_SourcePcb` `DMT_SourceBoard` `SCH_SourceDrc` | Methods are `@alpha` and absent from `doc api` help; verify with the installed client |
| PCB primitives | `PCB_PrimitiveComponent` `PCB_PrimitiveLine` `PCB_PrimitivePolyline` | `create` and others |
| PCB documents | `PCB_Document` | `save` `importChanges` `startAutoRouting` `getAutoJobStatus` `getAutoJobLog` `cancelAutoJob` `zoomToBoardOutline` |
| PCB checks / exports | `PCB_Drc` `PCB_ManufactureData` `PCB_Net` | `check` `checkDetailed` `getGerberFile` `getBomFile` `getPickAndPlaceFile` `get3DFile` `getAllNetsName` |
| Ordering | `PCB_ManufactureData` / `SCH_ManufactureData` | `getPcbOrderUrl` `getComponentsOrderUrl` `getSmtComponentsOrderUrl` `getLayoutOrderUrl` `get3DShellOrderUrl` |
| Files | `SYS_FileSystem` | `saveFileToFileSystem` `readFileFromFileSystem` `listFilesOfFileSystem` `deleteFileInFileSystem` `getProjectsPaths` `getEdaPath` `getLibrariesPaths` |
| Environment | `SYS_Environment` | `isClient` `getEditorCurrentVersion` `getUserInfo` |

`PCB_SourceDocument` is not present in the `eda` help namespace; the other classes in the
PCB/DMT Source row are `@alpha` with no help-dispatched methods.

### 11.3 Coordinate Systems and Units

| Domain | Convention |
| --- | --- |
| Schematic | Unit is 10mil; the origin is at the bottom-left corner of the sheet with Y pointing up; A4 is 1170 x 825 |
| PCB | Unit is mil; `layerId` `1` is the top layer and `11` is the board outline layer |
| Angles | The API uses counter-clockwise as positive; in schematic files `COMPONENT.rotation` is `(360 - API angle) % 360`, while on the PCB side `COMPONENT.angle` follows the API angle |


## 12. Full Script Example

The script below chains Workflow A into a complete, runnable example (schematic to netlist, BOM and screenshot); PCB work is covered separately.

```bash
#!/usr/bin/env bash
set -e
L="easyeda-pro"

# 1. Create a session
S=$($L open | python -c "import sys,json;print(json.load(sys.stdin)['value']['sessionId'])")
echo "session = $S"

# 2. Create a project
$L invoke --session $S --code-file step1_create_proj.js

# 3. Place components and net flags with Source APIs, read pin geometry, draw wires
$L invoke --session $S --code-file step3_place_source.js
$L invoke --session $S --code-file step4_flags_source.js
$L invoke --session $S --code-file step5_wire_source.js

# 4. Flush Source data, verify with Source reads, wait for the canvas rebuild
$L invoke --session $S --code-file step6_verify_source.js
$L invoke --session $S --code "await eda.sch_Document.save(); return true;"
$L invoke --session $S --code "const r = await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 }); if (!r || !r.ok) throw new Error('docs not consistent'); return r.ok;"

# 5. Run the DRC, then export the netlist, the BOM, and a screenshot
$L invoke --session $S --code-file step6b_drc.js
$L invoke --session $S --code-file step7_netlist.js
$L invoke --session $S --code-file step8_bom.js
$L invoke --session $S --code-file step9_shot.js

# 6. Close the session
$L session close --session $S --destroy
```


## 13. Troubleshooting and Shell Notes

| Symptom | Action |
| --- | --- |
| Command not found | Use the absolute executable path, or add the install directory to `PATH` |
| `doctor` returns `connected:false` or times out | No editor is running; open the client, or create a session with `open` |
| `doctor` returns `versionMatch:false` | Restart the editor; upgrade the client if it persists |
| `invoke` returns `ok:true` but the expected result is missing | `ok` only means the code ran. Inspect `value`, check the session ID, and confirm a project / document is open |
| A file write is rejected or invisible | The path is outside the allowed roots. Query `SYS_FileSystem.getProjectsPaths()` and write under `projects/<project>/` |
| `invoke` times out | Raise `--timeout` (maximum `86400000` ms) and split large operations into smaller calls. The code keeps running after the CLI gives up |
| `--code` fails at spawn with `ENAMETOOLONG` | The source exceeds the OS command-line limit; pass it with `--code-file` |
| File-format fields do not match an example | Docs and examples may be stale; re-query `doc format --class-name <type>` on the installed client |
| Help output differs from this document | Trust the local `--help`, which prints the installed product and version |

Shell notes:

- Prefer bash. In Git Bash the executable works directly and stdout is captured normally.
- PowerShell does **not** capture this program's stdout: `$x = & easyeda-pro --help` and
  `& easyeda-pro --help > out.txt` both produce nothing. Use bash, or pipe through
  `| Out-String` / `Start-Process -Wait -RedirectStandardOutput`.
- Quote paths that contain spaces.

