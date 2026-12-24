// lceda-pro skill / pcb_calc.js (v4.0) — 离线 PCB 工程计算器（纯函数，不依赖画布/EDA）
//
// 来源与许可：从 yyy-skill（MIT, Copyright (c) 2026 shizhiyuan）的
// 工程计算器移植并改写为 Node.js（输出/参数做了 JS 化）；见 THIRD-PARTY-NOTICES.md。
// 公式是 IPC-2221 / IPC-2141 / 常用近似式，只能作为设计初筛；最终以板厂叠层/阻抗报告、
// 器件手册和实测为准。
//
// 用法（长度默认 mm；--mil 让显式长度按 mil 解读；--json 可放在任意位置）：
//   node scripts/js/pcb_calc.js width --current 3 --rise 10 --oz 1 --layer outer
//   node scripts/js/pcb_calc.js current --width 0.5 --oz 0.5 --rise 10 --layer inner
//   node scripts/js/pcb_calc.js via --current 2 --drill 0.3 --plating 25 --rise 10
//   node scripts/js/pcb_calc.js z0 --type microstrip --w 0.2 --h 0.2 --t 0.035 --er 4.4
//   node scripts/js/pcb_calc.js zdiff --w 0.15 --s 0.15 --h 0.2 --t 0.035 --er 4.4
//   node scripts/js/pcb_calc.js stackups --layers 4
//   node scripts/js/pcb_calc.js z0 --stackup JLC04161H-7628 --w 0.33
//   node scripts/js/pcb_calc.js zdiff --stackup JLC06161H-3313 --w 0.20 --s 0.15
//   node scripts/js/pcb_calc.js spacing --voltage 48 --where outer_bare
//   node scripts/js/pcb_calc.js delay --er 4.4 --microstrip --w 0.2 --h 0.2
//   node scripts/js/pcb_calc.js thermal --count 9 --drill 0.3 --plating 25 --thickness 1.6
//   node scripts/js/pcb_calc.js viafence --freq 100 --er 4.4
//   node scripts/js/pcb_calc.js inset --h 0.2 --ratio 20
//   node scripts/js/pcb_calc.js viaind --length 1.6 --drill 0.3
//   node scripts/js/pcb_calc.js pdn --voltage 3.3 --tol 5 --di 1
//   node scripts/js/pcb_calc.js path --current 3 --width 0.8 --oz 1 --layer outer --vias 2 --connector 3 --complete
//   node scripts/js/pcb_calc.js table --rise 10
//
// 模块导出：所有计算函数 + runCalc(argv)，可被测试/其它脚本直接 require。
'use strict';

const fs = require('fs');
const path = require('path');
const jlcBridge = require('../lib/jlc_impedance_bridge.js');

const MIL_PER_MM = 39.3700787;
const MM_PER_MIL = 0.0254;
const MM2_PER_OZ = 0.0348;
const K_OUTER = 0.048;
const K_INNER = 0.024;
const DEFAULTS_OZ = { outer: 1.0, inner: 0.5 };

const round = (v, p) => Math.round(v * 10 ** p) / 10 ** p;
const toMil = (vMm) => vMm * MIL_PER_MM;
const copperThicknessMm = (oz) => oz * MM2_PER_OZ;

function ipc2221AreaMil2(current, rise, layer) {
  const k = layer === 'outer' ? K_OUTER : K_INNER;
  return (current / (k * rise ** 0.44)) ** (1.0 / 0.725);
}
function ipc2221Current(areaMil2, rise, layer) {
  const k = layer === 'outer' ? K_OUTER : K_INNER;
  return k * rise ** 0.44 * areaMil2 ** 0.725;
}

function microstripZ0(w, h, t, er) {
  const z0 = 87.0 / Math.sqrt(er + 1.41) * Math.log(5.98 * h / (0.8 * w + t));
  const eeff = (er + 1) / 2 + (er - 1) / 2 / Math.sqrt(1 + 12 * h / w);
  return { z0, eeff };
}
function striplineZ0(w, b, t, er) {
  const z0 = 60.0 / Math.sqrt(er) * Math.log(4 * b / (0.67 * Math.PI * (0.8 * w + t)));
  return { z0, eeff: er };
}

