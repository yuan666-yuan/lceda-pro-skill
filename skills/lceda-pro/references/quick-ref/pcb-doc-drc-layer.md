# EasyEDA API 快速参考：PCB_Document / PCB_Drc / PCB_Layer / PCB_Net 等

## PCB_Document

PCB &amp; footprint / document operation class

```typescript
class PCB_Document
```

- **autolayout**: `function autoLayout(): Promise<IPCB_AutoLayoutResult>;`
- **autorouting**: `function autoRouting(props?: IPCB_AutoRoutingProps): Promise<IPCB_AutoRoutingResult>;`
- **clearrouting**: `function clearRouting(type?: 'all' | 'net' | 'connection'): Promise<boolean>;`
- **convertcanvasorigintodataorigin**: `function convertCanvasOriginToDataOrigin(x: number, y: number): Promise<{ x: number; y: number }>;`
- **convertdataorigintocanvasorigin**: `function convertDataOriginToCanvasOrigin(x: number, y: number): Promise<{ x: number; y: number }>;`
- **getcalculatingratlinestatus**: `function getCalculatingRatlineStatus(): Promise< 	EPCB_DocumentRatlineCalculatingActiveStatus | undefined >;`
- **getcanvasorigin**: `function getCanvasOrigin(): Promise<{ offsetX: number; offsetY: number }>;`
- **getcanvasupdatecalculationstatus**: `function getCanvasUpdateCalculationStatus(): Promise< 	EPCB_DocumentCanvasUpdateCalculationActiveStatus | undefined >;`
- **getcurrentfilterconfiguration**: `function getCurrentFilterConfiguration(): Promise<Record<string, any> | undefined>;`
- **getprimitiveatpoint**: `function getPrimitiveAtPoint(x: number, y: number): Promise<IPCB_Primitive | undefined>;`
- **getprimitivesinregion**: `function getPrimitivesInRegion( 	left: number, 	right: number, 	top: number, 	bottom: number, 	leftToRight?: boolean, ): Promise<Array<IPCB_Primitive>>;`
- **importautolayoutjsonfile**: `function importAutoLayoutJsonFile(autoLayoutFile: File): Promise<boolean>;`
- **importautoroutejsonfile**: `function importAutoRouteJsonFile(autoRouteFile: File): Promise<boolean>;`
- **importautoroutesesfile**: `function importAutoRouteSesFile(autoRouteFile: File): Promise<boolean>;`
- **importchanges**: `function importChanges(uuid?: string): Promise<boolean>;`
- **navigatetocoordinates**: `function navigateToCoordinates(x: number, y: number): Promise<boolean>;`
- **navigatetoregion**: `function navigateToRegion( 	left: number, 	right: number, 	top: number, 	bottom: number, ): Promise<boolean>;`
- **save**: `function save(): Promise<boolean>;`
- **setcanvasorigin**: `function setCanvasOrigin(offsetX: number, offsetY: number): Promise<boolean>;`
- **startcalculatingratline**: `function startCalculatingRatline(): Promise<boolean>;`
- **startcanvasupdatecalculation**: `function startCanvasUpdateCalculation(): Promise<boolean>;`
- **stopcalculatingratline**: `function stopCalculatingRatline(): Promise<boolean>;`
- **stopcanvasupdatecalculation**: `function stopCanvasUpdateCalculation(): Promise<boolean>;`
- **triggercanvasupdatecalculation**: `function triggerCanvasUpdateCalculation(): Promise<boolean>;`
- **zoomtoboardoutline**: `function zoomToBoardOutline(): Promise<boolean>;`

---


## PCB_Drc

PCB &amp; footprint / design rule check (DRC) class

```typescript
class PCB_Drc
```

