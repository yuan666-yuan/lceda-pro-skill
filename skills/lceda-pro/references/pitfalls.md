# 已知陷阱（实测记录）

早期条目来自嘉立创 EDA 专业版 V4.1.78 + easyeda-api v1.1.65。新增条目标明复现版本。
每条给出「现象 → 原因 → 正确做法」，遇到时直接按正确做法处理，不要反复试错。

## 专业版 4.1.126 的电机驱动板复盘

- 铜层数写入成功后物理叠层可能滞后。画布一度显示 1.600 mm，重新加载后约 1.694 mm。独立文件与现场工程分别核实，参见 PCB 读回核查。
- 自动分裂与合并线段会改变 ID 和数量，初次写入曾有 15 条飞线。逐点查几何、连通和保存状态，再安全重载、重铺并重跑严格与详细检查。零长度告警也要查。
- LQI 79.3 与电气检查通过仍有板内空区、斜线和盘间走线候选。按外观规则检查。功率器件和输出端子先试摆，复核栅源回路、采样、线宽降额与盘中孔工艺。标签全覆盖仍可能有压盘、封装线交叉和阻焊开窗冲突，须看实际制造层。
## 环境与操作目标

- **Windows 探测脚本被执行策略拦截**：查看运行中的客户端或系统安装记录确定 CLI 的实际路径，用绝对路径调用 `doctor` 和 `session list`。PowerShell 可用 `| Out-String` 捕获该客户端的输出。
- **活动图页与目标不一致**：涉及画布的操作前，用目标页 UUID 打开图页，等待就绪，显式激活并通过 `getCurrentDocumentInfo()` 核对 UUID。工程树改名等更新完成后重新读回，按 UUID 确认目标，再使用读回的最新名称调用 Source API。

## A. 图元创建与显示

### A1 网络端口不显示网络名

- **现象**：`createNetPort()` 创建出的端口只有菱形图形，没有任何文字，图纸无法阅读。
- **原因**：端口 `Name` 属性的 `valueVisible` 默认是 `false`。
- **正确做法**：创建后立即打开显示。

```javascript
const attrs = await eda.sch_PrimitiveAttribute.getAll(portId);
const nm = attrs.find(a => a.getState_Key() === 'Name');
await eda.sch_PrimitiveAttribute.modify(nm.getState_PrimitiveId(), {
  keyVisible: false, valueVisible: true
});
```

### A2 属性 `fontSize` 传数字会把文字放大到失控

- **现象**：给属性 `modify({ fontSize: 13 })` 后，整张画布被巨大的蓝色/橙色色块覆盖，看起来像软件崩溃或渲染错乱。
- **原因**：该属性字号单位远小于画布单位，13 相当于把文字放大到数千倍。
- **正确做法**：**不要传 `fontSize`**，留 `null` 继承默认值。需要调字号时先读现有值作为基准，不要按画布单位估算。
- 恢复方式：把该属性 `fontSize` 改回 `null` 即可复原，无需删除图元。

### A3 `ESCH_PrimitiveLineType` 等枚举未注册到运行时

- **现象**：`ReferenceError: ESCH_PrimitiveLineType is not defined`。
- **原因**：部分枚举只在类型声明中存在，运行时全局没有注入。
- **正确做法**：在 `references/enums/` 中确认枚举值与成员的映射后使用数值（如 `DASHED = 1`），并在报告中说明该数值来自文档核对，不是猜测。

## B. 坐标与几何

### B1 导线不支持斜线

- **现象**：`sch_PrimitiveWire.create()` 返回 `create failed!`。
- **原因**：任一段的 dx 与 dy 同时非零即失败；端点未精确落在引脚坐标上也失败。
- **正确做法**：所有导线拆成水平/垂直段；取引脚坐标后统一 `Math.round()`（浮点噪声如 `235.00000000000003` 必须归整）。

### B2 折线段数过多会失败

- **现象**：4 点折线（3 段）偶发 `create failed!`，2～3 点稳定。
- **正确做法**：复杂路径拆成多条 2 点直线，比一条长折线可靠，也便于后续按段定位删除。

### B3 器件引脚不在符号几何中心

