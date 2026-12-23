# 验证记录：USB 接口防护（USBLC6-2 类 ESD + VBUS TVS + 自恢复保险）（usb-protection）

- 来源：USB ESD 防护器件数据手册典型连接思路（自写整理；USBLC6-2 为流向型接法，D+/D- 串行穿过器件，落图以所选器件引脚定义为准）
- 证据等级：离线门禁 PASS；实机落图/电气验证 UNMEASURED（未在真实 LCEDA 客户端验证，不冒充实测）
- 网表校验：PASS（器件 4、网络 7、已连引脚 12、端口 7；每引脚已连或明确 NC、无引脚属两网、端口齐全）
- 零碰撞门禁：PASS（块内布局框+文字估算框重叠 0 处；文字框为每字符7单位估算，UNMEASURED）
- 端口：USB_DP_IN(inout), USB_DM_IN(inout), USB_DP(inout), USB_DM(inout), VBUS_IN(in), VBUS_5V(out), GND(inout)
- 注意：ESD 器件贴近接口、D+/D- 先过防护再进主控；VBUS TVS 与自恢复保险按电流选型；防护地回流短粗。
- 调用规则：只能改端口映射与位号；改块内连接必须显式报出（instantiateCircuitBlock 的 reportInternalChanges），静默改内连会被拒绝。
- 复验命令：node -e "console.log(require('./scripts/lib/circuit_block_lib.js').validateCircuitBlock(require('./scripts/lib/circuit_block_lib.js').loadCircuitBlock('usb-protection')))"


## v5.8.1 审查修正记录
- 修正 VBUS 防护顺序：`VBUS_IN -> F1 (PolyFuse) -> D1 (TVS) / U1.VBUS / C1 -> VBUS_5V`（保险丝置于 TVS 上游）。
- 将 C1 (10uF) 误贴的 `C14663`（100nF）改为 `CAP_10uF_UNMEASURED` 占位，避免误选料号。
- 离线网表 + 零碰撞门禁复跑通过；实机落图与浪涌/ESD 实测仍为 **UNMEASURED**。
