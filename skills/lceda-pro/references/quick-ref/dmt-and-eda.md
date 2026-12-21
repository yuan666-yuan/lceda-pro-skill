# EasyEDA API 快速参考：全局入口、EDA 主对象与 DMT_* 文档/工程/会话管理

## 全局入口

```typescript
declare const eda: EDA;
```

EDA 类的属性即为各模块的入口，如 `eda.dmt_Board`, `eda.pcb_PrimitiveLine` 等。

---


## DMT_Board

Document tree / Board management class

```typescript
class DMT_Board
```

- **copyboard**: `function copyBoard(sourceBoardName: string): Promise<string | undefined>;`
- **createboard**: `function createBoard(schematicUuid?: string, pcbUuid?: string): Promise<string | undefined>;`
- **deleteboard**: `function deleteBoard(boardName: string): Promise<boolean>;`
- **getallboardsinfo**: `function getAllBoardsInfo(): Promise<Array<IDMT_BoardItem>>;`
- **getboardinfo**: `function getBoardInfo(boardName: string): Promise<IDMT_BoardItem | undefined>;`
- **getcurrentboardinfo**: `function getCurrentBoardInfo(): Promise<IDMT_BoardItem | undefined>;`
- **modifyboardname**: `function modifyBoardName(originalBoardName: string, boardName: string): Promise<boolean>;`

---


## DMT_EditorControl

Document tree / Editor control class

```typescript
class DMT_EditorControl
```

- **activatedocument**: `function activateDocument(tabId: string): Promise<boolean>;`
- **activatesplitscreen**: `function activateSplitScreen(splitScreenId: string): Promise<boolean>;`
- **closedocument**: `function closeDocument(tabId: string): Promise<boolean>;`
- **createsplitscreen**: `function createSplitScreen( 	splitScreenType: EDMT_EditorSplitScreenDirection, 	tabId: string, ): Promise<{ sourceSplitScreenId: string; newSplitScreenId: string } | undefined>;`
- **generateindicatormarkers**: `function generateIndicatorMarkers( 	markers: Array<IDMT_IndicatorMarkerShape>, 	color?: { r: number; g: number; b: number; alpha: number }, 	lineWidth?: number, 	zoom?: boolean, 	tabId?: string, ): Promise<boolean>;`
- **getcurrentrenderedareaimage**: `function getCurrentRenderedAreaImage(tabId?: string): Promise<Blob | undefined>;`
- **getsplitscreenidbytabid**: `function getSplitScreenIdByTabId(tabId: string): Promise<string | undefined>;`
- **getsplitscreentree**: `function getSplitScreenTree(): Promise<IDMT_EditorSplitScreenItem | undefined>;`
- **gettabsbysplitscreenid**: `function getTabsBySplitScreenId(splitScreenId: string): Promise<Array<IDMT_EditorTabItem>>;`
- **mergealldocumentfromsplitscreen**: `function mergeAllDocumentFromSplitScreen(): Promise<boolean>;`
- **movedocumenttosplitscreen**: `function moveDocumentToSplitScreen(tabId: string, splitScreenId: string): Promise<boolean>;`
- **opendocument**: `function openDocument(documentUuid: string, splitScreenId?: string): Promise<string | undefined>;`
- **openlibrarydocument**: `function openLibraryDocument( 	libraryUuid: string, 	libraryType: ELIB_LibraryType.SYMBOL | ELIB_LibraryType.FOOTPRINT, 	uuid: string, 	splitScreenId?: string, ): Promise<string | undefined>;`
- **removeindicatormarkers**: `function removeIndicatorMarkers(tabId?: string): Promise<boolean>;`
- **tilealldocumenttosplitscreen**: `function tileAllDocumentToSplitScreen(): Promise<boolean>;`
- **zoomto**: `function zoomTo( 	x?: number, 	y?: number, 	scaleRatio?: number, 	tabId?: string, ): Promise<{ left: number; right: number; top: number; bottom: number } | false>;`
- **zoomtoallprimitives**: `function zoomToAllPrimitives( 	tabId?: string, ): Promise<{ left: number; right: number; top: number; bottom: number } | false>;`
- **zoomtoregion**: `function zoomToRegion( 	left: number, 	right: number, 	top: number, 	bottom: number, 	tabId?: string, ): Promise<boolean>;`
- **zoomtoselectedprimitives**: `function zoomToSelectedPrimitives( 	tabId?: string, ): Promise<{ left: number; right: number; top: number; bottom: number } | false>;`

