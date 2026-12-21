# EasyEDA API 快速参考：LIB_* 器件库与 SYS_* 系统/文件/定时器接口

## LIB_3DModel

Comprehensive library / 3D model class

```typescript
class LIB_3DModel
```

- **copy**: `function copy( 	modelUuid: string, 	libraryUuid: string, 	targetLibraryUuid: string, 	targetClassification?: ILIB_ClassificationIndex | Array<string>, 	newModelName?: string, ): Promise<string | undefined>;`
- **create**: `function create( 	libraryUuid: string, 	modelFile: Blob, 	classification?: ILIB_ClassificationIndex | Array<string>, 	unit?: 		| ESYS_Unit.MILLIMETER 		| ESYS_Unit.CENTIMETER 		| ESYS_Unit.METER 		| ESYS_Unit.MIL 		| ESYS_Unit.INCH, ): Promise<Array<string> | undefined>;`
- **delete**: `function delete(modelUuid: string, libraryUuid: string): Promise<boolean | undefined>;`
- **get**: `function get(modelUuid: string, libraryUuid?: string): Promise<ILIB_3DModelItem | undefined>;`
- **modify**: `function modify( 	modelUuid: string, 	libraryUuid: string, 	modelName?: string, 	classification?: ILIB_ClassificationIndex | Array<string> | null, 	description?: string | null, ): Promise<boolean>;`
- **search**: `function search( 	key: string, 	libraryUuid?: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	itemsOfPage?: number, 	page?: number, ): Promise<Array<ILIB_3DModelSearchItem>>;`

---


## LIB_Cbb

Comprehensive library / reuse block class

```typescript
class LIB_Cbb
```

- **copy**: `function copy( 	cbbUuid: string, 	libraryUuid: string, 	targetLibraryUuid: string, 	targetClassification?: ILIB_ClassificationIndex | Array<string>, 	newCbbName?: string, ): Promise<string | undefined>;`
- **create**: `function create( 	libraryUuid: string, 	cbbName: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	description?: string, ): Promise<string | undefined>;`
- **delete**: `function delete(cbbUuid: string, libraryUuid: string): Promise<boolean | undefined>;`
- **get**: `function get(cbbUuid: string, libraryUuid?: string): Promise<ILIB_CbbItem | undefined>;`
- **modify**: `function modify( 	cbbUuid: string, 	libraryUuid: string, 	cbbName?: string, 	classification?: ILIB_ClassificationIndex | Array<string> | null, 	description?: string | null, ): Promise<boolean>;`
- **openprojectineditor**: `function openProjectInEditor(cbbUuid: string, libraryUuid: string): Promise<boolean>;`
- **opensymbolineditor**: `function openSymbolInEditor( 	cbbUuid: string, 	libraryUuid: string, 	splitScreenId?: string, ): Promise<string | undefined>;`
- **search**: `function search( 	key: string, 	libraryUuid?: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	itemsOfPage?: number, 	page?: number, ): Promise<Array<ILIB_CbbSearchItem>>;`

---


## LIB_Classification

Comprehensive library / library classification index class

```typescript
class LIB_Classification
```

- **createprimary**: `function createPrimary( 	libraryUuid: string, 	libraryType: ELIB_LibraryType, 	primaryClassificationName: string, ): Promise<ILIB_ClassificationIndex | undefined>;`
- **createsecondary**: `function createSecondary( 	libraryUuid: string, 	libraryType: ELIB_LibraryType, 	primaryClassificationUuid: string, 	secondaryClassificationName: string, ): Promise<ILIB_ClassificationIndex | undefined>;`
- **deletebyindex**: `function deleteByIndex(classificationIndex: ILIB_ClassificationIndex): Promise<boolean>;`
- **deletebyuuid**: `function deleteByUuid(libraryUuid: string, classificationUuid: string): Promise<boolean>;`
- **getallclassificationtree**: `function getAllClassificationTree( 	libraryUuid: string, 	libraryType: ELIB_LibraryType, ): Promise< 	Array<{ 		name: string; 		uuid: string; 		children?: Array<{ name: string; uuid: string }> | undefined; 	}> >;`
- **getindexbyname**: `function getIndexByName( 	libraryUuid: string, 	libraryType: ELIB_LibraryType, 	primaryClassificationName: string, 	secondaryClassificationName?: string, ): Promise<ILIB_ClassificationIndex | undefined>;`
- **getnamebyindex**: `function getNameByIndex( 	classificationIndex: ILIB_ClassificationIndex, ): Promise< 	| { primaryClassificationName: string; secondaryClassificationName?: string | undefined } 	| undefined >;`
- **getnamebyuuid**: `function getNameByUuid( 	libraryUuid: string, 	libraryType: ELIB_LibraryType, 	primaryClassificationUuid: string, 	secondaryClassificationUuid?: string, ): Promise< 	| { primaryClassificationName: string; secondaryClassificationName?: string | undefined } 	| undefined >;`

---


## LIB_Device

Comprehensive library / device class

```typescript
class LIB_Device
```

