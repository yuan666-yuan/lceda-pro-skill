// lceda-pro skill / spec_draft_validate.js (v5.3) — 抄画原理图「看图生成 spec 草稿」校验器（纯 Node 离线）
// 用途：多模态模型看参考图生成 JSON spec 草稿后，在喂给 sch_from_spec 之前做结构/完整性/未确认项拦截。
// 规则：存在任何 uncertain（看不清/待确认项）时，ok=false 且 code=UNCERTAIN_ITEMS_REMAINING，
//       强迫先向用户确认，杜绝臆测器件或网络。
// 运行：
//   node scripts/js/spec_draft_validate.js draft-spec.json
//   node scripts/js/spec_draft_validate.js draft-spec.json --clean-out clean-spec.json
'use strict';

const fs = require('fs');

// 已知容易混淆的立创 C 编号提醒（详见 SKILL.md / schematic-copy.md）
const KNOWN_C_TRAPS = {
  C1523: 'C1523 是 1nF 电容，不是 10k 电阻（0402 10k 用 C25744，0603 10k 用 C25804）',
};

// 仅做规格元数据核对；这里不内置任何 MCU/引脚复用库。
// 可选功能必须来自用户 spec 或 sch_probe_parts 等外部探测结果。
const DEFAULT_PIN_MUX_PATTERNS = {
  UART: ['UART', 'USART', '(^|_)(TXD|RXD)($|_)'],
  SPI: ['SPI', '(^|_)(MISO|MOSI|SCK)($|_)'],
  I2C: ['I2C', 'IIC', '(^|_)(SDA|SCL)($|_)'],
  CAN: ['CAN'],
};

function pinKey(designator, pin) {
  return String(designator || '').trim().toUpperCase() + '.' + String(pin == null ? '' : pin).trim().toUpperCase();
}

function stringList(value) {
  const raw = Array.isArray(value) ? value : (value == null ? [] : [value]);
  return raw.flatMap((v) => {
    if (typeof v === 'string' || typeof v === 'number') return [String(v).trim()];
    if (v && typeof v === 'object') return stringList(v.name != null ? v.name : (v.function != null ? v.function : v.mode));
    return [];
  }).filter(Boolean);
}

function addPinFunctionRecord(map, designator, pin, raw) {
  if (!designator || pin == null || raw == null) return;
  const key = pinKey(designator, pin);
  let rec = map.get(key);
  if (!rec) {
    rec = { designator: String(designator), pin: String(pin), functions: new Set(), active: new Set(), name: '' };
    map.set(key, rec);
  }
  if (Array.isArray(raw) || typeof raw === 'string' || typeof raw === 'number') {
    for (const f of stringList(raw)) rec.functions.add(f);
    return;
  }
  if (typeof raw !== 'object') return;
  rec.name = String(raw.pinName || raw.name || rec.name || '');
  const alternatives = raw.functions != null ? raw.functions
    : (raw.pinFunctions != null ? raw.pinFunctions : (raw.altFunctions != null ? raw.altFunctions : raw.alternatives));
  for (const f of stringList(alternatives)) rec.functions.add(f);
  // functions/altFunctions 是“可选复用”，不是同时启用；只有显式 selected/assigned/active 才按冲突检查。
  const active = raw.selectedFunctions != null ? raw.selectedFunctions
    : (raw.selected != null ? raw.selected : (raw.assigned != null ? raw.assigned
      : (raw.activeFunctions != null ? raw.activeFunctions : (raw.active != null ? raw.active : (raw.function != null ? raw.function : raw.mode)))));
  for (const f of stringList(active)) rec.active.add(f);
}

function collectPinFunctions(spec, comps) {
  const records = new Map();
  for (const c of comps) {
    const des = c && c.designator;
    if (!des) continue;
    if (Array.isArray(c.pins)) {
      for (const p of c.pins) {
        if (!p || typeof p !== 'object') continue;
        const number = p.pinNumber != null ? p.pinNumber : (p.number != null ? p.number : p.pin);
        addPinFunctionRecord(records, des, number, p);
      }
    }
    if (c.pinFunctions && typeof c.pinFunctions === 'object' && !Array.isArray(c.pinFunctions)) {
      for (const pin of Object.keys(c.pinFunctions)) addPinFunctionRecord(records, des, pin, c.pinFunctions[pin]);
    }
  }
  const top = spec.pinFunctions;
  if (Array.isArray(top)) {
    for (const p of top) {
      if (!p || typeof p !== 'object') continue;
      const des = p.designator || p.ref || p.component;
      const pin = p.pinNumber != null ? p.pinNumber : (p.pin != null ? p.pin : p.number);
      addPinFunctionRecord(records, des, pin, p);
    }
  } else if (top && typeof top === 'object') {
    for (const key of Object.keys(top)) {
      const value = top[key];
      const parsed = parsePinRef(key);
      if (parsed) addPinFunctionRecord(records, parsed.designator, parsed.pin, value);
      else if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const pin of Object.keys(value)) addPinFunctionRecord(records, key, pin, value[pin]);
      }
    }
  }
  return records;
}

