# EasyEDA API 快速参考：IPCB_* 图元接口与 PCB_Primitive* 操作

## IPCB_ComplexPolygon

Complex polygon

```typescript
class IPCB_ComplexPolygon
```

- **addsource**: `function addSource( 	complexPolygon: 		| TPCB_PolygonSourceArray 		| Array<TPCB_PolygonSourceArray> 		| IPCB_Polygon 		| Array<IPCB_Polygon>, ): IPCB_ComplexPolygon;`
- **getcenter**: `function getCenter(): Promise<{ x: number; y: number }>;`
- **getsource**: `function getSource(): TPCB_PolygonSourceArray | Array<TPCB_PolygonSourceArray>;`
- **getsourcestrictcomplex**: `function getSourceStrictComplex(): Array<TPCB_PolygonSourceArray>;`
- **topolygon**: `function toPolygon(): Array<IPCB_Polygon>;`

---


## IPCB_Polygon

Single polygon

```typescript
class IPCB_Polygon
```

- **discretize**: `function discretize(options?: IPCB_DiscretizeOptions): Promise<Array<IPCB_DiscretizedPoint> | null>;`
- **getcenter**: `function getCenter(): Promise<{ x: number; y: number }>;`
- **getsource**: `function getSource(): TPCB_PolygonSourceArray;`

---


## IPCB_PrimitiveArc

Arc line primitive

```typescript
class IPCB_PrimitiveArc implements IPCB_Primitive
```

- **done**: `function done(): Promise<IPCB_PrimitiveArc>;`
- **getadjacentprimitives**: `function getAdjacentPrimitives(): Promise< 	Array<IPCB_PrimitiveLine | IPCB_PrimitiveVia | IPCB_PrimitiveArc> >;`
- **getentiretrack**: `function getEntireTrack(includeVias: false): Promise<Array<IPCB_PrimitiveLine | IPCB_PrimitiveArc>>;`
- **getentiretrack_1**: `function getEntireTrack( 	includeVias: true, ): Promise<Array<IPCB_PrimitiveLine | IPCB_PrimitiveArc | IPCB_PrimitiveVia>>;`
- **getstate_arcangle**: `function getState_ArcAngle(): number;`
- **getstate_endx**: `function getState_EndX(): number;`
- **getstate_endy**: `function getState_EndY(): number;`
- **getstate_interactivemode**: `function getState_InteractiveMode(): EPCB_PrimitiveArcInteractiveMode;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfLine;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_net**: `function getState_Net(): string;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_startx**: `function getState_StartX(): number;`
- **getstate_starty**: `function getState_StartY(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveArc>;`
- **setstate_arcangle**: `function setState_ArcAngle(arcAngle: number): IPCB_PrimitiveArc;`
- **setstate_endx**: `function setState_EndX(endX: number): IPCB_PrimitiveArc;`
- **setstate_endy**: `function setState_EndY(endY: number): IPCB_PrimitiveArc;`
- **setstate_interactivemode**: `function setState_InteractiveMode( 	interactiveMode: EPCB_PrimitiveArcInteractiveMode, ): IPCB_PrimitiveArc;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfLine): IPCB_PrimitiveArc;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitiveArc;`
- **setstate_net**: `function setState_Net(net: string): IPCB_PrimitiveArc;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveArc;`
- **setstate_startx**: `function setState_StartX(startX: number): IPCB_PrimitiveArc;`
- **setstate_starty**: `function setState_StartY(startY: number): IPCB_PrimitiveArc;`
- **toasync**: `function toAsync(): IPCB_PrimitiveArc;`
- **tosync**: `function toSync(): IPCB_PrimitiveArc;`

---


## IPCB_PrimitiveAttribute

Property primitive

```typescript
class IPCB_PrimitiveAttribute implements IPCB_Primitive
```