- **copy**: `function copy( 	deviceUuid: string, 	libraryUuid: string, 	targetLibraryUuid: string, 	targetClassification?: ILIB_ClassificationIndex | Array<string>, 	newDeviceName?: string, ): Promise<string | undefined>;`
- **create**: *(签名过长，请查看详细文档)*
- **delete**: `function delete(deviceUuid: string, libraryUuid: string): Promise<boolean | undefined>;`
- **get**: `function get(deviceUuid: string, libraryUuid?: string): Promise<ILIB_DeviceItem | undefined>;`
- **getbylcscids**: `function getByLcscIds<T extends boolean>( 	lcscIds: string, 	libraryUuid?: string, 	allowMultiMatch?: T, ): Promise<T extends true ? Array<ILIB_DeviceSearchItem> : ILIB_DeviceSearchItem | undefined>;`
- **getbylcscids_1**: `function getByLcscIds( 	lcscIds: Array<string>, 	libraryUuid?: string, 	allowMultiMatch?: boolean, ): Promise<Array<ILIB_DeviceSearchItem>>;`
- **modify**: *(签名过长，请查看详细文档)*
- **search**: `function search( 	key: string, 	libraryUuid?: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	symbolType?: ELIB_SymbolType, 	itemsOfPage?: number, 	page?: number, ): Promise<Array<ILIB_DeviceSearchItem>>;`
- **searchbyproperties**: `function searchByProperties( 	properties: ILIB_DevicePropertiesForSearch, 	libraryUuid?: string, 	classification?: Array<string>, 	symbolType?: ELIB_SymbolType, 	itemsOfPage?: number, 	page?: number, ): Promise<Array<ILIB_DeviceSearchItem>>;`

---


## LIB_Footprint

Comprehensive library / footprint class

```typescript
class LIB_Footprint
```

- **copy**: `function copy( 	footprintUuid: string, 	libraryUuid: string, 	targetLibraryUuid: string, 	targetClassification?: ILIB_ClassificationIndex | Array<string>, 	newFootprintName?: string, ): Promise<string | undefined>;`
- **create**: `function create( 	libraryUuid: string, 	footprintName: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	description?: string, 	otherProperty?: Record<string, boolean | number | string | undefined>, 	model3D?: { name: string; uuid: string; libraryUuid: string }, ): Promise<string | undefined>;`
- **delete**: `function delete(footprintUuid: string, libraryUuid: string): Promise<boolean | undefined>;`
- **get**: `function get(footprintUuid: string, libraryUuid?: string): Promise<ILIB_FootprintItem | undefined>;`
- **getdocumentsource**: `function getDocumentSource( 	footprintUuid: string, 	libraryUuid?: string, ): Promise<string | undefined>;`
- **getrenderimage**: `function getRenderImage(source: { 	footprintUuid: string; 	libraryUuid: string; }): Promise<Blob | undefined>;`
- **modify**: `function modify( 	footprintUuid: string, 	libraryUuid: string, 	footprintName?: string, 	classification?: ILIB_ClassificationIndex | Array<string> | null, 	description?: string | null, 	otherProperty?: Record<string, boolean | number | string | undefined | null>, 	model3D?: { name: string; uuid: string; libraryUuid: string }, ): Promise<boolean>;`
- **openineditor**: `function openInEditor( 	footprintUuid: string, 	libraryUuid: string, 	splitScreenId?: string, ): Promise<string | undefined>;`
- **search**: `function search( 	key: string, 	libraryUuid?: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	itemsOfPage?: number, 	page?: number, ): Promise<Array<ILIB_FootprintSearchItem>>;`
- **searchbyproperties**: `function searchByProperties( 	properties: ILIB_FootprintPropertiesForSearch, 	libraryUuid?: string, ): Promise<Array<ILIB_FootprintSearchItem>>;`
- **updatedocumentsource**: `function updateDocumentSource( 	footprintUuid: string, 	libraryUuid: string, 	documentSource: string, ): Promise<boolean | undefined>;`

---


## LIB_LibrariesList

Comprehensive library / library list class

```typescript
class LIB_LibrariesList
```

- **getalllibrarieslist**: `function getAllLibrariesList(): Promise<Array<ILIB_LibraryInfo>>;`
- **getfavoritelibraryuuid**: `function getFavoriteLibraryUuid(): Promise<string | undefined>;`
- **getpersonallibraryuuid**: `function getPersonalLibraryUuid(): Promise<string | undefined>;`
- **getprojectlibraryuuid**: `function getProjectLibraryUuid(): Promise<string | undefined>;`
- **getsystemlibraryuuid**: `function getSystemLibraryUuid(): Promise<string | undefined>;`
- **registerextendlibrary**: `function registerExtendLibrary( 	title: string, 	libraryFunctions: { 		device?: ILIB_ExtendLibraryDeviceFunctions; 		symbol?: ILIB_ExtendLibrarySymbolFunctions; 		footprint?: ILIB_ExtendLibraryFootprintFunctions; 		cbb?: ILIB_ExtendLibraryCbbFunctions; 		model3d?: ILIB_ExtendLibrary3DModelFunctions; 	}, 	props?: ILIB_RegisterExtendLibraryProps, ): Promise<string | undefined>;`

---


## LIB_PanelLibrary

Comprehensive library / panel library class

```typescript
class LIB_PanelLibrary
```

- **copy**: `function copy( 	panelLibraryUuid: string, 	libraryUuid: string, 	targetLibraryUuid: string, 	targetClassification?: ILIB_ClassificationIndex | Array<string>, 	newPanelLibraryName?: string, ): Promise<string | undefined>;`
- **create**: `function create( 	libraryUuid: string, 	panelLibraryName: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	description?: string, ): Promise<string | undefined>;`
- **delete**: `function delete(panelLibraryUuid: string, libraryUuid: string): Promise<boolean | undefined>;`
- **get**: `function get( 	panelLibraryUuid: string, 	libraryUuid?: string, ): Promise<ILIB_PanelLibraryItem | undefined>;`
- **modify**: `function modify( 	panelLibraryUuid: string, 	libraryUuid: string, 	panelLibraryName?: string, 	classification?: ILIB_ClassificationIndex | Array<string> | null, 	description?: string | null, ): Promise<boolean>;`
- **openineditor**: `function openInEditor( 	panelLibraryUuid: string, 	libraryUuid: string, 	splitScreenId?: string, ): Promise<string | undefined>;`
- **search**: `function search( 	key: string, 	libraryUuid?: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	itemsOfPage?: number, 	page?: number, ): Promise<Array<ILIB_PanelLibrarySearchItem>>;`