function peripheralTable(spec) {
  const custom = (spec.options && (spec.options.pinMuxPatterns || spec.options.peripheralPatterns))
    || spec.pinMuxPatterns || spec.peripheralPatterns || {};
  const table = Object.assign({}, DEFAULT_PIN_MUX_PATTERNS, custom);
  const out = [];
  for (const mode of Object.keys(table)) {
    const patterns = Array.isArray(table[mode]) ? table[mode] : [table[mode]];
    const regex = patterns.map((p) => {
      try { return p instanceof RegExp ? p : new RegExp(String(p), 'i'); }
      catch (e) { return null; }
    }).filter(Boolean);
    out.push({ mode: String(mode).toUpperCase(), regex });
  }
  return out;
}

function peripheralModes(text, table) {
  const s = String(text || '');
  return table.filter((t) => t.regex.some((r) => r.test(s))).map((t) => t.mode);
}

function runPinMuxCheck(spec, nets, records) {
  const table = peripheralTable(spec);
  const errors = [];
  const warnings = [];
  const missing = [];
  const severity = String((spec.options && spec.options.pinMuxSeverity) || spec.pinMuxSeverity || 'error').toLowerCase() === 'warning' ? 'warning' : 'error';
  const hasData = Array.from(records.values()).some((r) => r.functions.size || r.active.size);
  const report = {
    status: hasData ? 'PASS' : 'UNMEASURED',
    heuristic: false,
    source: hasData ? 'spec/probe pinFunctions' : null,
    checkedPins: 0,
    errors,
    warnings,
    missing,
  };
  if (!hasData) {
    report.message = 'UNMEASURED：未提供 pinFunctions；不猜测 MCU 复用能力，也不据此判定通过';
    return report;
  }
  function issue(message) {
    const item = { severity, message };
    if (severity === 'warning') warnings.push(item); else errors.push(item);
  }
  for (const rec of records.values()) {
    if (rec.active.size > 1) {
      issue('引脚 ' + rec.designator + '.' + rec.pin + ' 同时指定多个功能：' + Array.from(rec.active).join(', '));
    }
  }
  for (const net of nets) {
    const modes = peripheralModes(net.net, table);
    if (!modes.length || !Array.isArray(net.pins)) continue;
    for (const rawRef of net.pins) {
      const ref = parsePinRef(rawRef);
      if (!ref) continue;
      const rec = records.get(pinKey(ref.designator, ref.pin));
      if (!rec || (!rec.functions.size && !rec.active.size)) {
        missing.push({ designator: ref.designator, pin: ref.pin, net: net.net, modes, reason: '缺少该脚的 pinFunctions' });
        continue;
      }
      report.checkedPins++;
      const available = new Set(rec.active.size ? rec.active : rec.functions);
      const matched = modes.some((mode) => Array.from(available).some((f) => peripheralModes(f, table).includes(mode)));
      if (!matched) {
        issue('引脚 ' + ref.designator + '.' + ref.pin + ' 所在网络 ' + net.net + ' 推断为 ' + modes.join('/')
          + '，但可选功能为 [' + Array.from(available).join(', ') + ']，外设模式不匹配');
      }
    }
  }
  if (missing.length) {
    report.status = 'UNMEASURED';
    report.message = 'UNMEASURED：部分外设网络引脚缺少 pinFunctions，未测项不得视为通过';
  }
  if (errors.length) report.status = 'FAIL';
  return report;
}

function isPowerNet(name) {
  return /^(VCC|VDD|VBAT|VIN|VBUS|VSYS|VOUT|3V3|5V|12V|PWR|AVDD|DVDD|VREF)/i.test(String(name || '').trim());
}