// ---- 参数解析 ----
const NUMERIC = new Set(['current', 'rise', 'oz', 'margin', 'width', 'drill', 'plating', 'w', 'h', 'b', 't', 'er', 's', 'layers',
  'voltage', 'altitude', 'count', 'thickness', 'spreading', 'freq', 'div', 'ratio', 'length', 'tol', 'dv', 'di',
  'vias', 'viaDrill', 'connector', 'fuse', 'resistor', 'other', 'derate', 'deratePart', 'target']);

function parseArgv(argv) {
  let json = false;
  const lenient = [];
  for (const a of argv) {
    if (a === '--json') { json = true; continue; }
    lenient.push(a);
  }
  const cmd = lenient.shift();
  const o = {};
  for (let i = 0; i < lenient.length; i++) {
    const a = lenient[i];
    if (!a.startsWith('--')) throw new Error('无法解析参数: ' + a);
    const k = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    let v;
    if (i + 1 < lenient.length && !lenient[i + 1].startsWith('--')) v = lenient[++i];
    else v = true;
    if (v !== true && NUMERIC.has(k)) {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new Error('--' + a.slice(2) + ' 必须是数字: ' + v);
      o[k] = n;
    } else o[k] = v;
  }
  return { cmd, o, json };
}

function need(cond, msg) { if (!cond) throw new Error(msg); }
function pickNum(o, key, def) {
  const v = o[key];
  if (v === undefined || v === true) { if (def === undefined) throw new Error('缺少 --' + key); return def; }
  return v;
}
function lengthArg(o, key, defMm) { // 显式传长度时 --mil 生效；默认值始终 mm
  if (o[key] === undefined || o[key] === true) return defMm;
  return o.mil ? o[key] * MM_PER_MIL : o[key];
}
function layerOf(o) { const l = o.layer === undefined ? 'outer' : o.layer; need(l === 'outer' || l === 'inner', '--layer 只能是 outer|inner'); return l; }
function ozOf(o, layer) { return o.oz === undefined ? DEFAULTS_OZ[layer] : o.oz; }

const SOURCE_NOTE = '离线公式估算，不是实测/投板签核；正式投板以板厂叠层/阻抗报告、器件手册与实测为准。';

