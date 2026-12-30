// lceda-pro skill / pcb_stitch.js (v5.1)
// 自动化地孔缝合与高速伴随回流地孔（默认 viaType=0 THROUGH；可通过 args.viaType / profile.via.groundStitch.viaType 设为 2 SUTURE）：
//   0) gndPadVia：仅对单面 SMD GND 焊盘打就近下地逃逸孔（跳过已贯通顶底的 THT 多层焊盘！）；
//   1) returnVia：在每个高速/差分换层过孔周围 25~55mil 内自动补打伴随 GND 回流孔；
//   2) perimeter：沿板框内缩 edgeInsetMil 按 spacing 打一圈屏蔽地孔围栏；
//   3) grid：在板内空旷区按 gridSpacing 打交错网格缝合地孔。
// v5.1 实机修复：矩形焊盘精确 bbox 避障、THT/过孔 hole-to-hole 孔间距硬校核、排除 THT 地焊盘防 Other Spacing、可配 viaType（默认 0）。
// 官方 API：eda.pcb_PrimitiveVia.create(net,x,y,hole,dia,viaType) / getAll、
//          eda.pcb_PrimitiveComponent.getAll / getAllPinsByPrimitiveId、
//          eda.pcb_PrimitiveLine.getAll / eda.pcb_PrimitivePolyline.getAll、
//          eda.pcb_PrimitiveRegion.getAll / eda.pcb_PrimitivePour.rebuildAllCopperRegions、
//          eda.pcb_Drc.getCurrentRuleConfiguration、
//          eda.pcb_Document.beginCommandGroup / commitCommandGroup / rollbackCommandGroup / save。
const TOOL = 'pcb_stitch';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);
let writeAttempted = false;
let writeUncertain = false;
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
const outcomeFields = (data) => {
  if (data && data.outcome) return { outcome: data.outcome, retryAllowed: data.retryAllowed === true, nextAction: data.nextAction || null };
  const adjudicated = resolveMutationOutcome({ writeAttempted, readbackStatus: 'UNMEASURED' });
  return { outcome: adjudicated.outcome, retryAllowed: adjudicated.retryAllowed, nextAction: adjudicated.nextAction };
};
const fail = (code, message, project, data) => { const fields = outcomeFields(data); return Object.assign({ ok: false, tool: TOOL, code, message, project: project || null, data: Object.assign({}, data || {}, fields), warnings: W, elapsedMs: now() - T0 }, fields); };
const ok = (project, data, message) => { const fields = outcomeFields(data); return Object.assign({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: Object.assign({}, data || {}, fields), warnings: W, elapsedMs: now() - T0 }, fields); };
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
const groundIsland = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_GND_ISLAND__) return globalThis.__LCEDA_GND_ISLAND__;
  if (typeof require === 'function') {
    try { return require('../lib/gnd_island.js'); } catch (e) { /* invoke 注入 require 时走下面的官方零依赖文件加载 */ }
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
          for (const rel of ['scripts/lib/gnd_island.js', 'lib/gnd_island.js', '../lib/gnd_island.js']) {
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
  throw Object.assign(new Error('缺少共享模块 scripts/lib/gnd_island.js'), { code: 'GND_ISLAND_MODULE_UNAVAILABLE' });
})();

