# 外部桥接接口：SPICE / 实铜 Gerber LVS / SI·PI·热（v5.8 第 11 段）

> **状态：全部 UNMEASURED。** 本文件只定义三件事——导出对接文件、外部工具调用说明、结果回读格式与判定门禁。本包**没有**内建 SPICE 仿真器、没有 Gerber 几何/LVS 引擎、没有 SI/PI/热求解器；下面三条桥接在本包交付时**一条都没有真跑过**。在有人用真实工程、真实外部工具跑完并按本文件格式回读结果之前，任何报告只能写「桥接接口已定义，仿真/LVS 未执行（UNMEASURED）」，不许写成仿真能力已具备。证据分级总纪律见 [verification-ladder.md](verification-ladder.md)，能力边界见 [known-limits.md](known-limits.md)。

## 0. 通用规则（三条桥接共用）

1. **核心包零新增依赖。** ngspice、Gerber 几何引擎、KiPI、OpenEMS 等都是用户在包外自行安装的外部工具；本包不捆绑、不下载、不把它们变成运行时依赖，核心工具链仍是零依赖 Node + 官方 `lceda-pro` CLI。外部工具自带什么运行时（包括它自己的脚本语言）是它自己的事，不进本包；本包不新增 Python 依赖、不新增 npm 包。
2. **只做接口，不做引擎。** 本包负责：用现有导出工具产出对接文件（网表 / Gerber / 钻孔 / 叠层与功耗表）、写清外部工具怎么喂、定义结果记录格式并离线校验记录是否够格支撑它自称的结论。求解本身在包外发生。
3. **结果记录是唯一回读通道。** 外部工具跑完后，把结果写成 §5 的 JSON 记录，用离线校验器验一遍再引用结论：

   ```powershell
   node -e "const fs=require('fs');const {validateBridgeRecord}=require('./scripts/lib/bridge_result.js');const r=validateBridgeRecord(JSON.parse(fs.readFileSync(process.argv[1],'utf8')));console.log(JSON.stringify(r,null,2));process.exit(r.pass?0:2)" <result.json>
   ```

   校验器只查记录完整性与判定逻辑（断言、哈希、覆盖、签名扫描），**不重跑仿真、不解析铜皮**。记录校验通过 ≠ 物理结论正确；它只证明「这条记录够格按它自称的 verdict 引用」。
4. **输入钉哈希，改版即失效。** 每条记录必须带输入文件 SHA-256（deck / Gerber 包 / 钻孔 / 对照网表 / 输入包清单）。输入变了，旧记录自动作废（`stale`），不许把上次的 PASS 贴到新板子上。哈希格式统一 `sha256:<64 位小写十六进制>`，对实际送检文件计算；离线可用校验器导出的 `sha256Hex()`，或系统自带哈希命令，结果必须一致。
5. **合成示例永远不是证据。** `evidenceClass: "synthetic-example"` 的记录（包括本包 `examples/` 下三份示例）verdict 上限是 UNMEASURED，数值再漂亮也不例外。真实运行记录必须写 `evidenceClass: "real-run"` 并填外部工具名与版本。
6. **三值判定。** PASS = 必需检查真跑过、覆盖声明范围、满足预先定的判据；FAIL = 已证实违反（断言超差、开/短路、指标超限、收敛失败）；其余一切（缺模型、缺覆盖、缺扫描、只跑了进程没判定）= UNMEASURED，并写明缺什么。

---

## 1. SPICE 桥接：网表导出 → deck 组装 → ngspice → 断言门禁

### 1.1 先分清两种「网表」

| 文件 | 是什么 | 能否直接喂 ngspice |
|---|---|---|
| `export_netlist` 导出的网表（默认 `netlistType: "JLCEDA_PRO"`） | 连接关系网表：器件、引脚、网络的对照清单 | **不能。** 它没有 SPICE 模型、激励与分析卡；用途是核对连接、给 deck 组装和 LVS 当对照基准 |
| SPICE deck（`.cir`） | 模型 + 激励 + 负载 + 分析卡（`.op`/`.ac`/`.tran`）的仿真输入 | 能。这才是 ngspice 的输入 |

原理图 API 参考里存在仿真网表导出函数的签名（见 [quick-ref/sch-api.md](quick-ref/sch-api.md)），但本包**没有**封装它的工具，其参数枚举与导出内容形状**未核实（UNMEASURED）**，不许凭签名猜枚举值去调用。当前可落地的 deck 来源只有两条：