- **现象**：按符号中心推算的引脚坐标与实际偏差，导线吸附不上。
- **实例**：LED 符号中心 `(1000,570)`，两个引脚实际在 `y=556`（偏下 14）。
- **正确做法**：**永远以 `getAllPinsByPrimitiveId()` 返回的 `x/y` 为准**，不要用 bbox 或中心点推算引脚位置。

### B4 同封装不同型号的符号方向不一致

- **现象**：同一批 0805 电容，按垂直方向连线，部分成功部分全部失败。
- **原因**：`CL21A106`/`CL21A226`（10uF/22uF）默认垂直；`CL21B104`/`CL21C150`/`CL21C120`/`CL21A475`（100nF/15pF/12pF/4.7uF）默认水平。外观相同、料号不同，符号朝向就不同。
- **正确做法**：放置后逐个读引脚判断方向；需要统一朝向时显式设 `rotation: 90`，再用「上下端动态取点」的方式连线：

```javascript
const top = (k) => (P[k]['1'][1] > P[k]['2'][1] ? P[k]['1'] : P[k]['2']);
const bot = (k) => (P[k]['1'][1] > P[k]['2'][1] ? P[k]['2'] : P[k]['1']);
```

### B5 连接器/排针引脚朝向必须面向连线侧

- **现象**：排针框内的引脚号被导线穿过，8 根线全部横穿符号本体，图纸杂乱（用户一眼看出「不美观」）。
- **原因**：排针符号默认引脚朝左（`x = 中心 - 20`），而 MCU 在右侧，导线只能反向穿过本体才能接上。
- **正确做法**：放置前先确认引脚方向与连线侧一致。引脚朝反时两种修正方式：
  - **优先 `mirror: true`**：引脚翻到另一侧，且**引脚号顺序保持不变**（1 号仍在最上）。适合排针、连接器。
  - `rotation: 180`：引脚翻转的同时**引脚号顺序也反转**（1 号跑到最下），会让「PA0 → J3.1」变成「PA0 → J3.8」，仅在顺序反转可接受时使用。
- 修正后必须重连导线，并调整符号位置使引脚落在合理距离（如排针引脚距 MCU 20～45 单位）。

### B6 电源/地符号的图形会朝外延伸 20 单位，导线不能朝符号方向走

- **现象**：绿线竖着穿过地符号的横线；或整段导线压在 3V3 符号的竖线上，两者重叠成一团。
- **原因**：`createNetFlag()` 的图形从连接点向外延伸约 20 单位，朝向由 rotation 决定：
  | 标志 | rot=0 | rot=180 |
  | --- | --- | --- |
  | Power | 图形**向上** | 图形**向下** |
  | Ground | 图形**向下** | 图形**向上** |

  导线若从图形所在一侧接近连接点，必然与图形重叠。
- **正确做法**：**导线从图形的「背面」接入**——
  - Power `rot=0`（图形向上）→ 导线从**下方**接入
  - Power `rot=180`（图形向下）→ 导线从**上方**接入
  - Ground `rot=0`（图形向下）→ 导线从**上方**接入
  - Ground `rot=180`（图形向上）→ 导线从**下方**接入
- **最省心的写法**：标志与引脚**同高度、水平短接入**（导线 y 等于标志 y）。此时导线是横线，不进入图形延伸区，永远不会穿插。能用水平接入就不要画「先横再竖」的折线。
- **相邻引脚一电源一地（间距 10）**：两个标志必须**一上一下**，否则下方引脚向左的导线必然穿过上方标志向下延伸的图形。
  实测可行组合：上方引脚用 `Ground rot=0` 并放到更远的 x，下方引脚用 `Power rot=180`（图形朝下），两者图形互不覆盖、导线互不穿插。

### B7 阶梯扇出的交叉点落在引脚/端点上会造成短路

- **现象**：`OSC_IN` 网络里同时出现 `PD0` 和 `PD1`，晶振两端被短接；但 ERC 依然返回 `true`。
- **原因**：阶梯走线第 i 条的垂直段从 `y_pin_i` 展开到 `y_port_i`，会**覆盖这段区间内的所有 y**。
  当某条水平线的 y 恰好等于另一条线的端点坐标时，两条线在该点相交并被判定为连接。
  实测案例：OSC_IN 垂直段 `(485,505)→(485,495)` 的终点，正好落在 OSC_OUT 水平线 `(535,495)→(475,495)` 上。
