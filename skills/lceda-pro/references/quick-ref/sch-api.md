# EasyEDA API 快速参考：ISCH_* 与 SCH_* 原理图及 Source API

## ISCH_PrimitiveArc

Arc primitive

```typescript
class ISCH_PrimitiveArc implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitiveArc>;`
- **getstate_color**: `function getState_Color(): string | null;`
- **getstate_endx**: `function getState_EndX(): number;`
- **getstate_endy**: `function getState_EndY(): number;`
- **getstate_fillcolor**: `function getState_FillColor(): string | null;`
- **getstate_linetype**: `function getState_LineType(): ESCH_PrimitiveLineType | null;`
- **getstate_linewidth**: `function getState_LineWidth(): number | null;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **getstate_referencex**: `function getState_ReferenceX(): number;`
- **getstate_referencey**: `function getState_ReferenceY(): number;`
- **getstate_startx**: `function getState_StartX(): number;`
- **getstate_starty**: `function getState_StartY(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<ISCH_PrimitiveArc>;`
- **setstate_color**: `function setState_Color(color: string | null): ISCH_PrimitiveArc;`
- **setstate_endx**: `function setState_EndX(endX: number): ISCH_PrimitiveArc;`
- **setstate_endy**: `function setState_EndY(endY: number): ISCH_PrimitiveArc;`
- **setstate_fillcolor**: `function setState_FillColor(fillColor: string | null): ISCH_PrimitiveArc;`
- **setstate_linetype**: `function setState_LineType(lineType: ESCH_PrimitiveLineType | null): ISCH_PrimitiveArc;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number | null): ISCH_PrimitiveArc;`
- **setstate_referencex**: `function setState_ReferenceX(referenceX: number): ISCH_PrimitiveArc;`
- **setstate_referencey**: `function setState_ReferenceY(referenceY: number): ISCH_PrimitiveArc;`
- **setstate_startx**: `function setState_StartX(startX: number): ISCH_PrimitiveArc;`
- **setstate_starty**: `function setState_StartY(startY: number): ISCH_PrimitiveArc;`
- **toasync**: `function toAsync(): ISCH_PrimitiveArc;`
- **tosync**: `function toSync(): ISCH_PrimitiveArc;`

---


## ISCH_PrimitiveAttribute

Property primitive

```typescript
class ISCH_PrimitiveAttribute implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitiveAttribute>;`
- **getstate_alignmode**: `function getState_AlignMode(): ESCH_PrimitiveTextAlignMode | null;`
- **getstate_bold**: `function getState_Bold(): boolean | null;`
- **getstate_color**: `function getState_Color(): string | null;`
- **getstate_fillcolor**: `function getState_FillColor(): string | null;`
- **getstate_fontname**: `function getState_FontName(): string | null;`
- **getstate_fontsize**: `function getState_FontSize(): number | null;`
- **getstate_italic**: `function getState_Italic(): boolean | null;`
- **getstate_key**: `function getState_Key(): string;`
- **getstate_keyvisible**: `function getState_KeyVisible(): boolean | null;`
- **getstate_parentprimitiveid**: `function getState_ParentPrimitiveId(): string;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number | null;`
- **getstate_underline**: `function getState_UnderLine(): boolean | null;`
- **getstate_value**: `function getState_Value(): string;`
- **getstate_valuevisible**: `function getState_ValueVisible(): boolean | null;`
- **getstate_x**: `function getState_X(): number | null;`
- **getstate_y**: `function getState_Y(): number | null;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<ISCH_PrimitiveAttribute>;`
- **setstate_alignmode**: `function setState_AlignMode(alignMode: ESCH_PrimitiveTextAlignMode | null): ISCH_PrimitiveAttribute;`
- **setstate_bold**: `function setState_Bold(bold: boolean | null): ISCH_PrimitiveAttribute;`
- **setstate_color**: `function setState_Color(color: string | null): ISCH_PrimitiveAttribute;`
- **setstate_fillcolor**: `function setState_FillColor(fillColor: string | null): ISCH_PrimitiveAttribute;`
- **setstate_fontname**: `function setState_FontName(fontName: string | null): ISCH_PrimitiveAttribute;`
- **setstate_fontsize**: `function setState_FontSize(fontSize: number | null): ISCH_PrimitiveAttribute;`
- **setstate_italic**: `function setState_Italic(italic: boolean | null): ISCH_PrimitiveAttribute;`
- **setstate_key**: `function setState_Key(key: string): ISCH_PrimitiveAttribute;`
- **setstate_keyvisible**: `function setState_KeyVisible(keyVisible: boolean | null): ISCH_PrimitiveAttribute;`
- **setstate_rotation**: `function setState_Rotation(rotation: number | null): ISCH_PrimitiveAttribute;`
- **setstate_underline**: `function setState_UnderLine(underLine: boolean | null): ISCH_PrimitiveAttribute;`
- **setstate_value**: `function setState_Value(value: string): ISCH_PrimitiveAttribute;`
- **setstate_valuevisible**: `function setState_ValueVisible(valueVisible: boolean | null): ISCH_PrimitiveAttribute;`
- **setstate_x**: `function setState_X(x: number | null): ISCH_PrimitiveAttribute;`
- **setstate_y**: `function setState_Y(y: number | null): ISCH_PrimitiveAttribute;`
- **toasync**: `function toAsync(): ISCH_PrimitiveAttribute;`
- **tosync**: `function toSync(): ISCH_PrimitiveAttribute;`

---


## ISCH_PrimitiveBus

Bus primitive

```typescript
class ISCH_PrimitiveBus implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitiveBus>;`
- **getstate_busname**: `function getState_BusName(): string;`
- **getstate_color**: `function getState_Color(): string | null;`
- **getstate_line**: `function getState_Line(): Array<number> | Array<Array<number>>;`
- **getstate_linetype**: `function getState_LineType(): ESCH_PrimitiveLineType | null;`
- **getstate_linewidth**: `function getState_LineWidth(): number | null;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **isasync**: `function isAsync(): boolean;`
- **setstate_busname**: `function setState_BusName(busName: string): ISCH_PrimitiveBus;`
- **setstate_color**: `function setState_Color(color: string | null): ISCH_PrimitiveBus;`
- **setstate_line**: `function setState_Line(line: Array<number> | Array<Array<number>>): ISCH_PrimitiveBus;`
- **setstate_linetype**: `function setState_LineType(lineType: ESCH_PrimitiveLineType | null): ISCH_PrimitiveBus;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number | null): ISCH_PrimitiveBus;`
- **toasync**: `function toAsync(): ISCH_PrimitiveBus;`
- **tosync**: `function toSync(): ISCH_PrimitiveBus;`