- **人工在编辑器里导出仿真网表**（若当前客户端界面提供），再按 §1.2 补模型与断言；导出文件先人工抽查节点与器件是否齐全，再当 deck 用。
- **按原理图人工/AI 编写 deck**：用 `export_netlist` 的连接网表逐网核对 deck 里的连接关系，器件值以原理图属性为准，模型按 §1.3 逐个声明来源。deck 与原理图连接不一致时以原理图为准修 deck，不许反过来改图迁就 deck。

### 1.2 deck 组装清单

一份可判定（而不只是能跑）的 deck 至少包含：

- 地节点统一为 SPICE 的 `0`；原理图里的 `GND/AGND/PGND` 若在板上经单点连接，deck 里如何合并/隔离必须写进记录的假设里，不许默默全并到 `0`。
- 每个器件一行实例 + 值或模型引用；位号与原理图一致（断言与 `modelSources[]` 都按位号对账）。
- 激励写清工况：输入电压范围、负载电流/阶跃、温度（如 `.options temp=...`）；只跑标称工况的结论只能覆盖标称工况。
- 分析卡与断言一一对应：要断言直流工作点就跑 `.op`，要断言滤波衰减就跑 `.ac` 并在目标频点取值，要断言纹波/跌落就跑 `.tran` 并量峰峰值或最小值。没有对应分析的断言等于没测。
- 寄生参数（电容 ESR/ESL、电感 DCR、走线电阻）加了什么、没加什么，写进假设；没加寄生的电源仿真不得用来断言纹波达标。

### 1.3 模型来源逐个声明（`modelSources[]`）

每个进 deck 的器件必须在结果记录的 `modelSources[]` 里逐个声明，缺一个位号整条记录就不够格 PASS：

| `source` | 含义 | 要求 |
|---|---|---|
| `manufacturer` | 厂家提供的 SPICE 模型 | `modelRef` 必填：模型名 + 文件/出处；注意厂家模型常只覆盖典型工况，超出其声明范围的结论降为 UNMEASURED |
| `estimated` | 估算模型（理想元件、理想元件 + 寄生、行为级近似都算这一档） | `modelRef` 必填写清用了什么近似，`note` 写估算依据；结论引用时必须披露哪些器件是估算模型 |
| `not_in_source` | 没有可用模型 | 显式标出，整条记录 verdict 上限 UNMEASURED。**不许用理想模型默默顶替缺失模型**——要么补厂家模型，要么把该器件移出仿真范围并在记录里写清范围缩小，要么承认这项未测 |

### 1.4 ngspice 调用说明（外部工具，包外安装）

```powershell
# 批处理运行：deck 进，日志与原始数据出；退出码单独记录
ngspice -b deck.cir -o deck.log -r deck.raw
$LASTEXITCODE   # PowerShell 读退出码；cmd 用 %ERRORLEVEL%，bash 用 $?
```

- 运行前对 deck 文件算 SHA-256 记入 `deckHash`；跑完把退出码、完整命令、ngspice 版本（以日志头/版本输出为准）记入记录。版本记不下来，记录不够格 PASS。
- 日志文件（`deck.log`）必须保留并做 §1.6 的签名扫描；只留结论不留日志的记录按未扫描处理。
- ngspice 的具体选项与 `.meas` 语法随版本略有差异，以本机安装版本的文档为准；本包模板（§1.5）未在真机 ngspice 上跑过，首次使用先拿模板在目标版本上验证语法，验证结果回填记录假设。

### 1.5 仿真脚本模板（占位值，必须改成当前设计值）

以下三份是**模板**：数值是占位的，断言期望值必须按当前设计目标改写，模板本身不是任何一块板的仿真证据（UNMEASURED）。

**模板 A：分压 / 基准直流工作点**

```spice
* template: divider DC operating point (placeholder values)
Vin vin 0 5.0
R1 vin vout 10k
R2 vout 0 10k
C1 vout 0 100n
.op
.end
```

配套断言示例：`V(vout)` 期望 2.5 V、`toleranceAbs` 按后级输入门限/ADC 精度定，不许事后按实测值放宽。

**模板 B：RC 滤波交流衰减**

```spice
* template: RC low-pass AC response (placeholder values)
Vin vin 0 AC 1
R1 vin vout 1k
C1 vout 0 100n
.ac dec 20 10 1Meg
.meas ac gain_db FIND vdb(vout) AT=100k
.end
```

