# 原理图抄画（sch_from_spec）

## 1. 定位与边界

`sch_from_spec` 只做**抄画/复刻**：把参考图或用户给出的「器件清单 + 网络表」原样放进原理图。
它**不做电路设计**，也不替代工程师判断。常见边界：

- 只放器件、导线、网络标签与**电源/地网络符号**（`sch_SourcePrimitiveComponent.addNetFlag`，类型 `Power`/`Ground`/`AnalogGround`/`ProtectGround`）。GND/VCC 等默认放真正的符号；`powerFlags:false` 才退回「短引线 + 网络标签」。客户端 < v4.1.83 会自动退回标签并 warning。
- 不做 ERC/设计规则检查；连通性用 `sch_Netlist` 网表逐引脚核对（见第 6 节）。
- 一次调用只写一个图页；多页请按页分别调用，跨页同名网络靠网络标签连接。
- 不识别图片本身。步骤是：助手先读参考图/用户给的清单，整理成 JSON spec，再调用本工具。看不清的位号、值、引脚、封装必须问用户，**不得臆测**。

## 2. 输入 spec

调用参数：`spec`（对象或 JSON 字符串）与 `specFile`（绝对路径）二选一；`spec` 优先。
`specFile` 走 `sys_FileSystem.readFileFromFileSystem`，需要客户端允许脚本读文件；不允许时把 spec 内联或分批抄画。

完整示例见 `examples/sch-spec-example.json`（分压器 + 两颗去耦电容，坐标可直接用于 1170×825 的 A4 图页）。

### 2.1 components[]

| 字段 | 必填 | 说明 |
|---|---|---|
| `designator` | 是 | 位号，如 `R1`、`U1`；位号不能重复。别名 `ref` |
| `library` | 是 | 器件名或立创 C 编号；推荐用 C 编号。别名 `lib` / `device` |
| `libraryUuid` | 否 | 指定库；省略时按全库搜索 |
| `value` | 否 | Value 参数，如 `10k`、`100nF`、`STM32F103C8T6` |
| `params` / `properties` | 否 | 其他业务属性键值对。`Symbol/Device/Footprint/Unique ID` 等结构键会被忽略并 warning |
| `x`, `y` | 否 | 器件**锚点**坐标（不是外形中心）；单位 0.01inch，y 轴向上。`layout=explicit` 时必填 |
| `rotation` | 否 | 旋转角度，默认 0 |
| `mirror` | 否 | 是否镜像，默认 false |
| `subPartName` | 否 | 多子部件器件的子部件名 |

> 位号不符合 `R1` 这类常规格式时会 warning；这通常意味着 OCR/转录错了。

### 2.2 nets[]

| 字段 | 必填 | 说明 |
|---|---|---|
| `net` | 是 | 网络名，如 `GND`、`VCC_3V3`、`SIG`；比较时不区分大小写 |
| `pins` | 是 | 引脚引用数组；字符串 `"R1.1"` 或对象 `{"designator":"R1","pin":"1"}` 都可以 |

引脚引用规则：

- 先按 `pinNumber` 精确匹配，再按 `pinName` 精确匹配；都失败时忽略大小写再试一次。
- 推荐统一用**引脚号**（如 `U1.44`）或统一的**引脚名**；混用容易出错。
- 一个引脚只能属于一个网络；冲突会报 `PIN_CONFLICT`。
- 网络引用了不在 `components` 里的位号会报 `UNKNOWN_COMPONENT`。
- 只有一个引脚的网络会被跳过并 warning（未连接）。要让某脚悬空，就不要把它写进 nets。
- 没有出现在任何网络里的器件会被放置但保持未连接。

### 2.3 最小示例

```json
{
  "components": [
    {"designator":"R1","library":"C25744","value":"10k","x":100,"y":740},
    {"designator":"R2","library":"C25744","value":"10k","x":220,"y":740},
    {"designator":"C1","library":"C14663","value":"100nF","x":420,"y":740}
  ],
  "nets": [
    {"net":"VCC_3V3","pins":["R1.1","C1.1"]},
    {"net":"SIG","pins":["R1.2","R2.1"]},
    {"net":"GND","pins":["R2.2","C1.2"]}
  ]
}
```

## 3. 布局与页面

`layout`：