// v5.6：嘉立创叠层预设（从 agent-eda-flow 的 22 套 JLCPCB_STACKUPS 蒸馏，数值见 rules/jlc-stackups.json）。
// 只作为微带初筛的 h/t/er 起算值，不替代板厂回执；解析式本身误差约 ±10%。
const STACKUP_FILE = path.join(__dirname, '..', '..', 'rules', 'jlc-stackups.json');
let _stackupCache = null;
function loadStackupData() {
  if (_stackupCache) return _stackupCache;
  const raw = JSON.parse(fs.readFileSync(STACKUP_FILE, 'utf8'));
  need(Array.isArray(raw.stackups) && raw.stackups.length > 0, 'rules/jlc-stackups.json 缺少 stackups');
  _stackupCache = raw;
  return _stackupCache;
}
function listStackups(layers) {
  const all = loadStackupData().stackups;
  return layers === undefined || layers === null ? all : all.filter((s) => s.layers === layers);
}
function getStackup(code) {
  const key = String(code || '').trim().toUpperCase();
  need(key.length > 0, '--stackup 不能为空（可用 node scripts/js/pcb_calc.js stackups 查看 22 套预设）');
  const all = loadStackupData().stackups;
  const exact = all.find((s) => s.code.toUpperCase() === key);
  if (exact) return exact;
  const matches = all.filter((s) => s.code.toUpperCase().includes(key));
  need(matches.length === 1, matches.length === 0
    ? '未知叠层: ' + code + '（可用 node scripts/js/pcb_calc.js stackups 查看）'
    : '叠层名不唯一: ' + code + ' → ' + matches.map((s) => s.code).join(', '));
  return matches[0];
}
function cmdStackups(o) {
  const layers = o.layers === undefined ? undefined : pickNum(o, 'layers', undefined);
  if (layers !== undefined) need(Number.isInteger(layers) && layers > 0, '--layers 必须是正整数');
  const data = loadStackupData();
  const rows = listStackups(layers).map((s) => ({
    code: s.code, layers: s.layers, thicknessMm: s.thicknessMm,
    prepregHmil: s.prepregHmil, prepregHmm: round(s.prepregHmil * MM_PER_MIL, 4),
    er: s.er, outerCuOz: s.outerCuOz, innerCuOz: s.innerCuOz,
    outerFinishedCuMil: s.outerFinishedCuMil, innerFinishedCuMil: s.innerFinishedCuMil,
    solderMaskDk: s.solderMaskDk, material: s.material, preferredPlan: s.preferredPlan,
    label: s.label, bridgeSource: s.bridgeSource || null, backfilledTargets: s.backfilledTargets || null,
  }));
  return {
    command: 'stackups', count: rows.length, stackups: rows,
    officialTool: data.officialTool || jlcBridge.OFFICIAL_RULES,
    source: data.source,
    note: data.note,
  };
}
function loadBridgeArg(o) {
  if (o.bridgeRecord && typeof o.bridgeRecord === 'object') return o.bridgeRecord;
  if (o.bridge && o.bridge !== true) return JSON.parse(fs.readFileSync(String(o.bridge), 'utf8'));
  if (o.file && o.file !== true) return JSON.parse(fs.readFileSync(String(o.file), 'utf8'));
  return null;
}
function cmdBridge(o) {
  const rec = loadBridgeArg(o);
  need(rec !== null, '请传 --file <回填JSON路径>（或程序调用传 bridgeRecord）');
  const val = jlcBridge.validateBackfillRecord(rec);
  const out = {
    command: 'bridge',
    validation: val,
    officialTool: jlcBridge.OFFICIAL_RULES,
    note: '嘉立创官方阻抗计算神器/层压结构库为网页工具、无公开 API；本命令校验人工/浏览器查卡后回填的线宽/线距 JSON 并输出下游可用目标。',
  };
  if (val.ok && (o.target !== undefined || o.kind !== undefined)) {
    const layerNum = o.layer !== undefined && o.layer !== true && Number.isFinite(Number(o.layer)) ? Number(o.layer) : null;
    out.resolved = jlcBridge.resolveImpedanceTarget(rec, {
      kind: o.kind || 'differential',
      targetOhm: o.target,
      layer: layerNum,
    });
  }
  return out;
}