配套断言示例：目标频点衰减（dB）期望值由滤波指标反推，`toleranceAbs` 以 dB 计；只断言截止频率附近一点不够，噪声/纹波频点也要有断言。

**模板 C：电源轨负载阶跃跌落（行为级，非开关变换器）**

```spice
* template: rail droop under load step (placeholder values)
* Vsrc/Rsrc/Lsrc/Cout are estimated parasitics; declare them in modelSources[]
Vsrc vsrc 0 3.3
Rsrc vsrc vrail 0.05
Lsrc vrail vload 100n
Cout vload 0 47u
Iload vload 0 PULSE(0.1 0.6 1m 1u 1u 2m 5m)
.tran 1u 5m
.meas tran vmin MIN v(vload) FROM=1m TO=5m
.end
```

配套断言示例：阶跃后 `V(vload)` 最小值不低于后级欠压门限（期望值取门限、容差取裕量），稳态纹波另加一条峰峰值断言。**注意**：这份模板只估算电源轨阻抗与去耦跌落；开关电源本体（环路稳定性、开关纹波、启动时序）必须用厂家控制器模型仿真，没有模型就标 `not_in_source`，不许拿行为级模板顶替。

### 1.6 断言门禁（判定规则，写死）

仿真结果按以下四条判定，缺一不可，校验器 `validateSpiceResult()` 按同一规则复核记录：

1. **退出码 0 ≠ 通过。** 进程正常结束只说明它跑完了。退出码非 0 直接 FAIL；退出码 0 还要过下面三条。无断言、无扫描、缺模型的「跑通了」一律 UNMEASURED。
2. **数值断言必填。** `assertions[]` 至少一条，每条含 `id`、期望值 `expected`、容差（`toleranceAbs` 和/或 `toleranceRel`，至少一个）、实测值 `actual` 与单位。期望与容差必须在跑之前按设计指标定，跑完按实测改容差等于作弊，记录作废。任一断言超差 = FAIL；任一断言缺实测 = UNMEASURED。
3. **收敛失败签名扫描必填。** 仿真日志必须扫描收敛失败签名（校验器内置清单：`no convergence`、`failed to converge`、`gmin stepping failed`、`source stepping failed`、`timestep too small`、`singular matrix`、工作点求解失败、迭代上限等，见 `scripts/lib/bridge_result.js` 的 `CONVERGENCE_FAILURE_SIGNATURES`）。命中任一签名 = FAIL，哪怕退出码是 0、断言数值看起来正常——不收敛时打印的数值不可信。记录里写 `convergenceScan: { scanned: true, hits: [...] }`，或直接附 `logText` 由校验器实扫；两者都给时必须一致。真实日志出现清单外的新失败措辞时，先把签名补进校验器并加测试，再判这条记录，不许当没看见。
4. **deck 哈希 + 模型来源。** `deckHash` 钉住实际运行的那份 deck；`modelSources[]` 逐位号声明（§1.3），任一 `not_in_source` 或缺声明，verdict 上限 UNMEASURED。估算模型不禁止，但必须披露。

四条全过、且 `evidenceClass: "real-run"`、仿真器名与版本齐全，才记 PASS。PASS 的覆盖范围只到 deck 声明的工况与模型精度为止，不等于实板通过（见 [verification-ladder.md](verification-ladder.md) L5/L6）。

### 1.7 SPICE 结果记录格式

字段定义见 §5.1，完整示例见 [examples/bridge-spice-result.example.json](../examples/bridge-spice-result.example.json)（合成示例，UNMEASURED）。

---

## 2. 实铜 Gerber LVS 桥接：Gerber 导出 → 外部几何引擎 → 铜皮连通性回读

### 2.1 要解决什么

官方 DRC 与 `pcb_review` 看的是编辑器里的设计数据；制造真正拿到的是 Gerber 铜皮。实铜 LVS 是把导出的 Gerber + 钻孔在包外重建铜岛连通性，再与对照网表逐端点比对，反算开路与短路。它能抓「设计数据里连着、铜皮上断了」和「两网铜皮粘连」这类导出/光绘层问题；它**不能**证明间距合规、阻抗正确或可制造，那些仍归官方 DRC 与板厂确认。

本包没有几何引擎，这条桥接目前只有对接格式（UNMEASURED）。

### 2.2 对接文件包

送检前用现有工具导出并逐文件算 SHA-256：

