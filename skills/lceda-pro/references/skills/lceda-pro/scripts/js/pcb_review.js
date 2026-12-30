// lceda-pro skill / pcb_review.js
// 只读的电气/DFM 体检（不修改 PCB）。检查项：
//   - acuteAngle / rightAngle：走线拐角（折线顶点 + 直线端点连接），>90° 的转向 = 锐角；
//   - traceWidth：按网络角色（signal/power/ground/highCurrent/highSpeed）核对最小线宽；
//   - ratline：剩余飞线（未连通）；
//   - decoupling：去耦电容到 IC 电源焊盘距离 + 电源脚无去耦电容的缺失检查（v3.3）；
//   - crystal：晶振到 IC 引脚距离 + 晶振网络总走线长（v3.3）；
//   - analogGround：模拟地/数字地独立网名是否有单点桥接（v3.3）；
//   - pour：profile 要求的铺铜是否已存在；
//   - viaOnPad：过孔是否落在焊盘上（异网=短路，同级=工艺风险）；
//   - viaSize：过孔是否符合 profile.via 与工艺下限；
//   - short：不同网络的走线/过孔在几何上相交；
//   - overlap / bounds：器件包围盒重叠/越出板框。
// 几何数据来自 pcb_PrimitiveLine.getAll（可靠）、pcb_PrimitivePolyline.getAll（IPCB_Polygon，坐标按包围盒校准）、
// pcb_PrimitiveVia.getAll、pcb_PrimitiveComponent.getAll + getAllPinsByPrimitiveId + padGeometry(scripts/lib/pad_geometry.js)。
// 注意：这是启发式体检，不能替代官方 DRC（run_drc）。
const TOOL = 'pcb_review';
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
const { hashSource, makeEvidence, snapshotEvidence } = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_EVIDENCE_STATUS__) return globalThis.__LCEDA_EVIDENCE_STATUS__;
  if (typeof require === 'function') return require('../lib/evidence_status.js');
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/evidence_status.js', 'lib/evidence_status.js', '../lib/evidence_status.js']) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    }
    if (process.mainModule && typeof process.mainModule.require === 'function') return process.mainModule.require(process.cwd() + '/scripts/lib/evidence_status.js');
  }
  throw Object.assign(new Error('缺少共享模块 scripts/lib/evidence_status.js：请通过 scripts/lceda-run.ps1 运行'), { code: 'EVIDENCE_STATUS_MODULE_UNAVAILABLE' });
})();

// v5.8 第10段：新增 5 类检查（39-43）走共享 lib，旧 38 项判定不在此改动。
const { runReviewChecksV58 } = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_REVIEW_CHECKS_V58__) return globalThis.__LCEDA_REVIEW_CHECKS_V58__;
  if (typeof require === 'function') { try { return require('../lib/review_checks_v58.js'); } catch (e) { /* 继续走宿主搜索 */ } }
  if (typeof process === 'object' && process && typeof process.getBuiltinModule === 'function') {
    const mod = process.getBuiltinModule('module'); const fs = process.getBuiltinModule('fs'); const path = process.getBuiltinModule('path');
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const seed of seeds) {
        let dir = seed;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/review_checks_v58.js', 'lib/review_checks_v58.js', '../lib/review_checks_v58.js']) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir); if (parent === dir) break; dir = parent;
        }
      }
    }
  }
  throw Object.assign(new Error('缺少共享模块 scripts/lib/review_checks_v58.js：请通过 scripts/lceda-run.ps1 运行'), { code: 'REVIEW_CHECKS_V58_MODULE_UNAVAILABLE' });
})();