- **addnettoequallengthnetgroup**: `function addNetToEqualLengthNetGroup( 	equalLengthNetGroupName: string, 	net: string | Array<string>, ): Promise<boolean>;`
- **addnettonetclass**: `function addNetToNetClass(netClassName: string, net: string | Array<string>): Promise<boolean>;`
- **addpadpairtopadpairgroup**: `function addPadPairToPadPairGroup( 	padPairGroupName: string, 	padPair: [string, string] | Array<[string, string]>, ): Promise<boolean>;`
- **check**: `function check( 	strict: boolean, 	userInterface: boolean, 	includeVerboseError: false, ): Promise<boolean>;`
- **check_1**: `function check( 	strict: boolean, 	userInterface: boolean, 	includeVerboseError: true, ): Promise<Array<any>>;`
- **createdifferentialpair**: `function createDifferentialPair( 	differentialPairName: string, 	positiveNet: string, 	negativeNet: string, ): Promise<boolean>;`
- **createequallengthnetgroup**: `function createEqualLengthNetGroup( 	equalLengthNetGroupName: string, 	nets: Array<string>, 	color: IPCB_EqualLengthNetGroupItem['color'], ): Promise<boolean>;`
- **createnetclass**: `function createNetClass( 	netClassName: string, 	nets: Array<string>, 	color: IPCB_EqualLengthNetGroupItem['color'], ): Promise<boolean>;`
- **createpadpairgroup**: `function createPadPairGroup( 	padPairGroupName: string, 	padPairs: Array<[string, string]>, ): Promise<boolean>;`
- **deletedifferentialpair**: `function deleteDifferentialPair(differentialPairName: string): Promise<boolean>;`
- **deleteequallengthnetgroup**: `function deleteEqualLengthNetGroup(equalLengthNetGroupName: string): Promise<boolean>;`
- **deletenetclass**: `function deleteNetClass(netClassName: string): Promise<boolean>;`
- **deletepadpairgroup**: `function deletePadPairGroup(padPairGroupName: string): Promise<boolean>;`
- **deleteruleconfiguration**: `function deleteRuleConfiguration(configurationName: string): Promise<boolean>;`
- **getalldifferentialpairs**: `function getAllDifferentialPairs(): Promise<Array<IPCB_DifferentialPairItem> | Record<string, any>>;`
- **getallequallengthnetgroups**: `function getAllEqualLengthNetGroups(): Promise<Array<IPCB_EqualLengthNetGroupItem>>;`
- **getallnetclasses**: `function getAllNetClasses(): Promise<Array<IPCB_NetClassItem>>;`
- **getallpadpairgroups**: `function getAllPadPairGroups(): Promise<Array<IPCB_PadPairGroupItem>>;`
- **getallruleconfigurations**: `function getAllRuleConfigurations(includeSystem?: boolean): Promise<Array<Record<string, any>>>;`
- **getcurrentruleconfiguration**: `function getCurrentRuleConfiguration(): Promise<Record<string, any> | undefined>;`
- **getcurrentruleconfigurationname**: `function getCurrentRuleConfigurationName(): Promise<string | undefined>;`
- **getdefaultruleconfigurationname**: `function getDefaultRuleConfigurationName(): Promise<string | undefined>;`
- **getnetbynetrules**: `function getNetByNetRules(): Promise<Record<string, any>>;`
- **getnetrules**: `function getNetRules(): Promise<Array<Record<string, any>>>;`
- **getpadpairgroupminwirelength**: `function getPadPairGroupMinWireLength( 	padPairGroupName: string, ): Promise<Array<IPCB_PadPairMinWireLengthItem>>;`
- **getrealtimedrcstatus**: `function getRealTimeDrcStatus(): Promise<boolean>;`
- **getregionrules**: `function getRegionRules(): Promise<Array<Record<string, any>>>;`
- **getruleconfiguration**: `function getRuleConfiguration(configurationName: string): Promise<Record<string, any> | undefined>;`
- **modifydifferentialpairname**: `function modifyDifferentialPairName( 	originalDifferentialPairName: string, 	differentialPairName: string, ): Promise<boolean>;`
- **modifydifferentialpairnegativenet**: `function modifyDifferentialPairNegativeNet( 	differentialPairName: string, 	negativeNet: string, ): Promise<boolean>;`
- **modifydifferentialpairpositivenet**: `function modifyDifferentialPairPositiveNet( 	differentialPairName: string, 	positiveNet: string, ): Promise<boolean>;`
- **modifyequallengthnetgroupname**: `function modifyEqualLengthNetGroupName( 	originalEqualLengthNetGroupName: string, 	equalLengthNetGroupName: string, ): Promise<boolean>;`
- **modifynetclassname**: `function modifyNetClassName(originalNetClassName: string, netClassName: string): Promise<boolean>;`
- **modifypadpairgroupname**: `function modifyPadPairGroupName( 	originalPadPairGroupName: string, 	padPairGroupName: string, ): Promise<boolean>;`
- **overwritecurrentruleconfiguration**: `function overwriteCurrentRuleConfiguration( 	ruleConfiguration: Record<string, any>, ): Promise<boolean>;`
- **overwritenetbynetrules**: `function overwriteNetByNetRules(netByNetRules: Record<string, any>): Promise<boolean>;`
- **overwritenetrules**: `function overwriteNetRules(netRules: Array<Record<string, any>>): Promise<boolean>;`
- **overwriteregionrules**: `function overwriteRegionRules(regionRules: Array<Record<string, any>>): Promise<boolean>;`
- **removenetfromequallengthnetgroup**: `function removeNetFromEqualLengthNetGroup( 	equalLengthNetGroupName: string, 	net: string | Array<string>, ): Promise<boolean>;`
- **removenetfromnetclass**: `function removeNetFromNetClass(netClassName: string, net: string | Array<string>): Promise<boolean>;`
- **removepadpairfrompadpairgroup**: `function removePadPairFromPadPairGroup( 	padPairGroupName: string, 	padPair: [string, string] | Array<[string, string]>, ): Promise<boolean>;`
- **renameruleconfiguration**: `function renameRuleConfiguration( 	originalConfigurationName: string, 	configurationName: string, ): Promise<boolean>;`
- **saveruleconfiguration**: `function saveRuleConfiguration( 	ruleConfiguration: Record<string, any>, 	configurationName: string, 	allowOverwrite?: boolean, ): Promise<boolean>;`
- **setasdefaultruleconfiguration**: `function setAsDefaultRuleConfiguration(configurationName: string): Promise<boolean>;`
- **startrealtimedrc**: `function startRealTimeDrc(): Promise<boolean>;`
- **stoprealtimedrc**: `function stopRealTimeDrc(): Promise<boolean>;`