---


## LIB_SelectControl

Comprehensive library / selection control class

```typescript
class LIB_SelectControl
```

- **getselectedlibraryrowinfo**: `function getSelectedLibraryRowInfo(): Promise<ILIB_LibraryItem | undefined>;`

---


## LIB_SimulationModel

Comprehensive library / simulation model class

```typescript
class LIB_SimulationModel
```

- **copy**: `function copy( 	simulationModelUuid: string, 	libraryUuid: string, 	targetLibraryUuid: string, 	targetClassification?: Array<string>, 	newSimulationModelName?: string, ): Promise<string | undefined>;`
- **create**: `function create( 	libraryUuid: string, 	model: { modelType: 'Ngspice' } & ( 		| { modelFile: Blob; modelName?: string; modelCategory?: string; modelPin?: string } 		| { modelData: string; modelName?: string; modelCategory?: string; modelPin?: string } 	), 	classification?: Array<string>, 	description?: string, ): Promise<string | undefined>;`
- **delete**: `function delete(simulationModelUuid: string, libraryUuid: string): Promise<boolean | undefined>;`
- **get**: `function get( 	simulationModelUuid: string, 	libraryUuid?: string, ): Promise<ILIB_SimulationModelItem | undefined>;`
- **modify**: `function modify( 	simulationModelUuid: string, 	libraryUuid: string, 	modelProps?: { modelName?: string; modelCategory?: string; modelPin?: string }, 	classification?: Array<string> | null, 	description?: string | null, ): Promise<boolean>;`
- **search**: `function search( 	key: string, 	libraryUuid?: string, 	classification?: Array<string>, 	simulationModelType?: ELIB_SimulationModelType, 	itemsOfPage?: number, 	page?: number, ): Promise<Array<ILIB_SimulationModelSearchItem>>;`

---


## LIB_Symbol

Comprehensive library / symbol class

```typescript
class LIB_Symbol
```

- **copy**: `function copy( 	symbolUuid: string, 	libraryUuid: string, 	targetLibraryUuid: string, 	targetClassification?: ILIB_ClassificationIndex | Array<string>, 	newSymbolName?: string, ): Promise<string | undefined>;`
- **create**: `function create( 	libraryUuid: string, 	symbolName: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	symbolType?: ELIB_SymbolType, 	description?: string, 	otherProperty?: Record<string, boolean | number | string | undefined>, ): Promise<string | undefined>;`
- **delete**: `function delete(symbolUuid: string, libraryUuid: string): Promise<boolean | undefined>;`
- **get**: `function get(symbolUuid: string, libraryUuid?: string): Promise<ILIB_SymbolItem | undefined>;`
- **getdocumentsource**: `function getDocumentSource(symbolUuid: string, libraryUuid?: string): Promise<string | undefined>;`
- **getrenderimage**: `function getRenderImage(source: { 	symbolUuid: string; 	libraryUuid: string; 	subPartName?: string; }): Promise<Blob | undefined>;`
- **modify**: `function modify( 	symbolUuid: string, 	libraryUuid: string, 	symbolName?: string, 	classification?: ILIB_ClassificationIndex | Array<string> | null, 	description?: string | null, 	otherProperty?: Record<string, boolean | number | string | undefined | null>, ): Promise<boolean>;`
- **openineditor**: `function openInEditor( 	symbolUuid: string, 	libraryUuid: string, 	splitScreenId?: string, ): Promise<string | undefined>;`
- **search**: `function search( 	key: string, 	libraryUuid?: string, 	classification?: ILIB_ClassificationIndex | Array<string>, 	symbolType?: ELIB_SymbolType, 	itemsOfPage?: number, 	page?: number, ): Promise<Array<ILIB_SymbolSearchItem>>;`
- **searchbyproperties**: `function searchByProperties( 	properties: ILIB_SymbolPropertiesForSearch, 	libraryUuid?: string, ): Promise<Array<ILIB_SymbolSearchItem>>;`
- **updatedocumentsource**: `function updateDocumentSource( 	symbolUuid: string, 	libraryUuid: string, 	documentSource: string, ): Promise<boolean | undefined>;`

---


## SYS_ClientUrl

System / external request class

```typescript
class SYS_ClientUrl
```

- **request**: `function request( 	url: string, 	method?: 'GET' | 'POST' | 'HEAD' | 'PUT' | 'DELETE' | 'PATCH', 	data?: string | Blob | FormData | URLSearchParams, 	options?: { headers?: { [header: string]: any }; integrity?: string }, 	succeedCallFn?: (data: Response) => void | Promise<void>, ): Promise<Response>;`

---


## SYS_Dialog

System / dialog class

```typescript
class SYS_Dialog
```

- **createdesignportal**: `function createDesignPortal(): IDesignPortal;`
- **showconfirmationmessage**: `function showConfirmationMessage( 	content: string, 	title?: string, 	mainButtonTitle?: string, 	buttonTitle?: string, 	callbackFn?: (mainButtonClicked: boolean) => void, ): void;`
- **showinformationmessage**: `function showInformationMessage(content: string, title?: string, buttonTitle?: string): void;`
- **showinputdialog**: *(签名过长，请查看详细文档)*
- **showselectdialog**: `function showSelectDialog( 	options: Array<string> | Array<{ value: string; displayContent: string }>, 	beforeContent?: string, 	afterContent?: string, 	title?: string, 	defaultOption?: string, 	multiple?: false, 	callbackFn?: (value: string) => void | Promise<void>, ): void;`
- **showselectdialog_1**: `function showSelectDialog( 	options: Array<string> | Array<{ value: string; displayContent: string }>, 	beforeContent?: string, 	afterContent?: string, 	title?: string, 	defaultOption?: Array<string>, 	multiple?: true, 	callbackFn?: (value: Array<string>) => void | Promise<void>, ): void;`

