# 已核对的官方 eda.* API（v4.1.128 / pro-api 0.3.101.420b48f4）

核对方式：`lceda-pro doc api --class-name <类> [--method-name <方法>]`（离线 doc CLI 与编辑器内 API 同源）。下列签名均已在客户端 help 中确认存在；带 ⚠ 的为 beta/有坑。

## 1. 工程 / 文档树（DMT_*）

| API | 签名要点 | 备注 |
|---|---|---|
| `eda.dmt_Project.createProject` ⚠beta | `(projectFriendlyName, projectName?, teamUuid?, folderUuid?, description?, collaborationMode?, fileFormat?) -> string\|undefined` | **只建空工程，不建任何文档**；`fileFormat` 传 `'eprj3'`/`'eprj2'`；在线模式需要登录态 |
| `eda.dmt_Project.openProject` | `(projectUuid) -> boolean` | 切换到目标工程 |
| `eda.dmt_Project.waitForReady` ⚠beta | `(projectUuid?, timeoutMs=60000) -> boolean` | 工程树异步刷新，建/改文档后必须等 |
| `eda.dmt_Project.getCurrentProjectInfo` | `() -> IDMT_ProjectItem` | 含 `uuid/friendlyName/name/data[]` |
| `eda.dmt_Project.getProjectInfo` | `(projectUuid) -> IDMT_BriefProjectItem` | 简略信息 |
| `eda.dmt_Board.createBoard` ⚠beta | `(schematicUuid?, pcbUuid?) -> boardName\|undefined` | **无参调用会自动成对创建 原理图+PCB 并关联**（Skill 的 create_project 用它） |
| `eda.dmt_Board.getAllBoardsInfo` | `() -> IDMT_BoardItem[]` | 每项含 `name/schematic{uuid,page[]}/pcb{uuid}` |
| `eda.dmt_Schematic.createSchematic` ⚠beta | `(boardName?) -> schematicUuid` | 省略 boardName = 游离原理图，自带图页 p1 |
| `eda.dmt_Schematic.createSchematicPage` ⚠beta | `(schematicUuid) -> pageUuid` | — |
| `eda.dmt_Schematic.getAllSchematicPagesInfo` ⚠beta | `() -> IDMT_SchematicPageItem[]` | 每项含 `uuid/name/parentSchematicUuid` |
| `eda.dmt_Schematic.getSchematicPageInfo` ⚠beta | `(schematicPageUuid) -> IDMT_SchematicPageItem` | 图页详细属性；`titleBlockData.Width/Height` 是字段对象，取 `.value`（本机 A4 = 1170×825）。改文档后先 `waitForReady`，否则可能读旧数据 |
| `eda.dmt_Pcb.createPcb` | `(boardName?) -> pcbUuid` | 省略 boardName = 游离 PCB |
| `eda.dmt_Pcb.getAllPcbsInfo` | `() -> IDMT_PcbItem[]` | 每项含 `uuid/name/parentBoardName` |
| `eda.dmt_EditorControl.openDocument` | `(documentUuid) -> tabId\|undefined` | 画布 API 的前置条件 |
| `eda.dmt_EditorControl.waitForDocumentReady` ⚠beta | `(documentUuidOrTabId, timeoutMs?) -> boolean` | 懒加载标签页激活前会超时返回 false |
| `eda.dmt_EditorControl.activateDocument` | `(tabId) -> boolean` | 真正把焦点切到文档 |
| `eda.dmt_EditorControl.zoomToAllPrimitives` ⚠beta | `(tabId?) -> IDMT_ViewportBounds\|false` | 适应全部图元 |
| `eda.dmt_EditorControl.zoomToRegion` ⚠beta | `(left, right, top, bottom, tabId?) -> boolean` | **位置参数**，不是 `{left,right,top,bottom}` 对象；本机曾按对象传参导致截图未缩放 |
| `eda.dmt_EditorControl.getCurrentRenderedAreaImage` ⚠beta | `(tabId?) -> Blob\|undefined` | 当前渲染区域图像；headless 可用；落盘见第 5 节 |

## 2. 原理图源数据（推荐，免开图页、无弹窗）