---


## DMT_Event

Document tree / event class

```typescript
class DMT_Event
```

- **addeditortabeventlistener**: `function addEditorTabEventListener( 	id: string, 	eventType: 'all' | EDMT_EditorTabEventType, 	callFn: ( 		eventType: EDMT_EditorTabEventType, 		props: { documentType: EDMT_EditorDocumentType; title: string; tabId: string }, 	) => void | Promise<void>, 	onlyOnce?: boolean, ): void;`
- **iseventlisteneralreadyexist**: `function isEventListenerAlreadyExist(id: string): boolean;`
- **removeeventlistener**: `function removeEventListener(id: string): boolean;`

---


## DMT_Folder

Document tree / Folder class

```typescript
class DMT_Folder
```

- **createfolder**: `function createFolder( 	folderName: string, 	teamUuid: string, 	parentFolderUuid?: string, 	description?: string, ): Promise<string | undefined>;`
- **deletefolder**: `function deleteFolder(teamUuid: string, folderUuid: string): Promise<boolean>;`
- **getallfoldersuuid**: `function getAllFoldersUuid(teamUuid: string): Promise<Array<string>>;`
- **getfolderinfo**: `function getFolderInfo(teamUuid: string, folderUuid: string): Promise<IDMT_FolderItem | undefined>;`
- **modifyfolderdescription**: `function modifyFolderDescription( 	teamUuid: string, 	folderUuid: string, 	description?: string, ): Promise<boolean>;`
- **modifyfoldername**: `function modifyFolderName( 	teamUuid: string, 	folderUuid: string, 	folderName: string, ): Promise<boolean>;`
- **movefoldertofolder**: `function moveFolderToFolder( 	teamUuid: string, 	folderUuid: string, 	parentFolderUuid?: string, ): Promise<boolean>;`

---


## DMT_Panel

Document tree / Panel management class

```typescript
class DMT_Panel
```

- **copypanel**: `function copyPanel(panelUuid: string): Promise<string | undefined>;`
- **createpanel**: `function createPanel(): Promise<string | undefined>;`
- **deletepanel**: `function deletePanel(panelUuid: string): Promise<boolean>;`
- **getallpanelsinfo**: `function getAllPanelsInfo(): Promise<Array<IDMT_PanelItem>>;`
- **getcurrentpanelinfo**: `function getCurrentPanelInfo(): Promise<IDMT_PanelItem | undefined>;`
- **getpanelinfo**: `function getPanelInfo(panelUuid: string): Promise<IDMT_PanelItem | undefined>;`
- **modifypanelname**: `function modifyPanelName(panelUuid: string, panelName: string): Promise<boolean>;`

---


## DMT_Pcb

Document tree / PCB management class

```typescript
class DMT_Pcb
```

- **copypcb**: `function copyPcb(pcbUuid: string, boardName?: string): Promise<string | undefined>;`
- **createpcb**: `function createPcb(boardName?: string): Promise<string | undefined>;`
- **deletepcb**: `function deletePcb(pcbUuid: string): Promise<boolean>;`
- **getallpcbsinfo**: `function getAllPcbsInfo(): Promise<Array<IDMT_PcbItem>>;`
- **getcurrentpcbinfo**: `function getCurrentPcbInfo(): Promise<IDMT_PcbItem | undefined>;`
- **getpcbinfo**: `function getPcbInfo(pcbUuid: string): Promise<IDMT_PcbItem | undefined>;`
- **modifypcbname**: `function modifyPcbName(pcbUuid: string, pcbName: string): Promise<boolean>;`

---


## DMT_Project

Document tree / Project management class

```typescript
class DMT_Project
```

- **createproject**: `function createProject( 	projectFriendlyName: string, 	projectName?: string, 	teamUuid?: string, 	folderUuid?: string, 	description?: string, 	collaborationMode?: EDMT_ProjectCollaborationMode, 	fileFormat?: EDMT_ProjectFileFormat, ): Promise<string | undefined>;`
- **getallprojectsuuid**: `function getAllProjectsUuid( 	teamUuid?: string, 	folderUuid?: string, 	workspaceUuid?: string, ): Promise<Array<string>>;`
- **getcurrentprojectinfo**: `function getCurrentProjectInfo(): Promise<IDMT_ProjectItem | undefined>;`
- **getprojectinfo**: `function getProjectInfo(projectUuid: string): Promise<IDMT_BriefProjectItem | undefined>;`
- **getreadystate**: `function getReadyState(projectUuid?: string): Promise<EDMT_ProjectReadyState>;`
- **moveprojecttofolder**: `function moveProjectToFolder(projectUuid: string, folderUuid?: string): Promise<boolean>;`
- **openproject**: `function openProject(projectUuid: string): Promise<boolean>;`
- **waitforready**: `function waitForReady(projectUuid?: string, timeoutMs?: number): Promise<boolean>;`