const DEFAULTS = {
  netPatterns: {
    ground: ['^GND', '^AGND$', '^DGND$', '^PGND$', '^GNDA$', '^GNDD$', '^SGND$', '^VSS', '^0V$'],
    power: ['^VCC', '^VDD', '^VBAT', '^VIN', '^VBUS', '^VSYS', '^VOUT', '^VCORE', '^\\+?3V3', '^\\+?5V', '^\\+?12V', '^\\+?24V', '^PWR(?!(?:_|-)?(?:HOLD|KEY|BTN|BUTTON|EN|ENABLE|PG|GOOD|OK|DET|DETECT|STAT|STATUS|FAULT|INT|IRQ|RST|RESET|CTL|CTRL|LED|FLAG)(?:$|[_-]))', '^AVDD', '^DVDD', '^VREF'],
    highCurrent: ['^MOTOR', '^VCHG', '^BAT_?P', '^VDRV', '^COIL', '^HEATER'],
    switching: ['^SW\\d*$', '^LX\\d*$', '^PH\\d*$', '^PHASE', '^BUCK_?SW', '^BOOST_?SW', '^BOOT_?CAP', '^BST\\d*$'],
    analogSensitive: ['^FB\\d*$', '^VFB', '^VSENSE', '^COMP\\d*$', '^ADC', '^AIN', '^MIC', '^AUDIO', '^NTC', '^IREF'],
    lowSpeed: ['^SWD', 'SWDIO$', 'SWCLK$', '^JTAG', '^(JTAG_?|J)?(TCK|TMS|TDI|TDO|N?TRST)$'],
    highSpeed: ['^CLK', 'CLK$', '^XTAL', '^OSC', '^HSE', '^LSE', '^USB_?D[+-]?[PNM]?$', '^D[+-]$', '^MISO', 'MISO$', '^MOSI', 'MOSI$', '^SCK', 'SCK$', '^SCLK', 'SCLK$', '^QSPI', '^SDIO', '^ETH_', '^MIPI', '^HDMI', '^DDR', '^CAN_?[HL]$', '^RS485'],
    diffPairs: [['USB_DP', 'USB_DM']],
    analogGround: ['^AGND', '^GNDA', '^ANALOG_?GND', '^GND_?ANALOG'],
    digitalGround: ['^DGND', '^GNDD', '^DIGITAL_?GND', '^GND_?DIG'],
  },
  widthMil: { signal: 6, power: 16, ground: 16, highCurrent: 24, switching: 24, highSpeed: 8, analogSensitive: 8, diffPair: 6 },
  via: { signal: { hole: 12, diameter: 20 }, power: { hole: 16, diameter: 28 }, highCurrent: { hole: 20, diameter: 36 }, switching: { hole: 16, diameter: 28 }, highSpeed: { hole: 12, diameter: 20 }, groundStitch: { hole: 12, diameter: 20, spacing: 100 } },
  placement: {
    componentClearanceMil: 20, edgeClearanceMil: 40,
    icPatterns: ['^U\\d', '^IC\\d', '^Q\\d'], decouplingPatterns: ['^C\\d'], decouplingMaxDistanceMil: 100,
    crystalPatterns: ['^Y\\d', '^X\\d', '^XTAL'], crystalMaxDistanceMil: 150, crystalLoadCapMaxDistanceMil: 120,
    connectorPatterns: ['^J\\d', '^USB', '^CON', '^CN', '^HDR', '^P\\d', '^DC\\d', '^SW\\d'],
    antennaPatterns: ['^ANT', '^U_ANT', '^AE\\d', '^RF_?ANT', '^WIFI_?ANT', '^BT_?ANT'],
  },
  routing: { forbidRightAngle: false, forbidAcute: true },
  pour: {
    enabled: true, layers: { top: ['GND'], bottom: ['GND'] }, singleNetPerPlane: { inner1: true, inner2: true },
    keepout: { componentPatterns: ['^ANT', '^Y\\d', '^X\\d', '^RF_?ANT', '^U_ANT', '^AE\\d', '^L\\d', '^T\\d'], marginMil: 20, ruleTypes: [5, 7], layers: ['top', 'bottom'] },
  },
  board: { baseCopperOz: 1 },
  review: {
    checks: ['acuteAngle', 'rightAngle', 'traceWidth', 'traceClearance', 'ratline', 'decoupling', 'crystal', 'keepout', 'antenna', 'highSpeed', 'diffPair', 'returnVia', 'pour', 'stitching', 'viaOnPad', 'viaSize', 'annularRing', 'copperEdge', 'overlap', 'short', 'bounds', 'spaceUtilization', 'placementAlignment', 'gndPadAccess', 'silkscreen', 'viaBudget', 'groundSlot', 'padExit', 'routeNeatness', 'crosstalk3W', 'analogGround', 'busLength', 'diffPairHighSpeed', 'clockNet', 'capBody', 'parallelSpacing', 'weakJunction', 'danglingStub', 'splitPlaneCrossing', 'acidTrap', 'creepageClearance', 'thermalViaDensity', 'impedanceDiscontinuity'],
    failOn: ['acuteAngle', 'ratline', 'short', 'traceWidth', 'keepout', 'annularRing'],
    maxFindings: 0, minViaHoleMil: 6, minViaDiameterMil: 12, minAnnularRingMil: 4,
    minTraceWidth1ozMil: 4, minTraceWidth2ozMil: 6.3, minClearance1ozMil: 4, minClearance2ozMil: 6.3,
    traceEdgeClearanceMil: 12, allowConnectorOverhangMil: 200,
    highSpeedMaxVias: 2, returnViaMaxDistMil: 80, diffPairMaxSkewMil: 50,
    antennaMaxEdgeDistanceMil: 250, antennaComponentClearanceMil: 100, crystalLoadCapMaxDistanceMil: 120,
    crystalTraceMaxLengthMil: 400,
    minBoardDensityRatio: 0.16, maxBoardDensityRatio: 0.56, minPassiveAlignmentRatio: 0.55,
    gndEscapeClearanceMil: 14, silkMinFontSizeMil: 28, silkMinLineWidthMil: 4.5, silkPadClearanceMil: 4,
    crystalMaxVias: 0, signalMaxViasPerNet: 2, maxAvgViasPerSignalNet: 1.5,
    bottomMaxJumperMil: 220, maxBottomRatio2Layer: 0.25, maxDetourRatio: 1.85,
    highSpeedSpacingFactor: 3, crosstalkParallelMinMil: 80,
    highSpeedBusMaxDeltaMil: 200, highSpeedDiffPairMaxSkewMil: 20, highSpeedViaLengthMil: 20,
    highSpeedClockMaxLengthMil: 4000, highSpeedClockMaxVias: 2, highSpeedClockSpacingFactor: 3,
    parallelSpacingFactor: 3, parallelSpacingMinMil: 80,
    // v5.8 8.5 返工：阶段阈值预设开箱可用（profile.review.stages 可逐项覆盖）；
    // prototype 放宽密度/对齐等启发式阈值，signoff 收紧环宽/对齐；failOn 两档均不放宽。
    stages: {
      prototype: { minAnnularRingMil: 4, minBoardDensityRatio: 0.1, maxBoardDensityRatio: 0.65, minPassiveAlignmentRatio: 0.4, diffPairMaxSkewMil: 50, highSpeedDiffPairMaxSkewMil: 20 },
      signoff: { minAnnularRingMil: 5, minBoardDensityRatio: 0.16, maxBoardDensityRatio: 0.56, minPassiveAlignmentRatio: 0.6, diffPairMaxSkewMil: 30, highSpeedDiffPairMaxSkewMil: 20, silkMinFontSizeMil: 32 },
    },
  },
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
const requestedStage = A.stage != null ? A.stage : A.projectStage;
const baseReview = P.review || {};
const stageOverrides = requestedStage != null && isObj(baseReview.stages) && isObj(baseReview.stages[requestedStage]) ? baseReview.stages[requestedStage] : {};
const RV = requestedStage != null ? deepMerge(baseReview, stageOverrides) : baseReview;
const NP = P.netPatterns || {}, PL = P.placement || {}, RT = P.routing || {}, PO = P.pour || {}, KO = (P.pour && P.pour.keepout) || {}, WIDTH = P.widthMil || {}, VIA = P.via || {};
const evidenceReasons = [];
const evidenceMissing = [];
let sourcePartial = false;
function markPartial(reason, missing) {
  sourcePartial = true;
  if (reason && !evidenceReasons.includes(reason)) evidenceReasons.push(reason);
  for (const item of (Array.isArray(missing) ? missing : [missing])) {
    if (item && !evidenceMissing.includes(item)) evidenceMissing.push(item);
  }
}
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
const LAYER_IDS = { top: 1, bottom: 2 };
for (let i = 1; i <= 30; i += 1) LAYER_IDS['inner' + i] = 14 + i;
function layerIdOf(name) {
  if (typeof name === 'number') return name;
  const s = String(name || '').toLowerCase();
  if (LAYER_IDS[s] != null) return LAYER_IDS[s];
  if (/^\d+$/.test(s)) return Number(s);
  return null;
}

function canvasHint(e) {
  return /没有相关订阅|扩展 API 不可用|extensionApi/i.test(msgOf(e)) ? '；提示：PCB 编辑器未加载（客户端 pro-pcb 模块版本不匹配或不是离线/半离线模式时会出现）。' : '';
}
async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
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
  const byNet = new Map(); let total = 0, len = 0, cursor, guard = 0;
  do {
    const page = await eda.pcb_Document.getRatlines({ cursor, limit: 1000 });
    if (!page || !Array.isArray(page.items)) break;
    for (const r of page.items) {
      total += 1; len += num(r.length, 0);
      const k = r.net || '(no-net)';
      const cur = byNet.get(k) || { net: k, count: 0, length: 0 };
      cur.count += 1; cur.length += num(r.length, 0); byNet.set(k, cur);
    }
    cursor = page.nextCursor;
    if (!page.hasMore || !cursor) break;
    if (++guard > 100) { W.push('飞线分页超过 100 页，已截断'); break; }
  } while (true);
  return { total, length: round(len), byNet };
}
function arcChordPoints(x1, y1, x2, y2, sweepDeg, maxStepDeg) {
  const dx = x2 - x1, dy = y2 - y1;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6 || !isFinite(sweepDeg) || Math.abs(sweepDeg) < 1e-3) return [{ x: x1, y: y1 }, { x: x2, y: y2 }];
  const rad = sweepDeg * Math.PI / 180;
  const half = rad / 2;
  const sinH = Math.sin(half);
  if (Math.abs(sinH) < 1e-6) return [{ x: x1, y: y1 }, { x: x2, y: y2 }];
  const r = Math.abs(chord / (2 * sinH));
  const h = r * Math.cos(half);
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  // 垂直于弦的单位向量（左法向）
  const nx = -dy / chord, ny = dx / chord;
  const sign = sweepDeg > 0 ? 1 : -1;
  const cx = mx + sign * nx * h, cy = my + sign * ny * h;
  const a0 = Math.atan2(y1 - cy, x1 - cx);
  const steps = Math.max(2, Math.min(24, Math.ceil(Math.abs(sweepDeg) / (maxStepDeg || 15))));
  const pts = [];
  for (let k = 0; k <= steps; k += 1) {
    const a = a0 + rad * (k / steps);
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}
function polySourcePoints(src) {
  // v5.3：除纯 L 折线外，同时支持含 ARC/CARC/M/R 的复杂折线并离散化为弦段参与几何审查
  if (!Array.isArray(src) || src.length < 2) return { points: [], complex: true, hasArc: false };
  const pts = [];
  let hasArc = false;
  let i = 0;
  while (i < src.length) {
    const t = src[i];
    if (typeof t === 'number') {
      if (i + 1 >= src.length || typeof src[i + 1] !== 'number') return { points: pts, complex: true, hasArc };
      pts.push({ x: src[i], y: src[i + 1] }); i += 2;
    } else if (t === 'L' || t === 'M') {
      i += 1;
    } else if (t === 'ARC' || t === 'CARC') {
      // EasyEDA polygon ARC 格式：['ARC', sweepDeg, endX, endY]（起点为上一顶点）
      if (!pts.length || i + 3 >= src.length || typeof src[i + 1] !== 'number' || typeof src[i + 2] !== 'number' || typeof src[i + 3] !== 'number') {
        return { points: pts, complex: true, hasArc: true };
      }
      hasArc = true;
      const prev = pts[pts.length - 1];
      const sweep = src[i + 1], ex = src[i + 2], ey = src[i + 3];
      const arcPts = arcChordPoints(prev.x, prev.y, ex, ey, sweep, 18);
      for (let k = 1; k < arcPts.length; k += 1) pts.push(arcPts[k]);
      i += 4;
    } else if (t === 'R') {
      // ['R', x, y, w, h] 矩形轮廓
      if (i + 4 >= src.length) return { points: pts, complex: true, hasArc };
      const rx = Number(src[i + 1]), ry = Number(src[i + 2]), rw = Number(src[i + 3]), rh = Number(src[i + 4]);
      if (!isFinite(rx) || !isFinite(ry) || !isFinite(rw) || !isFinite(rh)) return { points: pts, complex: true, hasArc };
      pts.push({ x: rx, y: ry }, { x: rx + rw, y: ry }, { x: rx + rw, y: ry + rh }, { x: rx, y: ry + rh }, { x: rx, y: ry });
      i += 5;
    } else {
      return { points: pts, complex: true, hasArc };
    }
  }
  return { points: pts, complex: false, hasArc };
}
function pointRectDist(px, py, r) {
  const dx = px < r.minX ? r.minX - px : (px > r.maxX ? px - r.maxX : 0);
  const dy = py < r.minY ? r.minY - py : (py > r.maxY ? py - r.maxY : 0);
  return Math.hypot(dx, dy);
}
function segRectDist(s, r) {
  if (segIntersectsBox(s, r)) return 0;
  return Math.min(
    pointRectDist(s.x1, s.y1, r),
    pointRectDist(s.x2, s.y2, r),
    pointSegDist(r.minX, r.minY, s.x1, s.y1, s.x2, s.y2),
    pointSegDist(r.maxX, r.minY, s.x1, s.y1, s.x2, s.y2),
    pointSegDist(r.maxX, r.maxY, s.x1, s.y1, s.x2, s.y2),
    pointSegDist(r.minX, r.maxY, s.x1, s.y1, s.x2, s.y2)
  );
}
function vAngle(a, b, c) {
  const v1x = b.x - a.x, v1y = b.y - a.y, v2x = c.x - b.x, v2y = c.y - b.y;
  const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
  if (l1 < 1e-6 || l2 < 1e-6) return null;
  let cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
  cos = Math.max(-1, Math.min(1, cos));
  return Math.acos(cos) * 180 / Math.PI; // 0=直行；90=直角；>90=锐角内角（反向折回=180）
}
function orient(ax, ay, bx, by, cx, cy) { return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); }
function onSeg(ax, ay, bx, by, cx, cy) {
  return cx >= Math.min(ax, bx) - 1e-6 && cx <= Math.max(ax, bx) + 1e-6 && cy >= Math.min(ay, by) - 1e-6 && cy <= Math.max(ay, by) + 1e-6;
}
function segsIntersect(s, t) {
  // 先用包围盒粗筛
  if (Math.max(s.x1, s.x2) < Math.min(t.x1, t.x2) - 0.5 || Math.max(t.x1, t.x2) < Math.min(s.x1, s.x2) - 0.5) return false;
  if (Math.max(s.y1, s.y2) < Math.min(t.y1, t.y2) - 0.5 || Math.max(t.y1, t.y2) < Math.min(s.y1, s.y2) - 0.5) return false;
  const o1 = orient(s.x1, s.y1, s.x2, s.y2, t.x1, t.y1);
  const o2 = orient(s.x1, s.y1, s.x2, s.y2, t.x2, t.y2);
  const o3 = orient(t.x1, t.y1, t.x2, t.y2, s.x1, s.y1);
  const o4 = orient(t.x1, t.y1, t.x2, t.y2, s.x2, s.y2);
  const eps = 0.05;
  if (((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))) return true;
  if (Math.abs(o1) <= eps && onSeg(s.x1, s.y1, s.x2, s.y2, t.x1, t.y1)) return true;
  if (Math.abs(o2) <= eps && onSeg(s.x1, s.y1, s.x2, s.y2, t.x2, t.y2)) return true;
  if (Math.abs(o3) <= eps && onSeg(t.x1, t.y1, t.x2, t.y2, s.x1, s.y1)) return true;
  if (Math.abs(o4) <= eps && onSeg(t.x1, t.y1, t.x2, t.y2, s.x2, s.y2)) return true;
  return false;
}
function pointSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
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
function estimateOuterOz(st, fallbackOz) {
  if (!st || !Array.isArray(st.layers)) return num(fallbackOz, 1);
  const u = String(st.unit || 'mm').toLowerCase();
  const toMm = (v) => (u === 'um' || u === 'µm' ? v / 1000 : u === 'mil' ? v * 0.0254 : u === 'inch' || u === 'in' ? v * 25.4 : v);
  const outer = st.layers.filter((l) => l && (l.layerId === 1 || l.layerId === 2) && num(l.thickness, 0) > 0);
  if (!outer.length) return num(fallbackOz, 1);
  return round(Math.max(...outer.map((l) => toMm(num(l.thickness, 0.035)) / 0.035)), 2);
}
function pointInBox(p, b, eps) {
  if (!b) return false;
  const e = eps || 0;
  return p.x >= b.minX - e && p.x <= b.maxX + e && p.y >= b.minY - e && p.y <= b.maxY + e;
}
// 线段与轴对齐矩形是否相交（Liang-Barsky 裁剪）。
function segIntersectsBox(s, b) {
  if (!b) return false;
  if (Math.max(s.x1, s.x2) < b.minX - 1e-6 || Math.min(s.x1, s.x2) > b.maxX + 1e-6) return false;
  if (Math.max(s.y1, s.y2) < b.minY - 1e-6 || Math.min(s.y1, s.y2) > b.maxY + 1e-6) return false;
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const p = [-dx, dx, -dy, dy];
  const q = [s.x1 - b.minX, b.maxX - s.x1, s.y1 - b.minY, b.maxY - s.y1];
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(p[i]) < 1e-12) { if (q[i] < 0) return false; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t0 <= t1;
}
function normalizeDiffPairs(raw) {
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

try {
  if (requestedStage != null) {
    const supported = requestedStage === 'prototype' || requestedStage === 'signoff';
    const configured = isObj(baseReview.stages) && Object.prototype.hasOwnProperty.call(baseReview.stages, requestedStage) && isObj(baseReview.stages[requestedStage]);
    if (!supported || !configured) {
      const reason = '未知或未配置的审板阶段：' + String(requestedStage) + '；仅接受 prototype/signoff（内置预设或 profile.review.stages 覆盖，见 references/tools-reference.md）';
      return fail('UNKNOWN_REVIEW_STAGE', reason, null, { stage: requestedStage, thresholds: { stage: requestedStage, status: 'UNMEASURED', overrides: {} }, evidence: makeEvidence({ detail: 'not_in_source', reason, missing: ['review.stages.' + String(requestedStage)] }) });
    }
  }
  const project = await waitProject(30000);
  if (!project) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot());
  await openAndActivate(pcbUuid);

  const checks = Array.isArray(A.checks) ? A.checks : (Array.isArray(RV.checks) ? RV.checks : DEFAULTS.review.checks);
  const enabled = (name) => checks.includes(name);
  const configuredMax = num(A.maxFindings, num(RV.maxFindings, 0));
  const maxTotal = configuredMax > 0 ? Math.floor(configuredMax) : 0;
  const findings = [];
  const catCounts = {};
  const errorCats = new Set();
  function addFinding(f) {
    const cat = f.category;
    catCounts[cat] = (catCounts[cat] || 0) + 1;
    if (f.severity === 'error') errorCats.add(cat);
    if (cat === 'checkError') markPartial('部分检查执行失败', 'checks.' + String(f.check || 'unknown'));
    if (!maxTotal || findings.length < maxTotal) findings.push(f);
  }
  function tryCheck(name, fn) {
    if (!enabled(name)) return;
    try { fn(); } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: name, message: '检查 ' + name + ' 执行失败：' + msgOf(e) }); }
  }

  // ---------- 基础数据 ----------
  let rawComps = [];
  try { rawComps = (await eda.pcb_PrimitiveComponent.getAll()) || []; } catch (e) { return fail('CANVAS_API_UNAVAILABLE', '读取 PCB 元件失败：' + msgOf(e) + canvasHint(e), await snapshot()); }
  const comps = [];
  const pads = [];
  for (const c of rawComps) {
    try {
      const id = c.getState_PrimitiveId();
      const designator = String(c.getState_Designator() || '');
      let box = null;
      try { const b = await eda.pcb_Primitive.getPrimitivesBBox([id]); if (b) box = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }; } catch (e) { W.push('bbox ' + designator + ': ' + msgOf(e)); }
      const rot = (() => { try { return num(c.getState_Rotation && c.getState_Rotation(), 0); } catch (e) { return 0; } })();
      const layer = (() => { try { return num(c.getState_Layer && c.getState_Layer(), 1); } catch (e) { return 1; } })();
      const footprint = (() => { try { return String((c.getState_FootprintName && c.getState_FootprintName()) || (c.getState_Footprint && c.getState_Footprint()) || ''); } catch (e) { return ''; } })();
      const rec = { id, designator, footprint, box, rotation: rot, layer, padCount: 0 };
      comps.push(rec);
      const padsRaw = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id).catch(() => [])) || [];
      rec.padCount = padsRaw.length;
      let unreadableCompPads = 0;
      for (const p of padsRaw) {
        const net = (() => { try { return p.getState_Net() || ''; } catch (e) { return ''; } })();
        let pg = padGeometry(p, { fallbackLayer: layer });
        if (!pg.valid && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
          const ppid = p.getState_PrimitiveId ? p.getState_PrimitiveId() : null;
          if (ppid) {
            const fb = await eda.pcb_Primitive.getPrimitivesBBox([ppid]).catch(() => null);
            if (fb && fb.maxX > fb.minX && fb.maxY > fb.minY) pg = padGeometry(p, { fallbackLayer: layer, fallbackBBox: fb });
          }
        }
        const x = pg.x != null ? pg.x : num(p.getState_X && p.getState_X(), 0);
        const y = pg.y != null ? pg.y : num(p.getState_Y && p.getState_Y(), 0);
        const padBox = pg.valid ? pg.bbox : null;
        const layerIds = Array.isArray(pg.layerIds) ? pg.layerIds : [];
        if (!pg.valid) unreadableCompPads += 1;
        pads.push({ comp: designator, compIndex: comps.length - 1, padNumber: (() => { try { return String(p.getState_PadNumber()); } catch (e) { return ''; } })(), net, x, y, box: padBox, layerIds });
      }
      if (unreadableCompPads > 0) {
        W.push('器件 ' + designator + ' 有 ' + unreadableCompPads + '/' + padsRaw.length + ' 个焊盘几何读不到真实尺寸，未使用默认尺寸替代');
      }
    } catch (e) { W.push('读取器件失败：' + msgOf(e)); }
  }
  if (!comps.length) return fail('NO_COMPONENTS', 'PCB 上没有器件：先 sync_to_pcb', await snapshot());

  let boardBox = null;
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    const ids = ((page && page.items) || []).map((it) => it.primitiveId).filter(Boolean);
    if (ids.length) { const b = await eda.pcb_Primitive.getPrimitivesBBox(ids); if (b) boardBox = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }; }
  } catch (e) { W.push('读取板框失败：' + msgOf(e)); }

  let activeCopper = [];
  let outerOz = num(P.board && P.board.baseCopperOz, 1);
  try {
    const ls = (await eda.pcb_Layer.getAllLayers()) || [];
    activeCopper = ls.filter((l) => (l.type === 'SIGNAL' || l.type === 'PLANE') && l.layerStatus !== 0).map((l) => l.id);
    if (eda.pcb_Layer && typeof eda.pcb_Layer.getStackup === 'function') {
      const st = await eda.pcb_Layer.getStackup().catch(() => null);
      if (st) outerOz = estimateOuterOz(st, outerOz);
    }
  } catch (e) { W.push('读取层信息失败：' + msgOf(e)); }
  const isCopper = (layer) => (!activeCopper.length || activeCopper.includes(layer));
  const fabMinWidth = outerOz >= 1.8 ? num(RV.minTraceWidth2ozMil, 6.3) : num(RV.minTraceWidth1ozMil, 4);
  const fabMinClear = outerOz >= 1.8 ? num(RV.minClearance2ozMil, 6.3) : num(RV.minClearance1ozMil, 4);

  let allNets = [];
    try { allNets = (await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName())) || []; } catch (e) { W.push('读取网络名失败：' + msgOf(e)); }
  let pours = [];
  try { pours = (await eda.pcb_PrimitivePour.getAll()) || []; } catch (e) { W.push('读取覆铜失败：' + msgOf(e)); }
  let vias = [];
  try { vias = (await eda.pcb_PrimitiveVia.getAll()) || []; } catch (e) { W.push('读取过孔失败：' + msgOf(e)); }
  let lines = [];
  try { lines = (await eda.pcb_PrimitiveLine.getAll()) || []; } catch (e) { W.push('读取走线失败：' + msgOf(e)); }
  let polylines = [];
  try { polylines = (await eda.pcb_PrimitivePolyline.getAll()) || []; } catch (e) { W.push('读取折线失败：' + msgOf(e)); }
  let rats = { total: 0, length: 0, byNet: new Map() };
  try { rats = await readRatlines(); } catch (e) { W.push('读取飞线失败：' + msgOf(e)); }

  // ---------- 走线几何读取 ----------
  const segs = []; // {net, layer, x1,y1,x2,y2, width, pid, kind}
  const angleChains = []; // {net, layer, points, pid}
  const skipped = { polysComplex: 0, polysNoCal: 0 };
  for (const o of lines) {
    try {
      const layer = num(o.getState_Layer(), 0); if (!isCopper(layer)) continue;
      const net = o.getState_Net() || ''; if (!net) continue;
      segs.push({ net, layer, x1: num(o.getState_StartX(), 0), y1: num(o.getState_StartY(), 0), x2: num(o.getState_EndX(), 0), y2: num(o.getState_EndY(), 0), width: num(o.getState_LineWidth(), 0), pid: o.getState_PrimitiveId(), kind: 'line' });
    } catch (e) { W.push('读取直线失败：' + msgOf(e)); }
  }
  // 折线：先校准多边形源坐标到 PCB 坐标（源可能是 SVG Y 向下；用图元 bbox 自动校准符号/偏移）
  let cal = null;
  for (const o of polylines) {
    if (cal) break;
    try {
      const src = (o.getState_Polygon && o.getState_Polygon()) ? o.getState_Polygon().getSource() : null;
      const parsed = polySourcePoints(src);
      if (parsed.complex || parsed.points.length < 2) { skipped.polysComplex += 1; continue; }
      const b = await eda.pcb_Primitive.getPrimitivesBBox([o.getState_PrimitiveId()]);
      if (!b) continue;
      const xs = parsed.points.map((p) => p.x), ys = parsed.points.map((p) => p.y);
      const rawCx = (Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2;
      const rawCy = (Math.min.apply(null, ys) + Math.max.apply(null, ys)) / 2;
      const bbCx = (b.minX + b.maxX) / 2, bbCy = (b.minY + b.maxY) / 2;
      const ySign = Math.abs(bbCy - rawCy) <= Math.abs(bbCy + rawCy) ? 1 : -1;
      cal = { sample: o.getState_PrimitiveId(), xOff: bbCx - rawCx, ySign, yOff: bbCy - ySign * rawCy };
    } catch (e) { /* 继续尝试下一个 */ }
  }
  if (polylines.length && !cal) { skipped.polysNoCal = polylines.length; W.push('无法校准折线坐标（getSource/getPrimitivesBBox 失败），已跳过折线几何检查；请用 run_drc 复核'); }
  if (cal) {
    for (const o of polylines) {
      try {
        const layer = num(o.getState_Layer(), 0); if (!isCopper(layer)) continue;
        const net = o.getState_Net() || ''; if (!net) continue;
        const src = (o.getState_Polygon && o.getState_Polygon()) ? o.getState_Polygon().getSource() : null;
        const parsed = polySourcePoints(src);
        if (parsed.complex || parsed.points.length < 2) { if (!parsed.complex) skipped.polysNoCal += 1; else skipped.polysComplex += 1; continue; }
        const pts = parsed.points.map((p) => ({ x: p.x + cal.xOff, y: cal.ySign * p.y + cal.yOff }));
        const width = num(o.getState_LineWidth(), 0), pid = o.getState_PrimitiveId();
        if (!parsed.hasArc) angleChains.push({ net, layer, points: pts, pid });
        for (let i = 0; i + 1 < pts.length; i += 1) {
          const a = pts[i], b = pts[i + 1];
          if (Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6) continue;
          segs.push({ net, layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y, width, pid, kind: parsed.hasArc ? 'polyArc' : 'poly' });
        }
      } catch (e) { W.push('读取折线失败：' + msgOf(e)); }
    }
  }
  let arcsCount = 0;
  try {
    const rawArcs = (eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.getAll === 'function') ? ((await eda.pcb_PrimitiveArc.getAll()) || []) : [];
    arcsCount = rawArcs.length;
    for (const a of rawArcs) {
      try {
        const layer = num(a.getState_Layer && a.getState_Layer(), 0); if (!isCopper(layer)) continue;
        const net = (a.getState_Net && a.getState_Net()) || ''; if (!net) continue;
        const width = num(a.getState_LineWidth && a.getState_LineWidth(), 0);
        const pid = a.getState_PrimitiveId ? a.getState_PrimitiveId() : null;
        const sx = num(a.getState_StartX && a.getState_StartX(), NaN);
        const sy = num(a.getState_StartY && a.getState_StartY(), NaN);
        const ex = num(a.getState_EndX && a.getState_EndX(), NaN);
        const ey = num(a.getState_EndY && a.getState_EndY(), NaN);
        const sweep = num(a.getState_ArcAngle && a.getState_ArcAngle(), NaN);
        let pts = [];
        if (isFinite(sx) && isFinite(sy) && isFinite(ex) && isFinite(ey) && isFinite(sweep)) {
          pts = arcChordPoints(sx, sy, ex, ey, sweep, 18);
        } else {
          const cx = num(a.getState_CenterX && a.getState_CenterX(), NaN);
          const cy = num(a.getState_CenterY && a.getState_CenterY(), NaN);
          const r = num(a.getState_Radius && a.getState_Radius(), NaN);
          const a0 = num(a.getState_StartAngle && a.getState_StartAngle(), NaN);
          const a1 = num(a.getState_EndAngle && a.getState_EndAngle(), NaN);
          if (isFinite(cx) && isFinite(cy) && isFinite(r) && r > 0 && isFinite(a0) && isFinite(a1)) {
            const diff = a1 - a0;
            const steps = Math.max(2, Math.min(24, Math.ceil(Math.abs(diff) / 18)));
            for (let k = 0; k <= steps; k += 1) {
              const rad = (a0 + diff * (k / steps)) * Math.PI / 180;
              pts.push({ x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) });
            }
          }
        }
        for (let i = 0; i + 1 < pts.length; i += 1) {
          if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) < 1e-6) continue;
          segs.push({ net, layer, x1: pts[i].x, y1: pts[i].y, x2: pts[i + 1].x, y2: pts[i + 1].y, width, pid, kind: 'arc' });
        }
      } catch (e) { markPartial('部分圆弧几何不可读', 'arc-geometry'); }
    }
  } catch (e) {
    if (eda.pcb_PrimitiveArc && typeof eda.pcb_PrimitiveArc.getAll === 'function') markPartial('圆弧数据读取失败', 'arc-geometry');
  }

  // ---------- 预计算：每网络走线长度 / 过孔点 ----------
  const viaPts = [];
  const viaCountByNet = new Map();
  for (const v of vias) {
    try {
      const net = v.getState_Net() || '';
      const rec = { net, x: num(v.getState_X(), 0), y: num(v.getState_Y(), 0), pid: v.getState_PrimitiveId() };
      viaPts.push(rec);
      if (net) viaCountByNet.set(net, (viaCountByNet.get(net) || 0) + 1);
    } catch (e) { markPartial('部分过孔几何不可读', 'via-geometry'); }
  }
  const lengthByNet = new Map();
  for (const s of segs) {
    const d = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    lengthByNet.set(s.net, (lengthByNet.get(s.net) || 0) + d);
  }

  // ---------- 1) 拐角检查 ----------
  const angleFindings = { acute: [], right: [] };
  function pushAngle(kind, net, layer, point, turn, pid) {
    const f = { category: kind === 'acute' ? 'acuteAngle' : 'rightAngle', severity: kind === 'acute' ? 'error' : (RT.forbidRightAngle === true ? 'error' : 'warning'), net, layer, point: { x: round(point.x), y: round(point.y) }, turnDeg: round(turn, 1), interiorDeg: round(180 - turn, 1), primitiveId: pid };
    if (enabled(f.category)) addFinding(f);
  }
  try {
    if (enabled('acuteAngle') || enabled('rightAngle')) {
      const EPS = 2.2;
      // 折线顶点
      for (const ch of angleChains) {
        for (let i = 1; i + 1 < ch.points.length; i += 1) {
          const turn = vAngle(ch.points[i - 1], ch.points[i], ch.points[i + 1]);
          if (turn == null) continue;
          if (turn > 90 + EPS) pushAngle('acute', ch.net, ch.layer, ch.points[i], turn, ch.pid);
          else if (Math.abs(turn - 90) <= EPS) pushAngle('right', ch.net, ch.layer, ch.points[i], turn, ch.pid);
        }
      }
      // 直线端点连接图（每个 net+layer 独立）
      const nodes = new Map();
      for (let si = 0; si < segs.length; si += 1) {
        const s = segs[si]; if (s.kind !== 'line') continue;
        for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) {
          const key = s.net + '|' + s.layer + '|' + Math.round(x) + '|' + Math.round(y);
          let n = nodes.get(key);
          if (!n) { n = { point: { x, y }, segs: [] }; nodes.set(key, n); }
          n.segs.push(s);
        }
      }
      const farOf = (s, pt) => {
        const d1 = Math.hypot(s.x1 - pt.x, s.y1 - pt.y), d2 = Math.hypot(s.x2 - pt.x, s.y2 - pt.y);
        return d1 > d2 ? { x: s.x1, y: s.y1 } : { x: s.x2, y: s.y2 };
      };
      // v5.1：辅助判定交点是否落在同网同层（或通孔）焊盘铜皮内部 —— 焊盘内无酸蚀陷阱
      const nodeInsideSameNetPad = (pt, net, layer) => pads.some((p) => {
        if (!p.box) return false;
        if (p.net && net && p.net !== net) return false;
        if (p.layer !== 12 && p.layer !== layer && !(Array.isArray(p.layerIds) && (p.layerIds.includes(layer) || p.layerIds.includes(12)))) return false;
        return pointInBox(pt, p.box, 0.5);
      });
      for (const n of nodes.values()) {
        if (n.segs.length < 2) continue;
        // 覆盖 2 线拐点与 3+ 线 T/Y 型分支节点（捕抓开阔铜区 T 型锐角酸蚀陷阱；焊盘中心内豁免）
        const inPad = nodeInsideSameNetPad(n.point, n.segs[0].net, n.segs[0].layer);
        for (let i = 0; i < n.segs.length; i += 1) {
          for (let j = i + 1; j < n.segs.length; j += 1) {
            const s1 = n.segs[i], s2 = n.segs[j];
            if (s1.pid === s2.pid) continue;
            const turn = vAngle(farOf(s1, n.point), n.point, farOf(s2, n.point));
            if (turn == null) continue;
            if (turn > 90 + EPS) {
              if (inPad) continue;
              pushAngle('acute', s1.net, s1.layer, n.point, turn, s1.pid + '+' + s2.pid);
            } else if (n.segs.length === 2 && Math.abs(turn - 90) <= EPS) {
              pushAngle('right', s1.net, s1.layer, n.point, turn, s1.pid + '+' + s2.pid);
            }
          }
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'angle', message: '拐角检查失败：' + msgOf(e) }); }

  // ---------- 2) 线宽（含 1oz/2oz 工艺极限动态核对 + v5.1 密脚短距离颈缩识别） ----------
  try {
    if (enabled('traceWidth')) {
      const neckMin = Math.max(fabMinWidth, num(RV.neckDownMinMil, 6));
      const neckMaxLen = num(RV.neckDownMaxLenMil, 60);
      const byNet = new Map();
      for (const s of segs) {
        const cur = byNet.get(s.net) || { minWidth: Infinity, maxWidth: 0, count: 0, narrowSegs: [] };
        cur.count += 1;
        if (s.width < cur.minWidth) cur.minWidth = s.width;
        if (s.width > cur.maxWidth) cur.maxWidth = s.width;
        cur.narrowSegs.push(s);
        byNet.set(s.net, cur);
      }
      const padIsFinePitch = (p, target) => {
        if (!p || !p.box) return false;
        const pw = p.box.maxX - p.box.minX, ph = p.box.maxY - p.box.minY;
        if (Math.min(pw, ph) < target - 0.5) return true;
        return pads.some((q) => q !== p && q.comp === p.comp && Math.hypot(q.x - p.x, q.y - p.y) > 0.5 && Math.hypot(q.x - p.x, q.y - p.y) < target + fabMinClear * 2);
      };
      // v5.9.3：支持密脚多段短颈缩链（如 0.5mm 脚引出 + 45° 短折进过孔，总长 <= neckMaxLen 且起点落于密脚焊盘）
      const allValidFinePitchNeckChains = (net, narrowList, target) => {
        if (!narrowList.length) return false;
        if (narrowList.some((s) => s.width < neckMin - 0.05)) return false;
        const finePads = pads.filter((p) => p.net === net && p.box && padIsFinePitch(p, target));
        if (!finePads.length) return false;
        const touchesFinePad = (s) => finePads.some((p) =>
          pointInBox({ x: s.x1, y: s.y1 }, p.box, 4) || pointInBox({ x: s.x2, y: s.y2 }, p.box, 4)
        );
        const segsConnected = (a, b) => {
          if (a.layer !== b.layer) return false;
          const ptsA = [[a.x1, a.y1], [a.x2, a.y2]], ptsB = [[b.x1, b.y1], [b.x2, b.y2]];
          for (const [ax, ay] of ptsA) {
            for (const [bx, by] of ptsB) {
              if (Math.hypot(ax - bx, ay - by) <= 2.5) return true;
            }
          }
          return false;
        };
        const visited = new Array(narrowList.length).fill(false);
        for (let i = 0; i < narrowList.length; i += 1) {
          if (visited[i]) continue;
          const stack = [i];
          visited[i] = true;
          const comp = [];
          while (stack.length) {
            const cur = stack.pop();
            comp.push(narrowList[cur]);
            for (let j = 0; j < narrowList.length; j += 1) {
              if (!visited[j] && segsConnected(narrowList[cur], narrowList[j])) {
                visited[j] = true;
                stack.push(j);
              }
            }
          }
          const chainLen = comp.reduce((acc, s) => acc + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);
          if (chainLen > neckMaxLen + 0.05 || !comp.some(touchesFinePad)) return false;
        }
        return true;
      };
      // v6.0：4+ 层内层铺铜扇出（SMD 焊盘 → 过孔 ≤100mil 且 ≥10mil）与 2 脚采样/指示电阻二极管支路降级为 warning，消除实板误红
      const isMultiLayer = activeCopper.length >= 4;
      const innerPourNets = new Set();
      for (const pr of pours) {
        try {
          const pl = num(pr.getState_Layer && pr.getState_Layer(), 0);
          const pn = String((pr.getState_Net && pr.getState_Net()) || '');
          if (pn && pl !== 1 && pl !== 2 && pl > 0) innerPourNets.add(pn);
        } catch (e) { /* ignore */ }
      }
      const compPadCountMap = new Map(comps.map((c) => [c.designator, c.padCount]));
      const planeFanoutMin = Math.max(fabMinWidth, num(RV.planeFanoutMinMil, 10));
      const planeFanoutMaxLen = num(RV.planeFanoutMaxLenMil, 100);
      const lowCurMin = Math.max(fabMinWidth, num(RV.lowCurrentBranchMinMil, 8));
      const lowCurMaxLen = num(RV.lowCurrentBranchMaxLenMil, 300);
      const segsConnectedSimple = (a, b) => {
        if (a.layer !== b.layer) return false;
        const ptsA = [[a.x1, a.y1], [a.x2, a.y2]], ptsB = [[b.x1, b.y1], [b.x2, b.y2]];
        for (const [ax, ay] of ptsA) for (const [bx, by] of ptsB) if (Math.hypot(ax - bx, ay - by) <= 2.5) return true;
        return false;
      };
      const splitChains = (list) => {
        const visited = new Array(list.length).fill(false);
        const chains = [];
        for (let i = 0; i < list.length; i += 1) {
          if (visited[i]) continue;
          const stack = [i], comp = []; visited[i] = true;
          while (stack.length) {
            const cur = stack.pop(); comp.push(list[cur]);
            for (let j = 0; j < list.length; j += 1) {
              if (!visited[j] && segsConnectedSimple(list[cur], list[j])) { visited[j] = true; stack.push(j); }
            }
          }
          chains.push(comp);
        }
        return chains;
      };
      const allValidPlaneFanout = (net, narrowList) => {
        if (!isMultiLayer || !innerPourNets.has(net) || !narrowList.length) return false;
        if (narrowList.some((s) => s.width < planeFanoutMin - 0.05)) return false;
        const netPads = pads.filter((p) => p.net === net);
        const netVias = viaPts.filter((v) => v.net === net);
        if (!netPads.length || !netVias.length) return false;
        const touchesPad = (s) => netPads.some((p) =>
          (p.box && (pointInBox({ x: s.x1, y: s.y1 }, p.box, 4) || pointInBox({ x: s.x2, y: s.y2 }, p.box, 4)))
          || Math.hypot(s.x1 - p.x, s.y1 - p.y) <= 8 || Math.hypot(s.x2 - p.x, s.y2 - p.y) <= 8
        );
        const touchesVia = (s) => netVias.some((v) => Math.hypot(s.x1 - v.x, s.y1 - v.y) <= 4 || Math.hypot(s.x2 - v.x, s.y2 - v.y) <= 4);
        for (const chain of splitChains(narrowList)) {
          const len = chain.reduce((acc, s) => acc + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);
          if (len > planeFanoutMaxLen + 0.05) return false;
          if (!chain.some(touchesPad) || !chain.some(touchesVia)) return false;
        }
        return true;
      };
      const allValidLowCurrentBranch = (net, narrowList) => {
        if (!narrowList.length) return false;
        if (narrowList.some((s) => s.width < lowCurMin - 0.05)) return false;
        const branchPads = pads.filter((p) => p.net === net && (compPadCountMap.get(p.comp) || 0) <= 2 && /^(R|LED|D|FB)\d/i.test(p.comp));
        if (!branchPads.length) return false;
        const touchesBranchPad = (s) => branchPads.some((p) =>
          (p.box && (pointInBox({ x: s.x1, y: s.y1 }, p.box, 4) || pointInBox({ x: s.x2, y: s.y2 }, p.box, 4)))
          || Math.hypot(s.x1 - p.x, s.y1 - p.y) <= 8 || Math.hypot(s.x2 - p.x, s.y2 - p.y) <= 8
        );
        for (const chain of splitChains(narrowList)) {
          const len = chain.reduce((acc, s) => acc + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);
          if (len > lowCurMaxLen + 0.05 || !chain.some(touchesBranchPad)) return false;
        }
        return true;
      };
      for (const [net, info] of byNet) {
        const cls = classifyNet(net);
        const target = Math.max(targetWidth(cls), fabMinWidth);
        const belowFab = info.minWidth < fabMinWidth - 0.05;
        if (info.minWidth < target - 0.05) {
          const narrowList = info.narrowSegs.filter((s) => s.width < target - 0.05);
          const allValidNeck = !belowFab && (cls === 'power' || cls === 'ground')
            && allValidFinePitchNeckChains(net, narrowList, target);
          const allPlaneFanout = !belowFab && !allValidNeck && (cls === 'power' || cls === 'ground')
            && allValidPlaneFanout(net, narrowList);
          const allLowCurBranch = !belowFab && !allValidNeck && !allPlaneFanout && (cls === 'power' || cls === 'highCurrent')
            && allValidLowCurrentBranch(net, narrowList);
          const downgraded = allValidNeck || allPlaneFanout || allLowCurBranch;
          const sev = belowFab ? 'error' : (downgraded ? 'warning' : (cls !== 'signal' && cls !== 'lowSpeed' ? 'error' : 'warning'));
          const finding = {
            category: 'traceWidth', severity: sev,
            net, netClass: cls, minWidthMil: round(info.minWidth), targetWidthMil: round(target), fabMinWidthMil: fabMinWidth, outerOz, segmentCount: info.count,
            message: allValidNeck
              ? '网络 ' + net + ' 在密脚焊盘处存在短距离颈缩（' + round(info.minWidth) + 'mil，' + narrowList.length + ' 段，≤' + neckMaxLen + 'mil < ' + cls + ' 目标 ' + round(target) + 'mil，已降级为 warning）'
              : (allPlaneFanout
                ? '网络 ' + net + ' 为 4+ 层内层铜皮短扇出线（' + round(info.minWidth) + 'mil，' + narrowList.length + ' 段，≤' + planeFanoutMaxLen + 'mil 直连内层过孔，已降级为 warning）'
                : (allLowCurBranch
                  ? '网络 ' + net + ' 窄段均接入 2 脚采样/指示/滤波支路器件（' + round(info.minWidth) + 'mil，' + narrowList.length + ' 段，已降级为 warning，请确认该支路小电流）'
                  : '网络 ' + net + ' 最小线宽 ' + round(info.minWidth) + 'mil < ' + (belowFab ? outerOz + 'oz 工艺极限 ' + fabMinWidth : cls + ' 目标 ' + round(target)) + 'mil')),
          };
          if (allValidNeck) finding.subType = 'neckDown';
          else if (allPlaneFanout) finding.subType = 'planeFanout';
          else if (allLowCurBranch) finding.subType = 'lowCurrentBranch';
          addFinding(finding);
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'traceWidth', message: '线宽检查失败：' + msgOf(e) }); }

  // ---------- 2b) 同层异网线距检查（edge-to-edge） ----------
  try {
    if (enabled('traceClearance') && segs.length > 1) {
      const minClr = fabMinClear;
      for (let i = 0; i < segs.length; i += 1) {
        const a = segs[i];
        for (let j = i + 1; j < segs.length; j += 1) {
          const b = segs[j];
          if (a.net === b.net || a.layer !== b.layer) continue;
          const pad = (a.width + b.width) / 2 + minClr;
          if (Math.max(a.x1, a.x2) + pad < Math.min(b.x1, b.x2) || Math.max(b.x1, b.x2) + pad < Math.min(a.x1, a.x2)) continue;
          if (Math.max(a.y1, a.y2) + pad < Math.min(b.y1, b.y2) || Math.max(b.y1, b.y2) + pad < Math.min(a.y1, a.y2)) continue;
          const centerDist = segSegDist(a, b);
          if (centerDist === 0) continue; // 相交由 short 报
          const edgeGap = centerDist - (a.width + b.width) / 2;
          if (edgeGap > 0 && edgeGap < minClr - 0.05) {
            addFinding({ category: 'traceClearance', severity: 'warning', nets: [a.net, b.net], layer: a.layer, clearanceMil: round(edgeGap, 2), minClearanceMil: minClr, outerOz, primitives: [a.pid, b.pid], message: '网络 ' + a.net + ' 与 ' + b.net + ' 在层 ' + a.layer + ' 边缘线距 ' + round(edgeGap, 2) + 'mil < ' + minClr + 'mil（' + outerOz + 'oz 工艺下限）' });
          }
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'traceClearance', message: '线距检查失败：' + msgOf(e) }); }

  // ---------- 3) 飞线 ----------
  try {
    if (enabled('ratline')) {
      for (const [net, info] of rats.byNet) {
        if (!info.count) continue;
        addFinding({ category: 'ratline', severity: 'error', net, count: info.count, length: round(info.length), message: '网络 ' + net + ' 仍有 ' + info.count + ' 条飞线（长度 ' + round(info.length) + 'mil）' });
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'ratline', message: '飞线检查失败：' + msgOf(e) }); }

  // ---------- 4) 去耦（严格限 2 脚电源+地真去耦）/ 晶振与负载电容 ----------
  const icPads = [];
  const padsByComp = new Map();
  for (const p of pads) {
    if (matchAny(PL.icPatterns, p.comp)) icPads.push(p);
    const arr = padsByComp.get(p.comp) || [];
    arr.push(p); padsByComp.set(p.comp, arr);
  }
  const layersByNet = new Map();
  for (const s of segs) {
    let st = layersByNet.get(s.net);
    if (!st) { st = new Set(); layersByNet.set(s.net, st); }
    st.add(s.layer);
  }
  try {
    if (enabled('decoupling')) {
      const limit = num(PL.decouplingMaxDistanceMil, 100);
      for (const [compName, cpads] of padsByComp.entries()) {
        if (!matchAny(PL.decouplingPatterns, compName) || cpads.length > 2) continue;
        const hasGnd = cpads.some((x) => classifyNet(x.net) === 'ground');
        if (!hasGnd) continue;
        for (const p of cpads) {
          const cls = classifyNet(p.net);
          if (cls !== 'power' && cls !== 'highCurrent') continue;
          let best = null;
          for (const ip of icPads) {
            if (ip.net !== p.net || ip.comp === p.comp) continue;
            const d = Math.hypot(ip.x - p.x, ip.y - p.y);
            if (!best || d < best.d) best = { d, ip };
          }
          if (best && best.d > limit) {
            addFinding({ category: 'decoupling', severity: 'warning', component: p.comp, ic: best.ip.comp, net: p.net, distanceMil: round(best.d), limitMil: limit, message: '去耦 ' + p.comp + ' 到 ' + best.ip.comp + ' 的 ' + p.net + ' 焊盘距离 ' + round(best.d) + 'mil > ' + limit + 'mil' });
          }
        }
      }
      // v3.3：每个 IC 电源脚附近至少应有一只跨接该电源与 GND 的 2 脚去耦电容。
      // 只查「整条电源网上完全找不到 2 脚去耦电容」的缺失；已有电容但距离过远由上一条距离检查负责。
      const decoupCaps = [];
      for (const [compName, cpads] of padsByComp.entries()) {
        if (!matchAny(PL.decouplingPatterns, compName) || cpads.length !== 2) continue;
        if (!cpads.some((x) => classifyNet(x.net) === 'ground')) continue;
        const pwrPad = cpads.find((x) => { const c = classifyNet(x.net); return c === 'power' || c === 'highCurrent'; });
        if (pwrPad) decoupCaps.push({ comp: compName, net: pwrPad.net, x: pwrPad.x, y: pwrPad.y });
      }
      const missingSeen = new Set();
      for (const ic of comps) {
        if (!matchAny(PL.icPatterns, ic.designator)) continue;
        const icpads = padsByComp.get(ic.designator) || [];
        const pwrPins = icpads.filter((p) => { const c = classifyNet(p.net); return !!p.net && (c === 'power' || c === 'highCurrent'); });
        for (const net of Array.from(new Set(pwrPins.map((p) => p.net)))) {
          if (missingSeen.has(ic.designator + '|' + net)) continue;
          missingSeen.add(ic.designator + '|' + net);
          if (decoupCaps.some((c) => c.net === net)) continue;
          addFinding({ category: 'decoupling', severity: 'warning', subType: 'missingNearPowerPin', component: ic.designator, net, powerPins: pwrPins.filter((p) => p.net === net).length, limitMil: limit, message: 'IC ' + ic.designator + ' 的电源脚 ' + net + ' 附近没有找到跨接该电源与 GND 的 2 脚去耦电容；每个电源引脚应配一只去耦电容并紧贴引脚放置' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'decoupling', message: '去耦距离检查失败：' + msgOf(e) }); }
  try {
    if (enabled('crystal')) {
      const limit = num(PL.crystalMaxDistanceMil, 150);
      const lcLimit = num(RV.crystalLoadCapMaxDistanceMil, num(PL.crystalLoadCapMaxDistanceMil, 120));
      const seen = new Set();
      const xtalNets = new Map();
      for (const p of pads) {
        if (!matchAny(PL.crystalPatterns, p.comp)) continue;
        const cls = classifyNet(p.net);
        if (p.net && cls !== 'ground' && cls !== 'power' && cls !== 'highCurrent') {
          const arr = xtalNets.get(p.net) || [];
          arr.push(p); xtalNets.set(p.net, arr);
        }
        let best = null;
        for (const ip of icPads) {
          if (ip.net !== p.net || ip.comp === p.comp || !p.net) continue;
          const d = Math.hypot(ip.x - p.x, ip.y - p.y);
          if (!best || d < best.d) best = { d, ip };
        }
        if (best && best.d > limit && !seen.has(p.comp)) {
          seen.add(p.comp);
          addFinding({ category: 'crystal', severity: 'warning', component: p.comp, ic: best.ip.comp, net: p.net, distanceMil: round(best.d), limitMil: limit, message: '晶振 ' + p.comp + ' 到 ' + best.ip.comp + ' 的距离 ' + round(best.d) + 'mil > ' + limit + 'mil' });
        }
      }
      // 晶振负载电容到晶振距离检查
      for (const [compName, cpads] of padsByComp.entries()) {
        if (!matchAny(PL.decouplingPatterns, compName) || cpads.length > 2) continue;
        if (!cpads.some((x) => classifyNet(x.net) === 'ground')) continue;
        for (const p of cpads) {
          const xpads = xtalNets.get(p.net);
          if (!xpads || !xpads.length) continue;
          let best = null;
          for (const xp of xpads) {
            const d = Math.hypot(xp.x - p.x, xp.y - p.y);
            if (!best || d < best.d) best = { d, xp };
          }
          if (best && best.d > lcLimit) {
            addFinding({ category: 'crystal', severity: 'warning', component: compName, crystal: best.xp.comp, net: p.net, distanceMil: round(best.d), limitMil: lcLimit, message: '晶振负载电容 ' + compName + ' 到 ' + best.xp.comp + ' 距离 ' + round(best.d) + 'mil > ' + lcLimit + 'mil' });
          }
        }
      }
      // v3.3：晶振网络的总走线长（含多段折线）——晶振「紧贴 MCU、走线越短越好」
      const traceMax = num(RV.crystalTraceMaxLengthMil, 400);
      if (traceMax > 0) {
        for (const [xn] of xtalNets.entries()) {
          const len = lengthByNet.get(xn) || 0;
          if (len > traceMax) {
            addFinding({ category: 'crystal', severity: 'warning', subType: 'traceLength', net: xn, lengthMil: round(len), limitMil: traceMax, message: '晶振网络 ' + xn + ' 总走线长 ' + round(len) + 'mil > ' + traceMax + 'mil；晶振应紧贴 MCU，走线越短越好' });
          }
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'crystal', message: '晶振距离检查失败：' + msgOf(e) }); }

  // ---------- 4a) 模拟地 / 数字地单点桥接（v3.3） ----------
  try {
    if (enabled('analogGround')) {
      const agList = Array.isArray(NP.analogGround) && NP.analogGround.length ? NP.analogGround : ['^AGND', '^GNDA', '^ANALOG_?GND', '^GND_?ANALOG'];
      const dgList = Array.isArray(NP.digitalGround) && NP.digitalGround.length ? NP.digitalGround : ['^DGND', '^GNDD', '^DIGITAL_?GND', '^GND_?DIG'];
      const names = Array.from(new Set(pads.map((p) => p.net).concat(allNets).filter(Boolean)));
      const analogNets = names.filter((n) => matchAny(agList, n) && !matchAny(dgList, n));
      const digitalNets = names.filter((n) => matchAny(dgList, n));
      if (analogNets.length && digitalNets.length) {
        const aSet = new Set(analogNets), dSet = new Set(digitalNets);
        const bridges = [];
        for (const [compName, cpads] of padsByComp.entries()) {
          if (cpads.some((p) => aSet.has(p.net)) && cpads.some((p) => dSet.has(p.net))) bridges.push(compName);
        }
        if (!bridges.length) {
          addFinding({ category: 'analogGround', severity: 'warning', subType: 'missingBridge', analogNets, digitalNets, message: '存在独立的模拟地（' + analogNets.join('、') + '）与数字地（' + digitalNets.join('、') + '），但没找到跨接两者的单点桥接器件（0Ω/磁珠/Net-Tie）。请确认是否在 ADC 或电源处单点连接；若本来就是同一地，请检查网名是否误分。' });
        } else if (bridges.length > 1) {
          addFinding({ category: 'analogGround', severity: 'warning', subType: 'multiBridge', analogNets, digitalNets, bridges, message: '模拟地与数字地之间有 ' + bridges.length + ' 个器件/位置跨接（' + bridges.join('、') + '）；确认是有意的单点桥接，避免形成多点接地环路。' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'analogGround', message: '模拟地/数字地桥接检查失败：' + msgOf(e) }); }

  // ---------- 4b) 分类禁布器件下方（支持 antenna/crystal/inductor 分层策略；v5.9.3 innerBodyOnly 精准口径） ----------
  try {
    if (enabled('keepout')) {
      const cats = KO.categories && isObj(KO.categories) ? KO.categories : null;
      const legacyMargin = num(KO.marginMil, 20);
      const resolveKoPolicy = (des, compRec) => {
        if (cats) {
          for (const [catName, cfg] of Object.entries(cats)) {
            if (catName === 'mountingHole') continue;
            if (cfg && matchAny(cfg.patterns, des)) {
              // v6.0：防止 ^L\d 误命中 14-pin RJ45/多脚连接器（如 L8）
              if (catName === 'inductor' && compRec) {
                const maxPads = num(cfg.maxPads, 4);
                const exFp = Array.isArray(cfg.excludeFootprintPatterns) && cfg.excludeFootprintPatterns.length
                  ? cfg.excludeFootprintPatterns : ['RJ45', 'JACK', 'CONN', 'USB', 'HEADER', 'FPC', 'CARD', 'HDMI', 'DB9'];
                if (compRec.padCount > maxPads) continue;
                if (compRec.footprint && matchAny(exFp, compRec.footprint)) continue;
              }
              const ls = cfg.layers === 'all' ? (activeCopper.length ? activeCopper : [1, 2]) : (Array.isArray(cfg.layers) ? cfg.layers.map(layerIdOf).filter((x) => x != null) : [1, 2]);
              return {
                category: catName,
                margin: num(cfg.marginMil, legacyMargin),
                layers: new Set(ls),
                innerBodyOnly: cfg.innerBodyOnly === true,
                padGapMil: num(cfg.padGapMil, cfg.innerBodyOnly === true ? 12 : 0),
              };
            }
          }
        }
        if (KO.componentPatterns && KO.componentPatterns.length && matchAny(KO.componentPatterns, des)) {
          if (/^L\d/i.test(String(des || '')) && compRec && (compRec.padCount > 4 || (compRec.footprint && /RJ45|JACK|CONN|USB|HEADER|FPC|CARD|HDMI|DB9/i.test(compRec.footprint)))) return null;
          const ls = Array.isArray(KO.layers) ? KO.layers.map(layerIdOf).filter((x) => x != null) : [1, 2];
          return { category: 'legacy', margin: legacyMargin, layers: new Set(ls), innerBodyOnly: false, padGapMil: 0 };
        }
        return null;
      };
      // 读取画布上已显式建立的 KEEPOUT_<des>_* 区域框（v5.9.3：innerBodyOnly 优先按真实禁布区校核，不再盲目外扩 15mil 误报）
      const explicitKeepoutsByComp = new Map();
      if (eda.pcb_PrimitiveRegion && typeof eda.pcb_PrimitiveRegion.getAll === 'function') {
        const regs = (await eda.pcb_PrimitiveRegion.getAll().catch(() => [])) || [];
        for (const r of regs) {
          try {
            const rn = String((r.getState_RegionName && r.getState_RegionName()) || '');
            const m = rn.match(/^KEEPOUT_([^_]+)_/i);
            if (!m) continue;
            const lyr = num(r.getState_Layer && r.getState_Layer(), 0);
            let rbox = null;
            const polyObj = (r.getState_ComplexPolygon && r.getState_ComplexPolygon()) || (r.getState_Polygon && r.getState_Polygon()) || null;
            const src = polyObj && typeof polyObj.getSource === 'function' ? polyObj.getSource() : (Array.isArray(polyObj) ? polyObj : null);
            if (Array.isArray(src) && String(src[0]).toUpperCase() === 'R' && src.length >= 5) {
              const rx = Number(src[1]), rTop = Number(src[2]), rw = Number(src[3]), rh = Number(src[4]);
              if ([rx, rTop, rw, rh].every(isFinite) && rw > 0 && rh > 0) {
                rbox = { minX: rx, maxX: rx + rw, minY: rTop - rh, maxY: rTop };
              }
            }
            if (!rbox && eda.pcb_Primitive && typeof eda.pcb_Primitive.getPrimitivesBBox === 'function') {
              const rid = r.getState_PrimitiveId && r.getState_PrimitiveId();
              if (rid) {
                const b = await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null);
                if (b && b.maxX > b.minX && b.maxY > b.minY) rbox = b;
              }
            }
            if (rbox && lyr) {
              const desKey = m[1];
              if (!explicitKeepoutsByComp.has(desKey)) explicitKeepoutsByComp.set(desKey, new Map());
              explicitKeepoutsByComp.get(desKey).set(lyr, rbox);
            }
          } catch (e) { /* ignore single region */ }
        }
      }
      const innerBodyFallbackBox = (compBox, ownPads) => {
        if (!ownPads.length) return compBox;
        let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
        for (const p of ownPads) {
          if (!p.box) continue;
          if (p.box.minX < pMinX) pMinX = p.box.minX;
          if (p.box.maxX > pMaxX) pMaxX = p.box.maxX;
          if (p.box.minY < pMinY) pMinY = p.box.minY;
          if (p.box.maxY > pMaxY) pMaxY = p.box.maxY;
        }
        if (!(pMinX < pMaxX && pMinY < pMaxY)) return compBox;
        const symSpan = (a0, a1, b0, b1) => {
          const pc = (a0 + a1) / 2, ph = (a1 - a0) / 2;
          const sh = Math.min(pc - b0, b1 - pc);
          const half = Math.max(ph, sh > ph ? sh : ph);
          return [Math.max(b0, pc - half), Math.min(b1, pc + half)];
        };
        const [minX, maxX] = symSpan(pMinX, pMaxX, compBox.minX, compBox.maxX);
        const [minY, maxY] = symSpan(pMinY, pMaxY, compBox.minY, compBox.maxY);
        return { minX, maxX, minY, maxY };
      };
      for (const c of comps) {
        if (!c.box) continue;
        const pol = resolveKoPolicy(c.designator, c);
        if (!pol) continue;
        const ownPads = pads.filter((p) => p.comp === c.designator && p.box);
        const ownNets = new Set(ownPads.map((p) => p.net).filter(Boolean));
        const touchesOwnPad = (s) => ownPads.some((p) => pointInBox({ x: s.x1, y: s.y1 }, p.box, 2) || pointInBox({ x: s.x2, y: s.y2 }, p.box, 2));
        // v5.1：豁免器件自身焊盘直接引出线及其 1 跳短扇出（<=80mil，同网同层）
        const ownExitPts = [];
        for (const s of segs) {
          if (ownNets.has(s.net) && touchesOwnPad(s)) {
            ownExitPts.push({ net: s.net, layer: s.layer, x: s.x1, y: s.y1 });
            ownExitPts.push({ net: s.net, layer: s.layer, x: s.x2, y: s.y2 });
          }
        }
        const isOwnExitStub = (s) => {
          if (!ownNets.has(s.net)) return false;
          if (touchesOwnPad(s)) return true;
          const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
          if (len > 80) return false;
          return ownExitPts.some((pt) => pt.net === s.net && pt.layer === s.layer && (
            Math.hypot(s.x1 - pt.x, s.y1 - pt.y) <= 2 || Math.hypot(s.x2 - pt.x, s.y2 - pt.y) <= 2
          ));
        };
        const explicitLayers = explicitKeepoutsByComp.get(c.designator) || null;
        const defaultBox = pol.innerBodyOnly
          ? innerBodyFallbackBox(c.box, ownPads)
          : { minX: c.box.minX - pol.margin, minY: c.box.minY - pol.margin, maxX: c.box.maxX + pol.margin, maxY: c.box.maxY + pol.margin };
        const boxForLayer = (lyr) => (pol.innerBodyOnly && explicitLayers && explicitLayers.has(lyr)) ? explicitLayers.get(lyr) : defaultBox;
        const hitSegs = [];
        for (const s of segs) {
          if (pol.layers.size && !pol.layers.has(s.layer)) continue;
          if (isOwnExitStub(s)) continue;
          if (segIntersectsBox(s, boxForLayer(s.layer))) hitSegs.push(s);
        }
        const viaCheckBoxes = pol.innerBodyOnly && explicitLayers && explicitLayers.size
          ? Array.from(explicitLayers.values())
          : [defaultBox];
        const hitVias = viaPts.filter((v) => viaCheckBoxes.some((vb) => pointInBox(v, vb, 1)) && !ownPads.some((p) => pointInBox(v, p.box, 2)));
        if (hitSegs.length || hitVias.length) {
          const usedMargin = pol.innerBodyOnly ? 0 : pol.margin;
          addFinding({
            category: 'keepout', severity: 'error', component: c.designator, keepoutCategory: pol.category, marginMil: usedMargin, innerBodyOnly: pol.innerBodyOnly,
            traceSegments: hitSegs.length, vias: hitVias.length,
            samples: hitSegs.slice(0, 3).map((s) => ({ net: s.net, layer: s.layer, x1: round(s.x1), y1: round(s.y1), x2: round(s.x2), y2: round(s.y2) })).concat(hitVias.slice(0, 2).map((v) => ({ net: v.net, via: true, x: round(v.x), y: round(v.y) }))),
            message: '禁布器件 ' + c.designator + '(' + pol.category + ') 下方有 ' + hitSegs.length + ' 段走线、' + hitVias.length + ' 个过孔（' + (pol.innerBodyOnly ? '内本体净空' : '放宽 ' + pol.margin + 'mil') + '）。',
          });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'keepout', message: '禁布器件检查失败：' + msgOf(e) }); }

  // ---------- 4c) 天线靠边/净空（豁免直接共享 RF 馈电网络的匹配网络器件） ----------
  try {
    if (enabled('antenna') && boardBox) {
      const maxEdge = num(RV.antennaMaxEdgeDistanceMil, 250);
      const clearance = num(RV.antennaComponentClearanceMil, 100);
      for (const c of comps) {
        if (!c.box || !matchAny(PL.antennaPatterns, c.designator)) continue;
        const dEdge = Math.min(c.box.minX - boardBox.minX, boardBox.maxX - c.box.maxX, c.box.minY - boardBox.minY, boardBox.maxY - c.box.maxY);
        if (dEdge > maxEdge) {
          addFinding({ category: 'antenna', severity: 'warning', component: c.designator, edgeDistanceMil: round(dEdge), limitMil: maxEdge, message: '天线 ' + c.designator + ' 离板边 ' + round(dEdge) + 'mil > ' + maxEdge + 'mil；天线应靠近板边并保留净空。' });
        }
        const rfNets = new Set((padsByComp.get(c.designator) || []).map((p) => p.net).filter((n) => n && classifyNet(n) !== 'ground'));
        for (const other of comps) {
          if (other === c || !other.box) continue;
          const opads = padsByComp.get(other.designator) || [];
          const isRfMatch = opads.length <= 2 && opads.some((p) => rfNets.has(p.net));
          if (isRfMatch) continue;
          const dx = Math.max(0, Math.max(c.box.minX - other.box.maxX, other.box.minX - c.box.maxX));
          const dy = Math.max(0, Math.max(c.box.minY - other.box.maxY, other.box.minY - c.box.maxY));
          const d = Math.hypot(dx, dy);
          if (d < clearance) {
            addFinding({ category: 'antenna', severity: 'warning', component: c.designator, other: other.designator, clearanceMil: round(d), limitMil: clearance, message: '天线 ' + c.designator + ' 与 ' + other.designator + ' 净空 ' + round(d) + 'mil < ' + clearance + 'mil。' });
          }
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'antenna', message: '天线放置检查失败：' + msgOf(e) }); }

  // ---------- 4d) 高速信号（过孔数量） ----------
  try {
    if (enabled('highSpeed')) {
      const maxVias = Math.max(0, num(RV.highSpeedMaxVias, 4));
      for (const net of allNets) {
        if (classifyNet(net) !== 'highSpeed') continue;
        const vc = viaCountByNet.get(net) || 0;
        if (vc > maxVias) {
          addFinding({ category: 'highSpeed', severity: 'warning', net, vias: vc, maxVias, lengthMil: round(lengthByNet.get(net) || 0), message: '高速网络 ' + net + ' 有 ' + vc + ' 个过孔 > ' + maxVias + '；建议减少换层、缩短路径。' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'highSpeed', message: '高速信号检查失败：' + msgOf(e) }); }

  // ---------- 4e) 差分对（长度差/只布一根/未在 DRC 定义） ----------
  // v5.9.4：同步维护 knownDiffPairKeys，供 crosstalk3W / parallelSpacing 跳过同一对耦合差分线
  const knownDiffPairKeys = new Set();
  const registerDiffPairKey = (p, n) => { if (p && n && p !== n) knownDiffPairKeys.add([String(p), String(n)].sort().join('\u0000')); };
  const isKnownDiffPair = (a, b) => !!(a && b && a !== b && knownDiffPairKeys.has([String(a), String(b)].sort().join('\u0000')));
  try {
    let drcPairs = [];
    let canReadDrcPairs = false;
    if (enabled('diffPair') || enabled('crosstalk3W') || enabled('parallelSpacing')) {
      try {
        if (eda.pcb_Drc && typeof eda.pcb_Drc.getAllDifferentialPairs === 'function') {
          drcPairs = normalizeDiffPairs(await eda.pcb_Drc.getAllDifferentialPairs());
          canReadDrcPairs = true;
        }
      } catch (e) { if (enabled('diffPair')) W.push('读取差分对失败：' + msgOf(e)); }
      for (const x of drcPairs) registerDiffPairKey(x.p, x.n);
      for (const def of (Array.isArray(NP.diffPairs) ? NP.diffPairs : [])) {
        if (!Array.isArray(def) || def.length < 2) continue;
        const pNets = allNets.filter((x) => matchAny([String(def[0])], x));
        const nNets = allNets.filter((x) => matchAny([String(def[1])], x));
        if (pNets.length === 1 && nNets.length === 1) registerDiffPairKey(pNets[0], nNets[0]);
      }
      const hsPairs = A.highSpeed && Array.isArray(A.highSpeed.diffPairs) ? A.highSpeed.diffPairs : [];
      for (const hp of hsPairs) if (hp) registerDiffPairKey(hp.pNet || hp.p, hp.nNet || hp.n);
    }
    if (enabled('diffPair')) {
      const maxSkew = num(RV.diffPairMaxSkewMil, 100);
      const drcKeys = new Set(drcPairs.map((x) => [x.p, x.n].filter(Boolean).sort().join('|')));
      const pairList = [];
      const seen = new Set();
      const addPair = (name, p, n, source) => {
        if (!p || !n) return;
        const key = [p, n].sort().join('|');
        if (seen.has(key)) return;
        seen.add(key);
        registerDiffPairKey(p, n);
        pairList.push({ name: name || (p + '/' + n), p, n, source, definedInDrc: drcKeys.has(key) });
      };
      for (const x of drcPairs) addPair(x.name, x.p, x.n, 'drc');
      for (const def of (Array.isArray(NP.diffPairs) ? NP.diffPairs : [])) {
        if (!Array.isArray(def) || def.length < 2) continue;
        const pNets = allNets.filter((x) => matchAny([String(def[0])], x));
        const nNets = allNets.filter((x) => matchAny([String(def[1])], x));
        if (pNets.length === 1 && nNets.length === 1) addPair('', pNets[0], nNets[0], 'profile');
      }
      for (const pair of pairList) {
        if (canReadDrcPairs && !pair.definedInDrc) {
          addFinding({ category: 'diffPair', severity: 'warning', pair: pair.name, p: pair.p, n: pair.n, message: '差分对 ' + pair.name + '（' + pair.p + '/' + pair.n + '）未在 PCB DRC 中定义，自动布线/DRC 可能不按差分规则处理。' });
        }
        const lp = lengthByNet.get(pair.p) || 0;
        const ln = lengthByNet.get(pair.n) || 0;
        const vp = viaCountByNet.get(pair.p) || 0;
        const vn = viaCountByNet.get(pair.n) || 0;
        if (lp > 0 && ln > 0) {
          const skew = Math.abs(lp - ln);
          if (skew > maxSkew) {
            addFinding({ category: 'diffPair', severity: 'warning', pair: pair.name, p: pair.p, n: pair.n, pLengthMil: round(lp), nLengthMil: round(ln), skewMil: round(skew), limitMil: maxSkew, pVias: vp, nVias: vn, source: pair.source, message: '差分对 ' + pair.name + ' 长度差 ' + round(skew) + 'mil > ' + maxSkew + 'mil（' + pair.p + '=' + round(lp) + '，' + pair.n + '=' + round(ln) + '）。' });
          }
          if (vp !== vn) {
            addFinding({ category: 'diffPair', severity: 'warning', pair: pair.name, p: pair.p, n: pair.n, pVias: vp, nVias: vn, message: '差分对 ' + pair.name + ' 过孔数不对称（P=' + vp + '，N=' + vn + '），易引入相位偏斜与阻抗突变。' });
          }
          const lpLayers = Array.from(layersByNet.get(pair.p) || []).sort().join(',');
          const lnLayers = Array.from(layersByNet.get(pair.n) || []).sort().join(',');
          if (lpLayers && lnLayers && lpLayers !== lnLayers) {
            addFinding({ category: 'diffPair', severity: 'warning', pair: pair.name, p: pair.p, n: pair.n, pLayers: lpLayers, nLayers: lnLayers, message: '差分对 ' + pair.name + ' 走线层集合不一致（P=[' + lpLayers + ']，N=[' + lnLayers + ']）。' });
          }
        } else if ((lp > 0) !== (ln > 0)) {
          addFinding({ category: 'diffPair', severity: 'warning', pair: pair.name, p: pair.p, n: pair.n, pLengthMil: round(lp), nLengthMil: round(ln), source: pair.source, message: '差分对 ' + pair.name + ' 只有一根网络有走线，可能未成对布线。' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'diffPair', message: '差分对检查失败：' + msgOf(e) }); }

  // ---------- 4f) 高速/差分换层伴随回流地孔 ----------
  try {
    if (enabled('returnVia')) {
      const maxRetDist = num(RV.returnViaMaxDistMil, 80);
      const gndVias = viaPts.filter((v) => classifyNet(v.net) === 'ground');
      for (const v of viaPts) {
        if (classifyNet(v.net) !== 'highSpeed') continue;
        let minD = Infinity;
        for (const gv of gndVias) {
          const d = Math.hypot(gv.x - v.x, gv.y - v.y);
          if (d < minD) minD = d;
        }
        if (minD > maxRetDist) {
          addFinding({ category: 'returnVia', severity: 'warning', net: v.net, viaId: v.pid, point: { x: round(v.x), y: round(v.y) }, nearestGndViaMil: isFinite(minD) ? round(minD) : null, limitMil: maxRetDist, message: '高速过孔 ' + v.net + '@(' + round(v.x) + ',' + round(v.y) + ') 周围 ' + maxRetDist + 'mil 内缺少伴随 GND 回流地孔（可用 pcb_stitch 补打）。' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'returnVia', message: '伴随地孔检查失败：' + msgOf(e) }); }

  // ---------- 5) 铺铜（支持 singleNetPerPlane）与缝合地孔覆盖 ----------
  try {
    if (enabled('pour') && PO.enabled !== false) {
      const layersCfg = (A.layers && typeof A.layers === 'object') ? A.layers : (PO.layers || {});
      const singleMap = isObj(PO.singleNetPerPlane) ? PO.singleNetPerPlane : {};
      for (const [layerName, entries] of Object.entries(layersCfg)) {
        const layerId = layerIdOf(layerName);
        if (layerId == null || (activeCopper.length && !activeCopper.includes(layerId))) continue;
        const single = !!singleMap[String(layerName).toLowerCase()];
        const entryList = Array.isArray(entries) ? entries : [entries];
        let matchedAny = false, pouredAny = false;
        for (const entry of entryList) {
          let nets = [];
          if (allNets.includes(String(entry))) nets = [String(entry)];
          else { try { const re = new RegExp('^' + entry + '$'); nets = allNets.filter((n) => re.test(n)); } catch (e) { nets = []; } }
          if (!nets.length) {
            if (!single) addFinding({ category: 'pour', severity: 'warning', layer: layerName, net: String(entry), message: 'profile 要求铺铜的网络 ' + entry + ' 不存在于当前 PCB（层 ' + layerName + '）' });
            continue;
          }
          matchedAny = true;
          for (const net of nets) {
            const found = pours.some((o) => (o.getState_Net() || '') === net && num(o.getState_Layer(), 0) === layerId);
            if (found) pouredAny = true;
            else if (!single) addFinding({ category: 'pour', severity: 'warning', layer: layerName, net, message: '层 ' + layerName + ' 缺少 ' + net + ' 铺铜（可用 pcb_pour 创建）' });
          }
          if (single && matchedAny) break;
        }
        if (single && matchedAny && !pouredAny) {
          addFinding({ category: 'pour', severity: 'warning', layer: layerName, message: '内电层 ' + layerName + ' 尚未创建主平面铺铜（可用 pcb_pour 创建）' });
        }
      }
    }
    if (enabled('stitching')) {
      const gndPourLayers = new Set(pours.filter((o) => classifyNet(o.getState_Net() || '') === 'ground').map((o) => num(o.getState_Layer(), 0)));
      const gndViaCnt = viaPts.filter((v) => classifyNet(v.net) === 'ground').length;
      if (gndPourLayers.size >= 2 && gndViaCnt < 2) {
        addFinding({ category: 'stitching', severity: 'warning', groundPourLayers: Array.from(gndPourLayers), groundVias: gndViaCnt, message: '存在 ' + gndPourLayers.size + ' 层地铜但仅有 ' + gndViaCnt + ' 个 GND 过孔，缺少缝合地孔（建议运行 pcb_stitch）。' });
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'pour', message: '铺铜/缝合检查失败：' + msgOf(e) }); }

  // ---------- 6) 过孔在焊盘上 ----------
  const viaInfo = [];
  for (const v of vias) {
    try {
      const layerIdsOfVia = null;
      viaInfo.push({ pid: v.getState_PrimitiveId(), net: v.getState_Net() || '', x: num(v.getState_X(), 0), y: num(v.getState_Y(), 0), hole: num(v.getState_HoleDiameter(), 0), diameter: num(v.getState_Diameter(), 0), type: (() => { try { return v.getState_ViaType(); } catch (e) { return 0; } })() });
    } catch (e) { W.push('读取过孔失败：' + msgOf(e)); }
  }
  if (enabled('viaOnPad') && pads.length && !pads.some((p) => p.box)) {
    W.push('没有读到任何焊盘几何（getState_Pad 可能在该版本不可用），已跳过 viaOnPad 检查');
  }
  try {
    if (enabled('viaOnPad')) {
      for (const v of viaInfo) {
        for (const p of pads) {
          if (!p.box) continue;
          if (v.x < p.box.minX - 0.5 || v.x > p.box.maxX + 0.5 || v.y < p.box.minY - 0.5 || v.y > p.box.maxY + 0.5) continue;
          const sameNet = v.net && p.net && v.net === p.net;
          addFinding({ category: 'viaOnPad', severity: sameNet ? 'warning' : 'error', viaNet: v.net, padNet: p.net, component: p.comp, padNumber: p.padNumber, viaId: v.pid, point: { x: round(v.x), y: round(v.y) }, message: '过孔 ' + v.pid + '（' + v.net + '）落在 ' + p.comp + '.' + p.padNumber + '（' + p.net + '）焊盘上' + (sameNet ? '（同网，需树脂塞孔/盖油等工艺）' : '（异网，短路）') });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'viaOnPad', message: '过孔压焊盘检查失败：' + msgOf(e) }); }
  try {
    if (enabled('viaSize')) {
      const groups = new Map();
      for (const v of viaInfo) {
        const cls = classifyNet(v.net);
        const tv = targetVia(cls);
        const absBad = v.hole < num(RV.minViaHoleMil, 6) - 0.01 || v.diameter < num(RV.minViaDiameterMil, 12) - 0.01;
        const specBad = v.hole < num(tv.hole, 0) - 0.01 || v.diameter < num(tv.diameter, 0) - 0.01;
        if (!absBad && !specBad) continue;
        const key = v.net + '|' + round(v.hole) + '|' + round(v.diameter);
        const cur = groups.get(key) || { net: v.net, cls, hole: round(v.hole), diameter: round(v.diameter), targetHole: tv.hole, targetDiameter: tv.diameter, count: 0, severity: absBad ? 'error' : 'warning' };
        cur.count += 1; groups.set(key, cur);
      }
      for (const g of groups.values()) {
        addFinding({ category: 'viaSize', severity: g.severity, net: g.net, holeMil: g.hole, diameterMil: g.diameter, targetHoleMil: g.targetHole, targetDiameterMil: g.targetDiameter, count: g.count, message: '网络 ' + g.net + ' 的过孔 ' + g.hole + '/' + g.diameter + 'mil（' + g.count + ' 个）低于目标 ' + g.targetHole + '/' + g.targetDiameter + 'mil' + (g.severity === 'error' ? ' 或低于工艺下限' : '') });
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'viaSize', message: '过孔尺寸检查失败：' + msgOf(e) }); }

  try {
    if (enabled('annularRing')) {
      const minRing = num(RV.minAnnularRingMil, 4);
      for (const v of viaInfo) {
        const ring = (v.diameter - v.hole) / 2;
        if (ring < minRing - 0.05) {
          addFinding({ category: 'annularRing', severity: 'error', net: v.net, viaId: v.pid, holeMil: round(v.hole), diameterMil: round(v.diameter), annularRingMil: round(ring, 2), minAnnularRingMil: minRing, message: '过孔 ' + v.pid + '（' + v.net + '）焊环 ' + round(ring, 2) + 'mil < ' + minRing + 'mil，存在钻偏破环断连风险' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'annularRing', message: '过孔焊环检查失败：' + msgOf(e) }); }
  try {
    if (enabled('copperEdge') && boardBox) {
      const minEdge = num(RV.traceEdgeClearanceMil, 12);
      for (const s of segs) {
        const hw = s.width / 2;
        const dMin = Math.min(Math.min(s.x1, s.x2) - hw - boardBox.minX, boardBox.maxX - (Math.max(s.x1, s.x2) + hw), Math.min(s.y1, s.y2) - hw - boardBox.minY, boardBox.maxY - (Math.max(s.y1, s.y2) + hw));
        if (dMin < minEdge - 0.05) {
          addFinding({ category: 'copperEdge', severity: 'warning', kind: 'trace', net: s.net, layer: s.layer, clearanceMil: round(dMin, 2), minClearanceMil: minEdge, primitiveId: s.pid, message: '走线 ' + s.net + '（层 ' + s.layer + '）距板边 ' + round(dMin, 2) + 'mil < ' + minEdge + 'mil，铣边/V-Cut 易露铜' });
        }
      }
      for (const v of viaInfo) {
        const vr = v.diameter / 2;
        const dMin = Math.min(v.x - vr - boardBox.minX, boardBox.maxX - (v.x + vr), v.y - vr - boardBox.minY, boardBox.maxY - (v.y + vr));
        if (dMin < minEdge - 0.05) {
          addFinding({ category: 'copperEdge', severity: 'warning', kind: 'via', net: v.net, viaId: v.pid, clearanceMil: round(dMin, 2), minClearanceMil: minEdge, message: '过孔 ' + v.pid + '（' + v.net + '）距板边 ' + round(dMin, 2) + 'mil < ' + minEdge + 'mil' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'copperEdge', message: '铜距板边检查失败：' + msgOf(e) }); }

  // ---------- 7) 器件重叠 / 越界（已修复正负号反号 bug） ----------
  try {
    if (enabled('overlap')) {
      for (let i = 0; i < comps.length; i += 1) {
        const a = comps[i]; if (!a.box) continue;
        for (let j = i + 1; j < comps.length; j += 1) {
          const b = comps[j]; if (!b.box) continue;
          const ox = Math.min(a.box.maxX, b.box.maxX) - Math.max(a.box.minX, b.box.minX);
          const oy = Math.min(a.box.maxY, b.box.maxY) - Math.max(a.box.minY, b.box.minY);
          if (ox > 0.5 && oy > 0.5) addFinding({ category: 'overlap', severity: 'warning', components: [a.designator, b.designator], overlapMil: { x: round(ox, 1), y: round(oy, 1) }, message: '器件 ' + a.designator + ' 与 ' + b.designator + ' 包围盒重叠 ' + round(ox, 1) + '×' + round(oy, 1) + 'mil' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'overlap', message: '器件重叠检查失败：' + msgOf(e) }); }
  try {
    if (enabled('bounds') && boardBox) {
      const allow = num(RV.allowConnectorOverhangMil, 200);
      for (const c of comps) {
        if (!c.box) continue;
        const over = Math.max(boardBox.minX - c.box.minX, c.box.maxX - boardBox.maxX, boardBox.minY - c.box.minY, c.box.maxY - boardBox.maxY);
        if (over > 0.5) {
          const hide = (matchAny(PL.connectorPatterns, c.designator) || matchAny(PL.antennaPatterns, c.designator)) && over <= allow;
          if (!hide) addFinding({ category: 'bounds', severity: 'warning', component: c.designator, overhangMil: round(over, 1), message: '器件 ' + c.designator + ' 超出板框 ' + round(over, 1) + 'mil' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'bounds', message: '板框越界检查失败：' + msgOf(e) }); }

  // ---------- 7b~7e) v3.2 布局美学、空间利用率、GND 焊盘防孤岛通道与丝印可读性检查 ----------
  const layoutMetrics = { densityRatio: null, passiveAlignmentRatio: null, blockedGndPads: 0, silkIssues: 0 };
  try {
    if (boardBox && comps.length) {
      const bArea = Math.max(1, (boardBox.maxX - boardBox.minX) * (boardBox.maxY - boardBox.minY));
      const cArea = comps.reduce((s, c) => s + (c.box ? Math.max(0, c.box.maxX - c.box.minX) * Math.max(0, c.box.maxY - c.box.minY) : 0), 0);
      const ratio = cArea / bArea;
      layoutMetrics.densityRatio = round(ratio, 3);
      if (enabled('spaceUtilization')) {
        const minR = num(RV.minBoardDensityRatio, 0.16), maxR = num(RV.maxBoardDensityRatio, 0.56);
        if (comps.length >= 3 && ratio < minR) {
          addFinding({ category: 'spaceUtilization', severity: 'warning', densityRatio: round(ratio, 3), minRatio: minR, message: '板面空间利用率偏低（' + round(ratio * 100, 1) + '% < ' + round(minR * 100, 1) + '%），器件排布松散浪费板面积，建议向核心模块紧凑聚拢或缩小板框' });
        } else if (ratio > maxR) {
          addFinding({ category: 'spaceUtilization', severity: 'warning', densityRatio: round(ratio, 3), maxRatio: maxR, message: '板面空间利用率偏高（' + round(ratio * 100, 1) + '% > ' + round(maxR * 100, 1) + '%），走线走廊与底层 GND 回流极易被挤死' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'spaceUtilization', message: '空间利用率检查失败：' + msgOf(e) }); }

  try {
    const passComps = comps.filter((c) => c.box && c.padCount === 2 && !matchAny(PL.icPatterns, c.designator) && !matchAny(PL.connectorPatterns, c.designator) && !matchAny(PL.antennaPatterns, c.designator) && !matchAny(PL.crystalPatterns, c.designator));
    if (passComps.length >= 4) {
      let aligned = 0;
      for (let i = 0; i < passComps.length; i += 1) {
        const a = passComps[i], ax = (a.box.minX + a.box.maxX) / 2, ay = (a.box.minY + a.box.maxY) / 2;
        let okAlign = false;
        for (let j = 0; j < passComps.length; j += 1) {
          if (i === j) continue;
          const b = passComps[j], bx = (b.box.minX + b.box.maxX) / 2, by = (b.box.minY + b.box.maxY) / 2;
          if (Math.hypot(ax - bx, ay - by) > 280) continue;
          if (Math.abs(ax - bx) <= 8 || Math.abs(ay - by) <= 8) { okAlign = true; break; }
        }
        if (okAlign) aligned += 1;
      }
      const alignRatio = aligned / passComps.length;
      layoutMetrics.passiveAlignmentRatio = round(alignRatio, 3);
      if (enabled('placementAlignment') && alignRatio < num(RV.minPassiveAlignmentRatio, 0.55)) {
        addFinding({ category: 'placementAlignment', severity: 'warning', alignedPassives: aligned, totalPassives: passComps.length, alignmentRatio: round(alignRatio, 3), message: '2 脚阻容成排/成列对齐率仅 ' + round(alignRatio * 100, 1) + '%（' + aligned + '/' + passComps.length + '），视觉秩序杂乱，建议用 pcb_place 执行成排对齐' });
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'placementAlignment', message: '布局对齐检查失败：' + msgOf(e) }); }

  try {
    if (enabled('gndPadAccess')) {
      const escClr = num(RV.gndEscapeClearanceMil, 14);
      const gndVias = viaPts.filter((v) => classifyNet(v.net) === 'ground');
      for (const gp of pads) {
        if (!gp.box || classifyNet(gp.net) !== 'ground') continue;
        const pLayers = gp.layerIds && gp.layerIds.length ? gp.layerIds : [comps[gp.compIndex] ? comps[gp.compIndex].layer : 1];
        if (pLayers.length > 1) continue; // 通孔焊盘自带直连底层地能力，重点查单层 SMD GND 焊盘
        const mLayer = pLayers[0] || 1;
        if (gndVias.some((v) => Math.hypot(v.x - gp.x, v.y - gp.y) <= 48)) continue;
        const dirs = [
          { x1: gp.box.maxX, y1: gp.y, x2: gp.box.maxX + 32, y2: gp.y },
          { x1: gp.box.minX, y1: gp.y, x2: gp.box.minX - 32, y2: gp.y },
          { x1: gp.x, y1: gp.box.maxY, x2: gp.x, y2: gp.box.maxY + 32 },
          { x1: gp.x, y1: gp.box.minY, x2: gp.x, y2: gp.box.minY - 32 },
        ];
        let openDirs = 0;
        for (const ray of dirs) {
          let blocked = boardBox && (Math.min(ray.x1, ray.x2) < boardBox.minX + 10 || Math.max(ray.x1, ray.x2) > boardBox.maxX - 10 || Math.min(ray.y1, ray.y2) < boardBox.minY + 10 || Math.max(ray.y1, ray.y2) > boardBox.maxY - 10);
          if (!blocked) {
            for (const op of pads) {
              if (op === gp || !op.box || classifyNet(op.net) === 'ground') continue;
              const oLayers = op.layerIds && op.layerIds.length ? op.layerIds : [comps[op.compIndex] ? comps[op.compIndex].layer : 1];
              if (!oLayers.includes(mLayer)) continue;
              const eb = { minX: op.box.minX - escClr / 2, maxX: op.box.maxX + escClr / 2, minY: op.box.minY - escClr / 2, maxY: op.box.maxY + escClr / 2 };
              if (segIntersectsBox(ray, eb)) { blocked = true; break; }
            }
          }
          if (!blocked) {
            for (const s of segs) {
              if (s.layer !== mLayer || classifyNet(s.net) === 'ground') continue;
              if (segSegDist(ray, s) < s.width / 2 + escClr / 2) { blocked = true; break; }
            }
          }
          if (!blocked) openDirs += 1;
        }
        if (openDirs === 0) {
          layoutMetrics.blockedGndPads += 1;
          addFinding({ category: 'gndPadAccess', severity: 'warning', component: gp.comp, padNumber: gp.padNumber, net: gp.net, point: { x: round(gp.x), y: round(gp.y) }, message: 'SMD 地焊盘 ' + gp.comp + '.' + gp.padNumber + ' 四向灌铜/逃逸通道均被异网焊盘或走线封死且无就近下地过孔，极易变成断连孤岛' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'gndPadAccess', message: 'GND 焊盘通道检查失败：' + msgOf(e) }); }

  try {
    if (enabled('silkscreen')) {
      const minFs = num(RV.silkMinFontSizeMil, 28), minLw = num(RV.silkMinLineWidthMil, 4.5), padClr = num(RV.silkPadClearanceMil, 4);
      const compById = new Map(comps.map((c) => [c.id, c]));
      const silkItems = [];
      if (eda.pcb_PrimitiveAttribute && typeof eda.pcb_PrimitiveAttribute.getAll === 'function') {
        const attrs = (await eda.pcb_PrimitiveAttribute.getAll().catch(() => [])) || [];
        for (const a of attrs) {
          const ly = num(a.getState_Layer && a.getState_Layer(), 0);
          if (ly !== 3 && ly !== 4) continue;
          const valVis = !!(a.getState_ValueVisible && a.getState_ValueVisible());
          const keyVis = !!(a.getState_KeyVisible && a.getState_KeyVisible());
          if (!valVis && !keyVis) continue;
          const key = String((a.getState_Key && a.getState_Key()) || '');
          const val = String((a.getState_Value && a.getState_Value()) || '');
          const text = (keyVis && valVis) ? (key + ':' + val) : (valVis ? val : key);
          if (!text) continue;
          silkItems.push({ id: a.getState_PrimitiveId(), kind: 'attribute', key, text, layer: ly, parentId: a.getState_ParentPrimitiveId && a.getState_ParentPrimitiveId(), x: num(a.getState_X(), 0), y: num(a.getState_Y(), 0), rot: ((num(a.getState_Rotation && a.getState_Rotation(), 0) % 360) + 360) % 360, fs: num(a.getState_FontSize && a.getState_FontSize(), 35), lw: num(a.getState_LineWidth && a.getState_LineWidth(), 5) });
        }
      }
      if (eda.pcb_PrimitiveString && typeof eda.pcb_PrimitiveString.getAll === 'function') {
        const strs = (await eda.pcb_PrimitiveString.getAll().catch(() => [])) || [];
        for (const s of strs) {
          const ly = num(s.getState_Layer && s.getState_Layer(), 0);
          if (ly !== 3 && ly !== 4) continue;
          const text = String((s.getState_Text && s.getState_Text()) || '');
          if (!text) continue;
          silkItems.push({ id: s.getState_PrimitiveId(), kind: 'string', key: 'String', text, layer: ly, parentId: null, x: num(s.getState_X(), 0), y: num(s.getState_Y(), 0), rot: ((num(s.getState_Rotation && s.getState_Rotation(), 0) % 360) + 360) % 360, fs: num(s.getState_FontSize && s.getState_FontSize(), 35), lw: num(s.getState_LineWidth && s.getState_LineWidth(), 5) });
        }
      }
      for (const it of silkItems) {
        const rawW = Math.max(it.fs * 0.8, it.text.length * it.fs * 0.65), rawH = it.fs + it.lw;
        const tw = (it.rot === 90 || it.rot === 270) ? rawH : rawW, th = (it.rot === 90 || it.rot === 270) ? rawW : rawH;
        it.box = { minX: it.x - tw / 2, maxX: it.x + tw / 2, minY: it.y - th / 2, maxY: it.y + th / 2 };
        const sideLayer = it.layer === 4 ? 2 : 1;
        if (it.rot !== 0 && it.rot !== 90) {
          layoutMetrics.silkIssues += 1;
          addFinding({ category: 'silkscreen', severity: 'warning', subType: 'orientation', text: it.text, rotation: it.rot, primitiveId: it.id, message: '丝印 "' + it.text + '" 旋转角为 ' + it.rot + '°（非 0°/90° 正读方向，存在倒置或斜读不便）' });
        }
        if (it.fs < minFs - 0.1 || it.lw < minLw - 0.1) {
          layoutMetrics.silkIssues += 1;
          addFinding({ category: 'silkscreen', severity: 'warning', subType: 'size', text: it.text, fontSizeMil: it.fs, lineWidthMil: it.lw, primitiveId: it.id, message: '丝印 "' + it.text + '" 字高/线宽 (' + it.fs + '/' + it.lw + 'mil) 低于可读工艺下限 (' + minFs + '/' + minLw + 'mil)' });
        }
        // v5.9 阶段 5 丝印口径：丝印压焊盘/铜箔报 error；密集时允许丝印压丝印（不报错）
        for (const p of pads) {
          if (!p.box) continue;
          const pLayers = p.layerIds && p.layerIds.length ? p.layerIds : [comps[p.compIndex] ? comps[p.compIndex].layer : 1];
          if (!pLayers.includes(sideLayer)) continue;
          if (it.box.minX - padClr < p.box.maxX && it.box.maxX + padClr > p.box.minX && it.box.minY - padClr < p.box.maxY && it.box.maxY + padClr > p.box.minY) {
            layoutMetrics.silkIssues += 1;
            addFinding({ category: 'silkscreen', severity: 'error', subType: 'onPad', text: it.text, component: p.comp, padNumber: p.padNumber, primitiveId: it.id, message: '丝印 "' + it.text + '" 压在裸露焊盘/铜箔 ' + p.comp + '.' + p.padNumber + ' 上，制板阻焊开窗后会导致位号残缺或影响焊接' });
            break;
          }
        }
        if (it.parentId && it.key.toLowerCase() === 'designator') {
          const own = compById.get(it.parentId);
          if (own && own.box) {
            const ownDist = Math.max(0, Math.max(own.box.minX - it.x, it.x - own.box.maxX), Math.max(own.box.minY - it.y, it.y - own.box.maxY));
            for (const other of comps) {
              if (other === own || !other.box || other.layer !== sideLayer) continue;
              const od = Math.max(0, Math.max(other.box.minX - it.x, it.x - other.box.maxX), Math.max(other.box.minY - it.y, it.y - other.box.maxY));
              if (od + 4 < ownDist) {
                layoutMetrics.silkIssues += 1;
                addFinding({ category: 'silkscreen', severity: 'warning', subType: 'ambiguous', text: it.text, component: own.designator, closerTo: other.designator, primitiveId: it.id, message: '位号丝印 "' + it.text + '" 距邻居 ' + other.designator + ' (' + round(od) + 'mil) 比距自身本体 (' + round(ownDist) + 'mil) 更近，极易引起读图归属歧义' });
                break;
              }
            }
          }
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'silkscreen', message: '丝印可读性检查失败：' + msgOf(e) }); }

  // ---------- 8) 短路：不同网络走线相交 / 走线穿过异网过孔 ----------
  try {
    if (enabled('short')) {
      // 走线×走线（同层异网）
      for (let i = 0; i < segs.length; i += 1) {
        const a = segs[i];
        for (let j = i + 1; j < segs.length; j += 1) {
          const b = segs[j];
          if (a.net === b.net || a.layer !== b.layer) continue;
          if (segsIntersect(a, b)) addFinding({ category: 'short', severity: 'error', nets: [a.net, b.net], layer: a.layer, type: 'trace-trace', point: { x: round((a.x1 + a.x2) / 2), y: round((a.y1 + a.y2) / 2) }, primitives: [a.pid, b.pid], message: '网络 ' + a.net + ' 与 ' + b.net + ' 的走线在层 ' + a.layer + ' 相交' });
        }
      }
      // 走线×异网过孔（通过孔贯穿所有铜层；盲孔未区分，保守检查会多报，故仅通孔/缝合孔）
      for (const v of viaInfo) {
        if (v.type !== 0 && v.type !== 2) continue;
        const vr = v.diameter / 2;
        for (const s of segs) {
          if (!v.net || s.net === v.net) continue;
          const d = pointSegDist(v.x, v.y, s.x1, s.y1, s.x2, s.y2);
          if (d < vr + s.width / 2 - 0.5) addFinding({ category: 'short', severity: 'error', nets: [v.net, s.net], layer: s.layer, type: 'via-trace', point: { x: round(v.x), y: round(v.y) }, primitives: [v.pid, s.pid], message: '过孔 ' + v.net + ' 与 ' + s.net + ' 的走线短路（层 ' + s.layer + '）' });
        }
      }
      // v5.3：走线×异网焊盘（同层铜短路）
      const padShortSeen = new Set();
      for (const s of segs) {
        if (!s.net) continue;
        const sw2 = s.width / 2;
        const sMinX = Math.min(s.x1, s.x2) - sw2, sMaxX = Math.max(s.x1, s.x2) + sw2;
        const sMinY = Math.min(s.y1, s.y2) - sw2, sMaxY = Math.max(s.y1, s.y2) + sw2;
        for (const p of pads) {
          if (!p.box || !p.net || p.net === s.net) continue;
          const pLayers = p.layerIds && p.layerIds.length ? p.layerIds : [comps[p.compIndex] ? comps[p.compIndex].layer : 1];
          if (!pLayers.includes(s.layer)) continue;
          if (p.box.maxX < sMinX || p.box.minX > sMaxX || p.box.maxY < sMinY || p.box.minY > sMaxY) continue;
          const gap = segRectDist(s, p.box) - sw2;
          if (gap < -0.5) {
            const pk = s.net + '|' + p.comp + '.' + p.padNumber + '@' + s.layer;
            if (!padShortSeen.has(pk)) {
              padShortSeen.add(pk);
              addFinding({ category: 'short', severity: 'error', nets: [s.net, p.net], layer: s.layer, type: 'trace-pad', pad: p.comp + '.' + p.padNumber, point: { x: round(p.x), y: round(p.y) }, primitives: [s.pid], message: '走线 ' + s.net + ' 与异网焊盘 ' + p.comp + '.' + p.padNumber + '（' + p.net + '）在层 ' + s.layer + ' 短路' });
            }
          }
        }
      }
      // v5.3：铺铜规则间距与已铺铜区×异网焊盘检查
      for (const pr of pours) {
        try {
          const pNet = pr.getState_Net ? pr.getState_Net() : '';
          const pLayer = num(pr.getState_Layer && pr.getState_Layer(), 0);
          const pClr = pr.getState_Clearance ? num(pr.getState_Clearance(), null) : null;
          if (pClr != null && pClr < fabMinClear - 0.05 && enabled('traceClearance')) {
            addFinding({ category: 'traceClearance', severity: 'warning', subType: 'pour-clearance-rule', net: pNet, layer: pLayer, clearanceMil: round(pClr, 2), minClearanceMil: fabMinClear, message: '层 ' + pLayer + ' 铺铜 ' + (pNet || '(no-net)') + ' 的安全间距设置 ' + round(pClr, 2) + 'mil < ' + fabMinClear + 'mil 工艺下限' });
          }
        } catch (e) { markPartial('部分铺铜规则数据不可读', 'pour-geometry'); }
      }
      // 若画布返回实际已铺铜多边形（pcb_PrimitivePoured），检查异网焊盘中心是否误落入实心铜内（无退让短路）
      try {
        const pouredList = (eda.pcb_PrimitivePoured && typeof eda.pcb_PrimitivePoured.getAll === 'function') ? ((await eda.pcb_PrimitivePoured.getAll()) || []) : [];
        for (const pr of pouredList) {
          const pNet = pr.getState_Net ? pr.getState_Net() : '';
          const pLayer = num(pr.getState_Layer && pr.getState_Layer(), 0);
          if (!pNet || !isCopper(pLayer)) continue;
          const src = (pr.getState_Polygon && pr.getState_Polygon()) ? pr.getState_Polygon().getSource() : null;
          const parsed = polySourcePoints(src);
          if (parsed.complex || parsed.points.length < 3) continue;
          const pts = parsed.points;
          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (const pt of pts) { if (pt.x < minX) minX = pt.x; if (pt.x > maxX) maxX = pt.x; if (pt.y < minY) minY = pt.y; if (pt.y > maxY) maxY = pt.y; }
          const inPoly = (x, y) => {
            let inside = false;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
              const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
              if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
            }
            return inside;
          };
          for (const p of pads) {
            if (!p.box || !p.net || p.net === pNet) continue;
            const pLayers = p.layerIds && p.layerIds.length ? p.layerIds : [comps[p.compIndex] ? comps[p.compIndex].layer : 1];
            if (!pLayers.includes(pLayer)) continue;
            if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue;
            if (inPoly(p.x, p.y)) {
              addFinding({ category: 'short', severity: 'error', nets: [pNet, p.net], layer: pLayer, type: 'pad-pour', pad: p.comp + '.' + p.padNumber, point: { x: round(p.x), y: round(p.y) }, message: '异网焊盘 ' + p.comp + '.' + p.padNumber + '（' + p.net + '）落入层 ' + pLayer + ' 铺铜 ' + pNet + ' 内部（无退让短路）' });
            }
          }
        }
      } catch (e) {
        if (eda.pcb_PrimitivePoured && typeof eda.pcb_PrimitivePoured.getAll === 'function') markPartial('已铺铜区几何读取失败', 'poured-geometry');
      }
    }
    // v5.9 阶段 5：四层及以上板默认中间层作电源/地平面；若检出内层普通/高速信号走线报 info 提示（不报死错）
    if (activeCopper.length >= 4 && enabled('routeNeatness')) {
      const innerSigByNet = new Map();
      for (const s of segs) {
        if (s.layer === 1 || s.layer === 2) continue;
        const cls = classifyNet(s.net);
        if (cls === 'ground' || cls === 'power' || cls === 'highCurrent') continue;
        const k = s.net + '@' + s.layer;
        innerSigByNet.set(k, (innerSigByNet.get(k) || 0) + 1);
      }
      for (const [k, cnt] of innerSigByNet.entries()) {
        const [netName, lyrStr] = k.split('@');
        addFinding({
          category: 'routeNeatness', severity: 'info', subType: 'innerPlaneSignal',
          net: netName, layer: Number(lyrStr), segmentCount: cnt,
          message: '4+ 层板信号网络 ' + netName + ' 在默认电源/地内层（层 ' + lyrStr + '）存在 ' + cnt + ' 段走线（提示，非死错；请确认已显式开启内层走线并核对参考平面完整性）',
        });
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'short', message: '短路检查失败：' + msgOf(e) }); }

  // ---------- 9) v3.2 布线美学、过孔预算、2 层参考地完整性与高速 3W/跨槽回流检查 ----------
  const routingMetrics = { topLengthRatio: null, signalViaCount: 0, slotCrossings: 0, longBottomJumpers: 0, nonAxialPadExits: 0, crosstalk3WHits: 0 };
  const segDeg = (dx, dy) => { let a = Math.atan2(dy, dx) * 180 / Math.PI; while (a < 0) a += 360; return a; };
  const angDiff = (a, b) => { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
  const isTwoLayerBoard = (activeCopper.length || 2) === 2;
  try {
    let topSigLen = 0, botSigLen = 0;
    for (const s of segs) {
      if (classifyNet(s.net) === 'ground') continue;
      const d = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      if (s.layer === 1) topSigLen += d;
      else if (s.layer === 2) botSigLen += d;
    }
    if (topSigLen + botSigLen > 1) routingMetrics.topLengthRatio = round(topSigLen / (topSigLen + botSigLen), 3);
    const crystalNets = new Set();
    for (const p of pads) if (matchAny(PL.crystalPatterns, p.comp) && p.net && classifyNet(p.net) !== 'ground' && classifyNet(p.net) !== 'power') crystalNets.add(p.net);
    for (const n of allNets) if (/^(XTAL|OSC|HSE|LSE)/i.test(n)) crystalNets.add(n);
    const sigVias = viaInfo.filter((v) => v.net && classifyNet(v.net) !== 'ground' && classifyNet(v.net) !== 'power' && classifyNet(v.net) !== 'highCurrent');
    routingMetrics.signalViaCount = sigVias.length;
    if (enabled('viaBudget')) {
      const xtalMax = num(RV.crystalMaxVias, 0), sigMax = num(RV.signalMaxViasPerNet, 2);
      for (const xn of crystalNets) {
        const vc = viaCountByNet.get(xn) || 0;
        if (vc > xtalMax) addFinding({ category: 'viaBudget', severity: 'warning', subType: 'crystalVia', net: xn, vias: vc, maxVias: xtalMax, message: '晶振时钟网络 ' + xn + ' 使用了 ' + vc + ' 个过孔（要求 0 过孔顶层最短直连）' });
      }
      const routedSigNets = new Set();
      for (const s of segs) { const cls = classifyNet(s.net); if (cls === 'signal' || cls === 'lowSpeed' || cls === 'highSpeed' || cls === 'analogSensitive') routedSigNets.add(s.net); }
      for (const [net, vc] of viaCountByNet.entries()) {
        if (crystalNets.has(net) || (classifyNet(net) !== 'signal' && classifyNet(net) !== 'lowSpeed')) continue;
        if (vc > sigMax) addFinding({ category: 'viaBudget', severity: 'warning', subType: 'netViaExcess', net, vias: vc, maxVias: sigMax, message: '普通信号网络 ' + net + ' 使用了 ' + vc + ' 个过孔 > 单网预算 ' + sigMax + '，频繁换层会切碎底层地铜并降低可读性' });
      }
      if (routedSigNets.size >= 4 && sigVias.length / routedSigNets.size > num(RV.maxAvgViasPerSignalNet, 1.5)) {
        addFinding({ category: 'viaBudget', severity: 'warning', subType: 'boardViaDensity', signalVias: sigVias.length, routedSignalNets: routedSigNets.size, avgViasPerNet: round(sigVias.length / routedSigNets.size, 2), message: '全板信号过孔密度偏高（' + sigVias.length + ' 孔 / ' + routedSigNets.size + ' 网 = ' + round(sigVias.length / routedSigNets.size, 2) + ' 孔/网），建议顶层直连为主、减少冗余换层' });
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'viaBudget', message: '过孔预算检查失败：' + msgOf(e) }); }

  try {
    if (enabled('groundSlot') && isTwoLayerBoard) {
      const maxJumper = num(RV.bottomMaxJumperMil, 220);
      const botSegs = segs.filter((s) => s.layer === 2 && classifyNet(s.net) !== 'ground');
      const botLenByNet = new Map();
      for (const bs of botSegs) botLenByNet.set(bs.net, (botLenByNet.get(bs.net) || 0) + Math.hypot(bs.x2 - bs.x1, bs.y2 - bs.y1));
      for (const [net, blen] of botLenByNet.entries()) {
        if (blen > maxJumper) {
          routingMetrics.longBottomJumpers += 1;
          addFinding({ category: 'groundSlot', severity: 'warning', subType: 'longBottomTrace', net, bottomLengthMil: round(blen), limitMil: maxJumper, message: '2 层板底层网络 ' + net + ' 走线长 ' + round(blen) + 'mil > ' + maxJumper + 'mil，在底层完整 GND 参考面上割出长槽，易阻断邻近地回流与铺铜连通' });
        }
      }
      const topHs = segs.filter((s) => s.layer === 1 && classifyNet(s.net) === 'highSpeed');
      for (const hs of topHs) {
        for (const bs of botSegs) {
          if (hs.net === bs.net) continue;
          if (segsIntersect(hs, bs)) {
            routingMetrics.slotCrossings += 1;
            addFinding({ category: 'groundSlot', severity: 'warning', subType: 'highSpeedSlotCrossing', net: hs.net, bottomSlotNet: bs.net, message: '顶层高速线 ' + hs.net + ' 跨越底层走线 ' + bs.net + ' 割出的参考地缝隙，高频返回电流路径断裂！' });
            break;
          }
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'groundSlot', message: '参考地割槽检查失败：' + msgOf(e) }); }

  try {
    if (enabled('padExit')) {
      for (const p of pads) {
        if (!p.box || !p.net) continue;
        const pLayers = p.layerIds && p.layerIds.length ? p.layerIds : [comps[p.compIndex] ? comps[p.compIndex].layer : 1];
        if (pLayers.length > 1) continue;
        const pw = p.box.maxX - p.box.minX, ph = p.box.maxY - p.box.minY;
        if (Math.abs(pw - ph) < 3) continue;
        const wantH = pw >= ph, mLayer = pLayers[0] || 1;
        for (const s of segs) {
          if (s.layer !== mLayer || s.net !== p.net) continue;
          const hit1 = Math.abs(s.x1 - p.x) <= pw / 2 + 1.5 && Math.abs(s.y1 - p.y) <= ph / 2 + 1.5;
          const hit2 = Math.abs(s.x2 - p.x) <= pw / 2 + 1.5 && Math.abs(s.y2 - p.y) <= ph / 2 + 1.5;
          if ((hit1 && hit2) || (!hit1 && !hit2)) continue;
          const ox = hit1 ? s.x2 : s.x1, oy = hit1 ? s.y2 : s.y1;
          const ang = segDeg(ox - p.x, oy - p.y);
          const okAxis = wantH ? (angDiff(ang, 0) <= 6 || angDiff(ang, 180) <= 6) : (angDiff(ang, 90) <= 6 || angDiff(ang, 270) <= 6);
          if (!okAxis) {
            routingMetrics.nonAxialPadExits += 1;
            addFinding({ category: 'padExit', severity: 'warning', component: p.comp, padNumber: p.padNumber, net: p.net, exitAngleDeg: round(ang, 1), padAxis: wantH ? 'H' : 'V', message: '走线 ' + p.net + ' 从矩形贴片焊盘 ' + p.comp + '.' + p.padNumber + ' 非正交斜角扇出(' + round(ang) + '°)，应沿焊盘主轴(' + (wantH ? '水平' : '垂直') + ')中心直出后再转 45°' });
            break;
          }
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'padExit', message: '焊盘扇出检查失败：' + msgOf(e) }); }

  try {
    if (enabled('routeNeatness')) {
      const maxDetour = num(RV.maxDetourRatio, 1.85);
      const segsByNetLayer = new Map();
      for (const s of segs) {
        if (classifyNet(s.net) === 'ground') continue;
        const k = s.net + '|' + s.layer;
        const arr = segsByNetLayer.get(k) || [];
        arr.push(s); segsByNetLayer.set(k, arr);
      }
      for (const [key, list] of segsByNetLayer.entries()) {
        if (list.length < 2) continue;
        const net = key.split('|')[0], layer = Number(key.split('|')[1]);
        const degMap = new Map();
        const ptKey = (x, y) => Math.round(x) + ',' + Math.round(y);
        for (const s of list) {
          const k1 = ptKey(s.x1, s.y1), k2 = ptKey(s.x2, s.y2);
          degMap.set(k1, (degMap.get(k1) || []).concat([{ x: s.x1, y: s.y1, s }]));
          degMap.set(k2, (degMap.get(k2) || []).concat([{ x: s.x2, y: s.y2, s }]));
        }
        const terms = Array.from(degMap.values()).filter((v) => v.length === 1);
        if (terms.length === 2 && !Array.from(degMap.values()).some((v) => v.length > 2)) {
          const totLen = list.reduce((acc, s) => acc + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);
          const straight = Math.hypot(terms[1][0].x - terms[0][0].x, terms[1][0].y - terms[0][0].y);
          if (straight >= 40 && totLen / straight > maxDetour) {
            addFinding({ category: 'routeNeatness', severity: 'warning', subType: 'detour', net, layer, lengthMil: round(totLen), straightMil: round(straight), detourRatio: round(totLen / straight, 2), message: '网络 ' + net + '（层 ' + layer + '）绕行比达 ' + round(totLen / straight, 2) + ' > ' + maxDetour + '，路径迂回浪费空间且缺乏简洁感' });
          } else if (list.length >= 5 && (totLen / list.length) < 65) {
            addFinding({ category: 'routeNeatness', severity: 'warning', subType: 'stairStep', net, layer, segments: list.length, avgSegMil: round(totLen / list.length, 1), message: '网络 ' + net + '（层 ' + layer + '）由 ' + list.length + ' 段碎折线组成锯齿阶梯状（均长 ' + round(totLen / list.length, 1) + 'mil），建议化简为单次 45° 折线' });
          }
        }
      }
      // v5.9.3：邻层正交走线检查（过孔能省则省，没办法换层则与邻近信号层垂直正交，适配 2/4/6 层）
      const dirCfg = (RT && RT.layerDirections) || {};
      const sigLayers = (activeCopper.length ? activeCopper : [1, 2])
        .filter((id) => String(dirCfg[String(id)] || '').toLowerCase() !== 'plane')
        .sort((a, b) => a - b);
      const adjPairs = new Set();
      for (let i = 0; i + 1 < sigLayers.length; i += 1) adjPairs.add(sigLayers[i] + ':' + sigLayers[i + 1]);
      const minCrossPar = num(RV.crossLayerParallelMinMil, num(RT && RT.crossLayerParallelMinMil, 120));
      const nonGndSegs = segs.filter((s) => classifyNet(s.net) !== 'ground' && Math.hypot(s.x2 - s.x1, s.y2 - s.y1) >= minCrossPar);
      const crossSeen = new Set();
      for (let i = 0; i < nonGndSegs.length; i += 1) {
        const a = nonGndSegs[i];
        const ax = a.x2 - a.x1, ay = a.y2 - a.y1, lenA = Math.hypot(ax, ay);
        const da = segDeg(ax, ay), ux = ax / lenA, uy = ay / lenA;
        for (let j = i + 1; j < nonGndSegs.length; j += 1) {
          const b = nonGndSegs[j];
          if (a.layer === b.layer) continue;
          const pk = a.layer < b.layer ? a.layer + ':' + b.layer : b.layer + ':' + a.layer;
          if (!adjPairs.has(pk)) continue;
          const bx = b.x2 - b.x1, by = b.y2 - b.y1;
          const db = segDeg(bx, by);
          if (Math.min(angDiff(da, db), angDiff((da + 180) % 360, db)) > 15) continue;
          const t1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy, t2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
          const ov = Math.min(lenA, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2));
          if (ov < minCrossPar) continue;
          const midBx = (b.x1 + b.x2) / 2, midBy = (b.y1 + b.y2) / 2;
          const lateral = Math.abs((midBx - a.x1) * (-uy) + (midBy - a.y1) * ux);
          if (lateral > 10) continue;
          const ck = [a.net + '@' + a.layer, b.net + '@' + b.layer].sort().join('|');
          if (crossSeen.has(ck)) continue;
          crossSeen.add(ck);
          routingMetrics.crossLayerParallelHits = (routingMetrics.crossLayerParallelHits || 0) + 1;
          addFinding({ category: 'routeNeatness', severity: 'warning', subType: 'crossLayerParallel', nets: [a.net, b.net], layers: [a.layer, b.layer], overlapMil: round(ov, 1), lateralGapMil: round(lateral, 1), message: '邻近信号层 ' + a.layer + '/' + b.layer + ' 上 ' + a.net + ' 与 ' + b.net + ' 同向平行重叠 ' + round(ov) + 'mil（横向距 ' + round(lateral, 1) + 'mil），换层走线应与邻层正交垂直以防宽边串扰' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'routeNeatness', message: '走线工整度检查失败：' + msgOf(e) }); }

  try {
    if (enabled('crosstalk3W')) {
      const factor = num(RV.highSpeedSpacingFactor, 3), minPar = num(RV.crosstalkParallelMinMil, 80);
      const hsSegs = segs.filter((s) => classifyNet(s.net) === 'highSpeed');
      for (const a of hsSegs) {
        const lx = a.x2 - a.x1, ly = a.y2 - a.y1, lenA = Math.hypot(lx, ly);
        if (lenA < 20) continue;
        const da = segDeg(lx, ly), ux = lx / lenA, uy = ly / lenA;
        for (const b of segs) {
          if (b === a || b.layer !== a.layer || b.net === a.net || isKnownDiffPair(a.net, b.net)) continue;
          const mx = b.x2 - b.x1, my = b.y2 - b.y1, lenB = Math.hypot(mx, my);
          if (lenB < 20) continue;
          const db = segDeg(mx, my);
          if (Math.min(angDiff(da, db), angDiff((da + 180) % 360, db)) > 5) continue;
          const t1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy, t2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
          const ov = Math.min(lenA, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2));
          if (ov < minPar) continue;
          const gap = Math.abs((b.x1 - a.x1) * (-uy) + (b.y1 - a.y1) * ux);
          if (gap < a.width * factor - 0.1) {
            routingMetrics.crosstalk3WHits += 1;
            addFinding({ category: 'crosstalk3W', severity: 'warning', net: a.net, neighborNet: b.net, layer: a.layer, parallelMil: round(ov), centerGapMil: round(gap, 1), target3WMil: round(a.width * factor, 1), message: '高速线 ' + a.net + ' 与 ' + b.net + ' 在层 ' + a.layer + ' 平行伴行 ' + round(ov) + 'mil 但中心距 ' + round(gap, 1) + 'mil < 3W(' + round(a.width * factor, 1) + 'mil)，存在高频串扰风险' });
            break;
          }
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'crosstalk3W', message: '3W 串扰检查失败：' + msgOf(e) }); }

  // ---------- v4.0 新增：电容两盘间穿线 / 普通信号 3W 初筛 ----------
  // 来自 yyy-skill 的 RT-14（不穿电容本体/两盘间）与 RT-04（普通信号中心距 3W 初筛）的
  // 可离线几何子集。只新增 category，不改原 31 项判定；enabled() 控制是否运行。
  try {
    if (enabled('capBody')) {
      const capRe = /^(?:C|EC|CT|CDEC|CAP)\d+$/i;
      const flagged = new Set();
      for (const [comp, list] of padsByComp.entries()) {
        if (flagged.has(comp) || !capRe.test(comp) || !list || list.length !== 2) continue;
        const a = list[0], b = list[1];
        if (!a.box || !b.box) continue;
        if (!Array.isArray(a.layerIds) || !Array.isArray(b.layerIds) || a.layerIds.length !== 1 || b.layerIds.length !== 1) continue;
        const layer = Number(a.layerIds[0]);
        if (layer !== Number(b.layerIds[0])) continue;
        const acx = (a.box.minX + a.box.maxX) / 2, acy = (a.box.minY + a.box.maxY) / 2;
        const bcx = (b.box.minX + b.box.maxX) / 2, bcy = (b.box.minY + b.box.maxY) / 2;
        let gap = null;
        if (Math.abs(acy - bcy) <= 0.5) { // 水平放置的两盘：取两盘内缘之间
          const left = acx <= bcx ? a : b, right = acx <= bcx ? b : a;
          gap = { minX: left.box.maxX + 0.25, maxX: right.box.minX - 0.25,
            minY: Math.max(a.box.minY, b.box.minY) + 0.25, maxY: Math.min(a.box.maxY, b.box.maxY) - 0.25 };
        } else if (Math.abs(acx - bcx) <= 0.5) { // 垂直放置
          const top = acy <= bcy ? a : b, bot = acy <= bcy ? b : a;
          gap = { minX: Math.max(a.box.minX, b.box.minX) + 0.25, maxX: Math.min(a.box.maxX, b.box.maxX) - 0.25,
            minY: top.box.maxY + 0.25, maxY: bot.box.minY - 0.25 };
        }
        if (!gap || gap.minX >= gap.maxX || gap.minY >= gap.maxY) continue;
        for (const s of segs) {
          if (Number(s.layer) !== layer) continue;
          if (!segIntersectsBox(s, gap)) continue;
          flagged.add(comp);
          addFinding({ category: 'capBody', severity: 'warning', subType: 'betweenPads', component: comp,
            net: s.net, layer, at: { x: round((s.x1 + s.x2) / 2), y: round((s.y1 + s.y2) / 2) },
            message: '电容 ' + comp + ' 两焊盘之间（本体区）有同层走线 ' + s.net + ' 穿过（层 ' + layer +
              '，约 ' + round((s.x1 + s.x2) / 2) + ',' + round((s.y1 + s.y2) / 2) + '）；请从焊盘外侧绕行，同网也不得借道（RT-14 初筛，需人工复核）' });
          break;
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'capBody', message: '电容两盘间穿线检查失败：' + msgOf(e) }); }

  try {
    if (enabled('parallelSpacing')) {
      const factor = num(RV.parallelSpacingFactor, 3), minPar = num(RV.parallelSpacingMinMil, 80);
      const sigSegs = segs.filter((s) => (classifyNet(s.net) === 'signal' || classifyNet(s.net) === 'lowSpeed') && num(s.width, 0) > 0);
      const flaggedPairs = new Set();
      for (const a of sigSegs) {
        const lx = a.x2 - a.x1, ly = a.y2 - a.y1, lenA = Math.hypot(lx, ly);
        if (lenA < 20) continue;
        const da = segDeg(lx, ly), ux = lx / lenA, uy = ly / lenA;
        for (const b of sigSegs) {
          if (b === a || b.layer !== a.layer || b.net === a.net || isKnownDiffPair(a.net, b.net)) continue;
          const mx = b.x2 - b.x1, my = b.y2 - b.y1, lenB = Math.hypot(mx, my);
          if (lenB < 20) continue;
          const db = segDeg(mx, my);
          if (Math.min(angDiff(da, db), angDiff((da + 180) % 360, db)) > 5) continue;
          const t1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy, t2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
          const ov = Math.min(lenA, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2));
          if (ov < minPar) continue;
          const gap = Math.abs((b.x1 - a.x1) * (-uy) + (b.y1 - a.y1) * ux);
          const basisW = Math.max(num(a.width, 0), num(b.width, 0));
          const target = basisW * factor;
          if (gap >= target - 0.1) continue;
          const pk = [a.net, b.net].sort().join('|') + '@' + a.layer;
          if (flaggedPairs.has(pk)) continue;
          flaggedPairs.add(pk);
          routingMetrics.parallelSpacingHits = (routingMetrics.parallelSpacingHits || 0) + 1;
          addFinding({ category: 'parallelSpacing', severity: 'warning', net: a.net, neighborNet: b.net, layer: a.layer,
            parallelMil: round(ov), centerGapMil: round(gap, 1), target3WMil: round(target, 1),
            basesWidthMil: round(basisW, 1),
            message: '普通信号 ' + a.net + ' 与 ' + b.net + ' 在层 ' + a.layer + ' 平行伴行 ' + round(ov) +
              'mil，中心距 ' + round(gap, 1) + 'mil < ' + factor + 'W(' + round(target, 1) + '，按 max 线宽)；3W 串扰初筛候选，不是最终判定（同组/差分/阻抗有依据时按项目约束）' });
        }
      }
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'parallelSpacing', message: '普通信号 3W 初筛失败：' + msgOf(e) }); }

  // ---------- v3.7 高速总线检查（新增 3 项，不改原 31 项） ----------
  // 只有在显式传 A.highSpeed（busGroups / diffPairs / clockNets）且 checks 含新类别时才跑：
  // 旧调用（不传 highSpeed）行为完全不变。
  let highSpeedMetrics = null;
  let highSpeedEvidence = null;
  try {
    const __hsCfg = (A.highSpeed && typeof A.highSpeed === 'object') ? A.highSpeed : (RV.highSpeed && typeof RV.highSpeed === 'object' ? RV.highSpeed : null);
    const __hsMissing = [];
    if (enabled('busLength') && (!__hsCfg || __hsCfg.busGroups == null)) __hsMissing.push('highSpeed.busGroups');
    if (enabled('diffPairHighSpeed') && (!__hsCfg || __hsCfg.diffPairs == null)) __hsMissing.push('highSpeed.diffPairs');
    if (enabled('clockNet') && (!__hsCfg || (__hsCfg.clockNets == null && __hsCfg.clocks == null))) __hsMissing.push('highSpeed.clockNets');
    if (__hsMissing.length) {
      highSpeedEvidence = makeEvidence({ detail: 'not_in_source', reason: '高速总线检查所需配置未提供，不能把未执行项视为通过', missing: __hsMissing });
    }
    if (__hsCfg && (enabled('busLength') || enabled('diffPairHighSpeed') || enabled('clockNet'))) {
      const __HS = (function () {
// lceda-pro skill / highspeed_check.js (v3.7) — 高速总线离线检查（纯函数，不依赖画布）
//
// 用途：给 pcb_review 的 data.highSpeedMetrics / findings 提供数据，也可独立 node 运行：
//   node scripts/js/highspeed_check.js input.json > report.json
//
// 输入（JSON）：
// {
//   "segments": [{net,layer,x1,y1,x2,y2,width}],
//   "vias":     [{net,x,y,diameter}],
//   "busGroups":[ {id, nets:[...], maxDeltaMil?:200, viaLengthMil?:20} ],
//   "diffPairs":[ {name, pNet, nNet, maxSkewMil?:20, pitchMil?:10,
//                  spacingToleranceMil?:2, spacingJumpMil?:5, maxSpacingJumps?:0} ],
//   "clockNets":[ {net, maxLengthMil?:4000, maxVias?:2, spacingFactor?:3} ],
//   "options":   {viaLengthMil:20, busMaxLengthDeltaMil:200, diffPairMaxSkewMil:20,
//                 clockMaxLengthMil:4000, clockMaxVias:2, clockSpacingFactor:3, sampleStepMil:5}
// }
//
// 输出 {findings:[...], metrics:{busGroups,...,diffPairs,...,clockNets...},
//       summary:{byCategory, errorCategories, totalFindings, passed}}
// finding 的形状与 pcb_review 现有 31 项一致（category / severity / message + 数值字段），
// 新增 3 个 category：busLength / diffPairHighSpeed / clockNet。
//
// 阈值默认值来源（也写进 CHANGES-v3.7.md）：
//   - busMaxLengthDeltaMil=200、diffPairMaxSkewMil=20：用户 v3.7 任务明确给定；
//   - viaLengthMil=20（每孔折算）、diffPairSpacingToleranceMil=2、spacingJumpMil=5、
//     maxSpacingJumps=0、sampleStepMil=5：本 skill 的保守默认（可在 options/组里覆盖）；
//   - clockMaxLengthMil=4000、clockMaxVias=2、clockSpacingFactor=3：沿用 review 的
//     highSpeedMaxVias=2 / highSpeedSpacingFactor=3 口径的保守默认，不是 JEDEC 硬指标，
//     必须按器件手册/协议/实际板子覆盖。
'use strict';

const DEFAULTS = {
  viaLengthMil: 20,
  busMaxLengthDeltaMil: 200,
  diffPairMaxSkewMil: 20,
  diffPairSpacingToleranceMil: 2,
  diffPairSpacingJumpMil: 5,
  diffPairMaxSpacingJumps: 0,
  diffPairPitchMil: 0, // 0 = 未给目标间距：只报测量值，不判平均间距
  clockMaxLengthMil: 4000,
  clockMaxVias: 2,
  clockSpacingFactor: 3,
  sampleStepMil: 5,
};

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p == null ? 2 : p)) / 10 ** (p == null ? 2 : p);

function distPointSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// 两个线段的最小距离（足够用于启发式检查；端点采样 + 相交判定）
function segSegDist(a, b) {
  // 共线/相交粗略判定：如果任一端点在对方上为 0，再用端点-线段距离取最小
  const d = Math.min(
    distPointSeg(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
    distPointSeg(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
    distPointSeg(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
    distPointSeg(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2)
  );
  // 相交（proper intersection）→ 0（用方向叉积）
  const d1x = a.x2 - a.x1, d1y = a.y2 - a.y1;
  const d2x = b.x2 - b.x1, d2y = b.y2 - b.y1;
  const cross = d1x * d2y - d1y * d2x;
  if (Math.abs(cross) > 1e-9) {
    const t = ((b.x1 - a.x1) * d2y - (b.y1 - a.y1) * d2x) / cross;
    const u = ((b.x1 - a.x1) * d1y - (b.y1 - a.y1) * d1x) / cross;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return d;
}

function measureNetLengths(segments, vias, viaLengthMil) {
  const viaLen = num(viaLengthMil, DEFAULTS.viaLengthMil);
  const out = {};
  for (const s of segments || []) {
    if (!s.net) continue;
    const o = out[s.net] || (out[s.net] = { lengthMil: 0, viaCount: 0 });
    o.lengthMil += Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  }
  for (const v of vias || []) {
    if (!v.net) continue;
    const o = out[v.net] || (out[v.net] = { lengthMil: 0, viaCount: 0 });
    o.viaCount += 1;
  }
  for (const k of Object.keys(out)) {
    out[k].lengthWithViasMil = out[k].lengthMil + out[k].viaCount * viaLen;
    out[k].lengthMil = round(out[k].lengthMil, 2);
    out[k].lengthWithViasMil = round(out[k].lengthWithViasMil, 2);
  }
  return out;
}

// 对差分对：沿 P 线每 sampleStepMil 采一点，量到 N 线的最短中心距，
// 统计平均间距 + 相邻采样点间距突变数。
function measureDiffPair(pNet, nNet, segs, options) {
  const step = Math.max(0.5, num(options.sampleStepMil, DEFAULTS.sampleStepMil));
  const pSegs = (segs || []).filter((s) => s.net === pNet);
  const nSegs = (segs || []).filter((s) => s.net === nNet);
  if (!pSegs.length || !nSegs.length) return { avgSpacingMil: null, spacingJumps: 0, samples: 0, maxSpacingMil: null, minSpacingMil: null };
  let sum = 0, count = 0, jumps = 0, minGap = Infinity, maxGap = 0;
  const jumpMil = Math.max(0.01, num(options.diffPairSpacingJumpMil, DEFAULTS.diffPairSpacingJumpMil));
  const pitch = num(options.diffPairPitchMil, 0);
  let inBad = false;
  for (const ps of pSegs) {
    const len = Math.hypot(ps.x2 - ps.x1, ps.y2 - ps.y1);
    const n = Math.max(1, Math.ceil(len / step));
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = ps.x1 + (ps.x2 - ps.x1) * t, y = ps.y1 + (ps.y2 - ps.y1) * t;
      let g = Infinity;
      for (const ns of nSegs) g = Math.min(g, distPointSeg(x, y, ns.x1, ns.y1, ns.x2, ns.y2));
      sum += g; count++;
      if (g < minGap) minGap = g;
      if (g > maxGap) maxGap = g;
      if (pitch > 0) {
        // 有目标 pitch：偏离 pitch 超过 jumpMil 的连续采样段 = 一处“间距突变/不均匀段”
        const bad = Math.abs(g - pitch) > jumpMil;
        if (bad && !inBad) jumps++;
        inBad = bad;
      } else if (prev != null && Math.abs(g - prev) > jumpMil) jumps++;
      prev = g;
    }
  }
  return {
    avgSpacingMil: count ? round(sum / count, 2) : null,
    spacingJumps: jumps,
    samples: count,
    maxSpacingMil: count ? round(maxGap, 2) : null,
    minSpacingMil: count ? round(minGap, 2) : null,
  };
}

function normalizeBusGroups(data) {
  const raw = data.busGroups;
  return Array.isArray(raw) ? raw : [];
}
function normalizeDiffPairs(data) {
  let raw = data.diffPairs;
  if (!raw) return [];
  if (!Array.isArray(raw)) raw = Object.values(raw);
  return raw.map((p) => {
    if (typeof p === 'string') return { name: p, pNet: p.split('/')[0], nNet: p.split('/')[1] };
    const pNet = p.pNet || p.p || p.pNetName || p.positiveNet || '';
    const nNet = p.nNet || p.n || p.nNetName || p.negativeNet || '';
    return Object.assign({}, p, { name: p.name || (pNet + '/' + nNet), pNet, nNet });
  }).filter((p) => p.pNet && p.nNet);
}
function normalizeClocks(data) {
  let raw = data.clockNets || data.clocks || [];
  if (!Array.isArray(raw)) raw = Object.values(raw);
  return raw.map((c) => (typeof c === 'string' ? { net: c } : c)).filter((c) => c && c.net);
}

function runHighSpeedChecks(data) {
  const input = data || {};
  const opts = Object.assign({}, DEFAULTS, input.options || {});
  const segs = input.segments || input.segs || [];
  const vias = input.vias || [];
  const lengths = measureNetLengths(segs, vias, opts.viaLengthMil);
  const findings = [];
  const metrics = { busGroups: [], diffPairs: [], clockNets: [] };

  for (const g of normalizeBusGroups(input)) {
    const nets = (g.nets || g.netNames || []).map(String);
    const viaLen = num(g.viaLengthMil, opts.viaLengthMil);
    const thr = num(g.maxDeltaMil, num(g.maxLengthDeltaMil, opts.busMaxLengthDeltaMil));
    const present = nets.filter((n) => lengths[n]);
    const missing = nets.filter((n) => !lengths[n]);
    const rows = present.map((n) => ({
      net: n,
      lengthMil: lengths[n].lengthMil,
      viaCount: lengths[n].viaCount,
      lengthWithViasMil: round(lengths[n].lengthMil + lengths[n].viaCount * viaLen, 2),
    })).sort((a, b) => a.lengthWithViasMil - b.lengthWithViasMil);
    const m = {
      id: g.id || g.name || 'bus', nets, present, missing,
      viaLengthMil: viaLen, thresholdMil: thr,
      maxDeltaMil: rows.length ? round(rows[rows.length - 1].lengthWithViasMil - rows[0].lengthWithViasMil, 2) : null,
      maxNet: rows.length ? rows[rows.length - 1].net : null,
      minNet: rows.length ? rows[0].net : null,
      lengths: rows, withinTolerance: true,
    };
    if (rows.length >= 2) {
      m.withinTolerance = m.maxDeltaMil <= thr + 1e-6;
      if (!m.withinTolerance) {
        findings.push({
          category: 'busLength', severity: 'error', check: 'busLength', group: m.id,
          nets, maxNet: m.maxNet, minNet: m.minNet,
          maxLengthMil: rows[rows.length - 1].lengthWithViasMil, minLengthMil: rows[0].lengthWithViasMil,
          maxDeltaMil: m.maxDeltaMil, thresholdMil: thr,
          message: '总线组 ' + m.id + ' 组内最大长度差 ' + m.maxDeltaMil + 'mil > 阈值 ' + thr + 'mil：最长 ' + m.maxNet + '=' + rows[rows.length - 1].lengthWithViasMil + 'mil，最短 ' + m.minNet + '=' + rows[0].lengthWithViasMil + 'mil',
        });
      }
    }
    metrics.busGroups.push(m);
  }

  for (const pair of normalizeDiffPairs(input)) {
    const pNet = pair.pNet, nNet = pair.nNet;
    const p = lengths[pNet], n = lengths[nNet];
    const viaLen = num(pair.viaLengthMil, opts.viaLengthMil);
    const pLen = p ? round(p.lengthMil + p.viaCount * viaLen, 2) : null;
    const nLen = n ? round(n.lengthMil + n.viaCount * viaLen, 2) : null;
    const skew = pLen != null && nLen != null ? round(Math.abs(pLen - nLen), 2) : null;
    const maxSkew = num(pair.maxSkewMil, opts.diffPairMaxSkewMil);
    const pitch = num(pair.pitchMil, opts.diffPairPitchMil);
    const tol = num(pair.spacingToleranceMil, opts.diffPairSpacingToleranceMil);
    const geo = measureDiffPair(pNet, nNet, segs, Object.assign({}, opts, {
      diffPairSpacingJumpMil: num(pair.spacingJumpMil, opts.diffPairSpacingJumpMil),
      diffPairPitchMil: pitch,
    }));
    const maxJumps = num(pair.maxSpacingJumps, opts.diffPairMaxSpacingJumps);
    const m = Object.assign({
      name: pair.name || (pNet + '/' + nNet), pair: pair.name || (pNet + '/' + nNet), pNet, nNet,
      pLengthMil: pLen, nLengthMil: nLen, skewMil: skew, thresholdMil: maxSkew,
      pitchMil: pitch || null, spacingToleranceMil: tol,
      maxSpacingJumps: maxJumps, spacingJumpMil: num(pair.spacingJumpMil, opts.diffPairSpacingJumpMil),
      withinSkew: skew != null ? skew <= maxSkew + 1e-6 : null,
      withinAvgSpacing: (pitch > 0 && geo.avgSpacingMil != null) ? Math.abs(geo.avgSpacingMil - pitch) <= tol + 1e-6 : null,
      withinJumps: geo.spacingJumps <= maxJumps,
    }, geo);
    m.withinTolerance = (m.withinSkew !== false) && (m.withinAvgSpacing !== false) && m.withinJumps;

    if (skew != null && skew > maxSkew + 1e-6) {
      findings.push({
        category: 'diffPairHighSpeed', severity: 'error', check: 'diffPairHighSpeed', subType: 'lengthSkew',
        pair: m.name, pNet, nNet, pLengthMil: pLen, nLengthMil: nLen,
        skewMil: skew, thresholdMil: maxSkew,
        message: '差分对 ' + m.name + ' 对内长度差 ' + skew + 'mil > 阈值 ' + maxSkew + 'mil（P=' + pLen + '，N=' + nLen + '，含过孔折算 ' + viaLen + 'mil/孔）',
      });
    }
    if (pitch > 0 && geo.avgSpacingMil != null && Math.abs(geo.avgSpacingMil - pitch) > tol + 1e-6) {
      findings.push({
        category: 'diffPairHighSpeed', severity: 'error', check: 'diffPairHighSpeed', subType: 'averageSpacing',
        pair: m.name, pNet, nNet, avgSpacingMil: geo.avgSpacingMil, pitchMil: pitch, toleranceMil: tol,
        minSpacingMil: geo.minSpacingMil, maxSpacingMil: geo.maxSpacingMil,
        message: '差分对 ' + m.name + ' 平均中心间距 ' + geo.avgSpacingMil + 'mil 偏离目标 ' + pitch + 'mil（容差 ±' + tol + 'mil）',
      });
    }
    if (geo.spacingJumps > maxJumps) {
      findings.push({
        category: 'diffPairHighSpeed', severity: 'error', check: 'diffPairHighSpeed', subType: 'spacingJump',
        pair: m.name, pNet, nNet, spacingJumps: geo.spacingJumps, maxSpacingJumps: maxJumps,
        spacingJumpMil: m.spacingJumpMil, avgSpacingMil: geo.avgSpacingMil,
        message: '差分对 ' + m.name + ' 间距突变 ' + geo.spacingJumps + ' 处 > 允许 ' + maxJumps + '（相邻采样点中心距变化 > ' + m.spacingJumpMil + 'mil）',
      });
    }
    metrics.diffPairs.push(m);
  }

  for (const c of normalizeClocks(input)) {
    const net = String(c.net);
    const L = lengths[net];
    const viaLen = num(c.viaLengthMil, opts.viaLengthMil);
    const lenWithVias = L ? round(L.lengthMil + L.viaCount * viaLen, 2) : null;
    const maxLen = num(c.maxLengthMil, opts.clockMaxLengthMil);
    const maxVias = num(c.maxVias, opts.clockMaxVias);
    const factor = num(c.spacingFactor, opts.clockSpacingFactor);
    const cSegs = segs.filter((s) => s.net === net);
    const width = cSegs.length ? Math.max.apply(null, cSegs.map((s) => num(s.width, 6))) : 6;
    let minCenter = Infinity, partner = null;
    for (const a of cSegs) {
      for (const b of segs) {
        if (b.net === net) continue;
        if (a.layer !== b.layer) continue;
        const d = segSegDist(a, b);
        if (d < minCenter) { minCenter = d; partner = b.net; }
      }
    }
    const required = round(width * factor, 2);
    const m = {
      net, lengthMil: lenWithVias, rawLengthMil: L ? L.lengthMil : null,
      viaCount: L ? L.viaCount : null, viaLengthMil: viaLen,
      maxLengthMil: maxLen, maxVias, widthMil: width, spacingFactor: factor,
      minCenterSpacingMil: isFinite(minCenter) ? round(minCenter, 2) : null,
      nearestNet: partner, requiredCenterSpacingMil: required,
      withinLength: lenWithVias != null ? lenWithVias <= maxLen + 1e-6 : null,
      withinVias: L ? L.viaCount <= maxVias : null,
      withinSpacing: isFinite(minCenter) ? minCenter >= required - 1e-6 : true,
    };
    m.withinTolerance = (m.withinLength !== false) && (m.withinVias !== false) && m.withinSpacing;
    if (m.withinLength === false) {
      findings.push({ category: 'clockNet', severity: 'error', check: 'clockNet', subType: 'length', net, lengthMil: lenWithVias, maxLengthMil: maxLen, message: '时钟网 ' + net + ' 长度 ' + lenWithVias + 'mil（含过孔折算）> 上限 ' + maxLen + 'mil' });
    }
    if (m.withinVias === false) {
      findings.push({ category: 'clockNet', severity: 'error', check: 'clockNet', subType: 'viaCount', net, viaCount: L.viaCount, maxVias, message: '时钟网 ' + net + ' 过孔数 ' + L.viaCount + ' > 上限 ' + maxVias });
    }
    if (m.withinSpacing === false) {
      findings.push({ category: 'clockNet', severity: 'error', check: 'clockNet', subType: 'spacing', net, minCenterSpacingMil: m.minCenterSpacingMil, requiredCenterSpacingMil: required, nearestNet: partner, widthMil: width, spacingFactor: factor, message: '时钟网 ' + net + ' 与相邻网 ' + partner + ' 最小中心间距 ' + m.minCenterSpacingMil + 'mil < ' + factor + 'W = ' + required + 'mil' });
    }
    metrics.clockNets.push(m);
  }

  const byCategory = {};
  let errors = 0;
  for (const f of findings) { byCategory[f.category] = (byCategory[f.category] || 0) + 1; if (f.severity === 'error') errors++; }
  return {
    findings,
    metrics,
    summary: { byCategory, errorCategories: Object.keys(byCategory), totalFindings: findings.length, errors, passed: errors === 0 },
  };
}


        return { runHighSpeedChecks };
      })();
      const __hsOpts = Object.assign({
        viaLengthMil: num(RV.highSpeedViaLengthMil, 20),
        busMaxLengthDeltaMil: num(RV.highSpeedBusMaxDeltaMil, 200),
        diffPairMaxSkewMil: num(RV.highSpeedDiffPairMaxSkewMil, 20),
        clockMaxLengthMil: num(RV.highSpeedClockMaxLengthMil, 4000),
        clockMaxVias: num(RV.highSpeedClockMaxVias, 2),
        clockSpacingFactor: num(RV.highSpeedClockSpacingFactor, 3),
      }, __hsCfg.options || {});
      const __hs = __HS.runHighSpeedChecks({
        segments: segs, vias: viaPts,
        busGroups: __hsCfg.busGroups, diffPairs: __hsCfg.diffPairs,
        clockNets: __hsCfg.clockNets || __hsCfg.clocks,
        options: __hsOpts,
      });
      for (const __hf of __hs.findings) {
        if (enabled(__hf.category)) addFinding(__hf);
      }
      highSpeedMetrics = __hs.metrics;
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'highSpeedBus', message: '高速总线检查失败：' + msgOf(e) }); }

  // ---------- v5.4 新增 #37 weakJunction（同网弱接头/擦边细颈）& #38 danglingStub（残尾/悬空枝/重复线） ----------
  let junctionMetrics = null;
  try {
    if (enabled('weakJunction') || enabled('danglingStub')) {
      const tolMil = num(RV.weakJunctionTolMil, 0.15);     // ~0.0038mm 中心线对齐容差
      const nearGapMil = num(RV.weakJunctionNearGapMil, 0.4); // ~0.01mm 近距细颈窗口
      const landMarginMil = num(RV.weakJunctionLandingMarginMil, 0.8); // ~0.02mm 焊盘/过孔落点余量
      const localRadMil = num(RV.weakJunctionLocalRadiusMil, 26); // ~0.65mm 局部连通排除半径
      const stubTolMil = num(RV.danglingStubTolMil, 2.0); // ~0.05mm 端点连接容差

      const lineSegs = segs.filter((s) => s.net && s.kind !== 'arc');
      const arcSegs = segs.filter((s) => s.net && s.kind === 'arc');
      const byNetSegs = new Map();
      for (const s of lineSegs) {
        if (!byNetSegs.has(s.net)) byNetSegs.set(s.net, []);
        byNetSegs.get(s.net).push(s);
      }
      const byNetArcs = new Map();
      for (const s of arcSegs) {
        if (!byNetArcs.has(s.net)) byNetArcs.set(s.net, []);
        byNetArcs.get(s.net).push(s);
      }
      const byNetPads = new Map();
      for (const p of pads) {
        if (!p.net || !p.box) continue;
        if (!byNetPads.has(p.net)) byNetPads.set(p.net, []);
        byNetPads.get(p.net).push(p);
      }
      const byNetVias = new Map();
      for (const v of viaInfo) {
        if (!v.net) continue;
        if (!byNetVias.has(v.net)) byNetVias.set(v.net, []);
        byNetVias.get(v.net).push(v);
      }

      const padLayersOf = (p) => (p.layerIds && p.layerIds.length ? p.layerIds : [comps[p.compIndex] ? comps[p.compIndex].layer : 1]);
      const insetBox = (b, ins) => {
        const hw = Math.max(0.05, (b.maxX - b.minX) / 2 - ins);
        const hh = Math.max(0.05, (b.maxY - b.minY) / 2 - ins);
        const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
        return { minX: cx - hw, maxX: cx + hw, minY: cy - hh, maxY: cy + hh };
      };
      let weakCount = 0, stubCount = 0, dupCount = 0;

      for (const [net, nSegs] of byNetSegs.entries()) {
        const nArcs = byNetArcs.get(net) || [];
        const nPads = byNetPads.get(net) || [];
        const nVias = byNetVias.get(net) || [];

        // #37 weakJunction：同网同层线-线 / 线-焊盘 / 线-过孔仅边缘擦边未对齐中心线
        if (enabled('weakJunction')) {
          const strongLineLine = (a, b) => a.layer === b.layer && segSegDist(a, b) <= tolMil;
          const strongLineVia = (s, v) => {
            const r = v.diameter / 2, half = s.width / 2;
            const d = pointSegDist(v.x, v.y, s.x1, s.y1, s.x2, s.y2);
            return d <= Math.max(tolMil, r - Math.min(r, half) - landMarginMil);
          };
          const strongLinePad = (s, p) => {
            if (!padLayersOf(p).includes(s.layer)) return false;
            const ins = Math.min(landMarginMil, Math.min(p.box.maxX - p.box.minX, p.box.maxY - p.box.minY) / 4);
            return segRectDist(s, insetBox(p.box, ins)) <= tolMil;
          };
          const hasLocalBridge = (aIdx, targetType, targetIdx, layer, mx, my) => {
            // 仅在局部半径内做同层强连接 BFS（v5.9.4：计入同层同网圆弧弦段作为合法桥接）
            const nodes = [];
            for (let k = 0; k < nSegs.length; k += 1) {
              const s = nSegs[k];
              if (s.layer !== layer) continue;
              if (pointSegDist(mx, my, s.x1, s.y1, s.x2, s.y2) <= localRadMil) nodes.push({ kind: 'line', idx: k, ref: s });
            }
            if (nArcs.length) {
              const arcRad = Math.max(localRadMil, 60);
              for (let k = 0; k < nArcs.length; k += 1) {
                const s = nArcs[k];
                if (s.layer !== layer) continue;
                if (pointSegDist(mx, my, s.x1, s.y1, s.x2, s.y2) <= arcRad) nodes.push({ kind: 'arc', idx: k, ref: s });
              }
            }
            for (let k = 0; k < nPads.length; k += 1) {
              const p = nPads[k];
              if (!padLayersOf(p).includes(layer)) continue;
              if (pointRectDist(mx, my, p.box) <= localRadMil) nodes.push({ kind: 'pad', idx: k, ref: p });
            }
            for (let k = 0; k < nVias.length; k += 1) {
              const v = nVias[k];
              if (Math.hypot(mx - v.x, my - v.y) <= localRadMil + v.diameter / 2) nodes.push({ kind: 'via', idx: k, ref: v });
            }
            const keyOf = (nd) => nd.kind + ':' + nd.idx;
            const startKey = 'line:' + aIdx, goalKey = targetType + ':' + targetIdx;
            const startNode = nodes.find((nd) => keyOf(nd) === startKey);
            if (!startNode) return false;
            const vis = new Set([startKey]);
            const stack = [startNode];
            const isSegKind = (k) => k === 'line' || k === 'arc';
            while (stack.length) {
              const cur = stack.pop();
              for (const nxt of nodes) {
                const nk = keyOf(nxt);
                if (vis.has(nk)) continue;
                let okJoin = false;
                if (isSegKind(cur.kind) && isSegKind(nxt.kind)) okJoin = strongLineLine(cur.ref, nxt.ref);
                else if (isSegKind(cur.kind) && nxt.kind === 'via') okJoin = strongLineVia(cur.ref, nxt.ref);
                else if (cur.kind === 'via' && isSegKind(nxt.kind)) okJoin = strongLineVia(nxt.ref, cur.ref);
                else if (isSegKind(cur.kind) && nxt.kind === 'pad') okJoin = strongLinePad(cur.ref, nxt.ref);
                else if (cur.kind === 'pad' && isSegKind(nxt.kind)) okJoin = strongLinePad(nxt.ref, cur.ref);
                else if ((cur.kind === 'via' && nxt.kind === 'pad') || (cur.kind === 'pad' && nxt.kind === 'via')) {
                  const v = cur.kind === 'via' ? cur.ref : nxt.ref;
                  const p = cur.kind === 'pad' ? cur.ref : nxt.ref;
                  const ins = Math.min(landMarginMil, Math.min(p.box.maxX - p.box.minX, p.box.maxY - p.box.minY) / 4);
                  okJoin = pointRectDist(v.x, v.y, insetBox(p.box, ins)) <= tolMil;
                }
                if (okJoin) {
                  if (nk === goalKey) return true;
                  vis.add(nk);
                  stack.push(nxt);
                }
              }
            }
            return false;
          };

          for (let i = 0; i < nSegs.length; i += 1) {
            const a = nSegs[i];
            // 线×线
            for (let j = i + 1; j < nSegs.length; j += 1) {
              const b = nSegs[j];
              if (a.layer !== b.layer || strongLineLine(a, b)) continue;
              const d = segSegDist(a, b);
              const gap = d - (a.width + b.width) / 2;
              if (gap > nearGapMil) continue;
              const mx = (a.x1 + a.x2 + b.x1 + b.x2) / 4, my = (a.y1 + a.y2 + b.y1 + b.y2) / 4;
              if (hasLocalBridge(i, 'line', j, a.layer, mx, my)) continue;
              weakCount += 1;
              addFinding({ category: 'weakJunction', severity: 'warning', subType: 'line-line', net, layer: a.layer, centerlineDistMil: round(d, 2), copperGapMil: round(gap, 2), primitives: [a.pid, b.pid], message: '同网 ' + net + '（层 ' + a.layer + '）走线 ' + a.pid + ' 与 ' + b.pid + ' 中心线未对齐（距 ' + round(d, 2) + 'mil，铜隙 ' + round(gap, 2) + 'mil），仅边缘擦边存在细颈弱接头风险' });
            }
            // 线×焊盘
            for (let j = 0; j < nPads.length; j += 1) {
              const p = nPads[j];
              if (!padLayersOf(p).includes(a.layer) || strongLinePad(a, p)) continue;
              const gap = segRectDist(a, p.box) - a.width / 2;
              if (gap > nearGapMil) continue;
              if (hasLocalBridge(i, 'pad', j, a.layer, p.x, p.y)) continue;
              weakCount += 1;
              addFinding({ category: 'weakJunction', severity: 'warning', subType: 'line-pad', net, layer: a.layer, pad: p.comp + '.' + p.padNumber, copperGapMil: round(gap, 2), primitives: [a.pid], message: '同网 ' + net + '（层 ' + a.layer + '）走线 ' + a.pid + ' 仅擦边接触焊盘 ' + p.comp + '.' + p.padNumber + '，未充分落入焊盘有效区' });
            }
            // 线×过孔
            for (let j = 0; j < nVias.length; j += 1) {
              const v = nVias[j];
              if (strongLineVia(a, v)) continue;
              const d = pointSegDist(v.x, v.y, a.x1, a.y1, a.x2, a.y2);
              const gap = d - v.diameter / 2 - a.width / 2;
              if (gap > nearGapMil) continue;
              if (hasLocalBridge(i, 'via', j, a.layer, v.x, v.y)) continue;
              weakCount += 1;
              addFinding({ category: 'weakJunction', severity: 'warning', subType: 'line-via', net, layer: a.layer, viaId: v.pid, copperGapMil: round(gap, 2), primitives: [a.pid, v.pid], message: '同网 ' + net + '（层 ' + a.layer + '）走线 ' + a.pid + ' 仅擦边接触过孔 ' + v.pid + '，未对齐过孔中心' });
            }
          }
        }

        // #38 danglingStub：悬空残尾与完全重合回头线（仅在板面存在真实焊盘/过孔时扫描，避开孤立单元测试线段干扰）
        if (enabled('danglingStub') && (nPads.length > 0 || nVias.length > 0)) {
          const isTerm = (px, py, layer) => {
            for (const p of nPads) {
              if (!padLayersOf(p).includes(layer)) continue;
              if (pointRectDist(px, py, p.box) <= stubTolMil) return true;
            }
            for (const v of nVias) {
              if (Math.hypot(px - v.x, py - v.y) <= v.diameter / 2 + stubTolMil) return true;
            }
            return false;
          };
          for (let i = 0; i < nSegs.length; i += 1) {
            const a = nSegs[i];
            // 重合重复线
            for (let j = i + 1; j < nSegs.length; j += 1) {
              const b = nSegs[j];
              if (a.layer !== b.layer) continue;
              const d1 = Math.min(Math.hypot(a.x1 - b.x1, a.y1 - b.y1), Math.hypot(a.x1 - b.x2, a.y1 - b.y2));
              const d2 = Math.min(Math.hypot(a.x2 - b.x1, a.y2 - b.y1), Math.hypot(a.x2 - b.x2, a.y2 - b.y2));
              if (d1 <= stubTolMil && d2 <= stubTolMil) {
                dupCount += 1;
                addFinding({ category: 'danglingStub', severity: 'warning', subType: 'duplicateOverlap', net, layer: a.layer, primitives: [a.pid, b.pid], message: '同网 ' + net + '（层 ' + a.layer + '）存在完全重合的重复走线段 ' + a.pid + ' / ' + b.pid });
              }
            }
            // 悬空端点（排除 GND 铺铜回流短枝以外的非端子叶端）
            for (const [endName, px, py] of [['start', a.x1, a.y1], ['end', a.x2, a.y2]]) {
              if (isTerm(px, py, a.layer)) continue;
              let touched = false;
              for (let j = 0; j < nSegs.length; j += 1) {
                if (i === j || nSegs[j].layer !== a.layer) continue;
                const b = nSegs[j];
                if (pointSegDist(px, py, b.x1, b.y1, b.x2, b.y2) <= stubTolMil) { touched = true; break; }
              }
              if (!touched && nArcs.length) {
                for (let j = 0; j < nArcs.length; j += 1) {
                  const b = nArcs[j];
                  if (b.layer !== a.layer) continue;
                  if (pointSegDist(px, py, b.x1, b.y1, b.x2, b.y2) <= stubTolMil) { touched = true; break; }
                }
              }
              if (!touched) {
                stubCount += 1;
                addFinding({ category: 'danglingStub', severity: 'warning', subType: 'danglingEnd', net, layer: a.layer, end: endName, point: { x: round(px, 1), y: round(py, 1) }, primitiveId: a.pid, message: '网络 ' + net + '（层 ' + a.layer + '）走线 ' + a.pid + ' 的 ' + endName + ' 端 (' + round(px, 1) + ',' + round(py, 1) + 'mil) 为悬空残尾（未接焊盘/过孔/干线；若是刻意接地铜回流端或测试枝请核实保留）' });
              }
            }
          }
        }
      }
      junctionMetrics = { weakJunctions: weakCount, danglingStubs: stubCount, duplicateOverlaps: dupCount };
    }
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'weakJunction/danglingStub', message: '同网接头/残尾检查失败：' + msgOf(e) }); }


  // ---------- v5.8 第10段新增 #39-43（lib 纯函数，旧 38 项不回归） ----------
  // 数据缺失类 UNMEASURED（无平面分割/电压/散热数据）不进 findings、不改变 passed，
  // 单独列入 data.reviewChecksV58.unmeasured；真实检出才进 findings。
  let reviewChecksV58 = null;
  try {
    const v58 = runReviewChecksV58({
      segments: segs, vias: viaInfo, pads, components: comps,
      planeSplits: A.planeSplits || RV.planeSplits || [],
      netVoltages: A.netVoltages || RV.netVoltages || null,
      referenceLayers: A.referenceLayers || RV.referenceLayers || null,
      antipads: A.antipads || RV.antipads || [],
    }, { enabled: checks, classify: classifyNet });
    const unmeasured = [];
    for (const f of v58.findings) {
      if (f.evidence === 'UNMEASURED' && /^(no-split-data|voltage-missing|no-thermal-data)$/.test(f.subType || '')) unmeasured.push(f);
      else addFinding(f);
    }
    reviewChecksV58 = { checkCount: 43, byCheck: v58.byCheck, unmeasured };
  } catch (e) { addFinding({ category: 'checkError', severity: 'error', check: 'reviewChecksV58', message: 'v5.8 新增检查执行失败：' + msgOf(e) }); }

  // ---------- 汇总 ----------
  const failOn = Array.isArray(RV.failOn) ? RV.failOn : DEFAULTS.review.failOn;
  const failedCats = Object.keys(catCounts).filter((c) => (failOn.includes(c) && catCounts[c] > 0) || errorCats.has(c));
  const passed = failedCats.length === 0 && findings.every((f) => f.category !== 'checkError');
  const total = Object.values(catCounts).reduce((a, b) => a + b, 0);
  const droppedFindings = Math.max(0, total - findings.length);
  const truncated = droppedFindings > 0;
  if (maxTotal > 0) markPartial(truncated ? '用户显式 maxFindings 限额导致 findings 输出不完整' : '用户显式设置 maxFindings 上限，证据完整性受参数约束', truncated ? 'findings.dropped' : 'findings.maxFindings');
  if (W.length) markPartial('部分几何或源数据不可读', 'source-data');
  if (skipped.polysComplex > 0 || skipped.polysNoCal > 0) markPartial('部分折线几何未纳入检查', 'polyline-geometry');
  const summary = { totalFindings: total, byCategory: catCounts, storedFindings: findings.length, droppedFindings, truncated, findingsComplete: !truncated, failedCategories: failedCats, errorCategories: Array.from(errorCats), failOn };
  const pourSource = [];
  for (const pour of pours) {
    try { pourSource.push({ net: pour.getState_Net() || '', layer: num(pour.getState_Layer(), 0) }); }
    catch (e) { markPartial('部分铺铜数据不可读', 'pour-geometry'); }
  }
  const snapshotSource = {
    pcbUuid,
    components: comps,
    pads,
    boardBox,
    activeCopper,
    outerOz,
    nets: allNets,
    pours: pourSource,
    vias: viaInfo,
    segments: segs,
    ratlines: { total: rats.total, length: rats.length, byNet: Array.from(rats.byNet.entries()) },
    skippedPolylines: skipped,
  };
  const snapshotHash = hashSource(snapshotSource);
  const stale = !!(A.expectedSnapshotHash && A.expectedSnapshotHash !== snapshotHash);
  const evidenceDetail = stale ? 'stale' : (sourcePartial ? 'partial' : (highSpeedEvidence ? 'not_in_source' : null));
  if (stale && !evidenceMissing.includes('current-snapshot-match')) evidenceMissing.push('current-snapshot-match');
  if (highSpeedEvidence) {
    for (const item of highSpeedEvidence.missing) if (!evidenceMissing.includes(item)) evidenceMissing.push(item);
  }
  const evidenceReason = stale ? '预期快照哈希与当前真实读取数据不一致，禁止沿用旧证据'
    : (evidenceReasons.length ? evidenceReasons.join('；') : (highSpeedEvidence ? highSpeedEvidence.reason : null));
  const data = {
    pcb: { board: board.name, uuid: pcbUuid },
    passed, summary, findings, layoutMetrics, routingMetrics,
    snapshotHash,
    evidence: snapshotEvidence({ expectedHash: A.expectedSnapshotHash, actualHash: snapshotHash, detail: evidenceDetail, complete: !sourcePartial, sourcePresent: !highSpeedEvidence, measured: passed, knownFailure: !passed, reason: evidenceReason, missing: evidenceMissing }),
    thresholds: { stage: requestedStage != null ? requestedStage : null, status: requestedStage != null ? 'APPLIED' : 'DEFAULT', overrides: (requestedStage != null && A.profile && isObj(A.profile.review) && isObj(A.profile.review.stages) && isObj(A.profile.review.stages[requestedStage])) ? A.profile.review.stages[requestedStage] : {}, effectiveOverrides: stageOverrides },
    stats: {
      components: comps.length, pads: pads.length, nets: allNets.length, pours: pours.length, vias: vias.length,
      lines: lines.length, polylines: polylines.length, arcs: arcsCount, segments: segs.length,
      ratlines: rats.total, ratlineLength: rats.length,
      skippedPolylines: { complex: skipped.polysComplex, noCalibration: skipped.polysNoCal },
      copperLayers: activeCopper,
    },
    limits: [
      '本检查是启发式电气/DFM 体检（共 43 项，含圆弧/ARC 折线/焊盘铺铜/弱接头/残尾/跨分割参考面/酸角/爬电间隙/散热孔/阻抗突变），不能替代官方 run_drc。',
      '过孔为盲埋孔时短路检查被跳过（仅通孔/缝合孔参与走线-过孔短路判断）；自定义异形焊盘最小铜颈需结合官方 DRC 与人工复核。',
      '折线坐标根据图元包围盒自动校准，若本机多边形坐标语义不同可能影响角度/短路结果；异常时以 run_drc 为准。',
    ],
  };
  data.netClassOverrides = allNets.map((net) => {
    const info = classifyNetDetailed(net, A.netClass, A.profile && A.profile.netClass);
    return info.classOverride ? { net, class: info.class, classSource: info.classSource, classOverride: info.classOverride } : null;
  }).filter(Boolean);
  data.highSpeedMetrics = highSpeedMetrics;
  data.highSpeedEvidence = highSpeedEvidence || makeEvidence({ measured: true });
  data.junctionMetrics = junctionMetrics;
  data.reviewChecksV58 = reviewChecksV58;
  return ok(await snapshot(), data, (passed ? '体检通过' : '体检未通过') + '：发现 ' + total + ' 项（' + Object.keys(catCounts).map((c) => c + '=' + catCounts[c]).join('，') + '）');
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