返回值统一包装：`{ok:true,value:T} | {ok:false,error:{code,message}}`，**先解包**。

| API | 入参 / 返回 |
|---|---|
| `eda.sch_SourcePrimitiveComponent.add` | `{projectId, schematicName, pageName, libraryUuid, name, x, y, designator?, rotation?, mirror?, subPartName?, properties?}` → `{primitiveId, designator}` |
| `eda.sch_SourcePrimitiveComponent.get` | `{projectId, schematicName, pageName, primitiveId? 或 designator?}` → `{primitiveId, designator, x, y, rotation, mirror, properties{...}, pins[...]}`；`pins[]` 的 `x/y` 是引脚连接点（本 Skill 用它，不再调用偶发挂起的 `sch_SourcePin.getGeometry`） |
| `eda.sch_SourcePrimitiveComponent.update` | `{projectId, schematicName, pageName, primitiveId, designator?, x?, y?, rotation?, mirror?, properties?}`；`properties` 为整表覆盖，且 **Symbol/Device/Footprint/Unique ID 等结构键不可传**（会 PARAM_INVALID） |
| `eda.sch_SourcePrimitiveComponent.remove` | `{...primitiveId}`；会丢器件身份，需保持 PCB 关联时用 `replace` 而不是删了重加 |
| `eda.sch_SourcePin.getGeometry` ⚠beta | `{projectId, schematicName, pageName, primitiveId}` → `ISCH_SourcePinGeometryItem[]`，每项 `{pinId, pinNumber, pinName, x, y, side, length, direction, bodyBBox}`。**本机实测偶发挂起**（同会话同器件时快时慢），连线工具已提供显式坐标旁路 |
| `eda.sch_SourcePrimitiveWire.add` | `{projectId, schematicName, pageName, line: number[]\|number[][], net?}` → `{primitiveId, net}`；**逐段原样写入、不做吸附/合并**，连通性由端点坐标完全一致保证 |
| `eda.sch_SourcePrimitiveAttribute.addNetLabel` | `{projectId, schematicName, pageName, net, x, y, rotation?, mirror?}` → `{primitiveId, net?}`；无需开图页；写入异步，约 1s 后才对网表/DRC 可见 |
| `eda.sch_SourcePrimitiveAttribute.removeNetLabel` | `{...identity, primitiveId}` → 删除结果；用于回滚 |
| `eda.sch_SourcePrimitiveComponent.addNetFlag` ⚠ADD 4.1.83 | `{projectId, schematicName, pageName, type:'Power'\|'Ground'\|'AnalogGround'\|'ProtectGround', net, x, y, rotation?, mirror?}` → `{primitiveId}`（源 API 返回 `{ok,value}` 需先解包）。符号引脚在锚点；rotation=0 时电源朝上、地朝下，脚本按引线方向加 0/90/180/270。实机已验证单个 Ground 符号放置/引脚回读 |
| `eda.sch_SourcePrimitiveComponent.removeNetFlag` | `{...identity, primitiveId}`；回滚 `sch_from_spec` 的电源/地符号用 |
| `eda.sch_SourceDocument.waitForPersistReady` ⚠beta | `{projectId, timeoutMs?}` → `{notApplicable:true}`（云端工程）或落盘完成结果；错误码 `PERSIST_TIMEOUT/PERSIST_FAILED` |
| `eda.sch_SourceDocument.getPersistState` ⚠beta | `{projectId}` → `{isFolder, pendingDocs[], pendingManifest, lastPersistAt, lastError}` |

坐标单位：原理图源数据 `x/y` 为 **0.01 inch（10 mil）**。器件 `x/y` 是锚点，不是外形中心。

## 2.1 网表核对（须打开图页）

`eda.sch_Netlist.getNetlist(type?)`：