---


## SYS_Environment

System / runtime environment class

```typescript
class SYS_Environment
```

- **geteditorcomplieddate**: `function getEditorCompliedDate(): string;`
- **geteditorcurrentversion**: `function getEditorCurrentVersion(onlySemantic?: boolean): string;`
- **getuserinfo**: `function getUserInfo(): { 	username?: string; 	nickname?: string; 	avatar?: string; 	uuid?: string; 	customerCode?: string; };`
- **isclient**: `function isClient(): boolean;`
- **iseasyedaproedition**: `function isEasyEDAProEdition(): boolean;`
- **iseditorcurrentversiongreaterthanorequal**: `function isEditorCurrentVersionGreaterThanOrEqual(version: string): boolean;`
- **iseditorcurrentversionlessthanorequal**: `function isEditorCurrentVersionLessThanOrEqual(version: string): boolean;`
- **ishalfofflinemode**: `function isHalfOfflineMode(): boolean;`
- **isjlcedaproedition**: `function isJLCEDAProEdition(): boolean;`
- **isofflinemode**: `function isOfflineMode(): boolean;`
- **isonlinemode**: `function isOnlineMode(): boolean;`
- **isproprivateedition**: `function isProPrivateEdition(): boolean;`
- **isweb**: `function isWeb(): boolean;`

---


## SYS_ExternalApi

外部接口注入管理类

```typescript
class SYS_ExternalApi
```

- **register**: `function register( 	namespace: string, 	apiName: string, 	callFn: (...args: any[]) => any | Promise<any>, 	help?: ISYS_ExternalApiHelp, ): void;`
- **unregister**: `function unregister(namespace: string, apiName: string): boolean;`

---


## SYS_FileManager

System / file manager class

```typescript
class SYS_FileManager
```

- **extractlibinfo**: `function extractLibInfo(data: File | Array<File>): Promise<any>;`
- **extractprojectinfo**: `function extractProjectInfo(data: File): Promise<any>;`
- **getcbbfilebycbbuuid**: `function getCbbFileByCbbUuid( 	cbbUuid: string, 	libraryUuid?: string, 	props?: { 		fileName?: string; 		password?: string; 		fileType?: 'epro' | 'epro2'; 		templateSchematicUuid?: string; 		templatePcbUuid?: string; 	}, ): Promise<File | undefined>;`
- **getdevicefilebydeviceuuid**: `function getDeviceFileByDeviceUuid( 	deviceUuid: string | Array<string>, 	libraryUuid?: string, 	fileType?: 'elibz' | 'elibz2', ): Promise<File | undefined>;`
- **getdocumentfile**: `function getDocumentFile( 	fileName?: string, 	password?: string, 	fileType?: 'epro' | 'epro2', ): Promise<File | undefined>;`
- **getdocumentfootprintsources**: `function getDocumentFootprintSources(): Promise< 	Array<{ footprintUuid: string; documentSource: string }> >;`
- **getdocumentsource**: `function getDocumentSource(): Promise<string | undefined>;`
- **getfootprintfilebyfootprintuuid**: `function getFootprintFileByFootprintUuid( 	footprintUuid: string | Array<string>, 	libraryUuid?: string, 	fileType?: 'elibz' | 'elibz2', ): Promise<File | undefined>;`
- **getpanellibraryfilebypanellibraryuuid**: `function getPanelLibraryFileByPanelLibraryUuid( 	panelLibraryUuid: string | Array<string>, 	libraryUuid?: string, 	fileType?: 'elibz' | 'elibz2', ): Promise<File | undefined>;`
- **getprojectfile**: `function getProjectFile( 	fileName?: string, 	password?: string, 	fileType?: 'epro' | 'epro2', ): Promise<File | undefined>;`
- **getprojectfilebyprojectuuid**: `function getProjectFileByProjectUuid( 	projectUuid: string, 	fileName?: string, 	password?: string, 	fileType?: 'epro' | 'epro2', ): Promise<File | undefined>;`
- **getschematicfile**: `function getSchematicFile( 	fileName?: string, 	password?: string, 	fileType?: 'epro' | 'epro2', ): Promise<File | undefined>;`
- **getsymbolfilebysymboluuid**: `function getSymbolFileBySymbolUuid( 	symbolUuid: string | Array<string>, 	libraryUuid?: string, 	fileType?: 'elibz' | 'elibz2', ): Promise<File | undefined>;`
- **importprojectbyprojectfile**: *(签名过长，请查看详细文档)*
- **importprojectbyprojectfile_1**: *(签名过长，请查看详细文档)*
- **setdocumentsource**: `function setDocumentSource(source: string): Promise<boolean>;`

---


## SYS_FileSystem

System / file system interaction class

```typescript
class SYS_FileSystem
```