function isGroundNet(name) {
  return /^(GND|AGND|DGND|PGND|GNDA|GNDD|VSS|0V)/i.test(String(name || '').trim());
}

function runPowerIntegrityCheck(spec, comps, nets, pinOwner, records) {
  const warnings = [];
  const missing = [];
  const icRails = new Map();
  let measuredPowerPins = 0;
  for (const c of comps) {
    const des = String(c.designator || '');
    if (!/^(U|IC)\d/i.test(des) && !/^(IC|MCU|PROCESSOR)$/i.test(String(c.kind || c.type || ''))) continue;
    const pins = Array.isArray(c.pins) ? c.pins : [];
    if (!pins.length) {
      missing.push(des + '：没有来自 spec/probe 的引脚元数据，无法识别电源/地脚');
      continue;
    }
    for (const p of pins) {
      if (!p || typeof p !== 'object') continue;
      const number = p.pinNumber != null ? p.pinNumber : (p.number != null ? p.number : p.pin);
      if (number == null) continue;
      const name = String(p.pinName || p.name || '');
      const supply = /^(VCC|VDD|VBAT|VIN|VBUS|AVDD|DVDD|VREF)/i.test(name) ? 'power'
        : (/^(VSS|GND|AGND|DGND|PGND|EP|PAD)/i.test(name) ? 'ground' : null);
      if (!supply) continue;
      measuredPowerPins++;
      const key = pinKey(des, number);
      const net = nets.find((n) => Array.isArray(n.pins) && n.pins.some((r) => {
        const ref = parsePinRef(r);
        return ref && pinKey(ref.designator, ref.pin) === key;
      }));
      if (!net) {
        warnings.push('启发式：IC ' + des + ' 的' + (supply === 'power' ? '电源' : '地') + '脚 ' + des + '.' + number + '(' + name + ') 未接入网络，请核对');
      } else if (supply === 'power') {
        if (!icRails.has(des)) icRails.set(des, new Set());
        icRails.get(des).add(net.net);
      }
    }
  }

  // 去耦判断是启发式，不把所有电容武断认定为去耦；显式 decoupling/role 优先，常见小容量且接地仅作候选。
  const decoupling = [];
  for (const c of comps) {
    const des = String(c.designator || '');
    if (!/^C\d/i.test(des)) continue;
    const capNets = nets.filter((n) => Array.isArray(n.pins) && n.pins.some((r) => {
      const ref = parsePinRef(r);
      return ref && ref.designator.toUpperCase() === des.toUpperCase();
    })).map((n) => n.net);
    const ground = capNets.find(isGroundNet);
    const explicit = c.decoupling === true || /decoupl|去耦/i.test(String(c.role || c.kind || ''));
    const candidate = explicit || (!!ground && /(?:100\s*n|0?\.?1\s*u|1\s*u)/i.test(String(c.value || '')));
    if (!candidate) continue;
    const power = capNets.find(isPowerNet);
    decoupling.push({ designator: des, power: power || null, ground: ground || null });
    if (!power) warnings.push('启发式：去耦候选 ' + des + ' 未挂到可识别电源轨，请核对对应 IC 供电');
    else if (icRails.size && !Array.from(icRails.values()).some((rails) => rails.has(power))) {
      warnings.push('启发式：去耦候选 ' + des + ' 挂在 ' + power + '，未发现使用该轨的 IC 电源脚，请核对是否挂错轨');
    }
  }
  for (const [des, rails] of icRails) {
    for (const rail of rails) {
      if (!decoupling.some((c) => c.power === rail)) warnings.push('启发式：IC ' + des + ' 的电源轨 ' + rail + ' 未发现同轨去耦电容，请按数据手册核对');
    }
  }
  const measured = measuredPowerPins > 0 || decoupling.length > 0;
  return {
    status: warnings.length ? 'FAIL' : (measured ? 'PASS' : 'UNMEASURED'),
    heuristic: true,
    measuredPowerPins,
    decouplingCandidates: decoupling,
    warnings: warnings.map((message) => ({ severity: 'warning', message })),
    missing,
    message: measured ? '仅基于 spec/probe 元数据与网络名的启发式检查，不替代数据手册/ERC/实测' : 'UNMEASURED：缺少 IC 引脚元数据及可识别去耦信息，不猜测电源完整性',
  };
}

