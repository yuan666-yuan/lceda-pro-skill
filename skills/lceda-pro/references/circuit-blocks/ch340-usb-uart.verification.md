# 验证记录：CH340 USB 转串口（ch340-usb-uart）

- 来源：CH340 系列数据手册典型应用电路思路（自写整理，未抄录厂商图纸；引脚名按功能命名，落图时以所选具体型号符号引脚为准）
- 证据等级：离线门禁 PASS；实机落图/电气验证 UNMEASURED（未在真实 LCEDA 客户端验证，不冒充实测）
- 网表校验：PASS（器件 4、网络 9、已连引脚 15、端口 8；每引脚已连或明确 NC、无引脚属两网、端口齐全）
- 零碰撞门禁：PASS（块内布局框+文字估算框重叠 0 处；文字框为每字符7单位估算，UNMEASURED）
- 端口：USB_DP(inout), USB_DM(inout), VBUS_5V(in), UART_TXD(out), UART_RXD(in), DTR_N(out), RTS_N(out), GND(inout)
- 注意：CH340C 内置时钟免晶振；V3 脚 3.3V 退耦电容不可省；5V 供电时 VCC 接 VBUS。换 CH340G/B 需外加 12MHz 晶振，不在本块内。
- 调用规则：只能改端口映射与位号；改块内连接必须显式报出（instantiateCircuitBlock 的 reportInternalChanges），静默改内连会被拒绝。
- 复验命令：node -e "console.log(require('./scripts/lib/circuit_block_lib.js').validateCircuitBlock(require('./scripts/lib/circuit_block_lib.js').loadCircuitBlock('ch340-usb-uart')))"
