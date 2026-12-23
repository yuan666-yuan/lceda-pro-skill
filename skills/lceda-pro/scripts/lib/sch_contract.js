// lceda-pro skill / sch_contract.js (v5.8 第10段追加任务1：连接契约，干净重写)
// 思路：生成前把设计意图独立写成引脚级连接契约（每引脚应连哪个网络 / 明确 NC）；
// 生成后及 sync_to_pcb 后逐项核对契约 vs 实测网表：
//   - 同名网络必须核对是同一网络身份（同名不同网 = FAIL，不是同名就放行）；
//   - 契约外多出的连接、契约内缺失的连接都报 FAIL；
//   - NC 引脚被连上 = FAIL；
//   - 契约带源 spec 哈希，spec 改了契约自动标 stale，不许拿旧契约验新图。
// 本文件为自写实现，不参考任何 GPL/AGPL 项目源码/注释/命名。
'use strict';

let crypto = null;
try { crypto = require('crypto'); } catch (e) { crypto = null; }

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

// 稳定序列化：键排序，保证同一 spec 内容哈希一致、字段顺序变化不误报 stale。
function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const keys = Object.keys(v).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}
function hashSpec(spec) {
  const text = stableStringify(spec);
  if (crypto && typeof crypto.createHash === 'function') {
    return { algo: 'sha256', value: crypto.createHash('sha256').update(text, 'utf8').digest('hex') };
  }
  // 无 crypto 的宿主退化为 FNV-1a（仅作 stale 判定，算法名随契约记录，不冒充 sha256）
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return { algo: 'fnv1a32', value: ('0000000' + h.toString(16)).slice(-8) };
}

function pinRefString(p) {
  if (typeof p === 'string') return p.trim();
  if (isObj(p)) {
    const d = p.designator != null ? p.designator : (p.ref != null ? p.ref : p.component);
    const pin = p.pin != null ? p.pin : (p.pinNumber != null ? p.pinNumber : p.number);
    return String(d) + '.' + String(pin);
  }
  return String(p);
}
function splitPinRef(ref) {
  const s = String(ref);
  const i = Math.max(s.lastIndexOf('.'), s.lastIndexOf(':'));
  if (i <= 0) return { designator: s.toUpperCase(), pin: '' };
  return { designator: s.slice(0, i).toUpperCase(), pin: s.slice(i + 1).toUpperCase() };
}

// 从 spec 独立生成契约。NC 来源（任一）：spec.nc = ['U1.9',...]、components[].ncPins、
// components[].pins 全集减去已连引脚（给了 pins 全集时未连引脚自动记 NC 并标注来源）。
function buildContract(spec) {
  if (!isObj(spec) || !Array.isArray(spec.components)) {
    throw Object.assign(new Error('契约生成需要 spec.components 数组'), { code: 'INVALID_SPEC' });
  }
  const expected = {}; // "DES.PIN" -> NET
  const nets = {}; // NET -> [pinRef]
  for (const n of spec.nets || []) {
    const name = String(n.net != null ? n.net : (n.name || '')).trim().toUpperCase();
    if (!name) continue;
    if (!nets[name]) nets[name] = [];
    for (const p of n.pins || n.connections || n.nodes || []) {
      const ref = pinRefString(p).toUpperCase();
      const prev = expected[ref];
      if (prev && prev !== name) {
        throw Object.assign(new Error('契约生成失败：引脚 ' + ref + ' 同时声明在网络 ' + prev + ' 与 ' + name), { code: 'PIN_CONFLICT' });
      }
      if (!prev) { expected[ref] = name; nets[name].push(ref); }
    }
  }
  const nc = {}; // "DES.PIN" -> 来源
  const unitAliases = {}; // "U1A.1" -> "U1.1"（多单元器件在 PCB 侧合并回基础位号时使用）
  const addNc = (ref, source) => {
    const key = String(ref).toUpperCase();
    if (expected[key]) {
      throw Object.assign(new Error('契约生成失败：引脚 ' + key + ' 既连到 ' + expected[key] + ' 又声明 NC'), { code: 'PIN_CONFLICT' });
    }
    nc[key] = source;
  };
  for (const ref of spec.nc || []) addNc(pinRefString(ref), 'spec.nc');
  for (const c of spec.components) {
    const des = String(c.designator != null ? c.designator : (c.ref || '')).trim().toUpperCase();
    if (!des) continue;
    for (const pin of c.ncPins || []) addNc(des + '.' + String(pin), 'components.ncPins');
    if (Array.isArray(c.pins)) {
      for (const pin of c.pins) {
        const key = des + '.' + String(pin).toUpperCase();
        if (!expected[key] && !nc[key]) nc[key] = 'components.pins未连';
      }
    }
    // 多单元：units[].pins 全集同理；若 spec.nets 用了基础位号 U1.pin，不误标 U1A.pin 为 NC
    if (Array.isArray(c.units)) {
      for (const u of c.units) {
        const suffix = String(u.suffix || u.name || '').toUpperCase();
        for (const pin of u.pins || []) {
          const pStr = String(pin).toUpperCase();
          const unitKey = des + suffix + '.' + pStr;
          const baseKey = des + '.' + pStr;
          unitAliases[unitKey] = baseKey;
          if (!expected[unitKey] && !expected[baseKey] && !nc[unitKey] && !nc[baseKey]) {
            nc[unitKey] = 'units.pins未连';
          }
        }
        for (const pin of u.ncPins || []) addNc(des + suffix + '.' + String(pin), 'units.ncPins');
      }
    }
  }
  for (const name of Object.keys(nets)) nets[name].sort();
  const hash = hashSpec(spec);
  return {
    schema: 'lceda-connection-contract/v1',
    specHash: hash.value,
    specHashAlgo: hash.algo,
    expected,
    nets,
    nc,
    unitAliases,
    componentCount: spec.components.length,
    netCount: Object.keys(nets).length,
    pinCount: Object.keys(expected).length,
    ncCount: Object.keys(nc).length,
  };
}