---


## PCB_Event

PCB &amp; footprint / event class

```typescript
class PCB_Event
```

- **addcrossprobeselecteventlistener**: `function addCrossProbeSelectEventListener( 	id: string, 	callFn: (props: any) => void | Promise<void>, ): void;`
- **addimageeventlistener**: `function addImageEventListener( 	id: string, 	callFn: (message: { file?: File; source: 'toolbar' | 'paste' }) => void | Promise<void>, ): boolean;`
- **addmouseeventlistener**: `function addMouseEventListener( 	id: string, 	eventType: 'all' | EPCB_MouseEventType, 	callFn: ( 		eventType: EPCB_MouseEventType, 		props: [ 			{ 				primitiveId: string; 				primitiveType: EPCB_PrimitiveType; 				net?: string; 				designator?: string; 				parentComponentPrimitiveId?: string; 				parentComponentDesignator?: string; 			}, 		], 	) => void | Promise<void>, 	onlyOnce?: boolean, ): void;`
- **addneteventlistener**: `function addNetEventListener( 	id: string, 	eventType: 'all' | EPCB_NetEventType, 	callFn: (eventType: EPCB_NetEventType, props: [{ net: string }]) => void | Promise<void>, 	onlyOnce?: boolean, ): void;`
- **addprimitiveeventlistener**: `function addPrimitiveEventListener( 	id: string, 	eventType: 'all' | EPCB_PrimitiveEventType, 	callFn: ( 		eventType: EPCB_PrimitiveEventType, 		props: [ 			{ 				primitiveId: string; 				primitiveType: EPCB_PrimitiveType; 				net?: string; 				designator?: string; 				parentComponentPrimitiveId?: string; 				parentComponentDesignator?: string; 			}, 		], 	) => void | Promise<void>, 	onlyOnce?: boolean, ): void;`
- **addraytracerengine3dviewcamerachangeeventlistener**: `function addRayTracerEngine3DViewCameraChangeEventListener( 	id: string, 	callFn: (props: { 		position: { x: number; y: number; z: number }; 		rotation: { x: number; y: number; z: number }; 		focalLength: number; 	}) => void | Promise<void>, 	onlyOnce?: boolean, ): void;`
- **addraytracerengine3dviewclickmaterialeventlistener**: `function addRayTracerEngine3DViewClickMaterialEventListener( 	id: string, 	callFn: (props: { materialId: number; material: any }) => void | Promise<void>, 	onlyOnce?: boolean, ): void;`
- **addrealtimedrcresulteventlistener**: `function addRealTimeDrcResultEventListener( 	id: string, 	eventType: 'all', 	callFn: (eventType: undefined, props: [{ drcResult: any }]) => void | Promise<void>, ): void;`
- **iseventlisteneralreadyexist**: `function isEventListenerAlreadyExist(id: string): boolean;`
- **removeeventlistener**: `function removeEventListener(id: string): boolean;`