- **createdirectoryinfilesystem**: `function createDirectoryInFileSystem(folderPath: string): Promise<boolean>;`
- **createobjecturl**: `function createObjectURL(blob: Blob | File): string;`
- **deletefileinfilesystem**: `function deleteFileInFileSystem(uri: string, force?: boolean): Promise<boolean>;`
- **existspathinfilesystem**: `function existsPathInFileSystem(uri: string): Promise<boolean>;`
- **getdocumentspath**: `function getDocumentsPath(): Promise<string>;`
- **getedapath**: `function getEdaPath(): Promise<string>;`
- **getextensionfile**: `function getExtensionFile(uri: string): Promise<File | undefined>;`
- **getlibrariespaths**: `function getLibrariesPaths(): Promise<Array<string>>;`
- **getprojectspaths**: `function getProjectsPaths(): Promise<Array<string>>;`
- **listfilesoffilesystem**: `function listFilesOfFileSystem( 	folderPath: string, 	recursive?: boolean, ): Promise<Array<ISYS_FileSystemFileList>>;`
- **openreadfiledialog**: `function openReadFileDialog( 	filenameExtensions?: string | Array<string>, 	multiFiles?: true, ): Promise<Array<File> | undefined>;`
- **openreadfiledialog_1**: `function openReadFileDialog( 	filenameExtensions?: string | Array<string>, 	multiFiles?: false, ): Promise<File | undefined>;`
- **openreadfilepathdialog**: `function openReadFilePathDialog( 	filenameExtensions?: string | Array<string>, 	multiFiles?: true, ): Promise<Array<string>>;`
- **openreadfilepathdialog_1**: `function openReadFilePathDialog( 	filenameExtensions?: string | Array<string>, 	multiFiles?: false, ): Promise<string | undefined>;`
- **openreadfolderdialog**: `function openReadFolderDialog(): Promise<Array<{ relativePath: string; file: File }>>;`
- **openreadfolderpathdialog**: `function openReadFolderPathDialog(): Promise<string | undefined>;`
- **readfilefromfilesystem**: `function readFileFromFileSystem(uri: string): Promise<File | undefined>;`
- **revokeobjecturl**: `function revokeObjectURL(url: string): void;`
- **savefile**: `function saveFile(fileData: File | Blob, fileName?: string): Promise<void>;`
- **savefiletofilesystem**: `function saveFileToFileSystem( 	uri: string, 	fileData: File | Blob, 	fileName?: string, ): Promise<boolean>;`

---


## SYS_FontManager

System / font manager class

```typescript
class SYS_FontManager
```

- **addfont**: `function addFont(fontName: string): Promise<boolean>;`
- **deletefont**: `function deleteFont(fontName: string): Promise<boolean>;`
- **getfontslist**: `function getFontsList(): Promise<Array<string>>;`

---


## SYS_FormatConversion

System / format conversion (Chameleon) class

```typescript
class SYS_FormatConversion
```

- **convertaltiumdesignerlibrariestoeasyedamultifiles**: `function convertAltiumDesignerLibrariesToEasyEDAMultiFiles( 	file: File | Array<File>, ): Promise<Array<File>>;`
- **convertaltiumdesignerlibrariestoeasyedasinglefile**: `function convertAltiumDesignerLibrariesToEasyEDASingleFile( 	file: File | Array<File>, ): Promise<File | undefined>;`
- **convertdisalibrariestoeasyedamultifiles**: `function convertDisaLibrariesToEasyEDAMultiFiles(file: File | Array<File>): Promise<Array<File>>;`
- **convertdisalibrariestoeasyedasinglefile**: `function convertDisaLibrariesToEasyEDASingleFile( 	file: File | Array<File>, ): Promise<File | undefined>;`

---


## SYS_HeaderMenu

System / header menu class

```typescript
class SYS_HeaderMenu
```

- **insertheadermenus**: `function insertHeaderMenus(headerMenus: ISYS_HeaderMenus): Promise<void>;`
- **insertsystemheadermenuitem**: `function insertSystemHeaderMenuItem( 	env: ESYS_HeaderMenuEnvironment, 	id: Array<string>, 	props: { 		title: string; 		registerFn?: string; 		icon?: string; 		shortcutKey?: TSYS_ShortcutKeys; 		menuItems?: Array<ISYS_HeaderMenuSub1MenuItem | ISYS_HeaderMenuSub2MenuItem | null>; 		insertDividerBefore?: boolean; 		insertDividerAfter?: boolean; 		insertBefore?: string; 		crossDividerWhenInsert?: boolean; 	}, ): Promise<string | undefined>;`
- **removeheadermenus**: `function removeHeaderMenus(): void;`
- **removesystemheadermenuitem**: `function removeSystemHeaderMenuItem( 	id: Array<string>, 	props?: { 		removeTheBeforeDivider?: boolean; 		removeTheAfterDivider?: boolean; 	}, ): Promise<boolean>;`
- **replaceheadermenus**: `function replaceHeaderMenus(headerMenus: ISYS_HeaderMenus): Promise<void>;`

---


## SYS_Help

Help 渐进式披露类

```typescript
class SYS_Help
```

- **help**: `function help( 	namespace?: string, 	className?: string, 	methodName?: string, ): Promise<ISYS_HelpData | Record<string, any> | ISYS_HelpClassSummary | ISYS_HelpMethodDetail>;`

---


## SYS_I18n

System / multilingual class

```typescript
class SYS_I18n
```

- **addlanguagechangedeventlistener**: `function addLanguageChangedEventListener( 	id: string, 	callFn: (newLanguage: string, lastLanguage: string) => void | Promise<void>, 	onlyOnce: boolean, ): void;`
- **getallsupportedlanguages**: `function getAllSupportedLanguages(): Array<string>;`
- **getcurrentlanguage**: `function getCurrentLanguage(): Promise<string>;`
- **importmultilingual**: `function importMultilingual(language: string, source: TSYS_LanguageKeyValuePairs): boolean;`
- **importmultilinguallanguage**: `function importMultilingualLanguage( 	namespace: string, 	language: string, 	source: TSYS_LanguageKeyValuePairs, ): boolean;`
- **importmultilingualnamespace**: `function importMultilingualNamespace( 	namespace: string, 	source: ISYS_MultilingualLanguagesData, ): boolean;`
- **iseventlisteneralreadyexist**: `function isEventListenerAlreadyExist(id: string): boolean;`
- **islanguagesupported**: `function isLanguageSupported(language: string): boolean;`
- **removeeventlistener**: `function removeEventListener(id: string): boolean;`
- **text**: `function text(tag: string, namespace?: string, language?: string, ...args: Array<any>): string;`