- `explicit`：使用 `components[].x/y`；缺任一坐标报 `MISSING_POSITION`。
- `auto`：忽略已给的 x/y（warning），按信号网络聚簇后货架排布；适合只有清单、没有版式要求时。
- 省略：**所有**器件都有 x/y 时用 `explicit`，否则 `auto`。

坐标与页面：

- Source 坐标单位 **0.01 inch（10mil）**，y 向上；约 0.254mm/单位。
- 器件 x/y 是**锚点**，不是元件外形中心；摆位/避障用符号几何计算，回读结果里的 `data.layout.components` 是吸附/布局后的实际锚点。
- 默认会吸附到 `options.grid`（默认 10）网格；显式坐标也会吸附。要原样保留坐标设 `options.snap:false`。
- `pageBounds` 省略时读取图页标题栏的实际宽高（本机 A4 = **1170×825**），四周留 40 单位边距，即 `{minX:40,minY:40,maxX:1130,maxY:785}`，并写一条 warning；读取不到图页尺寸时静默退回默认 `{minX:100,minY:100,maxX:1100,maxY:800}`。
- 自定义 `options.pageBounds`（或 `profile.pageBounds`）可以覆盖；自动布局超出页面底部会 warning。
- 自动布局默认参数：`gapX=80`、`gapY=100`、`clusterGapX=160`、`clusterGapY=160`、`margin=40`；都可在 `options` 里调。

## 4. 连线/标签策略

`wireMode`：

| 值 | 行为 |
|---|---|
| `hybrid`（默认） | `ground`/`power` 用网络符号；默认 `labelNetClasses` 里的 `highCurrent` 用「短引线 + 网络标签」；信号/高速网络引脚数 < `labelThreshold` 时尝试导线星形连接，否则用标签 |
| `wires` | 除 `ground`/`power` 默认用符号外，其他网络都先尝试导线；某网络路由失败时**整网回退为标签**并 warning（`fallbackReason`） |
| `labels` | 除 `ground`/`power` 默认用符号外，其他网络都用短引线 + 网络标签 |

- `labelThreshold` 默认 **4**（最小 2）；只对 `hybrid` 下的信号/高速等非 `labelNetClasses` 网络生效。
- `wireNets` 强制某些网络走导线；`labelNets` 强制某些网络走标签（对 `ground`/`power` 也会覆盖符号，变成标签）；两者冲突报 `INVALID_ARGS`。
- 网络分类来自 profile `netPatterns`（可调）：`ground`、`power`、`highCurrent`、`highSpeed`、`signal`。
- 导线只走水平/垂直，采用星形拓扑（网络第一个引脚做中心）；A* 绕开器件本体。
- 标签模式下每个引脚都是「引脚 → 短引线 → 同名网络标签」；标签贴在引线末端，不依赖页面自动合并，网络语义由同名标签保证。

### 4.1 电源/地网络符号

- **默认开启**：`powerFlags:true`。`ground` 类网络按名字细分：
  - 名字含 `AGND`/`GNDA`/`ANALOG_GND` → `AnalogGround`
  - 名字含 `PGND`/`PROTECT_GND` → `ProtectGround`
  - 其他 `ground` → `Ground`
  - `power` 类 → `Power`
- 每个引脚先画一小段引线，再把符号放到引线末端；符号引脚在锚点上，所以仍用 `sch_Netlist` 逐引脚核对。`data.nets[].mode === "flags"`，`data.nets[].powerFlags` 是该网络的符号数。
- `powerFlags:false` 时退回普通网络标签（`ground`/`power` 默认在 `labelNetClasses` 里，会走标签）。`wireNets` / `labelNets` 仍可逐网络覆盖。
- 符号 API：`eda.sch_SourcePrimitiveComponent.addNetFlag({projectId, schematicName, pageName, type, net, x, y, rotation, mirror})`（since 4.1.83，返回需解包 `{ok,value:{primitiveId}}`）；回滚用 `removeNetFlag({...identity, primitiveId})`。运行时等价 API：`eda.sch_PrimitiveComponent.createNetFlag(type, net, x, y, rotation, mirror)`。
- 方向约定：rotation=0 时电源符号朝上（引脚在下）、地符号朝下（引脚在上）；脚本按引线方向加 0/90/180/270。

## 5. 返回值

成功时 `value.ok=true`，关键字段：