- **正确做法**：**优先用「端口 y = 引脚 y + 两列交错（两列 x 差 ≥ 70）」的纯水平方案**。
  所有线都是水平线，零交叉、零短路风险，也最容易核对：

```javascript
// 引脚 y 原样用作端口 y，奇偶交替两列
const L = [[2, 430, 'LED_RUN'], [3, 505, 'OSC32_IN'], [4, 430, 'OSC32_OUT'],
           [5, 505, 'OSC_IN'],  [6, 430, 'OSC_OUT'],  [7, 505, 'RESET']];
for (const [pin, x, name] of L) {
  const a = u(pin);
  await W([a, [x, a[1]]]);          // 纯水平
  await NP(x, a[1], name, 180);
}
```

- 阶梯只在确实无法水平排布时使用，且必须逐条验证：第 i 条垂直段的 y 区间内**不能**出现任何后续引脚的 y。
- 无论用哪种方式，交付前都要用网表确认没有意外合并的网络（见 C1）。

## C. 电气验证

### C1 ERC 通过 ≠ 连接正确

- **现象**：把 PA0～PA7 误标 `noConnected` 后，排针 8 个引脚在网表里成了孤立网络，但 `sch_Drc.check()` 仍返回 `true`。
- **原因**：NC 标记会让 ERC 主动忽略该引脚，掩盖真实断连。
- **正确做法**：**ERC 只作为必要条件**。交付前必须导出网表逐条核对关键网络，确认每个网络包含预期的全部节点。

### C2 `getAllNetsName()` / `getCurrentProjectAllNets()` 恒为空

- **现象**：两个接口都返回 `[]`，无法据此验证连通性。
- **正确做法**：改用网表导出，这是当前版本唯一可靠的电气读取途径：

```javascript
const f = await eda.sch_ManufactureData.getNetlistFile('n.txt');
const j = JSON.parse(await f.text());
// j.components[<id>].props.Designator + j.components[<id>].pinInfoMap[<pin>].net
```

### C3 旧版画布接口无法撤销 NC

- **现象**：4.1.78 的画布接口在将 `noConnected` 设为 `false` 时返回 HTTP 500。
- **处理**：4.1.126 实测可按 `primitiveId` 和新读回的 `pinId` 调用 `SCH_SourcePin.setNoConnect({...ctx, primitiveId, pinId, noConnect: false})` 撤销。调用前确认本机版本支持该 Source API，变更后回读 NC 与网表。旧版可在界面点掉标记。

### C4 图纸尺寸无法通过 API 修改

- **现象**：`modifySchematicPageTitleBlock(true, { Size: {...} })` 返回 HTTP 500；传 `Page Size` 键报 `TypeError: Cannot set properties of undefined`。
- **处理**：4.1.78 可在界面设置图纸规格。新版先用本机 CLI 查 `modifySchematicPageTitleBlock` 的尺寸参数，若该入口不可用则在界面调整并读回。按用户指定的图页数量组织。

### C5 网表出现 `$1N…` 自动网名（4.1.126）

- **现象**：CC1、CC2 等短连线的节点正确，导出网表的名称却变成系统编号。
- **处理**：当任务要求可识别的网名时，创建导线组时传入 `net`，或在导线上添加电气网络标签。等待画布一致后，用 JLCEDA 网表的 `pinInfoMap` 同时校验网络名和节点。

### C6 移动元件后报 `MISSDEVICE` / `MISSFOOTPRINT`（4.1.126）

- **现象**：Source 修改器件坐标后，画布 ERC、网表暂时报缺器件或封装，但 `SCH_SourcePrimitiveComponent.get` 回读的 Device、Footprint 和料号仍正确。等待画布一致后仍可能复现。
- **处理**：确认 Source 绑定正确并保存，等待落盘，关闭并重开同一图页，再运行 ERC、导出网表并核对器件属性。本次重新打开后恢复。Source 层也缺少绑定时，重新核对料号和工程库映射。