function cmdWidth(o) {
  const layer = layerOf(o);
  const current = pickNum(o, 'current', undefined); need(current > 0, '--current 必须 > 0');
  const rise = pickNum(o, 'rise', 10); need(rise > 0, '--rise 必须 > 0');
  const margin = pickNum(o, 'margin', 1.0); need(margin > 0, '--margin 必须 > 0');
  const oz = ozOf(o, layer); need(oz > 0, '--oz 必须 > 0');
  const area = ipc2221AreaMil2(current * margin, rise, layer);
  const wMil = area / toMil(copperThicknessMm(oz));
  return {
    command: 'width',
    input: { current_A: current, margin, temp_rise_C: rise, copper_oz: oz, layer },
    min_width_mm: round(wMil * MM_PER_MIL, 3), min_width_mil: round(wMil, 1), area_mil2: round(area, 1),
    note: 'IPC-2221 保守值；IPC-2152 在同等条件下通常允许更窄，内层/密集铜区/无风环境应按更严的一侧取值。' + SOURCE_NOTE,
  };
}
function cmdCurrent(o) {
  const layer = layerOf(o);
  const width = lengthArg(o, 'width', undefined); need(width !== undefined && width > 0, '--width 必须 > 0');
  const rise = pickNum(o, 'rise', 10); need(rise > 0, '--rise 必须 > 0');
  const oz = ozOf(o, layer); need(oz > 0, '--oz 必须 > 0');
  const area = toMil(width) * toMil(copperThicknessMm(oz));
  const i = ipc2221Current(area, rise, layer);
  return {
    command: 'current',
    input: { width_mm: round(width, 3), copper_oz: oz, temp_rise_C: rise, layer },
    max_current_A: round(i, 2),
    note: '该值为 ΔT 上限对应的电流，工程上建议取 50%~70% 作为长期工作电流。' + SOURCE_NOTE,
  };
}
function cmdTable(o) {
  const rise = pickNum(o, 'rise', 10); need(rise > 0, '--rise 必须 > 0');
  const layerOz = o.oz === undefined ? { outer: 1, inner: 0.5 } : { outer: o.oz, inner: o.oz };
  need(layerOz.outer > 0 && layerOz.inner > 0, '--oz 必须 > 0');
  const rows = [];
  for (const i of [0.5, 1, 2, 3, 4, 5, 8, 10]) {
    const row = { current_A: i };
    for (const layer of ['outer', 'inner']) {
      const tMil = toMil(copperThicknessMm(layerOz[layer]));
      row[layer + '_mm'] = round(ipc2221AreaMil2(i, rise, layer) / tMil * MM_PER_MIL, 2);
    }
    rows.push(row);
  }
  return { command: 'table', copper_oz: o.oz === undefined ? null : o.oz, copper_oz_by_layer: layerOz, temp_rise_C: rise, rows, note: SOURCE_NOTE };
}
function cmdVia(o) {
  const d = lengthArg(o, 'drill', 0.3); need(d > 0, '--drill 必须 > 0');
  const platingUm = pickNum(o, 'plating', 25); need(platingUm > 0, '--plating 必须 > 0');
  const rise = pickNum(o, 'rise', 10); need(rise > 0, '--rise 必须 > 0');
  const current = pickNum(o, 'current', 2.0); need(current > 0, '--current 必须 > 0');
  const tpMm = platingUm / 1000;
  const area = toMil(Math.PI * d) * toMil(tpMm);
  const i = ipc2221Current(area, rise, 'outer');
  const needCount = Math.max(1, Math.ceil(current / Math.max(i * 0.6, 0.01)));
  return {
    command: 'via',
    input: { drill_mm: round(d, 3), plating_um: platingUm, temp_rise_C: rise, target_current_A: current },
    barrel_area_mil2: round(area, 1), max_current_per_via_A: round(i, 2), vias_needed: needCount,
    note: '过孔载流按电镀层圆筒截面估算；实际受孔壁均匀性、填充、散热与相邻铜影响，大电流路径建议 ≥2 个过孔并联并留余量。' + SOURCE_NOTE,
  };
}
function cmdZ0(o) {
  const type = o.type === undefined ? 'microstrip' : o.type;
  need(type === 'microstrip' || type === 'stripline', '--type 只能是 microstrip|stripline');
  let su = null;
  if (o.stackup !== undefined && o.stackup !== true) {
    su = getStackup(o.stackup);
    need(type === 'microstrip', '--stackup 预设只用于外层 microstrip；stripline 请显式传 --h/--b');
  }
  const w = lengthArg(o, 'w', undefined); need(w > 0, '--w 必须 > 0');
  const h = o.h !== undefined ? lengthArg(o, 'h', undefined) : (su ? su.prepregHmil * MM_PER_MIL : undefined);
  need(h > 0, '--h 必须 > 0（或传 --stackup <嘉立创叠层代码>）');
  const t = o.t !== undefined ? lengthArg(o, 't', type === 'stripline' ? 0.0175 : 0.035)
    : (su ? su.outerCuOz * MM2_PER_OZ : (type === 'stripline' ? 0.0175 : 0.035));
  need(t > 0, '--t 必须 > 0');
  const er = o.er !== undefined ? pickNum(o, 'er', 4.4) : (su ? su.er : 4.4); need(er > 0, '--er 必须 > 0');
  let z0, eeff, basis;
  let b = null;
  if (type === 'microstrip') {
    ({ z0, eeff } = microstripZ0(w, h, t, er));
    basis = 'IPC-2141 微带近似，适用 0.1<w/h<2.0';
  } else {
    b = o.b === undefined ? h * 2 : lengthArg(o, 'b', h * 2);
    ({ z0, eeff } = striplineZ0(w, b, t, er));
    basis = 'IPC-2141 对称带状线近似，b 为两参考面总介质厚度';
  }
  need(Number.isFinite(z0) && z0 > 0, '几何超出阻抗近似公式的有效范围');
  const out = {
    command: 'z0', type,
    input: { w_mm: round(w, 4), h_mm: round(h, 4), t_mm: round(t, 4), er },
    z0_ohm: round(z0, 2), eeff: round(eeff, 3), tpd_ps_per_mm: round(3.3356 * Math.sqrt(eeff), 3),
    basis, note: '解析式误差约 ±10%，正式投板用板厂阻抗计算/叠层报告确认。' + SOURCE_NOTE,
  };
  if (su) out.stackup = {
    code: su.code, layers: su.layers, prepregHmil: su.prepregHmil, er: su.er, outerCuOz: su.outerCuOz,
    outerFinishedCuMil: su.outerFinishedCuMil, solderMaskDk: su.solderMaskDk, material: su.material,
    preferredPlan: su.preferredPlan, bridgeSource: su.bridgeSource || null,
  };
  const bridgeRec = loadBridgeArg(o);
  if (bridgeRec) {
    out.bridgeTarget = jlcBridge.resolveImpedanceTarget(bridgeRec, {
      kind: 'singleEnded', targetOhm: o.target !== undefined ? o.target : 50,
    });
  }
  if (type === 'stripline') out.input.b_mm = round(b, 4);
  return out;
}
function cmdZdiff(o) {
  const type = o.type === undefined ? 'microstrip' : o.type;
  need(type === 'microstrip' || type === 'stripline', '--type 只能是 microstrip|stripline');
  let su = null;
  if (o.stackup !== undefined && o.stackup !== true) {
    su = getStackup(o.stackup);
    need(type === 'microstrip', '--stackup 预设只用于外层 microstrip；stripline 请显式传 --h/--b');
  }
  const w = lengthArg(o, 'w', undefined); need(w > 0, '--w 必须 > 0');
  const s = lengthArg(o, 's', undefined); need(s > 0, '--s 必须 > 0');
  const h = o.h !== undefined ? lengthArg(o, 'h', undefined) : (su ? su.prepregHmil * MM_PER_MIL : undefined);
  need(h > 0, '--h 必须 > 0（或传 --stackup <嘉立创叠层代码>）');
  const t = o.t !== undefined ? lengthArg(o, 't', type === 'stripline' ? 0.0175 : 0.035)
    : (su ? su.outerCuOz * MM2_PER_OZ : (type === 'stripline' ? 0.0175 : 0.035));
  need(t > 0, '--t 必须 > 0');
  const er = o.er !== undefined ? pickNum(o, 'er', 4.4) : (su ? su.er : 4.4); need(er > 0, '--er 必须 > 0');
  let z0, eeff, zdiff, b = null;
  if (type === 'microstrip') {
    ({ z0, eeff } = microstripZ0(w, h, t, er));
    zdiff = 2 * z0 * (1 - 0.48 * Math.exp(-0.96 * s / h));
  } else {
    b = o.b === undefined ? h * 2 : lengthArg(o, 'b', h * 2);
    ({ z0, eeff } = striplineZ0(w, b, t, er));
    zdiff = 2 * z0 * (1 - 0.347 * Math.exp(-2.9 * s / b));
  }
  need(Number.isFinite(zdiff) && zdiff > 0, '几何超出阻抗近似公式的有效范围');
  const out = {
    command: 'zdiff', type,
    input: { w_mm: round(w, 4), s_mm: round(s, 4), h_mm: round(h, 4), t_mm: round(t, 4), er },
    z0_single_ohm: round(z0, 2), zdiff_ohm: round(zdiff, 2), eeff: round(eeff, 3),
    note: '差分阻抗强耦合近似；实际以板厂叠层计算为准。USB/以太网/HDMI 等目标值以对应规范为准。' + SOURCE_NOTE,
  };
  if (su) out.stackup = {
    code: su.code, layers: su.layers, prepregHmil: su.prepregHmil, er: su.er, outerCuOz: su.outerCuOz,
    outerFinishedCuMil: su.outerFinishedCuMil, solderMaskDk: su.solderMaskDk, material: su.material,
    preferredPlan: su.preferredPlan, bridgeSource: su.bridgeSource || null,
  };
  const bridgeRec = loadBridgeArg(o);
  if (bridgeRec) {
    out.bridgeTarget = jlcBridge.resolveImpedanceTarget(bridgeRec, {
      kind: 'differential', targetOhm: o.target !== undefined ? o.target : 90,
    });
  }
  if (type === 'stripline') out.input.b_mm = round(b, 4);
  return out;
}