```json
{
  "page": {"schematicName":"Schematic1","pageName":"P2","pageUuid":"...","pageSize":{"width":1170,"height":825},"board":"Board1"},
  "layout": {"mode":"explicit","pageBounds":{...},"components":[...],"overlaps":[],"outOfPage":[],"clusters":null},
  "components": [{"designator":"R1","deviceName":"...","value":"10k","primitiveId":"...","pinCount":2}],
  "nets": [
    {"net":"GND","class":"ground","pinCount":2,"mode":"flags","requestedMode":"flags","fallbackReason":null,"wireLegs":0,"stubLabels":0,"powerFlags":2},
    {"net":"VCC_3V3","class":"power","pinCount":2,"mode":"flags","requestedMode":"flags","fallbackReason":null,"wireLegs":0,"stubLabels":0,"powerFlags":2}
  ],
  "wiring": {"wireGroups":1,"labels":0,"powerFlags":4,"labelNets":[],"flagNets":["GND","VCC_3V3"],"wireNets":["SIG"]},
  "verification": {"netlist": {"attempted":true,"ok":true,"checkedPins":8,"matchedPins":8,"mismatches":[],"unexpected":[],"unverifiable":[]}}
}
```

回滚/部分失败时的 `data` 还包含 `code`、`message`、`added`、`wires`、`labels`、`flags`、`rollback`（或 `kept`/`hint`）。`wiring.powerFlags` 是本页新建的符号数；`nets[].powerFlags` 按网络计。

## 6. 网表核对（verifyNetlist）

默认开启（`options.verifyNetlist !== false`）。流程：

1. 打开并激活目标图页：`dmt_EditorControl.openDocument(pageUuid)` → `activateDocument(tab)` → `waitForDocumentReady(pageUuid, verifyTimeoutMs)`。
2. 轮询 `eda.sch_Netlist.getNetlist('JLCEDA')`（注意扩展对象里是**小写 `sch_Netlist`**；`eda.SCH_Netlist` 不存在）。
3. 解析返回的 JSON，按位号和引脚号对比本次添加器件的预期网络。本机结构是 `components` 对象 + `pinInfoMap`；脚本也兼容官方文档写的 `components[].pins` 数组（字段 `number`/`pinNumber`/`pin`）。

结果在 `data.verification.netlist`：

- `attempted`：是否真的做了核对；`false` 时看 warning 里的原因。
- `ok`：`true` 才算连通性核对通过；**脚本的 `ok` 仍是 `true` 不代表网表通过**。
- `mismatches`：同引脚预期网络与实际网络不一致。
- `unexpected`：期望不连但实际连上的引脚。
- `missingComponents`：网表里找不到的位号。
- `unverifiable`：无法唯一核对的引脚（例如同一引脚号有多个物理引脚），不算错误，但需要人工看一眼。
- `checkedComponents` / `checkedPins` / `matchedPins` / `summary`。

处理建议：

- `ok:false`：先看 `mismatches`/`unexpected`；多半是标签/导线没连上、网络名写错、器件引脚引用错、或图页里已有旧内容。
- 同号多引脚（如 BGA 电源脚）会进 `unverifiable`；确认原理图符号的合并引脚语义即可。
- `attempted:false`：客户端版本没有 `sch_Netlist` 或图页未就绪；可加大 `verifyTimeoutMs`，或关闭核对（不推荐）后人工/截图复核。
- 核对通过后再跑 `sync_to_pcb`；不要跳过网表结果。

## 7. 失败与回滚

- 默认 `rollbackOnFailure:true`：放器件、写导线、写标签任意一步失败，会尽量删掉本次已写入的图元，并返回 `data.rollback`。
- 设 `rollbackOnFailure:false` 会保留部分结果，`data.kept` 列出已放置位号；重跑前先手动清理。
- 回滚自身失败时不会让脚本崩，但 warning 会说明；此时以实际页面为准，不得盲目重复执行。
- 典型错误码：

| code | 场景 |
|---|---|
| `INVALID_ARGS` | 缺 spec/specFile、layout/wireMode 非法、pageBounds 水平宽度不足 |
| `INVALID_SPEC` | components/nets 结构错误、缺位号/library、位号重复、引脚引用格式不对 |
| `DEVICE_NOT_FOUND` | 库里搜不到器件 |
| `PIN_NOT_FOUND` | 器件上找不到该引脚（message 会给可用引脚示例） |
| `PIN_CONFLICT` | 同一引脚被多个网络引用 |
| `UNKNOWN_COMPONENT` | 网络引用了 components 里没有的位号 |
| `MISSING_POSITION` | explicit 布局缺 x/y |
| `SPEC_READ_FAILED` | specFile 读不到/不能解析 |
| `CREATE_FAILED` | Source API 写入后没有返回 primitiveId |
| `READBACK_FAILED` | 器件回读失败，或预期有引脚但回读 pins 为空 |