---


## SYS_IFrame

System / iframe window class

```typescript
class SYS_IFrame
```

- **closeiframe**: `function closeIFrame(id?: string): Promise<boolean>;`
- **hideiframe**: `function hideIFrame(id?: string): Promise<boolean>;`
- **isiframealreadyexist**: `function isIFrameAlreadyExist(id: string): Promise<boolean>;`
- **openiframe**: `function openIFrame( 	htmlFileName: string, 	width?: number, 	height?: number, 	id?: string, 	props?: { 		maximizeButton?: boolean; 		minimizeButton?: boolean; 		minimizeStyle?: 'collapsed' | 'constricted'; 		buttonCallbackFn?: (button: 'close' | 'minimize' | 'maximize') => void | Promise<void>; 		onBeforeCloseCallFn?: () => boolean | undefined | Promise<boolean | undefined>; 		grayscaleMask?: boolean; 		title?: string; 		x?: number; 		y?: number; 	}, ): Promise<boolean>;`
- **showiframe**: `function showIFrame(id?: string): Promise<boolean>;`

---


## SYS_LoadingAndProgressBar

System / loading and progress bar class

```typescript
class SYS_LoadingAndProgressBar
```

- **destroyloading**: `function destroyLoading(): void;`
- **destroyprogressbar**: `function destroyProgressBar(): void;`
- **showloading**: `function showLoading(): void;`
- **showprogressbar**: `function showProgressBar(progress?: number, title?: string): void;`

---


## SYS_Log

System / log class

```typescript
class SYS_Log
```

- **add**: `function add(message: string, type?: ESYS_LogType): void;`
- **clear**: `function clear(): void;`
- **export**: `function export(types?: ESYS_LogType | Array<ESYS_LogType>): void;`
- **find**: `function find( 	message: 		| string 		| Array< 			| string 			| { 				text: string; 				attr?: { 					id?: string; 					path?: string; 					sheet?: string; 					pcbid?: string; 					type?: string; 				}; 			} 		>, 	types?: ESYS_LogType | Array<ESYS_LogType>, ): Promise<Array<ISYS_LogLine>>;`
- **sort**: `function sort(types?: ESYS_LogType | Array<ESYS_LogType>): Promise<Array<ISYS_LogLine>>;`

---


## SYS_Math

System / math class

```typescript
class SYS_Math
```

- **bboxintersects**: `function bboxIntersects(bbox1: ISYS_MathBBox, bbox2: ISYS_MathBBox): boolean;`
- **calculatearea**: `function calculateArea(polygon: TSYS_MathPolygonInput): number;`
- **calculateperimeter**: `function calculatePerimeter(polygon: TSYS_MathPolygonInput): number;`
- **contains**: `function contains(polygon1: TSYS_MathPolygonInput, polygon2: TSYS_MathPolygonInput): boolean;`
- **containspoint**: `function containsPoint(polygon: TSYS_MathPolygonInput, point: ISYS_MathPoint): boolean;`
- **distancetopoint**: `function distanceToPoint(polygon: TSYS_MathPolygonInput, point: ISYS_MathPoint): number;`
- **getbbox**: `function getBBox(polygon: TSYS_MathPolygonInput): ISYS_MathBBox;`
- **getcentroid**: `function getCentroid(polygon: TSYS_MathPolygonInput): ISYS_MathPoint;`
- **intersection**: `function intersection( 	polygon1: TSYS_MathPolygonInput, 	polygon2: TSYS_MathPolygonInput, ): TSYS_MathPolygonGroup;`
- **intersects**: `function intersects(polygon1: TSYS_MathPolygonInput, polygon2: TSYS_MathPolygonInput): boolean;`
- **rotate**: `function rotate( 	polygon: TSYS_MathPolygonInput, 	angle: number, 	centerX?: number, 	centerY?: number, ): Array<ISYS_MathPoint>;`
- **scale**: `function scale( 	polygon: TSYS_MathPolygonInput, 	scaleX: number, 	scaleY?: number, 	centerX?: number, 	centerY?: number, ): Array<ISYS_MathPoint>;`
- **subtract**: `function subtract( 	polygon1: TSYS_MathPolygonInput, 	polygon2: TSYS_MathPolygonInput, ): TSYS_MathPolygonGroup;`
- **translate**: `function translate(polygon: TSYS_MathPolygonInput, dx: number, dy: number): Array<ISYS_MathPoint>;`
- **union**: `function union( 	polygon1: TSYS_MathPolygonInput, 	polygon2: TSYS_MathPolygonInput, ): TSYS_MathPolygonGroup;`
- **xor**: `function xor( 	polygon1: TSYS_MathPolygonInput, 	polygon2: TSYS_MathPolygonInput, ): TSYS_MathPolygonGroup;`

---


## SYS_Message

System / message notification class

```typescript
class SYS_Message
```

- **removefollowmousetip**: `function removeFollowMouseTip(tip?: string): Promise<void>;`
- **showfollowmousetip**: `function showFollowMouseTip(tip: string, msTimeout?: number): Promise<void>;`
- **showtoastmessage**: `function showToastMessage( 	message: string, 	messageType?: ESYS_ToastMessageType, 	timer?: number, 	bottomPanel?: ESYS_BottomPanelTab, 	buttonTitle?: string, 	buttonCallbackFn?: string, ): void;`

