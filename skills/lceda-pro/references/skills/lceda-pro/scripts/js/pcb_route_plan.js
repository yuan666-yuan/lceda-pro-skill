// lceda-pro skill / pcb_route_plan.js
// 布线前只读检查：不修改 PCB，只读取当前工程后给出「需要用户确认的布线计划」。
//   1) 按 profile 分类所有网络（ground / power / highCurrent / highSpeed / signal）；
//   2) 标出 VCC/GND、建议线宽/过孔、哪些网络列入 AI 手工布线建议、哪些留给铺铜；
//   3) 标出高速网络、差分对（含 PCB DRC 里已定义/未定义的差分对）；
//   4) 标出晶振/电感/天线等需要禁布的器件及现有禁布区；
//   5) 板框/铜层数/叠层铜厚从当前工程读取，不用向用户索要板子规格；
//   6) 返回 routeContext.pads/ratlines/lines/vias（mil）供 AI 自己设计 45° 路径，不调用自动布线。
// 官方 API：eda.pcb_Layer.getAllLayers/getTheNumberOfCopperLayers/getStackup、eda.pcb_PrimitiveComponent.getAll/getAllPinsByPrimitiveId、
//           eda.pcb_Net.getAllNetsName、eda.pcb_Drc.getAllNetClasses/getAllDifferentialPairs、
//           eda.pcb_Document.getRatlines、eda.pcb_PrimitiveRegion.getAll、eda.pcb_Primitive.findPrimitives/getPrimitivesBBox。
const TOOL = 'pcb_route_plan';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });
const { padGeometry } = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_PAD_GEOMETRY__) return globalThis.__LCEDA_PAD_GEOMETRY__;
  if (typeof require === 'function') return require('../lib/pad_geometry.js');
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/pad_geometry.js', 'lib/pad_geometry.js', '../lib/pad_geometry.js']) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    }
    if (process.mainModule && typeof process.mainModule.require === 'function') return process.mainModule.require(process.cwd() + '/scripts/lib/pad_geometry.js');
  }
  throw Object.assign(new Error('缺少共享模块 scripts/lib/pad_geometry.js：请通过 scripts/lceda-run.ps1 运行'), { code: 'PAD_GEOMETRY_MODULE_UNAVAILABLE' });
})();
const routeDrc = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_ROUTE_DRC__) return globalThis.__LCEDA_ROUTE_DRC__;
  if (typeof require === 'function') { try { return require('../lib/route_drc.js'); } catch (e) {} }
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/route_drc.js', 'lib/route_drc.js', '../lib/route_drc.js']) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    }
  }
  return null;
})();