- **_constructor_**: `function constructor( 	layer: TPCB_LayersOfImage, 	x: number | null, 	y: number | null, 	key: string, 	value: string, 	keyVisible: boolean, 	valueVisible: boolean, 	fontFamily: string, 	fontSize: number, 	lineWidth: number, 	alignMode: EPCB_PrimitiveStringAlignMode, 	rotation: number, 	reverse: boolean, 	expansion: number, 	mirror: boolean, 	primitiveLock: boolean, 	primitiveId: string, 	parentPrimitiveId: string, );`
- **done**: `function done(): Promise<IPCB_PrimitiveAttribute>;`
- **getstate_alignmode**: `function getState_AlignMode(): EPCB_PrimitiveStringAlignMode;`
- **getstate_expansion**: `function getState_Expansion(): number;`
- **getstate_fontfamily**: `function getState_FontFamily(): string;`
- **getstate_fontsize**: `function getState_FontSize(): number;`
- **getstate_key**: `function getState_Key(): string;`
- **getstate_keyvisible**: `function getState_KeyVisible(): boolean;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfImage;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_mirror**: `function getState_Mirror(): boolean;`
- **getstate_parentprimitiveid**: `function getState_ParentPrimitiveId(): string;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_reverse**: `function getState_Reverse(): boolean;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_value**: `function getState_Value(): string;`
- **getstate_valuevisible**: `function getState_ValueVisible(): boolean;`
- **getstate_x**: `function getState_X(): number | null;`
- **getstate_y**: `function getState_Y(): number | null;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveAttribute>;`
- **setstate_alignmode**: `function setState_AlignMode(alignMode: EPCB_PrimitiveStringAlignMode): IPCB_PrimitiveAttribute;`
- **setstate_expansion**: `function setState_Expansion(expansion: number): IPCB_PrimitiveAttribute;`
- **setstate_fontfamily**: `function setState_FontFamily(fontFamily: string): IPCB_PrimitiveAttribute;`
- **setstate_fontsize**: `function setState_FontSize(fontSize: number): IPCB_PrimitiveAttribute;`
- **setstate_key**: `function setState_Key(key: string): IPCB_PrimitiveAttribute;`
- **setstate_keyvisible**: `function setState_KeyVisible(keyVisible: boolean): IPCB_PrimitiveAttribute;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfImage): IPCB_PrimitiveAttribute;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitiveAttribute;`
- **setstate_mirror**: `function setState_Mirror(mirror: boolean): IPCB_PrimitiveAttribute;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveAttribute;`
- **setstate_reverse**: `function setState_Reverse(reverse: boolean): IPCB_PrimitiveAttribute;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): IPCB_PrimitiveAttribute;`
- **setstate_value**: `function setState_Value(value: string): IPCB_PrimitiveAttribute;`
- **setstate_valuevisible**: `function setState_ValueVisible(valueVisible: boolean): IPCB_PrimitiveAttribute;`
- **setstate_x**: `function setState_X(x: number): IPCB_PrimitiveAttribute;`
- **setstate_y**: `function setState_Y(y: number): IPCB_PrimitiveAttribute;`
- **toasync**: `function toAsync(): IPCB_PrimitiveAttribute;`
- **tosync**: `function toSync(): IPCB_PrimitiveAttribute;`

---


## IPCB_PrimitiveComponent

Device primitive

```typescript
class IPCB_PrimitiveComponent implements IPCB_Primitive
```

- **done**: `function done(): Promise<IPCB_PrimitiveComponent>;`
- **getallpins**: `function getAllPins(): Promise<Array<IPCB_PrimitiveComponentPad>>;`
- **getstate_addintobom**: `function getState_AddIntoBom(): boolean;`
- **getstate_component**: `function getState_Component(): { libraryUuid: string; uuid: string; name?: string } | undefined;`
- **getstate_designator**: `function getState_Designator(): string | undefined;`
- **getstate_footprint**: `function getState_Footprint(): { libraryUuid: string; uuid: string; name?: string } | undefined;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfComponent;`
- **getstate_manufacturer**: `function getState_Manufacturer(): string | undefined;`
- **getstate_manufacturerid**: `function getState_ManufacturerId(): string | undefined;`
- **getstate_model3d**: `function getState_Model3D(): { libraryUuid: string; uuid: string; name?: string } | undefined;`
- **getstate_name**: `function getState_Name(): string | undefined;`
- **getstate_otherproperty**: `function getState_OtherProperty(): Record<string, string | number | boolean> | undefined;`
- **getstate_pads**: `function getState_Pads(): 	Array<{ primitiveId: string; net: string; padNumber: string }> | undefined;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_supplier**: `function getState_Supplier(): string | undefined;`
- **getstate_supplierid**: `function getState_SupplierId(): string | undefined;`
- **getstate_uniqueid**: `function getState_UniqueId(): string | undefined;`
- **getstate_x**: `function getState_X(): number;`
- **getstate_y**: `function getState_Y(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveComponent>;`
- **setattribute**: `function setAttribute( 	key: string, 	value?: string | number | boolean, 	keyVisible?: boolean, 	valueVisible?: boolean, ): Promise<IPCB_PrimitiveAttribute>;`
- **setstate_addintobom**: `function setState_AddIntoBom(addIntoBom: boolean): IPCB_PrimitiveComponent;`
- **setstate_designator**: `function setState_Designator(designator: string | undefined): IPCB_PrimitiveComponent;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfComponent): IPCB_PrimitiveComponent;`
- **setstate_manufacturer**: `function setState_Manufacturer(manufacturer: string | undefined): IPCB_PrimitiveComponent;`
- **setstate_manufacturerid**: `function setState_ManufacturerId(manufacturerId: string | undefined): IPCB_PrimitiveComponent;`
- **setstate_name**: `function setState_Name(name: string | undefined): IPCB_PrimitiveComponent;`
- **setstate_otherproperty**: `function setState_OtherProperty( 	otherProperty: Record<string, string | number | boolean>, ): IPCB_PrimitiveComponent;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveComponent;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): IPCB_PrimitiveComponent;`
- **setstate_supplier**: `function setState_Supplier(supplier: string | undefined): IPCB_PrimitiveComponent;`
- **setstate_supplierid**: `function setState_SupplierId(supplierId: string | undefined): IPCB_PrimitiveComponent;`
- **setstate_uniqueid**: `function setState_UniqueId(uniqueId: string | undefined): IPCB_PrimitiveComponent;`
- **setstate_x**: `function setState_X(x: number): IPCB_PrimitiveComponent;`
- **setstate_y**: `function setState_Y(y: number): IPCB_PrimitiveComponent;`
- **toasync**: `function toAsync(): IPCB_PrimitiveComponent;`
- **tosync**: `function toSync(): IPCB_PrimitiveComponent;`

---


## IPCB_PrimitiveComponentPad

Device pad primitive

```typescript
class IPCB_PrimitiveComponentPad extends IPCB_PrimitivePad
```

- **done**: `function done(): Promise<IPCB_PrimitiveComponentPad>;`
- **getconnectedprimitives**: `function getConnectedPrimitives( 	onlyCentreConnection: true, ): Promise<Array<IPCB_PrimitiveLine | IPCB_PrimitiveArc | IPCB_PrimitiveVia>>;`
- **getconnectedprimitives_1**: `function getConnectedPrimitives( 	onlyCentreConnection: false, ): Promise< 	Array< 		| IPCB_PrimitiveLine 		| IPCB_PrimitiveArc 		| IPCB_PrimitiveVia 		| IPCB_PrimitivePolyline 		| IPCB_PrimitiveFill 	> >;`
- **getstate_parentcomponentprimitiveid**: `function getState_ParentComponentPrimitiveId(): string;`
- **primitivetype**: `function readonly primitiveType: EPCB_PrimitiveType.COMPONENT_PAD;`
- **setstate_parentcomponentprimitiveid**: `function setState_ParentComponentPrimitiveId(): IPCB_PrimitiveComponentPad;`

---


## IPCB_PrimitiveDimension

Dimension primitive

```typescript
class IPCB_PrimitiveDimension implements IPCB_Primitive
```

- **done**: `function done(): Promise<IPCB_PrimitiveDimension>;`
- **getstate_coordinateset**: `function getState_CoordinateSet(): TPCB_PrimitiveDimensionCoordinateSet;`
- **getstate_dimensiontype**: `function getState_DimensionType(): EPCB_PrimitiveDimensionType;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfDimension;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_precision**: `function getState_Precision(): number;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_textfollow**: `function getState_TextFollow(): 0 | 1;`
- **getstate_unit**: `function getState_Unit(): 	ESYS_Unit.MILLIMETER | ESYS_Unit.CENTIMETER | ESYS_Unit.INCH | ESYS_Unit.MIL;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveDimension>;`
- **setstate_coordinateset**: `function setState_CoordinateSet( 	coordinateSet: TPCB_PrimitiveDimensionCoordinateSet, ): IPCB_PrimitiveDimension;`
- **setstate_dimensiontype**: `function setState_DimensionType( 	dimensionType: EPCB_PrimitiveDimensionType, ): IPCB_PrimitiveDimension;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfDimension): IPCB_PrimitiveDimension;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitiveDimension;`
- **setstate_precision**: `function setState_Precision(precision: number): IPCB_PrimitiveDimension;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveDimension;`
- **setstate_unit**: `function setState_Unit( 	unit: ESYS_Unit.MILLIMETER | ESYS_Unit.CENTIMETER | ESYS_Unit.INCH | ESYS_Unit.MIL, ): IPCB_PrimitiveDimension;`
- **toasync**: `function toAsync(): IPCB_PrimitiveDimension;`
- **tosync**: `function toSync(): IPCB_PrimitiveDimension;`