function isStale(contract, spec) {
  if (!contract || !spec) return true;
  const hash = hashSpec(spec);
  return contract.specHashAlgo !== hash.algo || contract.specHash !== hash.value;
}

// 实测网表归一：接受
//  {nets:[{net|name, pins:[...], netId?|id?|identity?}]}（同名多条 = 可能是同名不同网）
//  或 {NET:[pinRef,...]} 映射，或 [{net,pins}] 数组。
// 返回条目列表，保留同名多条以便查同名异网（不预先按名合并）。
function normalizeMeasured(measured) {
  const entries = [];
  const push = (name, pins, identity) => {
    entries.push({
      name: String(name || '').trim().toUpperCase(),
      pins: (pins || []).map((p) => pinRefString(p).toUpperCase()),
      identity: identity != null ? String(identity) : null,
    });
  };
  if (Array.isArray(measured)) {
    for (const n of measured) push(n.net != null ? n.net : n.name, n.pins || n.connections || n.nodes, n.netId != null ? n.netId : (n.id != null ? n.id : n.identity));
  } else if (isObj(measured) && Array.isArray(measured.nets)) {
    for (const n of measured.nets) push(n.net != null ? n.net : n.name, n.pins || n.connections || n.nodes, n.netId != null ? n.netId : (n.id != null ? n.id : n.identity));
  } else if (isObj(measured)) {
    for (const name of Object.keys(measured)) {
      const v = measured[name];
      if (Array.isArray(v)) push(name, v, null);
      else if (isObj(v)) push(name, v.pins || [], v.netId != null ? v.netId : v.id);
    }
  }
  return entries.filter((e) => e.name);
}