- 扩展对象上的属性名是 **小写 `eda.sch_Netlist`**；`eda.SCH_Netlist` 是 `undefined`。CLI doc 的类名叫 `SCH_Netlist`，两者不要混淆。
- 官方已标记 deprecated，建议迁移到 `eda.SCH_ManufactureData.getNetlistFile(...)`（返回 File，不是文本）；本 Skill 暂用 `getNetlist`，因为实测直接返回文本。
- 默认 `'JLCEDA'` 格式返回 JSON 文本。官方文档写连接关系在 `components[].pins` 且**没有顶层 `nets`**；本机 4.1.128 实测为 `components` 对象（按器件 UUID 索引），每项含 `props.Designator` 和 `pinInfoMap`（按引脚号索引，值 `{name, number, net}`）。脚本优先 `pinInfoMap`，并兼容 `components[].pins` 数组（字段 `number`/`pinNumber`/`pin` 任一）。
- 调用前必须 `openDocument(pageUuid)` → `activateDocument(tab)` → `waitForDocumentReady(pageUuid, timeout)`；写入后网表约 1s 才刷新，立即读取可能拿到旧快照。
- `getNetlist('JLCEDA')` 能被 headless 会话调用；本机 `sch_from_spec` 已据此完成逐引脚核对（8/8）。
- `ISCH_SourceNetlistNet` 还带 `netFlags[{primitiveId,type}]` 字段（本机类型定义）；脚本的逐引脚核对仍以 `pinInfoMap`/`pins` 的 net 为准，不依赖 `netFlags`，避免不同版本结构差异。

## 3. 原理图画布 / DRC

| API | 说明 |
|---|---|
| `eda.sch_Drc.check` ⚠beta | `(strict:boolean, userInterface:boolean, includeVerboseError:true) -> ISCH_DrcError[]`；`strict=true` 时 warning 也计不通过；必须文档已打开并激活 |
| `eda.sch_Document.waitForAllDocsConsistent` ⚠beta | `({timeoutMs})`；写源数据后、跑 DRC 前的一致性屏障 |
| `eda.sch_Document.save` | `() -> boolean`（true 只代表保存链路未报错） |

`ISCH_DrcError`：`{type:'fatalError'|'error'|'warn', rule, primitives[], net?}`；rule 例：`CHECKFLOATPIN`、`IRRREFDES/AUTOREFDES/REPEATREFDES`、`IN-IN`。

> 本机 4.1.128 调用 `sch_Drc.check` 返回 false；`sch_SourceDrc.check` 标注未实现。因此 Skill 不依赖原理图 DRC，连通性以 `sch_Netlist` 核对为准，最终质量关卡交给官方 PCB `run_drc`。

## 4. PCB 同步 / DRC / 制造

| API | 说明 |
|---|---|
| `eda.pcb_Document.importChanges` | `(uuid?: schematicUuid, force?: boolean) -> boolean`；**无头必须 force=true**；返回 false = 未成功；导入后要回读器件/网表 |
| `eda.pcb_Document.save` | `() -> boolean`；内存态与磁盘态可能不一致，敏感流程要核验 |
| `eda.pcb_PrimitiveComponent.getAll` ⚠beta | `(layer?, primitiveLock?) -> IPCB_PrimitiveComponent[]`；用 `getState_Designator()` 取位号 |
| `eda.pcb_Net.getAllNetsName` | `() -> string[]`；**public，优先用**。旧名 `getAllNetName` 仍可用但已 deprecated |
| `eda.pcb_Net.getAllNets` ⚠beta | `() -> IPCB_NetInfo[]`（含 `net/color/length` 等）；需要逐网络信息时用 |
| `eda.pcb_Drc.check` ⚠beta | `(strict, userInterface, includeVerboseError) -> boolean \| 分组树`；`includeVerboseError=true` 顶层是**类别数**不是错误数 |
| `eda.pcb_Drc.checkDetailed` ⚠beta | `({includeGroups?}) -> IPCB_DrcResult`；有规则失败时抛 `INCOMPLETE_RESULT`（不能当作通过）；ADD since 4.1.93 |
| `eda.pcb_Drc.getDrcResult` ⚠beta | `() -> IPCB_DrcResult`；只读最近一次结果，`state` 可为 `notChecked` |
| `eda.pcb_ManufactureData.getGerberFile` ⚠beta | `(fileName?, colorSilkscreen?, unit?:'mm'\|'inch', digitalFormat?, other?, layers?, objects?) -> File\|undefined` |
| `eda.pcb_ManufactureData.getBomFile` ⚠beta | `(fileName?, fileType?:'xlsx'\|'csv', template?, filterOptions?, statistics?, property?, columns?) -> File\|undefined` |
| `eda.pcb_ManufactureData.getPickAndPlaceFile` ⚠beta | `(fileName?, fileType?:'xlsx'\|'csv', unit?:'mm'\|'mil') -> File\|undefined`；`export_pnp` 用它导出 SMT 贴片坐标（CPL） |
| `eda.sch_ManufactureData.getBomFile` ⚠beta | 参数同上，另有 `assemblyVariantsConfig` |
| `eda.pcb_ManufactureData.getManufactureData` | `仅私有化部署有效`，其他版本必 throw — Skill 不使用 |