---


## ISCH_PrimitiveCbbSymbolComponent

Reuse block symbol primitive

```typescript
class ISCH_PrimitiveCbbSymbolComponent extends ISCH_PrimitiveComponent
```

- **done**: `function done(): Promise<ISCH_PrimitiveCbbSymbolComponent>;`
- **getstate_cbb**: `function getState_Cbb(): { libraryUuid: string; uuid: string };`
- **getstate_cbbsymbol**: `function getState_CbbSymbol(): { 	libraryUuid: string; 	cbbUuid: string; 	uuid?: string; 	name?: string; };`
- **reset**: `function reset(): Promise<ISCH_PrimitiveCbbSymbolComponent>;`

---


## ISCH_PrimitiveCircle

Circle primitive

```typescript
class ISCH_PrimitiveCircle implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitiveCircle>;`
- **getstate_centerx**: `function getState_CenterX(): number;`
- **getstate_centery**: `function getState_CenterY(): number;`
- **getstate_color**: `function getState_Color(): string | null;`
- **getstate_fillcolor**: `function getState_FillColor(): string | null;`
- **getstate_fillstyle**: `function getState_FillStyle(): ESCH_PrimitiveFillStyle | null;`
- **getstate_linetype**: `function getState_LineType(): ESCH_PrimitiveLineType | null;`
- **getstate_linewidth**: `function getState_LineWidth(): number | null;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **getstate_radius**: `function getState_Radius(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<ISCH_PrimitiveCircle>;`
- **setstate_centerx**: `function setState_CenterX(centerX: number): ISCH_PrimitiveCircle;`
- **setstate_centery**: `function setState_CenterY(centerY: number): ISCH_PrimitiveCircle;`
- **setstate_color**: `function setState_Color(color: string | null): ISCH_PrimitiveCircle;`
- **setstate_fillcolor**: `function setState_FillColor(fillColor: string | null): ISCH_PrimitiveCircle;`
- **setstate_fillstyle**: `function setState_FillStyle(fillStyle: ESCH_PrimitiveFillStyle | null): ISCH_PrimitiveCircle;`
- **setstate_linetype**: `function setState_LineType(lineType: ESCH_PrimitiveLineType | null): ISCH_PrimitiveCircle;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number | null): ISCH_PrimitiveCircle;`
- **setstate_radius**: `function setState_Radius(radius: number): ISCH_PrimitiveCircle;`
- **toasync**: `function toAsync(): ISCH_PrimitiveCircle;`
- **tosync**: `function toSync(): ISCH_PrimitiveCircle;`

---


## ISCH_PrimitiveComponent

Device primitive

```typescript
class ISCH_PrimitiveComponent implements ISCH_Primitive
```

- **async**: `function async: boolean;`
- **designator**: `function designator?: string;`
- **done**: `function done(): Promise<ISCH_PrimitiveComponent>;`
- **getallpins**: `function getAllPins(): Promise<Array<ISCH_PrimitiveComponentPin> | undefined>;`
- **getstate_addintobom**: `function getState_AddIntoBom(): boolean | undefined;`
- **getstate_addintopcb**: `function getState_AddIntoPcb(): boolean | undefined;`
- **getstate_component**: `function getState_Component(): { libraryUuid: string; uuid: string; name?: string } | undefined;`
- **getstate_componenttype**: `function getState_ComponentType(): ESCH_PrimitiveComponentType;`
- **getstate_designator**: `function getState_Designator(): string | undefined;`
- **getstate_footprint**: `function getState_Footprint(): { libraryUuid: string; uuid: string; name?: string } | undefined;`
- **getstate_manufacturer**: `function getState_Manufacturer(): string | undefined;`
- **getstate_manufacturerid**: `function getState_ManufacturerId(): string | undefined;`
- **getstate_mirror**: `function getState_Mirror(): boolean;`
- **getstate_name**: `function getState_Name(): string | undefined;`
- **getstate_net**: `function getState_Net(): string | undefined;`
- **getstate_otherproperty**: `function getState_OtherProperty(): Record<string, string | number | boolean> | undefined;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_subpartname**: `function getState_SubPartName(): string | undefined;`
- **getstate_supplier**: `function getState_Supplier(): string | undefined;`
- **getstate_supplierid**: `function getState_SupplierId(): string | undefined;`
- **getstate_symbol**: `function getState_Symbol(): { libraryUuid: string; uuid: string; name?: string } | undefined;`
- **getstate_uniqueid**: `function getState_UniqueId(): string | undefined;`
- **getstate_x**: `function getState_X(): number;`
- **getstate_y**: `function getState_Y(): number;`
- **isasync**: `function isAsync(): boolean;`
- **mirror**: `function mirror: boolean;`
- **name**: `function name?: string;`
- **otherproperty**: `function otherProperty?: Record<string, string | number | boolean>;`
- **primitiveid**: `function primitiveId?: string;`
- **reset**: `function reset(): Promise<ISCH_PrimitiveComponent>;`
- **rotation**: `function rotation: number;`
- **setstate_addintobom**: `function setState_AddIntoBom(addIntoBom: boolean | undefined): ISCH_PrimitiveComponent;`
- **setstate_addintopcb**: `function setState_AddIntoPcb(addIntoPcb: boolean | undefined): ISCH_PrimitiveComponent;`
- **setstate_designator**: `function setState_Designator(designator: string | undefined): ISCH_PrimitiveComponent;`
- **setstate_manufacturer**: `function setState_Manufacturer(manufacturer: string | undefined): ISCH_PrimitiveComponent;`
- **setstate_manufacturerid**: `function setState_ManufacturerId(manufacturerId: string | undefined): ISCH_PrimitiveComponent;`
- **setstate_mirror**: `function setState_Mirror(mirror: boolean): ISCH_PrimitiveComponent;`
- **setstate_name**: `function setState_Name(name: string | undefined): ISCH_PrimitiveComponent;`
- **setstate_net**: `function setState_Net(net: string | undefined): ISCH_PrimitiveComponent;`
- **setstate_otherproperty**: `function setState_OtherProperty( 	otherProperty: Record<string, string | number | boolean>, ): ISCH_PrimitiveComponent;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): ISCH_PrimitiveComponent;`
- **setstate_supplier**: `function setState_Supplier(supplier: string | undefined): ISCH_PrimitiveComponent;`
- **setstate_supplierid**: `function setState_SupplierId(supplierId: string | undefined): ISCH_PrimitiveComponent;`
- **setstate_uniqueid**: `function setState_UniqueId(uniqueId: string | undefined): ISCH_PrimitiveComponent;`
- **setstate_x**: `function setState_X(x: number): ISCH_PrimitiveComponent;`
- **setstate_y**: `function setState_Y(y: number): ISCH_PrimitiveComponent;`
- **toasync**: `function toAsync(): ISCH_PrimitiveComponent;`
- **tosync**: `function toSync(): ISCH_PrimitiveComponent;`
- **x**: `function x: number;`
- **y**: `function y: number;`