---


## SYS_MessageBox

System / message box class

```typescript
class SYS_MessageBox
```

- **showconfirmationmessage**: `function showConfirmationMessage( 	content: string, 	title?: string, 	mainButtonTitle?: string, 	buttonTitle?: string, 	callbackFn?: (mainButtonClicked: boolean) => void, ): void;`
- **showinformationmessage**: `function showInformationMessage(content: string, title?: string, buttonTitle?: string): void;`

---


## SYS_MessageBus

System / message bus class

```typescript
class SYS_MessageBus
```

- **createprivatemessagebus**: `function createPrivateMessageBus(): void;`
- **publish**: `function publish(topic: string, message: any): void;`
- **publishpublic**: `function publishPublic(topic: string, message: any): void;`
- **pull**: `function pull(topic: string, callbackFn: (message: any) => void): ISYS_MessageBusTask;`
- **pullasync**: `function pullAsync(topic: string): Promise<any>;`
- **pullasyncpublic**: `function pullAsyncPublic(topic: string): Promise<any>;`
- **pullpublic**: `function pullPublic(topic: string, callbackFn: (message: any) => void): ISYS_MessageBusTask;`
- **push**: `function push(topic: string, message: any): void;`
- **pushpublic**: `function pushPublic(topic: string, message: any): void;`
- **removeprivatemessagebus**: `function removePrivateMessageBus(): void;`
- **rpccall**: `function rpcCall(topic: string, message?: any, timeout?: number): Promise<any>;`
- **rpccallpublic**: `function rpcCallPublic(topic: string, message?: any, timeout?: number): Promise<any>;`
- **rpcservice**: `function rpcService(topic: string, callbackFn: (...args: Array<any>) => any | Promise<any>): void;`
- **rpcservicepublic**: `function rpcServicePublic( 	topic: string, 	callbackFn: (...args: Array<any>) => any | Promise<any>, ): void;`
- **subscribe**: `function subscribe(topic: string, callbackFn: (message: any) => void): ISYS_MessageBusTask;`
- **subscribeonce**: `function subscribeOnce(topic: string, callbackFn: (message: any) => void): ISYS_MessageBusTask;`
- **subscribeoncepublic**: `function subscribeOncePublic( 	topic: string, 	callbackFn: (message: any) => void, ): ISYS_MessageBusTask;`
- **subscribepublic**: `function subscribePublic(topic: string, callbackFn: (message: any) => void): ISYS_MessageBusTask;`

---


## SYS_PanelControl

System / panel control class

```typescript
class SYS_PanelControl
```

- **closebottompanel**: `function closeBottomPanel(): void;`
- **closeleftpanel**: `function closeLeftPanel(): void;`
- **closerightpanel**: `function closeRightPanel(): void;`
- **isbottompanellocked**: `function isBottomPanelLocked(): Promise<boolean>;`
- **isleftpanellocked**: `function isLeftPanelLocked(): Promise<boolean>;`
- **isrightpanellocked**: `function isRightPanelLocked(): Promise<boolean>;`
- **openbottompanel**: `function openBottomPanel(tab?: ESYS_BottomPanelTab): void;`
- **openleftpanel**: `function openLeftPanel(tab?: ESYS_LeftPanelTab): void;`
- **openrightpanel**: `function openRightPanel(tab?: ESYS_RightPanelTab): void;`
- **togglebottompanellockstate**: `function toggleBottomPanelLockState(state?: boolean): void;`
- **toggleleftpanellockstate**: `function toggleLeftPanelLockState(state?: boolean): void;`
- **togglerightpanellockstate**: `function toggleRightPanelLockState(state?: boolean): void;`

---


## SYS_RightClickMenu

System / right-click menu class

```typescript
class SYS_RightClickMenu
```

- **changemenu**: `function changeMenu( 	menuId: string, 	menuItems: Array<ISYS_RightClickMenuItem | null>, ): Promise<void>;`

---


## SYS_Setting

System / settings class

```typescript
class SYS_Setting
```

- **getjlccolorsilkenabled**: `function getJLCColorSilkEnabled(): Promise<boolean>;`
- **restoredefault**: `function restoreDefault(): Promise<boolean>;`

---


## SYS_ShortcutKey

System / shortcut key class

```typescript
class SYS_ShortcutKey
```

- **get**: `function get(id: string): ISYS_ShortcutKeyDataWithUserDefinedShortcutKey | undefined;`
- **getall**: `function getAll(): Record<string, ISYS_ShortcutKeyDataWithUserDefinedShortcutKey>;`
- **getshortcutkeys**: `function getShortcutKeys( 	includeSystem?: boolean, ): Promise< 	Array<{ 		shortcutKey: TSYS_ShortcutKeys; 		title: string; 		documentType: Array<ESYS_ShortcutKeyEffectiveEditorRange>; 		scene: Array<ESYS_ShortcutKeyEffectiveEditorScene>; 	}> >;`
- **register**: `function register(id: string, props: ISYS_ShortcutKeyDataWithCallFn): boolean;`
- **registershortcutkey**: `function registerShortcutKey( 	shortcutKey: TSYS_ShortcutKeys, 	title: string, 	callbackFn: (shortcutKey: TSYS_ShortcutKeys) => void | Promise<void>, 	documentType?: Array<ESYS_ShortcutKeyEffectiveEditorRange>, 	scene?: Array<ESYS_ShortcutKeyEffectiveEditorScene>, ): Promise<boolean>;`
- **unregister**: `function unregister(id: string): boolean;`
- **unregistershortcutkey**: `function unregisterShortcutKey(shortcutKey: TSYS_ShortcutKeys): Promise<boolean>;`