`IPCB_DrcResult`：`{state:'notChecked'|'checking'|'passed'|'failed'|'incomplete', totalCount, failedItems, violations[], checkedAt?, groups?}`；`IPCB_DrcViolation` 含 `ruleName/errorType/layerIds/position{x,y}/obj1/obj2/explanation/minDistance/clearance/globalIndex`，其中 `position` 单位 mil，`minDistance/clearance` 单位 **10mil**。

### 4.1 PCB 层 / 网络类 / 差分对 / 区域 / 飞线

| API | 说明 |
|---|---|
| `eda.pcb_Layer.getAllLayers` | `() -> IPCB_LayerItem[]`；每项 `{id,name,type,layerStatus}`。层 ID：TOP=1、BOTTOM=2、INNER_1..30=15..44、板框=11 |
| `eda.pcb_Layer.getTheNumberOfCopperLayers` ⚠alpha | `() -> number`；可能不可用，`pcb_route_plan` 会回退为统计 `type` 为 `SIGNAL`/`PLANE` 且启用的层 |
| `eda.pcb_Layer.getStackup` ⚠beta ADD 4.1.93 | `() -> IPCB_Stackup {layers, totalThickness, unit}`；每层 `{layerId,layerName,layerType,kind:'copper'\|'dielectric'\|'other',material,thickness,permittivity,lossTangent,isKeepIsland,zIndex}`。`pcb_inspect.data.boardSpec.stackup` 与 `pcb_route_plan.data.board.stackup` 用它读取板厚/铜厚；低版本自动跳过并 warning |
| `eda.pcb_Drc.getAllNetClasses` ⚠beta | `() -> IPCB_NetClassItem[]`；脚本按数组或对象归一化 |
| `eda.pcb_Drc.createNetClass` / `addNetToNetClass` ⚠beta | `(netClassName, nets[], color\|null)` / `(netClassName, net\|nets[]) -> boolean`；`pcb_rules` 用它增量同步网络类 |
| `eda.pcb_Drc.getAllEqualLengthNetGroups` / `createEqualLengthNetGroup` / `addNetToEqualLengthNetGroup` ⚠beta | 等长网络组查询与增量创建；`pcb_rules` 按显式入参同步 |
| `eda.pcb_Drc.getCurrentRuleConfiguration` ⚠beta | `() -> Record<string, any>\|undefined`；真实返回 `config.Physics.Track[copperThickness1oz\|copperThickness2oz].form.data[layerId].minValue`（mm）、`config.Physics['Via Size'].viaSize.form.viaInner/OuterdiameterMin`、`config.Spacing['Other Spacing'].otherClearance.form.hole2Hole`。v3.1 的 `pcb_route_plan/pcb_route` 将其转为 mil 并作为线宽/过孔/孔距的硬下限；`pcb_rules` 可选输出快照 |
| `eda.pcb_PrimitivePour.getAll` ⚠beta | `(net?, layer?, primitiveLock?) -> IPCB_PrimitivePour[]`；**位置参数**，切勿传 `{layer}` 对象。`pcb_pour` v3.0 改为无参拉取后客户端按层过滤 |
| `eda.pcb_PrimitiveRegion.delete` ⚠beta | `(primitiveIds: string\|string[]) -> boolean`；`pcb_pour` v3.0 用它刷新旧 `KEEPOUT_*` 区域，不触碰用户自定义区域 |
| `eda.pcb_PrimitiveVia.create` | `(net, x, y, holeDiameter, diameter, viaType?: 0\|1\|2, blindName?, solderMask?, lock?) -> IPCB_PrimitiveVia\|undefined`；`viaType=2` 为 `SUTURE` 缝合孔，`pcb_stitch` 用它打伴随回流地孔与缝合孔 |
| `eda.pcb_PrimitiveLine.create` | `(net, layer, startX, startY, endX, endY, lineWidth?) -> IPCB_PrimitiveLine`；v3.1 的 `pcb_route` 用它对 AI 给出的每条路线逐段建铜。命中焊盘/已有同网铜后会按官方连通性并入飞线网络（实机验证：2 段手工线把 `$1N4` 从飞线 203 连到 202） |
| `eda.pcb_Document.beginCommandGroup` / `commitCommandGroup` / `rollbackCommandGroup` | 事务命令组；`pcb_place` / `pcb_route` / `pcb_stitch` 用于批量改动的原子提交与失败回滚 |
| `eda.pcb_Drc.getAllDifferentialPairs` ⚠beta | `() -> IPCB_DifferentialPairItem[] \| { [key:string]: any }`；v3.4 起可能返回对象。每项含 `name/positiveNet/negativeNet`；脚本兼容数组/对象 |
| `eda.pcb_Drc.createDifferentialPair` ⚠beta | `(differentialPairName, positiveNet, negativeNet) -> boolean`；**名称与网络对都不能和已有差分对重复**；返回 false 表示未创建 |
| `eda.pcb_Drc.deleteDifferentialPair` ⚠beta | `(differentialPairName) -> boolean`；脚本暂不主动删除，避免误伤已有配置 |
| `eda.pcb_PrimitiveRegion.getAll` ⚠beta | `() -> IPCB_PrimitiveRegion[]`；取 `getState_RegionName()` / `getState_Layer()` 等 |
| `eda.pcb_PrimitiveRegion.create` ⚠beta | `(layerId, complexPolygon, ruleTypes, regionName?, lineWidth?, primitiveLock?)`；`ruleTypes`：2=禁元件、5=禁布线、6=禁填充、7=禁覆铜、8=禁内电层、9=约束区域；多层可用 12。`pcb_pour` 默认 `[5,7]`，`pcb_review` 的 keepout 检查覆盖走线/过孔 |
| `eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId` | `(primitiveId) -> 焊盘[]`；取 `getState_X/Y`、`getState_Pad()` 计算焊盘包围盒。`pcb_pour` 用它把禁布矩形收缩到器件本体、避开自己的焊盘 |
| `eda.pcb_Primitive.findPrimitives` | `({layers?, limit?}) -> {items,hasMore,nextCursor}`；板框取 layers:[11]；`pcb_Primitive.getPrimitivesBBox(ids)` 取包围盒 |
| `eda.pcb_Document.getRatlines` ⚠beta | `({cursor?,limit?}) -> {items,hasMore,nextCursor}`；每项含 `net`、`length` 等；飞线分页读取，长度单位与 PCB 坐标一致。`pcb_route_plan` 用它计算每网络飞线数与长度，`pcb_route` 用它验证剩余飞线 |

