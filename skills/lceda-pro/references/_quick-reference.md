# EasyEDA API 快速参考（分片索引 · v5.4.1）

> **高频速查 + 现查兜底**：高频 API 按需只读以下对应分片（不整包加载）；需要冷门类、详细字段或工程源文件格式时，直接用 `lceda-pro doc api --search <关键词>` / `lceda-pro doc format --search <关键词>` 现查当前客户端真实定义。

| 分片文件 | 覆盖范围 | 大小 | 包含类/节数 |
|---|---|---|---|
| `references/quick-ref/dmt-and-eda.md` | 全局入口、EDA 主对象与 DMT_* 文档/工程/会话管理（全局入口, DMT_Board, DMT_EditorControl, DMT_Event, DMT_Folder, DMT_Panel ...） | 17.3 KB | 13 |
| `references/quick-ref/pcb-primitives.md` | IPCB_* 图元接口与 PCB_Primitive* 操作（IPCB_ComplexPolygon, IPCB_Polygon, IPCB_PrimitiveArc, IPCB_PrimitiveAttribute, IPCB_PrimitiveComponent, IPCB_PrimitiveComponentPad ...） | 59.3 KB | 34 |
| `references/quick-ref/pcb-doc-drc-layer.md` | PCB_Document / PCB_Drc / PCB_Layer / PCB_Net 等（PCB_Document, PCB_Drc, PCB_Event, PCB_ImageTool, PCB_Layer, PCB_ManufactureData ...） | 25.6 KB | 11 |
| `references/quick-ref/sch-api.md` | ISCH_* 与 SCH_* 原理图及 Source API（ISCH_PrimitiveArc, ISCH_PrimitiveAttribute, ISCH_PrimitiveBus, ISCH_PrimitiveCbbSymbolComponent, ISCH_PrimitiveCircle, ISCH_PrimitiveComponent ...） | 50.3 KB | 34 |
| `references/quick-ref/lib-and-sys.md` | LIB_* 器件库与 SYS_* 系统/文件/定时器接口（LIB_3DModel, LIB_Cbb, LIB_Classification, LIB_Device, LIB_Footprint, LIB_LibrariesList ...） | 39.3 KB | 39 |
| `references/quick-ref/other.md` | 其他接口与辅助类（PNL_Document） | 0.2 KB | 1 |