const SPACING_B = [
  [15, 0.05, 0.10, 0.10, 0.05], [30, 0.05, 0.10, 0.10, 0.05], [50, 0.10, 0.64, 0.64, 0.13],
  [100, 0.10, 0.64, 1.50, 0.13], [150, 0.20, 0.64, 3.20, 0.40], [170, 0.20, 1.25, 3.20, 0.40],
  [250, 0.20, 1.25, 6.40, 0.40], [300, 0.20, 1.25, 12.50, 0.40], [500, 0.25, 2.50, 12.50, 0.80],
];
const SPACING_OVER500 = [0.0025, 0.005, 0.025, 0.00305];
function cmdSpacing(o) {
  const v = pickNum(o, 'voltage', undefined); need(v > 0, '--voltage 必须 > 0');
  const where = o.where === undefined ? 'outer_bare' : o.where;
  need(['inner', 'outer_bare', 'outer_coated'].includes(where), '--where 只能是 inner|outer_bare|outer_coated');
  const altitude = pickNum(o, 'altitude', 0);
  const idx = where === 'inner' ? 1 : where === 'outer_bare' ? (altitude > 3050 ? 3 : 2) : 4;
  let base;
  if (v <= 500) base = SPACING_B.find((r) => v <= r[0])[idx];
  else base = SPACING_B[SPACING_B.length - 1][idx] + SPACING_OVER500[idx - 1] * (v - 500);
  return {
    command: 'spacing',
    input: { voltage_V_peak: v, where, altitude_m: altitude },
    category: 'B' + idx, min_spacing_mm: base, min_spacing_mil: round(toMil(base), 1),
    source: 'IPC-2221B Table 6-1',
    note: '适用于裸板导体。outer_coated 指永久聚合物涂层；装配后的三防涂层、元件引脚和端子按其对应类别检查。有安规要求时另按产品适用标准校核爬电距离与电气间隙。' + SOURCE_NOTE,
  };
}
function cmdDelay(o) {
  const er = pickNum(o, 'er', 4.4); need(er > 0, '--er 必须 > 0');
  const microstrip = !!o.microstrip;
  let eeff;
  if (microstrip) {
    const w = lengthArg(o, 'w', 0.2), h = lengthArg(o, 'h', 0.2);
    need(w > 0 && h > 0, '--w/--h 必须 > 0');
    ({ eeff } = microstripZ0(w, h, 0.035, er));
  } else eeff = er;
  const psMm = 3.3356 * Math.sqrt(eeff);
  return {
    command: 'delay',
    input: { er, microstrip },
    eeff: round(eeff, 3), ps_per_mm: round(psMm, 3), ps_per_inch: round(psMm * 25.4, 1), mm_per_100ps: round(100 / psMm, 2),
    note: '等长匹配时把允许的时偏 (ps) 除以 ps_per_mm 得到允许长度差 (mm)。' + SOURCE_NOTE,
  };
}
function cmdThermal(o) {
  const count = pickNum(o, 'count', 9); need(Number.isInteger(count) && count > 0, '--count 必须是正整数');
  const d = lengthArg(o, 'drill', 0.3); need(d > 0, '--drill 必须 > 0');
  const plating = pickNum(o, 'plating', 25); need(plating > 0, '--plating 必须 > 0');
  const thickness = lengthArg(o, 'thickness', 1.6); need(thickness > 0, '--thickness 必须 > 0');
  const spreading = pickNum(o, 'spreading', 2.0);
  const tp = plating / 1000;
  const area = Math.PI * d * tp;
  const areaM2 = area * 1e-6;
  const rOne = areaM2 > 0 ? (thickness * 1e-3) / (385.0 * areaM2) : Infinity;
  const rTotal = rOne / count + spreading;
  return {
    command: 'thermal',
    input: { count, drill_mm: round(d, 3), plating_um: plating, board_thickness_mm: round(thickness, 3) },
    r_single_K_per_W: round(rOne, 2), r_array_K_per_W: round(rTotal, 3),
    note: '只计铜筒导热，未含焊料填充、铜面扩散与对流；实际热阻通常低于该估算。焊盘下热过孔需按工艺做塞孔/树脂填充。' + SOURCE_NOTE,
  };
}
function cmdViafence(o) {
  const freq = pickNum(o, 'freq', 1000); need(freq > 0, '--freq 必须 > 0');
  const er = pickNum(o, 'er', 4.4); need(er > 0, '--er 必须 > 0');
  const div = pickNum(o, 'div', 20); need(div > 0, '--div 必须 > 0');
  const lam = 3.0e5 / (freq * Math.sqrt(er));
  return {
    command: 'viafence', input: { max_freq_MHz: freq, er, divisor: div },
    wavelength_mm: round(lam, 1), max_spacing_mm: round(lam / div, 2),
    note: '缝合过孔间距、屏蔽罩开孔尺寸应 < λ/' + div + '。低频板不必按此加密，取 3~5 mm 已足够；关键是围栏要接到同一个完整参考平面。' + SOURCE_NOTE,
  };
}
function cmdInset(o) {
  const h = lengthArg(o, 'h', 0.2); need(h > 0, '--h 必须 > 0');
  const ratio = pickNum(o, 'ratio', 20); need(ratio > 0, '--ratio 必须 > 0');
  return {
    command: 'inset', input: { h_mm: round(h, 3), ratio }, inset_mm: round(ratio * h, 2),
    note: '20H 抑制电源/地平面边缘辐射，代价是电源平面面积减小。面积紧张时可退到 3H~5H，但必须在地平面边缘补缝合过孔。' + SOURCE_NOTE,
  };
}
function cmdViaind(o) {
  const length = lengthArg(o, 'length', 1.6); need(length > 0, '--length 必须 > 0');
  const d = lengthArg(o, 'drill', 0.3); need(d > 0, '--drill 必须 > 0');
  const hCm = length / 10, rCm = d / 20;
  const L = 2 * hCm * (Math.log(2 * hCm / rCm) - 1);
  need(Number.isFinite(L) && L > 0, '长径比超出过孔电感近似公式的有效范围');
  return {
    command: 'viaind', input: { length_mm: round(length, 3), drill_mm: round(d, 3) }, inductance_nH: round(L, 3),
    note: '过孔电感与板厚成正比、与孔径弱相关。减小回流电感靠并联过孔和缩短板厚，不是靠加大孔径。' + SOURCE_NOTE,
  };
}
function cmdPdn(o) {
  const voltage = pickNum(o, 'voltage', 3.3); need(voltage > 0, '--voltage 必须 > 0');
  const tol = pickNum(o, 'tol', 5); need(tol > 0, '--tol 必须 > 0');
  const di = pickNum(o, 'di', 1.0); need(di > 0, '--di 必须 > 0');
  const dv = o.dv !== undefined ? o.dv : voltage * tol / 100;
  need(dv > 0, '--dv 必须 > 0');
  return {
    command: 'pdn',
    input: { voltage_V: voltage, tolerance_pct: tol, allowed_ripple_V: round(dv, 4), transient_A: di },
    target_impedance_ohm: round(dv / di, 4),
    note: '这是整个 PDN 在关注频段内必须低于的阻抗上限，不是单个电容的 ESR。频率越高越难满足，靠平面电容 + 就近去耦 + 多过孔并联共同压低。' + SOURCE_NOTE,
  };
}