## 5. 文件系统

| API | 说明 |
|---|---|
| `eda.sys_FileSystem.saveFileToFileSystem` ⚠beta | `(uri:绝对路径, fileData:File\|Blob, fileName?) -> boolean`；以末尾 `/` 判断目录；不创建父目录；需要外部交互权限；`open` 启动的会话不受路径白名单限制 |
| `eda.sys_FileSystem.existsPathInFileSystem` ⚠beta | `(uri) -> boolean`；需外部交互权限 |
| `eda.sys_FileSystem.createDirectoryInFileSystem` ⚠beta | `(folderPath) -> boolean`；支持递归；需外部交互权限 |
| `eda.sys_FileSystem.saveFile` | `(fileData, fileName?)`；走桌面保存对话框/下载，无头批处理不要用 |

> 截图落盘坑：本机把 `getCurrentRenderedAreaImage` 返回的 Blob 直接传给 `saveFileToFileSystem` 会报错。可用 invoke 内 `btoa` 把字节转成 base64 经 stdout 传回，再用 Node 的 `Buffer.from(b64,'base64')` 写文件（本次实测成功）。`zoomToRegion` 按 `(left, right, top, bottom, tabId)` 位置参数调用。

## 6. 库

| API | 说明 |
|---|---|
| `eda.lib_Device.search` ⚠beta | `(key, libraryUuid?, classification?, symbolType?, itemsOfPage?, page?) -> ILIB_DeviceSearchItem[]`；冷启动约 2s 内抛 `DOCUMENT_NOT_READY` |
| `eda.lib_Device.getByLcscIds` ⚠beta | `(lcscIds, libraryUuid?, allowMultiMatch?)`；全离线必须传 libraryUuid |
| `eda.lib_Device.get` ⚠beta | `(deviceUuid, libraryUuid?) -> ILIB_DeviceItem`；用搜索结果 `uuid` 取完整器件（含 symbol/footprint 引用）；`sch_from_spec` 用它补查符号 |
| `eda.lib_Device.searchByProperties` ⚠beta | `(properties, libraryUuid?, classification?, symbolType?, itemsOfPage?, page?)`；如 `{supplierId:'C25744'}` |
| `eda.lib_Symbol.getGeometry` ⚠beta | `(symbolUuid, libraryUuid, subPartName?) -> ILIB_SymbolGeometry\|undefined`；`libraryUuid` 必传（工程库传 `'project'`）；返回 `pins[]`、`bodyBBox`、文本锚点等。4.1.91+；收藏库/扩展库暂不支持；查无结果返回 `undefined`，参数缺失抛 `INVALID_PARAM`。`sch_from_spec` 用它做布局与导线避障 |
| `eda.lib_LibrariesList.getSystemLibraryUuid` | `() -> string`（本机实测 `0819f05c4eef4c71ace90d822a990e87`） |