---


## ISCH_PrimitiveComponentPin

Device pin primitive

```typescript
class ISCH_PrimitiveComponentPin extends ISCH_PrimitivePin
```

- **done**: `function done(): Promise<ISCH_PrimitiveComponentPin>;`
- **primitivetype**: `function readonly primitiveType: ESCH_PrimitiveType.COMPONENT_PIN;`

---


## ISCH_PrimitiveObject

Binary embedded object primitive

```typescript
class ISCH_PrimitiveObject implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitiveObject>;`
- **getstate_content**: `function getState_Content(): File | string;`
- **getstate_filename**: `function getState_FileName(): string;`
- **getstate_height**: `function getState_Height(): number;`
- **getstate_mirror**: `function getState_Mirror(): boolean;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_startx**: `function getState_StartX(): number;`
- **getstate_starty**: `function getState_StartY(): number;`
- **getstate_width**: `function getState_Width(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<ISCH_PrimitiveObject>;`
- **setstate_content**: `function setState_Content(content: File | string): ISCH_PrimitiveObject;`
- **setstate_filename**: `function setState_FileName(fileName: string): ISCH_PrimitiveObject;`
- **setstate_height**: `function setState_Height(height: number): ISCH_PrimitiveObject;`
- **setstate_mirror**: `function setState_Mirror(mirror: boolean): ISCH_PrimitiveObject;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): ISCH_PrimitiveObject;`
- **setstate_startx**: `function setState_StartX(startX: number): ISCH_PrimitiveObject;`
- **setstate_starty**: `function setState_StartY(startY: number): ISCH_PrimitiveObject;`
- **setstate_width**: `function setState_Width(width: number): ISCH_PrimitiveObject;`
- **toasync**: `function toAsync(): ISCH_PrimitiveObject;`
- **tosync**: `function toSync(): ISCH_PrimitiveObject;`

---


## ISCH_PrimitivePin

Pin primitive

```typescript
class ISCH_PrimitivePin implements ISCH_Primitive
```

- **async**: `function async: boolean;`
- **done**: `function done(): Promise<ISCH_PrimitivePin>;`
- **getstate_noconnected**: `function getState_NoConnected(): boolean | undefined;`
- **getstate_otherproperty**: `function getState_OtherProperty(): Record<string, string | number | boolean> | undefined;`
- **getstate_pincolor**: `function getState_PinColor(): string | null;`
- **getstate_pinlength**: `function getState_PinLength(): number;`
- **getstate_pinname**: `function getState_PinName(): string;`
- **getstate_pinnumber**: `function getState_PinNumber(): string;`
- **getstate_pinshape**: `function getState_PinShape(): ESCH_PrimitivePinShape;`
- **getstate_pintype**: `function getState_pinType(): ESCH_PrimitivePinType;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_x**: `function getState_X(): number;`
- **getstate_y**: `function getState_Y(): number;`
- **isasync**: `function isAsync(): boolean;`
- **noconnected**: `function noConnected?: boolean;`
- **otherproperty**: `function otherProperty?: Record<string, string | number | boolean>;`
- **pincolor**: `function pinColor: string | null;`
- **pinlength**: `function pinLength: number;`
- **pinname**: `function pinName: string;`
- **pinnumber**: `function pinNumber: string;`
- **pinshape**: `function pinShape: ESCH_PrimitivePinShape;`
- **pintype**: `function pinType: ESCH_PrimitivePinType;`
- **primitiveid**: `function primitiveId?: string;`
- **primitivetype**: `function readonly primitiveType: ESCH_PrimitiveType;`
- **reset**: `function reset(): Promise<ISCH_PrimitivePin>;`
- **rotation**: `function rotation: number;`
- **setstate_noconnected**: `function setState_NoConnected(noConnected: boolean): ISCH_PrimitivePin;`
- **setstate_otherproperty**: `function setState_OtherProperty( 	otherProperty: Record<string, string | number | boolean>, ): ISCH_PrimitivePin;`
- **setstate_pincolor**: `function setState_PinColor(pinColor: string | null): ISCH_PrimitivePin;`
- **setstate_pinlength**: `function setState_PinLength(pinLength: number): ISCH_PrimitivePin;`
- **setstate_pinname**: `function setState_PinName(pinName: string): ISCH_PrimitivePin;`
- **setstate_pinnumber**: `function setState_PinNumber(pinNumber: string): ISCH_PrimitivePin;`
- **setstate_pinshape**: `function setState_PinShape(pinShape: ESCH_PrimitivePinShape): ISCH_PrimitivePin;`
- **setstate_pintype**: `function setState_PinType(pinType: ESCH_PrimitivePinType): ISCH_PrimitivePin;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): ISCH_PrimitivePin;`
- **setstate_x**: `function setState_X(x: number): ISCH_PrimitivePin;`
- **setstate_y**: `function setState_Y(y: number): ISCH_PrimitivePin;`
- **toasync**: `function toAsync(): ISCH_PrimitivePin;`
- **tosync**: `function toSync(): ISCH_PrimitivePin;`
- **x**: `function x: number;`
- **y**: `function y: number;`

---


## ISCH_PrimitivePolygon

Polygon (polyline) primitive

