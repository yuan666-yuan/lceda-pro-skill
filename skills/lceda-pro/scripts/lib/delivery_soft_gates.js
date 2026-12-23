// lceda-pro skill / delivery_soft_gates.js (v5.8 第10段：pcb_delivery_check 可选软门禁)
// 软门禁 = 只出 warning/info 提示，永不把交付判 FAIL（硬错误仍由原交付检查负责）：
//   1) BOM 阶梯价 + SMT 扩展库换料费核算（价格数据缺失标 UNMEASURED，不编价格）
//   2) 空白板 USB 首烧预警（有 MCU 且无下载桥/DFU 通道）
//   3) 标准接口线序与防反插核对清单（USB/UART/SWD/RS485 等给出核对项，逐项可勾选状态）
// 输入（全部可选）：{bomLines:[{designator|mpn, qty, unitPrice?, priceTiers?:[{minQty,unitPrice}],
//   extendedLibrary?:bool, changeFee?}], boardQty?, smtChangeFeePerPart?,
//   components:[{designator,library|value|mpn}], nets?:[name] | netNames,
//   interfaces?:[{type:'USB'|'UART'|'SWD'|'RS485'|'I2C'|'SPI', pins:[...], keyed?:bool, silkscreenMarked?:bool}]}
'use strict';

function num(v, d) { return (typeof v === 'number' && isFinite(v) ? v : d); }
function round(v, p) { return Math.round(v * 10 ** (p == null ? 2 : p)) / 10 ** (p == null ? 2 : p); }

// 阶梯价：按单板用量×板数选档；无价格数据 -> UNMEASURED，不猜价。
function priceBomLines(input) {
  const lines = Array.isArray(input.bomLines) ? input.bomLines : null;
  if (!lines) {
    return { status: 'UNMEASURED', reason: '未提供 bomLines 价格数据，阶梯价核算标 UNMEASURED（不编价格）', lines: [], totalPerBoard: null, totalAllBoards: null, smtChangeFees: null };
  }
  const boardQty = Math.max(1, Math.floor(num(input.boardQty, 1)));
  const defaultFee = num(input.smtChangeFeePerPart, null);
  const out = [];
  let totalPerBoard = 0;
  let priced = 0;
  let changeFees = 0;
  let feeKnown = true;
  for (const l of lines) {
    const qtyPerBoard = num(l.qty, 1);
    const totalQty = qtyPerBoard * boardQty;
    let unitPrice = typeof l.unitPrice === 'number' ? l.unitPrice : null;
    let tierUsed = null;
    if (Array.isArray(l.priceTiers) && l.priceTiers.length) {
      const tiers = l.priceTiers.slice().sort((a, b) => num(a.minQty, 0) - num(b.minQty, 0));
      for (const t of tiers) {
        if (totalQty >= num(t.minQty, 0) && typeof t.unitPrice === 'number') { unitPrice = t.unitPrice; tierUsed = t.minQty; }
      }
    }
    const isExtended = l.extendedLibrary === true || l.smtLibrary === 'extended';
    let changeFee = null;
    if (isExtended) {
      changeFee = typeof l.changeFee === 'number' ? l.changeFee : defaultFee;
      if (changeFee == null) feeKnown = false;
      else changeFees += changeFee;
    }
    if (unitPrice == null) {
      out.push({ part: l.mpn || l.designator || l.name || '?', qtyPerBoard, totalQty, unitPrice: null, tierUsed, extendedLibrary: isExtended, changeFee, status: 'UNMEASURED' });
    } else {
      priced += 1;
      totalPerBoard += unitPrice * qtyPerBoard;
      out.push({ part: l.mpn || l.designator || l.name || '?', qtyPerBoard, totalQty, unitPrice, tierUsed, lineTotalPerBoard: round(unitPrice * qtyPerBoard, 4), extendedLibrary: isExtended, changeFee, status: 'PRICED' });
    }
  }
  const allPriced = priced === lines.length;
  return {
    status: allPriced ? 'PRICED' : 'UNMEASURED',
    reason: allPriced ? null : '部分器件缺价格数据，总价标 UNMEASURED（已计价部分仅供参考，不冒充总价）',
    boardQty,
    lines: out,
    pricedLines: priced,
    totalLines: lines.length,
    totalPerBoard: allPriced ? round(totalPerBoard, 4) : null,
    partialTotalPerBoard: round(totalPerBoard, 4),
    totalAllBoards: allPriced ? round(totalPerBoard * boardQty, 2) : null,
    smtChangeFees: feeKnown ? round(changeFees, 2) : null,
    smtChangeFeeStatus: feeKnown ? 'PRICED' : 'UNMEASURED',
    extendedPartCount: out.filter((x) => x.extendedLibrary).length,
  };
}

