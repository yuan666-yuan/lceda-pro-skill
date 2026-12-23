# 验证记录：Buck 降压（异步整流，MP1584/TPS5430 类拓扑）（buck-step-down）

- 来源：常见 Buck 芯片数据手册典型应用拓扑思路（自写整理；反馈分压/电感/补偿数值须按所选芯片手册与目标电压电流计算，本块数值仅为占位示例）
- 证据等级：离线门禁 PASS；实机落图/电气验证 UNMEASURED（未在真实 LCEDA 客户端验证，不冒充实测）
- 网表校验：PASS（器件 11、网络 9、已连引脚 27、端口 3；每引脚已连或明确 NC、无引脚属两网、端口齐全）
- 零碰撞门禁：PASS（块内布局框+文字估算框重叠 0 处；文字框为每字符7单位估算，UNMEASURED）
- 端口：VIN(in), VOUT(out), GND(inout)
- 注意：FB 分压决定输出电压；SW 节点铜皮最小化；输入电容贴近 VIN/GND；续流二极管用肖特基。同步整流芯片无外置二极管，勿直接套用。
- 调用规则：只能改端口映射与位号；改块内连接必须显式报出（instantiateCircuitBlock 的 reportInternalChanges），静默改内连会被拒绝。
- 复验命令：node -e "console.log(require('./scripts/lib/circuit_block_lib.js').validateCircuitBlock(require('./scripts/lib/circuit_block_lib.js').loadCircuitBlock('buck-step-down')))"