```typescript
class ISCH_PrimitivePolygon implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitivePolygon>;`
- **getstate_color**: `function getState_Color(): string | null;`
- **getstate_fillcolor**: `function getState_FillColor(): string | null;`
- **getstate_line**: `function getState_Line(): Array<number>;`
- **getstate_linetype**: `function getState_LineType(): ESCH_PrimitiveLineType | null;`
- **getstate_linewidth**: `function getState_LineWidth(): number | null;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<ISCH_PrimitivePolygon>;`
- **setstate_color**: `function setState_Color(color: string | null): ISCH_PrimitivePolygon;`
- **setstate_fillcolor**: `function setState_FillColor(fillColor: string | null): ISCH_PrimitivePolygon;`
- **setstate_line**: `function setState_Line(line: Array<number>): ISCH_PrimitivePolygon;`
- **setstate_linetype**: `function setState_LineType(lineType: ESCH_PrimitiveLineType | null): ISCH_PrimitivePolygon;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number | null): ISCH_PrimitivePolygon;`
- **toasync**: `function toAsync(): ISCH_PrimitivePolygon;`
- **tosync**: `function toSync(): ISCH_PrimitivePolygon;`

---


## ISCH_PrimitiveRectangle

Rectangle primitive

```typescript
class ISCH_PrimitiveRectangle implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitiveRectangle>;`
- **getstate_color**: `function getState_Color(): string | null;`
- **getstate_cornerradius**: `function getState_CornerRadius(): number;`
- **getstate_fillcolor**: `function getState_FillColor(): string | null;`
- **getstate_fillstyle**: `function getState_FillStyle(): ESCH_PrimitiveFillStyle | null;`
- **getstate_height**: `function getState_Height(): number;`
- **getstate_linetype**: `function getState_LineType(): ESCH_PrimitiveLineType | null;`
- **getstate_linewidth**: `function getState_LineWidth(): number | null;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_topleftx**: `function getState_TopLeftX(): number;`
- **getstate_toplefty**: `function getState_TopLeftY(): number;`
- **getstate_width**: `function getState_Width(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<ISCH_PrimitiveRectangle>;`
- **setstate_color**: `function setState_Color(color: string | null): ISCH_PrimitiveRectangle;`
- **setstate_cornerradius**: `function setState_CornerRadius(cornerRadius: number): ISCH_PrimitiveRectangle;`
- **setstate_fillcolor**: `function setState_FillColor(fillColor: string | null): ISCH_PrimitiveRectangle;`
- **setstate_fillstyle**: `function setState_FillStyle(fillStyle: ESCH_PrimitiveFillStyle | null): ISCH_PrimitiveRectangle;`
- **setstate_height**: `function setState_Height(height: number): ISCH_PrimitiveRectangle;`
- **setstate_linetype**: `function setState_LineType(lineType: ESCH_PrimitiveLineType | null): ISCH_PrimitiveRectangle;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number | null): ISCH_PrimitiveRectangle;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): ISCH_PrimitiveRectangle;`
- **setstate_topleftx**: `function setState_TopLeftX(topLeftX: number): ISCH_PrimitiveRectangle;`
- **setstate_toplefty**: `function setState_TopLeftY(topLeftY: number): ISCH_PrimitiveRectangle;`
- **setstate_width**: `function setState_Width(width: number): ISCH_PrimitiveRectangle;`
- **toasync**: `function toAsync(): ISCH_PrimitiveRectangle;`
- **tosync**: `function toSync(): ISCH_PrimitiveRectangle;`

---


## ISCH_PrimitiveText

Text primitive

```typescript
class ISCH_PrimitiveText implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitiveText>;`
- **getstate_alignmode**: `function getState_AlignMode(): ESCH_PrimitiveTextAlignMode;`
- **getstate_bold**: `function getState_Bold(): boolean;`
- **getstate_content**: `function getState_Content(): string;`
- **getstate_fontname**: `function getState_FontName(): string | null;`
- **getstate_fontsize**: `function getState_FontSize(): number | null;`
- **getstate_italic**: `function getState_Italic(): boolean;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **getstate_rotation**: `function getState_Rotation(): number;`
- **getstate_textcolor**: `function getState_TextColor(): string | null;`
- **getstate_underline**: `function getState_UnderLine(): boolean;`
- **getstate_x**: `function getState_X(): number;`
- **getstate_y**: `function getState_Y(): number;`
- **isasync**: `function isAsync(): boolean;`
- **reset**: `function reset(): Promise<ISCH_PrimitiveText>;`
- **setstate_alignmode**: `function setState_AlignMode(alignMode: ESCH_PrimitiveTextAlignMode): ISCH_PrimitiveText;`
- **setstate_bold**: `function setState_Bold(bold: boolean): ISCH_PrimitiveText;`
- **setstate_content**: `function setState_Content(content: string): ISCH_PrimitiveText;`
- **setstate_fontname**: `function setState_FontName(fontName: string | null): ISCH_PrimitiveText;`
- **setstate_fontsize**: `function setState_FontSize(fontSize: number | null): ISCH_PrimitiveText;`
- **setstate_italic**: `function setState_Italic(italic: boolean): ISCH_PrimitiveText;`
- **setstate_rotation**: `function setState_Rotation(rotation: number): ISCH_PrimitiveText;`
- **setstate_textcolor**: `function setState_TextColor(textColor: string | null): ISCH_PrimitiveText;`
- **setstate_underline**: `function setState_UnderLine(underLine: boolean): ISCH_PrimitiveText;`
- **setstate_x**: `function setState_X(x: number): ISCH_PrimitiveText;`
- **setstate_y**: `function setState_Y(y: number): ISCH_PrimitiveText;`
- **toasync**: `function toAsync(): ISCH_PrimitiveText;`
- **tosync**: `function toSync(): ISCH_PrimitiveText;`

---


## ISCH_PrimitiveWire

Wire primitive

```typescript
class ISCH_PrimitiveWire implements ISCH_Primitive
```