### C7 网格与器件库属性导致告警（4.1.126）

- **`NETOBJECTONGRID`**：检查器件锚点、导线折点、网络符号和 NC 标记。按目标图页的吸附网格修正布局，再从 `SCH_SourcePin.getGeometry` 读取实际引脚坐标，按新端点重建受影响的连线。重新导出网表对照电气连接。
- **`ATTRMATCHCODE` 和数值缺失**：本次多个 100 nF 同料号电容同时出现该告警和图面缺值。更换为经核对的同规格 C1591，确认引脚、封装与值，重新导出验证后告警解除。遇到类似情况先核对库和工程中的值、可见属性和料号，必要时再替换。

## D. 清理与重做

### D0 新建工程后出现多余的空白原理图（4.1.126）

- **现象**：`createProject()` 已初始化板、原理图和图页。随后无条件调用 `createSchematic()` 和 `createBoard()` 导致重复。实测删除重复板容器后，其原理图移到了工程根目录。
- **处理**：工程就绪后读项目树及原理图列表，复用已有目标图页。清理已确认由本次操作产生的空白重复项时，依据 UUID 与关联关系区分目标，确认内容为空，再处理板容器和仍存在的空白原理图。回读工程树、图页数量与原有 PCB 关联。

### D1 重画时只删器件不删导线 → 残留悬空线头

- **现象**：重建元件后，旧导线仍留在图上，端点悬空显示为灰色小圆点，甚至横穿新的符号。
- **原因**：`sch_PrimitiveComponent.delete()` 不会级联删除关联导线。
- **正确做法**：重画/清理时**同时清空导线**：

```javascript
const comps = await eda.sch_PrimitiveComponent.getAll();
if (comps.length) await eda.sch_PrimitiveComponent.delete(comps.map(c => c.getState_PrimitiveId()));
const wires = await eda.sch_PrimitiveWire.getAll();
if (wires.length) await eda.sch_PrimitiveWire.delete(wires.map(w => w.getState_PrimitiveId()));
```

### D2 按坐标筛导线删除不可靠

- **现象**：用 `getPrimitivesBBox()` 按 bbox 匹配待删导线，筛选结果为 0，旧线无法删除。
- **正确做法**：不要按几何范围删。**整页清空重建**（见 D1）比「精确删某几根」可靠得多，也更省时间。

### D3 渲染出现大片异常色块

- **现象**：画布被蓝色/橙色几何块覆盖，但图元统计（元件数、导线数、矩形数）完全正常。
- **正确做法**：先排查是否由 A2（fontSize）引起；若属性无误，切换一次标签页强制重绘即可恢复。

## E. 布局经验（减少返工）

### 间距基准（实测可用值，单位 10mil）

| 元素 | 最小间距 | 依据 |
| --- | --- | --- |
| 同列端口（y 方向） | 30 | 端口高 11、文字高约 15；排到 20 时文字会粘连 |
| 两列端口（x 方向） | 70 | 端口图形宽 40 + 左侧文字；只差 40 时两列图形边界接触、连成一片 |
| 排针/连接器与 MCU 引脚 | 60 | 要给两侧引脚号文字留空间 |
| 模块框之间 | 20 | 框线不得与相邻框重合 |
| 模块框与内部器件 | 10 | 框线不得压器件外形 |

- **密集引脚扇出**：优先「端口 y = 引脚 y + 奇偶两列交错（x 差 ≥ 70）」，得到纯水平线、零交叉。
  同列内端口 y 间距就是引脚间距 10，但因为两列错开 70，视觉上不会粘连。