function parsePinRef(ref) {
  if (typeof ref === 'string') {
    const idx = ref.indexOf('.');
    if (idx <= 0 || idx === ref.length - 1) return null;
    return { designator: ref.slice(0, idx).trim(), pin: ref.slice(idx + 1).trim() };
  }
  if (ref && typeof ref === 'object' && ref.designator && ref.pin != null) {
    return { designator: String(ref.designator).trim(), pin: String(ref.pin).trim() };
  }
  return null;
}

function validateDraft(spec) {
  const errors = [];
  const warnings = [];
  const uncertain = [];

  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { ok: false, code: 'INVALID_SPEC', errors: ['顶层必须是 JSON 对象'], warnings, uncertain, summary: null };
  }

  // 1) 显式未确认项（多模态读图看不清处）
  if (Array.isArray(spec.uncertain)) {
    for (let i = 0; i < spec.uncertain.length; i++) {
      const u = spec.uncertain[i];
      if (!u) continue;
      uncertain.push(typeof u === 'string' ? { item: 'uncertain[' + i + ']', question: u } : u);
    }
  }

  // 2) components 校验
  const comps = Array.isArray(spec.components) ? spec.components : [];
  if (!comps.length) errors.push('components 为空：至少需要 1 个器件');
  const seenDes = new Set();
  const compMap = new Map();
  let withPos = 0;
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i] || {};
    const des = String(c.designator || '').trim();
    if (!des) { errors.push('components[' + i + '] 缺少 designator'); continue; }
    if (seenDes.has(des)) errors.push('器件位号重复：' + des);
    seenDes.add(des);
    compMap.set(des, c);
    if (c.uncertain || c.confidence === 'low' || /\?|待确认|看不清|TBD|UNKNOWN/i.test(String(c.value || '') + ' ' + String(c.library || ''))) {
      uncertain.push({ item: des, field: 'component', question: '器件 ' + des + ' 的值/料号/封装标记为不确定（value=' + (c.value || '') + ', library=' + (c.library || '') + '），请用户确认' });
    }
    if (!c.library) {
      warnings.push('器件 ' + des + ' 缺少 library（建议填写立创 C 编号，如 C25744）');
    } else {
      const lib = String(c.library).trim().toUpperCase();
      if (KNOWN_C_TRAPS[lib]) warnings.push(des + ' 使用了 ' + lib + '：' + KNOWN_C_TRAPS[lib]);
    }
    if (typeof c.x === 'number' && typeof c.y === 'number' && isFinite(c.x) && isFinite(c.y)) withPos++;
  }
  if (withPos > 0 && withPos < comps.length) {
    warnings.push('仅有 ' + withPos + '/' + comps.length + ' 个器件带 x/y 坐标；若用 explicit 布局将报 MISSING_POSITION，或改用 layout:"auto"');
  }

  // 3) nets 校验（引脚存在性、重复归属、单引脚网）
  const nets = Array.isArray(spec.nets) ? spec.nets : [];
  if (!nets.length) warnings.push('nets 为空：原理图将没有任何电气连接');
  const pinOwner = new Map();
  const seenNet = new Set();
  for (let i = 0; i < nets.length; i++) {
    const n = nets[i] || {};
    const netName = String(n.net || '').trim();
    if (!netName) { errors.push('nets[' + i + '] 缺少 net 名称'); continue; }
    if (seenNet.has(netName)) warnings.push('网络名重复出现（建议合并同一网络条目）：' + netName);
    seenNet.add(netName);
    if (n.uncertain || /\?|待确认|看不清/i.test(netName)) {
      uncertain.push({ item: netName, field: 'net', question: '网络 ' + netName + ' 存在未确认连接，请用户核对' });
    }
    const pins = Array.isArray(n.pins) ? n.pins : [];
    if (pins.length < 2) warnings.push('网络 ' + netName + ' 仅有 ' + pins.length + ' 个引脚（sch_from_spec 会跳过单引脚网）');
    for (let j = 0; j < pins.length; j++) {
      const pr = parsePinRef(pins[j]);
      if (!pr) { errors.push('网络 ' + netName + ' 的 pins[' + j + '] 格式非法（应为 "R1.1" 或 {designator,pin}）'); continue; }
      if (!compMap.has(pr.designator)) errors.push('网络 ' + netName + ' 引用了未定义器件：' + pr.designator);
      if (/\?/.test(pr.pin)) uncertain.push({ item: pr.designator + '.' + pr.pin, field: 'pin', question: '网络 ' + netName + ' 中的引脚号 ' + pr.designator + '.' + pr.pin + ' 不确定，请确认' });
      const key = pr.designator + '.' + pr.pin;
      if (pinOwner.has(key) && pinOwner.get(key) !== netName) {
        errors.push('引脚 ' + key + ' 同时属于两个网络：' + pinOwner.get(key) + ' 与 ' + netName);
      } else {
        pinOwner.set(key, netName);
      }
    }
  }

  // 3b) PinMux 与电源完整性：只消费 spec/probe 提供的元数据；缺数据显式 UNMEASURED。
  const pinFunctionRecords = collectPinFunctions(spec, comps);
  const pinMux = runPinMuxCheck(spec, nets, pinFunctionRecords);
  for (const item of pinMux.errors) errors.push(item.message);
  for (const item of pinMux.warnings) warnings.push(item.message);
  const powerIntegrity = runPowerIntegrityCheck(spec, comps, nets, pinOwner, pinFunctionRecords);
  for (const item of powerIntegrity.warnings) warnings.push(item.message);

  // 4) 孤立器件提醒（未出现在任何网络中）
  const connectedComps = new Set(Array.from(pinOwner.keys()).map((k) => k.split('.')[0]));
  const floatingComps = Array.from(compMap.keys()).filter((d) => !connectedComps.has(d));
  if (floatingComps.length) warnings.push('以下器件没有任何引脚连入网络：' + floatingComps.join(', '));

  const code = errors.length ? 'INVALID_SPEC' : (uncertain.length ? 'UNCERTAIN_ITEMS_REMAINING' : 'OK');
  const cleanSpec = {
    components: comps.map((c) => {
      const out = { designator: c.designator, library: c.library };
      if (c.value != null) out.value = c.value;
      if (c.footprint != null) out.footprint = c.footprint;
      if (c.subPartName != null) out.subPartName = c.subPartName;
      if (typeof c.x === 'number' && typeof c.y === 'number') { out.x = c.x; out.y = c.y; }
      if (typeof c.rotation === 'number') out.rotation = c.rotation;
      if (c.mirror != null) out.mirror = c.mirror;
      return out;
    }),
    nets: nets.map((n) => ({ net: n.net, pins: n.pins })),
  };
  if (spec.options && typeof spec.options === 'object') cleanSpec.options = spec.options;

  return {
    ok: errors.length === 0 && uncertain.length === 0,
    tool: 'spec_draft_validate',
    code,
    message: code === 'OK'
      ? 'spec 草稿校验通过（' + comps.length + ' 器件 / ' + nets.length + ' 网络），可直接传给 sch_from_spec'
      : (code === 'UNCERTAIN_ITEMS_REMAINING'
        ? '仍有 ' + uncertain.length + ' 处读图不确定项，请先向用户逐条确认并消除后再调用 sch_from_spec'
        : 'spec 草稿存在 ' + errors.length + ' 处结构错误，请修正后重试'),
    errors,
    warnings,
    uncertain,
    summary: {
      components: comps.length,
      nets: nets.length,
      pinsBound: pinOwner.size,
      withCoordinates: withPos,
      floatingComponents: floatingComps,
      suggestedLayout: withPos === comps.length && comps.length > 0 ? 'explicit' : 'auto',
      pinMuxStatus: pinMux.status,
      powerIntegrityStatus: powerIntegrity.status,
    },
    pinMux,
    powerIntegrity,
    checks: { pinMux: pinMux.status, powerIntegrity: powerIntegrity.status },
    cleanSpec: code === 'OK' ? cleanSpec : null,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { validateDraft, parsePinRef };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let inFile = null, cleanOut = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--clean-out') cleanOut = args[++i];
    else if (!inFile) inFile = args[i];
  }
  if (!inFile) {
    console.error('用法: node scripts/js/spec_draft_validate.js <draft-spec.json> [--clean-out clean.json]');
    process.exit(2);
  }
  const raw = fs.readFileSync(inFile, 'utf8');
  const spec = JSON.parse(raw);
  const res = validateDraft(spec);
  if (cleanOut && res.ok && res.cleanSpec) {
    fs.writeFileSync(cleanOut, JSON.stringify(res.cleanSpec, null, 2) + '\n', 'utf8');
  }
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  if (!res.ok) process.exit(3);
}