- **done**: `function done(): Promise<ISCH_PrimitiveWire>;`
- **getstate_color**: `function getState_Color(): string | null;`
- **getstate_line**: `function getState_Line(): Array<number> | Array<Array<number>>;`
- **getstate_linetype**: `function getState_LineType(): ESCH_PrimitiveLineType | null;`
- **getstate_linewidth**: `function getState_LineWidth(): number | null;`
- **getstate_net**: `function getState_Net(): string;`
- **getstate_primitiveid**: `function getState_PrimitiveId(): string;`
- **getstate_primitivetype**: `function getState_PrimitiveType(): ESCH_PrimitiveType;`
- **isasync**: `function isAsync(): boolean;`
- **setstate_color**: `function setState_Color(color: string | null): ISCH_PrimitiveWire;`
- **setstate_line**: `function setState_Line(line: Array<number> | Array<Array<number>>): ISCH_PrimitiveWire;`
- **setstate_linetype**: `function setState_LineType(lineType: ESCH_PrimitiveLineType | null): ISCH_PrimitiveWire;`
- **setstate_linewidth**: `function setState_LineWidth(lineWidth: number | null): ISCH_PrimitiveWire;`
- **setstate_net**: `function setState_Net(net: string): ISCH_PrimitiveWire;`
- **toasync**: `function toAsync(): ISCH_PrimitiveWire;`
- **tosync**: `function toSync(): ISCH_PrimitiveWire;`

---


## SCH_Document

Schematic &amp; symbol / document operation class

```typescript
class SCH_Document
```

- **autolayout**: `function autoLayout(props?: { 	uuids?: Array<string>; 	netlist?: { 		component: Record< 			string, 			{ 				pinInfoMap: Record< 					string, 					{ name: string; number: string; net: string; props: { 'Pin Number': string } } 				>; 			} 		>; 	}; 	designatorDeviceTypeMap?: Record< 		string, 		| 'resistor' 		| 'capacitor' 		| 'inductive' 		| 'diode' 		| 'triode' 		| 'oscillator' 		| 'chip' 		| 'otherDevice' 	>; }): Promise<any>;`
- **autorouting**: `function autoRouting(props?: { 	uuids?: Array<string>; 	netlist?: { 		component: Record< 			string, 			{ 				pinInfoMap: Record< 					string, 					{ name: string; number: string; net: string; props: { 'Pin Number': string } } 				>; 			} 		>; 	}; 	designatorDeviceTypeMap?: Record< 		string, 		| 'resistor' 		| 'capacitor' 		| 'inductive' 		| 'diode' 		| 'triode' 		| 'oscillator' 		| 'chip' 		| 'otherDevice' 	>; }): Promise<any>;`
- **getcurrentfilterconfiguration**: `function getCurrentFilterConfiguration(): Promise<Record<string, boolean> | undefined>;`
- **getprimitiveatpoint**: `function getPrimitiveAtPoint(x: number, y: number): Promise<ISCH_Primitive | undefined>;`
- **getprimitivesinregion**: `function getPrimitivesInRegion( 	left: number, 	right: number, 	top: number, 	bottom: number, ): Promise<Array<ISCH_Primitive>>;`
- **importchanges**: `function importChanges(): Promise<boolean>;`
- **navigatetocoordinates**: `function navigateToCoordinates(x: number, y: number): Promise<boolean>;`
- **navigatetoregion**: `function navigateToRegion( 	left: number, 	right: number, 	top: number, 	bottom: number, ): Promise<boolean>;`
- **save**: `function save(): Promise<boolean>;`

---


## SCH_Drc

Schematic &amp; symbol / design rule check (DRC) class

```typescript
class SCH_Drc
```

- **check**: `function check( 	strict: boolean, 	userInterface: boolean, 	includeVerboseError: false, ): Promise<boolean>;`
- **check_1**: `function check( 	strict: boolean, 	userInterface: boolean, 	includeVerboseError: true, ): Promise<Array<ISCH_DrcError>>;`

---


## SCH_Event

Schematic &amp; symbol / event class

```typescript
class SCH_Event
```

- **addmouseeventlistener**: `function addMouseEventListener( 	id: string, 	eventType: 'all' | ESCH_MouseEventType, 	callFn: (eventType: ESCH_MouseEventType) => void | Promise<void>, 	onlyOnce?: boolean, ): void;`
- **addprimitiveeventlistener**: `function addPrimitiveEventListener( 	id: string, 	eventType: 'all' | ESCH_PrimitiveEventType, 	callFn: ( 		eventType: ESCH_PrimitiveEventType, 		props: { primitiveIds: Array<string> }, 	) => void | Promise<void>, 	onlyOnce?: boolean, ): void;`
- **addsimulationenginepulleventlistener**: `function addSimulationEnginePullEventListener( 	id: string, 	eventType: 'all', 	callFn: ( 		eventType: 			ESCH_DynamicSimulationEnginePullEventType | ESCH_SpiceSimulationEnginePullEventType, 		props: Record<string, any>, 	) => void | Promise<void>, ): void;`
- **iseventlisteneralreadyexist**: `function isEventListenerAlreadyExist(id: string): boolean;`
- **removeeventlistener**: `function removeEventListener(id: string): boolean;`

---


## SCH_ManufactureData

Schematic &amp; symbol / manufacture data class

```typescript
class SCH_ManufactureData
```

- **deletebomtemplate**: `function deleteBomTemplate(template: string): Promise<boolean>;`
- **getassemblyvariantsconfigs**: `function getAssemblyVariantsConfigs(): Promise<Array<{ text: string; value: string }>>;`
- **getbomfile**: `function getBomFile( 	fileName?: string, 	fileType?: 'xlsx' | 'csv', 	template?: string, 	filterOptions?: Array<{ property: string; includeValue: boolean | string }>, 	statistics?: Array<string>, 	property?: Array<string>, 	columns?: Array<IPCB_BomPropertiesTableColumns>, 	assemblyVariantsConfig?: { text: string; value: string }, ): Promise<File | undefined>;`
- **getbomtemplatefile**: `function getBomTemplateFile(template: string): Promise<File | undefined>;`
- **getbomtemplates**: `function getBomTemplates(): Promise<Array<string>>;`
- **getexportdocumentfile**: *(签名过长，请查看详细文档)*
- **getnetlistfile**: `function getNetlistFile( 	fileName?: string, 	netlistType?: ESYS_NetlistType, ): Promise<File | undefined>;`
- **getpngfile**: `function getPngFile( 	fileName?: string, 	resolution?: ISCH_ExportPngResolution, ): Promise<File | undefined>;`
- **getsimulationnetlistfile**: `function getSimulationNetlistFile( 	fileName?: string, 	netlistType?: ESCH_SimulationNetlistType, ): Promise<File | undefined>;`
- **getsvgfile**: `function getSvgFile(fileName?: string): Promise<File | undefined>;`
- **placecomponentsorder**: `function placeComponentsOrder(interactive?: boolean, ignoreWarning?: boolean): Promise<boolean>;`
- **placesmtcomponentsorder**: `function placeSmtComponentsOrder(interactive?: boolean, ignoreWarning?: boolean): Promise<boolean>;`
- **uploadbomtemplatefile**: `function uploadBomTemplateFile(templateFile: File, template?: string): Promise<string | undefined>;`