const MCU_PATTERNS = [/STM32/i, /ESP32/i, /ESP8266/i, /GD32/i, /CH32/i, /RP2040/i, /ATmega/i, /nRF5/i, /MSPM0/i, /PY32/i, /APM32/i, /HK32/i, /MM32/i, /AIR32/i];
const BRIDGE_PATTERNS = [/CH340/i, /CH341/i, /CP210/i, /FT232/i, /FT2232/i, /PL2303/i, /CH9102/i, /CDC/i];
function compText(c) {
  return [c.designator, c.library, c.value, c.mpn, c.name].filter(Boolean).join(' ');
}
// 空白板 USB 首烧预警：有 MCU、无下载桥、且无 DFU/原生 USB 迹象 -> 首烧可能无路可走。
function firstFlashWarning(input) {
  const comps = Array.isArray(input.components) ? input.components : [];
  if (!comps.length) {
    return { status: 'UNMEASURED', reason: '未提供 components 清单，首烧通道标 UNMEASURED', warning: null };
  }
  const mcus = comps.filter((c) => MCU_PATTERNS.some((re) => re.test(compText(c))));
  if (!mcus.length) return { status: 'NO_MCU', mcuCount: 0, warning: null };
  const bridges = comps.filter((c) => BRIDGE_PATTERNS.some((re) => re.test(compText(c))));
  const nets = (input.nets || input.netNames || []).map(String);
  const hasDfuNet = nets.some((n) => /DFU|BOOT0|USB_?D[+-]/i.test(n));
  const nativeUsbMcu = mcus.some((c) => /STM32(F0|F1|F3|F4|F7|G0|G4|H7|L4|U5)|RP2040|ESP32-?S[23]|CH32V?20[37]/i.test(compText(c)));
  if (bridges.length) return { status: 'BRIDGE_PRESENT', mcuCount: mcus.length, bridges: bridges.map((c) => c.designator), warning: null };
  if (hasDfuNet && nativeUsbMcu) return { status: 'DFU_POSSIBLE', mcuCount: mcus.length, warning: '无下载桥，但 MCU 支持原生 USB 且有 DFU/BOOT 相关网络：首烧需确认 BOOT0 拉高进 DFU 的硬件路径（按键/跳线）真实存在' };
  return {
    status: 'FIRST_FLASH_RISK',
    mcuCount: mcus.length,
    mcus: mcus.map((c) => c.designator),
    warning: '空白板首烧预警：板上有 MCU（' + mcus.map((c) => c.designator).join(', ') + '）但无 USB 下载桥（CH340/CP210x/FT232 等），也未见 DFU 通道迹象；空白板可能无法经 USB 首烧，请预留 SWD/JTAG 或串口下载路径并核实 BOOT 引脚电平',
  };
}