// 逐项核对。opts: {spec（查 stale）, source:'sch'|'sync_to_pcb', allowStale:false}
function verifyContract(contract, measured, opts) {
  const o = opts || {};
  const failures = [];
  const warnings = [];
  if (!contract || contract.schema !== 'lceda-connection-contract/v1') {
    return { ok: false, status: 'FAIL', stale: null, failures: [{ type: 'invalid-contract', message: '契约缺失或 schema 不符' }], warnings, checked: 0 };
  }
  let stale = null;
  if (o.spec) {
    stale = isStale(contract, o.spec);
    if (stale && !o.allowStale) {
      failures.push({ type: 'stale-contract', message: '契约已 stale：源 spec 已变更（契约哈希 ' + String(contract.specHash).slice(0, 12) + '… 与当前 spec 不一致），不许拿旧契约验新图，请重新生成契约' });
      return { ok: false, status: 'FAIL', stale: true, failures, warnings, checked: 0, source: o.source || 'sch' };
    }
    if (stale) warnings.push('契约 stale 但调用方显式 allowStale，结果仅供参考');
  }
  const entries = normalizeMeasured(measured);
  const totalMeasuredPins = entries.reduce((s, e) => s + e.pins.length, 0);
  if (entries.length > 0 && totalMeasuredPins === 0) {
    failures.push({
      type: 'pin-readback-missing',
      message: '实测网表仅有网络名而无任何引脚级回读数据（0 个引脚），无法验证引脚级连接契约，拒绝误报通过',
    });
  }
  // 同名异网：同名条目 ≥2 且（identity 不同，或引脚集互不相交且存在缺 identity 的条目）=> 不是同一网络身份
  const byName = new Map();
  for (const e of entries) {
    if (!byName.has(e.name)) byName.set(e.name, []);
    byName.get(e.name).push(e);
  }
  for (const [name, list] of byName) {
    if (list.length < 2) continue;
    const identities = Array.from(new Set(list.map((e) => e.identity).filter(Boolean)));
    const anyMissingIdentity = list.some((e) => !e.identity);
    let disjoint = false;
    for (let i = 0; i < list.length && !disjoint; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = new Set(list[i].pins);
        if (list[i].pins.length && list[j].pins.length && !list[j].pins.some((p) => a.has(p))) disjoint = true;
      }
    }
    // 只有全部条目携带相同非空 identity 才视为跨页归并的同一网络；
    // identity 互不相同，或引脚集互不相交且有条目缺 identity，均判同名不同网（防半缺 identity 漏查）。
    if (identities.length > 1 || (disjoint && (identities.length === 0 || anyMissingIdentity))) {
      failures.push({
        type: 'same-name-different-net', net: name,
        identities, groups: list.map((e) => e.pins),
        message: '同名不同网：网络 ' + name + ' 在实测中是 ' + list.length + ' 个互不连通或身份未对齐的网络（同名不等于同网）',
      });
    }
  }
  const aliases = (o.normalizeMultiUnitForPcb && contract.unitAliases) ? contract.unitAliases : null;
  const mapPin = (ref) => (aliases && aliases[ref] ? aliases[ref] : ref);
  const expectedMap = {};
  for (const ref of Object.keys(contract.expected)) expectedMap[mapPin(ref)] = contract.expected[ref];
  const ncMap = {};
  for (const ref of Object.keys(contract.nc)) ncMap[mapPin(ref)] = contract.nc[ref];
  // 实测引脚 -> 网络（同名多条已在上面报错，这里按名归并继续查缺/多连）
  const measuredPinNet = {};
  for (const e of entries) {
    for (const rawRef of e.pins) {
      const ref = mapPin(rawRef);
      const prev = measuredPinNet[ref];
      if (prev && prev !== e.name) {
        failures.push({ type: 'pin-in-two-nets', pin: ref, nets: [prev, e.name], message: '实测引脚 ' + ref + ' 同时出现在网络 ' + prev + ' 与 ' + e.name });
      }
      measuredPinNet[ref] = e.name;
    }
  }
  let checked = 0;
  // 缺连 / 连错网
  for (const ref of Object.keys(expectedMap)) {
    checked += 1;
    const want = expectedMap[ref];
    const got = measuredPinNet[ref];
    if (!got) {
      failures.push({ type: 'missing-connection', pin: ref, expectedNet: want, message: '缺连：契约要求 ' + ref + ' 连到 ' + want + '，实测未连接' });
    } else if (got !== want) {
      failures.push({ type: 'wrong-net', pin: ref, expectedNet: want, actualNet: got, message: '连错网：' + ref + ' 契约应连 ' + want + '，实测连到 ' + got });
    }
  }
  // 多连（契约外）/ NC 误连
  for (const ref of Object.keys(measuredPinNet)) {
    if (ncMap[ref]) {
      failures.push({ type: 'nc-connected', pin: ref, actualNet: measuredPinNet[ref], ncSource: ncMap[ref], message: 'NC 引脚误连：' + ref + ' 契约声明 NC（' + ncMap[ref] + '），实测连到 ' + measuredPinNet[ref] });
    } else if (!expectedMap[ref]) {
      failures.push({ type: 'extra-connection', pin: ref, actualNet: measuredPinNet[ref], message: '多连：实测 ' + ref + ' 连到 ' + measuredPinNet[ref] + '，契约外无此连接' });
    }
  }
  return {
    ok: failures.length === 0,
    status: failures.length === 0 ? 'PASS' : 'FAIL',
    stale,
    source: o.source || 'sch',
    checked,
    failures,
    warnings,
    summary: {
      expectedPins: Object.keys(contract.expected).length,
      ncPins: Object.keys(contract.nc).length,
      measuredPins: Object.keys(measuredPinNet).length,
      failureCount: failures.length,
    },
  };
}

// sync_to_pcb 后核对：同一契约、同一判定，来源标注 sync，PCB 侧网表同样查同名异网/缺/多/NC，
// 并支持多单元 U1A.1 -> U1.1 的 PCB 基础位号归一。
function verifyContractAfterSync(contract, pcbMeasured, opts) {
  return verifyContract(contract, pcbMeasured, Object.assign({ normalizeMultiUnitForPcb: true }, opts, { source: 'sync_to_pcb' }));
}

module.exports = {
  buildContract,
  verifyContract,
  verifyContractAfterSync,
  isStale,
  hashSpec,
  stableStringify,
  normalizeMeasured,
  splitPinRef,
};