---


## SCH_Net

Schematic &amp; symbol / net class

```typescript
class SCH_Net
```

- **getallnets**: `function getAllNets(): Promise<Array<ISCH_NetInfo>>;`
- **getallnetsname**: `function getAllNetsName(): Promise<Array<string>>;`
- **getcurrentprojectallnets**: `function getCurrentProjectAllNets(): Promise<Array<ISCH_ProjectNetInfo>>;`
- **getnet**: `function getNet(net: string): Promise<ISCH_NetInfo | undefined>;`

---


## SCH_Netlist

Schematic &amp; symbol / netlist class

```typescript
class SCH_Netlist
```

- **getnetlist**: `function getNetlist(type?: ESYS_NetlistType): Promise<string>;`
- **setnetlist**: `function setNetlist(type: ESYS_NetlistType | undefined, netlist: string): Promise<void>;`

---


## SCH_Primitive

Schematic &amp; symbol / primitive class

```typescript
class SCH_Primitive
```

- **getprimitivebyprimitiveid**: `function getPrimitiveByPrimitiveId(id: string): Promise<ISCH_Primitive | undefined>;`
- **getprimitivesbbox**: `function getPrimitivesBBox( 	primitiveIds: Array<string | ISCH_Primitive>, ): Promise<{ minX: number; minY: number; maxX: number; maxY: number } | undefined>;`
- **getprimitivesbyprimitiveid**: `function getPrimitivesByPrimitiveId(ids: Array<string>): Promise<Array<ISCH_Primitive>>;`
- **getprimitivetypebyprimitiveid**: `function getPrimitiveTypeByPrimitiveId(id: string): Promise<ESCH_PrimitiveType | undefined>;`

---


## SCH_PrimitiveArc

Schematic &amp; symbol / arc primitive class

```typescript
class SCH_PrimitiveArc implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	startX: number, 	startY: number, 	referenceX: number, 	referenceY: number, 	endX: number, 	endY: number, 	color?: string | null, 	fillColor?: string | null, 	lineWidth?: number | null, 	lineType?: ESCH_PrimitiveLineType | null, ): Promise<ISCH_PrimitiveArc | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitiveArc | Array<string> | Array<ISCH_PrimitiveArc>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveArc | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveArc>>;`
- **getall**: `function getAll(): Promise<Array<ISCH_PrimitiveArc>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitiveArc, 	property: { 		startX?: number; 		startY?: number; 		referenceX?: number; 		referenceY?: number; 		endX?: number; 		endY?: number; 		color?: string | null; 		fillColor?: string | null; 		lineWidth?: number | null; 		lineType?: ESCH_PrimitiveLineType | null; 	}, ): Promise<ISCH_PrimitiveArc | undefined>;`

---


## SCH_PrimitiveAttribute

Schematic &amp; symbol / property primitive class

```typescript
class SCH_PrimitiveAttribute implements ISCH_PrimitiveAPI
```

- **createnetlabel**: `function createNetLabel( 	x: number, 	y: number, 	net: string, ): Promise<ISCH_PrimitiveAttribute | undefined>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveAttribute | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveAttribute>>;`
- **getall**: `function getAll(parentPrimitiveId?: string): Promise<Array<ISCH_PrimitiveAttribute>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(parentPrimitiveId?: string): Promise<Array<string>>;`
- **modify**: *(签名过长，请查看详细文档)*

---


## SCH_PrimitiveBus

Schematic &amp; symbol / bus primitive class

```typescript
class SCH_PrimitiveBus implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	busName: string, 	line: Array<number> | Array<Array<number>>, 	color?: string | null, 	lineWidth?: number | null, 	lineType?: ESCH_PrimitiveLineType | null, ): Promise<ISCH_PrimitiveBus | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitiveBus | Array<string> | Array<ISCH_PrimitiveBus>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveBus | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveBus>>;`
- **getall**: `function getAll(): Promise<Array<ISCH_PrimitiveBus>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitiveBus, 	property: { 		busName?: string; 		line?: Array<number> | Array<Array<number>>; 		color?: string | null; 		lineWidth?: number | null; 		lineType?: ESCH_PrimitiveLineType | null; 	}, ): Promise<ISCH_PrimitiveBus | undefined>;`

---


## SCH_PrimitiveCircle

Schematic &amp; symbol / circle primitive class

```typescript
class SCH_PrimitiveCircle implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	centerX: number, 	centerY: number, 	radius: number, 	color?: string | null, 	fillColor?: string | null, 	lineWidth?: number | null, 	lineType?: ESCH_PrimitiveLineType | null, 	fillStyle?: ESCH_PrimitiveFillStyle | null, ): Promise<ISCH_PrimitiveCircle | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitiveCircle | Array<string> | Array<ISCH_PrimitiveCircle>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveCircle | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveCircle>>;`
- **getall**: `function getAll(): Promise<Array<ISCH_PrimitiveCircle>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitiveCircle, 	property: { 		centerX?: number; 		centerY?: number; 		radius?: number; 		color?: string | null; 		fillColor?: string | null; 		lineWidth?: number | null; 		lineType?: ESCH_PrimitiveLineType | null; 		fillStyle?: ESCH_PrimitiveFillStyle | null; 	}, ): Promise<ISCH_PrimitiveCircle | undefined>;`

---


## SCH_PrimitiveComponent

Schematic &amp; symbol / device primitive class