---


## IPCB_PrimitiveFill

Fill primitive

```typescript
class IPCB_PrimitiveFill implements IPCB_Primitive
```

- **converttopolyline**: `function convertToPolyline(): Promise<IPCB_PrimitivePolyline>;`
- **converttopour**: `function convertToPour(): Promise<IPCB_PrimitivePour>;`
- **converttoregion**: `function convertToRegion(): Promise<IPCB_PrimitiveRegion>;`
- **done**: `function done(): Promise<IPCB_PrimitiveFill>;`
- **getstate_complexpolygon**: `function getState_ComplexPolygon(): IPCB_Polygon;`
- **getstate_fillmode**: `function getState_FillMode(): EPCB_PrimitiveFillMode | undefined;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfFill;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_net**: `function getState_Net(): string | undefined;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveFill>;`
- **setstate_complexpolygon**: `function setState_ComplexPolygon(complexPolygon: IPCB_Polygon): IPCB_PrimitiveFill;`
- **setstate_fillmode**: `function setState_FillMode(fillMode: EPCB_PrimitiveFillMode): IPCB_PrimitiveFill;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfFill): IPCB_PrimitiveFill;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitiveFill;`
- **setstate_net**: `function setState_Net(net: string): IPCB_PrimitiveFill;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveFill;`
- **toasync**: `function toAsync(): IPCB_PrimitiveFill;`
- **tosync**: `function toSync(): IPCB_PrimitiveFill;`

---


## IPCB_PrimitiveImage

Image primitive

```typescript
class IPCB_PrimitiveImage implements IPCB_Primitive
```

- **done**: `function done(): Promise<IPCB_PrimitiveImage>;`
- **getstate_complexpolygon**: `function getState_ComplexPolygon(): TPCB_PolygonSourceArray | Array<TPCB_PolygonSourceArray>;`
- **getstate_height**: `function getState_Height(): number;`
- **getstate_horizonmirror**: `function getState_HorizonMirror(): boolean;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfImage;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_width**: `function getState_Width(): number;`
- **getstate_x**: `function getState_X(): number;`
- **getstate_y**: `function getState_Y(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveImage>;`
- **setstate_height**: `function setState_Height(height: number): IPCB_PrimitiveImage;`
- **setstate_horizonmirror**: `function setState_HorizonMirror(horizonMirror: boolean): IPCB_PrimitiveImage;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfImage): IPCB_PrimitiveImage;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveImage;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): IPCB_PrimitiveImage;`
- **setstate_width**: `function setState_Width(width: number): IPCB_PrimitiveImage;`
- **setstate_x**: `function setState_X(x: number): IPCB_PrimitiveImage;`
- **setstate_y**: `function setState_Y(y: number): IPCB_PrimitiveImage;`
- **toasync**: `function toAsync(): IPCB_PrimitiveImage;`
- **tosync**: `function toSync(): IPCB_PrimitiveImage;`

---


## IPCB_PrimitiveLine

Line primitive

```typescript
class IPCB_PrimitiveLine implements IPCB_Primitive
```

- **done**: `function done(): Promise<IPCB_PrimitiveLine>;`
- **getadjacentprimitives**: `function getAdjacentPrimitives(): Promise< 	Array<IPCB_PrimitiveLine | IPCB_PrimitiveVia | IPCB_PrimitiveArc> >;`
- **getentiretrack**: `function getEntireTrack(includeVias: false): Promise<Array<IPCB_PrimitiveLine | IPCB_PrimitiveArc>>;`
- **getentiretrack_1**: `function getEntireTrack( 	includeVias: true, ): Promise<Array<IPCB_PrimitiveLine | IPCB_PrimitiveArc | IPCB_PrimitiveVia>>;`
- **getstate_endx**: `function getState_EndX(): number;`
- **getstate_endy**: `function getState_EndY(): number;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfLine;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_net**: `function getState_Net(): string;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_startx**: `function getState_StartX(): number;`
- **getstate_starty**: `function getState_StartY(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveLine>;`
- **setstate_endx**: `function setState_EndX(endX: number): IPCB_PrimitiveLine;`
- **setstate_endy**: `function setState_EndY(endY: number): IPCB_PrimitiveLine;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfLine): IPCB_PrimitiveLine;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitiveLine;`
- **setstate_net**: `function setState_Net(net: string): IPCB_PrimitiveLine;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveLine;`
- **setstate_startx**: `function setState_StartX(startX: number): IPCB_PrimitiveLine;`
- **setstate_starty**: `function setState_StartY(startY: number): IPCB_PrimitiveLine;`
- **toasync**: `function toAsync(): IPCB_PrimitiveLine;`
- **tosync**: `function toSync(): IPCB_PrimitiveLine;`

---


## IPCB_PrimitiveObject

Binary embedded object primitive

```typescript
class IPCB_PrimitiveObject implements IPCB_Primitive
```

