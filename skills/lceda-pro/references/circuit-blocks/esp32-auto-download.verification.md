# 验证记录：ESP32 双三极管自动下载（DTR/RTS 交叉互锁）（esp32-auto-download）

- 来源：ESP32 开发板公开原理图通用的双 NPN 交叉互锁自动下载拓扑思路（自写整理；EN/IO0 时序以乐鑫官方下载模式说明为准）
- 证据等级：离线门禁 PASS；实机落图/电气验证 UNMEASURED（未在真实 LCEDA 客户端验证，不冒充实测）
- 网表校验：PASS（器件 7、网络 8、已连引脚 16、端口 6；每引脚已连或明确 NC、无引脚属两网、端口齐全）
- 零碰撞门禁：PASS（块内布局框+文字估算框重叠 0 处；文字框为每字符7单位估算，UNMEASURED）
- 端口：DTR_N(in), RTS_N(in), ESP_EN(out), ESP_IO0(out), VCC_3V3(in), GND(inout)
- 注意：DTR/RTS 经三极管交叉控制 EN 与 IO0，保证 EN 与 IO0 不同时被拉低；EN 上拉 10k + 100nF 延时，IO0 上拉 10k。手动按键可并联在 EN/IO0 到地，不在本块内。
- 调用规则：只能改端口映射与位号；改块内连接必须显式报出（instantiateCircuitBlock 的 reportInternalChanges），静默改内连会被拒绝。
- 复验命令：node -e "console.log(require('./scripts/lib/circuit_block_lib.js').validateCircuitBlock(require('./scripts/lib/circuit_block_lib.js').loadCircuitBlock('esp32-auto-download')))"


## v5.8.1 审查修正记录
- 修正原 JSON 中双 NPN 发射极误接（原 `Q1.E->ESP_IO0`、`Q2.E->ESP_EN` 无拉低通路）；已改为标准交叉互锁：`Q1.E->DTR_N`、`Q2.E->RTS_N`、`R1.1->RTS_N`、`R2.1->DTR_N`、`Q1.C->ESP_EN`、`Q2.C->ESP_IO0`。
- 离线网表 + 零碰撞门禁复跑通过；实机落图与电气波形仍为 **UNMEASURED**。