```typescript
class SCH_PrimitiveComponent implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	component: 		| { libraryType?: ELIB_LibraryType.DEVICE; libraryUuid: string; uuid: string } 		| ILIB_DeviceItem 		| ILIB_DeviceSearchItem 		| { libraryType: ELIB_LibraryType.SYMBOL; libraryUuid: string; uuid: string } 		| ILIB_SymbolItem 		| ILIB_SymbolSearchItem, 	x: number, 	y: number, 	subPartName?: string, 	rotation?: number, 	mirror?: boolean, 	addIntoBom?: boolean, 	addIntoPcb?: boolean, ): Promise<ISCH_PrimitiveComponent | undefined>;`
- **createcbbsymbol**: `function createCbbSymbol( 	cbbSymbol: { libraryUuid: string; cbbUuid: string; uuid?: string }, 	x: number, 	y: number, 	rotation?: number, 	mirror?: boolean, ): Promise<ISCH_PrimitiveCbbSymbolComponent | undefined>;`
- **createnetflag**: `function createNetFlag( 	identification: 'Power' | 'Ground' | 'AnalogGround' | 'ProtectGround', 	net: string, 	x: number, 	y: number, 	rotation?: number, 	mirror?: boolean, ): Promise<ISCH_PrimitiveComponent | undefined>;`
- **createnetport**: `function createNetPort( 	direction: 'IN' | 'OUT' | 'BI', 	net: string, 	x: number, 	y: number, 	rotation?: number, 	mirror?: boolean, ): Promise<ISCH_PrimitiveComponent | undefined>;`
- **createshortcircuitflag**: `function createShortCircuitFlag( 	x: number, 	y: number, 	rotation?: number, 	mirror?: boolean, ): Promise<ISCH_PrimitiveComponent | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitiveComponent | Array<string> | Array<ISCH_PrimitiveComponent>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveComponent | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveComponent>>;`
- **getall**: `function getAll( 	componentType?: ESCH_PrimitiveComponentType, 	allSchematicPages?: boolean, ): Promise<Array<ISCH_PrimitiveComponent>>;`
- **getallpinsbyprimitiveid**: `function getAllPinsByPrimitiveId( 	primitiveId: string, ): Promise<Array<ISCH_PrimitiveComponentPin> | undefined>;`
- **getallprimitiveid**: `function getAllPrimitiveId( 	componentType?: ESCH_PrimitiveComponentType, 	allSchematicPages?: boolean, ): Promise<Array<string>>;`
- **getallpropertynames**: `function getAllPropertyNames(): Promise<Array<string>>;`
- **modify**: *(签名过长，请查看详细文档)*
- **placecbbschematicpage**: `function placeCbbSchematicPage( 	cbbSchematicPage: { libraryUuid: string; cbbUuid: string; uuid: string }, 	x: number, 	y: number, 	props?: { reimportWhenNameRepeated?: boolean }, ): Promise<boolean>;`
- **placecomponentwithmouse**: `function placeComponentWithMouse( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, 	subPartName?: string, ): Promise<boolean>;`
- **placesymbolwithmouse**: `function placeSymbolWithMouse( 	symbol: { libraryUuid: string; uuid: string } | ILIB_SymbolItem | ILIB_SymbolSearchItem, 	subPartName?: string, 	properties?: Record<string, boolean | number | string | undefined>, ): Promise<boolean>;`
- **setnetflagcomponentuuid_analogground**: `function setNetFlagComponentUuid_AnalogGround( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, ): Promise<boolean>;`
- **setnetflagcomponentuuid_ground**: `function setNetFlagComponentUuid_Ground( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, ): Promise<boolean>;`
- **setnetflagcomponentuuid_power**: `function setNetFlagComponentUuid_Power( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, ): Promise<boolean>;`
- **setnetflagcomponentuuid_protectground**: `function setNetFlagComponentUuid_ProtectGround( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, ): Promise<boolean>;`
- **setnetportcomponentuuid_bi**: `function setNetPortComponentUuid_BI( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, ): Promise<boolean>;`
- **setnetportcomponentuuid_in**: `function setNetPortComponentUuid_IN( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, ): Promise<boolean>;`
- **setnetportcomponentuuid_out**: `function setNetPortComponentUuid_OUT( 	component: { libraryUuid: string; uuid: string } | ILIB_DeviceItem | ILIB_DeviceSearchItem, ): Promise<boolean>;`

---


## SCH_PrimitiveObject

Schematic &amp; symbol / binary embedded object primitive class

```typescript
class SCH_PrimitiveObject implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	content: File | string, 	startX: number, 	startY: number, 	width?: number, 	height?: number, 	rotation?: number, 	mirror?: boolean, 	fileName?: string, ): Promise<ISCH_PrimitiveObject | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitiveObject | Array<string> | Array<ISCH_PrimitiveObject>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveObject | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveObject>>;`
- **getall**: `function getAll(): Promise<Array<ISCH_PrimitiveObject>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitiveObject, 	property: { 		content?: File | string; 		startX?: number; 		startY?: number; 		width?: number; 		height?: number; 		rotation?: number; 		mirror?: boolean; 		fileName?: string; 	}, ): Promise<ISCH_PrimitiveObject | undefined>;`

---


## SCH_PrimitivePin

Schematic &amp; symbol / pin primitive class

```typescript
class SCH_PrimitivePin implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	x: number, 	y: number, 	pinNumber: string, 	pinName?: string, 	rotation?: number, 	pinLength?: number, 	pinColor?: string | null, 	pinShape?: ESCH_PrimitivePinShape, 	pinType?: ESCH_PrimitivePinType, ): Promise<ISCH_PrimitivePin | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitivePin | Array<string> | Array<ISCH_PrimitivePin>): Promise<boolean>;`
- **get**: `function get( 	primitiveIds: string, ): Promise<ISCH_PrimitivePin | ISCH_PrimitiveComponentPin | undefined>;`
- **get_1**: `function get( 	primitiveIds: Array<string>, ): Promise<Array<ISCH_PrimitivePin | ISCH_PrimitiveComponentPin>>;`
- **getall**: `function getAll(): Promise<Array<ISCH_PrimitivePin>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitivePin | ISCH_PrimitiveComponentPin, 	property: { 		x?: number; 		y?: number; 		pinNumber?: string; 		pinName?: string; 		rotation?: number; 		pinLength?: number; 		pinColor?: string | null; 		pinShape?: ESCH_PrimitivePinShape; 		pinType?: ESCH_PrimitivePinType; 		noConnected?: boolean; 		otherProperty?: Record<string, string | number | boolean>; 	}, ): Promise<ISCH_PrimitivePin | ISCH_PrimitiveComponentPin | undefined>;`

---


## SCH_PrimitivePolygon