`READBACK_FAILED` 常见于客户端版本不匹配或 Source 数据尚未落盘；先重试一次并看 warning，不要连环重试。

## 8. 抄画操作流程（给 AI）

开始前必须问清（缺信息就停下来问，不要编）：

1. 目标工程与图页；新建工程还是已有工程（`create_project` 还是 `open --path`）。
2. 是**1:1 复刻版式**（`layout:explicit`，需要相对位置/坐标）还是只保证电气连接（`layout:auto`）。
3. 参考图上的位号、值、封装/立创 C 编号、引脚号是否都清晰；看不清的逐项问。
4. 多页原理图如何分页；跨页网络名；是否有已有图页要追加而不是覆盖。
5. GND/VCC **默认画网络符号**；只有用户明确要求用「网络标签」等价实现时，才用 `powerFlags:false` 并在结果里说明。
6. 有没有特殊器件（多子部件、BGA、屏蔽、特殊封装）需要指定 `subPartName` 或人工确认。

流程：

1. 打开/建工程，确认 Board 和图页（`page` 传图页名，如 `P2`；不是图页 UUID）。
2. 把参考图转成 spec：先列 `components`，再列 `nets`。用真实 LCSC 编号避免符号/引脚错误。
3. 调用 `sch_from_spec`；清晰版式用 `layout:"explicit"` + 坐标，没坐标就 `layout:"auto"`。
4. 读返回：`ok`、`warnings`、`data.layout.overlaps/outOfPage`、`data.wiring`，以及**必须检查**的 `data.verification.netlist.ok`。
5. 网表不一致时先修 spec/布线，再重跑；若部分写入失败，看 `data.rollback` 后清理再试。
6. 复制完成后用 `sync_to_pcb` 同步，再进入 PCB 阶段（`pcb_inspect → pcb_place → pcb_route_plan（给用户确认 VCC/GND/电源/高速/差分/禁布）→ pcb_diffpair（如需要）→ pcb_pour(keepout) → pcb_route → pcb_pour(all) → pcb_review → run_drc`）。

### 常见 LCSC 编号（2026-12 实测）

| 编号 | 器件 | 备注 |
|---|---|---|
| `C25744` | 0402 10k 电阻 | 适合 `R1/R2` 等 10k |
| `C25804` | 0603 10k 电阻 | 10k，0603 |
| `C1523` | 0402 **1nF 电容** | **不是电阻**；不得将其视为 10k |
| `C14663` | 0603 100nF 电容 | 去耦常用 |
| `C8734` | STM32F103C8T6 | LQFP-48 |
| `C2040` | RP2040 | LQFP-56；不是 STM32F103 |
| `C504549` | NE555 | SOP-8 |

> 编号对应关系来自本机库搜索；同一编号在不同库版本下名称可能变，但符号/封装以库为准。抄画前最好让用户确认最终料号。

## 9. 限制

- **GND/VCC 符号已支持**（`powerFlags` 默认 true；类型见 4.1）。需要客户端 v4.1.83+，更低版本会自动退回标签并 warning。已实机验证单个 Ground 符号的放置/引脚回读；完整多类型符号 + 网表联合未在本机实机回归，离线 mock 覆盖 9 项。没有总线、层次页、图纸复制、图片识别/OCR。
- 没有实现/不可用的 API：`sch_SourceNet.getConnections`、`sch_SourceDrc.check`、`sch_SourceNetlist.getNetlistInRegion`；本工具不依赖它们。
- `sch_SourcePin.getGeometry` 是 beta 且本机实测偶发挂起；本工具改用 `component.get` 回读的 `pins[]` 取引脚连接点。
- 网表核对需要打开图页；在 headless 会话下实测可用（`openDocument(pageUuid)` 可用）。如果客户端版本太老/图页模块不可用，核对会 `attempted:false` 或超时。
- 单引脚网络被跳过；同一引脚号多物理引脚无法完全自动核对。