---


## DMT_Schematic

Document tree / Schematic management class

```typescript
class DMT_Schematic
```

- **copyschematic**: `function copySchematic(schematicUuid: string, boardName?: string): Promise<string | undefined>;`
- **copyschematicpage**: `function copySchematicPage( 	schematicPageUuid: string, 	schematicUuid?: string, ): Promise<string | undefined>;`
- **createschematic**: `function createSchematic(boardName?: string): Promise<string | undefined>;`
- **createschematicpage**: `function createSchematicPage(schematicUuid: string): Promise<string | undefined>;`
- **deleteschematic**: `function deleteSchematic(schematicUuid: string): Promise<boolean>;`
- **deleteschematicpage**: `function deleteSchematicPage(schematicPageUuid: string): Promise<boolean>;`
- **getallschematicpagesinfo**: `function getAllSchematicPagesInfo(): Promise<Array<IDMT_SchematicPageItem>>;`
- **getallschematicsinfo**: `function getAllSchematicsInfo(): Promise<Array<IDMT_SchematicItem>>;`
- **getcurrentschematicallschematicpagesinfo**: `function getCurrentSchematicAllSchematicPagesInfo(): Promise<Array<IDMT_SchematicPageItem>>;`
- **getcurrentschematicinfo**: `function getCurrentSchematicInfo(): Promise<IDMT_SchematicItem | undefined>;`
- **getcurrentschematicpageinfo**: `function getCurrentSchematicPageInfo(): Promise<IDMT_SchematicPageItem | undefined>;`
- **getschematicinfo**: `function getSchematicInfo(schematicUuid: string): Promise<IDMT_SchematicItem | undefined>;`
- **getschematicpageinfo**: `function getSchematicPageInfo( 	schematicPageUuid: string, ): Promise<IDMT_SchematicPageItem | undefined>;`
- **modifyschematicname**: `function modifySchematicName(schematicUuid: string, schematicName: string): Promise<boolean>;`
- **modifyschematicpagename**: `function modifySchematicPageName( 	schematicPageUuid: string, 	schematicPageName: string, ): Promise<boolean>;`
- **modifyschematicpagetitleblock**: `function modifySchematicPageTitleBlock( 	showTitleBlock?: boolean, 	titleBlockData?: Record<string, { showTitle?: boolean; showValue?: boolean; value?: any }>, ): Promise<boolean>;`
- **reorderschematicpages**: `function reorderSchematicPages( 	schematicUuid: string, 	schematicPageItemsArray: Array<IDMT_SchematicPageItem>, ): Promise<boolean>;`

---


## DMT_SelectControl

Document tree / selection control class

```typescript
class DMT_SelectControl
```

- **getcurrentdocumentinfo**: `function getCurrentDocumentInfo(): Promise<IDMT_EditorDocumentItem | undefined>;`

---


## DMT_Team

Document tree / Team class

```typescript
class DMT_Team
```

- **getallinvolvedteaminfo**: `function getAllInvolvedTeamInfo(): Promise<Array<IDMT_TeamItem>>;`
- **getallteamsinfo**: `function getAllTeamsInfo(): Promise<Array<IDMT_TeamItem>>;`
- **getcurrentteaminfo**: `function getCurrentTeamInfo(): Promise<IDMT_TeamItem | undefined>;`

---


## DMT_Workspace

Document tree / Workspace class

```typescript
class DMT_Workspace
```

- **getallworkspacesinfo**: `function getAllWorkspacesInfo(): Promise<Array<IDMT_WorkspaceItem>>;`
- **getcurrentworkspaceinfo**: `function getCurrentWorkspaceInfo(): Promise<IDMT_WorkspaceItem | undefined>;`
- **toggletoworkspace**: `function toggleToWorkspace(workspaceUuid?: string): Promise<boolean>;`

---


## EDA

EasyEDA Pro user API interface