---


## PCB_ImageTool

PCB 图片工具类

```typescript
class PCB_ImageTool
```

- **processimage**: `function processImage( 	file: File, 	options?: { maxBytes?: number; acceptableBytes?: number }, ): Promise<{ 	file: File; 	dataURL: string; 	width: number; 	height: number; 	actualFormat: string; 	msg: string; }>;`
- **runinsertimagecommand**: `function runInsertImageCommand(): Promise<boolean>;`
- **startplacetruecolorpicture**: `function startPlaceTrueColorPicture(options: { 	imageBlob: Blob; 	width: number; 	height: number; 	unit?: 'mm' | 'mil'; 	fileName: string; }): Promise<boolean>;`
- **startplacevectorimage**: `function startPlaceVectorImage(options: { 	path: string; 	width: number; 	height: number; 	unit?: 'mm' | 'mil'; }): Promise<boolean>;`

---


## PCB_Layer

PCB &amp; footprint / layer operation class

```typescript
class PCB_Layer
```

- **addcustomlayer**: `function addCustomLayer(): Promise<TPCB_LayersOfCustom | undefined>;`
- **deletephysicalstackingconfiguration**: `function deletePhysicalStackingConfiguration( 	configurationName: string, 	physicalProps?: IPCB_SubstratePhysicalProperties, ): Promise<boolean>;`
- **getalllayers**: `function getAllLayers(): Promise<Array<IPCB_LayerItem>>;`
- **getallphysicalstackingconfigurations**: `function getAllPhysicalStackingConfigurations( 	physicalProps?: IPCB_SubstratePhysicalProperties, ): Promise<Array<IPCB_PhysicalStackingConfiguration>>;`
- **getcurrentlayer**: `function getCurrentLayer(): Promise<IPCB_LayerItem | undefined>;`
- **getcurrentphysicalstackingconfiguration**: `function getCurrentPhysicalStackingConfiguration(): Promise< 	IPCB_PhysicalStackingConfiguration | undefined >;`
- **getcurrentphysicalstackingconfigurationname**: `function getCurrentPhysicalStackingConfigurationName(): Promise<string | undefined>;`
- **getdefaultphysicalstackingconfigurationname**: `function getDefaultPhysicalStackingConfigurationName( 	physicalProps?: IPCB_SubstratePhysicalProperties, ): Promise<string | undefined>;`
- **getphysicalstackingconfiguration**: `function getPhysicalStackingConfiguration( 	configurationName: string, 	physicalProps?: IPCB_SubstratePhysicalProperties, ): Promise<IPCB_PhysicalStackingConfiguration | undefined>;`
- **locklayer**: `function lockLayer( 	layer?: TPCB_LayersInTheSelectable | Array<TPCB_LayersInTheSelectable>, ): Promise<boolean>;`
- **modifylayer**: `function modifyLayer( 	layer: TPCB_LayersInTheSelectable, 	property: { 		name?: string; 		type?: TPCB_LayerTypesOfInnerLayer; 		color?: string; 		transparency?: number; 	}, ): Promise<boolean>;`
- **overwritecurrentphysicalstackingconfiguration**: `function overwriteCurrentPhysicalStackingConfiguration( 	physicalStackingConfiguration: IPCB_PhysicalStackingConfiguration, ): Promise<boolean>;`
- **removelayer**: `function removeLayer(layer: TPCB_LayersOfCustom): Promise<boolean>;`
- **renamephysicalstackingconfiguration**: `function renamePhysicalStackingConfiguration( 	originalConfigurationName: string, 	configurationName: string, 	physicalProps?: IPCB_SubstratePhysicalProperties, ): Promise<boolean>;`
- **savephysicalstackingconfiguration**: `function savePhysicalStackingConfiguration( 	physicalStackingConfiguration: IPCB_PhysicalStackingConfiguration, 	configurationName: string, 	physicalProps?: IPCB_SubstratePhysicalProperties, 	allowOverwrite?: boolean, ): Promise<boolean>;`
- **selectlayer**: `function selectLayer(layer: TPCB_LayersInTheSelectable): Promise<boolean>;`
- **setasdefaultphysicalstackingconfiguration**: `function setAsDefaultPhysicalStackingConfiguration( 	configurationName: string, 	physicalProps?: IPCB_SubstratePhysicalProperties, ): Promise<boolean>;`
- **setinactivelayerdisplaymode**: `function setInactiveLayerDisplayMode(displayMode?: EPCB_InactiveLayerDisplayMode): Promise<boolean>;`
- **setinactivelayertransparency**: `function setInactiveLayerTransparency(transparency: number): Promise<boolean>;`
- **setlayercolorconfiguration**: `function setLayerColorConfiguration( 	colorConfiguration: EPCB_LayerColorConfiguration, ): Promise<boolean>;`
- **setlayerinvisible**: `function setLayerInvisible( 	layer?: TPCB_LayersInTheSelectable | Array<TPCB_LayersInTheSelectable>, 	setOtherLayerVisible?: boolean, ): Promise<boolean>;`
- **setlayervisible**: `function setLayerVisible( 	layer?: TPCB_LayersInTheSelectable | Array<TPCB_LayersInTheSelectable>, 	setOtherLayerInvisible?: boolean, ): Promise<boolean>;`
- **setpcbtype**: `function setPcbType(pcbType: EPCB_PcbPlateType): Promise<boolean>;`
- **setthenumberofcopperlayers**: `function setTheNumberOfCopperLayers(numberOfLayers: TPCB_NumberOfCopperLayers): Promise<boolean>;`
- **unlocklayer**: `function unlockLayer( 	layer?: TPCB_LayersInTheSelectable | Array<TPCB_LayersInTheSelectable>, ): Promise<boolean>;`