function cmdPath(o) {
  const current = pickNum(o, 'current', undefined); need(current > 0, '--current 必须 > 0');
  const layer = layerOf(o);
  const rise = pickNum(o, 'rise', 10); need(rise > 0, '--rise 必须 > 0');
  const oz = ozOf(o, layer); need(oz > 0, '--oz 必须 > 0');
  const derate = pickNum(o, 'derate', 0.7); need(derate > 0, '--derate 必须 > 0');
  const deratePart = pickNum(o, 'deratePart', 1.0); need(deratePart > 0, '--derate-part 必须 > 0');
  const width = lengthArg(o, 'width', 1.0); need(width > 0, '--width 必须 > 0');
  const vias = pickNum(o, 'vias', 0); need(Number.isInteger(vias) && vias >= 0, '--vias 必须是非负整数');
  const viaDrill = lengthArg(o, 'viaDrill', 0.3);
  const plating = pickNum(o, 'plating', 25);

  const elems = [];
  const iTrace = ipc2221Current(toMil(width) * toMil(copperThicknessMm(oz)), rise, layer);
  elems.push({ element: '走线 ' + width.toFixed(2) + 'mm/' + oz + 'oz/' + layer, kind: 'copper', capacity_A: iTrace });
  if (vias > 0) {
    const varea = toMil(Math.PI * viaDrill) * toMil(plating / 1000);
    const iVia = ipc2221Current(varea, rise, 'outer');
    elems.push({ element: vias + '× 过孔 Ø' + viaDrill.toFixed(2) + 'mm', kind: 'copper', capacity_A: iVia * vias });
  }
  for (const [label, key] of [['连接器', 'connector'], ['保险丝', 'fuse'], ['0Ω 电阻/磁珠', 'resistor'], ['其他串联件', 'other']]) {
    if (o[key] !== undefined && o[key] !== true) elems.push({ element: label, kind: 'part', capacity_A: o[key] });
  }
  for (const e of elems) {
    e.derate = e.kind === 'copper' ? derate : deratePart;
    e.usable_A = e.capacity_A * e.derate;
  }
  let weakest = elems[0];
  for (const e of elems) if (e.usable_A < weakest.usable_A) weakest = e;
  const rating = weakest.usable_A;
  const ok = rating >= current || Math.abs(rating - current) < 1e-12;
  const complete = !!o.complete;
  const verdict = !ok ? '不足' : complete ? '估算通过' : '资料不全';
  let warn = '';
  if (ok && weakest.kind === 'part' && current > 0.95 * weakest.capacity_A) warn = '；瓶颈件已接近额定值，须确认温升与降额曲线';
  return {
    command: 'path',
    input: { target_current_A: current, layer, copper_oz: oz, derate_copper: derate, derate_part: deratePart, coverage_confirmed_by_caller: complete },
    elements: elems, weakest_element: weakest.element, path_rating_A: rating, verdict,
    note: '铜箔按 --derate 降额（IPC-2221 的 ΔT 本身已是限值）；器件按 --derate-part 降额，默认 1.0 表示直接用额定值。该值只覆盖输入环节。分别核对供电与回流，并用实际工况、压降和温升复核。' + (warn || '') + SOURCE_NOTE,
  };
}

