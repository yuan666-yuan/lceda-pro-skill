# 验证记录：RS485 接口（SP3485/MAX485 类，含终端与偏置）（rs485-interface）

- 来源：RS485 收发器数据手册典型应用 + 总线终端/失效安全偏置通用做法（自写整理；终端电阻只在总线两端装，中间节点须 DNP）
- 证据等级：离线门禁 PASS；实机落图/电气验证 UNMEASURED（未在真实 LCEDA 客户端验证，不冒充实测）
- 网表校验：PASS（器件 5、网络 8、已连引脚 16、端口 8；每引脚已连或明确 NC、无引脚属两网、端口齐全）
- 零碰撞门禁：PASS（块内布局框+文字估算框重叠 0 处；文字框为每字符7单位估算，UNMEASURED）
- 端口：RS485_A(inout), RS485_B(inout), UART_TX(in), UART_RX(out), RS485_DE(in), RS485_RE_N(in), VCC_3V3(in), GND(inout)
- 注意：R3 120Ω 终端仅总线端点装；R1/R2 失效安全偏置按节点数与速率选值；DE/RE 可并接单 GPIO 控制；A/B 线 TVS 防护按环境加，本块未含隔离。
- 调用规则：只能改端口映射与位号；改块内连接必须显式报出（instantiateCircuitBlock 的 reportInternalChanges），静默改内连会被拒绝。
- 复验命令：node -e "console.log(require('./scripts/lib/circuit_block_lib.js').validateCircuitBlock(require('./scripts/lib/circuit_block_lib.js').loadCircuitBlock('rs485-interface')))"
