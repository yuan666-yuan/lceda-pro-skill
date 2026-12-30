// lceda-pro skill / pcb_route.js (v5.3) — AI 手工走线执行器（含异网间距/短路拦截门禁）
// 用户硬规则：禁用嘉立创自动布局/自动布线。本脚本绝不调用 autoLayout / autoRouting /
// startAutoRouting / ULTRA_FAST，也不从网络自动生成几何。几何路径由 AI 根据 skill 的
// netPlan、pins、ratlines、已有铜几何自行决定后，以 routes/vias 显式提交；本工具只负责
// 校验 45°/宽度/过孔下限并用官方图元 API 落线。
// 官方 API：eda.pcb_PrimitiveLine.create / pcb_PrimitiveVia.create /
//           pcb_Document.beginCommandGroup/commitCommandGroup/rollbackCommandGroup/save/getRatlines /
//           pcb_Layer.getStackup、pcb_Drc.getCurrentRuleConfiguration。
const TOOL = 'pcb_route';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);
const { resolveMutationOutcome } = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_MUTATION_OUTCOME__) return globalThis.__LCEDA_MUTATION_OUTCOME__;
  if (typeof require === 'function') {
    try { return require('../lib/mutation_outcome.js'); } catch (e) { /* Node 沙箱回退；invoke 由运行器注入 */ }
  }
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/mutation_outcome.js', 'lib/mutation_outcome.js', '../lib/mutation_outcome.js']) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    }
    if (process.mainModule && typeof process.mainModule.require === 'function') return process.mainModule.require(process.cwd() + '/scripts/lib/mutation_outcome.js');
  }
  throw Object.assign(new Error('缺少共享模块 scripts/lib/mutation_outcome.js：请通过 scripts/lceda-run.ps1 运行'), { code: 'MUTATION_OUTCOME_MODULE_UNAVAILABLE' });
})();
const outcomeFields = (data) => data && data.outcome ? { outcome: data.outcome, retryAllowed: data.retryAllowed === true, nextAction: data.nextAction || null } : {};
const fail = (code, message, project, data) => Object.assign({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 }, outcomeFields(data));
const ok = (project, data, message) => Object.assign({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 }, outcomeFields(data));
const cmdGuard = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_COMMAND_GROUP_GUARD__) return globalThis.__LCEDA_COMMAND_GROUP_GUARD__;
  if (typeof require === 'function') { try { return require('../lib/command_group_guard.js'); } catch (e) {} }
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/command_group_guard.js', 'lib/command_group_guard.js', '../lib/command_group_guard.js']) {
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
  if (typeof require === 'function') {
    try { return require('../lib/route_drc.js'); } catch (e) { /* Node 沙箱回退到内置模块加载；invoke 由运行器注入 */ }
  }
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
  throw Object.assign(new Error('缺少共享模块 scripts/lib/route_drc.js：请通过 scripts/lceda-run.ps1 运行'), { code: 'ROUTE_DRC_MODULE_UNAVAILABLE' });
})();