`ILIB_DeviceSearchItem`：`{uuid, libraryUuid, name, symbolName, symbolUuid, footprintName, footprintUuid, otherProperty{...}}`。

## 7. 自动布局 / 布线（**用户规则禁用，禁止本 Skill 调用**）

> 用户明确要求：这些自动功能不能开启/调用。下表仅保留官方 API 形状供核对能力，**不得用于本 Skill 的流程**。
> `pcb_route` v3.1 已改为只落 AI 显式 `routes/vias`；它只用 `pcb_PrimitiveLine.create` 与 `pcb_PrimitiveVia.create`。

| API | 说明 |
|---|---|
| `eda.pcb_Document.autoLayout` ⚠beta | `() -> {success, totalComponentsCount, successComponentsCount, failedComponents[], duration}`；阻塞到结束 |
| `eda.pcb_Document.autoRouting` ⚠beta | `(props?: {RoutingNets, cornerStyle, existingPrimitiveMode, optimization, engineConfig, layers, ignoreNets}) -> {success, totalNetsCount, successNetsCount, failedNets[], duration}`；**900s 硬上限**；超时不保留几何 |
| `eda.pcb_Document.startAutoRouting` / `getAutoJobStatus` / `cancelAutoJob` / `getAutoJobLog` ⚠beta | 作业模型，支持 `optimization=2 (ULTRA_FAST)` 与 `engineConfig`（`rules`/`layers`/`classes`/`pairClasses`/`extraPairs`/`pair`/`power`/`ground`/`keepExisting`/`skipNets`）；**官方注释：ULTRA_FAST 下 `RoutingNets`/`cornerStyle`/`layers`/`ignoreNets` 不参与，网络范围由 `engineConfig.classes` / `skipNets` 控制**。**本 Skill 禁用这些调用** |

### 7.1 v3.1 手工布线实测注（2026-12-15，客户端 4.1.128）