---


## PCB_ManufactureData

PCB &amp; footprint / manufacture data class

```typescript
class PCB_ManufactureData
```

- **deletebomtemplate**: `function deleteBomTemplate(template: string): Promise<boolean>;`
- **get3dfile**: `function get3DFile( 	fileName?: string, 	fileType?: 'step' | 'obj', 	element?: Array<'Component Model' | 'Via' | 'Silkscreen' | 'Wire In Signal Layer'>, 	modelMode?: 'Outfit' | 'Parts', 	autoGenerateModels?: boolean, ): Promise<File | undefined>;`
- **get3dshellfile**: `function get3DShellFile( 	fileName?: string, 	fileType?: 'stl' | 'step' | 'obj', ): Promise<File | undefined>;`
- **getaltiumdesignerfile**: `function getAltiumDesignerFile(fileName?: string): Promise<File | undefined>;`
- **getautolayoutjsonfile**: `function getAutoLayoutJsonFile(fileName?: string): Promise<File | undefined>;`
- **getautoroutejsonfile**: `function getAutoRouteJsonFile(fileName?: string): Promise<File | undefined>;`
- **getautoroutejsonfileforjrouter**: `function getAutoRouteJsonFileForJRouter(fileName?: string): Promise<File | undefined>;`
- **getbomfile**: `function getBomFile( 	fileName?: string, 	fileType?: 'xlsx' | 'csv', 	template?: string, 	filterOptions?: Array<{ property: string; includeValue: boolean | string }>, 	statistics?: Array<string>, 	property?: Array<string>, 	columns?: Array<IPCB_BomPropertiesTableColumns>, ): Promise<File | undefined>;`
- **getbomtemplatefile**: `function getBomTemplateFile(template: string): Promise<File | undefined>;`
- **getbomtemplates**: `function getBomTemplates(): Promise<Array<string>>;`
- **getdsnfile**: `function getDsnFile(fileName?: string): Promise<File | undefined>;`
- **getdxffile**: `function getDxfFile( 	fileName?: string, 	layers?: Array<{ layerId: EPCB_LayerId; mirror: boolean }>, 	objects?: Array<string>, ): Promise<File | undefined>;`
- **getflyingprobetestfile**: `function getFlyingProbeTestFile(fileName?: string): Promise<File | undefined>;`
- **getgerberfile**: *(签名过长，请查看详细文档)*
- **getidxfile**: `function getIdxFile(fileName?: string): Promise<File | undefined>;`
- **getipc2581cfile**: `function getIpc2581CFile( 	fileName?: string, 	fileType?: 'xml' | 'cvg' | '2581', 	unit?: ESYS_Unit.INCH | ESYS_Unit.MILLIMETER, 	oemNumber?: 'Device' | 'Manufacturer Part' | 'Supplier Part' | 'Comment', ): Promise<File | undefined>;`
- **getipcd356afile**: `function getIpcD356AFile(fileName?: string): Promise<File | undefined>;`
- **getmanufacturedata**: `function getManufactureData(): Promise<File | undefined>;`
- **getnetlistfile**: `function getNetlistFile( 	fileName?: string, 	netlistType?: ESYS_NetlistType, ): Promise<File | undefined>;`
- **getopendatabasedoubleplusfile**: `function getOpenDatabaseDoublePlusFile( 	fileName?: string, 	unit?: ESYS_Unit.INCH | ESYS_Unit.MILLIMETER, 	otherData?: { 		metallizedDrilledHoles?: boolean; 		nonMetallizedDrilledHoles?: boolean; 		drillTable?: boolean; 		flyingProbeTestFile?: boolean; 	}, 	layers?: Array<{ layerId: EPCB_LayerId; mirror: boolean }>, 	objects?: Array<{ objectName: string }>, ): Promise<File | undefined>;`
- **getpadsfile**: `function getPadsFile(fileName?: string): Promise<File | undefined>;`
- **getpcbinfofile**: `function getPcbInfoFile(fileName?: string): Promise<File | undefined>;`
- **getpdffile**: *(签名过长，请查看详细文档)*
- **getpickandplacefile**: `function getPickAndPlaceFile( 	fileName?: string, 	fileType?: 'xlsx' | 'csv', 	unit?: ESYS_Unit.MILLIMETER | ESYS_Unit.MIL, ): Promise<File | undefined>;`
- **gettestpointfile**: `function getTestPointFile(fileName?: string, fileType?: 'xlsx' | 'csv'): Promise<File | undefined>;`
- **place3dshellorder**: `function place3DShellOrder(interactive?: boolean, ignoreWarning?: boolean): Promise<boolean>;`
- **placecomponentsorder**: `function placeComponentsOrder(interactive?: boolean, ignoreWarning?: boolean): Promise<boolean>;`
- **placepcborder**: `function placePcbOrder(interactive?: boolean, ignoreWarning?: boolean): Promise<boolean>;`
- **placesmtcomponentsorder**: `function placeSmtComponentsOrder(interactive?: boolean, ignoreWarning?: boolean): Promise<boolean>;`
- **uploadbomtemplatefile**: `function uploadBomTemplateFile(templateFile: File, template?: string): Promise<string | undefined>;`

