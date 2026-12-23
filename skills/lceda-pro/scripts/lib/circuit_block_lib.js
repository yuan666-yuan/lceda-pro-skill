// lceda-pro skill / circuit_block_lib.js (v5.8 第10段：已验证外围电路块库)
// 块数据在 references/circuit-blocks/<id>.json（spec 形态），每块附 <id>.verification.md 验证记录。
// 入库门禁（validateCircuitBlock）：网表校验（每引脚已连或明确 NC、无引脚属两网、端口齐全、
// 网络至少 2 端或接端口）+ 零碰撞门禁（块内布局坐标下器件框/文字估算框零重叠）全过才准入库；
// 过不了返回 failures 并指出卡在哪，不许带病入库。
// 调用规则（instantiateCircuitBlock）：AI 只能改端口映射与位号前缀；改块内连接必须显式报出
// （changedInternalConnections），静默改内连直接抛错。实机验证一律 UNMEASURED（离线门禁≠实机）。
'use strict';

const fs = require('fs');
const path = require('path');
const { estimateTextExtent } = require('./sch_multipage.js');

const BLOCK_DIR = path.resolve(__dirname, '..', '..', 'references', 'circuit-blocks');
const BLOCK_IDS = ['ch340-usb-uart', 'esp32-auto-download', 'buck-step-down', 'ldo-3v3', 'rs485-interface', 'usb-protection'];

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

function loadCircuitBlock(id, dir) {
  const file = path.join(dir || BLOCK_DIR, String(id) + '.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function listCircuitBlocks(dir) {
  return BLOCK_IDS.map((id) => {
    const b = loadCircuitBlock(id, dir);
    return { id: b.id, title: b.title, ports: (b.ports || []).map((p) => p.name), source: b.source, evidence: b.evidence };
  });
}

function pinRef(p) {
  if (typeof p === 'string') return p.trim();
  if (isObj(p)) return String(p.designator) + '.' + String(p.pin);
  return String(p);
}

// 网表校验 + 零碰撞门禁。返回 {ok, failures[], checks:{...}}，failures 指明卡点。
function validateCircuitBlock(block) {
  const failures = [];
  const checks = { netlist: false, zeroCollision: false, ports: false };
  if (!isObj(block) || !Array.isArray(block.components) || !Array.isArray(block.nets)) {
    return { ok: false, failures: ['块结构缺 components/nets 数组'], checks };
  }
  const comps = new Map();
  for (const c of block.components) {
    if (comps.has(c.designator)) failures.push('位号重复: ' + c.designator);
    comps.set(c.designator, c);
    if (!Array.isArray(c.pins) || !c.pins.length) failures.push(c.designator + ' 缺 pins 全集，无法做网表完整性校验');
    if (typeof c.x !== 'number' || typeof c.y !== 'number') failures.push(c.designator + ' 缺布局坐标 x/y，无法做零碰撞门禁');
  }
  const pinNet = new Map();
  const portNames = new Set((block.ports || []).map((p) => String(p.name).toUpperCase()));
  for (const n of block.nets) {
    const name = String(n.net || n.name || '').toUpperCase();
    if (!name) { failures.push('存在无名网络'); continue; }
    const pins = (n.pins || []).map(pinRef);
    if (pins.length < 2 && !portNames.has(name)) {
      failures.push('网络 ' + name + ' 只有 ' + pins.length + ' 个引脚且不是端口（悬空网）');
    }
    for (const ref of pins) {
      const i = ref.lastIndexOf('.');
      const des = ref.slice(0, i);
      const pin = ref.slice(i + 1);
      const comp = comps.get(des);
      if (!comp) { failures.push('网络 ' + name + ' 引用不存在的器件 ' + des); continue; }
      if (Array.isArray(comp.pins) && !comp.pins.map(String).includes(pin)) {
        failures.push('网络 ' + name + ' 引用 ' + ref + '，但 ' + des + ' 的 pins 全集里没有该引脚');
      }
      const prev = pinNet.get(ref.toUpperCase());
      if (prev && prev !== name) failures.push('引脚 ' + ref + ' 同时属于网络 ' + prev + ' 与 ' + name);
      pinNet.set(ref.toUpperCase(), name);
    }
  }
  // 每引脚已连或明确 NC
  for (const c of block.components) {
    const nc = new Set((c.ncPins || []).map(String));
    for (const pin of c.pins || []) {
      const ref = (c.designator + '.' + pin).toUpperCase();
      if (pinNet.has(ref) && nc.has(String(pin))) failures.push(ref + ' 既连接又声明 NC');
      if (!pinNet.has(ref) && !nc.has(String(pin))) failures.push(ref + ' 未连接且未声明 NC（网表不完整）');
    }
  }
  // 端口：每个端口须对应一条同名网络（端口即对外连接点）
  const netNames = new Set(block.nets.map((n) => String(n.net || n.name || '').toUpperCase()));
  for (const p of block.ports || []) {
    if (!netNames.has(String(p.name).toUpperCase())) failures.push('端口 ' + p.name + ' 没有对应网络');
    if (!p.direction) failures.push('端口 ' + p.name + ' 缺 direction');
  }
  checks.ports = !(block.ports || []).some((p) => !netNames.has(String(p.name).toUpperCase()));
  checks.netlist = failures.length === 0;

  // 零碰撞：器件框（width/height 缺省 160x120）+ 位号/值文字估算框（UNMEASURED 估算口径）
  const boxes = block.components.map((c) => {
    const w = typeof c.width === 'number' ? c.width : 160;
    const h = typeof c.height === 'number' ? c.height : 120;
    const textW = Math.max(estimateTextExtent(c.designator).width, c.value ? estimateTextExtent(c.value).width : 0);
    const bw = Math.max(w, textW);
    return {
      designator: c.designator,
      minX: c.x - bw / 2, maxX: c.x + bw / 2,
      minY: c.y - h / 2 - 18, maxY: c.y + h / 2 + 18,
    };
  });
  let collisions = 0;
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]; const b = boxes[j];
      if (a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY) {
        collisions += 1;
        failures.push('零碰撞门禁：' + a.designator + ' 与 ' + b.designator + ' 布局框重叠');
      }
    }
  }
  checks.zeroCollision = collisions === 0;
  return {
    ok: failures.length === 0,
    id: block.id || null,
    failures,
    checks,
    stats: {
      components: block.components.length,
      nets: block.nets.length,
      ports: (block.ports || []).length,
      connectedPins: pinNet.size,
      collisions,
    },
    textEvidence: 'UNMEASURED',
    evidence: 'UNMEASURED',
    evidenceNote: '离线网表+零碰撞门禁；实机落图/电气验证 UNMEASURED',
  };
}