- **done**: `function done(): Promise<IPCB_PrimitiveObject>;`
- **getstate_binarydata**: `function getState_BinaryData(): string;`
- **getstate_filename**: `function getState_FileName(): string;`
- **getstate_height**: `function getState_Height(): number;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfObject | undefined;`
- **getstate_mirror**: `function getState_Mirror(): boolean;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_topleftx**: `function getState_TopLeftX(): number | undefined;`
- **getstate_toplefty**: `function getState_TopLeftY(): number | undefined;`
- **getstate_width**: `function getState_Width(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveObject>;`
- **setstate_binarydata**: `function setState_BinaryData(binaryData: string): IPCB_PrimitiveObject;`
- **setstate_filename**: `function setState_FileName(fileName: string): IPCB_PrimitiveObject;`
- **setstate_height**: `function setState_Height(height: number): IPCB_PrimitiveObject;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfObject): IPCB_PrimitiveObject;`
- **setstate_mirror**: `function setState_Mirror(mirror: boolean): IPCB_PrimitiveObject;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveObject;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): IPCB_PrimitiveObject;`
- **setstate_topleftx**: `function setState_TopLeftX(topLeftX: number): IPCB_PrimitiveObject;`
- **setstate_toplefty**: `function setState_TopLeftY(topLeftY: number): IPCB_PrimitiveObject;`
- **setstate_width**: `function setState_Width(width: number): IPCB_PrimitiveObject;`
- **toasync**: `function toAsync(): IPCB_PrimitiveObject;`
- **tosync**: `function toSync(): IPCB_PrimitiveObject;`

---


## IPCB_PrimitivePad

Pad primitive

```typescript
class IPCB_PrimitivePad implements IPCB_Primitive
```

- **async**: `function async: boolean;`
- **create**: `function create(): Promise<IPCB_PrimitivePad>;`
- **done**: `function done(): Promise<IPCB_PrimitivePad>;`
- **getstate_heatwelding**: `function getState_HeatWelding(): IPCB_PrimitivePadHeatWelding | null;`
- **getstate_hole**: `function getState_Hole(): TPCB_PrimitivePadHole | null;`
- **getstate_holeoffsetx**: `function getState_HoleOffsetX(): number;`
- **getstate_holeoffsety**: `function getState_HoleOffsetY(): number;`
- **getstate_holerotation**: `function getState_HoleRotation(): number;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfPad;`
- **getstate_metallization**: `function getState_Metallization(): boolean;`
- **getstate_net**: `function getState_Net(): string | undefined;`
- **getstate_pad**: `function getState_Pad(): TPCB_PrimitivePadShape | undefined;`
- **getstate_padnumber**: `function getState_PadNumber(): string;`
- **getstate_padtype**: `function getState_PadType(): EPCB_PrimitivePadType;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_soldermaskandpastemaskexpansion**: `function getState_SolderMaskAndPasteMaskExpansion(): IPCB_PrimitiveSolderMaskAndPasteMaskExpansion | null;`
- **getstate_specialpad**: `function getState_SpecialPad(): TPCB_PrimitiveSpecialPadShape | undefined;`
- **getstate_x**: `function getState_X(): number;`
- **getstate_y**: `function getState_Y(): number;`
- **heatwelding**: `function heatWelding: IPCB_PrimitivePadHeatWelding | null;`
- **hole**: `function hole: TPCB_PrimitivePadHole | null;`
- **holeoffsetx**: `function holeOffsetX: number;`
- **holeoffsety**: `function holeOffsetY: number;`
- **holerotation**: `function holeRotation: number;`
- **isasync**: `function isAsync(): boolean;`
- **layer**: `function layer: TPCB_LayersOfPad;`
- **metallization**: `function metallization: boolean;`
- **net**: `function net?: string;`
- **pad**: `function pad?: TPCB_PrimitivePadShape;`
- **padnumber**: `function padNumber: string;`
- **padtype**: `function padType: EPCB_PrimitivePadType;`
- **primitiveid**: `function primitiveId?: string;`
- **primitivelock**: `function primitiveLock: boolean;`
- **primitivetype**: `function readonly primitiveType: EPCB_PrimitiveType;`
- **reset**: `function reset(): Promise<IPCB_PrimitivePad>;`
- **rotation**: `function rotation: number;`
- **setstate_heatwelding**: `function setState_HeatWelding(heatWelding: IPCB_PrimitivePadHeatWelding | null): IPCB_PrimitivePad;`
- **setstate_hole**: `function setState_Hole(hole: TPCB_PrimitivePadHole): IPCB_PrimitivePad;`
- **setstate_holeoffsetx**: `function setState_HoleOffsetX(holeOffsetX: number): IPCB_PrimitivePad;`
- **setstate_holeoffsety**: `function setState_HoleOffsetY(holeOffsetY: number): IPCB_PrimitivePad;`
- **setstate_holerotation**: `function setState_HoleRotation(holeRotation: number): IPCB_PrimitivePad;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfPad): IPCB_PrimitivePad;`
- **setstate_metallization**: `function setState_Metallization(metallization: boolean): IPCB_PrimitivePad;`
- **setstate_net**: `function setState_Net(net?: string): IPCB_PrimitivePad;`
- **setstate_pad**: `function setState_Pad(pad: TPCB_PrimitivePadShape): IPCB_PrimitivePad;`
- **setstate_padnumber**: `function setState_PadNumber(padNumber: string): IPCB_PrimitivePad;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitivePad;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): IPCB_PrimitivePad;`
- **setstate_soldermaskandpastemaskexpansion**: `function setState_SolderMaskAndPasteMaskExpansion( 	solderMaskAndPasteMaskExpansion: IPCB_PrimitiveSolderMaskAndPasteMaskExpansion | null, ): IPCB_PrimitivePad;`
- **setstate_specialpad**: `function setState_SpecialPad(specialPad: TPCB_PrimitiveSpecialPadShape): IPCB_PrimitivePad;`
- **setstate_x**: `function setState_X(x: number): IPCB_PrimitivePad;`
- **setstate_y**: `function setState_Y(y: number): IPCB_PrimitivePad;`
- **soldermaskandpastemaskexpansion**: `function solderMaskAndPasteMaskExpansion: IPCB_PrimitiveSolderMaskAndPasteMaskExpansion | null;`
- **specialpad**: `function specialPad?: TPCB_PrimitiveSpecialPadShape;`
- **toasync**: `function toAsync(): IPCB_PrimitivePad;`
- **tosync**: `function toSync(): IPCB_PrimitivePad;`
- **x**: `function x: number;`
- **y**: `function y: number;`

---


## IPCB_PrimitivePolyline

Polyline primitive

```typescript
class IPCB_PrimitivePolyline implements IPCB_Primitive
```