---


## PCB_MathPolygon

PCB &amp; footprint / polygon math class

```typescript
class PCB_MathPolygon
```

- **calculatebboxheight**: `function calculateBBoxHeight( 	complexPolygon: TPCB_PolygonSourceArray | Array<TPCB_PolygonSourceArray>, ): number;`
- **calculateheight**: `function calculateHeight( 	complexPolygon: 		| TPCB_PolygonSourceArray 		| Array<TPCB_PolygonSourceArray> 		| IPCB_Polygon 		| IPCB_ComplexPolygon, ): number;`
- **calculatewidth**: `function calculateWidth( 	complexPolygon: 		| TPCB_PolygonSourceArray 		| Array<TPCB_PolygonSourceArray> 		| IPCB_Polygon 		| IPCB_ComplexPolygon, ): number;`
- **convertimagetocomplexpolygon**: `function convertImageToComplexPolygon( 	imageBlob: Blob, 	imageWidth: number, 	imageHeight: number, 	tolerance?: number, 	simplification?: number, 	smoothing?: number, 	despeckling?: number, 	whiteAsBackgroundColor?: boolean, 	inversion?: boolean, ): Promise<IPCB_ComplexPolygon | undefined>;`
- **createcomplexpolygon**: `function createComplexPolygon( 	complexPolygon: 		| TPCB_PolygonSourceArray 		| Array<TPCB_PolygonSourceArray> 		| IPCB_Polygon 		| Array<IPCB_Polygon>, ): IPCB_ComplexPolygon | undefined;`
- **createpolygon**: `function createPolygon(polygon: TPCB_PolygonSourceArray): IPCB_Polygon | undefined;`
- **discretize**: `function discretize( 	polygon: IPCB_Polygon | TPCB_PolygonSourceArray, 	options?: IPCB_DiscretizeOptions, ): Promise<Array<IPCB_DiscretizedPoint> | null>;`
- **disposetrace**: `function disposeTrace(): Promise<void>;`
- **splitpolygon**: `function splitPolygon(...complexPolygons: Array<IPCB_ComplexPolygon>): Array<IPCB_Polygon>;`
- **traceimage**: `function traceImage(options: { 	imageBlob?: Blob; 	imageWidth?: number; 	imageHeight?: number; 	quality?: 'low' | 'high'; 	tolerance?: number; 	simplify?: number; 	smoothness?: number; 	despeckle?: number; 	whiteAsTransparent?: boolean; 	antiphase?: boolean; }): Promise< 	| { path: string; sourcePreviewUrl: string; previewUrl: string; width: number; height: number } 	| undefined >;`