// 实例化：改端口（portMap: 端口名->目标网络名）与位号前缀（designatorPrefix，如 'A_' 或重编号映射
// designatorMap）。internalOverrides 若试图改块内连接：必须 opts.reportInternalChanges=true 显式报出，
// 否则抛错；报出时结果带 changedInternalConnections 清单。
function instantiateCircuitBlock(block, opts) {
  const o = opts || {};
  const gate = validateCircuitBlock(block);
  if (!gate.ok) {
    throw Object.assign(new Error('电路块 ' + (block.id || '?') + ' 未过入库门禁，禁止调用：' + gate.failures.join('；')), { code: 'BLOCK_GATE_FAILED', failures: gate.failures });
  }
  const portMap = o.portMap || {};
  const portNames = new Set((block.ports || []).map((p) => String(p.name).toUpperCase()));
  for (const k of Object.keys(portMap)) {
    if (!portNames.has(String(k).toUpperCase())) {
      throw Object.assign(new Error('portMap 含未知端口 ' + k + '（块端口：' + Array.from(portNames).join(', ') + '）'), { code: 'INVALID_ARGS' });
    }
  }
  const changedInternalConnections = [];
  if (Array.isArray(o.internalOverrides) && o.internalOverrides.length) {
    if (!o.reportInternalChanges) {
      throw Object.assign(new Error('禁止静默改块内连接：internalOverrides 须配合 reportInternalChanges=true 显式报出改动'), { code: 'INTERNAL_CHANGE_UNREPORTED' });
    }
    for (const ov of o.internalOverrides) changedInternalConnections.push(ov);
  }
  const prefix = o.designatorPrefix || '';
  const desMap = o.designatorMap || {};
  const renameDes = (des) => desMap[des] || (prefix + des);
  const renameNet = (name) => {
    const up = String(name).toUpperCase();
    for (const k of Object.keys(portMap)) if (String(k).toUpperCase() === up) return String(portMap[k]).toUpperCase();
    return up;
  };
  const components = block.components.map((c) => Object.assign({}, c, {
    designator: renameDes(c.designator),
    block: block.id,
  }));
  let nets = block.nets.map((n) => ({
    net: renameNet(n.net || n.name),
    pins: (n.pins || []).map((p) => {
      const ref = pinRef(p);
      const i = ref.lastIndexOf('.');
      return renameDes(ref.slice(0, i)) + ref.slice(i);
    }),
  }));
  // 显式报出的内连改动才允许落地：{pin:'U1.TXD', toNet:'X'} 把该引脚移到目标网
  for (const ov of changedInternalConnections) {
    const ref = pinRef(ov.pin);
    const i = ref.lastIndexOf('.');
    const renamed = renameDes(ref.slice(0, i)) + ref.slice(i);
    for (const n of nets) n.pins = n.pins.filter((p) => p.toUpperCase() !== renamed.toUpperCase());
    nets = nets.filter((n) => n.pins.length > 0);
    let target = nets.find((n) => n.net === String(ov.toNet).toUpperCase());
    if (!target) { target = { net: String(ov.toNet).toUpperCase(), pins: [] }; nets.push(target); }
    target.pins.push(renamed);
  }
  return {
    blockId: block.id,
    components,
    nets,
    ports: (block.ports || []).map((p) => ({ name: p.name, direction: p.direction, mappedTo: renameNet(p.name) })),
    changedInternalConnections,
    gate: { ok: gate.ok, checks: gate.checks, stats: gate.stats },
    evidence: 'UNMEASURED',
  };
}

module.exports = {
  BLOCK_DIR,
  BLOCK_IDS,
  loadCircuitBlock,
  listCircuitBlocks,
  validateCircuitBlock,
  instantiateCircuitBlock,
};