---


## SYS_Storage

System / storage class

```typescript
class SYS_Storage
```

- **clearextensionalluserconfigs**: `function clearExtensionAllUserConfigs(): Promise<boolean>;`
- **deleteextensionuserconfig**: `function deleteExtensionUserConfig(key: string): Promise<boolean>;`
- **getextensionalluserconfigs**: `function getExtensionAllUserConfigs(): Record<string, any>;`
- **getextensionuserconfig**: `function getExtensionUserConfig(key: string): any | undefined;`
- **setextensionalluserconfigs**: `function setExtensionAllUserConfigs(configs: Record<string, any>): Promise<boolean>;`
- **setextensionuserconfig**: `function setExtensionUserConfig(key: string, value: any): Promise<boolean>;`

---


## SYS_Timer

System / timer class

```typescript
class SYS_Timer
```

- **clearintervaltimer**: `function clearIntervalTimer(id: string): boolean;`
- **cleartimeouttimer**: `function clearTimeoutTimer(id: string): boolean;`
- **setintervaltimer**: `function setIntervalTimer( 	id: string, 	timeout: number, 	callFn: (...args: any) => void, 	...args: any ): boolean;`
- **settimeouttimer**: `function setTimeoutTimer( 	id: string, 	timeout: number, 	callFn: (...args: any) => void, 	...args: any ): boolean;`

---


## SYS_ToastMessage

System / toast message class

```typescript
class SYS_ToastMessage
```

- **showmessage**: `function showMessage( 	message: string, 	messageType?: ESYS_ToastMessageType, 	timer?: number, 	bottomPanel?: ESYS_BottomPanelTab, 	buttonTitle?: string, 	buttonCallbackFn?: string, ): void;`

---


## SYS_Tool

System / tool class

```typescript
class SYS_Tool
```

- **netlistcomparison**: `function netlistComparison( 	netlist1: string | { projectUuid: string; documentUuid: string } | File, 	netlist2: string | { projectUuid: string; documentUuid: string } | File, ): Promise< 	Array<{ 		type: 'Net' | 'Component'; 		object: string; 		netlist1Name: Array<string>; 		netlist2Name: Array<string>; 	}> >;`
- **pcbcomparison**: `function pcbComparison( 	pcb1: string | { projectUuid: string; pcbUuid: string } | File, 	pcb2: string | { projectUuid: string; pcbUuid: string } | File, 	options?: { 		valUnit?: ESYS_Unit.MIL | ESYS_Unit.MILLIMETER | ESYS_Unit.INCH | ESYS_Unit.CENTIMETER; 		deviation?: number; 		comparisonSize?: number; 	}, ): Promise<ISYS_ComparisonResponse>;`
- **schematiccomparison**: `function schematicComparison( 	schematicUuid1: string, 	schematicUuid2: string, ): Promise<ISYS_ComparisonResponse>;`

---


## SYS_Unit

System / unit class

```typescript
class SYS_Unit
```

- **getfrontenddataunit**: `function getFrontendDataUnit(): Promise<ESYS_Unit | undefined>;`
- **inchtomil**: `function inchToMil(inch: number, numberOfDecimals?: number): number;`
- **inchtomm**: `function inchToMm(inch: number, numberOfDecimals?: number): number;`
- **miltoinch**: `function milToInch(mil: number, numberOfDecimals?: number): number;`
- **miltomm**: `function milToMm(mil: number, numberOfDecimals?: number): number;`
- **mmtoinch**: `function mmToInch(mm: number, numberOfDecimals?: number): number;`
- **mmtomil**: `function mmToMil(mm: number, numberOfDecimals?: number): number;`

---


## SYS_WebSocket

System / WebSocket class

```typescript
class SYS_WebSocket
```

- **close**: `function close(id: string, code?: number, reason?: string, extensionUuid?: string): void;`
- **register**: `function register( 	id: string, 	serviceUri: string, 	receiveMessageCallFn?: (event: MessageEvent<any>) => void | Promise<void>, 	connectedCallFn?: () => void | Promise<void>, 	protocols?: string | Array<string>, ): void;`
- **send**: `function send(id: string, data: string | Blob | BufferSource, extensionUuid?: string): void;`

---


## SYS_Window

System / window class

```typescript
class SYS_Window
```

- **addeventlistener**: `function addEventListener( 	type: ESYS_WindowEventType, 	listener: (ev: any) => any, 	options?: { capture?: boolean; once?: boolean; passive?: boolean; signal?: AbortSignal }, ): ISYS_WindowEventListenerRemovableObject | undefined;`
- **getcurrenttheme**: `function getCurrentTheme(): Promise<ESYS_Theme>;`
- **geturlanchor**: `function getUrlAnchor(): string;`
- **geturlparam**: `function getUrlParam(key: string): string | null;`
- **getviewportsize**: `function getViewportSize(): { width: number; height: number };`
- **hidestartpagequickstartitems**: `function hideStartPageQuickStartItems(items: Array<ESYS_StartPageQuickStartItem>): Promise<boolean>;`
- **hidestartpagesupportfloatbaritems**: `function hideStartPageSupportFloatBarItems(): Promise<boolean>;`
- **open**: `function open(url: string, target?: ESYS_WindowOpenTarget): void;`
- **openui**: `function openUI(uiName: string, args?: Record<string, any>): Promise<void>;`
- **removeeventlistener**: `function removeEventListener(removableObject: ISYS_WindowEventListenerRemovableObject): void;`
- **urlpushstate**: `function urlPushState(url: string): void;`
- **urlreplacestate**: `function urlReplaceState(url: string): void;`

---