- 真实工程的 `getCurrentRuleConfiguration()` 不是 mock 那种 `{defaultWidthMil,defaultClearanceMil}` 扁平对象：
  `getCurrentRuleConfiguration().config.Physics.Track` 有 `copperThickness1oz` / `copperThickness2oz`；每条 `form.data[layerId].minValue` 单位为 mm（本机 1oz = 0.127mm ≈ 5mil，2oz = 0.203mm ≈ 7.992mil）。
  `Physics['Via Size'].viaSize.form.viaInnerdiameterMin=0.3mm`、`viaOuterdiameterMin=0.5mm`，`Spacing['Other Spacing'].otherClearance.form.hole2Hole=0.3mm`。v3.1 用这些最小值把 profile 目标值抬高，结果在 `pcb_route.data.rules` 与 `pcb_route_plan.data.board.planRules`。
- 按用户规则，v3.1 的 `pcb_route` 不再调用任何自动布线。它在隔离工程副本上执行 AI 显式路径：
  `routes:[{net:'$1N4',layer:1,widthMil:6,points:[...3个点...]}]` → 2 次 `pcb_PrimitiveLine.create`；再 `vias:[{net:'$1N4',...}]` → 1 次 `pcb_PrimitiveVia.create`。
  实际结果 `manualOnly:true, autoRoutingUsed:false, applied.lines:2, applied.vias:1`，飞线 203→202；`pcb_review` 未报短路/间距/锐角/焊环 findings。没有调用 `autoLayout`/`autoRouting`/`startAutoRouting`。
- `pcb_route_plan` 的手工走线上下文也已实测：在副本上返回 276 个焊盘、203 条飞线起终点、0 条已布直线/过孔（以及 1 条板框用 polyline，不计入铜层）；`board.routingEngine.mode='manual'`。
- runner 的 `stdout` 文件可能先出现 BOM/部分内容；必须以「能解析成 JSON」为完成条件，而不是文件非空。v3.1 的 `lceda-run.ps1` 已改为等待可解析 JSON，并在无输出退出时留 30 秒宽限。

## 【待核对官方文档】清单

1. `properties` 中 `Value`/`Footprint` 等业务键的最终落库形式（`add` 允许传业务属性；`Footprint` 属结构键由器件决定，Skill 已过滤结构键）。
2. 原理图 DRC 目前只有 `check`，没有结构化 `getDrcResult`；若后续版本新增，先用 `doc api --search getDrcResult` 核对再改脚本。
3. `pcb_ManufactureData.getGerberFile` 的 `layers/objects` 细粒度配置本次未实机验证（Skill 只用默认参数）。
4. `saveFileToFileSystem` 在「未开启外部交互权限」时的精确错误码未实测（Skill 统一按 `SAVE_FAILED` + 权限提示处理）。
5. `sch_Netlist.getNetlist('JLCEDA')` 的 `components` 结构在不同版本可能不同（本机 `pinInfoMap`，官方文档 `components[].pins`）；脚本已兼容两种结构，但字段名（`number`/`pinNumber`/`pin`）未来仍可能变化，换客户端后要核对。
6. `getNetlist` 已 deprecated，后续如迁移到 `SCH_ManufactureData.getNetlistFile`（返回 File）需重新验证读取/解析路径。
7. `addNetFlag` 的 `AnalogGround`/`ProtectGround` 方向、旋转和多符号联合网表尚未实机回归；本机只验证了单个 Ground。低版本自动退回标签。
8. `pcb_Drc.createDifferentialPair`/`getAllDifferentialPairs` 在真实画布上的保存、重开与差分走线联动尚未实机回归；本项目只做了 mock 和签名核对。按用户规则不再使用自动布线引擎，成对/等长只能由 AI 自己用显式路径画。
9. `pcb_PrimitiveRegion` 的 `ruleTypes:[5]` 对区域内部焊盘的影响尚未实机回归；本项目用「禁布区收缩到器件本体、排除自己焊盘」规避路由器连不上焊盘，换客户端后仍要复查。
10. `pcb_Layer.getStackup`（4.1.93+）读取的板厚/铜厚在 v3.1 已从真实工程读到 1oz 叠层并在隔离副本中读到 2oz（mock 之外）；贴片面（单/双面贴片）、Mark/基准点、拼板/工艺边当前没有找到显式读回字段，按用户工程/制造文件为准；Skill 不向用户索要。