const DEFAULTS = {
  netPatterns: {
    ground: ['^GND', '^AGND$', '^DGND$', '^PGND$', '^GNDA$', '^GNDD$', '^SGND$', '^CGND$', '^FGND$', '^VSS', '^0V$'],
    power: ['^VCC', '^VDD', '^VBAT', '^VIN', '^VBUS', '^VSYS', '^VOUT', '^VCORE', '^\\+?3V3', '^\\+?5V', '^\\+?12V', '^\\+?24V', '^\\+?1V8', '^PWR(?!(?:_|-)?(?:HOLD|KEY|BTN|BUTTON|EN|ENABLE|PG|GOOD|OK|DET|DETECT|STAT|STATUS|FAULT|INT|IRQ|RST|RESET|CTL|CTRL|LED|FLAG)(?:$|[_-]))', '^AVDD', '^DVDD', '^VREF'],
    highCurrent: ['^MOTOR', '^VCHG', '^BAT_?P', '^VDRV', '^COIL', '^HEATER'],
    switching: ['^SW\\d*$', '^LX\\d*$', '^PH\\d*$', '^PHASE', '^BUCK_?SW', '^BOOST_?SW', '^DCDC_?SW', '^BOOT_?CAP', '^BST\\d*$'],
    analogSensitive: ['^FB\\d*$', '^VFB', '^VSENSE', '^COMP\\d*$', '^ADC', '^AIN', '^MIC', '^AUDIO', '^NTC', '^IREF'],
    lowSpeed: ['^SWD', 'SWDIO$', 'SWCLK$', '^JTAG', '^(JTAG_?|J)?(TCK|TMS|TDI|TDO|N?TRST)$'],
    highSpeed: ['^CLK', 'CLK$', '^XTAL', '^OSC', '^HSE', '^LSE', '^USB_?D[+-]?[PNM]?$', '^D[+-]$', '^MISO', 'MISO$', '^MOSI', 'MOSI$', '^SCK', 'SCK$', '^SCLK', 'SCLK$', '^QSPI', '^SDIO', '^ETH_', '^MIPI', '^HDMI', '^DDR', '^CAN_?[HL]$', '^RS485'],
    diffPairs: [['USB_DP', 'USB_DM']],
    autoDetectDiffPairs: true,
  },
  widthMil: { signal: 6, power: 16, ground: 16, highCurrent: 24, switching: 24, highSpeed: 8, analogSensitive: 8, diffPair: 6, neckMin: 5 },
  clearanceMil: { signal: 6, min1oz: 4, min2oz: 6.3 },
  via: {
    signal: { hole: 12, diameter: 20 }, power: { hole: 16, diameter: 28 }, highCurrent: { hole: 20, diameter: 36 },
    switching: { hole: 16, diameter: 28 }, highSpeed: { hole: 12, diameter: 20 }, groundStitch: { hole: 12, diameter: 20, spacing: 100 },
  },
  routing: {
    routeMode: 'no-ground', pourNets: ['GND'], ignoreNets: ['GND', 'AGND', 'PGND', 'DGND'],
    primaryLayer: 1, bottomMaxJumperMil: 220, minPadExitMil: 12, crystalMaxVias: 0,
    highSpeedMaxVias: 2, signalMaxViasPerNet: 2, maxAvgViasPerSignalNet: 1.5,
    highSpeedSpacingFactor: 3, busRiverMaxBundle: 5, gndPourChannelMinMil: 24,
    // v5.7 padExits 代码 fallback（profile 未升级也可运行）：仅同侧单排周边密脚成组。
    padEscapeGroupMinPins: 4, padEscapeDensePitchMil: 50, padEscapeRowToleranceMil: 3,
    padEscapeLengthMil: 0, padEscapeDirection: 'straight',
  },
  placement: { icPatterns: ['^U\\d', '^IC\\d', '^Q\\d'], decouplingPatterns: ['^C\\d'], crystalPatterns: ['^Y\\d', '^X\\d', '^XTAL'], antennaPatterns: ['^ANT', '^U_ANT', '^AE\\d', '^RF_?ANT'] },
  pour: { keepout: { componentPatterns: ['^ANT', '^Y\\d', '^X\\d', '^RF_?ANT', '^U_ANT', '^AE\\d', '^L\\d', '^T\\d'], marginMil: 20, ruleTypes: [5, 7], layers: ['top', 'bottom'] } },
  board: { copperLayers: null, baseCopperOz: 1 },
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function deepMerge(base, over) {
  if (!isObj(over)) return base;
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  for (const k of Object.keys(over)) {
    const ov = over[k];
    if (isObj(ov) && isObj(out[k])) out[k] = deepMerge(out[k], ov);
    else out[k] = ov;
  }
  return out;
}
const P = deepMerge(DEFAULTS, A.profile || {});
const NP = P.netPatterns || {}, RT = P.routing || {}, WIDTH = P.widthMil || {}, VIA = P.via || {}, PL = P.placement || {}, KO = (P.pour && P.pour.keepout) || {}, CLR = P.clearanceMil || {};
const matchers = (list) => (Array.isArray(list) ? list : []).map((p) => {
  if (p instanceof RegExp) return p;
  try { return new RegExp(String(p)); } catch (e) { W.push('忽略无效匹配正则: ' + String(p)); return null; }
}).filter(Boolean);
const matchAny = (list, s) => matchers(list).some((r) => r.test(String(s || '')));
function classifyNetDetailed(n, argsNetClass, profileNetClass) {
  const net = String(n || '');
  for (const [source, map] of [['args.netClass', argsNetClass], ['profile.netClass', profileNetClass]]) {
    if (!isObj(map)) continue;
    const entries = [];
    for (const [key, value] of Object.entries(map)) {
      if (Array.isArray(value)) for (const token of value) entries.push({ token: String(token), cls: key });
      else if (typeof value === 'string' && value) entries.push({ token: key, cls: value });
    }
    const exact = entries.find((e) => e.token === net);
    if (exact) return { class: exact.cls, classSource: source, classOverride: { source, match: exact.token, matchType: 'exact' } };
    for (const e of entries) {
      try { if (new RegExp(e.token).test(net)) return { class: e.cls, classSource: source, classOverride: { source, match: e.token, matchType: 'regex' } }; } catch (err) { /* ignore invalid override regex */ }
    }
  }
  if (!net) return { class: 'signal', classSource: 'default' };
  for (const cls of ['ground', 'switching', 'highCurrent', 'power', 'analogSensitive', 'lowSpeed', 'highSpeed']) {
    if (matchAny(NP[cls], net)) return { class: cls, classSource: 'netPatterns' };
  }
  return { class: 'signal', classSource: 'default' };
}
function classifyNet(n) { return classifyNetDetailed(n, A.netClass, A.profile && A.profile.netClass).class; }
const targetWidth = (cls) => cls === 'lowSpeed' ? num(WIDTH.signal, 6) : num(WIDTH[cls], num(WIDTH.signal, 6));
const viaClass = (cls) => (cls === 'ground' ? 'power' : (cls === 'lowSpeed' || cls === 'highSpeed' || cls === 'analogSensitive') ? 'signal' : cls);
const targetVia = (cls) => VIA[viaClass(cls)] || VIA.signal || { hole: 12, diameter: 20 };
function toMil(v, unit) {
  const u = String(unit || 'mm').toLowerCase();
  if (u === 'mil') return v;
  if (u === 'inch' || u === 'in') return v * 1000;
  if (u === 'um' || u === 'µm') return v / 25.4;
  return v * 39.37007874;
}
async function readProjectRuleFloors(outerOz) {
  const out = { source: 'profile', traceMinMil: null, viaHoleMinMil: null, viaDiameterMinMil: null, holeToHoleMinMil: null };
  try {
    if (!eda.pcb_Drc || typeof eda.pcb_Drc.getCurrentRuleConfiguration !== 'function') return out;
    const cfg = await eda.pcb_Drc.getCurrentRuleConfiguration();
    const c = cfg && cfg.config ? cfg.config : cfg;
    if (!c) return out;
    const key = outerOz >= 1.8 ? 'copperThickness2oz' : 'copperThickness1oz';
    const tr = c.Physics && c.Physics.Track && (c.Physics.Track[key] || c.Physics.Track.copperThickness1oz);
    if (tr && tr.form && tr.form.data) {
      const vals = Object.values(tr.form.data).map((x) => num(x && x.minValue, null)).filter((x) => x != null);
      if (vals.length) out.traceMinMil = round(toMil(Math.max(...vals), tr.unit), 3);
    }
    const viaRaw = c.Physics && c.Physics['Via Size'];
    const viaObj = viaRaw && (viaRaw.viaSize || viaRaw);
    const vf = viaObj && (viaObj.form || viaObj);
    if (vf) {
      if (typeof vf.viaInnerdiameterMin === 'number') out.viaHoleMinMil = round(toMil(vf.viaInnerdiameterMin, viaObj.unit || viaRaw.unit || 'mm'), 3);
      if (typeof vf.viaOuterdiameterMin === 'number') out.viaDiameterMinMil = round(toMil(vf.viaOuterdiameterMin, viaObj.unit || viaRaw.unit || 'mm'), 3);
    }
    const other = c.Spacing && c.Spacing['Other Spacing'] && c.Spacing['Other Spacing'].otherClearance;
    if (other && other.form && typeof other.form.hole2Hole === 'number') out.holeToHoleMinMil = round(toMil(other.form.hole2Hole, other.unit || 'mm'), 3);
    if (out.traceMinMil != null || out.viaHoleMinMil != null || out.viaDiameterMinMil != null || out.holeToHoleMinMil != null) out.source = 'project-drc';
  } catch (e) { W.push('读取工程 DRC 下限失败（继续使用 profile）：' + msgOf(e)); }
  return out;
}
function ipc2152CurrentA(widthMil, oz, dT, isInner) {
  const w = Math.max(1, num(widthMil, 6)), tMil = Math.max(0.5, num(oz, 1)) * 1.378;
  const area = w * tMil;
  const k = isInner ? 0.024 : 0.048;
  return round(k * Math.pow(Math.max(1, num(dT, 10)), 0.44) * Math.pow(area, 0.725), 2);
}

async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
function canvasHint(e) {
  return /没有相关订阅|扩展 API 不可用|extensionApi/i.test(msgOf(e)) ? '；提示：PCB 编辑器未加载（客户端 pro-pcb 模块版本不匹配或不是离线/半离线模式时会出现）。' : '';
}
async function waitProject(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const p = await eda.dmt_Project.getCurrentProjectInfo();
      if (p) {
        const b = await eda.dmt_Board.getAllBoardsInfo();
        if (Array.isArray(b) && b.length) return p;
      }
    } catch (e) { /* 工程加载中 */ }
    await sleep(700);
  }
  try { return await eda.dmt_Project.getCurrentProjectInfo(); } catch (e) { return null; }
}
async function openAndActivate(uuid) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开 PCB 失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  if ((await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw Object.assign(new Error('激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(500);
}
async function readRatlines() {
  const byNet = new Map(); const items = []; let total = 0, len = 0;
  let cursor, guard = 0;
  do {
    const page = await eda.pcb_Document.getRatlines({ cursor, limit: 1000 });
    if (!page || !Array.isArray(page.items)) break;
    for (const r of page.items) {
      total += 1; len += num(r.length, 0);
      const k = r.net || '(no-net)';
      const cur = byNet.get(k) || { net: k, count: 0, length: 0 };
      cur.count += 1; cur.length += num(r.length, 0); byNet.set(k, cur);
      if (items.length < 2000 && r.start && r.end) {
        items.push({ net: k, length: round(num(r.length, 0), 3),
          start: { x: round(num(r.start.x, 0), 3), y: round(num(r.start.y, 0), 3) },
          end: { x: round(num(r.end.x, 0), 3), y: round(num(r.end.y, 0), 3) } });
      }
    }
    cursor = page.nextCursor;
    if (!page.hasMore || !cursor) break;
    if (++guard > 100) { W.push('飞线分页超过 100 页，已截断'); break; }
  } while (true);
  return { total, length: round(len), byNet, items };
}
function normalizePairs(raw) {
  const list = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? Object.values(raw) : []);
  const out = [];
  for (const p of list) {
    if (!p) continue;
    const name = String(p.name || p.pairName || '');
    const pos = String(p.positiveNet || p.p || p.pNet || p.pnet || '');
    const neg = String(p.negativeNet || p.n || p.nNet || p.nnet || '');
    if (name || (pos && neg)) out.push({ name, p: pos, n: neg });
  }
  return out;
}
const SUSPECT_POWER = /VCC|VDD|VSS|GND|PWR|POWER|VBAT|VIN|VOUT|VBUS|VSYS|3V3|5V|12V|24V/i;
function estimateCopperOz(st, fallbackOz) {
  if (!st || !Array.isArray(st.layers)) return { outerOz: num(fallbackOz, 1), innerOz: null, source: 'profile-default' };
  const u = String(st.unit || 'mm').toLowerCase();
  const toMm = (v) => (u === 'um' || u === 'µm' ? v / 1000 : u === 'mil' ? v * 0.0254 : u === 'inch' || u === 'in' ? v * 25.4 : v);
  const cop = st.layers.filter((l) => l && (l.kind === 'copper' || l.layerId === 1 || l.layerId === 2) && num(l.thickness, 0) > 0);
  if (!cop.length) return { outerOz: num(fallbackOz, 1), innerOz: null, source: 'profile-default' };
  const ozOf = (l) => round(toMm(num(l.thickness, 0.035)) / 0.035, 2);
  const outer = cop.filter((l) => l.layerId === 1 || l.layerId === 2).map(ozOf);
  const inner = cop.filter((l) => l.layerId !== 1 && l.layerId !== 2).map(ozOf);
  return { outerOz: outer.length ? Math.max(...outer) : ozOf(cop[0]), innerOz: inner.length ? Math.max(...inner) : null, source: 'stackup' };
}
function impedanceHint(name) {
  const s = String(name || '');
  if (/USB|^D[+-]$/i.test(s)) return '90ohm (USB)';
  if (/CAN|RS485|485/i.test(s)) return '120ohm (CAN/RS485)';
  if (/ETH|MDI|RGMII|MIPI|CSI|DSI|HDMI|LVDS|PCIE|SATA/i.test(s)) return '100ohm (HighSpeed Diff)';
  return '90-100ohm (Diff)';
}
function autoDiscoverDiffPairs(netNames) {
  const set = new Set(netNames), used = new Set(), found = [];
  const rules = [
    [/^(.+?)[_-]?DP$/i, (m) => [m[1] + '_DM', m[1] + '-DM', m[1] + 'DM']],
    [/^(.+?)[_-]?D\+$/i, (m) => [m[1] + '_D-', m[1] + '-D-', m[1] + 'D-']],
    [/^D\+$/i, () => ['D-']],
    [/^(.+?)_P(\d*)$/i, (m) => [m[1] + '_N' + m[2]]],
    [/^(.+?)([+-])(\d*)$/, (m) => (m[2] === '+' ? [m[1] + '-' + m[3]] : [])],
    [/^(CAN[_-]?)H(\d*)$/i, (m) => [m[1] + 'L' + m[2]]],
    [/^(RS485[_-]?)A(\d*)$/i, (m) => [m[1] + 'B' + m[2]]],
    [/^(.+?)TXP(\d*)$/i, (m) => [m[1] + 'TXN' + m[2]]],
    [/^(.+?)RXP(\d*)$/i, (m) => [m[1] + 'RXN' + m[2]]],
  ];
  for (const p of netNames) {
    if (used.has(p)) continue;
    for (const [re, gen] of rules) {
      const m = re.exec(p);
      if (!m) continue;
      const cand = gen(m).find((c) => c !== p && set.has(c) && !used.has(c));
      if (cand) {
        used.add(p); used.add(cand);
        const base = p.replace(/([_-]?(DP|D\+|P|H|A)|\+)$/i, '') || p;
        found.push({ name: 'AUTO_' + base.replace(/[^A-Za-z0-9_]/g, '_'), p, n: cand, source: 'auto', impedanceHint: impedanceHint(p) });
        break;
      }
    }
  }
  return found;
}
function isExcludedInductor(des, padCount, footprintText, cfg) {
  const maxPads = num(cfg && cfg.maxPads, 4);
  if (typeof padCount === 'number' && padCount > maxPads) return true;
  const exPats = (cfg && Array.isArray(cfg.excludeFootprintPatterns) && cfg.excludeFootprintPatterns.length)
    ? cfg.excludeFootprintPatterns
    : ['RJ45', 'JACK', 'CONN', 'USB', 'HEADER', 'FPC', 'CARD', 'HDMI', 'DB9'];
  if (footprintText && matchAny(exPats, footprintText)) return true;
  return false;
}
function detectKeepoutCategory(des, padCount, footprintText) {
  const cats = KO.categories && isObj(KO.categories) ? KO.categories : null;
  if (cats) {
    for (const k of Object.keys(cats)) {
      if (matchAny(cats[k].patterns, des)) {
        if (k === 'mountingHole' && typeof padCount === 'number' && padCount > 1 && !/^MH\d/i.test(String(des || ''))) continue;
        if (k === 'inductor' && isExcludedInductor(des, padCount, footprintText, cats[k])) continue;
        return { category: k, policy: cats[k] };
      }
    }
  }
  if (matchAny(PL.antennaPatterns, des)) return { category: 'antenna', policy: null };
  if (matchAny(PL.crystalPatterns, des)) return { category: 'crystal', policy: null };
  if (matchAny(['^L\\d', '^T\\d'], des) && !isExcludedInductor(des, padCount, footprintText, null)) return { category: 'inductor', policy: null };
  return { category: 'general', policy: null };
}

try {
  const project = await waitProject(30000);
  if (!project) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot());
  await openAndActivate(pcbUuid);

  // ---------- 板框 / 层 ----------
  let boardBox = null;
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    const ids = ((page && page.items) || []).map((it) => it.primitiveId).filter(Boolean);
    if (ids.length) {
      const b = await eda.pcb_Primitive.getPrimitivesBBox(ids);
      if (b) boardBox = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
  } catch (e) { W.push('读取板框失败：' + msgOf(e)); }
  if (!boardBox) W.push('未读到 11 号层板框：手工走线仍可执行，但板边/铺铜边界无法验收，最终交付前必须补闭合板框；pcb_place 的 200mil 包围盒兜底只用于布局。');
  let layers = [];
  try { layers = (await eda.pcb_Layer.getAllLayers()) || []; } catch (e) { W.push('读取层失败：' + msgOf(e)); }
  let copperLayers = null;
  try { copperLayers = num(await eda.pcb_Layer.getTheNumberOfCopperLayers(), null); } catch (e) { /* fallback below */ }
  const activeCopper = layers.filter((l) => (l.type === 'SIGNAL' || l.type === 'PLANE') && (l.layerStatus == null || l.layerStatus === 1)).map((l) => l.id);
  if (copperLayers == null) copperLayers = activeCopper.length || null;
  let stackup = null;
  try {
    if (eda.pcb_Layer && typeof eda.pcb_Layer.getStackup === 'function') {
      const st = await eda.pcb_Layer.getStackup();
      if (st && Array.isArray(st.layers)) {
        stackup = {
          totalThickness: st.totalThickness, unit: st.unit,
          copperLayers: st.layers.filter((l) => l.kind === 'copper').map((l) => ({ layerId: l.layerId, layerName: l.layerName, kind: l.kind, material: l.material, thickness: l.thickness })),
          layers: st.layers.map((l) => ({ layerId: l.layerId, layerName: l.layerName, kind: l.kind, thickness: l.thickness, material: l.material })),
        };
      }
    }
  } catch (e) { W.push('读取叠层/铜厚失败：' + msgOf(e)); }
  const profileCopper = P.board && P.board.copperLayers != null ? num(P.board.copperLayers, null) : null;
  if (profileCopper != null && copperLayers != null && profileCopper !== copperLayers) {
    W.push('当前 PCB 实际铜层数 ' + copperLayers + ' 与 profile.board.copperLayers=' + profileCopper + ' 不一致；板子规格以当前工程为准，请确认是否换了 profile（2/4 层档）或覆盖 pour.layers。');
  }

  // ---------- 元件/焊盘/网络 ----------
  let allNets = [];
  try { allNets = (await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName())) || []; } catch (e) { W.push('读取网络名失败：' + msgOf(e)); }
  let netClasses = [];
  try { netClasses = (await eda.pcb_Drc.getAllNetClasses()) || []; } catch (e) { W.push('读取网络类失败：' + msgOf(e)); }
  let rawComps = [];
  try { rawComps = (await eda.pcb_PrimitiveComponent.getAll()) || []; } catch (e) { W.push('读取器件失败：' + msgOf(e)); }
  const comps = [];
  const padNetCount = new Map();
  const padRecords = [];
  const padExits = [];
  let invalidPadCount = 0;
  const invalidPadsSample = [];
  const minPadExit = num(RT.minPadExitMil, 12);
  for (const c of rawComps) {
    try {
      const id = c.getState_PrimitiveId();
      const designator = String(c.getState_Designator() || '');
      const ax = num(c.getState_X && c.getState_X(), 0), ay = num(c.getState_Y && c.getState_Y(), 0);
      let box = null;
      try { const b = await eda.pcb_Primitive.getPrimitivesBBox([id]); if (b) box = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }; } catch (e) { W.push('bbox ' + designator + ': ' + msgOf(e)); }
      const cx = box ? (box.minX + box.maxX) / 2 : ax, cy = box ? (box.minY + box.maxY) / 2 : ay;
      const pads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id).catch(() => [])) || [];
      const nets = [];
      for (const p of pads) {
        let net = '';
        try { net = String(p.getState_Net() || ''); } catch (e) { /* ignore */ }
        if (net) { nets.push(net); padNetCount.set(net, (padNetCount.get(net) || 0) + 1); }
        if (padRecords.length < 10000) {
          try {
            const padId = p.getState_PrimitiveId ? p.getState_PrimitiveId() : null;
            let pg = padGeometry(p);
            // v6.0：USB-C 等 POLYGON 焊盘若未能从数组解析，直接用官方 getPrimitivesBBox([padId]) 补齐真实外接框
            if (!pg.valid && padId && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
              const fb = await eda.pcb_Primitive.getPrimitivesBBox([padId]).catch(() => null);
              if (fb) pg = padGeometry(p, { fallbackBBox: fb });
            }
            const px = pg.x != null ? round(pg.x, 3) : round(num(p.getState_X(), 0), 3);
            const py = pg.y != null ? round(pg.y, 3) : round(num(p.getState_Y(), 0), 3);
            const pLayer = pg.layer != null ? pg.layer : num(p.getState_Layer(), null);
            const pw = pg.valid ? round(pg.width, 2) : null;
            const ph = pg.valid ? round(pg.height, 2) : null;
            const layerIds = pg.layerIds;
            const padBox = pg.valid
              ? { minX: round(pg.bbox.minX, 3), minY: round(pg.bbox.minY, 3), maxX: round(pg.bbox.maxX, 3), maxY: round(pg.bbox.maxY, 3) }
              : null;
            const padNumber = String(p.getState_PadNumber());
            const geomOk = pg.valid && pw != null && ph != null && Array.isArray(layerIds) && layerIds.length > 0;
            if (!geomOk) {
              invalidPadCount += 1;
              if (invalidPadsSample.length < 20) {
                invalidPadsSample.push({ designator, padNumber, reason: pg.valid ? 'MISSING_LAYER_IDS' : (pg.reason || 'UNKNOWN') });
              }
            }
            padRecords.push({ designator, padNumber, net, x: px, y: py, layer: pLayer, width: pw, height: ph, layerIds, bbox: padBox, shape: pg.shape || null, isThroughHole: !!pg.isThroughHole });
            const isSingleSmd = geomOk && !pg.isThroughHole && layerIds.length === 1;
            if (net && isSingleSmd && Math.abs(pw - ph) >= 3 && padExits.length < 4000) {
              const axis = pw >= ph ? 'H' : 'V';
              const sgn = axis === 'H' ? (px >= cx ? 1 : -1) : (py >= cy ? 1 : -1);
              const dist = round(Math.max(Math.max(pw, ph) / 2 + 8, minPadExit), 1);
              padExits.push({
                designator, padNumber, net, layer: layerIds[0] || pLayer || 1,
                axis, exitX: round(px + (axis === 'H' ? sgn * dist : 0), 2), exitY: round(py + (axis === 'V' ? sgn * dist : 0), 2),
                minStubMil: minPadExit,
              });
            }
          } catch (e) {
            invalidPadCount += 1;
            if (invalidPadsSample.length < 20) {
              invalidPadsSample.push({ designator, padNumber: '', reason: 'PAD_READ_EXCEPTION' });
            }
          }
        }
      }
      let fpName = '';
      try {
        fpName = String((c.getState_FootprintName && c.getState_FootprintName()) || (c.getState_Name && c.getState_Name()) || '');
      } catch (e) { /* ignore */ }
      comps.push({ designator, footprint: fpName, box, rawPadCount: pads.length, nets: Array.from(new Set(nets)) });
    } catch (e) { W.push('读取器件失败：' + msgOf(e)); }
  }
  // ---------- v5.7 QFP/SOIC 周边单排密脚成组逃逸 ----------
  // 仅重排“同器件、同层、同侧、同单排”的现有 padExits；多排 BGA 不进入本逻辑。
  const escapeFailed = [];
  const escapeGroups = [];
  const escapeMinPins = Math.max(2, Math.floor(num(RT.padEscapeGroupMinPins, 4)));
  const escapeDensePitch = Math.max(1, num(RT.padEscapeDensePitchMil, 50));
  const escapeRowTol = Math.max(0.1, num(RT.padEscapeRowToleranceMil, 3));
  const escapeStyle = /^(45|diagonal45|diagonal|trapezoid135)$/i.test(String(RT.padEscapeDirection || 'straight')) ? 'diagonal45' : 'straight';
  const exitForPad = (p) => padExits.find((e) => e.designator === p.designator && String(e.padNumber) === String(p.padNumber));
  function orient2(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
  function escapeSegmentsCross(a, b, c, d) {
    const o1 = orient2(a, b, c), o2 = orient2(a, b, d), o3 = orient2(c, d, a), o4 = orient2(c, d, b);
    return ((o1 > 1e-7 && o2 < -1e-7) || (o1 < -1e-7 && o2 > 1e-7)) && ((o3 > 1e-7 && o4 < -1e-7) || (o3 < -1e-7 && o4 > 1e-7));
  }
  for (const comp of comps) {
    const cpads = padRecords.filter((p) => p.designator === comp.designator && exitForPad(p));
    if (cpads.length < escapeMinPins) continue;
    const cx = comp.box ? (comp.box.minX + comp.box.maxX) / 2 : 0;
    const cy = comp.box ? (comp.box.minY + comp.box.maxY) / 2 : 0;
    const buckets = new Map();
    for (const p of cpads) {
      const e = exitForPad(p), axis = e.axis;
      const side = axis === 'H' ? (p.x >= cx ? 'right' : 'left') : (p.y >= cy ? 'top' : 'bottom');
      const key = [p.layer || 1, axis, side].join('|');
      const list = buckets.get(key) || []; list.push({ p, e, side }); buckets.set(key, list);
    }
    for (const [key, list] of buckets) {
      if (list.length < escapeMinPins) continue;
      const axis = list[0].e.axis, side = list[0].side;
      list.sort((a, b) => axis === 'H' ? (a.p.y - b.p.y || Number(a.p.padNumber) - Number(b.p.padNumber)) : (a.p.x - b.p.x || Number(a.p.padNumber) - Number(b.p.padNumber)));
      const rowCoords = list.map((x) => axis === 'H' ? x.p.x : x.p.y);
      // 多排/阵列焊盘不是单排 QFP/SOIC 周边脚，保留旧逐盘输出，不做成组逃逸。
      if (Math.max(...rowCoords) - Math.min(...rowCoords) > escapeRowTol) continue;
      const pitches = [];
      for (let i = 1; i < list.length; i++) pitches.push(axis === 'H' ? Math.abs(list[i].p.y - list[i - 1].p.y) : Math.abs(list[i].p.x - list[i - 1].p.x));
      pitches.sort((a, b) => a - b);
      const medianPitch = pitches.length ? pitches[Math.floor(pitches.length / 2)] : Infinity;
      if (!(medianPitch > 0 && medianPitch <= escapeDensePitch)) continue;
      const groupId = comp.designator + '.' + side;
      const selected = new Set(list.map((x) => x.p));
      // 先移除这一侧的旧逐盘锚点，再原子替换为一组；失败时输出 escapeFailed 而不留下半组。
      for (let i = padExits.length - 1; i >= 0; i--) {
        const e = padExits[i];
        if (e.designator === comp.designator && Array.from(selected).some((x) => String(x.padNumber) === String(e.padNumber))) padExits.splice(i, 1);
      }
      const assigned = [];
      let failure = '';
      const used = new Set(padExits.map((e) => [round(e.exitX, 3), round(e.exitY, 3), e.layer || 1].join(',')));
      for (let i = 0; i < list.length; i++) {
        const p = list[i].p, old = list[i].e;
        const configuredLen = num(RT.padEscapeLengthMil, num(RT.escapeLengthMil, 0));
        const len = round(Math.max(minPadExit, configuredLen > 0 ? configuredLen : Math.max(p.width, p.height) / 2 + 8), 2);
        const nx = side === 'right' ? 1 : (side === 'left' ? -1 : 0), ny = side === 'top' ? 1 : (side === 'bottom' ? -1 : 0);
        const tx = axis === 'V' ? 1 : 0, ty = axis === 'H' ? 1 : 0;
        const tangentSign = i < list.length / 2 ? -1 : 1;
        const normalLen = escapeStyle === 'diagonal45' ? len / Math.SQRT2 : len;
        const tangentLen = escapeStyle === 'diagonal45' ? tangentSign * len / Math.SQRT2 : 0;
        const exitX = round(p.x + nx * normalLen + tx * tangentLen, 2), exitY = round(p.y + ny * normalLen + ty * tangentLen, 2);
        const a = [p.x, p.y], b = [exitX, exitY];
        const anchorKey = [round(exitX, 3), round(exitY, 3), old.layer || 1].join(',');
        if (!(len > 0) || !isFinite(exitX) || !isFinite(exitY)) { failure = 'invalid-length-or-coordinate'; break; }
        if (used.has(anchorKey)) { failure = 'duplicate-anchor:' + p.padNumber; break; }
        if (cpads.some((q) => q !== p && Math.abs(q.x - exitX) <= q.width / 2 + 0.01 && Math.abs(q.y - exitY) <= q.height / 2 + 0.01)) { failure = 'anchor-pad-collision:' + p.padNumber; break; }
        if (assigned.some((x) => {
          const q = cpads.find((z) => String(z.padNumber) === String(x.padNumber));
          return q && escapeSegmentsCross(a, b, [q.x, q.y], [x.exitX, x.exitY]);
        })) { failure = 'crossing-escape:' + p.padNumber; break; }
        assigned.push({
          designator: p.designator, padNumber: p.padNumber, net: p.net, layer: old.layer,
          axis, exitX, exitY, minStubMil: len,
          escapeGroup: groupId, escapeIndex: i, escapeDirection: escapeStyle, escapeLengthMil: len,
          side, pinOrder: axis === 'H' ? p.y : p.x,
        });
        used.add(anchorKey);
      }
      if (failure) {
        const nets = Array.from(new Set(list.map((x) => x.p.net).filter(Boolean)));
        escapeFailed.push({ code: 'escapeFailed', designator: comp.designator, side, padNumbers: list.map((x) => String(x.p.padNumber)), nets, reason: failure });
        W.push('QFP/SOIC 成组逃逸失败 ' + groupId + ': ' + failure + '；该组未输出 padExits，请人工处理。');
      } else {
        for (const e of assigned) padExits.push(e);
        escapeGroups.push({ group: groupId, designator: comp.designator, side, axis, direction: escapeStyle, pads: assigned.length, medianPitchMil: round(medianPitch, 3), padNumbers: assigned.map((e) => String(e.padNumber)) });
      }
    }
  }

  const allNetSet = new Set(allNets.filter(Boolean));
  for (const n of padNetCount.keys()) allNetSet.add(n);
  const netNames = Array.from(allNetSet).sort();

  // ---------- 飞线与布线范围 ----------
  const before = await readRatlines();
  if (before.total > 2000) W.push('飞线共 ' + before.total + ' 条，routeContext.ratlines 只保留前 2000 条；可按网络用 pcb_Document.getRatlines({net}) 分页查。');
  const pendingMap = before.byNet instanceof Map ? before.byNet : new Map();
  const routeMode = A.routeMode || RT.routeMode || 'no-ground';
  const ignore = new Set((Array.isArray(RT.ignoreNets) ? RT.ignoreNets : []).concat(Array.isArray(A.ignoreNets) ? A.ignoreNets : []));
  for (const n of (Array.isArray(RT.pourNets) ? RT.pourNets : [])) ignore.add(n);
  const explicit = Array.isArray(A.routingNets) && A.routingNets.length ? new Set(A.routingNets) : null;
  const copperOz = estimateCopperOz(stackup, P.board && P.board.baseCopperOz);
  const fabMinWidthMil = copperOz.outerOz >= 1.8 ? num(CLR.min2oz, 6.3) : num(CLR.min1oz, 4);
  const projectFloors = await readProjectRuleFloors(copperOz.outerOz);
  const traceFloorMil = Math.max(fabMinWidthMil, num(projectFloors.traceMinMil, 0));
  const viaFloor = { hole: num(projectFloors.viaHoleMinMil, 0), diameter: num(projectFloors.viaDiameterMinMil, 0), annularMin: num(P.review && P.review.minAnnularRingMil, 4) };
  const clearanceFloorMil = Math.max(copperOz.outerOz >= 1.8 ? Math.max(num(CLR.min2oz, 6.3), fabMinWidthMil) : num(CLR.min1oz, 4), num(projectFloors.traceMinMil, 0));
  const planVia = (cls) => {
    const b = targetVia(cls) || {};
    const hole = Math.max(num(b.hole, 12), viaFloor.hole);
    const diameter = Math.max(num(b.diameter, 20), viaFloor.diameter, hole + 2 * viaFloor.annularMin);
    return { hole, diameter };
  };
  const planRules = {
    copperOz: round(copperOz.outerOz, 2), copperSource: copperOz.source,
    fabTraceMinMil: round(fabMinWidthMil, 3), projectTraceMinMil: projectFloors.traceMinMil, traceFloorMil: round(traceFloorMil, 3),
    projectViaHoleMinMil: projectFloors.viaHoleMinMil, projectViaDiameterMinMil: projectFloors.viaDiameterMinMil,
    viaHoleMil: planVia('signal').hole, viaDiameterMil: planVia('signal').diameter, clearanceFloorMil: round(clearanceFloorMil, 3),
    holeToHoleFloorMil: Math.max(num(CLR.holeToHole, 10), num(projectFloors.holeToHoleMinMil, 0)),
    projectSource: projectFloors.source,
  };
  // ---------- AI 手工走线用的坐标/障碍背景（只读，v6.0 补齐 arcs / fills / keepouts / holes / safeSpacing） ----------
  const routeContextStatus = invalidPadCount > 0 ? 'INVALID' : 'VALID';
  const routeGeometry = {
    coordinates: 'mil',
    status: routeContextStatus,
    valid: invalidPadCount === 0,
    invalidPadCount,
    pads: padRecords.slice(),
    ratlines: before.items.slice(),
    lines: [],
    arcs: [],
    vias: [],
    fills: [],
    keepouts: [],
    holes: [],
    safeSpacing: null,
    polylineCount: 0,
    truncated: false,
  };
  const parseSs = routeDrc && (routeDrc.parseSafeSpacingMatrix || routeDrc.readDrcSafeSpacing);
  if (typeof parseSs === 'function' && eda.pcb_Drc && typeof eda.pcb_Drc.getCurrentRuleConfiguration === 'function') {
    try {
      const cfg = await eda.pcb_Drc.getCurrentRuleConfiguration();
      const ss = parseSs(cfg);
      if (ss && ss.aligned && ss.values) {
        const req = (a, b) => {
          const v = typeof routeDrc.requiredClearance === 'function' ? routeDrc.requiredClearance(ss, a, b) : null;
          return v != null ? round(v, 3) : null;
        };
        routeGeometry.safeSpacing = {
          aligned: true,
          status: ss.status || 'ALIGNED',
          unit: 'mil',
          activeProfile: ss.activeProfile || null,
          trackToTrackMil: req('track', 'track'),
          trackToPadMil: req('track', 'pad'),
          trackToThroughHoleMil: req('track', 'throughHole'),
          trackToViaMil: req('track', 'via'),
          viaToPadMil: req('via', 'pad'),
          viaToViaMil: req('via', 'via'),
          padToPadMil: req('pad', 'pad'),
          values: ss.values,
        };
      }
    } catch (e) { /* optional */ }
  }
  if (invalidPadCount > 0) {
    routeGeometry.invalidReason = 'PAD_GEOMETRY_INCOMPLETE';
    routeGeometry.invalidPadsSample = invalidPadsSample;
    W.push('routeContext 标记为 INVALID：' + invalidPadCount + '/' + padRecords.length + ' 个焊盘几何缺失（width/height/bbox/layerIds 为 null），请勿直接送入求解器');
  }
  if (A.includeGeometry !== false) {
    try {
      const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
      for (const o of lines) {
        if (routeGeometry.lines.length >= 3000) { routeGeometry.truncated = true; break; }
        try {
          routeGeometry.lines.push({ id: o.getState_PrimitiveId(), net: o.getState_Net() || '', layer: num(o.getState_Layer(), null),
            x1: round(num(o.getState_StartX(), 0), 3), y1: round(num(o.getState_StartY(), 0), 3),
            x2: round(num(o.getState_EndX(), 0), 3), y2: round(num(o.getState_EndY(), 0), 3),
            width: round(num(o.getState_LineWidth(), 0), 3) });
        } catch (e) { /* ignore single line */ }
      }
    } catch (e) { W.push('读取直线几何失败：' + msgOf(e)); }
    // v6.0：读取真实圆弧图元 pcb_PrimitiveArc，含离散弦段，供离线碰撞校验与求解器直接避障
    if (eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.getAll === 'function') {
      try {
        const arcsAll = (await eda.pcb_PrimitiveArc.getAll()) || [];
        const activeSetArc = new Set(activeCopper.map(Number));
        for (const a of arcsAll) {
          if (routeGeometry.arcs.length >= 2000) { routeGeometry.truncated = true; break; }
          try {
            const layer = num(a.getState_Layer && a.getState_Layer(), null);
            if (activeSetArc.size && !activeSetArc.has(Number(layer))) continue;
            const sx = round(num(a.getState_StartX && a.getState_StartX(), NaN), 3);
            const sy = round(num(a.getState_StartY && a.getState_StartY(), NaN), 3);
            const ex = round(num(a.getState_EndX && a.getState_EndX(), NaN), 3);
            const ey = round(num(a.getState_EndY && a.getState_EndY(), NaN), 3);
            const arcAngle = round(num(a.getState_ArcAngle && a.getState_ArcAngle(), 0), 3);
            const width = round(num(a.getState_LineWidth && a.getState_LineWidth(), 0), 3);
            if (![sx, sy, ex, ey].every(isFinite)) continue;
            routeGeometry.arcs.push({ id: a.getState_PrimitiveId(), net: a.getState_Net() || '', layer, sx, sy, ex, ey, arcAngle, width });
          } catch (e) { /* ignore single arc */ }
        }
      } catch (e) { W.push('读取圆弧几何失败：' + msgOf(e)); }
    }
    try {
      const viasAll = (await eda.pcb_PrimitiveVia.getAll()) || [];
      for (const o of viasAll) {
        if (routeGeometry.vias.length >= 3000) { routeGeometry.truncated = true; break; }
        try {
          routeGeometry.vias.push({ id: o.getState_PrimitiveId(), net: o.getState_Net() || '',
            x: round(num(o.getState_X(), 0), 3), y: round(num(o.getState_Y(), 0), 3),
            hole: round(num(o.getState_HoleDiameter(), 0), 3), diameter: round(num(o.getState_Diameter(), 0), 3),
            type: (() => { try { return o.getState_ViaType(); } catch (e) { return null; } })() });
        } catch (e) { /* ignore single via */ }
      }
    } catch (e) { W.push('读取过孔几何失败：' + msgOf(e)); }
    // v6.0：读取实心铜皮/泪滴 pcb_PrimitiveFill（含 bbox），防止高密电源铜皮/泪滴成为求解器盲区
    if (eda.pcb_PrimitiveFill && typeof eda.pcb_PrimitiveFill.getAll === 'function') {
      try {
        const fillsAll = (await eda.pcb_PrimitiveFill.getAll()) || [];
        const activeSetFill = new Set(activeCopper.map(Number));
        for (const f of fillsAll) {
          if (routeGeometry.fills.length >= 1500) { routeGeometry.truncated = true; break; }
          try {
            const layer = num(f.getState_Layer && f.getState_Layer(), null);
            if (activeSetFill.size && !activeSetFill.has(Number(layer))) continue;
            const fid = f.getState_PrimitiveId && f.getState_PrimitiveId();
            let bbox = null;
            if (fid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
              const fb = await eda.pcb_Primitive.getPrimitivesBBox([fid]).catch(() => null);
              if (fb && [fb.minX, fb.minY, fb.maxX, fb.maxY].every(isFinite)) {
                bbox = { minX: round(fb.minX, 3), minY: round(fb.minY, 3), maxX: round(fb.maxX, 3), maxY: round(fb.maxY, 3) };
              }
            }
            if (bbox) {
              routeGeometry.fills.push({ id: fid, net: String((f.getState_Net && f.getState_Net()) || ''), layer, bbox });
            }
          } catch (e) { /* ignore single fill */ }
        }
      } catch (e) { W.push('读取实心填充几何失败：' + msgOf(e)); }
    }
    // v6.0：读取独立 NPTH 孔与槽孔（pcb_PrimitiveHole）及封装内 SLOT/NPTH，提前拦截定位槽碰撞
    if (eda.pcb_PrimitiveHole && typeof eda.pcb_PrimitiveHole.getAll === 'function') {
      try {
        const holesAll = (await eda.pcb_PrimitiveHole.getAll()) || [];
        for (const h of holesAll) {
          try {
            const hid = h.getState_PrimitiveId && h.getState_PrimitiveId();
            const hx = num(h.getState_X && h.getState_X(), NaN);
            const hy = num(h.getState_Y && h.getState_Y(), NaN);
            const hd = num((h.getState_Diameter && h.getState_Diameter()) || (h.getState_HoleDiameter && h.getState_HoleDiameter()), 0);
            let bbox = null;
            if (hid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
              const hb = await eda.pcb_Primitive.getPrimitivesBBox([hid]).catch(() => null);
              if (hb && [hb.minX, hb.minY, hb.maxX, hb.maxY].every(isFinite)) {
                bbox = { minX: round(hb.minX, 3), minY: round(hb.minY, 3), maxX: round(hb.maxX, 3), maxY: round(hb.maxY, 3) };
              }
            }
            if (!bbox && isFinite(hx) && isFinite(hy) && hd > 0) {
              const hr = hd / 2;
              bbox = { minX: round(hx - hr, 3), minY: round(hy - hr, 3), maxX: round(hx + hr, 3), maxY: round(hy + hr, 3) };
            }
            if (bbox) {
              routeGeometry.holes.push({
                id: hid || null, kind: 'npth',
                x: isFinite(hx) ? round(hx, 3) : round((bbox.minX + bbox.maxX) / 2, 3),
                y: isFinite(hy) ? round(hy, 3) : round((bbox.minY + bbox.maxY) / 2, 3),
                diameter: hd > 0 ? round(hd, 3) : round(Math.max(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY), 3),
                bbox,
              });
            }
          } catch (e) { /* ignore single hole */ }
        }
      } catch (e) { /* optional */ }
    }
    // 封装内非连通 SLOT / 定位孔（如 USB-C / 微动开关定位槽）同步入 holes[]
    for (const pr of padRecords) {
      if (pr && pr.bbox && !pr.net && (pr.shape === 'SLOT' || pr.isThroughHole)) {
        routeGeometry.holes.push({
          id: pr.designator + '.' + pr.padNumber, kind: pr.shape === 'SLOT' ? 'slot' : 'npth-pad',
          x: pr.x, y: pr.y, diameter: round(Math.max(pr.width || 0, pr.height || 0), 3), bbox: pr.bbox,
        });
      }
    }
    // v6.0：读取全部禁布区几何（pcb_PrimitiveRegion + pcb_PrimitiveProhibitedRegion）进 routeContext.keepouts
    const seenKoIds = new Set();
    const readKoIntoContext = async (api, kindLabel) => {
      if (!api || typeof api.getAll !== 'function') return;
      const list = (await api.getAll().catch(() => [])) || [];
      for (const r of list) {
        try {
          const rid = r.getState_PrimitiveId && r.getState_PrimitiveId();
          if (rid && seenKoIds.has(String(rid))) continue;
          if (rid) seenKoIds.add(String(rid));
          const layer = num(r.getState_Layer && r.getState_Layer(), null);
          const name = String((r.getState_RegionName && r.getState_RegionName()) || (r.getState_Name && r.getState_Name()) || rid || kindLabel);
          let ruleTypes = [];
          const rtFn = r.getState_RuleType || r.getState_RuleTypes;
          if (typeof rtFn === 'function') {
            const rt = rtFn.call(r);
            ruleTypes = Array.isArray(rt) ? rt.map(Number) : (rt != null ? [Number(rt)] : []);
          }
          let bbox = null;
          if (rid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
            const kb = await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null);
            if (kb && [kb.minX, kb.minY, kb.maxX, kb.maxY].every(isFinite)) {
              bbox = { minX: round(kb.minX, 3), minY: round(kb.minY, 3), maxX: round(kb.maxX, 3), maxY: round(kb.maxY, 3) };
            }
          }
          if (bbox) {
            routeGeometry.keepouts.push({ id: rid || null, name, layer, ruleTypes, minX: bbox.minX, minY: bbox.minY, maxX: bbox.maxX, maxY: bbox.maxY, bbox });
          }
        } catch (e) { /* ignore single region */ }
      }
    };
    await readKoIntoContext(eda.pcb_PrimitiveRegion, 'Region');
    await readKoIntoContext(eda.pcb_PrimitiveProhibitedRegion, 'ProhibitedRegion');
    try {
      const activeSet = new Set(activeCopper.map(Number));
      routeGeometry.polylineCount = ((await eda.pcb_PrimitivePolyline.getAll()) || []).filter((o) => activeSet.has(Number(o.getState_Layer()))).length;
    } catch (e) { /* optional */ }
    if (routeGeometry.polylineCount) W.push('routeContext 暂未展开 ' + routeGeometry.polylineCount + ' 条铜层折线的顶点；这些铜的避让请读取 pcb_PrimitivePolyline.getAll() 的 getState_Polygon 或看 pcb_review，别把 routeContext 当成全部障碍。');
  }
  const netPlan = [];
  for (const name of netNames) {
    const classInfo = classifyNetDetailed(name, A.netClass, A.profile && A.profile.netClass), cls = classInfo.class;
    const rat = pendingMap.get(name) || { count: 0, length: 0 };
    const configuredWidthMil = round(targetWidth(cls), 2);
    const wMil = round(Math.max(configuredWidthMil, traceFloorMil), 2);
    let willRoute = false;
    let reason = '';
    if (!rat.count) reason = 'no-ratlines';
    else if (explicit && !explicit.has(name)) reason = 'not-in-routingNets';
    else if (ignore.has(name)) reason = 'ignored';
    else if (routeMode === 'no-ground' && cls === 'ground') reason = 'ground-left-for-pour';
    else if (routeMode === 'signals' && (cls === 'ground' || cls === 'power' || cls === 'highCurrent' || cls === 'switching')) reason = 'not-a-signal-net';
    else { willRoute = true; reason = 'will-route'; }
    const planItem = {
      net: name, class: cls, widthMil: wMil, configuredWidthMil, widthAdjusted: wMil > configuredWidthMil, via: planVia(cls),
      estimatedCurrentA: { outer10C: ipc2152CurrentA(wMil, copperOz.outerOz, 10, false), outer20C: ipc2152CurrentA(wMil, copperOz.outerOz, 20, false), inner10C: ipc2152CurrentA(wMil, copperOz.innerOz || copperOz.outerOz, 10, true) },
      ratlines: rat.count, ratlineLength: round(rat.length, 2), willRoute, reason, pads: padNetCount.get(name) || 0,
    };
    if (classInfo.classOverride) { planItem.classSource = classInfo.classSource; planItem.classOverride = classInfo.classOverride; }
    netPlan.push(planItem);
  }
  const widthAdjusted = netPlan.filter((n) => n.widthAdjusted).map((n) => n.net);
  if (widthAdjusted.length) W.push('以下网络的计划线宽已按工程 DRC/工艺下限提高到 ' + traceFloorMil + 'mil：' + widthAdjusted.slice(0, 12).join('、') + (widthAdjusted.length > 12 ? ' 等 ' + widthAdjusted.length + ' 个' : ''));
  const byClass = (cls) => netPlan.filter((n) => n.class === cls);
  const powerNets = byClass('power'), groundNets = byClass('ground'), highCurrentNets = byClass('highCurrent');
  const switchingNets = byClass('switching'), analogSensitiveNets = byClass('analogSensitive'), highSpeedNets = byClass('highSpeed'), lowSpeedNets = byClass('lowSpeed');
  const powerCandidates = netPlan.filter((n) => n.class === 'signal' && SUSPECT_POWER.test(n.net));
  const willRoute = netPlan.filter((n) => n.willRoute);

  // ---------- v3.2 总线河道分组、去耦必经顺序、过孔预算与 2 层护地策略 ----------
  const crystalCompNets = new Set();
  for (const c of comps) {
    if (matchAny(PL.crystalPatterns, c.designator)) {
      for (const n of c.nets) if (classifyNet(n) !== 'ground' && classifyNet(n) !== 'power') crystalCompNets.add(n);
    }
  }
  const crystalNets = netNames.filter((n) => crystalCompNets.has(n) || /^(XTAL|OSC|HSE|LSE)/i.test(n));
  const padsByNet = new Map();
  for (const pr of padRecords) {
    if (!pr.net) continue;
    const arr = padsByNet.get(pr.net) || [];
    arr.push(pr); padsByNet.set(pr.net, arr);
  }
  // 1) 总线成组河道识别（按命名前缀或同器件对 >=3 根并行信号自动归组，按空间坐标排序防交叉）
  const busBuckets = new Map();
  const stemOf = (name) => {
    const m1 = /^([A-Za-z]{2,10}?)[_-]?\d+$/.exec(name);
    if (m1 && !/^(NET|N|SIG|VCC|VDD|GND)$/i.test(m1[1])) return 'PREFIX:' + m1[1].toUpperCase();
    const m2 = /^(SPI\d*|I2C\d*|UART\d*|USART\d*|OLED|LCD|SWD|JTAG|RMII|SDIO|QSPI|CAN\d*|USB)[_-]/i.exec(name);
    if (m2) return 'PROTO:' + m2[1].toUpperCase();
    return null;
  };
  for (const np of willRoute) {
    if (np.class === 'power' || np.class === 'highCurrent' || np.class === 'ground') continue;
    const ps = padsByNet.get(np.net) || [];
    let key = stemOf(np.net);
    if (!key && ps.length === 2 && ps[0].designator !== ps[1].designator) {
      key = 'PAIR:' + [ps[0].designator, ps[1].designator].sort().join('<->');
    }
    if (!key) continue;
    const list = busBuckets.get(key) || [];
    const mx = ps.length ? ps.reduce((s, x) => s + x.x, 0) / ps.length : 0;
    const my = ps.length ? ps.reduce((s, x) => s + x.y, 0) / ps.length : 0;
    list.push({ net: np.net, cls: np.class, widthMil: np.widthMil, mx, my });
    busBuckets.set(key, list);
  }
  const busGroups = [];
  for (const [key, list] of busBuckets.entries()) {
    const minNeed = key.indexOf('PAIR:') === 0 ? 3 : 2;
    if (list.length < minNeed) continue;
    const spanX = Math.max(...list.map((x) => x.mx)) - Math.min(...list.map((x) => x.mx));
    const spanY = Math.max(...list.map((x) => x.my)) - Math.min(...list.map((x) => x.my));
    list.sort((a, b) => (spanY >= spanX ? a.my - b.my : a.mx - b.mx));
    const hasHs = list.some((x) => x.cls === 'highSpeed');
    const maxW = Math.max(...list.map((x) => x.widthMil));
    const pitchMil = round(hasHs ? maxW * num(RT.highSpeedSpacingFactor, 3) : maxW + Math.max(num(CLR.signal, 6), clearanceFloorMil) + 2, 1);
    busGroups.push({
      group: key.replace(/^(PREFIX|PROTO|PAIR):/, ''),
      source: key.split(':')[0].toLowerCase(),
      orderedNets: list.map((x) => x.net),
      recommendedCenterPitchMil: pitchMil,
      maxParallelBeforeGndChannel: num(RT.busRiverMaxBundle, 5),
      gndPourChannelMinMil: num(RT.gndPourChannelMinMil, 24),
    });
  }
  // 2) 去耦电容必经拓扑清单（电源干线 -> 去耦电容焊盘 -> IC 电源脚）
  const decouplingOrder = [];
  const icPadList = padRecords.filter((p) => matchAny(PL.icPatterns || ['^U\\d', '^IC\\d'], p.designator) && (classifyNet(p.net) === 'power' || classifyNet(p.net) === 'highCurrent'));
  const padsByComp = new Map();
  for (const p of padRecords) { const arr = padsByComp.get(p.designator) || []; arr.push(p); padsByComp.set(p.designator, arr); }
  for (const [des, cpads] of padsByComp.entries()) {
    if (!matchAny(PL.decouplingPatterns || ['^C\\d'], des) || cpads.length !== 2) continue;
    if (!cpads.some((x) => classifyNet(x.net) === 'ground')) continue;
    const pwrPad = cpads.find((x) => classifyNet(x.net) === 'power' || classifyNet(x.net) === 'highCurrent');
    if (!pwrPad) continue;
    let bestIc = null;
    for (const ip of icPadList) {
      if (ip.designator === des || ip.net !== pwrPad.net) continue;
      const d = Math.hypot(ip.x - pwrPad.x, ip.y - pwrPad.y);
      if (!bestIc || d < bestIc.d) bestIc = { d, ip };
    }
    if (bestIc && bestIc.d <= 220) {
      decouplingOrder.push({
        net: pwrPad.net,
        capPad: des + '.' + pwrPad.padNumber, capXY: [pwrPad.x, pwrPad.y],
        icPin: bestIc.ip.designator + '.' + bestIc.ip.padNumber, icXY: [bestIc.ip.x, bestIc.ip.y],
        distanceMil: round(bestIc.d, 1),
        rule: 'power-trunk -> ' + des + '.' + pwrPad.padNumber + ' -> ' + bestIc.ip.designator + '.' + bestIc.ip.padNumber,
      });
    }
  }
  // 3) 过孔预算与 2 层底层完整参考地策略
  const smdGndPads = padRecords.filter((p) => classifyNet(p.net) === 'ground' && (!p.layerIds || p.layerIds.length <= 1));
  const viaBudget = {
    crystalNets,
    crystalMaxVias: num(RT.crystalMaxVias, 0),
    highSpeedMaxViasPerNet: num(RT.highSpeedMaxVias, 2),
    signalMaxViasPerNet: num(RT.signalMaxViasPerNet, 2),
    boardSignalViaCeiling: Math.max(8, Math.round(willRoute.length * num(RT.maxAvgViasPerSignalNet, 1.5))),
  };
  const groundStrategy = {
    isTwoLayer: copperLayers === 2,
    primaryRoutingLayer: num(RT.primaryLayer, 1),
    referenceGroundLayer: copperLayers === 2 ? 2 : 15,
    bottomMaxJumperMil: copperLayers === 2 ? num(RT.bottomMaxJumperMil, 220) : null,
    forbidHighSpeedSlotCrossing: true,
    smdGndPadCount: smdGndPads.length,
    smdGndPadsSample: smdGndPads.slice(0, 40).map((p) => ({ pad: p.designator + '.' + p.padNumber, x: p.x, y: p.y, layer: p.layer || 1 })),
    note: copperLayers === 2
      ? '2层板铁律：Top(1)走 >=80% 信号；Bottom(2)保完整连续 GND 参考面，仅允许 <=220mil 正交短跳线过桥，严禁顶层高速线跨越底层跳线割出的地槽；布线后用 pcb_stitch(含 gndPadVia) 把单面 SMD GND 焊盘就近打孔连入底层地。'
      : '多层板：保持相邻完整 GND 参考平面连续，高速换层旁 <=45mil 必打伴随 GND 回流孔。',
  };
  if (A.includeGeometry !== false) {
    routeGeometry.padExits = padExits;
    routeGeometry.escapeGroups = escapeGroups;
    routeGeometry.escapeFailed = escapeFailed;
    routeGeometry.padEscapeConfig = {
      groupMinPins: escapeMinPins, densePitchMil: escapeDensePitch, rowToleranceMil: escapeRowTol,
      lengthMil: num(RT.padEscapeLengthMil, 0) > 0 ? num(RT.padEscapeLengthMil, 0) : 'legacy-pad-size-plus-8',
      direction: escapeStyle, scope: 'single-row-qfp-soic-perimeter-only',
    };
    routeGeometry.busGroups = busGroups;
    routeGeometry.decouplingOrder = decouplingOrder;
  }
  routeGeometry.viaBudget = viaBudget;
  routeGeometry.groundStrategy = groundStrategy;
  // v5.8 8.5 返工：routeContext 产出 expectedCopperNets 并被 pcb_route_solve 上下文门禁实际消费。
  // 声明 = 本次实际读到的 lines/vias 铜网集合；裁剪上下文时若删掉声明中的电源/地/时钟铜，
  // 求解器返回 CONTEXT_INCOMPLETE，避免把被清空的上下文当空板生成假候选。
  // includeGeometry=false 或几何截断/折线未展开时 contextComplete=false 且不伪造完整声明。
  if (A.includeGeometry !== false) {
    const copperNets = new Set();
    for (const l of routeGeometry.lines) if (l.net) copperNets.add(l.net);
    for (const v of routeGeometry.vias) if (v.net) copperNets.add(v.net);
    routeGeometry.expectedCopperNets = Array.from(copperNets).sort();
    routeGeometry.contextComplete = !routeGeometry.truncated && !routeGeometry.polylineCount;
    if (!routeGeometry.contextComplete) {
      W.push('routeContext.contextComplete=false：几何' + (routeGeometry.truncated ? '已截断' : '含未展开折线铜') + '，expectedCopperNets 只覆盖已展开 lines/vias；送求解器前请保留声明，门禁会核对关键铜是否缺失');
    }
  } else {
    routeGeometry.contextComplete = false;
    W.push('includeGeometry=false：routeContext 未产出 expectedCopperNets 声明，contextComplete=false；直接送 pcb_route_solve 会被上下文门禁拒绝，请先以 includeGeometry=true 重新规划或显式提供声明');
  }

  // ---------- 差分对（显式 profile + 自动发现 + DRC） ----------
  let drcPairs = [];
  try {
    if (eda.pcb_Drc && typeof eda.pcb_Drc.getAllDifferentialPairs === 'function') drcPairs = normalizePairs(await eda.pcb_Drc.getAllDifferentialPairs());
    else W.push('当前客户端没有 pcb_Drc.getAllDifferentialPairs，无法确认 PCB DRC 里的差分对定义');
  } catch (e) { W.push('读取差分对失败：' + msgOf(e)); }
  const profilePairs = [];
  const drcPairNetSet = new Set(drcPairs.map((x) => x.p + '|' + x.n));
  const seenPairKey = new Set();
  for (const def of (Array.isArray(NP.diffPairs) ? NP.diffPairs : [])) {
    if (!Array.isArray(def) || def.length < 2) { W.push('profile.netPatterns.diffPairs 的条目应为 [P模式, N模式]：' + JSON.stringify(def)); continue; }
    const pPat = String(def[0]), nPat = String(def[1]);
    const pNets = netNames.filter((n) => matchAny([pPat], n)), nNets = netNames.filter((n) => matchAny([nPat], n));
    const resolved = pNets.length === 1 && nNets.length === 1;
    const p = resolved ? pNets[0] : null, n = resolved ? nNets[0] : null;
    const defined = resolved && (drcPairNetSet.has(p + '|' + n) || drcPairNetSet.has(n + '|' + p));
    if (resolved) { seenPairKey.add(p + '|' + n); seenPairKey.add(n + '|' + p); }
    profilePairs.push({ patterns: [pPat, nPat], resolved, p, n, pCandidates: pNets, nCandidates: nNets, definedInDrc: !!defined, source: 'profile', impedanceHint: resolved ? impedanceHint(p) : null });
  }
  const autoPairs = NP.autoDetectDiffPairs !== false ? autoDiscoverDiffPairs(netNames).filter((x) => !seenPairKey.has(x.p + '|' + x.n)).map((x) => Object.assign({}, x, { definedInDrc: drcPairNetSet.has(x.p + '|' + x.n) || drcPairNetSet.has(x.n + '|' + x.p) })) : [];

  // ---------- 禁布器件/区域 ----------
  let regions = [];
  try { regions = (await eda.pcb_PrimitiveRegion.getAll()) || []; } catch (e) { W.push('读取禁布区失败：' + msgOf(e)); }
  const regionList = [];
  for (const r of regions) {
    try {
      let ruleTypes = [];
      if (r.getState_RuleType) {
        const rt = r.getState_RuleType();
        ruleTypes = Array.isArray(rt) ? rt.map(Number) : (rt != null ? [Number(rt)] : []);
      }
      regionList.push({ name: String(r.getState_RegionName() || ''), layer: num(r.getState_Layer(), null), ruleTypes });
    } catch (e) { /* ignore single */ }
  }
  const catPats = KO.categories && isObj(KO.categories) ? Object.values(KO.categories).reduce((acc, v) => acc.concat(Array.isArray(v && v.patterns) ? v.patterns : []), []) : [];
  const keepoutPatterns = Array.from(new Set(catPats.concat(Array.isArray(KO.componentPatterns) ? KO.componentPatterns : [], PL.crystalPatterns || [], PL.antennaPatterns || [])));
  const keepoutComponents = comps.filter((c) => {
    if (!keepoutPatterns.length || !matchAny(keepoutPatterns, c.designator)) return false;
    const det = detectKeepoutCategory(c.designator, c.rawPadCount, c.footprint);
    if (det.category === 'general' && matchAny(['^L\\d', '^T\\d'], c.designator) && isExcludedInductor(c.designator, c.rawPadCount, c.footprint, KO.categories && KO.categories.inductor)) return false;
    return true;
  }).map((c) => {
    const hasRegion = regionList.some((r) => r.name.indexOf('KEEPOUT_' + c.designator + '_') === 0);
    const det = detectKeepoutCategory(c.designator, c.rawPadCount, c.footprint);
    return { designator: c.designator, category: det.category, box: c.box, hasKeepoutRegion: hasRegion, layers: det.policy ? det.policy.layers : (KO.layers || ['top', 'bottom']) };
  });

  // ---------- 结论与要问用户的问题 ----------
  const multiGroundAdvisory = groundNets.length > 1 ? ('检测到多个地网络（' + groundNets.map((g) => g.net).join('、') + '）：请在星型单点（0Ω电阻/磁珠/单点桥）汇合，严禁在高速线下方割裂参考地。') : null;
  const routingEngine = { mode: 'manual', autoRoutingAllowed: false, autoLayoutAllowed: false, note: '用户硬规则：不调用 autoLayout/autoRouting/startAutoRouting/ULTRA_FAST；pcb_route 只执行 AI 显式提交的 routes/vias，本工具给出的 netPlan 只是手工布线网格与规则参考。' };
  const allMissingDiff = profilePairs.filter((x) => x.resolved && !x.definedInDrc).concat(autoPairs.filter((x) => !x.definedInDrc));
  const questions = [];
  if (!boardBox) questions.push('当前未读到 11 号层板框。手工走线可以先做，但板边和铺铜边界无法验收；最终交付前请在板框层画闭合板框。');
  if (powerNets.length || groundNets.length || highCurrentNets.length || powerCandidates.length) {
    const fmt = (arr) => arr.map((n) => n.net + '(' + n.widthMil + 'mil/约' + n.estimatedCurrentA.outer10C + 'A@10°C)').join('、') || '无';
    questions.push('电源/大电流/地网络（按当前 ' + copperOz.outerOz + 'oz 铜估算）：' + fmt(highCurrentNets.concat(powerNets, groundNets)) + '；疑似电源未分类：' + (powerCandidates.map((n) => n.net).join('、') || '无') + '。请确认目标线宽与载流。');
  }
  if (switchingNets.length) questions.push('开关电源热环路节点：' + switchingNets.map((n) => n.net + '(' + n.widthMil + 'mil)').join('、') + '。请确认加粗短连并远离敏感反馈线。');
  if (analogSensitiveNets.length) questions.push('模拟/反馈敏感网络：' + analogSensitiveNets.map((n) => n.net).join('、') + '。请确认远离 SW/电感/时钟。');
  if (multiGroundAdvisory) questions.push(multiGroundAdvisory);
  if (highSpeedNets.length) questions.push('高速网络：' + highSpeedNets.map((n) => n.net).join('、') + '。布线后将自动检查换层伴随地孔与过孔数。');
  if (profilePairs.length || autoPairs.length) questions.push('差分对（规则+自动发现）：' + profilePairs.filter((x) => x.resolved).concat(autoPairs).map((x) => x.p + '+' + x.n + '[' + (x.impedanceHint || 'diff') + ']').join('；') + '；DRC 已定义：' + (drcPairs.map((x) => x.name || (x.p + '+' + x.n)).join('、') || '无') + '。是否先运行 pcb_diffpair？');
  if (keepoutComponents.length) questions.push('分级禁布器件：' + keepoutComponents.map((c) => c.designator + '(' + c.category + (c.hasKeepoutRegion ? '' : '/未建禁布') + ')').join('、') + '。布线前是否先运行 pcb_pour action=keepout？');
  if (netPlan.some((n) => !n.willRoute && n.ratlines > 0)) questions.push('不在本次布线计划内的飞线网络：' + netPlan.filter((n) => !n.willRoute && n.ratlines > 0).map((n) => n.net + '(' + n.reason + ')').join('、') + '。是否同意？');
  questions.push('确认后按手工顺序执行：pcb_rules → pcb_diffpair → pcb_pour(keepout) → AI 读取 routeContext 自己画 45° 路径并提交 pcb_route({routes,vias,confirmed:true,dryRun:true先校验,再dryRun:false}) → pcb_pour(pour) → pcb_stitch → pcb_pour(rebuild) → pcb_review → run_drc。禁止调用或生成自动布线。');

  const data = {
    pcb: { board: board.name, uuid: pcbUuid },
    board: {
      copperLayers, activeCopper, layers: layers.map((l) => ({ id: l.id, name: l.name, type: l.type, layerStatus: l.layerStatus })),
      boardBox: boardBox ? { minX: round(boardBox.minX), minY: round(boardBox.minY), maxX: round(boardBox.maxX), maxY: round(boardBox.maxY), width: round(boardBox.maxX - boardBox.minX), height: round(boardBox.maxY - boardBox.minY) } : null,
      stackup, copperOz, fabMinWidthMil, traceFloorMil, planRules, routingEngine, outlineFound: !!boardBox,
      userManaged: ['单双面贴片', 'Mark/基准点', '拼板/工艺边'],
      note: '板框/铜层数/叠层铜厚从当前 PCB 读取；贴片面、Mark、拼板属制造选项，工具不向用户索要。',
      profileCopperLayers: profileCopper, profileCopperLayersMismatch: !!(profileCopper != null && copperLayers != null && profileCopper !== copperLayers),
    },
    profile: { name: P.name || null, version: P.version != null ? P.version : null, routeMode },
    summary: {
      totalNets: netNames.length, totalRatlines: before.total, ratlineLength: before.length,
      ground: groundNets.length, power: powerNets.length, highCurrent: highCurrentNets.length, switching: switchingNets.length,
      analogSensitive: analogSensitiveNets.length, highSpeed: highSpeedNets.length, lowSpeed: lowSpeedNets.length, signal: byClass('signal').length,
      powerCandidates: powerCandidates.length, diffPairsProfile: profilePairs.length, diffPairsAuto: autoPairs.length, diffPairsDrc: drcPairs.length,
      keepoutComponents: keepoutComponents.length, keepoutRegions: regionList.length, willRoute: willRoute.length,
      notRouted: netPlan.filter((n) => !n.willRoute && n.ratlines > 0).length,
      totalPads: padRecords.length, validPads: padRecords.length - invalidPadCount, invalidPads: invalidPadCount,
      routeContextStatus,
    },
    requiresConfirmation: true,
    multiGroundAdvisory,
    questions,
    netPlan,
    powerNets, groundNets, highCurrentNets, switchingNets, analogSensitiveNets, highSpeedNets, lowSpeedNets, powerCandidates,
    netClassOverrides: netPlan.filter((n) => n.classOverride).map((n) => ({ net: n.net, class: n.class, classSource: n.classSource, classOverride: n.classOverride })),
    diffPairs: { profile: profilePairs, auto: autoPairs, drc: drcPairs, missingInDrc: allMissingDiff },
    keepoutComponents,
    keepoutRegions: regionList,
    netClasses,
    routeContext: routeGeometry,
    notes: [
      '网络来自当前 PCB（应先 sync_to_pcb）；若原理图刚改过，以原理图为准，重新同步后再看。',
      '线宽/过孔采用 profile 与板厂工艺、工程 DRC 最小值的较大者；实际采用值见 netPlan.widthMil/via 与 board.planRules。',
      '载流基于当前叠层实测铜厚（' + copperOz.outerOz + 'oz）按 IPC-2152 近似估算；>2A 建议优先覆铜或加宽并打并联过孔。',
      '用户规则：不调用 autoLayout/autoRouting/startAutoRouting/ULTRA_FAST。布线路徑由 AI 依 routeContext.pads/ratlines/lines/vias 与 netPlan 自行决定，再用 pcb_route 显式提交 routes/vias。',
      '本工具只读，不修改 PCB；确认后再执行阶段二落地脚本。',
    ],
  };
  return ok(await snapshot(), data, '布线前检查完成：' + netNames.length + ' 个网络（' + willRoute.length + ' 个待手工布线），' + questions.length + ' 个确认项');
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