- **converttofill**: `function convertToFill(): Promise<IPCB_PrimitiveFill>;`
- **converttopour**: `function convertToPour(): Promise<IPCB_PrimitivePour>;`
- **converttoregion**: `function convertToRegion(): Promise<IPCB_PrimitiveRegion>;`
- **done**: `function done(): Promise<IPCB_PrimitivePolyline>;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfLine;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_net**: `function getState_Net(): string;`
- **getstate_polygon**: `function getState_Polygon(): IPCB_Polygon;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitivePolyline>;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfLine): IPCB_PrimitivePolyline;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitivePolyline;`
- **setstate_net**: `function setState_Net(net: string): IPCB_PrimitivePolyline;`
- **setstate_polygon**: `function setState_Polygon(polygon: IPCB_Polygon): IPCB_PrimitivePolyline;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitivePolyline;`
- **toasync**: `function toAsync(): IPCB_PrimitivePolyline;`
- **tosync**: `function toSync(): IPCB_PrimitivePolyline;`

---


## IPCB_PrimitivePour

Copper border primitive

```typescript
class IPCB_PrimitivePour implements IPCB_Primitive
```

- **converttofill**: `function convertToFill(): Promise<IPCB_PrimitiveFill>;`
- **converttopolyline**: `function convertToPolyline(): Promise<IPCB_PrimitivePolyline>;`
- **converttoregion**: `function convertToRegion(): Promise<IPCB_PrimitiveRegion>;`
- **done**: `function done(): Promise<IPCB_PrimitivePour>;`
- **getcopperregion**: `function getCopperRegion(): Promise<IPCB_PrimitivePoured | undefined>;`
- **getstate_complexpolygon**: `function getState_ComplexPolygon(): IPCB_Polygon;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfCopper;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_net**: `function getState_Net(): string;`
- **getstate_pourfillmethod**: `function getState_PourFillMethod(): any;`
- **getstate_pourname**: `function getState_PourName(): string;`
- **getstate_pourpriority**: `function getState_PourPriority(): number;`
- **getstate_preservesilos**: `function getState_PreserveSilos(): boolean;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **isasync**: `function isAsync(): boolean;`
- **rebuildcopperregion**: `function rebuildCopperRegion(): Promise<IPCB_PrimitivePoured | undefined>;`
- **reset**: `function reset(): Promise<IPCB_PrimitivePour>;`
- **setstate_complexpolygon**: `function setState_ComplexPolygon(complexPolygon: IPCB_Polygon): IPCB_PrimitivePour;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfCopper): IPCB_PrimitivePour;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitivePour;`
- **setstate_net**: `function setState_Net(net: string): IPCB_PrimitivePour;`
- **setstate_pourfillmethod**: `function setState_PourFillMethod(pourFillMethod: EPCB_PrimitivePourFillMethod): IPCB_PrimitivePour;`
- **setstate_pourname**: `function setState_PourName(pourName: string): IPCB_PrimitivePour;`
- **setstate_pourpriority**: `function setState_PourPriority(pourPriority: number): IPCB_PrimitivePour;`
- **setstate_preservesilos**: `function setState_PreserveSilos(preserveSilos: boolean): IPCB_PrimitivePour;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitivePour;`
- **toasync**: `function toAsync(): IPCB_PrimitivePour;`
- **tosync**: `function toSync(): IPCB_PrimitivePour;`

---


## IPCB_PrimitivePoured

Copper fill primitive

```typescript
class IPCB_PrimitivePoured implements IPCB_Primitive
```

- **addsoldermaskfill**: `function addSolderMaskFill( 	pourFillId: IPCB_PrimitivePouredPourFill['id'], ): Promise<IPCB_PrimitiveFill | undefined>;`
- **converttofill**: `function convertToFill( 	pourFillId: IPCB_PrimitivePouredPourFill['id'], ): Promise<IPCB_PrimitiveFill | undefined>;`
- **deletepourfills**: `function deletePourFills( 	pourFillIds: IPCB_PrimitivePouredPourFill['id'] | Array<IPCB_PrimitivePouredPourFill['id']>, ): Promise<boolean>;`
- **getstate_pourfills**: `function getState_PourFills(): Array<IPCB_PrimitivePouredPourFill>;`
- **getstate_pourprimitiveid**: `function getState_PourPrimitiveId(): string;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **reset**: `function reset(): Promise<IPCB_PrimitivePoured>;`

---


## IPCB_PrimitiveRegion

Region primitive

```typescript
class IPCB_PrimitiveRegion implements IPCB_Primitive
```