---


## PCB_Net

PCB &amp; footprint / net class

```typescript
class PCB_Net
```

- **getallnetname**: `function getAllNetName(): Promise<Array<string>>;`
- **getallnets**: `function getAllNets(): Promise<Array<IPCB_NetInfo>>;`
- **getallnetsname**: `function getAllNetsName(): Promise<Array<string>>;`
- **getallprimitivesbynet**: `function getAllPrimitivesByNet( 	net: string, 	primitiveTypes?: Array<EPCB_PrimitiveType>, ): Promise<Array<IPCB_Primitive>>;`
- **getnet**: `function getNet(net: string): Promise<IPCB_NetInfo | undefined>;`
- **getnetcolor**: `function getNetColor(net: string): Promise<IPCB_NetInfo['color'] | undefined>;`
- **getnetlength**: `function getNetLength(net: string): Promise<number | undefined>;`
- **getnetlist**: `function getNetlist(type?: ESYS_NetlistType): Promise<string>;`
- **highlightnet**: `function highlightNet(net: string): Promise<boolean>;`
- **selectnet**: `function selectNet(net: string): Promise<boolean>;`
- **setnetcolor**: `function setNetColor(net: string, color: IPCB_NetInfo['color']): Promise<boolean>;`
- **setnetlist**: `function setNetlist(type: ESYS_NetlistType | undefined, netlist: string): Promise<boolean>;`
- **unhighlightallnets**: `function unhighlightAllNets(): Promise<boolean>;`
- **unhighlightnet**: `function unhighlightNet(net: string): Promise<boolean>;`
- **unselectallnets**: `function unselectAllNets(): Promise<boolean>;`
- **unselectnet**: `function unselectNet(net: string): Promise<boolean>;`