Schematic &amp; symbol / polygon (polyline) primitive class

```typescript
class SCH_PrimitivePolygon implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	line: Array<number>, 	color?: string | null, 	fillColor?: string | null, 	lineWidth?: number | null, 	lineType?: ESCH_PrimitiveLineType | null, ): Promise<ISCH_PrimitivePolygon | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitivePolygon | Array<string> | Array<ISCH_PrimitivePolygon>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitivePolygon | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitivePolygon>>;`
- **getall**: `function getAll(): Promise<Array<ISCH_PrimitivePolygon>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitivePolygon, 	property: { 		line?: Array<number>; 		color?: string | null; 		fillColor?: string | null; 		lineWidth?: number | null; 		lineType?: ESCH_PrimitiveLineType | null; 	}, ): Promise<ISCH_PrimitivePolygon | undefined>;`

---


## SCH_PrimitiveRectangle

Schematic &amp; symbol / rectangle primitive class

```typescript
class SCH_PrimitiveRectangle implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	topLeftX: number, 	topLeftY: number, 	width: number, 	height: number, 	cornerRadius?: number, 	rotation?: number, 	color?: string | null, 	fillColor?: string | null, 	lineWidth?: number | null, 	lineType?: ESCH_PrimitiveLineType | null, 	fillStyle?: ESCH_PrimitiveFillStyle | null, ): Promise<ISCH_PrimitiveRectangle | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitiveRectangle | Array<string> | Array<ISCH_PrimitiveRectangle>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveRectangle | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveRectangle>>;`
- **getall**: `function getAll(): Promise<Array<ISCH_PrimitiveRectangle>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitiveRectangle, 	property: { 		topLeftX?: number; 		topLeftY?: number; 		width?: number; 		height?: number; 		cornerRadius?: number; 		rotation?: number; 		color?: string | null; 		fillColor?: string | null; 		lineWidth?: number | null; 		lineType?: ESCH_PrimitiveLineType | null; 		fillStyle?: ESCH_PrimitiveFillStyle | null; 	}, ): Promise<ISCH_PrimitiveRectangle | undefined>;`

---


## SCH_PrimitiveText

Schematic &amp; symbol / text primitive class

```typescript
class SCH_PrimitiveText implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	x: number, 	y: number, 	content: string, 	rotation?: number, 	textColor?: string | null, 	fontName?: string | null, 	fontSize?: number | null, 	bold?: boolean, 	italic?: boolean, 	underLine?: boolean, 	alignMode?: ESCH_PrimitiveTextAlignMode, ): Promise<ISCH_PrimitiveText | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitiveText | Array<string> | Array<ISCH_PrimitiveText>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveText | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveText>>;`
- **getall**: `function getAll(): Promise<Array<ISCH_PrimitiveText>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitiveText, 	property: { 		x?: number; 		y?: number; 		content?: string; 		rotation?: number; 		textColor?: string | null; 		fontName?: string | null; 		fontSize?: number | null; 		bold?: boolean; 		italic?: boolean; 		underLine?: boolean; 		alignMode?: ESCH_PrimitiveTextAlignMode; 	}, ): Promise<ISCH_PrimitiveText | undefined>;`

---


## SCH_PrimitiveWire

Schematic &amp; symbol / wire primitive class

```typescript
class SCH_PrimitiveWire implements ISCH_PrimitiveAPI
```

- **create**: `function create( 	line: Array<number> | Array<Array<number>>, 	net?: string, 	color?: string | null, 	lineWidth?: number | null, 	lineType?: ESCH_PrimitiveLineType | null, ): Promise<ISCH_PrimitiveWire | undefined>;`
- **delete**: `function delete(primitiveIds: string | ISCH_PrimitiveWire | Array<string> | Array<ISCH_PrimitiveWire>): Promise<boolean>;`
- **get**: `function get(primitiveIds: string): Promise<ISCH_PrimitiveWire | undefined>;`
- **get_1**: `function get(primitiveIds: Array<string>): Promise<Array<ISCH_PrimitiveWire>>;`
- **getall**: `function getAll(net?: string | Array<string>): Promise<Array<ISCH_PrimitiveWire>>;`
- **getallprimitiveid**: `function getAllPrimitiveId(net?: string | Array<string>): Promise<Array<string>>;`
- **modify**: `function modify( 	primitiveId: string | ISCH_PrimitiveWire, 	property: { 		line?: Array<number> | Array<Array<number>>; 		net?: string; 		color?: string | null; 		lineWidth?: number | null; 		lineType?: ESCH_PrimitiveLineType | null; 	}, ): Promise<ISCH_PrimitiveWire | undefined>;`

---


## SCH_SelectControl

Schematic &amp; symbol / selection control class

```typescript
class SCH_SelectControl
```

- **clearselected**: `function clearSelected(): boolean;`
- **docrossprobeselect**: `function doCrossProbeSelect( 	components?: Array<string>, 	pins?: Array<string>, 	nets?: Array<string>, 	highlight?: boolean, 	select?: boolean, ): boolean;`
- **doselectprimitives**: `function doSelectPrimitives(primitiveIds: string | Array<string>): Promise<boolean>;`
- **getallselectedprimitives**: `function getAllSelectedPrimitives(): Promise<Array<ISCH_Primitive>>;`
- **getallselectedprimitives_primitiveid**: `function getAllSelectedPrimitives_PrimitiveId(): Promise<Array<string>>;`
- **getcurrentmouseposition**: `function getCurrentMousePosition(): Promise<{ x: number; y: number } | undefined>;`
- **getselectedprimitives**: `function getSelectedPrimitives(): Promise<Array<object>>;`
- **getselectedprimitives_primitiveid**: `function getSelectedPrimitives_PrimitiveId(): Promise<Array<string>>;`

---


## SCH_SimulationEngine

Schematic &amp; symbol / simulation engine class

```typescript
class SCH_SimulationEngine
```

- **pushdata**: `function pushData( 	eventType: ESCH_DynamicSimulationEnginePushEventType | ESCH_SpiceSimulationEnginePushEventType, 	props: Record<string, any>, ): void;`

---


## SCH_Utils

Schematic &amp; symbol / utility class

```typescript
class SCH_Utils
```

- **splitlines**: `function splitLines( 	lines: Array<number | Array<number>>, ): Array<Array<number | Array<number>>> | undefined;`

---