const DEFAULTS = {
  netPatterns: {
    ground: ['^GND', '^AGND$', '^DGND$', '^PGND$', '^GNDA$', '^GNDD$', '^VSS', '^0V$'],
    power: ['^VCC', '^VDD', '^VBAT', '^VIN', '^VBUS', '^VSYS', '^VOUT', '^VCORE', '^\\+?3V3', '^\\+?5V', '^\\+?12V', '^\\+?24V', '^PWR(?!(?:_|-)?(?:HOLD|KEY|BTN|BUTTON|EN|ENABLE|PG|GOOD|OK|DET|DETECT|STAT|STATUS|FAULT|INT|IRQ|RST|RESET|CTL|CTRL|LED|FLAG)(?:$|[_-]))', '^AVDD', '^DVDD', '^VREF'],
    highCurrent: ['^MOTOR', '^VCHG', '^BAT_?P', '^VDRV', '^COIL', '^HEATER'],
    switching: ['^SW\\d*$', '^LX\\d*$', '^PH\\d*$', '^PHASE', '^BUCK_?SW', '^BOOST_?SW', '^BOOT_?CAP', '^BST\\d*$'],
    analogSensitive: ['^FB\\d*$', '^VFB', '^VSENSE', '^COMP\\d*$', '^ADC', '^AIN', '^MIC', '^AUDIO', '^NTC', '^IREF'],
    lowSpeed: ['^SWD', 'SWDIO$', 'SWCLK$', '^JTAG', '^(JTAG_?|J)?(TCK|TMS|TDI|TDO|N?TRST)$'],
    highSpeed: ['^CLK', 'CLK$', '^XTAL', '^OSC', '^USB_?D[+-]?[PNM]?$', '^D[+-]$', '^MISO', 'MISO$', '^MOSI', 'MOSI$', '^SCK', 'SCK$', '^SCLK', 'SCLK$', '^QSPI', '^SDIO', '^ETH_', '^MIPI', '^HDMI', '^DDR', '^CAN_?[HL]$', '^RS485'],
  },
  widthMil: { signal: 6, power: 16, ground: 16, highCurrent: 24, switching: 24, highSpeed: 8, analogSensitive: 8, diffPair: 6 },
  clearanceMil: { min1oz: 4, min2oz: 6.3, holeToHole: 10 },
  via: { signal: { hole: 12, diameter: 20 }, power: { hole: 16, diameter: 28 }, highCurrent: { hole: 20, diameter: 36 }, switching: { hole: 16, diameter: 28 }, highSpeed: { hole: 12, diameter: 20 } },
  routing: {
    simplifyCollinear: true, primaryLayer: 1, bottomMaxJumperMil: 220, minPadExitMil: 12,
    maxDetourRatio: 1.85, maxStairTurns: 4, crystalMaxVias: 0, highSpeedMaxVias: 2,
    signalMaxViasPerNet: 2, highSpeedSpacingFactor: 3, crosstalkParallelMinMil: 80,
  },
  placement: { crystalPatterns: ['^Y\\d', '^X\\d', '^XTAL'] },
  review: { minAnnularRingMil: 4 },
  board: { baseCopperOz: 1 },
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
const NP = P.netPatterns || {}, WIDTH = P.widthMil || {}, VIA = P.via || {};
const matchers = (list) => (Array.isArray(list) ? list : []).map((p) => (p instanceof RegExp ? p : new RegExp(String(p))));
const matchAny = (list, s) => matchers(list).some((r) => r.test(s || ''));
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
const ANNULAR_MIN_MIL = num(P.review && P.review.minAnnularRingMil, 4);

function toMil(v, unit) {
  const u = String(unit || 'mm').toLowerCase();
  if (u === 'mil') return v;
  if (u === 'inch' || u === 'in') return v * 1000;
  if (u === 'um' || u === 'µm') return v / 25.4;
  return v * 39.37007874;
}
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
async function readProjectRuleFloors(outerOz) {
  const out = { source: 'profile', traceMinMil: null, viaHoleMinMil: null, viaDiameterMinMil: null, holeToHoleMinMil: null, safeSpacing: routeDrc.parseSafeSpacingMatrix(null) };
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
    out.safeSpacing = routeDrc.parseSafeSpacingMatrix(cfg);
    if (!out.safeSpacing.aligned) {
      W.push('项目 DRC Safe Spacing 口径未对齐：' + (out.safeSpacing.reason || '矩阵不完整') + '；工程规则结果为 UNMEASURED，不得据此宣称 dryRun 通过');
    }
    if (out.traceMinMil != null || out.viaHoleMinMil != null || out.viaDiameterMinMil != null || out.holeToHoleMinMil != null) out.source = 'project-drc';
  } catch (e) { W.push('读取工程 DRC 下限/Safe Spacing 失败（口径未对齐，工程规则 UNMEASURED）：' + msgOf(e)); }
  return out;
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
  try {
    if (eda.dmt_EditorControl && typeof eda.dmt_EditorControl.getCurrentDocumentInfo === 'function') {
      const cur = await eda.dmt_EditorControl.getCurrentDocumentInfo().catch(() => null);
      if (cur && (cur.uuid === uuid || cur.documentUuid === uuid)) return;
    }
  } catch (e) { /* fallback to openAndActivate */ }
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开 PCB 失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  if ((await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw Object.assign(new Error('激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(300);
}
async function readRatlines() {
  const byNet = new Map(); const items = [];
  const ghosts = [];
  let total = 0, rawTotal = 0, length = 0, ghostCount = 0, cursor, guard = 0;
  do {
    const page = await eda.pcb_Document.getRatlines({ cursor, limit: 1000 });
    if (!page || !Array.isArray(page.items)) break;
    const part = routeDrc.partitionRatlines(page.items);
    rawTotal += part.rawCount;
    ghostCount += part.ghostCount;
    for (const g of part.ghosts) if (ghosts.length < 50) ghosts.push(g);
    for (const r of part.real) {
      total += 1;
      length += num(r.length, 0);
      const k = r.net || '(no-net)';
      const cur = byNet.get(k) || { net: k, count: 0, length: 0 };
      cur.count += 1; cur.length += num(r.length, 0); byNet.set(k, cur);
      if (items.length < 2000 && r.start && r.end) {
        items.push({ net: k, length: round(num(r.length, 0), 3), startId: r.startId || null, endId: r.endId || null,
          start: { x: round(num(r.start.x, 0), 3), y: round(num(r.start.y, 0), 3) },
          end: { x: round(num(r.end.x, 0), 3), y: round(num(r.end.y, 0), 3) } });
      }
    }
    cursor = page.nextCursor;
    if (!page.hasMore || !cursor) break;
    if (++guard > 100) { W.push('飞线分页超过 100 页，已截断'); break; }
  } while (true);
  return { total, rawTotal, ghostCount, length: round(length, 3), byNet, items, ghosts, needsReopen: ghostCount > 0 };
}
function pointOf(p) {
  if (Array.isArray(p) && p.length >= 2) return { x: Number(p[0]), y: Number(p[1]) };
  if (p && typeof p === 'object') return { x: Number(p.x), y: Number(p.y) };
  return { x: NaN, y: NaN };
}
function angleOf(dx, dy) {
  let a = Math.atan2(dy, dx) * 180 / Math.PI;
  while (a < 0) a += 360;
  return a;
}
function angleBetween(a, b) {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}
function segsProperCross(a, b) {
  if (Math.max(a.x1, a.x2) < Math.min(b.x1, b.x2) + 0.5 || Math.max(b.x1, b.x2) < Math.min(a.x1, a.x2) + 0.5) return false;
  if (Math.max(a.y1, a.y2) < Math.min(b.y1, b.y2) + 0.5 || Math.max(b.y1, b.y2) < Math.min(a.y1, a.y2) + 0.5) return false;
  const o1 = (a.x2 - a.x1) * (b.y1 - a.y1) - (a.y2 - a.y1) * (b.x1 - a.x1);
  const o2 = (a.x2 - a.x1) * (b.y2 - a.y1) - (a.y2 - a.y1) * (b.x2 - a.x1);
  if ((o1 > 0.5 && o2 > 0.5) || (o1 < -0.5 && o2 < -0.5) || Math.abs(o1) <= 0.5 || Math.abs(o2) <= 0.5) return false;
  const o3 = (b.x2 - b.x1) * (a.y1 - b.y1) - (b.y2 - b.y1) * (a.x1 - b.x1);
  const o4 = (b.x2 - b.x1) * (a.y2 - b.y1) - (b.y2 - b.y1) * (a.x2 - b.x1);
  return (o3 > 0.5 && o4 < -0.5) || (o3 < -0.5 && o4 > 0.5);
}
function parallelOverlapAndGap(a, b) {
  const lx = a.x2 - a.x1, ly = a.y2 - a.y1, lenA = Math.hypot(lx, ly);
  const mx = b.x2 - b.x1, my = b.y2 - b.y1, lenB = Math.hypot(mx, my);
  if (lenA < 10 || lenB < 10) return null;
  const da = angleOf(lx, ly), db = angleOf(mx, my);
  const diff = Math.min(angleBetween(da, db), angleBetween((da + 180) % 360, db));
  if (diff > 5) return null;
  const ux = lx / lenA, uy = ly / lenA;
  const tB1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy;
  const tB2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
  const ov = Math.min(lenA, Math.max(tB1, tB2)) - Math.max(0, Math.min(tB1, tB2));
  if (ov <= 0) return null;
  const gap = Math.abs((b.x1 - a.x1) * (-uy) + (b.y1 - a.y1) * ux);
  return { overlapMil: ov, centerGapMil: gap };
}
// ---------- v5.3 异网间距/短路精确几何（复用 pcb_review 同源算法） ----------
function pointSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function segsIntersect(a, b) {
  const eps = 1e-4;
  if (Math.max(a.x1, a.x2) < Math.min(b.x1, b.x2) - eps || Math.max(b.x1, b.x2) < Math.min(a.x1, a.x2) - eps) return false;
  if (Math.max(a.y1, a.y2) < Math.min(b.y1, b.y2) - eps || Math.max(b.y1, b.y2) < Math.min(a.y1, a.y2) - eps) return false;
  const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d1 = cross(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
  const d2 = cross(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
  const d3 = cross(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
  const d4 = cross(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
  const onSeg = (px, py, s) => Math.abs(cross(s.x1, s.y1, s.x2, s.y2, px, py)) <= 1e-2 &&
    px >= Math.min(s.x1, s.x2) - eps && px <= Math.max(s.x1, s.x2) + eps &&
    py >= Math.min(s.y1, s.y2) - eps && py <= Math.max(s.y1, s.y2) + eps;
  return onSeg(b.x1, b.y1, a) || onSeg(b.x2, b.y2, a) || onSeg(a.x1, a.y1, b) || onSeg(a.x2, a.y2, b);
}
function segSegDist(a, b) {
  if (segsIntersect(a, b)) return 0;
  return Math.min(
    pointSegDist(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
    pointSegDist(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
    pointSegDist(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
    pointSegDist(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2)
  );
}
function pointRectDist(px, py, r) {
  const dx = px < r.minX ? r.minX - px : (px > r.maxX ? px - r.maxX : 0);
  const dy = py < r.minY ? r.minY - py : (py > r.maxY ? py - r.maxY : 0);
  return Math.hypot(dx, dy);
}
function segRectDist(s, r) {
  // 先判断端点落框或与四边相交
  if (s.x1 >= r.minX && s.x1 <= r.maxX && s.y1 >= r.minY && s.y1 <= r.maxY) return 0;
  if (s.x2 >= r.minX && s.x2 <= r.maxX && s.y2 >= r.minY && s.y2 <= r.maxY) return 0;
  const e1 = { x1: r.minX, y1: r.minY, x2: r.maxX, y2: r.minY };
  const e2 = { x1: r.maxX, y1: r.minY, x2: r.maxX, y2: r.maxY };
  const e3 = { x1: r.maxX, y1: r.maxY, x2: r.minX, y2: r.maxY };
  const e4 = { x1: r.minX, y1: r.maxY, x2: r.minX, y2: r.minY };
  if (segsIntersect(s, e1) || segsIntersect(s, e2) || segsIntersect(s, e3) || segsIntersect(s, e4)) return 0;
  return Math.min(
    pointRectDist(s.x1, s.y1, r),
    pointRectDist(s.x2, s.y2, r),
    pointSegDist(r.minX, r.minY, s.x1, s.y1, s.x2, s.y2),
    pointSegDist(r.maxX, r.minY, s.x1, s.y1, s.x2, s.y2),
    pointSegDist(r.maxX, r.maxY, s.x1, s.y1, s.x2, s.y2),
    pointSegDist(r.minX, r.maxY, s.x1, s.y1, s.x2, s.y2)
  );
}

// ---------- v5.5 多边形几何辅助（用于 fills[] 实心铜皮异网间距/短路拦截与散热孔生成） ----------
function pointInPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
    const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}
function polyEdges(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    out.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
  return out;
}
function pointPolyDist(px, py, pts) {
  if (pointInPoly(px, py, pts)) return 0;
  let best = Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const d = pointSegDist(px, py, a.x, a.y, b.x, b.y);
    if (d < best) best = d;
  }
  return best;
}
function rectPolyDist(r, pts) {
  const corners = [
    { x: r.minX, y: r.minY }, { x: r.maxX, y: r.minY },
    { x: r.maxX, y: r.maxY }, { x: r.minX, y: r.maxY },
  ];
  for (const c of corners) if (pointInPoly(c.x, c.y, pts)) return 0;
  for (const p of pts) if (p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY) return 0;
  const rEdges = [
    { x1: r.minX, y1: r.minY, x2: r.maxX, y2: r.minY },
    { x1: r.maxX, y1: r.minY, x2: r.maxX, y2: r.maxY },
    { x1: r.maxX, y1: r.maxY, x2: r.minX, y2: r.maxY },
    { x1: r.minX, y1: r.maxY, x2: r.minX, y2: r.minY },
  ];
  const pEdges = polyEdges(pts);
  for (const re of rEdges) for (const pe of pEdges) if (segsIntersect(re, pe)) return 0;
  let best = Infinity;
  for (const c of corners) best = Math.min(best, pointPolyDist(c.x, c.y, pts));
  for (const p of pts) best = Math.min(best, pointRectDist(p.x, p.y, r));
  return best;
}
function segPolyDist(s, pts) {
  if (pointInPoly(s.x1, s.y1, pts) || pointInPoly(s.x2, s.y2, pts)) return 0;
  let best = Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const d = segSegDist(s, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    if (d < best) best = d;
    if (best === 0) return 0;
  }
  return best;
}
function polyPolyDist(a, b) {
  if (!a.length || !b.length) return Infinity;
  if (pointInPoly(a[0].x, a[0].y, b) || pointInPoly(b[0].x, b[0].y, a)) return 0;
  const ae = polyEdges(a), be = polyEdges(b);
  let best = Infinity;
  for (const ea of ae) for (const eb of be) {
    const d = segSegDist(ea, eb);
    if (d < best) best = d;
    if (best === 0) return 0;
  }
  return best;
}
function polygonSource(pts) {
  return [round(pts[0].x, 3), round(pts[0].y, 3), 'L']
    .concat(pts.slice(1).reduce((arr, p) => { arr.push(round(p.x, 3), round(p.y, 3)); return arr; }, []), [round(pts[0].x, 3), round(pts[0].y, 3)]);
}
function sampleArcChordPoints(sx, sy, ex, ey, sweepDeg, stepDeg) {
  const dx = ex - sx, dy = ey - sy;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6 || !isFinite(sweepDeg) || Math.abs(sweepDeg) < 0.5) return [{ x: sx, y: sy }, { x: ex, y: ey }];
  const rad = sweepDeg * Math.PI / 180;
  const half = Math.abs(rad) / 2;
  const sinHalf = Math.sin(half);
  if (sinHalf < 1e-6) return [{ x: sx, y: sy }, { x: ex, y: ey }];
  const radius = chord / (2 * sinHalf);
  const mx = (sx + ex) / 2, my = (sy + ey) / 2;
  const h = Math.sqrt(Math.max(0, radius * radius - (chord / 2) * (chord / 2)));
  const sign = rad > 0 ? 1 : -1;
  const side = Math.abs(sweepDeg) > 180 ? -sign : sign;
  const nx = -dy / chord, ny = dx / chord;
  const cx = mx + side * h * nx, cy = my + side * h * ny;
  const a0 = Math.atan2(sy - cy, sx - cx);
  const steps = Math.max(2, Math.min(24, Math.ceil(Math.abs(sweepDeg) / (stepDeg || 18))));
  const pts = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = a0 + rad * (i / steps);
    pts.push({ x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) });
  }
  pts[0] = { x: sx, y: sy };
  pts[pts.length - 1] = { x: ex, y: ey };
  return pts;
}
function nearestPointOnSeg(px, py, s) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - s.x1) * dx + (py - s.y1) * dy) / l2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  return { x: s.x1 + t * dx, y: s.y1 + t * dy };
}
function buildNudgeFix(fromPt, awayFromPt, needShiftMil, isShort, isMultiLayer, routeIndex, viaIndex) {
  const vx = fromPt.x - awayFromPt.x, vy = fromPt.y - awayFromPt.y;
  const len = Math.hypot(vx, vy);
  const shift = round(Math.max(1, needShiftMil), 2);
  let dx = 0, dy = shift;
  if (len > 1e-4) { dx = round((vx / len) * shift, 2); dy = round((vy / len) * shift, 2); }
  const dirText = Math.abs(dx) >= Math.abs(dy) * 2
    ? ((dx >= 0 ? '+X' : '-X') + ' 偏移 ' + Math.abs(dx) + 'mil')
    : (Math.abs(dy) >= Math.abs(dx) * 2
      ? ((dy >= 0 ? '+Y' : '-Y') + ' 偏移 ' + Math.abs(dy) + 'mil')
      : ('(' + (dx >= 0 ? '+' : '') + dx + ', ' + (dy >= 0 ? '+' : '') + dy + ')mil'));
  const out = {
    dx, dy, shiftMil: shift,
    hint: (viaIndex != null ? ('过孔[' + viaIndex + '] 向 ' + dirText) : ('route[' + routeIndex + '] 向 ' + dirText)) + ' 可消除违规',
  };
  if (isShort && isMultiLayer && viaIndex == null) out.suggestLayerSwitch = true;
  return out;
}

try {
  const project = await waitProject(30000);
  if (!project) return fail('NO_PROJECT', '当前没有打开的工程', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot());

  const routesRaw = Array.isArray(A.routes) ? A.routes : (Array.isArray(A.paths) ? A.paths : []);
  const viasRaw = Array.isArray(A.vias) ? A.vias.slice() : [];
  // v6.0：支持声明式条状实心电源铺铜 powerStrips: [{ net, layer, widthMil, points: [[x,y],...] }]
  // 自动展开为带 45° 端帽衔接的实心铜皮 fills[]，走同一套 Safe Spacing 门禁与回读闭环。
  function expandPowerStrips(strips) {
    const out = [];
    if (!Array.isArray(strips)) return out;
    for (let si = 0; si < strips.length; si += 1) {
      const st = strips[si] || {};
      const pts = (Array.isArray(st.points) ? st.points : []).map((p) => pointOf(p)).filter((p) => isFinite(p.x) && isFinite(p.y));
      const w = num(st.widthMil != null ? st.widthMil : st.width, 0);
      if (!st.net || !(w > 0) || pts.length < 2) {
        W.push('powerStrips[' + si + '] 缺少有效 net / widthMil / >=2 points，已跳过');
        continue;
      }
      const hw = w / 2;
      const cap = hw * 0.41421356; // 正八边形倒角，拐角无缝衔接且无 90° 尖刺
      for (let k = 0; k + 1 < pts.length; k += 1) {
        const a = pts[k], b = pts[k + 1];
        const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
        if (len < 0.05) continue;
        const ux = dx / len, uy = dy / len;
        const nx = -uy, ny = ux;
        const polyPts = [
          [round(a.x - ux * hw + nx * cap, 3), round(a.y - uy * hw + ny * cap, 3)],
          [round(a.x - ux * cap + nx * hw, 3), round(a.y - uy * cap + ny * hw, 3)],
          [round(b.x + ux * cap + nx * hw, 3), round(b.y + uy * cap + ny * hw, 3)],
          [round(b.x + ux * hw + nx * cap, 3), round(b.y + uy * hw + ny * cap, 3)],
          [round(b.x + ux * hw - nx * cap, 3), round(b.y + uy * hw - ny * cap, 3)],
          [round(b.x + ux * cap - nx * hw, 3), round(b.y + uy * cap - ny * hw, 3)],
          [round(a.x - ux * cap - nx * hw, 3), round(a.y - uy * cap - ny * hw, 3)],
          [round(a.x - ux * hw - nx * cap, 3), round(a.y - uy * hw - ny * cap, 3)],
        ];
        out.push({ net: st.net, layer: st.layer, points: polyPts, fillMode: st.fillMode, lineWidthMil: st.lineWidthMil, _fromPowerStrip: si });
      }
    }
    return out;
  }
  const baseFillsRaw = Array.isArray(A.fills) ? A.fills : (Array.isArray(A.solidFills) ? A.solidFills : (Array.isArray(A.polygons) ? A.polygons : []));
  const fillsRaw = baseFillsRaw.concat(expandPowerStrips(A.powerStrips));
  const dryRun = A.dryRun === true;
  const onlyMissing = A.onlyMissing === true || A.incremental === true;
  const skipDuplicateSegments = A.skipDuplicateSegments === true || onlyMissing;
  const confirmed = A.confirmed === true || A.autoConfirm === true || (P.routing && P.routing.autoConfirm === true);
  if (!routesRaw.length && !viasRaw.length && !fillsRaw.length) {
    return fail('MANUAL_ROUTING_REQUIRED', 'pcb_route 现在只执行 AI 手工指定的路径/实心铜皮，不会调用或生成自动布线。请先用 pcb_route_plan 读取规划，再提交 routes:[...]、vias:[...] 或 fills:[...]（含大电流 SW/VIN/VOUT 实心铜皮）。也可以 dryRun:true 先校验。', await snapshot(), {
      automaticRoutingUsed: false, manualOnly: true,
      example: { routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[1000, 1000], [1000, 1050], [1100, 1150], [1300, 1150]] }], fills: [{ net: 'SW', layer: 1, rect: [100, 100, 300, 220] }], vias: [], confirmed: true },
    });
  }
  if (!dryRun && !confirmed) {
    return fail('NEED_CONFIRMATION', '手工走线会修改 PCB。请先跑 pcb_route_plan 并把网表/线宽/过孔/禁布清单交给用户确认；确认后传 confirmed:true。dryRun:true 只校验不写回，不需要确认。', await snapshot(), {
      requiresConfirmation: true, manualOnly: true, automaticRoutingUsed: false,
    });
  }
  await openAndActivate(pcbUuid);

  // ---------- 只读：铜层、网络、叠层、工程 DRC 下限 ----------
  let layers = [];
  try { layers = (await eda.pcb_Layer.getAllLayers()) || []; } catch (e) { W.push('读取层失败：' + msgOf(e)); }
  const copperSet = new Set(layers.filter((l) => (l.type === 'SIGNAL' || l.type === 'PLANE') && (l.layerStatus == null || l.layerStatus === 1) && l.id !== 11).map((l) => Number(l.id)));
  if (!copperSet.size) W.push('未读到启用的铜层，层合法性校验可能失败（先运行 pcb_inspect 确认画布 API 可用）');
  let allNets = [];
  try { allNets = (await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName())) || []; } catch (e) { W.push('读取网络名失败：' + msgOf(e)); }
  const knownNets = new Set((Array.isArray(allNets) ? allNets : []).map((n) => String(n)));
  let stackup = null;
  try { if (eda.pcb_Layer && typeof eda.pcb_Layer.getStackup === 'function') stackup = await eda.pcb_Layer.getStackup(); } catch (e) { W.push('读取叠层失败：' + msgOf(e)); }
  const copperOz = estimateCopperOz(stackup, P.board && P.board.baseCopperOz);
  const fabTraceMinMil = copperOz.outerOz >= 1.8 ? num(P.clearanceMil && P.clearanceMil.min2oz, 6.3) : num(P.clearanceMil && P.clearanceMil.min1oz, 4);
  if (!(P.clearanceMil && P.clearanceMil.min1oz != null)) W.push('profile 未提供 clearanceMil.min1oz；板厂线宽下限使用默认 6.3/4mil');
  const projectFloors = await readProjectRuleFloors(copperOz.outerOz);
  const traceFloorMil = Math.max(num(fabTraceMinMil, 4), num(projectFloors.traceMinMil, 0));
  const viaFloor = { hole: num(projectFloors.viaHoleMinMil, 0), diameter: num(projectFloors.viaDiameterMinMil, 0) };
  const rules = {
    copperOz: round(copperOz.outerOz, 2), copperSource: copperOz.source,
    fabTraceMinMil: round(num(fabTraceMinMil, 4), 3), projectTraceMinMil: projectFloors.traceMinMil, traceFloorMil: round(traceFloorMil, 3),
    projectViaHoleMinMil: projectFloors.viaHoleMinMil, projectViaDiameterMinMil: projectFloors.viaDiameterMinMil,
    viaHoleFloorMil: round(Math.max(viaFloor.hole, 0), 3), viaDiameterFloorMil: round(Math.max(viaFloor.diameter, 0), 3), annularRingMinMil: ANNULAR_MIN_MIL,
    holeToHoleFloorMil: Math.max(num(P.clearanceMil && P.clearanceMil.holeToHole, 10), num(projectFloors.holeToHoleMinMil, 0)),
    fabClearanceFloorMil: round(num(fabTraceMinMil, 4), 3),
    projectSafeSpacingStatus: projectFloors.safeSpacing && projectFloors.safeSpacing.aligned ? 'ALIGNED' : 'UNALIGNED',
    projectSource: projectFloors.source,
  };
  const before = await readRatlines();

  // ---------- 规范化并校验 AI 提交的几何（含 v5.5 onlyMissing 增量跳过与 fills[] 实心铜皮） ----------
  const openRatNetSet = new Set();
  if (before && before.byNet) {
    for (const [rn, info] of before.byNet.entries()) {
      if (info && info.count > 0) openRatNetSet.add(String(rn));
    }
  }
  const skippedAlreadyRoutedNets = new Set();
  let skippedRoutesCount = 0, skippedViasCount = 0;

  const routes = [];
  const vias = [];
  const fills = [];
  const affected = new Set();
  let totalLength = 0, totalSegments = 0;
  for (let i = 0; i < routesRaw.length; i += 1) {
    const r = routesRaw[i] || {};
    const net = String(r.net || '').trim();
    const layer = num(r.layer, 0);
    if (!net) return fail('INVALID_ROUTE', 'routes[' + i + '] 缺少 net（网络名）', await snapshot());
    if (onlyMissing && before && before.byNet && !openRatNetSet.has(net)) {
      skippedAlreadyRoutedNets.add(net);
      skippedRoutesCount += 1;
      continue;
    }
    if (knownNets.size && !knownNets.has(net)) return fail('UNKNOWN_NET', 'routes[' + i + '] 的网络不存在：' + net, await snapshot());
    if (!copperSet.has(layer)) return fail('INVALID_LAYER', 'routes[' + i + '] 的 layer=' + layer + ' 不是启用的铜层；pcb_route_plan 的 board.activeCopper 可查（本板 ' + Array.from(copperSet).join(',') + '）', await snapshot());
    const ptsRaw = Array.isArray(r.points) ? r.points : (Array.isArray(r.waypoints) ? r.waypoints : (Array.isArray(r.path) ? r.path : null));
    if (!ptsRaw || ptsRaw.length < 2) return fail('INVALID_ROUTE', 'routes[' + i + '] 需要至少两个 points（坐标 [x,y]，单位 mil）', await snapshot());
    if (ptsRaw.length > 2000) return fail('INVALID_ROUTE', 'routes[' + i + '] 的 points 超过 2000 个，请分片提交', await snapshot());
    const rawPts = ptsRaw.map((p) => pointOf(p));
    for (let k = 0; k < rawPts.length; k += 1) {
      if (!isFinite(rawPts[k].x) || !isFinite(rawPts[k].y)) return fail('INVALID_ROUTE', 'routes[' + i + '].points[' + k + '] 不是有限数字坐标', await snapshot());
    }
    const doSimplify = A.simplifyCollinear != null ? !!A.simplifyCollinear : ((P.routing && P.routing.simplifyCollinear) !== false);
    const pts = [rawPts[0]];
    for (let k = 1; k < rawPts.length; k += 1) {
      if (Math.hypot(rawPts[k].x - rawPts[k - 1].x, rawPts[k].y - rawPts[k - 1].y) < 0.01) {
        return fail('INVALID_ROUTE', 'routes[' + i + '] 有重复/零长度点：points[' + (k - 1) + '] 与 points[' + k + ']', await snapshot());
      }
      if (doSimplify && pts.length >= 2 && k < rawPts.length) {
        const p0 = pts[pts.length - 2], p1 = pts[pts.length - 1], p2 = rawPts[k];
        const a1 = angleOf(p1.x - p0.x, p1.y - p0.y), a2 = angleOf(p2.x - p1.x, p2.y - p1.y);
        if (angleBetween(a1, a2) <= 0.25) { pts[pts.length - 1] = p2; continue; }
      }
      pts.push(rawPts[k]);
    }
    const addWidth = num(r.widthMil != null ? r.widthMil : r.width, 0);
    const cls = classifyNet(net);
    const baseWidth = targetWidth(cls);
    let width = addWidth > 0 ? addWidth : baseWidth;
    if (width < traceFloorMil) {
      if (addWidth > 0) W.push('routes[' + i + '] 的 ' + net + ' 线宽 ' + width + 'mil 低于工艺/工程下限，按 ' + traceFloorMil + 'mil 执行');
      width = traceFloorMil;
    }
    if (width > 500) W.push('routes[' + i + '] 的 ' + net + ' 线宽 ' + width + 'mil 异常大，请确认单位是 mil');
    const dirs = [];
    let len = 0;
    for (let k = 0; k + 1 < pts.length; k += 1) {
      const a = pts[k], b = pts[k + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.01) return fail('INVALID_ROUTE', 'routes[' + i + '] 有重复/零长度点：points[' + k + '] 与 points[' + (k + 1) + ']', await snapshot());
      const aDeg = angleOf(dx, dy);
      if (A.allowAnyAngle !== true) {
        const rem = Math.abs(aDeg - Math.round(aDeg / 45) * 45);
        if (rem > 0.25) return fail('INVALID_ROUTE', 'routes[' + i + '] 的段 ' + k + ' 不是 45° 网格方向（仅允许水平/垂直/45°）：' + round(aDeg, 2) + '°。斜线请拆成 45° 折线，或显式 allowAnyAngle:true', await snapshot());
      }
      dirs.push(aDeg);
      len += d;
    }
    for (let k = 1; k < dirs.length; k += 1) {
      const turn = angleBetween(dirs[k - 1], dirs[k]);
      if (turn > 90.25) return fail('INVALID_ROUTE', 'routes[' + i + '] 在 points[' + k + '] 处是锐角/折回（方向变化 ' + round(turn, 1) + '°）；禁止酸蚀陷阱', await snapshot());
      if (turn > 45.25 && A.allowRightAngle !== true) return fail('INVALID_ROUTE', 'routes[' + i + '] 在 points[' + k + '] 处转角 ' + round(turn, 1) + '°，默认不允许 90° 直角；请用两段 45° 倒角，或显式 allowRightAngle:true', await snapshot());
    }
    totalSegments += pts.length - 1;
    totalLength += len;
    affected.add(net);
    const arcPrimitives = Array.isArray(r.primitives) && r.primitives.some((p) => p && p.type === 'arc') ? r.primitives : null;
    routes.push({ index: i, net, layer, widthMil: round(width, 3), baseWidthMil: baseWidth, points: pts.map((p) => ({ x: round(p.x, 3), y: round(p.y, 3) })), segmentCount: pts.length - 1, lengthMil: round(len, 3), primitives: arcPrimitives });
  }
  const viaDefs = viasRaw.slice();
  for (const r of routesRaw) if (Array.isArray(r && r.vias)) for (const v of r.vias) viaDefs.push(Object.assign({}, v, { net: (v && v.net) || (r && r.net) || '' }));
  for (let i = 0; i < viaDefs.length; i += 1) {
    const v = viaDefs[i] || {};
    const net = String(v.net || '').trim();
    if (!net) return fail('INVALID_ROUTE', 'vias[' + i + '] 缺少 net', await snapshot());
    if (onlyMissing && before && before.byNet && !openRatNetSet.has(net)) {
      skippedAlreadyRoutedNets.add(net);
      skippedViasCount += 1;
      continue;
    }
    if (knownNets.size && !knownNets.has(net)) return fail('UNKNOWN_NET', 'vias[' + i + '] 的网络不存在：' + net, await snapshot());
    const x = Number(v.x), y = Number(v.y);
    if (!isFinite(x) || !isFinite(y)) return fail('INVALID_ROUTE', 'vias[' + i + '] 的 x/y 不是有限数字（单位 mil）', await snapshot());
    const cls = classifyNet(net);
    const baseVia = targetVia(cls) || { hole: 12, diameter: 20 };
    const addHole = num(v.holeMil != null ? v.holeMil : v.hole, 0);
    const addDia = num(v.diameterMil != null ? v.diameterMil : v.diameter, 0);
    let hole = addHole > 0 ? addHole : num(baseVia.hole, 12);
    let diameter = addDia > 0 ? addDia : num(baseVia.diameter, 20);
    hole = Math.max(hole, viaFloor.hole);
    diameter = Math.max(diameter, viaFloor.diameter, hole + 2 * ANNULAR_MIN_MIL);
    if (addHole > 0 && addHole < viaFloor.hole) W.push('vias[' + i + '] 的孔径 ' + addHole + 'mil 低于工程 DRC 下限，按 ' + hole + 'mil 执行');
    if (addDia > 0 && addDia < Math.max(viaFloor.diameter, hole + 2 * ANNULAR_MIN_MIL)) W.push('vias[' + i + '] 的过孔外径 ' + addDia + 'mil 会违反工程 DRC/焊环下限，按 ' + diameter + 'mil 执行');
    affected.add(net);
    vias.push({ index: i, net, x: round(x, 3), y: round(y, 3), holeMil: round(hole, 3), diameterMil: round(diameter, 3) });
  }
  // v5.5 #7a：解析实心铜皮 fills[]（用于 DC-DC SW/VIN/VOUT 等大电流节点）
  for (let i = 0; i < fillsRaw.length; i += 1) {
    const f = fillsRaw[i] || {};
    const net = String(f.net || '').trim();
    const layer = num(f.layer, 0);
    if (!net) return fail('INVALID_ROUTE', 'fills[' + i + '] 缺少 net（网络名）', await snapshot());
    if (knownNets.size && !knownNets.has(net)) return fail('UNKNOWN_NET', 'fills[' + i + '] 的网络不存在：' + net, await snapshot());
    if (!copperSet.has(layer)) return fail('INVALID_LAYER', 'fills[' + i + '] 的 layer=' + layer + ' 不是启用的铜层', await snapshot());
    let pts = [], isRect = false, rect = null;
    if (Array.isArray(f.rect) && f.rect.length >= 4) {
      const rx1 = Math.min(Number(f.rect[0]), Number(f.rect[2]));
      const rx2 = Math.max(Number(f.rect[0]), Number(f.rect[2]));
      const ry1 = Math.min(Number(f.rect[1]), Number(f.rect[3]));
      const ry2 = Math.max(Number(f.rect[1]), Number(f.rect[3]));
      if (!isFinite(rx1) || !isFinite(rx2) || !isFinite(ry1) || !isFinite(ry2) || rx2 - rx1 < 1 || ry2 - ry1 < 1) {
        return fail('INVALID_ROUTE', 'fills[' + i + '].rect 无效（需要 [minX,minY,maxX,maxY]）', await snapshot());
      }
      isRect = true;
      rect = { minX: round(rx1, 3), minY: round(ry1, 3), maxX: round(rx2, 3), maxY: round(ry2, 3) };
      pts = [{ x: rect.minX, y: rect.minY }, { x: rect.maxX, y: rect.minY }, { x: rect.maxX, y: rect.maxY }, { x: rect.minX, y: rect.maxY }];
    } else if (Array.isArray(f.points) && f.points.length >= 3) {
      pts = f.points.map((p) => pointOf(p));
      if (pts.some((p) => !isFinite(p.x) || !isFinite(p.y))) {
        return fail('INVALID_ROUTE', 'fills[' + i + '].points 存在非法坐标', await snapshot());
      }
      // 去掉末尾与首点重合的闭合点，统一存储为开环顶点序列
      if (pts.length > 3 && Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y) < 0.05) pts.pop();
      rect = {
        minX: Math.min.apply(null, pts.map((p) => p.x)),
        maxX: Math.max.apply(null, pts.map((p) => p.x)),
        minY: Math.min.apply(null, pts.map((p) => p.y)),
        maxY: Math.max.apply(null, pts.map((p) => p.y)),
      };
    } else {
      return fail('INVALID_ROUTE', 'fills[' + i + '] 需要 rect:[minX,minY,maxX,maxY] 或至少 3 个顶点的 points', await snapshot());
    }
    const source = isRect
      ? ['R', rect.minX, rect.maxY, round(rect.maxX - rect.minX, 3), round(rect.maxY - rect.minY, 3), 0, num(f.cornerRadiusMil, 0)]
      : [round(pts[0].x, 3), round(pts[0].y, 3), 'L'].concat(pts.slice(1).reduce((arr, p) => { arr.push(round(p.x, 3), round(p.y, 3)); return arr; }, []), [round(pts[0].x, 3), round(pts[0].y, 3)]);
    const fillMode = num(f.fillMode, 0); // 0 = EPCB_PrimitiveFillMode.SOLID
    const lineWidthMil = Math.max(0, num(f.lineWidthMil, 0));
    affected.add(net);
    fills.push({ index: i, net, layer, isRect, rect, points: pts, source, fillMode, lineWidthMil, thermalVias: f.thermalVias && typeof f.thermalVias === 'object' ? f.thermalVias : null });
  }
  if (!routes.length && !vias.length && !fills.length) {
    if (onlyMissing && (skippedRoutesCount > 0 || skippedViasCount > 0)) {
      return ok(await snapshot(), {
        pcb: { board: board.name, uuid: pcbUuid }, dryRun, incremental: true,
        applied: { lines: 0, vias: 0, fills: 0 },
        skippedAlreadyRouted: { routes: skippedRoutesCount, vias: skippedViasCount, nets: Array.from(skippedAlreadyRoutedNets) },
        saved: false,
      }, '增量模式（onlyMissing=true）：所提交网络的飞线均已清零，无需重复落线');
    }
    return fail('INVALID_ROUTE', '没有可用的 routes、vias 或 fills', await snapshot());
  }
  if (routes.length > 1000 || totalSegments > 10000) return fail('INVALID_ROUTE', '本次 routes 过大（routes=' + routes.length + ', segments=' + totalSegments + '）；请分片提交以便失败可回滚', await snapshot());

  // ---------- v3.2 布线美学、过孔预算、2 层完整参考地与高速回流预检 ----------
  const RT = P.routing || {};
  const qualityIssues = [];
  const pushQ = (category, net, message, extra) => {
    qualityIssues.push(Object.assign({ category, net, message }, extra || {}));
    if (qualityIssues.length <= 20) W.push('[' + category + '] ' + message);
  };
  let copperCount = copperSet.size || 2;
  try { if (eda.pcb_Layer && typeof eda.pcb_Layer.getTheNumberOfCopperLayers === 'function') copperCount = num(await eda.pcb_Layer.getTheNumberOfCopperLayers(), copperCount); } catch (e) { /* ignore */ }
  const smdPads = [], allPads = [], crystalCompNets = new Set();
  try {
    const rawComps = (eda.pcb_PrimitiveComponent && typeof eda.pcb_PrimitiveComponent.getAll === 'function') ? ((await eda.pcb_PrimitiveComponent.getAll()) || []) : [];
    // v5.3 提速：每批 16 个器件并发读引脚，消除 50-100 个器件的串行 IPC 往返延迟
    const PIN_BATCH = 16;
    const compPinsList = [];
    for (let bi = 0; bi < rawComps.length; bi += PIN_BATCH) {
      const slice = rawComps.slice(bi, bi + PIN_BATCH);
      const resBatch = await Promise.all(slice.map(async (c) => {
        const cid = c.getState_PrimitiveId();
        const pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid).catch(() => [])) || [];
        return { c, pins };
      }));
      for (const item of resBatch) compPinsList.push(item);
    }
    let unreadablePadCount = 0;
    const unreadablePadsSample = [];
    const seenPadIds = new Set();
    for (const { c, pins } of compPinsList) {
      const des = String((c.getState_Designator && c.getState_Designator()) || '');
      const isXtal = matchAny((P.placement && P.placement.crystalPatterns) || ['^Y\\d', '^X\\d', '^XTAL'], des);
      const cLayer = num(c.getState_Layer && c.getState_Layer(), 1);
      for (const p of pins) {
        const pid = p.getState_PrimitiveId && p.getState_PrimitiveId();
        if (pid) seenPadIds.add(String(pid));
        const net = String((p.getState_Net && p.getState_Net()) || '');
        const padNum = String((p.getState_PadNumber && p.getState_PadNumber()) || '');
        if (isXtal && net && classifyNet(net) !== 'ground' && classifyNet(net) !== 'power') crystalCompNets.add(net);
        let pg = padGeometry(p, { fallbackLayer: cLayer });
        if (!pg.valid && pid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
          const fb = await eda.pcb_Primitive.getPrimitivesBBox([pid]).catch(() => null);
          if (fb) pg = padGeometry(p, { fallbackLayer: cLayer, fallbackBBox: fb });
        }
        if (!pg.valid) {
          unreadablePadCount += 1;
          if (unreadablePadsSample.length < 20) unreadablePadsSample.push(des + '.' + padNum + '(' + (pg.reason || 'UNKNOWN') + ')');
          continue;
        }
        const lIds = Array.isArray(pg.layerIds) && pg.layerIds.length ? pg.layerIds : [cLayer];
        allPads.push({
          comp: des, pad: padNum, net, layerIds: lIds, kind: pg.isThroughHole ? 'throughHole' : 'pad', x: pg.x, y: pg.y, w: pg.width, h: pg.height,
          minX: pg.bbox.minX, maxX: pg.bbox.maxX, minY: pg.bbox.minY, maxY: pg.bbox.maxY,
        });
        if (!pg.isThroughHole && lIds.length === 1 && Math.abs(pg.width - pg.height) >= 3) {
          smdPads.push({ comp: des, pad: padNum, net, layer: lIds[0] || cLayer, x: pg.x, y: pg.y, w: pg.width, h: pg.height, axis: pg.width >= pg.height ? 'H' : 'V' });
        }
      }
    }
    // v5.9.2：补充板级独立焊盘/安装孔（如板角 M3 孔，不归属任何器件）进避障集合，防走线/过孔切入安装孔
    if (eda.pcb_PrimitivePad && typeof eda.pcb_PrimitivePad.getAll === 'function') {
      const freePads = (await eda.pcb_PrimitivePad.getAll().catch(() => [])) || [];
      for (const p of freePads) {
        const pid = p && p.getState_PrimitiveId && p.getState_PrimitiveId();
        if (pid && seenPadIds.has(String(pid))) continue;
        if (pid) seenPadIds.add(String(pid));
        const net = String((p && p.getState_Net && p.getState_Net()) || '');
        const padNum = String((p && p.getState_PadNumber && p.getState_PadNumber()) || pid || 'HOLE');
        const pg = padGeometry(p, { fallbackLayer: 12 });
        if (!pg.valid) continue;
        const lIds = Array.isArray(pg.layerIds) && pg.layerIds.length ? pg.layerIds : [1, 2];
        allPads.push({
          comp: '(board)', pad: padNum, net, layerIds: lIds, kind: pg.isThroughHole ? 'throughHole' : 'pad', x: pg.x, y: pg.y, w: pg.width, h: pg.height,
          minX: pg.bbox.minX, maxX: pg.bbox.maxX, minY: pg.bbox.minY, maxY: pg.bbox.maxY,
        });
      }
    }
    if (eda.pcb_PrimitiveHole && typeof eda.pcb_PrimitiveHole.getAll === 'function') {
      const freeHoles = (await eda.pcb_PrimitiveHole.getAll().catch(() => [])) || [];
      for (const h of freeHoles) {
        const hx = num(h && h.getState_X && h.getState_X(), NaN);
        const hy = num(h && h.getState_Y && h.getState_Y(), NaN);
        const hd = num((h && h.getState_Diameter && h.getState_Diameter()) || (h && h.getState_HoleDiameter && h.getState_HoleDiameter()), 0);
        if (!isFinite(hx) || !isFinite(hy) || !(hd > 0)) continue;
        const hr = hd / 2;
        const hid = String((h && h.getState_PrimitiveId && h.getState_PrimitiveId()) || 'NPTH');
        allPads.push({
          comp: '(hole)', pad: hid, net: '', layerIds: [1, 2], kind: 'throughHole', x: hx, y: hy, w: hd, h: hd,
          minX: hx - hr, maxX: hx + hr, minY: hy - hr, maxY: hy + hr,
        });
      }
    }
    if (unreadablePadCount > 0) {
      W.push('有 ' + unreadablePadCount + ' 个焊盘几何读不到真实尺寸（' + unreadablePadsSample.join(', ') + '），已跳过且未使用默认 20mil 假尺寸；相关焊盘间距校验为 UNMEASURED');
    }
  } catch (e) { /* optional pad geometry */ }
  const clearExisting = A.clearExisting === true;
  const clearNetSet = clearExisting
    ? new Set((Array.isArray(A.clearNets) && A.clearNets.length ? A.clearNets : Array.from(affected)).map((n) => String(n || '').trim()).filter(Boolean))
    : new Set();
  const clearLineIds = [], clearViaIds = [];
  const existingSegs = [], existingArcs = [], existingVias = [], existingViaByNet = new Map();
  try {
    const ls = (eda.pcb_PrimitiveLine && typeof eda.pcb_PrimitiveLine.getAll === 'function') ? ((await eda.pcb_PrimitiveLine.getAll()) || []) : [];
    for (const l of ls) {
      const ln = String(l.getState_Net() || '');
      if (clearExisting && clearNetSet.has(ln)) {
        const lid = l.getState_PrimitiveId && l.getState_PrimitiveId();
        if (lid) clearLineIds.push(lid);
        continue;
      }
      existingSegs.push({ net: ln, layer: num(l.getState_Layer(), 1), x1: num(l.getState_StartX(), 0), y1: num(l.getState_StartY(), 0), x2: num(l.getState_EndX(), 0), y2: num(l.getState_EndY(), 0), width: num(l.getState_LineWidth(), 6), source: 'existing' });
    }
  } catch (e) { /* ignore */ }
  try {
    const rawArcs = (eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.getAll === 'function') ? ((await eda.pcb_PrimitiveArc.getAll()) || []) : [];
    for (const a of rawArcs) {
      const an = String((a.getState_Net && a.getState_Net()) || '');
      const al = num(a.getState_Layer && a.getState_Layer(), 1);
      const aw = num(a.getState_LineWidth && a.getState_LineWidth(), 6);
      const apid = a.getState_PrimitiveId ? a.getState_PrimitiveId() : null;
      const sx = num(a.getState_StartX && a.getState_StartX(), NaN), sy = num(a.getState_StartY && a.getState_StartY(), NaN);
      const ex = num(a.getState_EndX && a.getState_EndX(), NaN), ey = num(a.getState_EndY && a.getState_EndY(), NaN);
      const sweep = num(a.getState_ArcAngle && a.getState_ArcAngle(), NaN);
      if (!isFinite(sx) || !isFinite(sy) || !isFinite(ex) || !isFinite(ey)) continue;
      const pts = sampleArcChordPoints(sx, sy, ex, ey, isFinite(sweep) ? sweep : 0, 18);
      const chords = [];
      for (let k = 0; k + 1 < pts.length; k += 1) {
        if (Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y) < 1e-4) continue;
        const ch = { net: an, layer: al, x1: pts[k].x, y1: pts[k].y, x2: pts[k + 1].x, y2: pts[k + 1].y, width: aw, source: 'existingArc', fromArc: true };
        existingSegs.push(ch);
        chords.push(ch);
      }
      if (chords.length) existingArcs.push({ net: an, layer: al, width: aw, pid: apid, start: { x: sx, y: sy }, end: { x: ex, y: ey }, chords });
    }
  } catch (e) { /* ignore */ }
  try {
    const vs = (eda.pcb_PrimitiveVia && typeof eda.pcb_PrimitiveVia.getAll === 'function') ? ((await eda.pcb_PrimitiveVia.getAll()) || []) : [];
    for (const v of vs) {
      const n = String(v.getState_Net() || '');
      if (clearExisting && clearNetSet.has(n)) {
        const vid = v.getState_PrimitiveId && v.getState_PrimitiveId();
        if (vid) clearViaIds.push(vid);
        continue;
      }
      if (n) existingViaByNet.set(n, (existingViaByNet.get(n) || 0) + 1);
      const vx = num(v.getState_X && v.getState_X(), NaN), vy = num(v.getState_Y && v.getState_Y(), NaN);
      if (isFinite(vx) && isFinite(vy)) {
        const hole = num(v.getState_HoleDiameter && v.getState_HoleDiameter(), 12);
        const dia = num(v.getState_Diameter && v.getState_Diameter(), Math.max(20, hole + 8));
        const vtype = num(v.getState_ViaType && v.getState_ViaType(), 0);
        existingVias.push({ net: n, x: vx, y: vy, holeMil: hole, diameterMil: dia, type: vtype, source: 'existing' });
      }
    }
  } catch (e) { /* ignore */ }

  // v5.5 #6b：重复段/共线已铺区间裁剪 + 重复过孔自动去重（避免增量重跑或共线合并后叠画双份铜皮）
  let skippedDupSegs = 0, skippedDupVias = 0;
  if (skipDuplicateSegments && existingSegs.length) {
    const subtractExisting = (net, layer, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
      if (len < 0.05) return [];
      const ux = dx / len, uy = dy / len;
      const covered = [];
      for (const s of existingSegs) {
        if (s.net !== net || s.layer !== layer) continue;
        const sdx = s.x2 - s.x1, sdy = s.y2 - s.y1, slen = Math.hypot(sdx, sdy);
        if (slen < 0.05) continue;
        const cross = Math.abs(ux * (sdy / slen) - uy * (sdx / slen));
        if (cross > 0.01) continue; // 非平行
        const perp = Math.abs((s.x1 - a.x) * (-uy) + (s.y1 - a.y) * ux);
        if (perp > 0.5) continue; // 不共线
        const t1 = (s.x1 - a.x) * ux + (s.y1 - a.y) * uy;
        const t2 = (s.x2 - a.x) * ux + (s.y2 - a.y) * uy;
        const lo = Math.max(0, Math.min(t1, t2));
        const hi = Math.min(len, Math.max(t1, t2));
        if (hi - lo > 0.5) covered.push([lo, hi]);
      }
      if (!covered.length) return [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }];
      covered.sort((u, v) => u[0] - v[0]);
      const merged = [covered[0]];
      for (let m = 1; m < covered.length; m += 1) {
        const prev = merged[merged.length - 1];
        if (covered[m][0] <= prev[1] + 0.5) prev[1] = Math.max(prev[1], covered[m][1]);
        else merged.push(covered[m]);
      }
      const rem = [];
      let cur = 0;
      for (const iv of merged) {
        if (iv[0] - cur > 0.5) rem.push([cur, iv[0]]);
        cur = Math.max(cur, iv[1]);
      }
      if (len - cur > 0.5) rem.push([cur, len]);
      skippedDupSegs += 1;
      return rem.map(([u0, u1]) => ({
        x1: round(a.x + ux * u0, 3), y1: round(a.y + uy * u0, 3),
        x2: round(a.x + ux * u1, 3), y2: round(a.y + uy * u1, 3),
      }));
    };
    for (const r of routes) {
      if (Array.isArray(r.primitives) && r.primitives.length) continue; // v5.9.4：保留圆弧图元链，避免 _emitSegs 覆盖导致 pcb_PrimitiveArc 静默丢失
      r._emitSegs = [];
      for (let k = 0; k + 1 < r.points.length; k += 1) {
        const pieces = subtractExisting(r.net, r.layer, r.points[k], r.points[k + 1]);
        for (const pc of pieces) r._emitSegs.push(pc);
      }
    }
  }
  if (skipDuplicateSegments && existingVias.length) {
    const keptVias = [];
    for (const v of vias) {
      const dup = existingVias.some((ev) => ev.net === v.net && Math.hypot(ev.x - v.x, ev.y - v.y) < 0.5);
      if (dup) { skippedDupVias += 1; continue; }
      keptVias.push(v);
    }
    vias.length = 0;
    for (const v of keptVias) vias.push(v);
  }

  // v5.5 #7a：实心铜皮内自动生成避障散热/过流过孔阵列（thermalVias）
  let autoThermalVias = 0;
  for (const f of fills) {
    if (!f.thermalVias) continue;
    const tv = f.thermalVias;
    const spacing = Math.max(18, num(tv.spacingMil, 40));
    const margin = Math.max(8, num(tv.marginMil, 15));
    const hole = Math.max(num(tv.holeMil, 12), viaFloor.hole);
    const dia = Math.max(num(tv.diameterMil, 20), viaFloor.diameter, hole + 2 * ANNULAR_MIN_MIL);
    const vr = dia / 2;
    const clrMin = num(A.minClearanceMil, round(num(fabTraceMinMil, 4), 3));
    const tvList = [];
    for (let y = f.rect.minY + margin; y <= f.rect.maxY - margin + 1e-3; y += spacing) {
      for (let x = f.rect.minX + margin; x <= f.rect.maxX - margin + 1e-3; x += spacing) {
        const px = round(x, 3), py = round(y, 3);
        if (!f.isRect && !pointInPoly(px, py, f.points)) continue;
        // 严格避开异网焊盘/走线/已有过孔与同批孔
        let blocked = false;
        for (const pd of allPads) {
          if (pd.net === f.net) continue;
          if (pointRectDist(px, py, pd) < vr + clrMin) { blocked = true; break; }
        }
        if (blocked) continue;
        for (const s of existingSegs) {
          if (!s.net || s.net === f.net) continue;
          if (pointSegDist(px, py, s.x1, s.y1, s.x2, s.y2) < vr + s.width / 2 + clrMin) { blocked = true; break; }
        }
        if (blocked) continue;
        for (const ev of existingVias.concat(vias, tvList)) {
          if (Math.hypot(ev.x - px, ev.y - py) < (ev.net === f.net ? spacing * 0.7 : vr + (ev.diameterMil || 20) / 2 + clrMin)) {
            blocked = true; break;
          }
        }
        if (blocked) continue;
        const nv = { index: vias.length + tvList.length, net: f.net, x: px, y: py, holeMil: round(hole, 3), diameterMil: round(dia, 3), fromFillIndex: f.index, thermal: true };
        tvList.push(nv);
      }
    }
    for (const nv of tvList) vias.push(nv);
    autoThermalVias += tvList.length;
  }

  const batchSegs = [];
  const maxBottomJumper = num(RT.bottomMaxJumperMil, 220);
  const maxDetour = num(RT.maxDetourRatio, 1.85);
  const maxStairTurns = num(RT.maxStairTurns, 4);
  for (const r of routes) {
    const cls = classifyNet(r.net);
    // 1) 2层板底层长跳线割裂 GND 参考面检查
    if (copperCount === 2 && r.layer === 2 && cls !== 'ground' && r.lengthMil > maxBottomJumper) {
      pushQ('bottomJumper', r.net, 'routes[' + r.index + '] 在 2 层板底层(Layer 2)走线长达 ' + round(r.lengthMil, 1) + 'mil > ' + maxBottomJumper + 'mil，会割裂底层完整 GND 参考面；建议改走顶层，底层仅保留短过桥跳线', { routeIndex: r.index, lengthMil: r.lengthMil, limitMil: maxBottomJumper });
    }
    // 2) 锯齿阶梯乱拐与无故绕远检查
    const pStart = r.points[0], pEnd = r.points[r.points.length - 1];
    const straight = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y);
    if (straight >= 40 && r.lengthMil / straight > maxDetour) {
      pushQ('detour', r.net, 'routes[' + r.index + '] (' + r.net + ') 绕行比 ' + round(r.lengthMil / straight, 2) + ' > ' + maxDetour + '（线长 ' + round(r.lengthMil) + 'mil vs 直线 ' + round(straight) + 'mil）', { routeIndex: r.index, detourRatio: round(r.lengthMil / straight, 2) });
    }
    let turns = 0;
    for (let k = 1; k + 1 < r.points.length; k += 1) {
      const a1 = angleOf(r.points[k].x - r.points[k - 1].x, r.points[k].y - r.points[k - 1].y);
      const a2 = angleOf(r.points[k + 1].x - r.points[k].x, r.points[k + 1].y - r.points[k].y);
      if (angleBetween(a1, a2) >= 35) turns += 1;
    }
    if (turns >= maxStairTurns && (r.lengthMil / r.segmentCount) < 65) {
      pushQ('stairStep', r.net, 'routes[' + r.index + '] (' + r.net + ') 连续折弯 ' + turns + ' 次呈锯齿阶梯状，建议合并为单次 45° 狗腿直连', { routeIndex: r.index, turns });
    }
    // 3) SMD 焊盘正交中心扇出检查
    const checkEndPad = (pt, otherPt) => {
      const hit = smdPads.find((pd) => pd.layer === r.layer && (!pd.net || pd.net === r.net) && Math.abs(pt.x - pd.x) <= pd.w / 2 + 1.5 && Math.abs(pt.y - pd.y) <= pd.h / 2 + 1.5);
      if (!hit) return;
      const segAng = angleOf(otherPt.x - pt.x, otherPt.y - pt.y);
      const wantH = hit.axis === 'H';
      const aligned = wantH ? (angleBetween(segAng, 0) <= 5 || angleBetween(segAng, 180) <= 5) : (angleBetween(segAng, 90) <= 5 || angleBetween(segAng, 270) <= 5);
      if (!aligned) {
        pushQ('padExit', r.net, 'routes[' + r.index + '] 从矩形贴片焊盘 ' + hit.comp + '.' + hit.pad + '(' + hit.axis + '轴) 非正交斜出(' + round(segAng) + '°)，易产生酸蚀角与立碑，应沿焊盘长轴正交直出 >=12mil 再转 45°', { routeIndex: r.index, pad: hit.comp + '.' + hit.pad, padAxis: hit.axis, exitAngleDeg: round(segAng, 1) });
      }
    };
    checkEndPad(r.points[0], r.points[1]);
    checkEndPad(r.points[r.points.length - 1], r.points[r.points.length - 2]);
    if (Array.isArray(r.primitives) && r.primitives.length) {
      for (const pr of r.primitives) {
        if (!pr) continue;
        if (pr.type === 'line' && Array.isArray(pr.from) && Array.isArray(pr.to)) {
          batchSegs.push({ net: r.net, cls, layer: r.layer, x1: pr.from[0], y1: pr.from[1], x2: pr.to[0], y2: pr.to[1], width: r.widthMil, routeIndex: r.index, source: 'batch' });
        } else if (pr.type === 'arc' && Array.isArray(pr.start) && Array.isArray(pr.end) && Array.isArray(pr.center) && isFinite(pr.radiusMil) && isFinite(pr.arcAngleDeg)) {
          const arcLen = Math.abs(pr.arcAngleDeg) * Math.PI / 180 * pr.radiusMil;
          const steps = Math.max(4, Math.ceil(arcLen / 1.5));
          const sRad = num(pr.startAngleDeg, Math.atan2(pr.start[1] - pr.center[1], pr.start[0] - pr.center[0]) * 180 / Math.PI) * Math.PI / 180;
          const swRad = pr.arcAngleDeg * Math.PI / 180;
          let prevP = pr.start;
          for (let st = 1; st <= steps; st += 1) {
            const curP = st === steps ? pr.end : [pr.center[0] + pr.radiusMil * Math.cos(sRad + swRad * (st / steps)), pr.center[1] + pr.radiusMil * Math.sin(sRad + swRad * (st / steps))];
            batchSegs.push({ net: r.net, cls, layer: r.layer, x1: prevP[0], y1: prevP[1], x2: curP[0], y2: curP[1], width: r.widthMil, routeIndex: r.index, source: 'batch', fromArc: true });
            prevP = curP;
          }
        }
      }
    } else if (Array.isArray(r._emitSegs)) {
      for (const seg of r._emitSegs) {
        batchSegs.push({ net: r.net, cls, layer: r.layer, x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2, width: r.widthMil, routeIndex: r.index, source: 'batch' });
      }
    } else {
      for (let k = 0; k + 1 < r.points.length; k += 1) {
        batchSegs.push({ net: r.net, cls, layer: r.layer, x1: r.points[k].x, y1: r.points[k].y, x2: r.points[k + 1].x, y2: r.points[k + 1].y, width: r.widthMil, routeIndex: r.index, source: 'batch' });
      }
    }
  }
  // 4) 过孔预算硬检查（晶振 0 过孔、高速/普通单网过孔上限）
  const batchViaByNet = new Map();
  for (const v of vias) batchViaByNet.set(v.net, (batchViaByNet.get(v.net) || 0) + 1);
  for (const [net, addCnt] of batchViaByNet.entries()) {
    const tot = (existingViaByNet.get(net) || 0) + addCnt;
    const isXtalNet = crystalCompNets.has(net) || /^(XTAL|OSC|HSE|LSE)/i.test(net);
    const cls = classifyNet(net);
    if (isXtalNet && tot > num(RT.crystalMaxVias, 0)) {
      pushQ('viaBudget', net, '晶振网络 ' + net + ' 使用了 ' + tot + ' 个过孔（强制要求 0 过孔顶层直连！）', { vias: tot, maxVias: num(RT.crystalMaxVias, 0) });
    } else if (cls === 'highSpeed' && tot > num(RT.highSpeedMaxVias, 2)) {
      pushQ('viaBudget', net, '高速网络 ' + net + ' 累计过孔 ' + tot + ' 个 > 预算上限 ' + num(RT.highSpeedMaxVias, 2), { vias: tot, maxVias: num(RT.highSpeedMaxVias, 2) });
    } else if ((cls === 'signal' || cls === 'lowSpeed') && tot > num(RT.signalMaxViasPerNet, 2)) {
      pushQ('viaBudget', net, '普通信号 ' + net + ' 累计过孔 ' + tot + ' 个 > 单网预算 ' + num(RT.signalMaxViasPerNet, 2) + '，过多换层会切碎地铜并降低可读性', { vias: tot, maxVias: num(RT.signalMaxViasPerNet, 2) });
    }
  }
  // 5) 2 层板高速线跨底层跳线槽（双向回流断裂预检） + 6) 高速线 3W 平行防串扰预检
  const allSegs = existingSegs.map((s) => Object.assign({ cls: classifyNet(s.net) }, s)).concat(batchSegs);
  if (copperCount === 2) {
    const topHs = allSegs.filter((s) => s.layer === 1 && s.cls === 'highSpeed');
    const botNonGnd = allSegs.filter((s) => s.layer === 2 && s.cls !== 'ground');
    for (const hs of topHs) {
      for (const bs of botNonGnd) {
        if (hs.source !== 'batch' && bs.source !== 'batch') continue;
        if (hs.net === bs.net) continue;
        if (segsProperCross(hs, bs)) {
          pushQ('slotCrossing', hs.net, '顶层高速线 ' + hs.net + ' 跨越底层信号线 ' + bs.net + ' 割出的参考地槽，导致高频回流路径断裂！请改走或缩短底层跳线避开高速线正下方', { highSpeedNet: hs.net, bottomSlotNet: bs.net });
          break;
        }
      }
    }
  }
  const factor3W = num(RT.highSpeedSpacingFactor, 3), minParLen = num(RT.crosstalkParallelMinMil, 80);
  for (const hs of batchSegs) {
    if (hs.cls !== 'highSpeed') continue;
    for (const nb of allSegs) {
      if (nb === hs || nb.layer !== hs.layer || nb.net === hs.net) continue;
      const rel = parallelOverlapAndGap(hs, nb);
      if (rel && rel.overlapMil >= minParLen && rel.centerGapMil < hs.width * factor3W - 0.1) {
        pushQ('crosstalk3W', hs.net, '高速线 ' + hs.net + ' 与 ' + nb.net + ' 在层 ' + hs.layer + ' 平行伴行 ' + round(rel.overlapMil) + 'mil 但中心距仅 ' + round(rel.centerGapMil, 1) + 'mil < 3W(' + round(hs.width * factor3W, 1) + 'mil)', { neighborNet: nb.net, overlapMil: round(rel.overlapMil, 1), centerGapMil: round(rel.centerGapMil, 1), target3WMil: round(hs.width * factor3W, 1) });
        break;
      }
    }
  }
  // 7) v5.9.3：同网冗余平行环路 / 重叠线段拦截（防 JTDO 平行四边形闭合环路漏网；地网豁免，电源网仅警告除非 forbidPowerLoop）
  const sameNetLoopErrors = [];
  {
    const byNetLayer = new Map();
    for (const s of allSegs) {
      if (!s.net || s.fromArc || s.cls === 'ground') continue;
      if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.05) continue;
      const k = s.net + '|' + s.layer;
      if (!byNetLayer.has(k)) byNetLayer.set(k, []);
      byNetLayer.get(k).push(s);
    }
    const snapPtKey = (x, y) => Math.round(x * 2) / 2 + ',' + Math.round(y * 2) / 2;
    for (const [key, segList] of byNetLayer.entries()) {
      if (segList.length < 2 || !segList.some((s) => s.source === 'batch')) continue;
      const [net, lyrStr] = key.split('|');
      const layer = Number(lyrStr);
      const cls = segList[0].cls || classifyNet(net);
      const isPowerCls = cls === 'power' || cls === 'highCurrent' || cls === 'switching';
      let overlapHit = false;
      for (let i = 0; i < segList.length && !overlapHit; i += 1) {
        for (let j = i + 1; j < segList.length; j += 1) {
          const a = segList[i], b = segList[j];
          if (a.source !== 'batch' && b.source !== 'batch') continue;
          const rel = parallelOverlapAndGap(a, b);
          if (rel && rel.centerGapMil <= 0.6 && rel.overlapMil > 1.0) {
            overlapHit = true;
            const detail = { kind: 'overlap', net, layer, overlapMil: round(rel.overlapMil, 2), routeIndices: [a.routeIndex, b.routeIndex].filter((x) => x != null) };
            pushQ('sameNetLoop', net, '网络 ' + net + '（层 ' + layer + '）存在同网重叠走线（重叠 ' + round(rel.overlapMil, 1) + 'mil），请合并清理冗余线段', detail);
            if (!isPowerCls || A.forbidPowerLoop === true) sameNetLoopErrors.push(detail);
            break;
          }
        }
      }
      const ptsMap = new Map();
      for (const s of segList) {
        ptsMap.set(snapPtKey(s.x1, s.y1), [s.x1, s.y1]);
        ptsMap.set(snapPtKey(s.x2, s.y2), [s.x2, s.y2]);
      }
      const ptsArr = Array.from(ptsMap.entries());
      const adj = new Map();
      const edgeSet = new Set();
      const addE = (u, v) => {
        if (u === v) return;
        const ek = u < v ? u + '->' + v : v + '->' + u;
        if (edgeSet.has(ek)) return;
        edgeSet.add(ek);
        if (!adj.has(u)) adj.set(u, []);
        if (!adj.has(v)) adj.set(v, []);
        adj.get(u).push(v);
        adj.get(v).push(u);
      };
      for (const s of segList) {
        const dx = s.x2 - s.x1, dy = s.y2 - s.y1, len = Math.hypot(dx, dy);
        if (len < 0.05) continue;
        const ux = dx / len, uy = dy / len;
        const onSeg = [];
        for (const [pk, pt] of ptsArr) {
          if (pointSegDist(pt[0], pt[1], s.x1, s.y1, s.x2, s.y2) <= 0.6) {
            const t = (pt[0] - s.x1) * ux + (pt[1] - s.y1) * uy;
            if (t >= -0.6 && t <= len + 0.6) onSeg.push({ pk, t });
          }
        }
        onSeg.sort((a, b) => a.t - b.t);
        for (let m = 1; m < onSeg.length; m += 1) addE(onSeg[m - 1].pk, onSeg[m].pk);
      }
      const vis = new Set();
      for (const st of adj.keys()) {
        if (vis.has(st)) continue;
        const stack = [st];
        vis.add(st);
        let V = 0, degSum = 0;
        const sample = [];
        while (stack.length) {
          const u = stack.pop();
          V += 1;
          if (sample.length < 6) sample.push(u);
          const nbs = adj.get(u) || [];
          degSum += nbs.length;
          for (const nb of nbs) if (!vis.has(nb)) { vis.add(nb); stack.push(nb); }
        }
        const E = degSum / 2;
        if (E - V + 1 > 0) {
          const detail = { kind: 'cycle', net, layer, cycleCount: E - V + 1, vertices: V, edges: E, sampleNodes: sample };
          pushQ('sameNetLoop', net, '网络 ' + net + '（层 ' + layer + '）存在同网冗余闭合环路（' + (E - V + 1) + ' 处，如平行双路径/平行四边形），请删去多余分支', detail);
          if (!isPowerCls || A.forbidPowerLoop === true) sameNetLoopErrors.push(detail);
        }
      }
    }
  }
  // 8) v5.9.3：跨层正交准则（过孔能省则省，没办法换层须与邻层走线垂直正交，适配 2/4/6 层）
  {
    const dirCfg = (RT && RT.layerDirections) || {};
    const sigLayers = (copperSet.size ? Array.from(copperSet) : [1, 2])
      .filter((id) => String(dirCfg[String(id)] || '').toLowerCase() !== 'plane')
      .sort((a, b) => a - b);
    const adjPairs = new Set();
    for (let i = 0; i + 1 < sigLayers.length; i += 1) adjPairs.add(sigLayers[i] + ':' + sigLayers[i + 1]);
    const crossSeen = new Set();
    const minCrossPar = num(RT.crossLayerParallelMinMil, 120);
    for (const a of batchSegs) {
      if (a.fromArc || a.cls === 'ground') continue;
      if (Math.hypot(a.x2 - a.x1, a.y2 - a.y1) < minCrossPar) continue;
      for (const b of allSegs) {
        if (b === a || b.fromArc || b.cls === 'ground' || a.layer === b.layer) continue;
        const pk = a.layer < b.layer ? a.layer + ':' + b.layer : b.layer + ':' + a.layer;
        if (!adjPairs.has(pk)) continue;
        const rel = parallelOverlapAndGap(a, b);
        if (rel && rel.overlapMil >= minCrossPar && rel.centerGapMil <= 10) {
          const ck = [a.net + '@' + a.layer, b.net + '@' + b.layer].sort().join('|');
          if (crossSeen.has(ck)) continue;
          crossSeen.add(ck);
          pushQ('crossLayerParallel', a.net, '邻近信号层 ' + a.layer + '/' + b.layer + ' 上 ' + a.net + ' 与 ' + b.net + ' 同向平行重叠 ' + round(rel.overlapMil) + 'mil（横向错距 ' + round(rel.centerGapMil, 1) + 'mil）；换层应与邻层主方向正交垂直以防宽边耦合', { otherNet: b.net, layers: [a.layer, b.layer], overlapMil: round(rel.overlapMil, 1), lateralGapMil: round(rel.centerGapMil, 1) });
        }
      }
    }
  }
  // 9) v5.9.4：同网新建直线落入已有圆弧中段提醒（防触发 LCEDA 重开分弧断连）
  if (existingArcs.length) {
    const arcSplitSeen = new Set();
    for (const a of batchSegs) {
      if (a.fromArc || !a.net) continue;
      for (const ea of existingArcs) {
        if (ea.net !== a.net || ea.layer !== a.layer) continue;
        const ak = a.routeIndex + ':' + (ea.pid || (ea.start.x + ',' + ea.start.y));
        if (arcSplitSeen.has(ak)) continue;
        // 若端点正好落在圆弧起终点，属于正常端接，跳过
        const endNearStart = Math.hypot(a.x1 - ea.start.x, a.y1 - ea.start.y) <= 1.2 || Math.hypot(a.x2 - ea.start.x, a.y2 - ea.start.y) <= 1.2;
        const endNearEnd = Math.hypot(a.x1 - ea.end.x, a.y1 - ea.end.y) <= 1.2 || Math.hypot(a.x2 - ea.end.x, a.y2 - ea.end.y) <= 1.2;
        if (endNearStart || endNearEnd) continue;
        let hitInterior = false;
        for (const ch of ea.chords) {
          if (segSegDist(a, ch) <= 0.5) { hitInterior = true; break; }
        }
        if (hitInterior) {
          arcSplitSeen.add(ak);
          pushQ('arcInteriorSplit', a.net, 'route[' + a.routeIndex + '] (' + a.net + ', 层 ' + a.layer + ') 落入同网已有圆弧 ' + (ea.pid || '') + ' 中段（非弧起终点），LCEDA 保存重开可能拆弧断连；请改接圆弧端点或拆线后再连', { routeIndex: a.routeIndex, arcId: ea.pid || null, layer: a.layer });
        }
      }
    }
  }
  const qualityByCat = {};
  for (const q of qualityIssues) qualityByCat[q.category] = (qualityByCat[q.category] || 0) + 1;
  const quality = { passed: qualityIssues.length === 0, totalIssues: qualityIssues.length, byCategory: qualityByCat, issues: qualityIssues.slice(0, 40) };

  // v5.9.4：提前统一读取画布禁布区（pcb_PrimitiveProhibitedRegion + pcb_PrimitiveRegion）与显式 args.keepouts，
  // 同步用于泪滴 No-Fill 避让与干跑/落盘禁布校验。
  const copperLayerList = copperSet.size ? Array.from(copperSet) : [1, 2];
  const activeKeepouts = [];
  if (Array.isArray(A.keepouts)) {
    for (const nk of routeDrc.normalizeKeepouts(A.keepouts, copperLayerList)) activeKeepouts.push(nk);
  }
  const readKeepoutCollection = async (ns, label) => {
    if (!ns || typeof ns.getAll !== 'function') return;
    try {
      const regions = (await ns.getAll()) || [];
      for (let ri = 0; ri < regions.length; ri += 1) {
        const reg = regions[ri];
        try {
          const layer = num(typeof reg.getState_Layer === 'function' ? reg.getState_Layer() : reg.layer, NaN);
          let rawPoly = typeof reg.getState_Polygon === 'function' ? reg.getState_Polygon() : (reg.polygon || null);
          if (!rawPoly && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
            const rid = typeof reg.getState_PrimitiveId === 'function' ? reg.getState_PrimitiveId() : (reg.primitiveId || null);
            const b = rid ? await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null) : null;
            if (b && [b.minX, b.minY, b.maxX, b.maxY].every(isFinite)) {
              rawPoly = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
            }
          }
          const rawRules = typeof reg.getState_RuleTypes === 'function' ? reg.getState_RuleTypes()
            : (typeof reg.getState_RuleType === 'function' ? reg.getState_RuleType() : (reg.ruleTypes != null ? reg.ruleTypes : reg.ruleType));
          const ruleTypes = Array.isArray(rawRules) ? rawRules : (typeof rawRules === 'number' ? [rawRules] : null);
          const name = (typeof reg.getState_RegionName === 'function' ? reg.getState_RegionName()
            : (typeof reg.getState_Name === 'function' ? reg.getState_Name() : (reg.name || ''))) || (label + '[' + ri + ']');
          const nk = routeDrc.normalizeKeepout({
            id: name,
            layer: isFinite(layer) ? layer : undefined,
            layers: isFinite(layer) ? [layer] : copperLayerList,
            polygon: rawPoly,
            ruleTypes,
          }, copperLayerList);
          if (nk) activeKeepouts.push(nk);
        } catch (e) { W.push('[keepout] 读取' + label + '[' + ri + '] 失败：' + msgOf(e)); }
      }
    } catch (e) { W.push('[keepout] 读取 ' + label + ' 失败（禁布区避让 UNMEASURED）：' + msgOf(e)); }
  };
  await readKeepoutCollection(eda.pcb_PrimitiveProhibitedRegion, 'ProhibitedRegion');
  await readKeepoutCollection(eda.pcb_PrimitiveRegion, 'Region');

  // ---------- v5.8 P1-3：可选原生梯形泪滴（默认关闭，关闭时不增加读写或结果字段） ----------
  const teardropsEnabled = A.teardrops === true;
  const teardrops = [];
  const teardropSources = new Map();
  const teardropSkipped = [];
  const teardropTargets = { lines: [], pads: [], vias: [] };
  if (teardropsEnabled) {
    const requestedAngle = num(A.teardropAngleDeg, 45);
    const taperAngle = Math.max(1, Math.min(45, requestedAngle));
    if (requestedAngle > 45) W.push('[teardrop] 请求锥角 ' + requestedAngle + '° 超过上限，已按 45° 规划');
    const tdClearance = num(A.minClearanceMil, round(num(fabTraceMinMil, 4), 3));
    const targetPadSet = new Set(), targetViaSet = new Set();
    const viaCandidates = vias.concat(existingVias);
    const copperPolys = fills.map((f) => ({ net: f.net, layer: f.layer, points: f.points, source: 'fills[' + f.index + ']' }));

    // 读取已有实心填充/覆铜；仅异网铜皮用于泪滴溢出拦截。
    const readCopper = async (ns, label) => {
      if (!ns || typeof ns.getAll !== 'function') return;
      let items = [];
      try { items = (await ns.getAll()) || []; } catch (e) { W.push('[teardrop] 读取' + label + '失败，相关溢出检查为 UNMEASURED：' + msgOf(e)); return; }
      for (let i = 0; i < items.length; i += 1) {
        const obj = items[i];
        try {
          const net = String(obj.getState_Net && obj.getState_Net() || '');
          const layer = num(obj.getState_Layer && obj.getState_Layer(), 1);
          let pts = null;
          const raw = typeof obj.getState_Polygon === 'function' ? obj.getState_Polygon() : null;
          const rawPts = raw && (Array.isArray(raw.points) ? raw.points : (typeof raw.getPoints === 'function' ? raw.getPoints() : null));
          if (Array.isArray(rawPts) && rawPts.length >= 3) pts = rawPts.map((p) => pointOf(p));
          if (!pts && Array.isArray(raw) && raw.length >= 3) {
            if (String(raw[0]).toUpperCase() === 'R' && raw.length >= 5) {
              const x = Number(raw[1]), top = Number(raw[2]), w = Number(raw[3]), h = Number(raw[4]);
              if ([x, top, w, h].every(isFinite)) pts = [{ x, y: top - h }, { x: x + w, y: top - h }, { x: x + w, y: top }, { x, y: top }];
            } else {
              const nums = raw.filter((x) => typeof x === 'number');
              if (nums.length >= 6 && nums.length % 2 === 0) {
                pts = [];
                for (let k = 0; k < nums.length; k += 2) pts.push({ x: nums[k], y: nums[k + 1] });
              }
            }
          }
          if (!pts && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
            const id = obj.getState_PrimitiveId && obj.getState_PrimitiveId();
            const b = id ? await eda.pcb_Primitive.getPrimitivesBBox([id]).catch(() => null) : null;
            if (b) pts = [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }];
          }
          if (pts && pts.length >= 3 && pts.every((p) => isFinite(p.x) && isFinite(p.y))) copperPolys.push({ net, layer, points: pts, source: label + '[' + i + ']' });
        } catch (e) { W.push('[teardrop] ' + label + '[' + i + '] 几何不可读，相关溢出检查为 UNMEASURED：' + msgOf(e)); }
      }
    };
    await readCopper(eda.pcb_PrimitiveFill, 'PrimitiveFill');
    await readCopper(eda.pcb_PrimitivePour, 'PrimitivePour');

    const skipTeardrop = (td, sourcePad) => {
      for (const pd of allPads) {
        if (pd === sourcePad || (pd.layerIds.length && pd.layerIds.indexOf(td.layer) < 0)) continue;
        const gap = rectPolyDist(pd, td.points.map((p) => ({ x: p[0], y: p[1] })));
        const required = pd.net && pd.net !== td.net ? tdClearance : 0;
        if (gap <= 0.05 || gap < required - 0.05) return '密脚/其它焊盘 ' + pd.comp + '.' + pd.pad + ' 间距不足（gap=' + round(gap, 2) + 'mil）';
      }
      const pts = td.points.map((p) => ({ x: p[0], y: p[1] }));
      for (const cp of copperPolys) {
        if (!cp.net || cp.net === td.net || cp.layer !== td.layer) continue;
        const gap = polyPolyDist(pts, cp.points);
        if (gap <= 0.05 || gap < tdClearance - 0.05) return '泪滴溢出到异网铜皮 ' + cp.source + '（gap=' + round(gap, 2) + 'mil）';
      }
      for (const nk of activeKeepouts) {
        if (!routeDrc.keepoutAppliesTo(nk, 'fill', td.layer)) continue;
        const kPts = nk.points.map((p) => ({ x: p[0], y: p[1] }));
        const hit = pts.some((p) => routeDrc.pointInPolygon(p.x, p.y, nk.points)) || polyPolyDist(pts, kPts) <= 0.05;
        if (hit) return '泪滴落入禁止填充/禁铺铜区域 ' + nk.id;
      }
      return null;
    };
    const addTeardrop = (kind, r, endpoint, adjacent, node, sourcePad) => {
      const dx = adjacent.x - endpoint.x, dy = adjacent.y - endpoint.y;
      const segLen = Math.hypot(dx, dy);
      if (segLen < 0.01) return;
      const ux = dx / segLen, uy = dy / segLen, px = -uy, py = ux;
      let baseWidth = r.widthMil;
      if (kind === 'via-track') baseWidth = Math.max(baseWidth, node.diameterMil || 20);
      else baseWidth = Math.max(baseWidth, Math.abs(px) * node.w + Math.abs(py) * node.h);
      const angleNeed = baseWidth > r.widthMil
        ? (baseWidth - r.widthMil) / (2 * Math.tan((taperAngle * Math.PI / 180) / 2))
        : 0;
      const requestedLength = num(A.teardropLengthMil, 0);
      const length = Math.max(12, 2 * r.widthMil, angleNeed, requestedLength);
      if (length > segLen + 0.05) {
        teardropSkipped.push({ type: kind, net: r.net, layer: r.layer, routeIndex: r.index, viaIndex: kind === 'via-track' ? (node.index != null ? node.index : null) : undefined, reason: '首末段长度 ' + round(segLen, 2) + 'mil 小于泪滴长度 ' + round(length, 2) + 'mil' });
        W.push('[teardrop] route[' + r.index + '] ' + kind + ' 跳过：首末段过短');
        return;
      }
      const halfBase = baseWidth / 2, halfTrack = r.widthMil / 2;
      const tip = { x: endpoint.x + ux * length, y: endpoint.y + uy * length };
      const points = [
        [round(endpoint.x + px * halfBase, 3), round(endpoint.y + py * halfBase, 3)],
        [round(endpoint.x - px * halfBase, 3), round(endpoint.y - py * halfBase, 3)],
        [round(tip.x - px * halfTrack, 3), round(tip.y - py * halfTrack, 3)],
        [round(tip.x + px * halfTrack, 3), round(tip.y + py * halfTrack, 3)],
      ];
      const actualAngle = round(2 * Math.atan((baseWidth - r.widthMil) / (2 * length)) * 180 / Math.PI, 3);
      const td = { type: kind, net: r.net, layer: r.layer, routeIndex: r.index, points, lengthMil: round(length, 3), angleDeg: actualAngle, primitiveId: null, dryRun };
      if (kind === 'via-track') td.viaIndex = node.index != null ? node.index : null;
      const reason = skipTeardrop(td, sourcePad);
      if (reason) {
        teardropSkipped.push({ type: kind, net: r.net, layer: r.layer, routeIndex: r.index, viaIndex: td.viaIndex, reason });
        W.push('[teardrop] route[' + r.index + '] ' + kind + ' 跳过：' + reason);
        return;
      }
      teardropSources.set(td, polygonSource(points.map((p) => ({ x: p[0], y: p[1] }))));
      teardrops.push(td);
    };

    for (const r of routes) {
      const ends = [
        { pt: r.points[0], next: r.points[1] },
        { pt: r.points[r.points.length - 1], next: r.points[r.points.length - 2] },
      ];
      for (const end of ends) {
        const pd = allPads.filter((p) => p.net === r.net && (!p.layerIds.length || p.layerIds.indexOf(r.layer) >= 0) && end.pt.x >= p.minX - 1.5 && end.pt.x <= p.maxX + 1.5 && end.pt.y >= p.minY - 1.5 && end.pt.y <= p.maxY + 1.5)
          .sort((a, b) => Math.hypot(end.pt.x - a.x, end.pt.y - a.y) - Math.hypot(end.pt.x - b.x, end.pt.y - b.y))[0];
        if (pd) {
          if (!targetPadSet.has(pd)) { targetPadSet.add(pd); teardropTargets.pads.push(pd); }
          addTeardrop('pad-track', r, end.pt, end.next, pd, pd);
        }
        const via = viaCandidates.filter((v) => v.net === r.net && Math.hypot(end.pt.x - v.x, end.pt.y - v.y) <= 0.75)
          .sort((a, b) => Math.hypot(end.pt.x - a.x, end.pt.y - a.y) - Math.hypot(end.pt.x - b.x, end.pt.y - b.y))[0];
        if (via) {
          if (!targetViaSet.has(via)) { targetViaSet.add(via); teardropTargets.vias.push(via); }
          addTeardrop('via-track', r, end.pt, end.next, via, null);
        }
      }
    }
    teardropTargets.lines = batchSegs.map((s) => Object.assign({}, s));
  }

  // ---------- v5.3 P0-1：异网间距与短路硬校验（线-线 / 线-焊盘 / 线-过孔 / 过孔-铜 / 孔-孔 / 禁布区） ----------
  const checkClearance = A.checkClearance !== false;
  const fabMinClrMil = num(A.minClearanceMil, round(num(fabTraceMinMil, 4), 3));
  function evaluateClearance(projectMatrix) {
    const projectMode = !!(projectMatrix && projectMatrix.aligned);
    const minClrMil = fabMinClrMil;
    const pairLimit = (a, b) => {
      if (!projectMode) return fabMinClrMil;
      const required = routeDrc.requiredClearance(projectMatrix, a, b);
      return Math.max(num(A.minClearanceMil, 0), num(required, fabMinClrMil));
    };
    const holeToHoleMil = rules.holeToHoleFloorMil;
    const clearanceViolations = [];
    const clrByType = {};
    let shortCount = 0, clearanceCount = 0;
    const pushClr = (kind, subType, netA, netB, gapMil, limitMil, extra) => {
      const key = kind + ':' + subType;
      clrByType[key] = (clrByType[key] || 0) + 1;
      if (kind === 'short') shortCount += 1; else clearanceCount += 1;
      if (clearanceViolations.length < 50) {
        clearanceViolations.push(Object.assign({
          kind, subType, nets: [netA, netB], gapMil: round(gapMil, 2), minRequiredMil: round(limitMil, 2),
        }, extra || {}));
      }
    };
    if (checkClearance) {
    const EPS = 0.05;
    // 1) 候选走线 × 已有走线 / 同批异网走线（同层）
    for (let i = 0; i < batchSegs.length; i += 1) {
      const a = batchSegs[i];
      const aMinX = Math.min(a.x1, a.x2), aMaxX = Math.max(a.x1, a.x2);
      const aMinY = Math.min(a.y1, a.y2), aMaxY = Math.max(a.y1, a.y2);
      // vs existingSegs
      for (let j = 0; j < existingSegs.length; j += 1) {
        const b = existingSegs[j];
        if (!b.net || b.net === a.net || b.layer !== a.layer) continue;
        const minClrMil = pairLimit('track', 'track');
        const padR = (a.width + b.width) / 2 + minClrMil;
        if (Math.max(b.x1, b.x2) + padR < aMinX || Math.min(b.x1, b.x2) - padR > aMaxX ||
            Math.max(b.y1, b.y2) + padR < aMinY || Math.min(b.y1, b.y2) - padR > aMaxY) continue;
        const gap = segSegDist(a, b) - (a.width + b.width) / 2;
        if (gap <= EPS || gap < minClrMil - EPS) {
          const midA = { x: (a.x1 + a.x2) / 2, y: (a.y1 + a.y2) / 2 };
          const npB = nearestPointOnSeg(midA.x, midA.y, b);
          const fix = buildNudgeFix(midA, npB, minClrMil - gap + 1, gap <= EPS, copperCount > 1, a.routeIndex, null);
          pushClr(gap <= EPS ? 'short' : 'clearance', 'trace-trace', a.net, b.net, gap, minClrMil, { layer: a.layer, routeIndex: a.routeIndex, target: 'existing', suggestedFix: fix });
        }
      }
      // vs other batchSegs
      for (let j = i + 1; j < batchSegs.length; j += 1) {
        const b = batchSegs[j];
        if (b.net === a.net || b.layer !== a.layer) continue;
        const minClrMil = pairLimit('track', 'track');
        const padR = (a.width + b.width) / 2 + minClrMil;
        if (Math.max(b.x1, b.x2) + padR < aMinX || Math.min(b.x1, b.x2) - padR > aMaxX ||
            Math.max(b.y1, b.y2) + padR < aMinY || Math.min(b.y1, b.y2) - padR > aMaxY) continue;
        const gap = segSegDist(a, b) - (a.width + b.width) / 2;
        if (gap <= EPS || gap < minClrMil - EPS) {
          const midA = { x: (a.x1 + a.x2) / 2, y: (a.y1 + a.y2) / 2 };
          const npB = nearestPointOnSeg(midA.x, midA.y, b);
          const fix = buildNudgeFix(midA, npB, minClrMil - gap + 1, gap <= EPS, copperCount > 1, a.routeIndex, null);
          pushClr(gap <= EPS ? 'short' : 'clearance', 'trace-trace', a.net, b.net, gap, minClrMil, { layer: a.layer, routeIndex: a.routeIndex, otherRouteIndex: b.routeIndex, target: 'batch', suggestedFix: fix });
        }
      }
      // vs allPads（异网同层焊盘）
      for (let j = 0; j < allPads.length; j += 1) {
        const pd = allPads[j];
        if (pd.net === a.net) continue;
        if (pd.layerIds.length && pd.layerIds.indexOf(a.layer) < 0) continue;
        const minClrMil = pairLimit('track', pd.kind || 'pad');
        const segPadR = a.width / 2 + minClrMil;
        if (pd.maxX + segPadR < aMinX || pd.minX - segPadR > aMaxX || pd.maxY + segPadR < aMinY || pd.minY - segPadR > aMaxY) continue;
        const gap = segRectDist(a, pd) - a.width / 2;
        if (gap <= EPS || gap < minClrMil - EPS) {
          const npA = nearestPointOnSeg(pd.x, pd.y, a);
          const fix = buildNudgeFix(npA, { x: pd.x, y: pd.y }, minClrMil - gap + 1, gap <= EPS, copperCount > 1, a.routeIndex, null);
          pushClr(gap <= EPS ? 'short' : 'clearance', 'trace-pad', a.net, pd.net || '(no-net)', gap, minClrMil, { layer: a.layer, routeIndex: a.routeIndex, pad: pd.comp + '.' + pd.pad, suggestedFix: fix });
        }
      }
      // vs existingVias（异网过孔，通孔/缝合孔贯穿所有层）
      for (let j = 0; j < existingVias.length; j += 1) {
        const v = existingVias[j];
        if (!v.net || v.net === a.net) continue;
        if (v.type !== 0 && v.type !== 2) continue;
        const minClrMil = pairLimit('track', 'via');
        const vr = v.diameterMil / 2 + a.width / 2 + minClrMil;
        if (v.x + vr < aMinX || v.x - vr > aMaxX || v.y + vr < aMinY || v.y - vr > aMaxY) continue;
        const gap = pointSegDist(v.x, v.y, a.x1, a.y1, a.x2, a.y2) - (v.diameterMil + a.width) / 2;
        if (gap <= EPS || gap < minClrMil - EPS) {
          const npA = nearestPointOnSeg(v.x, v.y, a);
          const fix = buildNudgeFix(npA, { x: v.x, y: v.y }, minClrMil - gap + 1, gap <= EPS, copperCount > 1, a.routeIndex, null);
          pushClr(gap <= EPS ? 'short' : 'clearance', 'trace-via', a.net, v.net, gap, minClrMil, { layer: a.layer, routeIndex: a.routeIndex, point: { x: v.x, y: v.y }, target: 'existing', suggestedFix: fix });
        }
      }
      // v5.9 阶段 3：vs activeKeepouts（统一多边形禁布区校验）
      if (activeKeepouts.length) {
        const koClr = A.keepoutClearanceMil != null ? num(A.keepoutClearanceMil, minClrMil) : minClrMil;
        for (const kh of routeDrc.checkSegmentKeepouts(a, activeKeepouts, koClr)) {
          pushClr(kh.intrusion ? 'short' : 'clearance', 'trace-keepout', a.net, kh.keepoutId || 'KEEPOUT', kh.gapMil, kh.requiredMil, { layer: a.layer, routeIndex: a.routeIndex, keepoutId: kh.keepoutId });
        }
      }
    }
    // 2) 候选过孔 × 异网焊盘 / 异网走线（已有+同批） / 异网过孔（已有+同批，含孔距）
    for (let i = 0; i < vias.length; i += 1) {
      const v = vias[i];
      const vr = v.diameterMil / 2;
      for (let j = 0; j < allPads.length; j += 1) {
        const pd = allPads[j];
        if (pd.net === v.net) continue;
        const minClrMil = pairLimit('via', pd.kind || 'pad');
        const rLim = vr + minClrMil;
        if (pd.maxX + rLim < v.x || pd.minX - rLim > v.x || pd.maxY + rLim < v.y || pd.minY - rLim > v.y) continue;
        const gap = pointRectDist(v.x, v.y, pd) - vr;
        if (gap <= EPS || gap < minClrMil - EPS) {
          const fix = buildNudgeFix({ x: v.x, y: v.y }, { x: pd.x, y: pd.y }, minClrMil - gap + 1, gap <= EPS, false, null, v.index);
          pushClr(gap <= EPS ? 'short' : 'clearance', 'via-pad', v.net, pd.net || '(no-net)', gap, minClrMil, { viaIndex: v.index, pad: pd.comp + '.' + pd.pad, point: { x: v.x, y: v.y }, suggestedFix: fix });
        }
      }
      for (const s of allSegs) {
        if (!s.net || s.net === v.net) continue;
        const minClrMil = pairLimit('via', 'track');
        const rLim = vr + s.width / 2 + minClrMil;
        if (Math.max(s.x1, s.x2) + rLim < v.x || Math.min(s.x1, s.x2) - rLim > v.x ||
            Math.max(s.y1, s.y2) + rLim < v.y || Math.min(s.y1, s.y2) - rLim > v.y) continue;
        const gap = pointSegDist(v.x, v.y, s.x1, s.y1, s.x2, s.y2) - vr - s.width / 2;
        if (gap <= EPS || gap < minClrMil - EPS) {
          const npS = nearestPointOnSeg(v.x, v.y, s);
          const fix = buildNudgeFix({ x: v.x, y: v.y }, npS, minClrMil - gap + 1, gap <= EPS, false, null, v.index);
          pushClr(gap <= EPS ? 'short' : 'clearance', 'via-trace', v.net, s.net, gap, minClrMil, { viaIndex: v.index, layer: s.layer, point: { x: v.x, y: v.y }, target: s.source, suggestedFix: fix });
        }
      }
      const checkOtherVia = (o, target) => {
        if (!o.net || o.net === v.net) return;
        const minClrMil = pairLimit('via', 'via');
        const dist = Math.hypot(v.x - o.x, v.y - o.y);
        const copperGap = dist - vr - o.diameterMil / 2;
        const holeGap = dist - v.holeMil / 2 - o.holeMil / 2;
        if (copperGap <= EPS || copperGap < minClrMil - EPS) {
          const fix = buildNudgeFix({ x: v.x, y: v.y }, { x: o.x, y: o.y }, minClrMil - copperGap + 1, copperGap <= EPS, false, null, v.index);
          pushClr(copperGap <= EPS ? 'short' : 'clearance', 'via-via', v.net, o.net, copperGap, minClrMil, { viaIndex: v.index, point: { x: v.x, y: v.y }, target, suggestedFix: fix });
        }
        if (holeGap < holeToHoleMil - EPS) {
          const fix = buildNudgeFix({ x: v.x, y: v.y }, { x: o.x, y: o.y }, holeToHoleMil - holeGap + 1, false, false, null, v.index);
          pushClr('clearance', 'hole-to-hole', v.net, o.net, holeGap, holeToHoleMil, { viaIndex: v.index, point: { x: v.x, y: v.y }, target, suggestedFix: fix });
        }
      };
      for (let j = 0; j < existingVias.length; j += 1) checkOtherVia(existingVias[j], 'existing');
      for (let j = i + 1; j < vias.length; j += 1) checkOtherVia(vias[j], 'batch');
      if (activeKeepouts.length) {
        const koClr = A.keepoutClearanceMil != null ? num(A.keepoutClearanceMil, minClrMil) : minClrMil;
        for (const kh of routeDrc.checkViaKeepouts(v, activeKeepouts, koClr)) {
          pushClr(kh.intrusion ? 'short' : 'clearance', 'via-keepout', v.net, kh.keepoutId || 'KEEPOUT', kh.gapMil, kh.requiredMil, { viaIndex: v.index, point: { x: v.x, y: v.y }, keepoutId: kh.keepoutId });
        }
      }
    }
    // 3) v5.5 #7a：候选实心铜皮 fills[] × 异网焊盘 / 异网走线 / 异网过孔
    for (let i = 0; i < fills.length; i += 1) {
      const f = fills[i];
      for (let j = 0; j < allPads.length; j += 1) {
        const pd = allPads[j];
        if (pd.net === f.net) continue;
        if (pd.layerIds.length && pd.layerIds.indexOf(f.layer) < 0) continue;
        const minClrMil = pairLimit('track', pd.kind || 'pad');
        if (pd.maxX + minClrMil < f.rect.minX || pd.minX - minClrMil > f.rect.maxX || pd.maxY + minClrMil < f.rect.minY || pd.minY - minClrMil > f.rect.maxY) continue;
        const gap = f.isRect
          ? Math.hypot(Math.max(0, Math.max(pd.minX - f.rect.maxX, f.rect.minX - pd.maxX)), Math.max(0, Math.max(pd.minY - f.rect.maxY, f.rect.minY - pd.maxY)))
          : rectPolyDist(pd, f.points);
        if (gap <= EPS || gap < minClrMil - EPS) {
          pushClr(gap <= EPS ? 'short' : 'clearance', 'fill-pad', f.net, pd.net || '(no-net)', gap, minClrMil, { layer: f.layer, fillIndex: f.index, pad: pd.comp + '.' + pd.pad });
        }
      }
      for (const s of allSegs) {
        if (!s.net || s.net === f.net || s.layer !== f.layer) continue;
        const minClrMil = pairLimit('track', 'track');
        const rLim = s.width / 2 + minClrMil;
        if (Math.max(s.x1, s.x2) + rLim < f.rect.minX || Math.min(s.x1, s.x2) - rLim > f.rect.maxX ||
            Math.max(s.y1, s.y2) + rLim < f.rect.minY || Math.min(s.y1, s.y2) - rLim > f.rect.maxY) continue;
        const gap = (f.isRect ? segRectDist(s, f.rect) : segPolyDist(s, f.points)) - s.width / 2;
        if (gap <= EPS || gap < minClrMil - EPS) {
          pushClr(gap <= EPS ? 'short' : 'clearance', 'fill-trace', f.net, s.net, gap, minClrMil, { layer: f.layer, fillIndex: f.index, target: s.source });
        }
      }
      for (const v of existingVias.concat(vias)) {
        if (!v.net || v.net === f.net) continue;
        const minClrMil = pairLimit('track', 'via');
        const vr = v.diameterMil / 2;
        const rLim = vr + minClrMil;
        if (v.x + rLim < f.rect.minX || v.x - rLim > f.rect.maxX || v.y + rLim < f.rect.minY || v.y - rLim > f.rect.maxY) continue;
        const gap = (f.isRect ? pointRectDist(v.x, v.y, f.rect) : pointPolyDist(v.x, v.y, f.points)) - vr;
        if (gap <= EPS || gap < minClrMil - EPS) {
          pushClr(gap <= EPS ? 'short' : 'clearance', 'fill-via', f.net, v.net, gap, minClrMil, { layer: f.layer, fillIndex: f.index, point: { x: v.x, y: v.y } });
        }
      }
    }
  }
    const totalClrViolations = shortCount + clearanceCount;
    return {
      enabled: checkClearance,
      passed: totalClrViolations === 0,
      status: totalClrViolations === 0 ? 'PASS' : 'FAIL',
      mode: projectMode ? 'project-safe-spacing-matrix' : 'fab-floor',
      aligned: projectMode,
      minClearanceMil: minClrMil,
      safeSpacingMatrix: projectMode ? projectMatrix.values : null,
      holeToHoleFloorMil: holeToHoleMil,
      totalViolations: totalClrViolations,
      shortCount,
      clearanceCount,
      byType: clrByType,
      violations: clearanceViolations,
    };
  }
  const safeSpacing = projectFloors.safeSpacing || routeDrc.parseSafeSpacingMatrix(null);
  const clearance = evaluateClearance(null);
  const engineeringClearance = safeSpacing.aligned ? evaluateClearance(safeSpacing) : {
    enabled: checkClearance, passed: null, status: 'UNMEASURED', mode: 'project-safe-spacing-matrix', aligned: false,
    minClearanceMil: null, safeSpacingMatrix: null, holeToHoleFloorMil: rules.holeToHoleFloorMil,
    totalViolations: null, shortCount: null, clearanceCount: null, byType: {}, violations: [],
    reason: safeSpacing.reason || '口径未对齐', missingPairs: safeSpacing.missingPairs || [],
  };
  const drcAlignment = {
    aligned: safeSpacing.aligned === true,
    status: safeSpacing.aligned ? 'ALIGNED' : 'UNALIGNED',
    source: safeSpacing.source || 'project-drc',
    reason: safeSpacing.aligned ? null : (safeSpacing.reason || '口径未对齐'),
    missingPairs: safeSpacing.missingPairs || [],
    matrix: safeSpacing.aligned ? safeSpacing.values : null,
  };
  const dryRunGate = {
    passed: !!(checkClearance && safeSpacing.aligned && clearance.passed && engineeringClearance.passed),
    status: !checkClearance || !safeSpacing.aligned ? 'UNMEASURED' : (clearance.passed && engineeringClearance.passed ? 'PASS' : 'FAIL'),
    reason: !checkClearance ? '间距检查被禁用，口径未对齐' : (!safeSpacing.aligned ? (safeSpacing.reason || '口径未对齐') : null),
    fabFloorPassed: clearance.passed,
    projectRulesPassed: engineeringClearance.passed,
    officialDrcPassed: null,
  };
  if (checkClearance && clearance.totalViolations > 0 && A.allowClearanceViolation !== true) {
    return fail('CLEARANCE_VIOLATION',
      '异网间距/短路 fab floor 预检未通过（短路 ' + clearance.shortCount + ' 处，间距违规 ' + clearance.clearanceCount + ' 处，最小要求 ' + fabMinClrMil + 'mil），已拒绝' + (dryRun ? '通过 dryRun' : '落线') + '；请按 data.clearance.violations 修正路径后重试',
      await snapshot(),
      { dryRun, clearance, engineeringClearance, drcAlignment, dryRunGate, quality, rules, geometry: { routes: routes.map((r) => ({ index: r.index, net: r.net, layer: r.layer, widthMil: r.widthMil, points: r.points })), vias } });
  }
  if (checkClearance && safeSpacing.aligned && engineeringClearance.totalViolations > 0 && A.allowClearanceViolation !== true) {
    return fail('PROJECT_CLEARANCE_VIOLATION',
      '工程 Safe Spacing 矩阵预检未通过（短路 ' + engineeringClearance.shortCount + ' 处，间距违规 ' + engineeringClearance.clearanceCount + ' 处），已拒绝' + (dryRun ? '通过 dryRun' : '落线') + '；fab floor 通过不代表项目规则通过，请按 data.engineeringClearance.violations 修正',
      await snapshot(),
      { dryRun, clearance, engineeringClearance, drcAlignment, dryRunGate, quality, rules, geometry: { routes: routes.map((r) => ({ index: r.index, net: r.net, layer: r.layer, widthMil: r.widthMil, points: r.points })), vias } });
  }
  if (sameNetLoopErrors.length > 0 && A.allowSameNetLoop !== true) {
    return fail('SAME_NET_LOOP_VIOLATION',
      '检出 ' + sameNetLoopErrors.length + ' 处同网冗余闭合环路/重叠线段（如平行双路径/平行四边形），已拒绝' + (dryRun ? '通过 dryRun' : '落线') + '；请按 data.sameNetLoops 删除多余分支（如确需电源环路请显式传 allowSameNetLoop:true）',
      await snapshot(),
      { dryRun, sameNetLoops: sameNetLoopErrors, clearance, engineeringClearance, drcAlignment, dryRunGate, quality, rules });
  }
  if (A.strictQuality === true && qualityIssues.length > 0) {
    return fail('ROUTE_QUALITY_REJECTED', 'strictQuality=true 下检出 ' + qualityIssues.length + ' 项布线美学/高速回流缺陷（' + Object.keys(qualityByCat).join(',') + '），已拒绝落线，请先按 data.quality.issues 修正路径', await snapshot(), { clearance, engineeringClearance, drcAlignment, dryRunGate, quality, rules });
  }

  const summary = {
    manualOnly: true, autoLayoutUsed: false, autoRoutingUsed: false,
    incremental: onlyMissing,
    routes: routes.length, segments: totalSegments, lengthMil: round(totalLength, 3), vias: vias.length, fills: fills.length, autoThermalVias,
    affectedNets: Array.from(affected),
    skippedAlreadyRouted: { routes: skippedRoutesCount, vias: skippedViasCount, duplicateSegments: skippedDupSegs, duplicateVias: skippedDupVias, nets: Array.from(skippedAlreadyRoutedNets) },
    before: { totalRatlines: before.rawTotal, totalLength: before.length, realRatlines: before.total, zeroLengthGhosts: before.ghostCount, needsReopen: before.needsReopen },
  };
  const netClassOverrides = Array.from(affected).map((net) => {
    const info = classifyNetDetailed(net, A.netClass, A.profile && A.profile.netClass);
    return info.classOverride ? { net, class: info.class, classSource: info.classSource, classOverride: info.classOverride } : null;
  }).filter(Boolean);
  if (netClassOverrides.length) summary.netClassOverrides = netClassOverrides;
  const normalized = {
    routes: routes.map((r) => ({ index: r.index, net: r.net, layer: r.layer, widthMil: r.widthMil, baseWidthMil: r.baseWidthMil, lengthMil: r.lengthMil, points: r.points })),
    vias: vias.map((v) => ({ index: v.index, net: v.net, x: v.x, y: v.y, holeMil: v.holeMil, diameterMil: v.diameterMil, thermal: !!v.thermal })),
    fills: fills.map((f) => ({ index: f.index, net: f.net, layer: f.layer, isRect: f.isRect, rect: f.rect, fillMode: f.fillMode, lineWidthMil: f.lineWidthMil })),
  };
  const teardropResult = teardropsEnabled ? { teardrops, teardropSkipped, routeContext: teardropTargets } : {};
  if (dryRun) {
    const dryMessage = dryRunGate.passed
      ? '手工走线/实心铜皮 fab floor 与工程 Safe Spacing 两档校验通过（dryRun，未写回；仍不等于官方 DRC 或可投板）：'
      : '手工走线/实心铜皮 dryRun 已执行但未通过门禁（' + (dryRunGate.reason || '存在间距违规') + '；未写回）：';
    return ok(await snapshot(), Object.assign({ pcb: { board: board.name, uuid: pcbUuid }, dryRun: true, applied: Object.assign({ lines: 0, vias: 0, fills: 0 }, teardropsEnabled ? { teardrops: 0 } : {}), cleared: { enabled: clearExisting, nets: Array.from(clearNetSet), wouldDeleteLines: clearLineIds.length, wouldDeleteVias: clearViaIds.length, lines: 0, vias: 0 }, saved: false, rules: rules, clearance, engineeringClearance, drcAlignment, dryRunGate, quality, geometry: normalized }, teardropResult, summary),
      dryMessage + routes.length + ' 条路径 / ' + totalSegments + ' 段 / ' + vias.length + ' 个过孔 / ' + fills.length + ' 块实心铜皮' + (clearExisting ? '（将先清理 ' + clearLineIds.length + ' 段/' + clearViaIds.length + ' 孔）' : '') + (quality.totalIssues ? '（注意：有 ' + quality.totalIssues + ' 项美学/SI 建议待优化）' : '') + (dryRunGate.passed ? '；请确认后再以 confirmed:true, dryRun:false 落线' : '；不得把本次结果当作 dryRun 通过或投板依据'));
  }

  // v5.8 8.5 返工：DRC Safe Spacing 矩阵 UNALIGNED 时 apply 须显式确认。
  // confirmed:true 只是一般落线确认，不等于接受未对齐口径；未传 confirmUnalignedDrc:true
  // 时拒绝落盘且外层 ok=false，不许静默落盘后报 ok:true。真实矩阵形状仍 UNMEASURED。
  if (!safeSpacing.aligned && A.confirmUnalignedDrc !== true) {
    return fail('DRC_UNALIGNED_CONFIRMATION_REQUIRED',
      '项目 DRC Safe Spacing 矩阵口径未对齐（UNALIGNED：' + (safeSpacing.reason || '矩阵不完整') + '），已拒绝落线且零写入。先跑 dryRun:true 看 drcAlignment；确认接受 fab floor 口径落线时显式传 confirmUnalignedDrc:true（仍不等于官方 DRC 通过）',
      await snapshot(),
      { dryRun: false, applied: { lines: 0, vias: 0, fills: 0 }, clearance, engineeringClearance, drcAlignment, dryRunGate, quality, rules, geometry: normalized, writePerformed: false });
  }

  // ---------- 落线/实心铜皮：只调用显式图元创建 API，绝不调用自动布线 ----------
  const viaType = num(A.viaType, 0);
  let groupId = null, saved = null;
  let createdLines = 0, createdArcs = 0, createdVias = 0, createdFills = 0, createdTeardrops = 0, deletedLines = 0, deletedVias = 0;
  const lineIds = [], arcIds = [], viaIds = [], fillIds = [], lineOwners = [], viaOwners = [];
  // v6.0 僵尸命令组硬守卫：beginCommandGroup 若报 CONFLICT（已有未提交命令组），立即零写入拦截，绝不吞警告继续画！
  if (cmdGuard && typeof cmdGuard.beginGuardedCommandGroup === 'function') {
    const cg = await cmdGuard.beginGuardedCommandGroup(eda, 'pcb_route_manual', { warnings: W, recoverCommandGroup: A.recoverCommandGroup });
    if (!cg.ok) {
      return fail(cg.code || 'COMMAND_GROUP_CONFLICT', cg.message, await snapshot(), {
        dryRun: false, writePerformed: false, leakedGroupId: cg.leakedGroupId || null,
        applied: { lines: 0, arcs: 0, vias: 0, fills: 0 },
        outcome: 'failure', retryAllowed: false, nextAction: 'COMMIT_OR_ROLLBACK_COMMAND_GROUP',
      });
    }
    groupId = cg.groupId;
  } else {
    try { const g = await eda.pcb_Document.beginCommandGroup('pcb_route_manual'); groupId = (typeof g === 'string' ? g : (g && g.groupId)) || null; } catch (e) { W.push('beginCommandGroup 失败（继续逐段创建，失败可能不能整体回滚）：' + msgOf(e)); }
  }
  try {
    if (clearExisting && clearLineIds.length && eda.pcb_PrimitiveLine && typeof eda.pcb_PrimitiveLine.delete === 'function') {
      await eda.pcb_PrimitiveLine.delete(clearLineIds);
      deletedLines = clearLineIds.length;
    }
    if (clearExisting && clearViaIds.length && eda.pcb_PrimitiveVia && typeof eda.pcb_PrimitiveVia.delete === 'function') {
      await eda.pcb_PrimitiveVia.delete(clearViaIds);
      deletedVias = clearViaIds.length;
    }
    const canCreateArc = !!(eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.create === 'function');
    for (const r of routes) {
      if (Array.isArray(r.primitives) && r.primitives.length && !Array.isArray(r._emitSegs)) {
        if (canCreateArc) {
          let routeSegmentIndex = 0;
          for (const pr of r.primitives) {
            if (!pr) continue;
            if (pr.type === 'line') {
              const created = await eda.pcb_PrimitiveLine.create(r.net, r.layer, pr.from[0], pr.from[1], pr.to[0], pr.to[1], r.widthMil);
              if (!created) throw new Error('pcb_PrimitiveLine.create 返回空（net=' + r.net + ', layer=' + r.layer + '）');
              createdLines += 1;
              const primitiveId = created.getState_PrimitiveId ? created.getState_PrimitiveId() : null;
              if (lineIds.length < 2000) lineIds.push(primitiveId);
              lineOwners.push({ primitiveId, routeIndex: r.index, segmentIndex: routeSegmentIndex, net: r.net, layer: r.layer, widthMil: r.widthMil, x1: pr.from[0], y1: pr.from[1], x2: pr.to[0], y2: pr.to[1] });
              routeSegmentIndex += 1;
            } else if (pr.type === 'arc') {
              const created = await eda.pcb_PrimitiveArc.create(r.net, r.layer, pr.start[0], pr.start[1], pr.end[0], pr.end[1], pr.arcAngleDeg, r.widthMil);
              if (!created) throw new Error('pcb_PrimitiveArc.create 返回空（net=' + r.net + ', layer=' + r.layer + '）');
              createdArcs += 1;
              const primitiveId = created.getState_PrimitiveId ? created.getState_PrimitiveId() : null;
              if (arcIds.length < 2000) arcIds.push(primitiveId);
              routeSegmentIndex += 1;
            }
          }
          continue;
        }
        W.push('routes[' + r.index + '] (' + r.net + ') 包含圆弧图元但客户端缺少 pcb_PrimitiveArc.create，已自动退回 45° 折线落盘');
      }
      const emitList = Array.isArray(r._emitSegs)
        ? r._emitSegs
        : r.points.slice(0, -1).map((a, k) => ({ x1: a.x, y1: a.y, x2: r.points[k + 1].x, y2: r.points[k + 1].y }));
      let routeSegmentIndex = 0;
      for (const seg of emitList) {
        const created = await eda.pcb_PrimitiveLine.create(r.net, r.layer, seg.x1, seg.y1, seg.x2, seg.y2, r.widthMil);
        if (!created) throw new Error('pcb_PrimitiveLine.create 返回空（net=' + r.net + ', layer=' + r.layer + '）');
        createdLines += 1;
        const primitiveId = created.getState_PrimitiveId ? created.getState_PrimitiveId() : null;
        if (lineIds.length < 2000) lineIds.push(primitiveId);
        lineOwners.push({ primitiveId, routeIndex: r.index, segmentIndex: routeSegmentIndex, net: r.net, layer: r.layer, widthMil: r.widthMil, x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2 });
        routeSegmentIndex += 1;
      }
    }
    for (const f of fills) {
      if (!eda.pcb_PrimitiveFill || typeof eda.pcb_PrimitiveFill.create !== 'function' || !eda.pcb_MathPolygon || typeof eda.pcb_MathPolygon.createPolygon !== 'function') {
        throw new Error('当前客户端缺少 pcb_PrimitiveFill.create 或 pcb_MathPolygon.createPolygon，无法创建实心铜皮（net=' + f.net + '）');
      }
      const poly = eda.pcb_MathPolygon.createPolygon(f.source);
      if (!poly) throw new Error('pcb_MathPolygon.createPolygon 返回空（net=' + f.net + '）');
      const created = await eda.pcb_PrimitiveFill.create(f.layer, poly, f.net, f.fillMode, f.lineWidthMil, false);
      if (!created) throw new Error('pcb_PrimitiveFill.create 返回空（net=' + f.net + ', layer=' + f.layer + '）');
      createdFills += 1;
      if (fillIds.length < 500) fillIds.push(created.getState_PrimitiveId ? created.getState_PrimitiveId() : null);
    }
    for (const v of vias) {
      const created = await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, v.holeMil, v.diameterMil, viaType, null, null, false);
        if (!created) throw new Error('pcb_PrimitiveVia.create 返回空（net=' + v.net + '）');
        createdVias += 1;
        const primitiveId = created.getState_PrimitiveId ? created.getState_PrimitiveId() : null;
        if (viaIds.length < 1000) viaIds.push(primitiveId);
        viaOwners.push({ primitiveId, viaIndex: v.index, net: v.net, x: v.x, y: v.y, holeMil: v.holeMil, diameterMil: v.diameterMil });
    }
    if (teardropsEnabled && teardrops.length) {
      if (!eda.pcb_PrimitiveFill || typeof eda.pcb_PrimitiveFill.create !== 'function' || typeof eda.pcb_PrimitiveFill.getAll !== 'function' || !eda.pcb_MathPolygon || typeof eda.pcb_MathPolygon.createPolygon !== 'function') {
        throw new Error('当前客户端缺少 MathPolygon/PrimitiveFill.create/getAll，无法创建并回读泪滴');
      }
      const pendingIds = [];
      for (const td of teardrops) {
        const poly = eda.pcb_MathPolygon.createPolygon(teardropSources.get(td));
        if (!poly) throw new Error('泪滴 pcb_MathPolygon.createPolygon 返回空（route=' + td.routeIndex + '）');
        const created = await eda.pcb_PrimitiveFill.create(td.layer, poly, td.net, 0, 0, false);
        const primitiveId = created && created.getState_PrimitiveId ? created.getState_PrimitiveId() : null;
        if (!primitiveId) throw new Error('泪滴 pcb_PrimitiveFill.create 返回空或无 primitiveId（route=' + td.routeIndex + '）');
        pendingIds.push({ td, primitiveId });
      }
      const readback = (await eda.pcb_PrimitiveFill.getAll()) || [];
      const readbackIds = new Set(readback.map((f) => f && f.getState_PrimitiveId ? f.getState_PrimitiveId() : null).filter(Boolean));
      for (const item of pendingIds) {
        if (!readbackIds.has(item.primitiveId)) throw new Error('泪滴创建后回读不到 primitiveId=' + item.primitiveId);
        item.td.primitiveId = item.primitiveId;
        item.td.dryRun = false;
      }
      createdTeardrops = pendingIds.length;
    }
    if (groupId) {
      if (cmdGuard && typeof cmdGuard.commitGuardedCommandGroup === 'function') {
        const cm = await cmdGuard.commitGuardedCommandGroup(eda, groupId);
        if (!cm.ok) {
          const adjudicated = resolveMutationOutcome({ writeAttempted: true, readbackStatus: 'UNMEASURED' });
          return fail(cm.code || 'COMMAND_GROUP_COMMIT_FAILED', cm.message, await snapshot(), {
            createdLines, createdArcs, createdVias, createdFills, createdTeardrops, groupId,
            outcome: adjudicated.outcome, retryAllowed: false, nextAction: 'COMMIT_OR_ROLLBACK_COMMAND_GROUP',
          });
        }
      } else {
        try { await eda.pcb_Document.commitCommandGroup(groupId); } catch (e) { W.push('commitCommandGroup: ' + msgOf(e)); }
      }
    }
  } catch (e) {
    if (groupId) {
      if (cmdGuard && typeof cmdGuard.rollbackGuardedCommandGroup === 'function') {
        await cmdGuard.rollbackGuardedCommandGroup(eda, groupId, { warnings: W });
      } else {
        try { await eda.pcb_Document.rollbackCommandGroup(groupId); W.push('落线失败，已回滚命令组'); } catch (e2) { W.push('rollbackCommandGroup: ' + msgOf(e2)); }
      }
    }
    const adjudicated = resolveMutationOutcome({ writeAttempted: true, readbackStatus: 'UNMEASURED' });
    return fail('CREATE_FAILED', '创建手工走线/实心铜皮失败：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试，先只读回读已创建图元', await snapshot(), { createdLines, createdVias, createdFills, deletedLines, deletedVias, outcome: adjudicated.outcome, retryAllowed: adjudicated.retryAllowed, nextAction: adjudicated.nextAction });
  }
  // v5.9.2：嘉立创 EDA Pro v4.1.x 实机修复 — pcb_PrimitiveVia.create 后内存连通图延迟刷新会导致实时 DRC 报 0 长度飞线/假开路；
  // 原地调用 pcb_PrimitiveVia.modify(id, { x, y }) 触发实时连通刷新，当前窗口无需重开即可看到真实连通状态。
  let viasRefreshed = 0;
  if (A.refreshVias !== false && eda.pcb_PrimitiveVia && typeof eda.pcb_PrimitiveVia.modify === 'function') {
    const refreshTargets = [];
    if (A.refreshAllVias === true && typeof eda.pcb_PrimitiveVia.getAll === 'function') {
      const liveVias = (await eda.pcb_PrimitiveVia.getAll().catch(() => [])) || [];
      for (const lv of liveVias) {
        const vid = lv && lv.getState_PrimitiveId && lv.getState_PrimitiveId();
        const vx = num(lv && lv.getState_X && lv.getState_X(), NaN);
        const vy = num(lv && lv.getState_Y && lv.getState_Y(), NaN);
        if (vid && isFinite(vx) && isFinite(vy)) refreshTargets.push({ primitiveId: vid, x: vx, y: vy });
      }
    } else {
      for (const vo of viaOwners) {
        if (vo && vo.primitiveId && isFinite(vo.x) && isFinite(vo.y)) refreshTargets.push(vo);
      }
    }
    for (const rv of refreshTargets) {
      try {
        await eda.pcb_PrimitiveVia.modify(rv.primitiveId, { x: rv.x, y: rv.y });
        viasRefreshed += 1;
      } catch (e) { /* 忽略单个刷新异常，不阻断落盘 */ }
    }
  }
  if (A.save !== false) {
    try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
  }
  let after = null;
  try { await sleep(120); after = await readRatlines(); } catch (e) { W.push('回读飞线失败：' + msgOf(e)); }
  const remainingAffected = [];
  if (after && after.byNet) {
    for (const n of affected) {
      const cur = after.byNet.get(n);
      if (cur && cur.count) remainingAffected.push({ net: n, count: cur.count, length: round(cur.length, 3) });
    }
    remainingAffected.sort((a, b) => b.length - a.length);
  }
  let officialDrc = { requested: A.runDrcAfterApply === true, executed: false, status: 'UNMEASURED', pass: null, reason: A.runDrcAfterApply === true ? '官方 DRC 尚未返回' : '未请求 runDrcAfterApply' };
  if (A.runDrcAfterApply === true) {
    let drcResult = null;
    try {
      drcResult = await eda.pcb_Drc.checkDetailed({ includeGroups: true });
    } catch (e) {
      W.push('落线后官方 DRC checkDetailed 未完成：' + msgOf(e));
      if (codeOf(e) === 'INCOMPLETE_RESULT' || /INCOMPLETE_RESULT/.test(msgOf(e))) {
        try { drcResult = await eda.pcb_Drc.getDrcResult(); } catch (e2) { W.push('getDrcResult 也失败：' + msgOf(e2)); }
      }
      if (!drcResult) officialDrc = Object.assign(officialDrc, { executed: true, reason: '官方 DRC 执行失败：' + msgOf(e), error: msgOf(e) });
    }
    if (drcResult) {
      const mapped = routeDrc.mapDrcViolations(drcResult.violations || [], normalized, { lines: lineOwners, vias: viaOwners });
      officialDrc = routeDrc.summarizeOfficialDrc(drcResult, mapped);
      officialDrc.requested = true;
      officialDrc.executed = true;
    }
  }
  const releaseGate = {
    passed: !!(dryRunGate.passed && officialDrc.status === 'PASS'),
    status: officialDrc.status === 'FAIL' || dryRunGate.status === 'FAIL' ? 'FAIL' : (dryRunGate.passed && officialDrc.status === 'PASS' ? 'PASS' : 'UNMEASURED'),
    preflight: dryRunGate,
    officialDrcStatus: officialDrc.status,
    reason: officialDrc.status === 'PASS' ? (dryRunGate.passed ? null : dryRunGate.reason) : officialDrc.reason,
  };
  const ghostNote = after && after.ghostCount > 0
    ? '；原始飞线回读 ' + after.rawTotal + ' 条，其中零长度幽灵 ' + after.ghostCount + ' 条，非零长度 ' + after.total + ' 条；真实剩余需重开回读为准'
    : (after ? '；非零长度剩余飞线 ' + after.total + ' 条' : '；飞线回读失败，剩余 UNMEASURED');
  const adjudicated = resolveMutationOutcome({ writeAttempted: true, writeConfirmed: true, readbackStatus: (!after || (A.save !== false && saved !== true)) ? 'UNMEASURED' : 'PASS' });
  const mutationOutcome = adjudicated.outcome;
  return ok(await snapshot(), Object.assign({
    pcb: { board: board.name, uuid: pcbUuid }, dryRun: false, viaType,
    outcome: mutationOutcome, retryAllowed: adjudicated.retryAllowed, nextAction: adjudicated.nextAction,
    applied: Object.assign({ lines: createdLines, arcs: createdArcs, vias: createdVias, viasRefreshed, fills: createdFills, lineIds, arcIds, viaIds, fillIds, lineOwners, viaOwners }, teardropsEnabled ? { teardrops: createdTeardrops } : {}),
    cleared: { enabled: clearExisting, nets: Array.from(clearNetSet), lines: deletedLines, vias: deletedVias },
    saved,
    rules, clearance, engineeringClearance, drcAlignment, dryRunGate, officialDrc, releaseGate, quality, geometry: normalized,
    after: after ? { totalRatlines: after.rawTotal, totalLength: after.length, realRatlines: after.total, zeroLengthGhosts: after.ghostCount, needsReopen: after.needsReopen } : null,
    remaining: after ? { rats: after.rawTotal, realRats: after.total, zeroLengthGhosts: after.ghostCount, needsReopen: after.needsReopen, countBasis: after.needsReopen ? 'REOPEN_READBACK_REQUIRED' : 'NONZERO_READBACK', length: after.length, byNet: remainingAffected.slice(0, 50) } : null,
  }, teardropResult, summary), '手工走线已落线：' + createdLines + ' 段 / ' + createdVias + ' 个过孔 / ' + createdFills + ' 块实心铜皮' + (teardropsEnabled ? ' / ' + createdTeardrops + ' 个泪滴' : '') + ghostNote + '；官方 DRC=' + officialDrc.status + '，请接着跑 pcb_review' + (A.runDrcAfterApply === true ? '' : ' 与 run_drc'));
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