---


## PCB_RayTracerEngine

PCB &amp; footprint / ray tracer engine class

```typescript
class PCB_RayTracerEngine
```

- **addsceneelement**: `function addSceneElement(file: Blob): Promise<IPCB_RayTracerSceneElement>;`
- **dispose**: `function dispose(): Promise<void>;`
- **exportimage**: `function exportImage(): Promise<Blob>;`
- **getlightconfigurations**: `function getLightConfigurations(lightName: string): Promise<any>;`
- **getrenderconfigurations**: `function getRenderConfigurations(): Promise<IPCB_RayTracerRenderConfigurations>;`
- **getsceneelements**: `function getSceneElements(): Promise<IPCB_RayTracerSceneElement[]>;`
- **init**: `function init(resourceProvider?: (path: string) => Promise<Blob>): Promise<void>;`
- **pauserender**: `function pauseRender(): Promise<void>;`
- **removesceneelement**: `function removeSceneElement(id: string): Promise<void>;`
- **setrenderconfigurations**: `function setRenderConfigurations(configurations: IPCB_RayTracerRenderConfigurations): Promise<void>;`
- **setsceneelementtransform**: `function setSceneElementTransform( 	id: string, 	transform: IPCB_RayTracerSceneElementTransform, ): Promise<void>;`

---


## PCB_SelectControl

PCB &amp; footprint / selection control class

```typescript
class PCB_SelectControl
```

- **clearselected**: `function clearSelected(): Promise<boolean>;`
- **docrossprobeselect**: `function doCrossProbeSelect( 	components?: Array<string>, 	pins?: Array<string>, 	nets?: Array<string>, 	highlight?: boolean, 	select?: boolean, ): Promise<boolean>;`
- **doselectprimitives**: `function doSelectPrimitives(primitiveIds: string | Array<string>): Promise<boolean>;`
- **getallselectedprimitives**: `function getAllSelectedPrimitives(): Promise<Array<IPCB_Primitive>>;`
- **getallselectedprimitives_primitiveid**: `function getAllSelectedPrimitives_PrimitiveId(): Promise<Array<string>>;`
- **getcurrentmouseposition**: `function getCurrentMousePosition(): Promise<{ x: number; y: number } | undefined>;`
- **getselectedprimitives**: `function getSelectedPrimitives(): Promise<Array<object>>;`

---


## PCB_Tool

PCB / 设计工具类

```typescript
class PCB_Tool
```


---