const COMMANDS = { width: cmdWidth, current: cmdCurrent, table: cmdTable, via: cmdVia, z0: cmdZ0, zdiff: cmdZdiff, stackups: cmdStackups,
  bridge: cmdBridge, spacing: cmdSpacing, delay: cmdDelay, thermal: cmdThermal, viafence: cmdViafence, inset: cmdInset,
  viaind: cmdViaind, pdn: cmdPdn, path: cmdPath };

function runCalc(argv) {
  const { cmd, o, json } = parseArgv(argv || []);
  need(cmd && COMMANDS[cmd], '未知命令: ' + cmd + '（可用: ' + Object.keys(COMMANDS).join(', ') + '）');
  const out = COMMANDS[cmd](o);
  out.ok = true;
  return { out, json };
}

function main() {
  try {
    const { out } = runCalc(process.argv.slice(2));
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    // 与 yyy 的 CLI 类似：path 不足返回 1，未 complete 返回 3（供脚本门禁用）。
    if (out.command === 'path') process.exitCode = out.verdict === '不足' ? 1 : out.verdict === '资料不全' ? 3 : 0;
  } catch (e) {
    process.stderr.write('pcb_calc: ' + e.message + '\n');
    process.exitCode = 2;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ipc2221AreaMil2, ipc2221Current, microstripZ0, striplineZ0, runCalc, COMMANDS,
    cmdWidth, cmdCurrent, cmdTable, cmdVia, cmdZ0, cmdZdiff, cmdSpacing, cmdDelay, cmdThermal, cmdViafence,
    cmdInset, cmdViaind, cmdPdn, cmdPath, cmdStackups, cmdBridge, listStackups, getStackup, loadStackupData, jlcBridge };
}
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) main();
