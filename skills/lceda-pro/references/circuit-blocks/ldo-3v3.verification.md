# 验证记录：LDO 3.3V（AMS1117-3.3 类）（ldo-3v3）

- 来源：AMS1117 类 LDO 数据手册典型应用思路（自写整理；输出电容 ESR/容量要求按所选具体型号手册，1117 类对输出电容 ESR 有下限要求）
- 证据等级：离线门禁 PASS；实机落图/电气验证 UNMEASURED（未在真实 LCEDA 客户端验证，不冒充实测）
- 网表校验：PASS（器件 5、网络 3、已连引脚 11、端口 3；每引脚已连或明确 NC、无引脚属两网、端口齐全）
- 零碰撞门禁：PASS（块内布局框+文字估算框重叠 0 处；文字框为每字符7单位估算，UNMEASURED）
- 端口：VIN_5V(in), VCC_3V3(out), GND(inout)
- 注意：输入/输出电容贴近芯片；压差与功耗先算（(Vin-3.3)*I 热耗），大压差大电流改 Buck；SOT-223 散热焊盘铺铜。
- 调用规则：只能改端口映射与位号；改块内连接必须显式报出（instantiateCircuitBlock 的 reportInternalChanges），静默改内连会被拒绝。
- 复验命令：node -e "console.log(require('./scripts/lib/circuit_block_lib.js').validateCircuitBlock(require('./scripts/lib/circuit_block_lib.js').loadCircuitBlock('ldo-3v3')))"