| 文件 | 来源 | 说明 |
|---|---|---|
| Gerber 包（各铜层 + 板框） | `export_gerber` | 记录导出单位（mm/inch）与层名映射；层名对不上叠层顺序时先停下对齐，不许猜 |
| 钻孔文件 | 随 Gerber 导出或手动导出 | 孔壁连通（过孔/通孔焊盘跨层连接）靠它重建；导出包里是否含钻孔**未核实（UNMEASURED）**，送检前逐文件清点，缺钻孔就手动补导，缺了不许开跑 |
| 对照网表 | `export_netlist`（`source: "pcb"`） | 端点集合的基准：每网应连哪些器件引脚/焊盘 |
| BOM / 贴片坐标（可选） | `export_bom` / `export_pnp` | 辅助把铜岛端点映射回位号；映射不上位号的端点进 `unmatchedEndpoints`，不许丢弃 |

四类文件必须来自**同一次导出、同一版设计**；混版送检的结果直接作废。导出成功只证明文件存在且非空（见 [tools-reference.md](tools-reference.md) 的导出证据边界），内容对不对正是 LVS 要查的事。

### 2.3 外部几何引擎对接要求

引擎在包外选型与安装，本包只规定它必须能做的事与必须回读的字段：

- 解析 RS-274X Gerber（光圈、极性、区域填充）与钻孔文件，按层重建铜形；跨层连通只经钻孔孔壁与通孔焊盘，不许把上下层重叠铜皮直接当连通。
- 把每个焊盘/端点归属到铜岛，再把铜岛与对照网表的网做匹配：同网端点应落在同一连通域（开路检查），异网端点不得落在同一连通域（短路检查）。
- 几何容差（铜形贴合、热焊盘辐条、负片挖空）如何处理必须写进记录假设；容差放太宽会把细颈弱接头与擦边短路一起放过，容差值本身要随记录保存。
- 覆盖计数必须回读：应查网数/实查网数、应查端点数/实查端点数。只查了部分层、部分网的结果是 `partial`（UNMEASURED），不许按全板 PASS 引用。

### 2.4 铜皮连通性结果格式与判定

字段定义见 §5.2，示例见 [examples/bridge-gerber-lvs-result.example.json](../examples/bridge-gerber-lvs-result.example.json)（合成示例，UNMEASURED）。判定规则（校验器 `validateGerberLvsResult()` 同步复核）：

- `opens[]` 或 `shorts[]` 非空 = FAIL。每条开路写清网络与断开的两个端点；每条短路写清被连到一起的网络（≥2）与层/坐标（有则填）。
- 覆盖不全（实查 < 应查）、`unmatchedEndpoints` 非空、缺任一输入哈希、缺层清单 = UNMEASURED（`partial`/`not_in_source`）。
- 开/短路皆空、覆盖全满、哈希齐全、真实运行且引擎名/版本齐全，才记 PASS。PASS 只覆盖送检的那版 Gerber；改版重新导出必须重跑。

---

## 3. SI/PI/热桥接：叠层 + Gerber + 功耗表打包，喂外部求解器

### 3.1 分工说清

| 问题 | 外部工具方向 | 本包提供什么 |
|---|---|---|
| PI（电源完整性：PDN 阻抗、压降） | KiPI 类 PDN 工具 | 叠层、Gerber、钻孔、功耗表、端口与目标阻抗 |
| SI（信号完整性：阻抗、串扰、眼图前置） | KiPI 类或 OpenEMS 类全波求解 | 叠层（含 dk）、Gerber、关键网清单、激励与判据 |
| 热（温升、热点） | 专用热求解或实测；上述 EM 工具不自动等于热仿真 | 功耗表、叠层铜厚、边界条件（环境/风速/散热） |

三类共用同一份输入包格式（§3.2），结果共用同一份指标回读格式（§5.3）。本包不捆绑任何求解器、不写求解脚本；外部工具的菜单名、脚本接口随版本变化，喂入步骤以本机安装版本文档为准，首次对接先用小板验证导入结果（层序、单位、网名）再跑正式板。整条桥接 UNMEASURED：没有真跑过 KiPI/OpenEMS 的记录之前，不许宣称 SI/PI/热已仿真。

### 3.2 输入包格式（`sipi-thermal-package` 清单）

输入包是一个目录 + 一份清单 JSON。清单字段（校验器 `validateSipiThermalPackage()` 复核完整性，`ready: true` 只表示够格送检，不是仿真结论）：