- 需要把端口 y 间距拉大到 30 以上时，就只能用阶梯走线，务必按 B7 逐条验证交叉点。
- **相邻引脚各接电源/地标志**（间距 10）：标志符号高约 20，必然互相压住。让**上方引脚向下引出、下方引脚向上引出**即可错开。
- **模块框及标题压到图元**：重叠检查只覆盖普通器件的包围盒。放大导出预览，检查框线与引脚线头、位号、数值和标题的间距。优先调整框和标题，保留器件位置及电气连线。创建接口和样式见 [功能分区框](schematic-rules.md#功能分区框)。

## F. LCEDA Pro v4.1.x 五大实板血泪坑（v6.0 固化防护）

以下 5 条均来自 HPM5E EtherCAT 4 层 212 件板与工业 IO 4 隔离域 4 层 176 件板实机踩坑，v6.0 已在工具层固化自动防护，人工编写一次性脚本时也必须严格遵守：

### F1 僵尸 `beginCommandGroup` 导致“假保存成功 + 重开整板回滚”
- **现象**：某次脚本调用 `commitCommandGroup` 时误传了组名字符串而非返回的 `groupId`（或脚本中途抛错未 `abort`），客户端底层遗留未提交的 `apigroup-*` 事务；随后 70 批 `pcb_route` 虽然遇到 `CONFLICT` 仍继续画线，且 `pcb_Document.save()` **虚假返回 `true`**；一旦关闭并重开 PCB（如 `pcb_reload_check`），整板数千条线与铺铜瞬间归零回滚。
- **正确做法**：所有写入工具通过 `scripts/lib/command_group_guard.js` 严格保存并提交 `g.groupId`；遇到 `CONFLICT` 立即硬报错中断（绝不降级为 warning 续写）；`commitCommandGroup` 失败直接报错；`pcb_reload_check` 在 `closeDocument()` 前先做事务探针，检出残留未提交事务立即拒关防毁板。

### F2 板框 `getPrimitivesBBox` 含线宽半宽 `+lineWidth/2` 偏移
- **现象**：在 BoardOutline（Layer 11）用 6 mil 线宽画出精确 `100×80 mm`（`3937×3149.6 mil`）板框，但 `getPrimitivesBBox` 返回的外包络比中心线各边大 `3 mil`（宽高各多 `6 mil`），导致 `pcb_board_setup` 误判超差并留下双层重叠板框。
- **正确做法**：`pcb_board_setup` 同时核对原始包络与扣减线宽外扩后的中心包络（`min(rawErr, strokeAdjustedErr)`），记录 `strokeWidthMil` 与 `strokeAdjusted`，确认匹配后安全清理旧板框。

### F3 系统默认 DRC 规则配置只读锁死 `saveRuleConfiguration`
- **现象**：直接调用 `pcb_Drc.saveRuleConfiguration(cfg, 'default', true)` 修改系统内置规则配置返回 `false` / 拒绝写入，差分对等长公差或间距规则写不进去。
- **正确做法**：不要原地覆盖内置默认配置；先克隆为自定义配置名，调用 `saveRuleConfiguration(cfg, customName, true)` 再 `overwriteCurrentRuleConfiguration(customName)` 切为当前配置（v6.0 `pcb_diffpair` 已内置此流程）。

### F4 导出路径含 `.xxx` 隐藏目录段被安全策略静默拦截
- **现象**：向 `C:/Users/.../.gemini/...`、`.../.cache/...` 等含点开头目录段导出 Gerber/BOM/CPL/STEP/PDF/工程副本/PNG 时，`sys_FileManager.saveFile` 失败或静默无文件。
- **正确做法**：所有生产与预览导出目录一律放在常规非点目录（如 `D:/work/exports/` 或工程目录 `exports/`）；v6.0 全部 8 个 `export_*` 工具已前置拦截 `/(?:^|\/)\.[^\/]+/` 并返回 `EXPORT_DOT_DIR_FORBIDDEN`。

### F5 `export_bom` / `export_pnp` 默认产出 UTF-16LE BOM + Tab 分隔 CSV
- **现象**：嘉立创 EDA 专业版导出的 BOM/CPL `.csv` 实际编码常为 `UTF-16LE`（`FF FE` BOM）且以 `\t` 分隔，若直接 `fs.readFileSync(path, 'utf8')` 按逗号拆分会得到乱码或 0 器件，导致交付对账失效。
- **正确做法**：解析 EDA 导出表格前先检测 BOM（`FF FE` → `utf16le`、`FE FF` → 字节交换 `utf16le`、`EF BB BF` → 去 BOM `utf8`）并自动嗅探首行分隔符（`\t` / `,` / `;`）；v6.0 `pcb_delivery_check.js` 已内置 `readTextAutoEncoding` + `detectDelimiter`。