const DEFAULTS = {
  netPatterns: {
    ground: ['^GND', '^AGND$', '^DGND$', '^PGND$', '^VSS', '^0V$'],
    highSpeed: ['^CLK', 'CLK$', '^XTAL', '^OSC', '^HSE', '^LSE', '^USB_?D[+-]?[PNM]?$', '^D[+-]$', '^MISO', 'MISO$', '^MOSI', 'MOSI$', '^SCK', 'SCK$', '^SCLK', 'SCLK$', '^QSPI', '^SDIO', '^ETH_', '^MIPI', '^HDMI', '^DDR', '^CAN_?[HL]$', '^RS485'],
    lowSpeed: ['^JTAG', '^JTCK$', '^JTMS$', '^JTDI$', '^JTDO$', '^JTRST$', '^SWD', 'SWDIO$', 'SWCLK$', '^TCK$', '^TMS$', '^TDI$', '^TDO$', '^TRST'],
  },
  via: {
    groundStitch: {
      hole: 12, diameter: 20, viaType: 0, gndPadVia: true, gndPadViaMaxDistMil: 55, gndStubWidthMil: 16, allowViaInPad: false,
      spacing: 140, gridSpacing: 260, edgeInsetMil: 40,
      returnViaRadiusMil: 35, returnViaMaxDistMil: 65, clearanceMil: 12, holeToHoleMil: 12, maxVias: 90,
    },
  },
  pour: { keepout: { categories: { antenna: { patterns: ['^ANT', '^U_ANT', '^AE\\d', '^RF_?ANT'], marginMil: 80 } } } },
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function deepMerge(b, o) {
  if (!isObj(o)) return b;
  const out = Object.assign({}, b);
  for (const k of Object.keys(o)) out[k] = isObj(o[k]) && isObj(out[k]) ? deepMerge(out[k], o[k]) : o[k];
  return out;
}
const P = deepMerge(DEFAULTS, A.profile || {});
const NP = P.netPatterns || {};
const GS = (P.via && P.via.groundStitch) || DEFAULTS.via.groundStitch;
const matchAny = (list, s) => (Array.isArray(list) ? list : []).some((p) => { try { return (p instanceof RegExp ? p : new RegExp(String(p))).test(String(s || '')); } catch (e) { return false; } });
const netClassOverride = A.netClass !== undefined ? A.netClass : P.netClass;
function explicitNetClass(net) {
  const o = netClassOverride;
  if (!o) return null;
  if (Array.isArray(o)) {
    const hit = o.find((x) => x && typeof x === 'object' && String(x.net || x.name || '') === net);
    return hit ? String(hit.netClass || hit.class || hit.type || '') : null;
  }
  if (typeof o === 'string') return matchAny([o], net) ? 'highSpeed' : null;
  if (!isObj(o)) return null;
  if (typeof o[net] === 'string') return o[net];
  if (String(o.net || o.name || '') === net) return String(o.netClass || o.class || o.type || '');
  for (const cls of ['highSpeed', 'lowSpeed']) if (matchAny(o[cls], net)) return cls;
  return null;
}
function isHighSpeedNet(net, isDiff) {
  const manual = (explicitNetClass(net) || '').toLowerCase();
  if (manual) return manual === 'highspeed';
  // JTAG/SWD 默认是低速调试网；即使旧 highSpeed 正则覆盖，也不自动打高速回流孔。
  if (matchAny(NP.lowSpeed, net)) return false;
  return isDiff === true || matchAny(NP.highSpeed, net);
}

function ptSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 <= 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function ptBoxDist(px, py, b) {
  const dx = Math.max(b.minX - px, 0, px - b.maxX);
  const dy = Math.max(b.minY - py, 0, py - b.maxY);
  return Math.hypot(dx, dy);
}
function segSegDist(x1, y1, x2, y2, x3, y3, x4, y4) {
  const d1 = (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1);
  const d2 = (x2 - x1) * (y4 - y1) - (y2 - y1) * (x4 - x1);
  const d3 = (x4 - x3) * (y1 - y3) - (y4 - y3) * (x1 - x3);
  const d4 = (x4 - x3) * (y2 - y3) - (y4 - y3) * (x2 - x3);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(
    ptSegDist(x1, y1, x3, y3, x4, y4),
    ptSegDist(x2, y2, x3, y3, x4, y4),
    ptSegDist(x3, y3, x1, y1, x2, y2),
    ptSegDist(x4, y4, x1, y1, x2, y2)
  );
}
function segBoxDist(x1, y1, x2, y2, b) {
  if (ptBoxDist(x1, y1, b) === 0 || ptBoxDist(x2, y2, b) === 0) return 0;
  return Math.min(
    segSegDist(x1, y1, x2, y2, b.minX, b.minY, b.maxX, b.minY),
    segSegDist(x1, y1, x2, y2, b.maxX, b.minY, b.maxX, b.maxY),
    segSegDist(x1, y1, x2, y2, b.maxX, b.maxY, b.minX, b.maxY),
    segSegDist(x1, y1, x2, y2, b.minX, b.maxY, b.minX, b.minY)
  );
}
function toMil(v, unit) {
  const u = String(unit || 'mm').toLowerCase();
  if (u === 'mil') return v;
  if (u === 'inch' || u === 'in') return v * 1000;
  if (u === 'um' || u === 'µm') return v / 25.4;
  return v * 39.37007874;
}
function padHoleDiaOf(pad, g, isThroughHole, box) {
  try {
    if (typeof pad.getState_Hole === 'function') {
      const h = pad.getState_Hole();
      if (typeof h === 'number' && h > 0) return h;
      if (h && typeof h.diameter === 'number' && h.diameter > 0) return h.diameter;
      if (Array.isArray(h) && typeof h[1] === 'number' && h[1] > 0) return h[1];
    }
  } catch (e) { /* ignore */ }
  if (g) {
    if (typeof g.holeDiameter === 'number' && g.holeDiameter > 0) return g.holeDiameter;
    if (typeof g.drillDiameter === 'number' && g.drillDiameter > 0) return g.drillDiameter;
    if (g.hole && typeof g.hole.diameter === 'number' && g.hole.diameter > 0) return g.hole.diameter;
  }
  if (isThroughHole && box) {
    // 若客户端未暴露钻孔尺寸，保守按焊盘短边的 60% 估算（典型 THT 排针 ~39mil / 71mil 焊盘）
    return Math.max(12, Math.min(box.maxX - box.minX, box.maxY - box.minY) * 0.6);
  }
  return 0;
}
function polySegments(poly) {
  const segs = [];
  if (!poly) return segs;
  const src = typeof poly.getSource === 'function' ? poly.getSource() : (Array.isArray(poly) ? poly : null);
  if (!Array.isArray(src)) return segs;
  const nums = [];
  for (let i = 0; i < src.length; i += 1) {
    if (typeof src[i] === 'number' && isFinite(src[i])) nums.push(src[i]);
    else if (typeof src[i] === 'string' && /^[LRC]$/i.test(src[i])) continue;
  }
  for (let i = 0; i + 3 < nums.length; i += 2) segs.push([nums[i], nums[i + 1], nums[i + 2], nums[i + 3]]);
  return segs;
}
async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function openAndActivate(uuid) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab || (await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw Object.assign(new Error('打开/激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(500);
}

try {
  if (!eda.pcb_PrimitiveVia || typeof eda.pcb_PrimitiveVia.create !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端不支持 eda.pcb_PrimitiveVia.create', await snapshot());
  }
  const p = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  const board = A.board ? boards.find((b) => b.name === A.board) : boards[0];
  if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot());
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot());
  await openAndActivate(pcbUuid);

  // ---------- 解析目标地网络（v5.4：严格按精确网络名缝合，禁止跨多地网混缝旁路保护/采样/隔离） ----------
  const allNets = ((await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName()).catch(() => [])) || []).filter(Boolean);
  const allGroundNets = allNets.filter((n) => matchAny(NP.ground, n));
  let gndNet = A.net || null;
  if (!gndNet) gndNet = allNets.includes('GND') ? 'GND' : allGroundNets[0];
  if (!gndNet) return fail('NO_GROUND_NET', 'PCB 网络表中未找到 GND/地网络，无法打缝合地孔', await snapshot());
  if (allGroundNets.length > 1) {
    W.push('检测到多个独立地网络（' + allGroundNets.join(', ') + '）：本次缝合严格仅作用于 ' + gndNet + '，其余地网按异网避障，禁止跨地混缝旁路防反接/采样/隔离边界');
  }

  // ---------- 板框 ----------
  let boardBox = null;
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    const ids = ((page && page.items) || []).map((it) => it.primitiveId).filter(Boolean);
    if (ids.length) {
      const b = await eda.pcb_Primitive.getPrimitivesBBox(ids);
      if (b) boardBox = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
  } catch (e) { W.push('读取板框失败：' + msgOf(e)); }
  if (!boardBox) return fail('NO_BOARD_OUTLINE', '找不到 11 号层板框，无法安全计算缝合孔区域', await snapshot());

  const hole = num(A.holeMil, num(GS.hole, 12));
  const dia = num(A.diameterMil, num(GS.diameter, 20));
  const viaType = num(A.viaType, num(GS.viaType, 0));
  const clearance = num(A.clearanceMil, num(GS.clearanceMil, 12));
  let holeToHoleFloor = num(A.holeToHoleMil, num(GS.holeToHoleMil, 12));
  try {
    if (eda.pcb_Drc && typeof eda.pcb_Drc.getCurrentRuleConfiguration === 'function') {
      const cfg = await eda.pcb_Drc.getCurrentRuleConfiguration();
      const c = cfg && cfg.config ? cfg.config : cfg;
      const other = c && c.Spacing && c.Spacing['Other Spacing'] && c.Spacing['Other Spacing'].otherClearance;
      if (other && other.form && typeof other.form.hole2Hole === 'number') {
        holeToHoleFloor = Math.max(holeToHoleFloor, round(toMil(other.form.hole2Hole, other.unit || 'mm'), 3));
      }
    }
  } catch (e) { /* keep default */ }
  const edgeInset = num(A.edgeInsetMil, num(GS.edgeInsetMil, 40));
  const spacing = Math.max(dia + clearance, num(A.spacingMil, num(GS.spacing, 140)));
  const gridSpacing = Math.max(dia + clearance, num(A.gridSpacingMil, num(GS.gridSpacing, 260)));
  const retRadius = num(A.returnViaRadiusMil, num(GS.returnViaRadiusMil, 35));
  const retMaxDist = num(A.returnViaMaxDistMil, num(GS.returnViaMaxDistMil, 65));
  const gndPadMaxDist = num(A.gndPadViaMaxDistMil, num(GS.gndPadViaMaxDistMil, 55));
  const gndStubWidth = num(A.gndStubWidthMil, num(GS.gndStubWidthMil, 16));
  const connectGndStub = A.connectGndPadStub !== false;
  const allowViaInPad = A.allowViaInPad === true || GS.allowViaInPad === true;
  const viaInPadDfmCost = 'UNMEASURED：塞孔树脂/电镀与成本需板厂确认，未报价';
  const viaInPadWarning = 'via-in-pad 需树脂塞孔/电镀盖帽，工艺与成本须板厂确认';
  const maxVias = Math.max(1, Math.min(1000, num(A.maxVias, num(GS.maxVias, 90))));
  const defaultModes = GS.gndPadVia === false ? ['returnVia', 'perimeter', 'grid'] : ['gndPadVia', 'returnVia', 'perimeter', 'grid'];
  const modes = Array.isArray(A.modes) && A.modes.length ? A.modes : (typeof A.modes === 'string' && A.modes ? [A.modes] : defaultModes);
  const dryRun = A.dryRun === true;
  const rVia = dia / 2;
  const rHole = hole / 2;

  // ---------- 收集几何障碍物（精确矩形焊盘 / THT 钻孔 / 全层走线 / 已有过孔 / 禁布区 / 天线净空 / 真实板框折线） ----------
  const obstacles = { pads: [], segs: [], vias: [], boxes: [], outlineSegs: [] };
  const smdGndPads = [];
  const groundPads = [];
  const groundLines = [];
  const groundVias = [];
  let skippedThtGndPads = 0;
  const comps = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
  const antPats = (P.pour && P.pour.keepout && P.pour.keepout.categories && P.pour.keepout.categories.antenna && P.pour.keepout.categories.antenna.patterns) || ['^ANT', '^U_ANT', '^AE\\d', '^RF_?ANT'];
  const antMargin = (P.pour && P.pour.keepout && P.pour.keepout.categories && P.pour.keepout.categories.antenna && num(P.pour.keepout.categories.antenna.marginMil, 80)) || 80;
  const seenPadIds = new Set();
  for (const c of comps) {
    const cid = c.getState_PrimitiveId();
    const des = String((c.getState_Designator && c.getState_Designator()) || '');
    const compLayer = num(c.getState_Layer && c.getState_Layer(), 1);
    const cb = await eda.pcb_Primitive.getPrimitivesBBox([cid]).catch(() => null);
    const cx = cb ? (cb.minX + cb.maxX) / 2 : num(c.getState_X && c.getState_X(), 0);
    const cy = cb ? (cb.minY + cb.maxY) / 2 : num(c.getState_Y && c.getState_Y(), 0);
    if (matchAny(antPats, des) && cb) {
      obstacles.boxes.push({ minX: cb.minX - antMargin, minY: cb.minY - antMargin, maxX: cb.maxX + antMargin, maxY: cb.maxY + antMargin });
    }
    const pads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid).catch(() => [])) || [];
    let unreadableCompPads = 0;
    for (const pad of pads) {
      const pid = pad && pad.getState_PrimitiveId && pad.getState_PrimitiveId();
      if (pid) seenPadIds.add(String(pid));
      const pg = padGeometry(pad, { fallbackLayer: compLayer });
      if (!pg.valid) {
        unreadableCompPads += 1;
        continue;
      }
      const px = pg.x, py = pg.y;
      const pnet = String((pad.getState_Net && pad.getState_Net()) || '');
      const lIds = Array.isArray(pg.layerIds) && pg.layerIds.length ? pg.layerIds : [compLayer];
      const box = pg.bbox;
      const hw = pg.width / 2, hh = pg.height / 2;
      const pr = Math.max(hw, hh);
      const rawHole = padHoleDiaOf(pad, pg.raw, false, null);
      const isThroughHole = pg.isThroughHole || rawHole > 0;
      const holeDia = isThroughHole ? padHoleDiaOf(pad, pg.raw, true, box) : 0;
      const padId = pid;
      const padNumber = String((pad.getState_PadNumber && pad.getState_PadNumber()) || '');
      obstacles.pads.push({ id: padId, des, padNumber, x: px, y: py, box, hw, hh, r: pr, holeR: holeDia / 2, isThroughHole, net: pnet, layerIds: lIds });
      if (pnet === gndNet) {
        groundPads.push({ id: padId, des, designator: des, padNumber, pad: padNumber, net: pnet, x: px, y: py, box, hw, hh, layerIds: lIds, isThroughHole });
        if (isThroughHole) {
          skippedThtGndPads += 1;
        } else {
          smdGndPads.push({ id: padId, des, padNumber, x: px, y: py, box, hw, hh, r: pr, layer: lIds[0] || compLayer, cx, cy });
        }
      }
    }
    if (unreadableCompPads > 0) {
      W.push('器件 ' + des + ' 有 ' + unreadableCompPads + '/' + pads.length + ' 个焊盘几何读不到真实尺寸，已跳过且未使用默认 18mil 假尺寸');
    }
  }
  // v5.9.2：补充板级独立焊盘/安装孔（如板角 M3 孔，不在任何器件引脚下）与非金属化通孔（NPTH），防网格/板边缝合孔落入大螺孔！
  let standaloneHolesChecked = 0;
  if (eda.pcb_PrimitivePad && typeof eda.pcb_PrimitivePad.getAll === 'function') {
    const freePads = (await eda.pcb_PrimitivePad.getAll().catch(() => [])) || [];
    for (const pad of freePads) {
      const pid = pad && pad.getState_PrimitiveId && pad.getState_PrimitiveId();
      if (pid && seenPadIds.has(String(pid))) continue;
      if (pid) seenPadIds.add(String(pid));
      const pg = padGeometry(pad, { fallbackLayer: 12 });
      if (!pg.valid) continue;
      const px = pg.x, py = pg.y;
      const pnet = String((pad.getState_Net && pad.getState_Net()) || '');
      const lIds = Array.isArray(pg.layerIds) && pg.layerIds.length ? pg.layerIds : [1, 2];
      const box = pg.bbox;
      const hw = pg.width / 2, hh = pg.height / 2;
      const pr = Math.max(hw, hh);
      const rawHole = padHoleDiaOf(pad, pg.raw, false, null);
      const isThroughHole = pg.isThroughHole || rawHole > 0 || pr >= 45;
      const holeDia = isThroughHole ? Math.max(padHoleDiaOf(pad, pg.raw, true, box), rawHole) : 0;
      const padNumber = String((pad.getState_PadNumber && pad.getState_PadNumber()) || pid || 'HOLE');
      obstacles.pads.push({ id: pid, des: '(board)', padNumber, x: px, y: py, box, hw, hh, r: pr, holeR: holeDia / 2, isThroughHole, net: pnet, layerIds: lIds });
      standaloneHolesChecked += 1;
      if (pnet === gndNet) {
        groundPads.push({ id: pid, des: '(board)', designator: '(board)', padNumber, pad: padNumber, net: pnet, x: px, y: py, box, hw, hh, layerIds: lIds, isThroughHole });
        if (isThroughHole) skippedThtGndPads += 1;
      }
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
      obstacles.pads.push({ id: hid, des: '(hole)', padNumber: hid, x: hx, y: hy, box: { minX: hx - hr, maxX: hx + hr, minY: hy - hr, maxY: hy + hr }, hw: hr, hh: hr, r: hr, holeR: hr, isThroughHole: true, net: '', layerIds: [1, 2] });
      standaloneHolesChecked += 1;
    }
  }
  const lines = (await eda.pcb_PrimitiveLine.getAll().catch(() => [])) || [];
  for (const l of lines) {
    const x1 = num(l.getState_StartX(), NaN), y1 = num(l.getState_StartY(), NaN);
    const x2 = num(l.getState_EndX(), NaN), y2 = num(l.getState_EndY(), NaN);
    const lnet = String((l.getState_Net && l.getState_Net()) || '');
    const lyr = num(l.getState_Layer && l.getState_Layer(), 1);
    if (isFinite(x1) && isFinite(y1) && isFinite(x2) && isFinite(y2)) {
      const seg = { id: l.getState_PrimitiveId && l.getState_PrimitiveId(), x1, y1, x2, y2, hw: num(l.getState_LineWidth(), 6) / 2, net: lnet, layer: lyr };
      obstacles.segs.push(seg);
      if (lnet === gndNet) groundLines.push(seg);
    }
  }
  // v5.9.4：读取 pcb_PrimitiveArc 圆弧走线采样入障碍集合，防止缝合地孔落在圆弧/水滴走线上
  if (eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.getAll === 'function') {
    const rawArcs = (await eda.pcb_PrimitiveArc.getAll().catch(() => [])) || [];
    for (const a of rawArcs) {
      const lyr = num(a.getState_Layer && a.getState_Layer(), 0);
      if (!(lyr === 1 || lyr === 2 || (lyr >= 15 && lyr <= 44))) continue;
      const anet = String((a.getState_Net && a.getState_Net()) || '');
      const hw = num(a.getState_LineWidth && a.getState_LineWidth(), 6) / 2;
      const aid = a.getState_PrimitiveId && a.getState_PrimitiveId();
      const sx = num(a.getState_StartX && a.getState_StartX(), NaN), sy = num(a.getState_StartY && a.getState_StartY(), NaN);
      const ex = num(a.getState_EndX && a.getState_EndX(), NaN), ey = num(a.getState_EndY && a.getState_EndY(), NaN);
      const sweep = num(a.getState_ArcAngle && a.getState_ArcAngle(), NaN);
      let pts = [];
      if (isFinite(sx) && isFinite(sy) && isFinite(ex) && isFinite(ey)) {
        const dx = ex - sx, dy = ey - sy, chord = Math.hypot(dx, dy);
        if (chord < 1e-6 || !isFinite(sweep) || Math.abs(sweep) < 0.5) {
          pts = [{ x: sx, y: sy }, { x: ex, y: ey }];
        } else {
          const rad = sweep * Math.PI / 180, half = Math.abs(rad) / 2, sinHalf = Math.sin(half);
          if (sinHalf < 1e-6) {
            pts = [{ x: sx, y: sy }, { x: ex, y: ey }];
          } else {
            const radius = chord / (2 * sinHalf);
            const mx = (sx + ex) / 2, my = (sy + ey) / 2;
            const h = Math.sqrt(Math.max(0, radius * radius - (chord / 2) * (chord / 2)));
            const sign = rad > 0 ? 1 : -1;
            const side = Math.abs(sweep) > 180 ? -sign : sign;
            const nx = -dy / chord, ny = dx / chord;
            const cx = mx + side * h * nx, cy = my + side * h * ny;
            const a0 = Math.atan2(sy - cy, sx - cx);
            const steps = Math.max(2, Math.min(24, Math.ceil(Math.abs(sweep) / 18)));
            for (let k = 0; k <= steps; k += 1) {
              const ang = a0 + rad * (k / steps);
              pts.push({ x: cx + radius * Math.cos(ang), y: cy + radius * Math.sin(ang) });
            }
            pts[0] = { x: sx, y: sy };
            pts[pts.length - 1] = { x: ex, y: ey };
          }
        }
      }
      for (let k = 0; k + 1 < pts.length; k += 1) {
        if (Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y) < 1e-4) continue;
        const seg = { id: aid, x1: pts[k].x, y1: pts[k].y, x2: pts[k + 1].x, y2: pts[k + 1].y, hw, net: anet, layer: lyr, isArc: true };
        obstacles.segs.push(seg);
        if (anet === gndNet) groundLines.push(seg);
      }
    }
  }
  const polys = (await eda.pcb_PrimitivePolyline.getAll().catch(() => [])) || [];
  for (const pl of polys) {
    const lyr = num(pl.getState_Layer && pl.getState_Layer(), 0);
    if (lyr === 11) {
      for (const s of polySegments(pl.getState_Polygon && pl.getState_Polygon())) obstacles.outlineSegs.push({ x1: s[0], y1: s[1], x2: s[2], y2: s[3] });
      continue;
    }
    const hw = num(pl.getState_LineWidth && pl.getState_LineWidth(), 6) / 2;
    for (const s of polySegments(pl.getState_Polygon && pl.getState_Polygon())) obstacles.segs.push({ x1: s[0], y1: s[1], x2: s[2], y2: s[3], hw, net: '', layer: lyr });
  }
  const regions = (await eda.pcb_PrimitiveRegion.getAll().catch(() => [])) || [];
  for (const reg of regions) {
    const rid = reg.getState_PrimitiveId && reg.getState_PrimitiveId();
    if (!rid) continue;
    const b = await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null);
    if (b) obstacles.boxes.push({ minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
  }
  function polySourceBBox(obj) {
    try {
      const po = (obj.getState_ComplexPolygon && obj.getState_ComplexPolygon()) || (obj.getState_Polygon && obj.getState_Polygon()) || null;
      const src = po && typeof po.getSource === 'function' ? po.getSource() : (Array.isArray(po) ? po : null);
      if (!Array.isArray(src) || !src.length) return null;
      if (String(src[0]).toUpperCase() === 'R' && src.length >= 5) {
        const x = Number(src[1]), top = Number(src[2]), w = Number(src[3]), h = Number(src[4]);
        if ([x, top, w, h].every(isFinite) && w > 0 && h > 0) return { minX: x, maxX: x + w, minY: top - h, maxY: top };
      }
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, cnt = 0;
      for (let i = 0; i < src.length;) {
        if (typeof src[i] === 'string') { i += 1; continue; }
        const vx = Number(src[i]), vy = Number(src[i + 1]);
        if (isFinite(vx) && isFinite(vy)) {
          if (vx < minX) minX = vx; if (vx > maxX) maxX = vx;
          if (vy < minY) minY = vy; if (vy > maxY) maxY = vy;
          cnt += 1; i += 2;
        } else i += 1;
      }
      return cnt >= 3 && maxX > minX && maxY > minY ? { minX, maxX, minY, maxY } : null;
    } catch (e) { return null; }
  }
  // v6.0：同步读取 pcb_PrimitiveProhibitedRegion 与异网实心铜皮 pcb_PrimitiveFill 入避障集合
  if (eda.pcb_PrimitiveProhibitedRegion && typeof eda.pcb_PrimitiveProhibitedRegion.getAll === 'function') {
    const proRegs = (await eda.pcb_PrimitiveProhibitedRegion.getAll().catch(() => [])) || [];
    for (const reg of proRegs) {
      const rid = reg.getState_PrimitiveId && reg.getState_PrimitiveId();
      const b = polySourceBBox(reg) || (rid ? await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null) : null);
      if (b) obstacles.boxes.push({ minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
    }
  }
  if (eda.pcb_PrimitiveFill && typeof eda.pcb_PrimitiveFill.getAll === 'function') {
    const fillsAll = (await eda.pcb_PrimitiveFill.getAll().catch(() => [])) || [];
    for (const f of fillsAll) {
      const fnet = String((f.getState_Net && f.getState_Net()) || '');
      if (fnet === gndNet) continue;
      const fid = f.getState_PrimitiveId && f.getState_PrimitiveId();
      const b = polySourceBBox(f) || (fid ? await eda.pcb_Primitive.getPrimitivesBBox([fid]).catch(() => null) : null);
      if (b) obstacles.boxes.push({ minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
    }
  }

  // v6.0：支持多隔离区裁剪多边形 clipPolygons[] 与禁缝区 excludeZones[]（工业隔离板刚需）
  function normPolyList(rawList) {
    const out = [];
    if (!Array.isArray(rawList)) return out;
    for (const item of rawList) {
      if (!item) continue;
      if (Array.isArray(item) && item.length >= 3 && Array.isArray(item[0])) {
        const pts = item.map((p) => ({ x: Number(p[0]), y: Number(p[1]) })).filter((p) => isFinite(p.x) && isFinite(p.y));
        if (pts.length >= 3) out.push({ pts, margin: 0 });
      } else if (Array.isArray(item) && item.length >= 4 && typeof item[0] === 'number') {
        const rx1 = Math.min(item[0], item[2]), rx2 = Math.max(item[0], item[2]);
        const ry1 = Math.min(item[1], item[3]), ry2 = Math.max(item[1], item[3]);
        out.push({ pts: [{ x: rx1, y: ry1 }, { x: rx2, y: ry1 }, { x: rx2, y: ry2 }, { x: rx1, y: ry2 }], margin: 0 });
      } else if (isObj(item)) {
        const m = Math.max(0, num(item.marginMil, 0));
        if (Array.isArray(item.rect) && item.rect.length >= 4) {
          const rx1 = Math.min(item.rect[0], item.rect[2]), rx2 = Math.max(item.rect[0], item.rect[2]);
          const ry1 = Math.min(item.rect[1], item.rect[3]), ry2 = Math.max(item.rect[1], item.rect[3]);
          out.push({ pts: [{ x: rx1, y: ry1 }, { x: rx2, y: ry1 }, { x: rx2, y: ry2 }, { x: rx1, y: ry2 }], margin: m });
        } else if (isFinite(item.minX) && isFinite(item.maxX) && isFinite(item.minY) && isFinite(item.maxY)) {
          out.push({ pts: [{ x: item.minX, y: item.minY }, { x: item.maxX, y: item.minY }, { x: item.maxX, y: item.maxY }, { x: item.minX, y: item.maxY }], margin: m });
        } else if (Array.isArray(item.points)) {
          const pts = item.points.map((p) => Array.isArray(p) ? { x: Number(p[0]), y: Number(p[1]) } : { x: Number(p.x), y: Number(p.y) }).filter((p) => isFinite(p.x) && isFinite(p.y));
          if (pts.length >= 3) out.push({ pts, margin: m });
        }
      }
    }
    return out;
  }
  function ptInPolyStitch(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
      const a = pts[i], b = pts[j];
      if (((a.y > y) !== (b.y > y)) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  function ptPolyBoundaryDist(x, y, pts) {
    let best = Infinity;
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const d = ptSegDist(x, y, a.x, a.y, b.x, b.y);
      if (d < best) best = d;
    }
    return best;
  }
  const clipPolygons = normPolyList(A.clipPolygons || (A.clipPolygon ? [A.clipPolygon] : null));
  const excludeZones = normPolyList(A.excludeZones || (A.excludePolygons ? A.excludePolygons : null));
  const clipInsetMil = Math.max(rVia + 6, num(A.clipInsetMil, rVia + 10));
  const existingVias = (await eda.pcb_PrimitiveVia.getAll().catch(() => [])) || [];
  const gndVias = [];
  const hsVias = [];
  const diffNetSet = new Set();
  try {
    if (eda.pcb_Drc && typeof eda.pcb_Drc.getAllDifferentialPairs === 'function') {
      const raw = await eda.pcb_Drc.getAllDifferentialPairs();
      const arr = Array.isArray(raw) ? raw : (isObj(raw) ? Object.values(raw) : []);
      for (const x of arr) { if (x.positiveNet || x.p) diffNetSet.add(x.positiveNet || x.p); if (x.negativeNet || x.n) diffNetSet.add(x.negativeNet || x.n); }
    }
  } catch (e) { /* ignore */ }
  for (const v of existingVias) {
    const vx = num(v.getState_X(), NaN), vy = num(v.getState_Y(), NaN);
    if (!isFinite(vx) || !isFinite(vy)) continue;
    const vd = num(v.getState_Diameter(), 20), vh = num(v.getState_HoleDiameter && v.getState_HoleDiameter(), 12), vnet = String((v.getState_Net && v.getState_Net()) || '');
    const viaId = v.getState_PrimitiveId && v.getState_PrimitiveId();
    obstacles.vias.push({ id: viaId, x: vx, y: vy, r: vd / 2, holeR: vh / 2, net: vnet });
    if (vnet === gndNet) {
      gndVias.push({ id: viaId, x: vx, y: vy });
      groundVias.push({ id: viaId, x: vx, y: vy, r: vd / 2, net: vnet, layers: [1, 2] });
    } else if (isHighSpeedNet(vnet, diffNetSet.has(vnet))) hsVias.push({ x: vx, y: vy, net: vnet });
  }

  function isClear(x, y, minEdge, viaInPadTarget) {
    const me = Math.max(rVia + 12, minEdge || 15);
    if (x < boardBox.minX + me || x > boardBox.maxX - me || y < boardBox.minY + me || y > boardBox.maxY - me) return false;
    if (clipPolygons.length) {
      const insideSafe = clipPolygons.some((cp) => ptInPolyStitch(x, y, cp.pts) && ptPolyBoundaryDist(x, y, cp.pts) >= Math.max(clipInsetMil, cp.margin));
      if (!insideSafe) return false;
    }
    for (const ez of excludeZones) {
      const padM = Math.max(rVia + clearance, ez.margin);
      if (ptInPolyStitch(x, y, ez.pts) || ptPolyBoundaryDist(x, y, ez.pts) < padM) return false;
    }
    for (const os of obstacles.outlineSegs) {
      if (ptSegDist(x, y, os.x1, os.y1, os.x2, os.y2) < me) return false;
    }
    for (const b of obstacles.boxes) {
      if (x >= b.minX - rVia - clearance && x <= b.maxX + rVia + clearance && y >= b.minY - rVia - clearance && y <= b.maxY + rVia + clearance) return false;
    }
    for (const pd of obstacles.pads) {
      if (viaInPadTarget && pd.id && pd.id === viaInPadTarget.id) continue;
      if (ptBoxDist(x, y, pd.box) < rVia + clearance) return false;
      if (pd.isThroughHole && Math.hypot(x - pd.x, y - pd.y) < pd.holeR + rHole + holeToHoleFloor) return false;
    }
    for (const v of obstacles.vias) {
      const dc = Math.hypot(x - v.x, y - v.y);
      if (dc < v.r + rVia + clearance) return false;
      if (dc < num(v.holeR, 0) + rHole + holeToHoleFloor) return false;
    }
    for (const s of obstacles.segs) {
      if (ptSegDist(x, y, s.x1, s.y1, s.x2, s.y2) < s.hw + rVia + clearance) return false;
    }
    return true;
  }
  function stubIsClear(gp, vx, vy) {
    const hw = gndStubWidth / 2;
    for (const pd of obstacles.pads) {
      if (pd.net === gndNet) continue;
      if (!pd.isThroughHole && pd.layerIds && !pd.layerIds.includes(gp.layer)) continue;
      if (segBoxDist(gp.x, gp.y, vx, vy, pd.box) < hw + Math.max(6, clearance * 0.6)) return false;
    }
    for (const s of obstacles.segs) {
      if (s.layer !== gp.layer || s.net === gndNet) continue;
      const d = segSegDist(gp.x, gp.y, vx, vy, s.x1, s.y1, s.x2, s.y2);
      if (d < s.hw + hw + Math.max(6, clearance * 0.6)) return false;
    }
    return true;
  }

  const beforeRats = await groundIsland.readRatlines(eda, gndNet, { emptyMeasured: false });
  const graphOf = (rats) => groundIsland.buildGroundGraph({ net: gndNet, ratlines: rats && rats.items ? rats.items : [], pads: groundPads, vias: groundVias, lines: groundLines });
  const beforeGraph = graphOf(beforeRats);

  const planned = [];
  const plannedStubs = [];
  const tryPlan = (x, y, mode, refNet, minEdge, stubFrom) => {
    if (planned.length >= maxVias) return false;
    const rx = round(x, 1), ry = round(y, 1);
    const viaInPad = !!(stubFrom && allowViaInPad && rx === round(stubFrom.x, 1) && ry === round(stubFrom.y, 1));
    if (!isClear(rx, ry, minEdge, viaInPad ? stubFrom : null)) return false;
    if (stubFrom && connectGndStub && !viaInPad && !stubIsClear(stubFrom, rx, ry)) return false;
    planned.push({ x: rx, y: ry, mode, refNet: refNet || null,
      targetPadId: stubFrom ? stubFrom.id : null,
      targetNode: stubFrom ? stubFrom.des + '.' + stubFrom.padNumber : null,
      viaInPad, dfmCost: viaInPad ? viaInPadDfmCost : null, warning: viaInPad ? viaInPadWarning : null });
    if (viaInPad) W.push('via-in-pad ' + stubFrom.des + '.' + stubFrom.padNumber + '：' + viaInPadWarning);
    obstacles.vias.push({ x: rx, y: ry, r: rVia, holeR: rHole, net: gndNet });
    gndVias.push({ x: rx, y: ry });
    if (stubFrom && connectGndStub && !viaInPad) {
      plannedStubs.push({ layer: stubFrom.layer, x1: round(stubFrom.x, 1), y1: round(stubFrom.y, 1), x2: rx, y2: ry, width: gndStubWidth, pad: stubFrom.des + '.' + stubFrom.padNumber,
        targetPadId: stubFrom.id, targetNode: stubFrom.des + '.' + stubFrom.padNumber, mode, viaInPad: false });
      obstacles.segs.push({ x1: stubFrom.x, y1: stubFrom.y, x2: rx, y2: ry, hw: gndStubWidth / 2, net: gndNet, layer: stubFrom.layer });
    }
    return true;
  };

  function planEscape(gp, mode) {
    const outDeg = Math.round((Math.atan2(gp.y - gp.cy, gp.x - gp.cx) * 180 / Math.PI) / 45) * 45;
    const candDegs = [outDeg, outDeg + 45, outDeg - 45, outDeg + 90, outDeg - 90, outDeg + 135, outDeg - 135, outDeg + 180];
    const baseR = Math.max(24, Math.ceil(gp.r + rVia + clearance + 2));
    for (const rad of [baseR, baseR + 10, baseR + 18]) {
      for (const deg of candDegs) {
        const a = (deg * Math.PI) / 180;
        if (tryPlan(gp.x + Math.cos(a) * rad, gp.y + Math.sin(a) * rad, mode, gp.des + '.' + gp.padNumber, 15, gp)) return true;
      }
    }
    // 显式 opt-in 也只作为外部 45° 候选全部失败后的最后手段。
    if (allowViaInPad && tryPlan(gp.x, gp.y, mode, gp.des + '.' + gp.padNumber, 15, gp)) return true;
    return false;
  }

  // 模式 0（最高优先级）：单面 SMD GND 焊盘就近下地逃逸孔 + 短粗引线（彻底消灭孤岛 GND 焊盘）
  if (modes.includes('gndPadVia')) {
    for (const gp of smdGndPads) {
      if (gndVias.some((gv) => Math.hypot(gv.x - gp.x, gv.y - gp.y) <= gndPadMaxDist)) continue;
      planEscape(gp, 'gndPadVia');
    }
  }

  // 模式 islandRecovery：仅以官方真实 GND ratline 为准，逐焊盘局部逃逸；QFP 每个 GND 脚独立处理。
  if (modes.includes('islandRecovery') && beforeRats.status === 'MEASURED') {
    const attemptedPads = new Set(planned.filter((p) => p.targetPadId).map((p) => String(p.targetPadId)));
    for (const u of beforeGraph.unresolved) {
      if (!u.designator || !u.pad) {
        W.push('GND 未闭环 ' + u.startId + '→' + u.endId + '：端点不是可定位的孤岛焊盘，未自动修复');
        continue;
      }
      const gp = smdGndPads.find((p) => (u.startId && p.id === u.startId) || (u.endId && p.id === u.endId)
        || (p.des === u.designator && p.padNumber === u.pad));
      if (!gp) {
        W.push('GND 孤岛 ' + u.node + '：不是可读单面 SMD 焊盘，未自动修复');
        continue;
      }
      if (attemptedPads.has(String(gp.id))) continue;
      if (!planEscape(gp, 'islandRecovery')) W.push('GND 孤岛 ' + u.node + '：局部 via/45° 短桩搜索无可行位置，保持未闭环');
      else attemptedPads.add(String(gp.id));
    }
  }

  // 模式 1：高速 / 差分过孔伴随回流地孔
  if (modes.includes('returnVia')) {
    const angles = [0, 45, 90, 135, 180, 225, 270, 315];
    for (const hv of hsVias) {
      if (gndVias.some((gv) => Math.hypot(gv.x - hv.x, gv.y - hv.y) <= retMaxDist)) continue;
      let placed = false;
      for (const rad of [retRadius, retRadius + 10, retRadius + 20]) {
        for (const deg of angles) {
          const a = (deg * Math.PI) / 180;
          if (tryPlan(hv.x + Math.cos(a) * rad, hv.y + Math.sin(a) * rad, 'returnVia', hv.net, 15)) { placed = true; break; }
        }
        if (placed) break;
      }
      if (!placed) W.push('高速过孔 ' + hv.net + '@(' + round(hv.x) + ',' + round(hv.y) + ') 附近无空位放置伴随地孔，请手工微调');
    }
  }
  // 模式 2：板边屏蔽地孔围栏
  if (modes.includes('perimeter')) {
    const x0 = boardBox.minX + edgeInset, x1 = boardBox.maxX - edgeInset;
    const y0 = boardBox.minY + edgeInset, y1 = boardBox.maxY - edgeInset;
    if (x1 > x0 && y1 > y0) {
      for (let x = x0; x <= x1 + 0.1; x += spacing) { tryPlan(x, y0, 'perimeter', null, edgeInset - 1); tryPlan(x, y1, 'perimeter', null, edgeInset - 1); }
      for (let y = y0 + spacing; y < y1 - 0.1; y += spacing) { tryPlan(x0, y, 'perimeter', null, edgeInset - 1); tryPlan(x1, y, 'perimeter', null, edgeInset - 1); }
    }
  }
  // 模式 3：内部交错网格缝合孔
  if (modes.includes('grid')) {
    const x0 = boardBox.minX + edgeInset + gridSpacing * 0.5, x1 = boardBox.maxX - edgeInset - gridSpacing * 0.5;
    const y0 = boardBox.minY + edgeInset + gridSpacing * 0.5, y1 = boardBox.maxY - edgeInset - gridSpacing * 0.5;
    let row = 0;
    for (let y = y0; y <= y1; y += gridSpacing, row += 1) {
      const off = (row % 2) * (gridSpacing * 0.5);
      for (let x = x0 + off; x <= x1; x += gridSpacing) tryPlan(x, y, 'grid', null, edgeInset);
    }
  }

  // ---------- 写入前预计闭环：有真实飞线且预计不减少则绝不落盘 ----------
  const targetIds = Array.from(new Set(planned.concat(plannedStubs).map((p) => p.targetPadId).filter(Boolean)));
  const targetNodes = Array.from(new Set(planned.concat(plannedStubs).map((p) => p.targetNode).filter(Boolean)));
  const projectedRats = groundIsland.projectRatlines(beforeRats, { net: gndNet, targetIds, targetNodes, pads: groundPads });
  const projectedGraph = graphOf(projectedRats);
  const makeGroundLoop = (after, graph, improved) => ({
    before: beforeRats, after, projectedAfter: projectedRats, improved,
    islands: graph.islands, unresolved: graph.unresolved,
    requiresReopen: !!(beforeRats.requiresReopen || projectedRats.requiresReopen || (after && after.requiresReopen)),
  });
  const byMode = { gndPadVia: 0, islandRecovery: 0, returnVia: 0, perimeter: 0, grid: 0 };
  for (const x of (dryRun ? planned : [])) byMode[x.mode] = (byMode[x.mode] || 0) + 1;
  // v6.0：显式 allowWithOpenRats:true，或在多隔离域（clipPolygons/excludeZones）仅做 perimeter/grid/returnVia 缝合时跳过飞线归零强约束；
  // 其他场景严格保留原有 GROUND_LOOP_NO_PROJECTED_IMPROVEMENT 与回滚保护。
  const skipRatlineGate = A.allowWithOpenRats === true
    || ((clipPolygons.length > 0 || excludeZones.length > 0) && !modes.includes('islandRecovery') && !modes.includes('gndPadVia'));
  if (!dryRun && !skipRatlineGate && (planned.length || modes.includes('islandRecovery')) && beforeRats.status === 'MEASURED'
      && (projectedRats.status !== 'MEASURED' || projectedRats.total >= beforeRats.total)) {
    return fail('GROUND_LOOP_NO_PROJECTED_IMPROVEMENT', '有真实飞线且本批预计不会减少 ratline，未创建任何 via/stub、未保存', await snapshot(), {
      outcome: 'failure', retryAllowed: false, nextAction: 'REVIEW_GND_ISLANDS',
      pcb: { board: board.name, uuid: pcbUuid }, net: gndNet, dryRun, modes,
      groundLoop: makeGroundLoop(null, beforeGraph, false),
      counts: { planned: planned.length, created: 0, failed: 0, gndStubsCreated: 0, byMode },
      vias: [], rebuilt: null, saved: false,
      readback: { required: false, passed: true, expected: 0, confirmed: 0, missing: [] },
    });
  }

  // ---------- 写入过孔与 GND 焊盘引线（原子命令组） ----------
  const created = [], failed = [];
  const createdStubRecords = [];
  let createdStubs = 0, viasRefreshed = 0, rebuilt = null, saved = null;
  let afterRats = null;
  let actualImproved = null;
  if (!dryRun && planned.length) {
    let groupId = null;
    if (cmdGuard && typeof cmdGuard.beginGuardedCommandGroup === 'function') {
      const cg = await cmdGuard.beginGuardedCommandGroup(eda, 'pcb_stitch', { warnings: W, recoverCommandGroup: A.recoverCommandGroup });
      if (!cg.ok) {
        return fail(cg.code || 'COMMAND_GROUP_CONFLICT', cg.message, await snapshot(), {
          outcome: 'failure', retryAllowed: false, nextAction: 'COMMIT_OR_ROLLBACK_COMMAND_GROUP',
          leakedGroupId: cg.leakedGroupId || null,
          counts: { planned: planned.length, created: 0, failed: 0, gndStubsCreated: 0, byMode },
        });
      }
      groupId = cg.groupId;
    } else if (typeof eda.pcb_Document.beginCommandGroup === 'function') {
      try { const g = await eda.pcb_Document.beginCommandGroup('pcb_stitch'); groupId = (typeof g === 'string' ? g : (g && g.groupId)) || null; } catch (e) { W.push('beginCommandGroup: ' + msgOf(e)); }
    }
    try {
      for (const item of planned) {
        writeAttempted = true;
        const res = await eda.pcb_PrimitiveVia.create(gndNet, item.x, item.y, hole, dia, viaType, null, null, false);
        if (!res) { writeUncertain = true; failed.push(Object.assign({ reason: 'create-returned-undefined' }, item)); }
        else created.push(Object.assign({ id: res.getState_PrimitiveId ? res.getState_PrimitiveId() : null }, item));
      }
      for (const v of created) groundVias.push({ id: v.id, x: v.x, y: v.y, r: rVia, net: gndNet, layers: [1, 2] });
      if (plannedStubs.length && eda.pcb_PrimitiveLine && typeof eda.pcb_PrimitiveLine.create === 'function') {
        for (const st of plannedStubs) {
          writeAttempted = true;
          const ln = await eda.pcb_PrimitiveLine.create(gndNet, st.layer, st.x1, st.y1, st.x2, st.y2, st.width);
          if (ln) {
            createdStubs += 1;
            const id = ln.getState_PrimitiveId ? ln.getState_PrimitiveId() : null;
            createdStubRecords.push(Object.assign({ id }, st));
            groundLines.push({ id, net: gndNet, layer: st.layer, x1: st.x1, y1: st.y1, x2: st.x2, y2: st.y2 });
          }
          else { writeUncertain = true; W.push('创建 GND 焊盘引线返回空：变更结果 unknown，禁止盲目重试'); }
        }
      }
      if (groupId) {
        if (cmdGuard && typeof cmdGuard.commitGuardedCommandGroup === 'function') {
          const cm = await cmdGuard.commitGuardedCommandGroup(eda, groupId);
          if (!cm.ok) {
            writeUncertain = true;
            return fail(cm.code || 'COMMAND_GROUP_COMMIT_FAILED', cm.message, await snapshot(), {
              created, failed, groupId, groundLoop: makeGroundLoop(null, beforeGraph, null),
              outcome: resolveMutationOutcome({ writeAttempted: true, readbackStatus: 'UNMEASURED' }).outcome,
              retryAllowed: false, nextAction: 'COMMIT_OR_ROLLBACK_COMMAND_GROUP',
            });
          }
        } else if (typeof eda.pcb_Document.commitCommandGroup === 'function') {
          await eda.pcb_Document.commitCommandGroup(groupId).catch((e) => { writeUncertain = true; W.push('commitCommandGroup: ' + msgOf(e) + '；变更结果 unknown，禁止盲目重试'); });
        }
      }
    } catch (e) {
      if (groupId) {
        if (cmdGuard && typeof cmdGuard.rollbackGuardedCommandGroup === 'function') {
          await cmdGuard.rollbackGuardedCommandGroup(eda, groupId, { warnings: W });
        } else if (typeof eda.pcb_Document.rollbackCommandGroup === 'function') {
          await eda.pcb_Document.rollbackCommandGroup(groupId).catch(() => {});
        }
      }
      return fail(codeOf(e), '创建缝合地孔失败（已尝试回滚）：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试，先只读回读已创建图元', await snapshot(), {
        created, failed, groundLoop: makeGroundLoop(null, beforeGraph, null),
        outcome: resolveMutationOutcome({ writeAttempted: true, readbackStatus: 'UNMEASURED' }).outcome, retryAllowed: false, nextAction: 'READBACK_BEFORE_ANY_RETRY',
      });
    }
    // v5.9.2：缝合后、重建覆铜与飞线回读之前，原地 modify 刷新全板/本批过孔，彻底消除 EDA 实时窗口的 0 长度假开路
    if (A.refreshVias !== false && eda.pcb_PrimitiveVia && typeof eda.pcb_PrimitiveVia.modify === 'function') {
      const seenRefresh = new Set();
      const refreshList = [];
      for (const v of created) {
        if (v && v.id && isFinite(v.x) && isFinite(v.y) && !seenRefresh.has(v.id)) {
          seenRefresh.add(v.id);
          refreshList.push({ id: v.id, x: v.x, y: v.y });
        }
      }
      if (A.refreshAllVias !== false) {
        for (const ev of existingVias) {
          const id = ev && ev.getState_PrimitiveId && ev.getState_PrimitiveId();
          const x = num(ev && ev.getState_X && ev.getState_X(), NaN);
          const y = num(ev && ev.getState_Y && ev.getState_Y(), NaN);
          if (id && isFinite(x) && isFinite(y) && !seenRefresh.has(id)) {
            seenRefresh.add(id);
            refreshList.push({ id, x, y });
          }
        }
      }
      for (const rv of refreshList) {
        try {
          await eda.pcb_PrimitiveVia.modify(rv.id, { x: rv.x, y: rv.y });
          viasRefreshed += 1;
        } catch (e) { /* 忽略单个刷新异常 */ }
      }
    }
    if (A.rebuildPour !== false && created.length && eda.pcb_PrimitivePour && typeof eda.pcb_PrimitivePour.rebuildAllCopperRegions === 'function') {
      try { writeAttempted = true; const r = await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); rebuilt = { count: Array.isArray(r) ? r.length : 0 }; } catch (e) { writeUncertain = true; W.push('重算覆铜失败：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试'); }
    }
    // apply/rebuild 后、save 前立即回读；before 有真实飞线时 after 空数组可表示真实 0。
    afterRats = await groundIsland.readRatlines(eda, gndNet, { emptyMeasured: beforeRats.status === 'MEASURED' });
    if (!skipRatlineGate && beforeRats.status === 'MEASURED') {
      actualImproved = afterRats.status === 'MEASURED' && afterRats.total < beforeRats.total;
      if (!actualImproved) {
        const rollback = { attempted: true, viaIds: created.map((v) => v.id).filter(Boolean), lineIds: createdStubRecords.map((l) => l.id).filter(Boolean), passed: true, errors: [] };
        if (rollback.lineIds.length !== createdStubRecords.length || rollback.viaIds.length !== created.length) {
          rollback.passed = false;
          rollback.errors.push('本批部分 via/stub 缺少 primitiveId，无法保证完整 delete 回滚');
        }
        try {
          if (rollback.lineIds.length) {
            if (!eda.pcb_PrimitiveLine || typeof eda.pcb_PrimitiveLine.delete !== 'function') throw new Error('pcb_PrimitiveLine.delete 不可用');
            const r = await eda.pcb_PrimitiveLine.delete(rollback.lineIds);
            if (r === false) throw new Error('pcb_PrimitiveLine.delete 返回 false');
          }
          if (rollback.viaIds.length) {
            if (!eda.pcb_PrimitiveVia || typeof eda.pcb_PrimitiveVia.delete !== 'function') throw new Error('pcb_PrimitiveVia.delete 不可用');
            const r = await eda.pcb_PrimitiveVia.delete(rollback.viaIds);
            if (r === false) throw new Error('pcb_PrimitiveVia.delete 返回 false');
          }
        } catch (e) { rollback.passed = false; rollback.errors.push(msgOf(e)); }
        rollback.readback = { required: true, passed: false, remainingViaIds: [], remainingLineIds: [] };
        if (rollback.passed) {
          try {
            const remainingVias = (await eda.pcb_PrimitiveVia.getAll()) || [];
            const viaIds = new Set(remainingVias.map((v) => v.getState_PrimitiveId && v.getState_PrimitiveId()).filter(Boolean));
            rollback.readback.remainingViaIds = rollback.viaIds.filter((id) => viaIds.has(id));
            if (rollback.lineIds.length) {
              const remainingLines = (await eda.pcb_PrimitiveLine.getAll()) || [];
              const lineIds = new Set(remainingLines.map((l) => l.getState_PrimitiveId && l.getState_PrimitiveId()).filter(Boolean));
              rollback.readback.remainingLineIds = rollback.lineIds.filter((id) => lineIds.has(id));
            }
            rollback.readback.passed = !rollback.readback.remainingViaIds.length && !rollback.readback.remainingLineIds.length;
            if (!rollback.readback.passed) { rollback.passed = false; rollback.errors.push('delete 后回读仍发现本批 via/stub'); }
          } catch (e) { rollback.passed = false; rollback.errors.push('delete 后回读失败：' + msgOf(e)); }
        }
        rollback.certain = rollback.passed && !writeUncertain;
        const afterGraph = graphOf(afterRats);
        return fail(afterRats.status === 'MEASURED' ? 'GROUND_LOOP_NOT_IMPROVED' : 'GROUND_LOOP_UNVERIFIED',
          'apply 后实际 ratline 未改善' + (rollback.passed ? '，已用官方 delete 回滚本批 via/stub，未保存' : '，回滚不完整，禁止重试并先回读'),
          await snapshot(), {
            outcome: rollback.certain ? 'failure' : 'unknown', retryAllowed: false,
            nextAction: rollback.certain ? 'REVIEW_GND_ISLANDS' : 'READBACK_BEFORE_ANY_RETRY',
            pcb: { board: board.name, uuid: pcbUuid }, net: gndNet, dryRun, modes,
            groundLoop: makeGroundLoop(afterRats, afterGraph, false),
            created, failed, rollback, saved: false, rebuilt,
            counts: { planned: planned.length, created: created.length, failed: failed.length, gndStubsCreated: createdStubs, byMode: (() => { const m = Object.assign({}, byMode); for (const v of created) m[v.mode] = (m[v.mode] || 0) + 1; return m; })() },
            vias: created,
            readback: { required: true, passed: rollback.passed, expected: created.length, confirmed: 0, missing: rollback.passed ? [] : created.map((v) => v.id), rolledBack: rollback.passed },
          });
      }
    }
  }

  const finalGraph = afterRats && afterRats.status === 'MEASURED' ? graphOf(afterRats)
    : (dryRun && projectedRats.status === 'MEASURED' ? projectedGraph : beforeGraph);
  if (beforeRats.status !== 'MEASURED') for (const island of finalGraph.islands) { island.closed = null; island.status = 'UNMEASURED'; }
  const groundLoop = makeGroundLoop(afterRats, finalGraph, dryRun && beforeRats.status === 'MEASURED'
    ? projectedRats.total < beforeRats.total : actualImproved);

  // 正常创建后用官方 pcb_PrimitiveVia.getAll 回读本批 primitiveId，绝不自动重试。
  const readback = { required: !dryRun && created.length > 0, passed: true, expected: dryRun ? 0 : created.length, confirmed: 0, missing: [] };
  if (readback.required) {
    for (const x of created) if (!x.id) readback.missing.push({ mode: x.mode, x: x.x, y: x.y, reason: 'missing-primitive-id' });
    try {
      const all = (await eda.pcb_PrimitiveVia.getAll()) || [];
      const ids = new Set(all.map((x) => { try { return x.getState_PrimitiveId && x.getState_PrimitiveId(); } catch (e) { return null; } }).filter(Boolean));
      for (const x of created) {
        if (x.id && ids.has(x.id)) readback.confirmed += 1;
        else if (x.id) readback.missing.push({ id: x.id, mode: x.mode, x: x.x, y: x.y });
      }
    } catch (e) {
      readback.error = msgOf(e);
      W.push('缝合孔创建后官方 getAll 回读失败：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试');
    }
    if (readback.confirmed !== created.length) readback.passed = false;
  }
  if (!dryRun && A.save !== false && created.length) {
    try { writeAttempted = true; saved = await eda.pcb_Document.save(); } catch (e) { writeUncertain = true; W.push('保存 PCB 失败：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试'); }
  }
  const saveRequired = !dryRun && A.save !== false && created.length > 0;
  const adjudicated = resolveMutationOutcome({ writeAttempted: !dryRun, writeConfirmed: !writeUncertain, readbackStatus: (dryRun || (!writeUncertain && readback.passed && (!saveRequired || saved === true))) ? 'PASS' : 'UNMEASURED' });
  const mutationOutcome = adjudicated.outcome;

  if (!dryRun) for (const x of created) byMode[x.mode] = (byMode[x.mode] || 0) + 1;
  return ok(await snapshot(), {
    outcome: mutationOutcome, retryAllowed: adjudicated.retryAllowed, nextAction: adjudicated.nextAction,
    pcb: { board: board.name, uuid: pcbUuid }, net: gndNet, dryRun, modes,
    via: { holeMil: hole, diameterMil: dia, viaType, holeToHoleFloorMil: holeToHoleFloor, allowViaInPad },
    counts: { planned: planned.length, created: created.length, failed: failed.length, viasRefreshed, gndStubsCreated: dryRun ? plannedStubs.length : createdStubs, smdGndPadsChecked: smdGndPads.length, thtGndPadsSkipped: skippedThtGndPads, standaloneHolesChecked, highSpeedViasChecked: hsVias.length, byMode },
    vias: (dryRun ? planned : created).slice(0, Math.max(1, num(A.maxItems, 200))),
    rebuilt, saved, readback, groundLoop,
  }, '缝合地孔完成：' + (dryRun ? '预计 ' + planned.length : '创建 ' + created.length) + ' 个 GND 孔（孤岛恢复 ' + byMode.islandRecovery + ' / 地焊盘下地 ' + byMode.gndPadVia + ' / 伴随回流 ' + byMode.returnVia + ' / 板边 ' + byMode.perimeter + ' / 网格 ' + byMode.grid + '）');
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