- `stackup.layers[]`：逐层 `name` / `type`（`copper`/`dielectric`）/ `thicknessMm`；介质层必须有 `dk`，铜层建议给 `copperThicknessUm`。`stackup.source` 声明来源：板厂叠层报告编号，或明确写预设估算——预设叠层只是设计初筛（见 [jlc-stackup-impedance.md](jlc-stackup-impedance.md)），拿预设 dk 跑出的阻抗结论引用时必须披露。dk 缺失不许猜，清单直接不 ready。
- `gerberFiles[]`：逐文件 `name` / `layer` / `sha256`；另加 `drillHash`。层名与 `stackup.layers` 的铜层名必须能对上，对不上先对齐再送检。
- `powerTable[]`：逐器件 `designator` / `powerW`（瓦）/ `source`（`datasheet`/`measured`/`estimated`/`not_in_source`）。功耗无来源标 `not_in_source`，清单不 ready——**不许填 0 蒙混**，填 0 等于断言该器件不发热。估算功耗要写工况（输入电压、负载、占空比）。
- `boundaryConditions`：环境温度、风速/散热方式，或 SI/PI 的端口定义与激励。缺边界条件的结果不可比，清单不 ready。
- `targets[]`：跑之前先定的判据，每项 `id` + `min`/`max` 至少一个（如 PDN 目标阻抗、最高壳温、阻抗容差带）。跑完再定限值不算判定。

完整示例见 [examples/bridge-sipi-thermal-package.example.json](../examples/bridge-sipi-thermal-package.example.json)（合成示例，数值全是占位）。

### 3.3 喂 KiPI / OpenEMS 的对接步骤（通用顺序）

1. 按 §3.2 打包并跑清单校验，`ready: true` 才往下走；把清单文件本身算 SHA-256，这就是结果记录的 `packageHash`。
2. 在外部工具里导入 Gerber + 钻孔，逐层核对层序、单位（mm/inch 错一位全盘皆错）、板框尺寸与 `pcb_inspect` 的板规格是否一致；不一致停下查导出，不许在求解器里缩放迁就。
3. 按清单叠层逐层填厚度/dk/铜厚；工具默认值与清单不一致时以清单为准并记录差异。
4. PI：定义 VRM 端口与负载端口（位置对到具体器件引脚）、去耦电容模型（容值 + ESR/ESL 来源逐个声明，缺模型同 §1.3 纪律）；SI/EM：定义激励端口、关键网与参考层、网格/边界设置；热：把功耗表逐器件挂到对应封装位置，填边界条件。所有简化写进结果记录 `assumptions[]`。
5. 跑求解，把指标按 §5.3 回读成记录：每个 `targets[]` 对应一条 `metrics[]`，`id` 一致、实测值带单位。工具名、版本、输入包哈希齐全，校验器复核后才引用结论。

### 3.4 结果判定

`metrics[]` 任一超限 = FAIL；缺实测、缺限值、缺假设声明、缺 `packageHash` = UNMEASURED；全指标在限内且真实运行 = PASS。PASS 只覆盖声明的叠层来源、功耗工况与边界条件；换板厂叠层、换负载工况都要重跑。公式估算（`pcb_calc`、[engineering-calc.md](engineering-calc.md)）与求解器结果冲突时，先查输入包（叠层/dk/功耗）再下结论，不许挑好看的那个引用。

---

## 4. 与现有验证阶梯的关系

- SPICE 桥接对应 [verification-ladder.md](verification-ladder.md) 的 L5，实铜 LVS 对应 L4，SI/PI/热对应 L5 的物理仿真部分。接口定义完成不改变阶梯现状：三级仍是 UNMEASURED，直到真实运行记录按本文件格式回读并通过校验器。
- 桥接 PASS 不替代官方 DRC、不替代投板签核（[manufacturing-signoff.md](manufacturing-signoff.md)）、不替代实板上电与实测（L6）。

## 5. 结果回读格式（字段定义）

### 5.1 SPICE（`kind: "spice"`）