- **converttofill**: `function convertToFill(): Promise<IPCB_PrimitiveFill>;`
- **converttopolyline**: `function convertToPolyline(): Promise<IPCB_PrimitivePolyline>;`
- **converttopour**: `function convertToPour(): Promise<IPCB_PrimitivePour>;`
- **done**: `function done(): Promise<IPCB_PrimitiveRegion>;`
- **getstate_complexpolygon**: `function getState_ComplexPolygon(): IPCB_Polygon;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfRegion;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_regionname**: `function getState_RegionName(): string | undefined;`
- **getstate_ruletype**: `function getState_RuleType(): Array<EPCB_PrimitiveRegionRuleType>;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveRegion>;`
- **setstate_complexpolygon**: `function setState_ComplexPolygon(complexPolygon: IPCB_Polygon): IPCB_PrimitiveRegion;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfRegion): IPCB_PrimitiveRegion;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitiveRegion;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveRegion;`
- **setstate_regionname**: `function setState_RegionName(regionName?: string): IPCB_PrimitiveRegion;`
- **setstate_ruletype**: `function setState_RuleType(ruleType: Array<EPCB_PrimitiveRegionRuleType>): IPCB_PrimitiveRegion;`
- **toasync**: `function toAsync(): IPCB_PrimitiveRegion;`
- **tosync**: `function toSync(): IPCB_PrimitiveRegion;`

---


## IPCB_PrimitiveString

Text primitive

```typescript
class IPCB_PrimitiveString implements IPCB_Primitive
```

- **_constructor_**: `function constructor( 	layer: TPCB_LayersOfImage, 	x: number, 	y: number, 	text: string, 	fontFamily?: string, 	fontSize?: number, 	lineWidth?: number, 	alignMode?: EPCB_PrimitiveStringAlignMode, 	rotation?: number, 	reverse?: boolean, 	expansion?: number, 	mirror?: boolean, 	primitiveLock?: boolean, 	primitiveId?: string, );`
- **done**: `function done(): Promise<IPCB_PrimitiveString>;`
- **getstate_alignmode**: `function getState_AlignMode(): EPCB_PrimitiveStringAlignMode;`
- **getstate_expansion**: `function getState_Expansion(): number;`
- **getstate_fontfamily**: `function getState_FontFamily(): string;`
- **getstate_fontsize**: `function getState_FontSize(): number;`
- **getstate_layer**: `function getState_Layer(): TPCB_LayersOfImage;`
- **getstate_linewidth**: `function getState_LineWidth(): number;`
- **getstate_mirror**: `function getState_Mirror(): boolean;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_reverse**: `function getState_Reverse(): boolean;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_text**: `function getState_Text(): string;`
- **getstate_x**: `function getState_X(): number;`
- **getstate_y**: `function getState_Y(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveString>;`
- **setstate_alignmode**: `function setState_AlignMode(alignMode: EPCB_PrimitiveStringAlignMode): IPCB_PrimitiveString;`
- **setstate_expansion**: `function setState_Expansion(expansion: number): IPCB_PrimitiveString;`
- **setstate_fontfamily**: `function setState_FontFamily(fontFamily: string): IPCB_PrimitiveString;`
- **setstate_fontsize**: `function setState_FontSize(fontSize: number): IPCB_PrimitiveString;`
- **setstate_layer**: `function setState_Layer(layer: TPCB_LayersOfImage): IPCB_PrimitiveString;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number): IPCB_PrimitiveString;`
- **setstate_mirror**: `function setState_Mirror(mirror: boolean): IPCB_PrimitiveString;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveString;`
- **setstate_reverse**: `function setState_Reverse(reverse: boolean): IPCB_PrimitiveString;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): IPCB_PrimitiveString;`
- **setstate_text**: `function setState_Text(text: string): IPCB_PrimitiveString;`
- **setstate_x**: `function setState_X(x: number): IPCB_PrimitiveString;`
- **setstate_y**: `function setState_Y(y: number): IPCB_PrimitiveString;`
- **toasync**: `function toAsync(): IPCB_PrimitiveString;`
- **tosync**: `function toSync(): IPCB_PrimitiveString;`

---


## IPCB_PrimitiveVia

Via primitive

```typescript
class IPCB_PrimitiveVia implements IPCB_Primitive
```

- **done**: `function done(): Promise<IPCB_PrimitiveVia>;`
- **getadjacentprimitives**: `function getAdjacentPrimitives(): Promise<Array<IPCB_PrimitiveLine | IPCB_PrimitiveArc>>;`
- **getstate_designruleblindvianame**: `function getState_DesignRuleBlindViaName(): string | null;`
- **getstate_diameter**: `function getState_Diameter(): number;`
- **getstate_holediameter**: `function getState_HoleDiameter(): number;`
- **getstate_net**: `function getState_Net(): string;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivelock**: `function getState_PrimitiveLock(): boolean;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): EPCB_PrimitiveType;`
- **getstate_soldermaskexpansion**: `function getState_SolderMaskExpansion(): IPCB_PrimitiveSolderMaskAndPasteMaskExpansion | null;`
- **getstate_viatype**: `function getState_ViaType(): EPCB_PrimitiveViaType;`
- **getstate_x**: `function getState_X(): number;`
- **getstate_y**: `function getState_Y(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<IPCB_PrimitiveVia>;`
- **setstate_designruleblindvianame**: `function setState_DesignRuleBlindViaName(designRuleBlindViaName: string | null): IPCB_PrimitiveVia;`
- **setstate_diameter**: `function setState_Diameter(diameter: number): IPCB_PrimitiveVia;`
- **setstate_holediameter**: `function setState_HoleDiameter(holeDiameter: number): IPCB_PrimitiveVia;`
- **setstate_net**: `function setState_Net(net: string): IPCB_PrimitiveVia;`
- **setstate_primitivelock**: `function setState_PrimitiveLock(primitiveLock: boolean): IPCB_PrimitiveVia;`
- **setstate_soldermaskexpansion**: `function setState_SolderMaskExpansion( 	solderMaskExpansion: IPCB_PrimitiveSolderMaskAndPasteMaskExpansion | null, ): IPCB_PrimitiveVia;`
- **setstate_viatype**: `function setState_ViaType(viaType: EPCB_PrimitiveViaType): IPCB_PrimitiveVia;`
- **setstate_x**: `function setState_X(x: number): IPCB_PrimitiveVia;`
- **setstate_y**: `function setState_Y(y: number): IPCB_PrimitiveVia;`
- **toasync**: `function toAsync(): IPCB_PrimitiveVia;`
- **tosync**: `function toSync(): IPCB_PrimitiveVia;`

---


## PCB_Primitive

PCB &amp; footprint / primitive class

```typescript
class PCB_Primitive
```

- **getprimitiveboardline**: `function getPrimitiveBoardLine( 	primitiveId: string, 	layers?: Array<EPCB_LayerId>, ): Promise<IPCB_ComplexPolygon | undefined>;`
- **getprimitivesbbox**: `function getPrimitivesBBox( 	primitiveIds: Array<string | IPCB_Primitive>, ): Promise<{ minX: number; minY: number; maxX: number; maxY: number } | undefined>;`

---


## PCB_PrimitiveArc

PCB &amp; footprint / arc line primitive class

```typescript
class PCB_PrimitiveArc implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	net: string, 	layer: TPCB_LayersOfLine, 	startX: number, 	startY: number, 	endX: number, 	endY: number, 	arcAngle: number, 	lineWidth?: number, 	interactiveMode?: EPCB_PrimitiveArcInteractiveMode, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveArc | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveArc | Array<string> | Array<IPCB_PrimitiveArc>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveArc | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveArc>>;`
- **getall**: `function getAll( 	net?: string, 	layer?: TPCB_LayersOfLine, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveArc>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	net?: string, 	layer?: TPCB_LayersOfLine, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveArc, 	property: { 		net?: string; 		layer?: TPCB_LayersOfLine; 		startX?: number; 		startY?: number; 		endX?: number; 		endY?: number; 		arcAngle?: number; 		lineWidth?: number; 		interactiveMode?: EPCB_PrimitiveArcInteractiveMode; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveArc | undefined>;`

---


## PCB_PrimitiveAttribute

PCB &amp; footprint / property primitive class

```typescript
class PCB_PrimitiveAttribute implements IPCB_PrimitiveAPI
```

- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveAttribute | Array<string> | Array<IPCB_PrimitiveAttribute>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveAttribute | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveAttribute>>;`
- **getall**: `function getAll( 	parentPrimitiveId?: string, 	layer?: TPCB_LayersOfImage, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveAttribute>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	parentPrimitiveId?: string, 	layer?: TPCB_LayersOfImage, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveAttribute, 	property: { 		layer?: TPCB_LayersOfImage; 		x?: number; 		y?: number; 		key?: string; 		value?: string; 		keyVisible?: boolean; 		valueVisible?: boolean; 		fontFamily?: string; 		fontSize?: number; 		lineWidth?: number; 		alignMode?: EPCB_PrimitiveStringAlignMode; 		rotation?: number; 		reverse?: boolean; 		expansion?: number; 		mirror?: boolean; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveAttribute | undefined>;`

---


## PCB_PrimitiveComponent

PCB &amp; footprint / device primitive class

```typescript
class PCB_PrimitiveComponent implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	component: 		| { libraryUuid: string; uuid: string } 		| ILIB_DeviceItem 		| ILIB_DeviceSearchItem 		| { libraryType: ELIB_LibraryType.FOOTPRINT; libraryUuid: string; uuid: string } 		| ILIB_FootprintItem 		| ILIB_FootprintSearchItem, 	layer: TPCB_LayersOfComponent, 	x: number, 	y: number, 	rotation?: number, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveComponent | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveComponent | Array<string> | Array<IPCB_PrimitiveComponent>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveComponent | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveComponent>>;`
- **getall**: `function getAll( 	layer?: TPCB_LayersOfComponent, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveComponent>>;`
- **getallpinsbyprimitiveid**: `function getAllPinsByPrimitiveId( 	primitiveId: string, ): Promise<Array<IPCB_PrimitiveComponentPad> | undefined>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	layer?: TPCB_LayersOfComponent, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **getallpropertynames**: `function getAllPropertyNames(): Promise<Array<string>>;`
- **modify**: *(签名过长，请查看详细文档)*
- **placecomponentwithmouse**: `function placeComponentWithMouse( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, ): Promise<boolean>;`
- **placefootprintwithmouse**: `function placeFootprintWithMouse( 	footprint: 		{ libraryUuid: string; uuid: string } | ILIB_FootprintItem | ILIB_FootprintSearchItem, 	properties?: Record<string, boolean | number | string | undefined>, ): Promise<boolean>;`

---


## PCB_PrimitiveDimension

PCB &amp; footprint / dimension primitive class

```typescript
class PCB_PrimitiveDimension implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	dimensionType: EPCB_PrimitiveDimensionType, 	coordinateSet: TPCB_PrimitiveDimensionCoordinateSet, 	layer?: TPCB_LayersOfDimension, 	unit?: ESYS_Unit.MILLIMETER | ESYS_Unit.CENTIMETER | ESYS_Unit.INCH | ESYS_Unit.MIL, 	lineWidth?: number, 	precision?: number, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveDimension | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveDimension | Array<string> | Array<IPCB_PrimitiveDimension>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveDimension | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveDimension>>;`
- **getall**: `function getAll( 	layer?: TPCB_LayersOfDimension, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveDimension>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	layer?: TPCB_LayersOfDimension, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveDimension, 	property: { 		dimensionType?: EPCB_PrimitiveDimensionType; 		coordinateSet?: TPCB_PrimitiveDimensionCoordinateSet; 		layer?: TPCB_LayersOfDimension; 		unit?: ESYS_Unit.MILLIMETER | ESYS_Unit.CENTIMETER | ESYS_Unit.INCH | ESYS_Unit.MIL; 		lineWidth?: number; 		precision?: number; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveDimension | undefined>;`

---


## PCB_PrimitiveFill

PCB &amp; footprint / fill primitive class

```typescript
class PCB_PrimitiveFill implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	layer: TPCB_LayersOfFill, 	complexPolygon: IPCB_Polygon, 	net?: string, 	fillMode?: EPCB_PrimitiveFillMode, 	lineWidth?: number, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveFill | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveFill | Array<string> | Array<IPCB_PrimitiveFill>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveFill | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveFill>>;`
- **getall**: `function getAll( 	layer?: TPCB_LayersOfFill, 	net?: string, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveFill>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	layer?: TPCB_LayersOfFill, 	net?: string, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveFill, 	property: { 		layer?: TPCB_LayersOfFill; 		complexPolygon?: IPCB_Polygon; 		net?: string; 		fillMode?: EPCB_PrimitiveFillMode; 		lineWidth?: number; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveFill | undefined>;`

---


## PCB_PrimitiveImage

PCB &amp; footprint / image primitive class

```typescript
class PCB_PrimitiveImage implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	x: number, 	y: number, 	complexPolygon: 		| TPCB_PolygonSourceArray 		| Array<TPCB_PolygonSourceArray> 		| IPCB_Polygon 		| IPCB_ComplexPolygon, 	layer: TPCB_LayersOfImage, 	width?: number, 	height?: number, 	rotation?: number, 	horizonMirror?: boolean, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveImage | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveImage | Array<string> | Array<IPCB_PrimitiveImage>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveImage | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveImage>>;`
- **getall**: `function getAll( 	layer?: TPCB_LayersOfImage, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveImage>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	layer?: TPCB_LayersOfImage, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveImage, 	property: { 		x?: number; 		y?: number; 		layer?: TPCB_LayersOfImage; 		width?: number; 		height?: number; 		rotation?: number; 		horizonMirror?: boolean; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveImage | undefined>;`

---


## PCB_PrimitiveLine

PCB &amp; footprint / line primitive class

```typescript
class PCB_PrimitiveLine implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	net: string, 	layer: TPCB_LayersOfLine, 	startX: number, 	startY: number, 	endX: number, 	endY: number, 	lineWidth?: number, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveLine | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveLine | Array<string> | Array<IPCB_PrimitiveLine>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveLine | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveLine>>;`
- **getall**: `function getAll( 	net?: string, 	layer?: TPCB_LayersOfLine, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveLine>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	net?: string, 	layer?: TPCB_LayersOfLine, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveLine, 	property: { 		net?: string; 		layer?: TPCB_LayersOfLine; 		startX?: number; 		startY?: number; 		endX?: number; 		endY?: number; 		lineWidth?: number; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveLine | undefined>;`

---


## PCB_PrimitiveObject

PCB &amp; footprint / binary embedded object primitive class

```typescript
class PCB_PrimitiveObject implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	layer: TPCB_LayersOfObject, 	topLeftX: number, 	topLeftY: number, 	binaryData: string, 	width: number, 	height: number, 	rotation?: number, 	mirror?: boolean, 	fileName?: string, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveObject | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveObject | Array<string> | Array<IPCB_PrimitiveObject>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveObject | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveObject>>;`
- **getall**: `function getAll( 	layer?: TPCB_LayersOfObject, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveObject>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	layer?: TPCB_LayersOfObject, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveObject, 	property: { 		layer?: TPCB_LayersOfObject; 		topLeftX?: number; 		topLeftY?: number; 		binaryData?: string; 		width?: number; 		height?: number; 		rotation?: number; 		mirror?: boolean; 		fileName?: string; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveObject | undefined>;`

---


## PCB_PrimitivePad

PCB &amp; footprint / pad primitive class

```typescript
class PCB_PrimitivePad implements IPCB_PrimitiveAPI
```

- **create**: *(签名过长，请查看详细文档)*
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitivePad | Array<string> | Array<IPCB_PrimitivePad>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitivePad | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitivePad>>;`
- **getall**: `function getAll( 	layer?: TPCB_LayersOfPad, 	net?: string, 	primitiveLock?: boolean, 	padType?: EPCB_PrimitivePadType, ): Promise<Array<IPCB_PrimitivePad>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	layer?: TPCB_LayersOfPad, 	net?: string, 	primitiveLock?: boolean, 	padType?: EPCB_PrimitivePadType, ): Promise<Array<string>>;`
- **modify**: *(签名过长，请查看详细文档)*

---


## PCB_PrimitivePolyline

PCB &amp; footprint / polyline primitive class

```typescript
class PCB_PrimitivePolyline implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	net: string, 	layer: TPCB_LayersOfLine, 	polygon: IPCB_Polygon, 	lineWidth?: number, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitivePolyline | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitivePolyline | Array<string> | Array<IPCB_PrimitivePolyline>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitivePolyline | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitivePolyline>>;`
- **getall**: `function getAll( 	net?: string, 	layer?: TPCB_LayersOfLine, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitivePolyline>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	net?: string, 	layer?: TPCB_LayersOfLine, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitivePolyline, 	property: { 		net?: string; 		layer?: TPCB_LayersOfLine; 		polygon?: IPCB_Polygon; 		lineWidth?: number; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitivePolyline | undefined>;`

---


## PCB_PrimitivePour

PCB &amp; footprint / copper border primitive class

```typescript
class PCB_PrimitivePour implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	net: string, 	layer: TPCB_LayersOfCopper, 	complexPolygon: IPCB_Polygon, 	pourFillMethod?: EPCB_PrimitivePourFillMethod, 	preserveSilos?: boolean, 	pourName?: string, 	pourPriority?: number, 	lineWidth?: number, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitivePour | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitivePour | Array<string> | Array<IPCB_PrimitivePour>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitivePour | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitivePour>>;`
- **getall**: `function getAll( 	net?: string, 	layer?: TPCB_LayersOfCopper, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitivePour>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	net?: string, 	layer?: TPCB_LayersOfCopper, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitivePour, 	property: { 		net?: string; 		layer?: TPCB_LayersOfCopper; 		complexPolygon?: IPCB_Polygon; 		pourFillMethod?: EPCB_PrimitivePourFillMethod; 		preserveSilos?: boolean; 		pourName?: string; 		pourPriority?: number; 		lineWidth?: number; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitivePour | undefined>;`

---


## PCB_PrimitivePoured

PCB &amp; footprint / copper fill primitive class

```typescript
class PCB_PrimitivePoured implements IPCB_PrimitiveAPI
```

- **delete**: `function delete(primitiveIds: string | IPCB_PrimitivePoured | Array<string> | Array<IPCB_PrimitivePoured>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitivePoured | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitivePoured>>;`
- **getall**: `function getAll(): Promise<Array<IPCB_PrimitivePoured>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`

---


## PCB_PrimitiveRegion

PCB &amp; footprint / forbidden region and constrained region primitive class

```typescript
class PCB_PrimitiveRegion implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	layer: TPCB_LayersOfRegion, 	complexPolygon: IPCB_Polygon, 	ruleType?: Array<EPCB_PrimitiveRegionRuleType>, 	regionName?: string, 	lineWidth?: number, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveRegion | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveRegion | Array<string> | Array<IPCB_PrimitiveRegion>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveRegion | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveRegion>>;`
- **getall**: `function getAll( 	layer?: TPCB_LayersOfRegion, 	ruleType?: Array<EPCB_PrimitiveRegionRuleType>, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveRegion>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	layer?: TPCB_LayersOfRegion, 	ruleType?: Array<EPCB_PrimitiveRegionRuleType>, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveRegion, 	property: { 		layer?: TPCB_LayersOfRegion; 		complexPolygon?: IPCB_Polygon; 		ruleType?: Array<EPCB_PrimitiveRegionRuleType>; 		regionName?: string; 		lineWidth?: number; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveRegion | undefined>;`

---


## PCB_PrimitiveString

PCB &amp; footprint / text primitive class

```typescript
class PCB_PrimitiveString implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	layer: TPCB_LayersOfImage, 	x: number, 	y: number, 	text: string, 	fontFamily: string, 	fontSize: number, 	lineWidth: number, 	alignMode: EPCB_PrimitiveStringAlignMode, 	rotation: number, 	reverse: boolean, 	expansion: number, 	mirror: boolean, 	primitiveLock: boolean, ): Promise<IPCB_PrimitiveString | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveString | Array<string> | Array<IPCB_PrimitiveString>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveString | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveString>>;`
- **getall**: `function getAll( 	layer?: TPCB_LayersOfImage, 	primitiveLock?: boolean, ): Promise<Array<IPCB_PrimitiveString>>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	layer?: TPCB_LayersOfImage, 	primitiveLock?: boolean, ): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveString, 	property: { 		layer?: TPCB_LayersOfImage; 		x?: number; 		y?: number; 		text?: string; 		fontFamily?: string; 		fontSize?: number; 		lineWidth?: number; 		alignMode?: EPCB_PrimitiveStringAlignMode; 		rotation?: number; 		reverse?: boolean; 		expansion?: number; 		mirror?: boolean; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveString | undefined>;`

---


## PCB_PrimitiveVia

PCB &amp; footprint / via primitive class

```typescript
class PCB_PrimitiveVia implements IPCB_PrimitiveAPI
```

- **create**: `function create( 	net: string, 	x: number, 	y: number, 	holeDiameter: number, 	diameter: number, 	viaType?: EPCB_PrimitiveViaType, 	designRuleBlindViaName?: string | null, 	solderMaskExpansion?: IPCB_PrimitiveSolderMaskAndPasteMaskExpansion | null, 	primitiveLock?: boolean, ): Promise<IPCB_PrimitiveVia | undefined>;`
- **delete**: `function delete(primitiveIds: string | IPCB_PrimitiveVia | Array<string> | Array<IPCB_PrimitiveVia>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<IPCB_PrimitiveVia | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<IPCB_PrimitiveVia>>;`
- **getall**: `function getAll(net?: string, primitiveLock?: boolean): Promise<Array<IPCB_PrimitiveVia>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(net?: string, primitiveLock?: boolean): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | IPCB_PrimitiveVia, 	property: { 		net?: string; 		x?: number; 		y?: number; 		holeDiameter?: number; 		diameter?: number; 		viaType?: EPCB_PrimitiveViaType; 		designRuleBlindViaName?: string | null; 		solderMaskExpansion?: IPCB_PrimitiveSolderMaskAndPasteMaskExpansion | null; 		primitiveLock?: boolean; 	}, ): Promise<IPCB_PrimitiveVia | undefined>;`

---