```typescript
eda: EDA;
```

- **dmt_board**: `function dmt_Board: DMT_Board;`
- **dmt_editorcontrol**: `function dmt_EditorControl: DMT_EditorControl;`
- **dmt_event**: `function dmt_Event: DMT_Event;`
- **dmt_folder**: `function dmt_Folder: DMT_Folder;`
- **dmt_panel**: `function dmt_Panel: DMT_Panel;`
- **dmt_pcb**: `function dmt_Pcb: DMT_Pcb;`
- **dmt_project**: `function dmt_Project: DMT_Project;`
- **dmt_schematic**: `function dmt_Schematic: DMT_Schematic;`
- **dmt_selectcontrol**: `function dmt_SelectControl: DMT_SelectControl;`
- **dmt_team**: `function dmt_Team: DMT_Team;`
- **dmt_workspace**: `function dmt_Workspace: DMT_Workspace;`
- **lib_3dmodel**: `function lib_3DModel: LIB_3DModel;`
- **lib_cbb**: `function lib_Cbb: LIB_Cbb;`
- **lib_classification**: `function lib_Classification: LIB_Classification;`
- **lib_device**: `function lib_Device: LIB_Device;`
- **lib_footprint**: `function lib_Footprint: LIB_Footprint;`
- **lib_librarieslist**: `function lib_LibrariesList: LIB_LibrariesList;`
- **lib_panellibrary**: `function lib_PanelLibrary: LIB_PanelLibrary;`
- **lib_selectcontrol**: `function lib_SelectControl: LIB_SelectControl;`
- **lib_simulationmodel**: `function lib_SimulationModel: LIB_SimulationModel;`
- **lib_symbol**: `function lib_Symbol: LIB_Symbol;`
- **pcb_document**: `function pcb_Document: PCB_Document;`
- **pcb_drc**: `function pcb_Drc: PCB_Drc;`
- **pcb_event**: `function pcb_Event: PCB_Event;`
- **pcb_imagetool**: `function pcb_ImageTool: PCB_ImageTool;`
- **pcb_layer**: `function pcb_Layer: PCB_Layer;`
- **pcb_manufacturedata**: `function pcb_ManufactureData: PCB_ManufactureData;`
- **pcb_mathpolygon**: `function pcb_MathPolygon: PCB_MathPolygon;`
- **pcb_net**: `function pcb_Net: PCB_Net;`
- **pcb_primitive**: `function pcb_Primitive: PCB_Primitive;`
- **pcb_primitivearc**: `function pcb_PrimitiveArc: PCB_PrimitiveArc;`
- **pcb_primitiveattribute**: `function pcb_PrimitiveAttribute: PCB_PrimitiveAttribute;`
- **pcb_primitivecomponent**: `function pcb_PrimitiveComponent: PCB_PrimitiveComponent;`
- **pcb_primitivedimension**: `function pcb_PrimitiveDimension: PCB_PrimitiveDimension;`
- **pcb_primitivefill**: `function pcb_PrimitiveFill: PCB_PrimitiveFill;`
- **pcb_primitiveimage**: `function pcb_PrimitiveImage: PCB_PrimitiveImage;`
- **pcb_primitiveline**: `function pcb_PrimitiveLine: PCB_PrimitiveLine;`
- **pcb_primitiveobject**: `function pcb_PrimitiveObject: PCB_PrimitiveObject;`
- **pcb_primitivepad**: `function pcb_PrimitivePad: PCB_PrimitivePad;`
- **pcb_primitivepolyline**: `function pcb_PrimitivePolyline: PCB_PrimitivePolyline;`
- **pcb_primitivepour**: `function pcb_PrimitivePour: PCB_PrimitivePour;`
- **pcb_primitivepoured**: `function pcb_PrimitivePoured: PCB_PrimitivePoured;`
- **pcb_primitiveregion**: `function pcb_PrimitiveRegion: PCB_PrimitiveRegion;`
- **pcb_primitivestring**: `function pcb_PrimitiveString: PCB_PrimitiveString;`
- **pcb_primitivevia**: `function pcb_PrimitiveVia: PCB_PrimitiveVia;`
- **pcb_raytracerengine**: `function pcb_RayTracerEngine: PCB_RayTracerEngine;`
- **pcb_selectcontrol**: `function pcb_SelectControl: PCB_SelectControl;`
- **pcb_tool**: `function pcb_Tool: PCB_Tool;`
- **pnl_document**: `function pnl_Document: PNL_Document;`
- **sch_document**: `function sch_Document: SCH_Document;`
- **sch_drc**: `function sch_Drc: SCH_Drc;`
- **sch_event**: `function sch_Event: SCH_Event;`
- **sch_manufacturedata**: `function sch_ManufactureData: SCH_ManufactureData;`
- **sch_net**: `function sch_Net: SCH_Net;`
- **sch_netlist**: `function sch_Netlist: SCH_Netlist;`
- **sch_primitive**: `function sch_Primitive: SCH_Primitive;`
- **sch_primitivearc**: `function sch_PrimitiveArc: SCH_PrimitiveArc;`
- **sch_primitiveattribute**: `function sch_PrimitiveAttribute: SCH_PrimitiveAttribute;`
- **sch_primitivebus**: `function sch_PrimitiveBus: SCH_PrimitiveBus;`
- **sch_primitivecircle**: `function sch_PrimitiveCircle: SCH_PrimitiveCircle;`
- **sch_primitivecomponent**: `function sch_PrimitiveComponent: SCH_PrimitiveComponent;`
- **sch_primitiveobject**: `function sch_PrimitiveObject: SCH_PrimitiveObject;`
- **sch_primitivepin**: `function sch_PrimitivePin: SCH_PrimitivePin;`
- **sch_primitivepolygon**: `function sch_PrimitivePolygon: SCH_PrimitivePolygon;`
- **sch_primitiverectangle**: `function sch_PrimitiveRectangle: SCH_PrimitiveRectangle;`
- **sch_primitivetext**: `function sch_PrimitiveText: SCH_PrimitiveText;`
- **sch_primitivewire**: `function sch_PrimitiveWire: SCH_PrimitiveWire;`
- **sch_selectcontrol**: `function sch_SelectControl: SCH_SelectControl;`
- **sch_simulationengine**: `function sch_SimulationEngine: SCH_SimulationEngine;`
- **sch_utils**: `function sch_Utils: SCH_Utils;`
- **sys_clienturl**: `function sys_ClientUrl: SYS_ClientUrl;`
- **sys_dialog**: `function sys_Dialog: SYS_Dialog;`
- **sys_environment**: `function sys_Environment: SYS_Environment;`
- **sys_externalapi**: `function sys_ExternalApi: SYS_ExternalApi;`
- **sys_filemanager**: `function sys_FileManager: SYS_FileManager;`
- **sys_filesystem**: `function sys_FileSystem: SYS_FileSystem;`
- **sys_fontmanager**: `function sys_FontManager: SYS_FontManager;`
- **sys_formatconversion**: `function sys_FormatConversion: SYS_FormatConversion;`
- **sys_headermenu**: `function sys_HeaderMenu: SYS_HeaderMenu;`
- **sys_help**: `function sys_Help: SYS_Help;`
- **sys_i18n**: `function sys_I18n: SYS_I18n;`
- **sys_iframe**: `function sys_IFrame: SYS_IFrame;`
- **sys_loadingandprogressbar**: `function sys_LoadingAndProgressBar: SYS_LoadingAndProgressBar;`
- **sys_log**: `function sys_Log: SYS_Log;`
- **sys_math**: `function sys_Math: SYS_Math;`
- **sys_message**: `function sys_Message: SYS_Message;`
- **sys_messagebox**: `function sys_MessageBox: SYS_MessageBox;`
- **sys_messagebus**: `function sys_MessageBus: SYS_MessageBus;`
- **sys_panelcontrol**: `function sys_PanelControl: SYS_PanelControl;`
- **sys_rightclickmenu**: `function sys_RightClickMenu: SYS_RightClickMenu;`
- **sys_setting**: `function sys_Setting: SYS_Setting;`
- **sys_shortcutkey**: `function sys_ShortcutKey: SYS_ShortcutKey;`
- **sys_storage**: `function sys_Storage: SYS_Storage;`
- **sys_timer**: `function sys_Timer: SYS_Timer;`
- **sys_toastmessage**: `function sys_ToastMessage: SYS_ToastMessage;`
- **sys_tool**: `function sys_Tool: SYS_Tool;`
- **sys_unit**: `function sys_Unit: SYS_Unit;`
- **sys_websocket**: `function sys_WebSocket: SYS_WebSocket;`
- **sys_window**: `function sys_Window: SYS_Window;`

---