| 字段 | 必填 | 说明 |
|---|---|---|
| `status` | 是 | 记录自称结论 `PASS`/`FAIL`/`UNMEASURED`；与证据支持的 verdict 不一致时校验器判记录无效 |
| `evidenceClass` | 是 | `real-run` 或 `synthetic-example`（后者上限 UNMEASURED） |
| `simulator` | 是 | `{ name, version }`，外部仿真器身份与版本 |
| `command` | 建议 | 实际运行命令，缺失只警告不降级 |
| `exitCode` | 是 | 进程退出码；0 不算通过，非 0 直接 FAIL |
| `deckFile` / `logFile` | 建议 | deck 与日志文件名，便于回查 |
| `deckHash` | 是 | 实际运行 deck 的 `sha256:<hex>` |
| `assertions[]` | 是 | 每条 `{ id, quantity?, expected, toleranceAbs?/toleranceRel?, actual, unit? }`，容差至少一个 |
| `modelSources[]` | 是 | 每条 `{ designator, source, modelRef?, note? }`，逐位号声明，见 §1.3 |
| `convergenceScan` | 是* | `{ scanned: true, hits: [...] }`；或改附 `logText` 由校验器实扫（二选一，*） |

### 5.2 实铜 Gerber LVS（`kind: "gerber-lvs"`）

| 字段 | 必填 | 说明 |
|---|---|---|
| `status` / `evidenceClass` | 是 | 同 §5.1 |
| `engine` | 是 | `{ name, version }`，外部几何引擎身份与版本 |
| `gerberHash` / `drillHash` / `referenceNetlistHash` | 是 | 三类输入各自的 `sha256:<hex>` |
| `layersChecked[]` | 是 | 实际重建比对的铜层清单 |
| `coverage` | 是 | `{ netsExpected, netsChecked, padsExpected, padsChecked }` |
| `opens[]` | 是 | 每条 `{ net, endpoints: [端点, 端点, ...], layer? }`；无开路给空数组 |
| `shorts[]` | 是 | 每条 `{ nets: [网, 网, ...], layer?, location?: { x, y, unit } }`；无短路给空数组 |
| `unmatchedEndpoints[]` | 建议 | 没对上网表的端点；非空即覆盖不全 |

### 5.3 SI/PI/热（`kind: "sipi-thermal"`，输入包为 `kind: "sipi-thermal-package"`）

| 字段 | 必填 | 说明 |
|---|---|---|
| `status` / `evidenceClass` | 是 | 同 §5.1 |
| `solver` | 是 | `{ name, version }`，外部求解器身份与版本 |
| `packageHash` | 是 | 输入包清单文件的 `sha256:<hex>` |
| `assumptions[]` | 是 | 模型简化/端口/网格/边界假设逐条声明 |
| `metrics[]` | 是 | 每条 `{ id, quantity?, actual, min?/max?, unit? }`，`id` 与输入包 `targets[]` 对应 |

输入包清单字段见 §3.2。校验入口统一是 `validateBridgeRecord()`（按 `kind` 分发），实现与签名清单在 [scripts/lib/bridge_result.js](../scripts/lib/bridge_result.js)，离线测试在 `scripts/test/v58_bridge_result.mock.js`。

## 6. UNMEASURED 清单与升级条件

以下全部 UNMEASURED，逐项写清缺什么、怎么升级：

| 项 | 现状 | 升级为已测需要的证据 |
|---|---|---|
| SPICE 桥接全链 | 接口与门禁已定义；deck 模板未在 ngspice 真跑；仿真网表导出 API 未封装、枚举未核实 | 真实工程 deck + ngspice 真跑日志 + 按 §5.1 回读且校验器 PASS 的记录（真实模型来源、断言、签名扫描齐全） |
| 实铜 Gerber LVS | 对接格式已定义；无几何引擎；Gerber 导出包是否含钻孔未核实 | 真实板 Gerber+钻孔+网表送外部引擎，覆盖全满的 §5.2 记录；最好再用一块故意造开/短路的板证明引擎抓得到（阳性对照） |
| SI/PI（KiPI/OpenEMS） | 输入包与回读格式已定义；未真跑任一求解器；导入细节随工具版本 | 真实叠层（板厂报告）+ 真实 Gerber 输入包 + 求解器真跑的 §5.3 记录 |
| 热仿真 | 功耗表与边界条件格式已定义；无热求解记录 | 真实功耗来源 + 热求解或实测温升记录，与功耗表工况对齐 |
| 结果校验器本身 | 离线格式/判定逻辑已测（合成记录） | 只能证明记录判定逻辑自洽；物理结论仍取决于外部工具与模型，不随校验器测试升级 |

## 7. 建议区（本段未实现）

- 待任一桥接完成首次真实运行并回读记录后，再评估是否把「组装 deck / 打包输入 / 回读记录」做成正式工具；在此之前不新增工具、不占工具数。
- 仿真网表导出 API 若要封装，先在实机核实枚举与导出内容形状，再按新工具流程走注册与一致性检查。