const INTERFACE_CHECKLISTS = {
  USB: ['VBUS/GND/D+/D- 线序与连接器引脚定义一致（D+ 与 D- 未互换）', 'CC1/CC2 下拉 5.1k（Type-C 受电）', '连接器防反插：Type-C 本体防呆或 Micro-B 方向丝印', 'D+/D- 差分对等长与 90Ω 阻抗已核'],
  UART: ['TX/RX 交叉正确（本板 TX 接对方 RX）', '电平一致（3.3V/5V/RS232 未混接）', '排针防反插：缺针/防呆或丝印 1 脚标记', 'GND 针位明确标注'],
  SWD: ['SWDIO/SWCLK/GND/VTref 线序与调试器定义一致', 'NRST 引出或确认可不接', '排针防反插：1 脚丝印/缺口标记'],
  RS485: ['A/B 线序与端子标注一致（A 非反相）', '终端电阻仅总线两端装（中间节点 DNP）', '端子防反插/线序丝印'],
  I2C: ['SCL/SDA 未互换', '上拉电阻存在且电平域正确', '排针防反插标记'],
  SPI: ['MOSI/MISO 未互换（主从视角）', 'CS 空闲电平与片选唯一', '排针防反插标记'],
};
function interfaceChecklist(input) {
  const ifaces = Array.isArray(input.interfaces) ? input.interfaces : null;
  if (!ifaces) {
    return { status: 'UNMEASURED', reason: '未提供 interfaces 清单，接口线序核对标 UNMEASURED', items: [] };
  }
  const items = [];
  for (const iface of ifaces) {
    const type = String(iface.type || '').toUpperCase();
    const checks = INTERFACE_CHECKLISTS[type] || ['线序与连接器引脚定义逐项核对', '防反插措施（防呆/丝印）确认'];
    for (const text of checks) {
      items.push({ interface: iface.name || type, type, check: text, status: 'TO_VERIFY' });
    }
    if (iface.keyed === false && iface.silkscreenMarked !== true) {
      items.push({
        interface: iface.name || type, type, status: 'WARNING',
        check: '接口 ' + (iface.name || type) + ' 无防呆且无丝印方向标记，防反插风险',
      });
    }
  }
  return { status: 'CHECKLIST', items, warningCount: items.filter((i) => i.status === 'WARNING').length };
}

function runDeliverySoftGates(input) {
  const data = input || {};
  const pricing = priceBomLines(data);
  const firstFlash = firstFlashWarning(data);
  const interfaces = interfaceChecklist(data);
  const findings = [];
  if (pricing.status === 'UNMEASURED') {
    findings.push({ category: 'deliverySoftGate', subType: 'bomPricing', severity: 'warning', evidence: 'UNMEASURED', message: '软门禁·BOM 阶梯价：' + pricing.reason });
  } else if (pricing.extendedPartCount > 0) {
    findings.push({ category: 'deliverySoftGate', subType: 'smtChangeFee', severity: 'info', message: '软门禁·SMT 扩展库：' + pricing.extendedPartCount + ' 种扩展库器件，换料费合计 ' + (pricing.smtChangeFees == null ? 'UNMEASURED' : pricing.smtChangeFees) + '，单板物料 ' + pricing.totalPerBoard });
  }
  if (firstFlash.warning) {
    findings.push({ category: 'deliverySoftGate', subType: 'firstFlash', severity: 'warning', message: '软门禁·' + firstFlash.warning });
  } else if (firstFlash.status === 'UNMEASURED') {
    findings.push({ category: 'deliverySoftGate', subType: 'firstFlash', severity: 'warning', evidence: 'UNMEASURED', message: '软门禁·首烧预警：' + firstFlash.reason });
  }
  if (interfaces.status === 'UNMEASURED') {
    findings.push({ category: 'deliverySoftGate', subType: 'interfaceChecklist', severity: 'warning', evidence: 'UNMEASURED', message: '软门禁·接口线序：' + interfaces.reason });
  } else {
    for (const item of interfaces.items.filter((i) => i.status === 'WARNING')) {
      findings.push({ category: 'deliverySoftGate', subType: 'interfaceChecklist', severity: 'warning', message: '软门禁·接口防反插：' + item.check });
    }
    findings.push({ category: 'deliverySoftGate', subType: 'interfaceChecklist', severity: 'info', message: '软门禁·接口线序核对清单已生成 ' + interfaces.items.length + ' 项，投板前逐项勾选（清单在 softGates.interfaces）' });
  }
  return { pricing, firstFlash, interfaces, findings, soft: true, note: '软门禁仅提示，不改变交付 PASS/FAIL 判定' };
}

module.exports = { runDeliverySoftGates, priceBomLines, firstFlashWarning, interfaceChecklist, INTERFACE_CHECKLISTS };
