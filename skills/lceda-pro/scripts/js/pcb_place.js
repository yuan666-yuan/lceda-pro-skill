// lceda-pro skill / pcb_place.js
// 基于电气原理的 PCB 自动布局：加权飞线(HPWL)最小化 + 防重叠 + 板框约束 + 连接器贴边 + 去耦电容贴 IC 电源脚。
// 只移动未锁定 / 未被 fixed 指定 / 被 only 选中的器件；其它器件作为障碍物与飞线端点参与计算。
// 官方 API：eda.pcb_PrimitiveComponent.getAll / getAllPinsByPrimitiveId / modify、
//           eda.pcb_Primitive.getPrimitivesBBox / findPrimitives、eda.pcb_Document.beginCommandGroup/commitCommandGroup/rollbackCommandGroup/save。
const TOOL = 'pcb_place';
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
const { makeEvidence, hashSource } = (() => {
  let firstError = null;
  try {
    if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_EVIDENCE_STATUS__) return globalThis.__LCEDA_EVIDENCE_STATUS__;
    if (typeof require === 'function') return require('../lib/evidence_status.js');
  } catch (e) { firstError = e; }
  try {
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
  } catch (e) { firstError = firstError || e; }
  throw Object.assign(new Error('缺少共享模块 scripts/lib/evidence_status.js：请通过 scripts/lceda-run.ps1 运行' + (firstError ? '；' + msgOf(firstError) : '')), { code: 'EVIDENCE_STATUS_MODULE_UNAVAILABLE' });
})();

function rotateOffset(dx, dy, dRot, layer) {
  const k = ((dRot % 360) + 360) % 360;
  const ccw = layer === 2 ? (360 - k) % 360 : k;
  if (ccw === 90) return { dx: -dy, dy: dx };
  if (ccw === 180) return { dx: -dx, dy: -dy };
  if (ccw === 270) return { dx: dy, dy: -dx };
  return { dx, dy };
}

// 与 rules/design-profile.json 对齐的内置兜底值；运行器会把 profile 文件深合并进 args.profile
const DEFAULTS = {
  placement: {
    gridMil: 10, componentClearanceMil: 20, mountingHoleClearanceMil: 20, standoffClearanceMil: 0,
    thermal: { enabled: false, weightMil: 0, minDistanceMil: 80, patterns: ['BUCK', 'LDO', 'MOS', 'DCDC', 'CONVERTER', 'REGULATOR'] },
    icCourtyardExtraMil: 35, gndCorridorExtraMil: 15, edgeClearanceMil: 40, iterations: 180, restarts: 8, seed: 12345,
    legalizeMaxIterations: 3000, legalizeSearchStepMil: 20,
    allowRotation: true, allowConnectorRotation: true, allowIcRotation: true,
    uniformPassiveOrientation: true, orientGndPadOutward: true,
    crossingPenaltyMil: 45, compactPullWeight: 0.18, targetDensityRange: [0.2, 0.5],
    alignPolishMil: 25, bankAlignToleranceMil: 35, bankUniformPitch: true,
    netWeights: { signal: 1.0, lowSpeed: 1.0, power: 0.15, ground: 0.0, highSpeed: 2.5, highCurrent: 0.5, switching: 3.5, analogSensitive: 1.8 },
    connectorPatterns: ['^J\\d', '^USB', '^CON', '^CN', '^HDR', '^P\\d', '^DC\\d', '^SW\\d', '^HDMI', '^RJ45', '^ETH', '^SD', '^TF', '^SIM', '^FPC', '^SMA', '^AUDIO', '^JACK'],
    interfacePatterns: ['USB', 'TYPE[-_]?C', 'HDMI', 'RJ45', 'ETH', 'LAN', 'DC[-_]?IN', 'DC[-_]?JACK', 'AUDIO', 'JACK', 'SD[-_]?CARD', 'MICRO[-_]?SD', 'TF[-_]?CARD', 'SIM', 'FPC', 'SMA', 'VGA', 'DISPLAYPORT', 'DB9', 'RS232', 'XLR', 'BNC'],
    lockInterfaceOrientation: true,
    fixedPatterns: ['^MH\\d', '^H\\d', '^TP\\d'],
    icPatterns: ['^U\\d', '^IC\\d', '^Q\\d'],
    regulatorPatterns: ['^U\\d', '^VR\\d', '^LDO', '^DCDC'],
    ledPatterns: ['^LED\\d*', '^D\\d+'],
    switchPatterns: ['^SW\\d', '^KEY\\d*', '^BTN\\d*', '^K\\d+'],
    passivePairWeight: 3.2, regulatorClusterWeight: 3.6,
    decouplingPatterns: ['^C\\d'], decouplingWeight: 4.5,
    crystalPatterns: ['^Y\\d', '^X\\d', '^XTAL'], crystalWeight: 5.0, loadCapWeight: 5.0,
    esdPatterns: ['^TVS\\d*', '^ESD\\d*', '^D\\d+', '^Z\\d+'], esdWeight: 4.5,
    inductorPatterns: ['^L\\d', '^T\\d'],
    antennaPatterns: ['^ANT', '^U_ANT', '^AE\\d', '^RF_?ANT', '^WIFI_?ANT', '^BT_?ANT'],
    centerMainIC: true, edgeHugConnectors: true, connectorEdgeMarginMil: 0,
    edgeHugAntennas: true, antennaEdgeMarginMil: 0, antennaKeepawayMil: 120,
    topK: 3,
    congestion: {
      cellMil: 200, routingPitchMil: 12, maxWeightMil: 120, meanWeightMil: 20, overloadWeightMil: 80,
    },
    refinement: {
      enabled: true, iterations: 240, maxTimeMs: 1500,
      initialTemperatureMil: 80, cooling: 0.985, translationRadiusMil: 80,
    },
    costWeights: {
      overlap: 1000000000, outOfBounds: 1000000000, keepout: 1000000, zone: 1000000, edge: 1000000,
      decouplingDistanceMil: 0.5, crystalDistanceMil: 0.8, stickyDistanceMil: 0.08,
      compactnessMil: 0.06,
    },
    decouplingMaxDistanceMil: 100, crystalMaxDistanceMil: 150,
    silkscreen: {
      autoTidy: true, hideValueOnSilk: true, allowedOrientations: [0, 90],
      passiveFontSizeMil: 32, passiveLineWidthMil: 5, icFontSizeMil: 40, icLineWidthMil: 6,
      minFontSizeMil: 28, minLineWidthMil: 4.5, padClearanceMil: 6, bodyGapMil: 8,
    },
  },
  netPatterns: {
    ground: ['^GND', '^AGND$', '^DGND$', '^PGND$', '^GNDA$', '^GNDD$', '^VSS', '^0V$'],
    power: ['^VCC', '^VDD', '^VBAT', '^VIN', '^VBUS', '^VSYS', '^VOUT', '^VCORE', '^\\+?3V3', '^\\+?5V', '^\\+?12V', '^\\+?24V', '^PWR(?!(?:_|-)?(?:HOLD|KEY|BTN|BUTTON|EN|ENABLE|PG|GOOD|OK|DET|DETECT|STAT|STATUS|FAULT|INT|IRQ|RST|RESET|CTL|CTRL|LED|FLAG)(?:$|[_-]))', '^AVDD', '^DVDD', '^VREF'],
    highCurrent: ['^MOTOR', '^VCHG', '^BAT_?P', '^VDRV', '^COIL', '^HEATER'],
    switching: ['^SW\\d*$', '^LX\\d*$', '^PH\\d*$', '^PHASE', '^BUCK_?SW', '^BOOST_?SW', '^BOOT_?CAP', '^BST\\d*$'],
    analogSensitive: ['^FB\\d*$', '^VFB', '^VSENSE', '^COMP\\d*$', '^ADC', '^AIN', '^MIC', '^AUDIO', '^NTC', '^IREF'],
    lowSpeed: ['^SWD', 'SWDIO$', 'SWCLK$', '^JTAG', '^(JTAG_?|J)?(TCK|TMS|TDI|TDO|N?TRST)$'],
    highSpeed: ['^CLK', 'CLK$', '^XTAL', '^OSC', '^HSE', '^LSE', '^USB_?D[+-]?[PNM]?$', '^D[+-]$', '^MISO', 'MISO$', '^MOSI', 'MOSI$', '^SCK', 'SCK$', '^SCLK', 'SCLK$', '^QSPI', '^SDIO', '^ETH_', '^MIPI', '^HDMI', '^DDR', '^CAN_?[HL]$', '^RS485'],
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
const PL = P.placement || {};
const NP = P.netPatterns || {};
const thermalCfg = PL.thermal || {};
const thermalEnabled = thermalCfg.enabled === true;
const thermalWeightMil = Math.max(0, num(thermalCfg.weightMil, 0));
const thermalMinDistanceMil = Math.max(0, num(thermalCfg.minDistanceMil, 80));
const thermalPatterns = (Array.isArray(thermalCfg.patterns) ? thermalCfg.patterns : []).map((p) => new RegExp(p instanceof RegExp ? p.source : String(p), 'i'));
const matchers = (list) => (Array.isArray(list) ? list : []).map((p) => (p instanceof RegExp ? p : new RegExp(String(p))));
const isGround = (n) => matchers(NP.ground).some((r) => r.test(n));
const isPower = (n) => matchers(NP.power).some((r) => r.test(n));
const isHC = (n) => matchers(NP.highCurrent).some((r) => r.test(n));
const isSW = (n) => matchers(NP.switching).some((r) => r.test(n));
const isAnalog = (n) => matchers(NP.analogSensitive).some((r) => r.test(n));
const isLS = (n) => matchers(NP.lowSpeed).some((r) => r.test(n));
const isHS = (n) => matchers(NP.highSpeed).some((r) => r.test(n));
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
  if (isGround(net)) return { class: 'ground', classSource: 'netPatterns' };
  if (isSW(net)) return { class: 'switching', classSource: 'netPatterns' };
  if (isHC(net)) return { class: 'highCurrent', classSource: 'netPatterns' };
  if (isPower(net)) return { class: 'power', classSource: 'netPatterns' };
  if (isAnalog(net)) return { class: 'analogSensitive', classSource: 'netPatterns' };
  if (isLS(net)) return { class: 'lowSpeed', classSource: 'netPatterns' };
  if (isHS(net)) return { class: 'highSpeed', classSource: 'netPatterns' };
  return { class: 'signal', classSource: 'default' };
}
function classifyNet(n) { return classifyNetDetailed(n, A.netClass, A.profile && A.profile.netClass).class; }
const weightOf = (cls) => num((PL.netWeights || {})[cls], 1);
const matchAny = (patterns, s) => matchers(patterns).some((r) => r.test(s || ''));
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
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
  const byNet = new Map();
  let total = 0, length = 0, cursor, guard = 0;
  do {
    const page = await eda.pcb_Document.getRatlines({ cursor, limit: 1000 });
    if (!page || !Array.isArray(page.items)) break;
    for (const r of page.items) {
      total += 1;
      length += num(r.length, 0);
      const k = r.net || '(no-net)';
      const cur = byNet.get(k) || { net: k, count: 0, length: 0 };
      cur.count += 1;
      cur.length += num(r.length, 0);
      byNet.set(k, cur);
    }
    cursor = page.nextCursor;
    if (!page.hasMore || !cursor) break;
    if (++guard > 100) { W.push('飞线分页超过 100 页，已截断'); break; }
  } while (true);
  return { total, length: round(length, 3), byNet };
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
  let beforeRats = null;
  try { beforeRats = await readRatlines(); } catch (e) { W.push('读取布局前飞线失败：' + msgOf(e)); }

  // ---------- 读取器件与焊盘 ----------
  const raw = await eda.pcb_PrimitiveComponent.getAll();
  if (!raw || !raw.length) return fail('NO_COMPONENTS', 'PCB 上没有器件：先 sync_to_pcb 把原理图同步过来', await snapshot());
  const comps = [];
  for (const c of raw) {
    try {
      const id = c.getState_PrimitiveId();
      const designator = String(c.getState_Designator() || '');
      let footprint = '', componentName = '';
      try { footprint = String((c.getState_Footprint && c.getState_Footprint()) || ''); } catch (e) { /* 可选辅助匹配 */ }
      try { componentName = String((c.getState_Name && c.getState_Name()) || ''); } catch (e) { /* 可选辅助匹配 */ }
      const lock = !!c.getState_PrimitiveLock();
      const ax = num(c.getState_X(), 0), ay = num(c.getState_Y(), 0);
      let b = null;
      try { b = await eda.pcb_Primitive.getPrimitivesBBox([id]); } catch (e) { W.push('bbox 读取失败 ' + designator + ': ' + msgOf(e)); }
      if (!b) b = { minX: ax - 50, minY: ay - 50, maxX: ax + 50, maxY: ay + 50 };
      const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
      const w = Math.max(1, b.maxX - b.minX), h = Math.max(1, b.maxY - b.minY);
      const pads = [], allPads = [];
      const padsRaw = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id).catch(() => [])) || [];
      let unreadableCompPads = 0;
      const compLayer = (() => { try { return num(c.getState_Layer && c.getState_Layer(), 1); } catch (e) { return 1; } })();
      for (const p of padsRaw) {
        const net = (() => { try { return p.getState_Net() || ''; } catch (e) { return ''; } })();
        const pg = padGeometry(p, { fallbackLayer: compLayer });
        const px = pg.x != null ? pg.x : num(p.getState_X && p.getState_X(), 0);
        const py = pg.y != null ? pg.y : num(p.getState_Y && p.getState_Y(), 0);
        const pw = pg.valid ? pg.width : null;
        const ph = pg.valid ? pg.height : null;
        if (!pg.valid) unreadableCompPads += 1;
        allPads.push({ net, dx: px - cx, dy: py - cy, w: pw, h: ph, layerIds: pg.layerIds, geomValid: pg.valid });
        if (!net) continue;
        pads.push({ net, dx: px - cx, dy: py - cy, w: pw, h: ph, layerIds: pg.layerIds, geomValid: pg.valid, isGnd: classifyNet(net) === 'ground' });
      }
      if (unreadableCompPads > 0) {
        W.push('器件 ' + designator + ' 有 ' + unreadableCompPads + '/' + padsRaw.length + ' 个焊盘几何读不到真实尺寸，未使用默认尺寸替代');
      }
      const rot = (() => { try { return num(c.getState_Rotation && c.getState_Rotation(), 0); } catch (e) { return 0; } })();
      const layer = compLayer;
      comps.push({ id, designator, footprint, componentName, lock, layer, anchor: { x: ax, y: ay }, rotation: rot, w, h, cx, cy, a2c: { dx: cx - ax, dy: cy - ay }, pads, allPads, rawPadCount: padsRaw.length, netSet: new Set(pads.map((p) => p.net)), stickies: [] });
    } catch (e) { W.push('读取器件失败：' + msgOf(e)); }
  }
  if (!comps.length) return fail('NO_COMPONENTS', '没有成功读取到任何 PCB 器件', await snapshot());

  // ---------- v5.8：按位号导入参考锚点（坐标是器件锚点，不是 bbox 中心） ----------
  const referenceLayoutResult = { status: 'NOT_REQUESTED', applied: [], missing: [], invalid: [], sourceHash: null };
  const referenceMode = A.referenceLayoutMode == null ? 'anchor' : String(A.referenceLayoutMode).toLowerCase();
  const hasReferenceLayout = A.referenceLayout != null;
  const referenceFixed = [];
  if (hasReferenceLayout) {
    referenceLayoutResult.sourceHash = hashSource(A.referenceLayout);
    referenceLayoutResult.status = 'INVALID';
    if (referenceMode !== 'anchor' && referenceMode !== 'fixed') {
      referenceLayoutResult.invalid.push({ designator: null, reason: 'referenceLayoutMode-must-be-anchor-or-fixed', value: A.referenceLayoutMode });
    }
    let rawEntries = [];
    if (Array.isArray(A.referenceLayout)) rawEntries = A.referenceLayout;
    else if (isObj(A.referenceLayout)) rawEntries = Object.keys(A.referenceLayout).map((designator) => Object.assign({}, A.referenceLayout[designator], { designator }));
    else referenceLayoutResult.invalid.push({ designator: null, reason: 'referenceLayout-must-be-array-or-object' });
    const boardByDesignator = new Map();
    for (const c of comps) {
      const key = c.designator.toUpperCase();
      const list = boardByDesignator.get(key) || [];
      list.push(c);
      boardByDesignator.set(key, list);
    }
    const seen = new Set();
    const validReferences = [];
    for (const entry of rawEntries) {
      const src = isObj(entry) ? entry : {};
      const designator = src.designator == null ? '' : String(src.designator).trim();
      const key = designator.toUpperCase();
      if (!designator) { referenceLayoutResult.invalid.push({ designator: null, reason: 'missing-designator' }); continue; }
      if (seen.has(key)) { referenceLayoutResult.invalid.push({ designator, reason: 'duplicate-designator' }); continue; }
      seen.add(key);
      const matches = boardByDesignator.get(key) || [];
      if (!matches.length) { referenceLayoutResult.invalid.push({ designator, reason: 'component-not-found-on-pcb' }); continue; }
      if (matches.length > 1) { referenceLayoutResult.invalid.push({ designator, reason: 'ambiguous-designator-on-pcb' }); continue; }
      const c = matches[0];
      const x = num(src.x, NaN), y = num(src.y, NaN);
      const rotation = src.rotation == null ? c.rotation : num(src.rotation, NaN);
      if (![x, y, rotation].every(isFinite)) {
        referenceLayoutResult.invalid.push({ designator: c.designator, reason: 'invalid-coordinate-or-rotation', x: src.x == null ? null : src.x, y: src.y == null ? null : src.y, rotation: src.rotation == null ? null : src.rotation });
        continue;
      }
      const normalizedRotation = ((rotation % 360) + 360) % 360;
      const dRot = ((normalizedRotation - c.rotation) % 360 + 360) % 360;
      if (dRot % 90 !== 0) {
        referenceLayoutResult.invalid.push({ designator: c.designator, reason: 'rotation-must-differ-by-a-right-angle', rotation });
        continue;
      }
      const ra = rotateOffset(c.a2c.dx, c.a2c.dy, dRot, c.layer);
      c.reference = { x, y, rotation: normalizedRotation, dRot, cx: x + ra.dx, cy: y + ra.dy, ra };
      validReferences.push(c);
    }
    for (const c of comps) {
      if (!seen.has(c.designator.toUpperCase())) referenceLayoutResult.missing.push({ designator: c.designator, reason: 'not-in-reference-layout' });
    }
    if (referenceLayoutResult.invalid.length) {
      return fail('INVALID_REFERENCE_LAYOUT', '参考布局含重复位号、未知器件或非法坐标/角度；已拒绝整份输入且未写回', await snapshot(), { referenceLayout: referenceLayoutResult });
    }
    for (const c of validReferences) {
      const ref = c.reference;
      referenceLayoutResult.applied.push({ designator: c.designator, mode: referenceMode, x: ref.x, y: ref.y, rotation: ref.rotation, bboxCenter: { x: round(ref.cx), y: round(ref.cy) } });
      if (referenceMode !== 'fixed') continue;
      // fixed 模式把读入几何重基到参考方向；后续所有 fixed 障碍、HPWL 与碰撞计算都使用同一中心。
      c.originalPlacement = { anchor: Object.assign({}, c.anchor), rotation: c.rotation };
      const rebasePads = (p) => {
        const rv = rotateOffset(p.dx, p.dy, ref.dRot, c.layer);
        const swap = ref.dRot === 90 || ref.dRot === 270;
        return Object.assign({}, p, { dx: rv.dx, dy: rv.dy, w: swap && p.w != null ? p.h : p.w, h: swap && p.h != null ? p.w : p.h });
      };
      c.pads = c.pads.map(rebasePads);
      c.allPads = c.allPads.map(rebasePads);
      c.anchor = { x: ref.x, y: ref.y };
      c.rotation = ref.rotation;
      c.a2c = { dx: ref.ra.dx, dy: ref.ra.dy };
      c.cx = ref.cx; c.cy = ref.cy;
      if (ref.dRot === 90 || ref.dRot === 270) { const w = c.w; c.w = c.h; c.h = w; }
      c.referenceFixed = true;
      referenceFixed.push(c);
    }
    referenceLayoutResult.status = referenceLayoutResult.missing.length ? 'PARTIAL' : 'APPLIED';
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
  if (!boardBox) {
    const minX = Math.min.apply(null, comps.map((c) => c.cx - c.w / 2));
    const maxX = Math.max.apply(null, comps.map((c) => c.cx + c.w / 2));
    const minY = Math.min.apply(null, comps.map((c) => c.cy - c.h / 2));
    const maxY = Math.max.apply(null, comps.map((c) => c.cy + c.h / 2));
    boardBox = { minX: minX - 200, minY: minY - 200, maxX: maxX + 200, maxY: maxY + 200 };
    W.push('没有找到板框（11 号层）：布局范围按当前器件包围盒外扩 200mil 估算，铺铜前请先画好板框');
  }
  const edge = num(PL.edgeClearanceMil, 40);
  const clear = num(PL.componentClearanceMil, 20);
  const grid = Math.max(1, num(PL.gridMil, 10));
  let copperLayers = Math.max(1, Math.round(num(P.board && P.board.copperLayers, 2)));
  try {
    if (eda.pcb_Layer && typeof eda.pcb_Layer.getTheNumberOfCopperLayers === 'function') {
      copperLayers = Math.max(1, Math.round(num(await eda.pcb_Layer.getTheNumberOfCopperLayers(), copperLayers)));
    }
  } catch (e) { W.push('铜层数读取失败，拥塞容量按 ' + copperLayers + ' 层估算：' + msgOf(e)); }

  // 禁布区既用于硬代价，也从网格可用面积中扣除。显式 rect 便于离线规划；
  // 画布 Region 只读取 ID/bbox/layer/ruleType，不依赖任何自动布局 API。
  const keepoutBoxes = [];
  function addKeepoutBox(src, fallbackName) {
    if (!src) return;
    const r = src.rect || src.bounds || src;
    const minX = num(r.minX != null ? r.minX : r.x1, NaN), maxX = num(r.maxX != null ? r.maxX : r.x2, NaN);
    const minY = num(r.minY != null ? r.minY : r.y1, NaN), maxY = num(r.maxY != null ? r.maxY : r.y2, NaN);
    if (![minX, maxX, minY, maxY].every(isFinite)) return;
    let layers = Array.isArray(src.layers) ? src.layers.map(Number).filter(isFinite) : null;
    if (!layers && src.layer != null && Number(src.layer) > 0) layers = [Number(src.layer)];
    keepoutBoxes.push({
      name: String(src.name || fallbackName || 'keepout'),
      minX: Math.min(minX, maxX), maxX: Math.max(minX, maxX), minY: Math.min(minY, maxY), maxY: Math.max(minY, maxY),
      layers,
    });
  }
  const explicitKeepouts = (Array.isArray(A.keepouts) ? A.keepouts : []).concat(Array.isArray(PL.keepouts) ? PL.keepouts : []);
  explicitKeepouts.forEach((k, i) => addKeepoutBox(k, 'explicit-' + i));
  try {
    if (eda.pcb_PrimitiveRegion && typeof eda.pcb_PrimitiveRegion.getAll === 'function') {
      const regions = (await eda.pcb_PrimitiveRegion.getAll()) || [];
      const ids = [];
      for (const r of regions) {
        const rt = typeof r.getState_RuleType === 'function' ? r.getState_RuleType() : (typeof r.getState_RuleTypes === 'function' ? r.getState_RuleTypes() : 5);
        const rts = Array.isArray(rt) ? rt : [rt];
        if (!rts.some((x) => Number(x) === 5 || Number(x) === 7)) continue;
        const id = r.getState_PrimitiveId && r.getState_PrimitiveId();
        if (id) ids.push({ id, region: r });
      }
      for (const it of ids) {
        try {
          const b = await eda.pcb_Primitive.getPrimitivesBBox([it.id]);
          if (b) addKeepoutBox(Object.assign({}, b, {
            name: it.region.getState_RegionName ? it.region.getState_RegionName() : it.id,
            layer: it.region.getState_Layer ? it.region.getState_Layer() : 0,
          }), it.id);
        } catch (e) { W.push('禁布区 bbox 读取失败 ' + it.id + ': ' + msgOf(e)); }
      }
    }
  } catch (e) { W.push('禁布区读取失败：' + msgOf(e)); }

  // 安装孔是贯穿板级的圆形硬禁区；孔圈与铜柱头圈分别加各自间距，取较大者。
  const mountingHoleKeepouts = [];
  const mountingHolePlan = { status: 'NOT_REQUESTED', units: 'mil', writePerformed: false, items: [] };
  const boardSetupArgs = A.boardSetup && A.boardSetup.data && !A.boardSetup.mountingHoles ? A.boardSetup.data : A.boardSetup;
  const mountingHoleInput = A.mountingHoles != null
    ? { value: A.mountingHoles, source: 'args.mountingHoles' }
    : (boardSetupArgs && boardSetupArgs.mountingHoles != null ? { value: boardSetupArgs.mountingHoles, source: 'boardSetup.mountingHoles' } : null);
  if (mountingHoleInput) {
    const rawHoles = Array.isArray(mountingHoleInput.value) ? mountingHoleInput.value
      : (isObj(mountingHoleInput.value) && Array.isArray(mountingHoleInput.value.items) ? mountingHoleInput.value.items : []);
    const holeClearance = Math.max(0, num(PL.mountingHoleClearanceMil, 20));
    const standoffClearance = Math.max(0, num(PL.standoffClearanceMil, 0));
    rawHoles.forEach((src, index) => {
      const h = isObj(src) ? src : {};
      const x = num(h.x != null ? h.x : h.xMil, NaN), y = num(h.y != null ? h.y : h.yMil, NaN);
      const diameter = num(h.diameter != null ? h.diameter : h.diameterMil, NaN);
      const radius = h.radius == null && h.radiusMil == null ? diameter / 2 : num(h.radius != null ? h.radius : h.radiusMil, NaN);
      const headDiameter = num(h.screwHeadDiameter != null ? h.screwHeadDiameter
        : (h.standoffDiameter != null ? h.standoffDiameter : (h.screwHeadDiameterMil != null ? h.screwHeadDiameterMil : h.standoffDiameterMil)), NaN);
      const reasons = [];
      if (![x, y].every(isFinite)) reasons.push('invalid-coordinate');
      if (!isFinite(diameter) || diameter <= 0 || !isFinite(radius) || radius <= 0) reasons.push('invalid-hole-size');
      if (h.screwHeadDiameter != null || h.standoffDiameter != null || h.screwHeadDiameterMil != null || h.standoffDiameterMil != null) {
        if (!isFinite(headDiameter) || headDiameter <= 0) reasons.push('invalid-standoff-size');
      }
      const item = {
        index, id: String(h.id || h.designator || ('MH' + (index + 1))), source: mountingHoleInput.source,
        xMil: isFinite(x) ? x : null, yMil: isFinite(y) ? y : null,
        diameterMil: isFinite(diameter) && diameter > 0 ? diameter : null,
        holeRadiusMil: isFinite(radius) && radius > 0 ? radius : null,
        standoffDiameterMil: isFinite(headDiameter) && headDiameter > 0 ? headDiameter : null,
        mountingHoleClearanceMil: holeClearance, standoffClearanceMil: standoffClearance,
        status: reasons.length ? 'UNMEASURED' : 'PLANNED', measurementStatus: reasons.length ? 'UNMEASURED' : 'PLANNED',
        reason: reasons[0] || null, reasons, keepoutRadiusMil: null, keepout: null,
      };
      if (reasons.length) W.push('安装孔 ' + item.id + ' 坐标或尺寸不可读，UNMEASURED（' + reasons.join(',') + '），未伪造禁布');
      if (!reasons.length) {
        const holeKeepoutRadius = radius + holeClearance;
        const standoffKeepoutRadius = isFinite(headDiameter) ? headDiameter / 2 + standoffClearance : 0;
        const keepoutRadius = Math.max(holeKeepoutRadius, standoffKeepoutRadius);
        item.holeKeepoutRadiusMil = holeKeepoutRadius;
        item.standoffKeepoutRadiusMil = isFinite(headDiameter) ? standoffKeepoutRadius : null;
        item.keepoutRadiusMil = keepoutRadius;
        item.keepout = { shape: 'circle', xMil: x, yMil: y, radiusMil: keepoutRadius, layers: 'all' };
        mountingHoleKeepouts.push({ id: item.id, index, x, y, radiusMil: keepoutRadius });
      }
      mountingHolePlan.items.push(item);
    });
    mountingHolePlan.status = mountingHolePlan.items.some((h) => h.status === 'UNMEASURED') ? 'UNMEASURED' : 'PLANNED';
  }
  for (const h of mountingHoleKeepouts) {
    keepoutBoxes.push({ name: h.id, minX: h.x - h.radiusMil, maxX: h.x + h.radiusMil, minY: h.y - h.radiusMil, maxY: h.y + h.radiusMil, layers: null, mountingHole: true });
  }

  // ---------- 固定/可动 ----------
  const fixedSet = new Set((Array.isArray(A.fixed) ? A.fixed : []).map(String));
  const onlySet = Array.isArray(A.only) && A.only.length ? new Set(A.only.map(String)) : null;
  for (const c of comps) {
    c.fixed = c.referenceFixed || c.lock || fixedSet.has(c.designator) || matchAny(PL.fixedPatterns, c.designator) || (onlySet ? !onlySet.has(c.designator) : false);
    if (onlySet && !onlySet.has(c.designator)) c.fixed = true;
  }
  const movable = comps.filter((c) => !c.fixed);
  if (!movable.length && !referenceFixed.length) return fail('NO_MOVABLE_COMPONENTS', '没有可移动器件（全部已锁定 / 被 fixed、only 或 fixedPatterns 固定）', await snapshot(), { locked: comps.filter((c) => c.fixed).map((c) => c.designator), referenceLayout: referenceLayoutResult });
  comps.forEach((c, i) => { c.index = i; });
  for (const c of comps) c.isHot = thermalEnabled && thermalPatterns.some((r) => r.test([c.designator, c.footprint, c.componentName].join(' ')));

  // ---------- 网络与权重 ----------
  const netMap = new Map();
  for (const c of comps) {
    for (const p of c.pads) {
      let n = netMap.get(p.net);
      if (!n) { n = { name: p.net, cls: classifyNet(p.net), weight: weightOf(classifyNet(p.net)), pads: [] }; netMap.set(p.net, n); }
      n.pads.push({ ci: c.index, dx: p.dx, dy: p.dy });
    }
  }
  const nets = Array.from(netMap.values()).filter((n) => n.pads.length > 1);
  for (const c of comps) {
    c.nets = [];
    for (const n of nets) {
      if (n.pads.some((p) => p.ci === c.index)) c.nets.push(n);
    }
  }

  // ---------- 连接器/接口朝向锁定/天线贴边 ----------
  const interfaceMatchers = (Array.isArray(PL.interfacePatterns) ? PL.interfacePatterns : []).map((p) => new RegExp(p instanceof RegExp ? p.source : String(p), 'i'));
  const lockInterfaceOrientation = PL.lockInterfaceOrientation !== false;
  const lockedInterfaces = [];
  const unrecognizedConnectors = [];
  for (const c of comps) {
    c.connector = matchAny(PL.connectorPatterns, c.designator);
    c.antenna = matchAny(PL.antennaPatterns, c.designator);
    const idText = [c.designator, c.footprint, c.componentName].join(' ');
    c.interfaceConnector = interfaceMatchers.some((r) => r.test(idText));
    if (c.interfaceConnector) c.connector = true;
    const hugConnector = PL.edgeHugConnectors !== false && c.connector;
    const hugAntenna = PL.edgeHugAntennas !== false && c.antenna;
    if ((hugConnector || hugAntenna) && !c.fixed) {
      const dl = c.cx - boardBox.minX, dr = boardBox.maxX - c.cx, db = c.cy - boardBox.minY, dt = boardBox.maxY - c.cy;
      const m = Math.min(dl, dr, db, dt);
      c.edge = m === dl ? 'left' : m === dr ? 'right' : m === db ? 'bottom' : 'top';
    }
    if (c.interfaceConnector && lockInterfaceOrientation) {
      c.rotationLocked = true;
      lockedInterfaces.push({ designator: c.designator, edge: c.edge || 'fixed', lockedRotation: c.rotation, matchedBy: idText.trim() });
    } else if (c.connector && !c.interfaceConnector) {
      unrecognizedConnectors.push({ designator: c.designator, edge: c.edge || null, reason: '未命中已知外部接口特征（USB/HDMI/RJ45等），按普通排针/连接器处理，开口朝向需人工复核' });
    }
  }

  // ---------- 三大黄金就近绑定：真去耦电容 / 晶振+负载电容 / ESD贴连接器 ----------
  const icPads = [], connPads = [];
  for (const c of comps) {
    c.isIc = matchAny(PL.icPatterns, c.designator);
    c.isCrystal = matchAny(PL.crystalPatterns, c.designator);
    const idTextInd = [c.designator, c.footprint, c.componentName].join(' ');
    const looksLikeConnector = /(?:RJ45|JACK|CONN|USB|HEADER|FPC|CARD|HDMI|DB9)/i.test(idTextInd);
    c.isInductor = matchAny(PL.inductorPatterns, c.designator) && !(c.rawPadCount > 4 || looksLikeConnector);
    c.isEsd = matchAny(PL.esdPatterns, c.designator);
    if (c.isIc) for (const p of c.pads) icPads.push({ ci: c.index, net: p.net, dx: p.dx, dy: p.dy });
    if (c.connector) for (const p of c.pads) connPads.push({ ci: c.index, net: p.net, dx: p.dx, dy: p.dy });
  }
  const dWeight = num(PL.decouplingWeight, 4.5);
  const cWeight = num(PL.crystalWeight, 5.0);
  const lcWeight = num(PL.loadCapWeight, 5.0);
  const eWeight = num(PL.esdWeight, 4.5);
  let stickyCount = 0, crystalAttached = 0, loadCapAttached = 0, esdAttached = 0;

  // 1) 真去耦电容：严格要求 2 脚电容同时接电源网与地网
  for (const c of comps) {
    if (c.fixed || !matchAny(PL.decouplingPatterns, c.designator)) continue;
    const netArr = Array.from(c.netSet);
    const hasGnd = netArr.some((n) => classifyNet(n) === 'ground');
    const pwrNets = netArr.filter((n) => { const cls = classifyNet(n); return cls === 'power' || cls === 'highCurrent'; });
    if (c.rawPadCount > 2 || !hasGnd || !pwrNets.length) continue;
    let best = null;
    for (const pNet of pwrNets) {
      for (const ip of icPads) {
        if (ip.ci === c.index || ip.net !== pNet) continue;
        const ic = comps[ip.ci];
        const d = Math.hypot(ic.cx + ip.dx - c.cx, ic.cy + ip.dy - c.cy);
        if (!best || d < best.d) best = { d, ci: ip.ci, dx: ip.dx, dy: ip.dy, net: pNet, weight: dWeight, kind: 'decoupling' };
      }
    }
        if (best) { c.sticky = best; c.stickies.push(best); stickyCount += 1; }
  }
  // 2) 晶振 -> MCU 时钟脚；负载电容 -> 晶振
  const crystalSignalNets = new Map();
  for (const c of comps) {
    if (!c.isCrystal) continue;
    const sigNets = Array.from(c.netSet).filter((n) => { const cls = classifyNet(n); return cls !== 'ground' && cls !== 'power' && cls !== 'highCurrent'; });
    for (const sn of sigNets) crystalSignalNets.set(sn, c.index);
    if (c.fixed) continue;
    let best = null;
    for (const sn of sigNets) {
      for (const ip of icPads) {
        if (ip.ci === c.index || ip.net !== sn) continue;
        const ic = comps[ip.ci];
        const d = Math.hypot(ic.cx + ip.dx - c.cx, ic.cy + ip.dy - c.cy);
        if (!best || d < best.d) best = { d, ci: ip.ci, dx: ip.dx, dy: ip.dy, net: sn, weight: cWeight, kind: 'crystal' };
      }
    }
    if (best) { c.stickies.push(best); crystalAttached += 1; }
  }
  for (const c of comps) {
    if (c.fixed || !matchAny(PL.decouplingPatterns, c.designator) || c.rawPadCount > 2) continue;
    const netArr = Array.from(c.netSet);
    if (!netArr.some((n) => classifyNet(n) === 'ground')) continue;
    const xNet = netArr.find((n) => crystalSignalNets.has(n));
    if (xNet != null) {
      c.stickies.push({ ci: crystalSignalNets.get(xNet), dx: 0, dy: 0, weight: lcWeight, kind: 'crystalLoadCap' });
      loadCapAttached += 1;
    }
  }
  // 3) ESD / TVS -> 连接器焊盘（保持 连接器 → ESD → IC 顺序）
  for (const c of comps) {
    if (c.fixed || !c.isEsd || c.connector) continue;
    let best = null;
    for (const p of c.pads) {
      if (classifyNet(p.net) === 'ground') continue;
      for (const cp of connPads) {
        if (cp.ci === c.index || cp.net !== p.net) continue;
        const cn = comps[cp.ci];
        const d = Math.hypot(cn.cx + cp.dx - c.cx, cn.cy + cp.dy - c.cy);
        if (!best || d < best.d) best = { d, ci: cp.ci, dx: cp.dx, dy: cp.dy, weight: eWeight, kind: 'esd' };
      }
    }
    if (best) { c.stickies.push(best); esdAttached += 1; }
  }
  // 4) 电源稳压簇（LDO / DCDC）-> 靠近电源输入连接器，且外围输入/输出电感电容紧聚稳压芯片
  const regWeight = num(PL.regulatorClusterWeight, 3.6);
  const pairWeight = num(PL.passivePairWeight, 3.2);
  let regulatorAttached = 0, passivePairAttached = 0;
  const regIndices = [];
  for (const c of comps) {
    if (!matchAny(PL.regulatorPatterns || PL.icPatterns, c.designator) || c.rawPadCount < 3 || c.rawPadCount > 12) continue;
    const pwrSwNets = Array.from(c.netSet).filter((n) => { const cls = classifyNet(n); return cls === 'power' || cls === 'highCurrent' || cls === 'switching'; });
    if (pwrSwNets.length >= 2) {
      c.isRegulator = true;
      regIndices.push(c.index);
      if (!c.fixed) {
        let bestConn = null;
        for (const pn of pwrSwNets) {
          for (const cp of connPads) {
            if (cp.net !== pn) continue;
            const cn = comps[cp.ci];
            const d = Math.hypot(cn.cx + cp.dx - c.cx, cn.cy + cp.dy - c.cy);
            if (!bestConn || d < bestConn.d) bestConn = { d, ci: cp.ci, dx: cp.dx, dy: cp.dy, weight: regWeight * 0.55, kind: 'regulatorEntry' };
          }
        }
        if (bestConn) { c.stickies.push(bestConn); regulatorAttached += 1; }
      }
    }
  }
  if (regIndices.length) {
    for (const c of comps) {
      if (c.fixed || c.isIc || c.connector || c.antenna || c.stickies.length || c.rawPadCount > 3) continue;
      if (!c.isInductor && !matchAny(PL.decouplingPatterns, c.designator) && !c.isEsd) continue;
      let bestReg = null;
      for (const p of c.pads) {
        const cls = classifyNet(p.net);
        if (cls === 'ground') continue;
        for (const ri of regIndices) {
          if (ri === c.index) continue;
          const reg = comps[ri];
          const rp = reg.pads.find((x) => x.net === p.net);
          if (!rp) continue;
          const d = Math.hypot(reg.cx + rp.dx - c.cx, reg.cy + rp.dy - c.cy);
          if (!bestReg || d < bestReg.d) bestReg = { d, ci: ri, dx: rp.dx, dy: rp.dy, weight: regWeight, kind: 'regulatorCluster' };
        }
      }
      if (bestReg) { c.stickies.push(bestReg); regulatorAttached += 1; }
    }
  }
  // 5) 外围成对无源绑定（LED+限流电阻、按键+上拉/消抖RC、接口串联匹配电阻等点对点伴随）
  for (const c of comps) {
    c.isPassive2 = !c.isIc && !c.connector && !c.antenna && !c.isCrystal && c.rawPadCount === 2;
    if (c.fixed || !c.isPassive2 || c.stickies.length) continue;
    let bestPartner = null;
    for (const p of c.pads) {
      const cls = classifyNet(p.net);
      if (cls === 'ground' || cls === 'power' || cls === 'highCurrent') continue;
      const netObj = netMap.get(p.net);
      if (!netObj || netObj.pads.length < 2 || netObj.pads.length > 4) continue;
      for (const np of netObj.pads) {
        if (np.ci === c.index) continue;
        const partner = comps[np.ci];
        const isAnchorKind = matchAny(PL.ledPatterns, partner.designator) || matchAny(PL.switchPatterns, partner.designator) || partner.connector || partner.isIc;
        if (!isAnchorKind) continue;
        const bonus = (matchAny(PL.ledPatterns, partner.designator) || matchAny(PL.switchPatterns, partner.designator)) ? 1.25 : 1.0;
        const d = Math.hypot(partner.cx + np.dx - c.cx, partner.cy + np.dy - c.cy) / bonus;
        if (!bestPartner || d < bestPartner.d) bestPartner = { d, ci: np.ci, dx: np.dx, dy: np.dy, weight: pairWeight * bonus, kind: 'passivePair' };
      }
    }
    if (bestPartner) { c.stickies.push(bestPartner); passivePairAttached += 1; }
  }

  // ---------- 工具函数、空间密度与飞线交叉评估 ----------
  const icExtra = num(PL.icCourtyardExtraMil, 35);
  const gndExtra = num(PL.gndCorridorExtraMil, 15);
  const crossingPenalty = num(PL.crossingPenaltyMil, 45);
  const boardW = Math.max(1, boardBox.maxX - boardBox.minX), boardH = Math.max(1, boardBox.maxY - boardBox.minY);
  const boardArea = boardW * boardH;
  const totalCompBodyArea = comps.reduce((s, c) => s + c.w * c.h, 0);
  const densityRatio = totalCompBodyArea / boardArea;
  const targetRange = Array.isArray(PL.targetDensityRange) && PL.targetDensityRange.length >= 2 ? PL.targetDensityRange : [0.2, 0.5];
  const minTargetDensity = num(targetRange[0], 0.2), maxTargetDensity = num(targetRange[1], 0.5);
  const effectiveGndExtra = densityRatio < maxTargetDensity * 0.85 ? Math.min(gndExtra, 12) : 0;
  const antKeepaway = num(PL.antennaKeepawayMil, 120);
  const antComps = comps.filter((c) => c.antenna);
  const antRfNets = new Set();
  for (const a of antComps) for (const n of a.netSet) if (classifyNet(n) !== 'ground') antRfNets.add(n);
  const halfW = (c, dRot) => ((dRot === 90 || dRot === 270) ? c.h : c.w) / 2;
  const halfH = (c, dRot) => ((dRot === 90 || dRot === 270) ? c.w : c.h) / 2;
  for (const c of comps) c.hasGndPad = c.pads.some((p) => p.isGnd);
  const pairClear = (a, b) => clear
    + ((a.isIc && a.rawPadCount >= 16) || (b.isIc && b.rawPadCount >= 16) ? icExtra : 0)
    + ((a.isPassive2 && b.isPassive2 && (a.hasGndPad || b.hasGndPad)) ? Math.round(effectiveGndExtra * 0.4) : 0);
  function rotVec(dx, dy, dRot, layer) {
    return rotateOffset(dx, dy, dRot, layer);
  }
  // ---------- v5.5 #8a：功能分区约束（zones：电源区/数字区/模拟区/接口靠边区） ----------
  const zoneDefs = [];
  const rawZones = Array.isArray(A.zones) ? A.zones : (Array.isArray(PL.zones) ? PL.zones : []);
  for (let zi = 0; zi < rawZones.length; zi += 1) {
    const z = rawZones[zi];
    if (!z || typeof z !== 'object') continue;
    const b = z.bounds || (Array.isArray(z.rect) && z.rect.length >= 4
      ? { minX: Math.min(z.rect[0], z.rect[2]), minY: Math.min(z.rect[1], z.rect[3]), maxX: Math.max(z.rect[0], z.rect[2]), maxY: Math.max(z.rect[1], z.rect[3]) }
      : null);
    if (!b || !isFinite(Number(b.minX)) || !isFinite(Number(b.maxX)) || !isFinite(Number(b.minY)) || !isFinite(Number(b.maxY))) continue;
    const desSet = new Set((Array.isArray(z.designators) ? z.designators : []).map((s) => String(s).toUpperCase()));
    const pats = Array.isArray(z.patterns) ? z.patterns : [];
    const edgeDir = (typeof z.edge === 'string' && ['left', 'right', 'top', 'bottom'].includes(z.edge.toLowerCase())) ? z.edge.toLowerCase() : null;
    zoneDefs.push({
      id: String(z.id || z.name || ('zone' + zi)),
      minX: Math.min(Number(b.minX), Number(b.maxX)),
      maxX: Math.max(Number(b.minX), Number(b.maxX)),
      minY: Math.min(Number(b.minY), Number(b.maxY)),
      maxY: Math.max(Number(b.minY), Number(b.maxY)),
      marginMil: num(z.marginMil, 0),
      edge: edgeDir,
      desSet,
      pats,
      members: [],
    });
  }
  for (const c of comps) {
    if (c.fixed) continue;
    for (const z of zoneDefs) {
      if (z.desSet.has(c.designator.toUpperCase()) || (z.pats.length && matchAny(z.pats, c.designator))) {
        c.zone = z;
        if (z.edge) c.edge = z.edge;
        z.members.push(c.designator);
        break;
      }
    }
  }

  function boundsOf(c, dRot) {
    const dr = dRot || 0;
    const isHugAntenna = c.antenna && PL.edgeHugAntennas !== false;
    const isHugConnector = c.connector && PL.edgeHugConnectors !== false;
    const e = isHugAntenna ? num(PL.antennaEdgeMarginMil, 0) : (isHugConnector ? num(PL.connectorEdgeMarginMil, 0) : edge);
    const hw = halfW(c, dr), hh = halfH(c, dr);
    let minX = boardBox.minX + e + hw, maxX = Math.max(minX, boardBox.maxX - e - hw);
    let minY = boardBox.minY + e + hh, maxY = Math.max(minY, boardBox.maxY - e - hh);
    if (c.zone) {
      const zm = c.zone.marginMil || 0;
      const zMinX = Math.max(minX, c.zone.minX + zm + hw);
      const zMaxX = Math.min(maxX, c.zone.maxX - zm - hw);
      const zMinY = Math.max(minY, c.zone.minY + zm + hh);
      const zMaxY = Math.min(maxY, c.zone.maxY - zm - hh);
      if (zMinX <= zMaxX) { minX = zMinX; maxX = zMaxX; }
      else { const cx = Math.min(Math.max((c.zone.minX + c.zone.maxX) / 2, minX), maxX); minX = cx; maxX = cx; }
      if (zMinY <= zMaxY) { minY = zMinY; maxY = zMaxY; }
      else { const cy = Math.min(Math.max((c.zone.minY + c.zone.maxY) / 2, minY), maxY); minY = cy; maxY = cy; }
    }
    return { minX, maxX, minY, maxY };
  }
  function clamp(c, p, dRot) {
    const b = boundsOf(c, dRot);
    p.x = Math.min(Math.max(p.x, b.minX), b.maxX);
    p.y = Math.min(Math.max(p.y, b.minY), b.maxY);
    if (c.edge === 'left') p.x = b.minX;
    else if (c.edge === 'right') p.x = b.maxX;
    else if (c.edge === 'bottom') p.y = b.minY;
    else if (c.edge === 'top') p.y = b.maxY;
    return p;
  }

  // ---------- v5.7：200mil 需求/容量拥塞网格（启发式预估，不是实测布通率） ----------
  const congestionCfg = PL.congestion || {};
  const congestionCell = Math.max(20, num(congestionCfg.cellMil, 200));
  const congestionPitch = Math.max(1, num(congestionCfg.routingPitchMil, 12));
  const congestionNx = Math.max(1, Math.ceil(boardW / congestionCell));
  const congestionNy = Math.max(1, Math.ceil(boardH / congestionCell));
  function rectIntersectionArea(a, b) {
    return Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX))
      * Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  }
  function computeCongestion(posOf) {
    const bins = [];
    for (let y = 0; y < congestionNy; y += 1) {
      for (let x = 0; x < congestionNx; x += 1) {
        const minX = boardBox.minX + x * congestionCell, minY = boardBox.minY + y * congestionCell;
        const maxX = Math.min(boardBox.maxX, minX + congestionCell), maxY = Math.min(boardBox.maxY, minY + congestionCell);
        bins.push({ x, y, minX, minY, maxX, maxY, demandMil: 0, capacityMil: 0, usableAreaSqMil: 0, componentAreaSqMil: 0 });
      }
    }
    const binAt = (x, y) => {
      const bx = Math.max(0, Math.min(congestionNx - 1, Math.floor((x - boardBox.minX) / congestionCell)));
      const by = Math.max(0, Math.min(congestionNy - 1, Math.floor((y - boardBox.minY) / congestionCell)));
      return bins[by * congestionNx + bx];
    };
    // 局部网的焊盘飞线按曼哈顿需求长度分配到经过的网格；全局地网与 >8 盘网剔除。
    for (const n of nets) {
      if (n.cls === 'ground' || n.pads.length < 2 || n.pads.length > 8) continue;
      for (let pi = 0; pi + 1 < n.pads.length; pi += 1) {
        const a = n.pads[pi], b = n.pads[pi + 1];
        if (a.ci === b.ci) continue;
        const ca = comps[a.ci], cb = comps[b.ci], pa = posOf(ca), pb = posOf(cb);
        const ra = rotVec(a.dx, a.dy, pa.dRot || 0, ca.layer), rb = rotVec(b.dx, b.dy, pb.dRot || 0, cb.layer);
        const ax = pa.x + ra.dx, ay = pa.y + ra.dy, bx = pb.x + rb.dx, by = pb.y + rb.dy;
        const len = Math.abs(bx - ax) + Math.abs(by - ay);
        if (len <= 0.001) continue;
        const touched = new Set();
        const samples = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / (congestionCell * 0.5)));
        for (let s = 0; s <= samples; s += 1) {
          const t = s / samples, bin = binAt(ax + (bx - ax) * t, ay + (by - ay) * t);
          touched.add(bin.y * congestionNx + bin.x);
        }
        for (const bi of touched) bins[bi].demandMil += len / touched.size;
      }
    }
    const layerIds = Array.from({ length: copperLayers }, (_, i) => (i === 0 ? 1 : (i === 1 ? 2 : 14 + i)));
    for (const bin of bins) {
      let freeTotal = 0;
      for (const layer of layerIds) {
        let used = 0;
        for (const c of comps) {
          if (c.layer !== layer) continue;
          const p = posOf(c), hw = halfW(c, p.dRot || 0), hh = halfH(c, p.dRot || 0);
          const area = rectIntersectionArea(bin, { minX: p.x - hw, maxX: p.x + hw, minY: p.y - hh, maxY: p.y + hh });
          used += area;
          if (layer === 1 || layer === 2) bin.componentAreaSqMil += area;
        }
        for (const k of keepoutBoxes) if (!k.layers || k.layers.includes(layer)) used += rectIntersectionArea(bin, k);
        const free = Math.max(0, (bin.maxX - bin.minX) * (bin.maxY - bin.minY) - used);
        freeTotal += free;
        bin.usableAreaSqMil += free;
      }
      bin.capacityMil = freeTotal / congestionPitch;
      bin.ratio = bin.demandMil > 0 ? bin.demandMil / Math.max(1, bin.capacityMil) : 0;
    }
    let max = 0, sum = 0, overload = 0, demandBins = 0, overloadedDemandBins = 0;
    for (const b of bins) {
      if (b.ratio > max) max = b.ratio;
      sum += b.ratio;
      if (b.demandMil > 0) {
        demandBins += 1;
        if (b.ratio > 1) { overload += b.ratio - 1; overloadedDemandBins += 1; }
      }
    }
    const hottest = bins.filter((b) => b.demandMil > 0).sort((a, b) => (b.ratio - a.ratio) || (b.demandMil - a.demandMil) || (a.y - b.y) || (a.x - b.x)).slice(0, 5).map((b) => ({
      x: b.x, y: b.y,
      bounds: { minX: round(b.minX), minY: round(b.minY), maxX: round(b.maxX), maxY: round(b.maxY) },
      demandMil: round(b.demandMil), capacityMil: round(b.capacityMil), ratio: round(b.ratio, 4),
      usableAreaSqMil: round(b.usableAreaSqMil), componentAreaSqMil: round(b.componentAreaSqMil),
    }));
    const mean = bins.length ? sum / bins.length : 0;
    const cost = max * num(congestionCfg.maxWeightMil, 120)
      + mean * num(congestionCfg.meanWeightMil, 20)
      + overload * num(congestionCfg.overloadWeightMil, 80);
    return {
      cellMil: congestionCell, grid: { columns: congestionNx, rows: congestionNy }, copperLayers,
      max: round(max, 4), mean: round(mean, 4), overload: round(overload, 4), cost,
      hottest,
      estimatedUnroutableRatio: round(demandBins ? overloadedDemandBins / demandBins : 0, 4),
      metricKind: 'heuristic-demand-capacity-estimate', measuredRoutability: false,
      note: '需求来自局部网焊盘飞线曼哈顿长度，容量来自扣除器件/禁布后的可用面积；仅为拥塞代理，不是实测布通率。',
    };
  }
  const costWeights = PL.costWeights || {};
  function costMetrics(posOf, hp, cr, ov) {
    const congestion = computeCongestion(posOf);
    let decouplingDistanceMil = 0, crystalDistanceMil = 0, stickyDistanceMil = 0;
    let keepoutViolations = 0, zoneViolations = 0, edgeViolations = 0;
    for (const c of comps) {
      const p = posOf(c), dr = p.dRot || 0;
      for (const st of (c.stickies || [])) {
        const target = comps[st.ci], tp = posOf(target);
        const rv = rotVec(st.dx || 0, st.dy || 0, tp.dRot || 0, target.layer);
        let sx = p.x, sy = p.y;
        if (st.kind === 'decoupling') {
          const sp = c.pads.find((pad) => pad.net === st.net) || c.pads.find((pad) => classifyNet(pad.net) === 'power' || classifyNet(pad.net) === 'highCurrent');
          if (sp) { const sr = rotVec(sp.dx, sp.dy, dr, c.layer); sx += sr.dx; sy += sr.dy; }
        }
        const dist = Math.hypot(sx - (tp.x + rv.dx), sy - (tp.y + rv.dy));
        if (st.kind === 'decoupling') decouplingDistanceMil += dist;
        else if (st.kind === 'crystal') crystalDistanceMil += dist;
        else stickyDistanceMil += dist;
      }
      const cb = { minX: p.x - halfW(c, dr), maxX: p.x + halfW(c, dr), minY: p.y - halfH(c, dr), maxY: p.y + halfH(c, dr) };
      for (const k of keepoutBoxes) {
        if ((!k.layers || k.layers.includes(c.layer)) && rectIntersectionArea(cb, k) > 0.01) keepoutViolations += 1;
      }
      if (c.zone) {
        const z = c.zone, zm = z.marginMil || 0;
        if (cb.minX < z.minX + zm - 0.5 || cb.maxX > z.maxX - zm + 0.5 || cb.minY < z.minY + zm - 0.5 || cb.maxY > z.maxY - zm + 0.5) zoneViolations += 1;
      }
      if (c.edge) {
        const b = boundsOf(c, dr);
        if ((c.edge === 'left' && Math.abs(p.x - b.minX) > 0.5) || (c.edge === 'right' && Math.abs(p.x - b.maxX) > 0.5)
          || (c.edge === 'bottom' && Math.abs(p.y - b.minY) > 0.5) || (c.edge === 'top' && Math.abs(p.y - b.maxY) > 0.5)) edgeViolations += 1;
      }
    }
    const thermal = { enabled: thermalEnabled && thermalWeightMil > 0, penaltyMil: 0, hotComponents: [], neighbors: [] };
    if (thermal.enabled) {
      for (const c of comps) {
        if (!c.isHot) continue;
        const cp = posOf(c);
        thermal.hotComponents.push({ designator: c.designator, x: round(cp.x), y: round(cp.y) });
        for (const other of comps) {
          if (other === c) continue;
          const op = posOf(other), dist = Math.hypot(cp.x - op.x, cp.y - op.y);
          if (dist >= thermalMinDistanceMil) continue;
          const penalty = (thermalMinDistanceMil - dist) * thermalWeightMil;
          thermal.penaltyMil += penalty;
          thermal.neighbors.push({ hot: c.designator, neighbor: other.designator, distanceMil: round(dist, 3), penaltyMil: round(penalty, 4) });
        }
      }
      thermal.penaltyMil = round(thermal.penaltyMil, 4);
    }
    let compEnvMinX = Infinity, compEnvMaxX = -Infinity, compEnvMinY = Infinity, compEnvMaxY = -Infinity;
    for (const c of comps) {
      const p = posOf(c), dr = p.dRot || 0;
      const hw = halfW(c, dr), hh = halfH(c, dr);
      if (p.x - hw < compEnvMinX) compEnvMinX = p.x - hw;
      if (p.x + hw > compEnvMaxX) compEnvMaxX = p.x + hw;
      if (p.y - hh < compEnvMinY) compEnvMinY = p.y - hh;
      if (p.y + hh > compEnvMaxY) compEnvMaxY = p.y + hh;
    }
    const envW = isFinite(compEnvMinX) ? Math.max(0, compEnvMaxX - compEnvMinX) : 0;
    const envH = isFinite(compEnvMinY) ? Math.max(0, compEnvMaxY - compEnvMinY) : 0;
    const envelopeHalfPerimMil = envW + envH;
    const envelopeAreaSqMil = envW * envH;
    const compactnessWeight = Math.max(0, num(costWeights.compactnessMil, 0.06));
    const compactnessPenaltyMil = envelopeHalfPerimMil * compactnessWeight;
    const hardViolations = ov.pairs + ov.oob + keepoutViolations + zoneViolations + edgeViolations;
    const cost = hp + cr * crossingPenalty + congestion.cost + compactnessPenaltyMil
      + decouplingDistanceMil * num(costWeights.decouplingDistanceMil, 0.5)
      + crystalDistanceMil * num(costWeights.crystalDistanceMil, 0.8)
      + stickyDistanceMil * num(costWeights.stickyDistanceMil, 0.08)
      + ov.pairs * num(costWeights.overlap, 1e9) + ov.oob * num(costWeights.outOfBounds, 1e9)
      + keepoutViolations * num(costWeights.keepout, 1e6) + zoneViolations * num(costWeights.zone, 1e6)
      + edgeViolations * num(costWeights.edge, 1e6) + thermal.penaltyMil;
    return {
      hp, cr, ov, congestion, cost, hardViolations,
      decouplingDistanceMil, crystalDistanceMil, stickyDistanceMil,
      keepoutViolations, zoneViolations, edgeViolations, thermal,
      compactness: { envelopeW: round(envW), envelopeH: round(envH), envelopeHalfPerimMil: round(envelopeHalfPerimMil), envelopeAreaSqMil: round(envelopeAreaSqMil), penaltyMil: round(compactnessPenaltyMil, 4) },
    };
  }
  // 代表性飞线段集合（用于快速计算总线/信号交叉数，从源头解开排针与外围飞线麻花）
  const crossingPairs = [];
  for (const n of nets) {
    if (n.cls === 'ground' || n.cls === 'power' || n.pads.length < 2 || n.pads.length > 8) continue;
    for (let i = 0; i + 1 < n.pads.length && crossingPairs.length < 260; i += 1) {
      const a = n.pads[i], b = n.pads[i + 1];
      if (a.ci !== b.ci) crossingPairs.push({ net: n.name, a, b });
    }
  }
  function properSegCross(ax, ay, bx, by, cx, cy, dx, dy) {
    if (Math.max(ax, bx) < Math.min(cx, dx) + 0.5 || Math.max(cx, dx) < Math.min(ax, bx) + 0.5) return false;
    if (Math.max(ay, by) < Math.min(cy, dy) + 0.5 || Math.max(cy, dy) < Math.min(ay, by) + 0.5) return false;
    const o1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const o2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    if ((o1 > 1 && o2 > 1) || (o1 < -1 && o2 < -1) || Math.abs(o1) <= 1 || Math.abs(o2) <= 1) return false;
    const o3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    const o4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    return (o3 > 1 && o4 < -1) || (o3 < -1 && o4 > 1);
  }
  function countCrossings(posOf) {
    if (crossingPairs.length < 2) return 0;
    const coords = crossingPairs.map((seg) => {
      const ca = comps[seg.a.ci], cb = comps[seg.b.ci];
      const pa = posOf(ca), pb = posOf(cb);
      const ra = rotVec(seg.a.dx, seg.a.dy, pa.dRot || 0, ca.layer);
      const rb = rotVec(seg.b.dx, seg.b.dy, pb.dRot || 0, cb.layer);
      return { net: seg.net, x1: pa.x + ra.dx, y1: pa.y + ra.dy, x2: pb.x + rb.dx, y2: pb.y + rb.dy };
    });
    let cnt = 0;
    for (let i = 0; i < coords.length; i += 1) {
      const s = coords[i];
      for (let j = i + 1; j < coords.length; j += 1) {
        const t = coords[j];
        if (s.net === t.net) continue;
        if (properSegCross(s.x1, s.y1, s.x2, s.y2, t.x1, t.y1, t.x2, t.y2)) cnt += 1;
      }
    }
    return cnt;
  }
  function hpwl(posOf) {
    let total = 0;
    for (const n of nets) {
      if (!n.weight) continue;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of n.pads) {
        const c = comps[p.ci]; const pos = posOf(c);
        const rv = rotVec(p.dx, p.dy, pos.dRot || 0, c.layer);
        const x = pos.x + rv.dx, y = pos.y + rv.dy;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      total += n.weight * ((maxX - minX) + (maxY - minY));
    }
    return total;
  }
  // v6.0：板边连接器合法探出板框白名单（USB-C/RJ45/TF/HDMI 等可按 edgeOverhangMaxMil 探出板边，避免误拦）
  const allowEdgeOverhang = A.allowEdgeOverhang === true || PL.allowEdgeOverhang === true || num(A.edgeOverhangMaxMil, 0) > 0;
  const edgeOverhangMaxMil = allowEdgeOverhang ? Math.max(0, num(A.edgeOverhangMaxMil, num(PL.edgeOverhangMaxMil, 120))) : 0;
  const edgeOverhangPatterns = Array.isArray(A.edgeOverhangPatterns) && A.edgeOverhangPatterns.length
    ? A.edgeOverhangPatterns
    : (Array.isArray(PL.edgeOverhangPatterns) && PL.edgeOverhangPatterns.length ? PL.edgeOverhangPatterns : ['USB', 'TYPE[-_]?C', 'RJ45', 'HDMI', 'SD', 'TF', 'FPC', 'JACK', 'DC[-_]?IN', '^J\\d']);
  const overhangTolFor = (comp) => {
    if (!(edgeOverhangMaxMil > 0)) return 0.5;
    const text = [comp.designator, comp.footprint, comp.componentName].join(' ');
    if (comp.interfaceConnector || comp.connector || matchAny(edgeOverhangPatterns, text)) return edgeOverhangMaxMil + 0.5;
    return 0.5;
  };
  function overlapStats(posOf) {
    let pairs = 0, area = 0, oob = 0;
    for (let i = 0; i < comps.length; i += 1) {
      const a = comps[i], pa = posOf(a), dra = pa.dRot || 0;
      const oobTol = overhangTolFor(a);
      if (pa.x - halfW(a, dra) < boardBox.minX - oobTol || pa.x + halfW(a, dra) > boardBox.maxX + oobTol || pa.y - halfH(a, dra) < boardBox.minY - oobTol || pa.y + halfH(a, dra) > boardBox.maxY + oobTol) oob += 1;
      for (let j = i + 1; j < comps.length; j += 1) {
        const b = comps[j], pb = posOf(b), drb = pb.dRot || 0;
        if (a.fixed && b.fixed) continue;
        const pc = pairClear(a, b);
        const ox = halfW(a, dra) + halfW(b, drb) + pc - Math.abs(pa.x - pb.x);
        const oy = halfH(a, dra) + halfH(b, drb) + pc - Math.abs(pa.y - pb.y);
        if (ox > 0 && oy > 0) { pairs += 1; area += Math.min(ox, oy) * Math.min(ox, oy); }
      }
    }
    return { pairs, area, oob };
  }
  const mainAnchorComp = comps.slice().filter((c) => !c.connector && !c.antenna).sort((a, b) => (b.rawPadCount - a.rawPadCount) || ((b.w * b.h) - (a.w * a.h)))[0] || comps[0];
  const compactWeight = densityRatio < minTargetDensity ? num(PL.compactPullWeight, 0.18) * 1.4 : num(PL.compactPullWeight, 0.18) * 0.5;
  function shelf(order) {
    // 紧凑货架初始化：板框偏空旷时围绕中心紧凑展开，避免初始器件被撒满整板四角浪费空间
    const targetSpanRatio = densityRatio < minTargetDensity ? Math.max(0.48, Math.min(0.85, Math.sqrt(densityRatio / Math.max(0.05, minTargetDensity)))) : 1.0;
    const spanW = Math.max(160, (boardW - 2 * edge) * targetSpanRatio);
    const startX = (boardBox.minX + boardBox.maxX) / 2 - spanW / 2;
    const maxX = startX + spanW;
    let x = startX, y = Math.max(boardBox.minY + edge, (boardBox.minY + boardBox.maxY) / 2 - spanW * (boardH / boardW) * 0.45), rowH = 0;
    const pos = new Map();
    for (const c of order) {
      let pt;
      if (c.zone) {
        pt = { x: (c.zone.minX + c.zone.maxX) / 2, y: (c.zone.minY + c.zone.maxY) / 2 };
      } else {
        if (x + c.w > maxX && x > startX) { x = startX; y += rowH + clear; rowH = 0; }
        pt = { x: x + c.w / 2, y: y + c.h / 2 };
        x += c.w + clear;
        if (c.h > rowH) rowH = c.h;
      }
      clamp(c, pt, 0);
      pos.set(c.index, pt);
    }
    return pos;
  }
  const allowRotGlobal = A.allowRotation != null ? !!A.allowRotation : PL.allowRotation !== false;
  const allowConnRotGlobal = A.allowConnectorRotation != null ? !!A.allowConnectorRotation : PL.allowConnectorRotation !== false;
  const allowIcRotGlobal = A.allowIcRotation != null ? !!A.allowIcRotation : PL.allowIcRotation !== false;
  const canRotateComp = (c) => allowRotGlobal && !c.fixed && !c.antenna && !c.rotationLocked && (!c.connector || allowConnRotGlobal) && (!c.isIc || allowIcRotGlobal);

  function simulate(initPos) {
    const pos = new Map();
    const rot = new Map();
    for (const c of comps) {
      pos.set(c.index, c.fixed ? { x: c.cx, y: c.cy } : { x: initPos.get(c.index).x, y: initPos.get(c.index).y });
      rot.set(c.index, (!c.fixed && c.reference && c.reference.dRot) ? c.reference.dRot : 0);
    }
    const posWithRot = (c) => {
      const p = pos.get(c.index);
      return { x: p.x, y: p.y, dRot: rot.get(c.index) || 0 };
    };
    const movableIdx = movable.map((c) => c.index);
    const iterations = Math.max(20, num(PL.iterations, 160));
    const rotCheckpoints = new Set([Math.floor(iterations * 0.35), Math.floor(iterations * 0.7), iterations - 1]);
    for (let it = 0; it < iterations; it += 1) {
      const alpha = it < iterations / 2 ? 0.30 : 0.16;
      const corePos = mainAnchorComp ? pos.get(mainAnchorComp.index) : { x: (boardBox.minX + boardBox.maxX) / 2, y: (boardBox.minY + boardBox.maxY) / 2 };
      // 1) 向各自连接网络的「其它焊盘质心」与功能簇锚点移动（含当前旋转后的实时焊盘偏移）
      for (const ci of movableIdx) {
        const c = comps[ci];
        const me = pos.get(ci);
        const myRot = rot.get(ci) || 0;
        let sx = 0, sy = 0, sw = 0;
        for (const n of c.nets) {
          if (!n.weight) continue;
          let ox = 0, oy = 0, cnt = 0;
          for (const p of n.pads) {
            if (p.ci === ci) continue;
            const oc = comps[p.ci], op = pos.get(p.ci);
            const rv = rotVec(p.dx, p.dy, rot.get(p.ci) || 0, oc.layer);
            ox += op.x + rv.dx; oy += op.y + rv.dy; cnt += 1;
          }
          if (!cnt) continue;
          const myPad = n.pads.find((p) => p.ci === ci);
          const myRv = myPad ? rotVec(myPad.dx, myPad.dy, myRot, c.layer) : { dx: 0, dy: 0 };
          sx += n.weight * (ox / cnt - myRv.dx); sy += n.weight * (oy / cnt - myRv.dy); sw += n.weight;
        }
        if (c.stickies && c.stickies.length) {
          for (const st of c.stickies) {
            const tc = comps[st.ci], ip = pos.get(st.ci);
            const rv = rotVec(st.dx || 0, st.dy || 0, rot.get(st.ci) || 0, tc.layer);
            const wt = num(st.weight, dWeight);
            sx += wt * (ip.x + rv.dx); sy += wt * (ip.y + rv.dy); sw += wt;
          }
        }
        if (!c.edge && !c.connector && !c.antenna && compactWeight > 0 && ci !== (mainAnchorComp && mainAnchorComp.index)) {
          const cw = sw === 0 ? compactWeight * 1.5 : compactWeight * 0.4;
          if (cw > 0) { sx += cw * corePos.x; sy += cw * corePos.y; sw += cw; }
        }
        if (sw > 0) {
          me.x += alpha * (sx / sw - me.x);
          me.y += alpha * (sy / sw - me.y);
        }
        // 天线远离排斥（豁免直接与天线共享 RF 馈电网络的匹配器件）
        if (antKeepaway > 0 && !c.antenna && antComps.length) {
          const isRfMatch = c.rawPadCount <= 2 && Array.from(c.netSet).some((n) => antRfNets.has(n));
          if (!isRfMatch) {
            for (const a of antComps) {
              const pa = pos.get(a.index);
              const rdx = me.x - pa.x, rdy = me.y - pa.y;
              const dist = Math.hypot(rdx, rdy) || 0.1;
              const need = antKeepaway + Math.max(halfW(a, rot.get(a.index) || 0), halfH(a, rot.get(a.index) || 0)) + Math.max(halfW(c, myRot), halfH(c, myRot));
              if (dist < need) {
                const push = (need - dist) * (c.isInductor ? 0.45 : 0.25);
                me.x += (rdx / dist) * push; me.y += (rdy / dist) * push;
              }
            }
          }
        }
        clamp(c, me, myRot);
      }
      // 1b) v5.9 阶段 5：元件旋转进入布局优化循环（IC 默认开，接口锁定不转），按实时代价选优
      if (allowRotGlobal && rotCheckpoints.has(it)) {
        for (const ci of movableIdx) {
          const c = comps[ci];
          if (!canRotateComp(c)) continue;
          const origRot = rot.get(ci) || 0;
          const origPt = Object.assign({}, pos.get(ci));
          const evalLocal = () => hpwl(posWithRot) + countCrossings(posWithRot) * crossingPenalty;
          let bestDr = origRot, bestPt = origPt, bestVal = evalLocal();
          for (const dr of [0, 90, 180, 270]) {
            if (dr === origRot) continue;
            const candPt = clamp(c, { x: origPt.x, y: origPt.y }, dr);
            pos.set(ci, candPt);
            rot.set(ci, dr);
            const v = evalLocal();
            if (v < bestVal - 0.5) { bestVal = v; bestDr = dr; bestPt = candPt; }
          }
          pos.set(ci, bestPt);
          rot.set(ci, bestDr);
        }
      }
      // 2) 重叠推开（迭代两遍，避免固定器件把可动器件持续挤压）
      for (let pass = 0; pass < 2; pass += 1) {
        for (let i = 0; i < comps.length; i += 1) {
          for (let j = i + 1; j < comps.length; j += 1) {
            const a = comps[i], b = comps[j];
            if (a.fixed && b.fixed) continue;
            const pa = pos.get(i), pb = pos.get(j);
            const dra = rot.get(i) || 0, drb = rot.get(j) || 0;
            const dx = pa.x - pb.x, dy = pa.y - pb.y;
            const pc = pairClear(a, b);
            const ox = halfW(a, dra) + halfW(b, drb) + pc - Math.abs(dx);
            const oy = halfH(a, dra) + halfH(b, drb) + pc - Math.abs(dy);
            if (ox <= 0 || oy <= 0) continue;
            if (ox < oy) {
              const push = (dx >= 0 ? ox : -ox) * 0.5;
              if (!a.fixed) pa.x += push;
              if (!b.fixed) pb.x -= push;
            } else {
              const push = (dy >= 0 ? oy : -oy) * 0.5;
              if (!a.fixed) pa.y += push;
              if (!b.fixed) pb.y -= push;
            }
          }
        }
        for (const ci of movableIdx) clamp(comps[ci], pos.get(ci), rot.get(ci) || 0);
      }
    }
    return { pos, rot };
  }

  // ---------- 纯几何合法化：先相互推开，再把卡在固定障碍之间的器件挪到最近的空位 ----------
  // 力导向阶段为了让飞线短会持续把器件往中心拉，最后仍可能互相重叠。这里不再施加网络力，
  // 只做几何推开；如果遇到 J1/J2 这种并缝固定件夹住的小器件，pairwise 推开会来回振荡，
  // 因此最后用「最近的空位」兜底，确保写回前 overlap.pairs = 0。
  function legalizePositions(pos, rotations) {
    const maxIterations = Math.max(100, num(PL.legalizeMaxIterations, 3000));
    const movableIdx = movable.map((c) => c.index);
    const dRotOf = (c) => (rotations && rotations.get(c.index)) || 0;
    const posWithRot = (c) => {
      const p = pos.get(c.index);
      return { x: p.x, y: p.y, dRot: dRotOf(c) };
    };
    let ov = overlapStats(posWithRot);
    const beforePairs = ov.pairs;
    let iterations = 0;
    for (; iterations < maxIterations && ov.pairs > 0; iterations += 1) {
      for (let i = 0; i < comps.length; i += 1) {
        const a = comps[i];
        for (let j = i + 1; j < comps.length; j += 1) {
          const b = comps[j];
          if (a.fixed && b.fixed) continue;
          const pa = pos.get(i), pb = pos.get(j);
          const pc = pairClear(a, b);
          const dx = pa.x - pb.x, dy = pa.y - pb.y;
          const ox = halfW(a, dRotOf(a)) + halfW(b, dRotOf(b)) + pc - Math.abs(dx);
          const oy = halfH(a, dRotOf(a)) + halfH(b, dRotOf(b)) + pc - Math.abs(dy);
          if (ox <= 0 || oy <= 0) continue;
          if (ox < oy) {
            const dir = Math.abs(dx) > 1e-9 ? Math.sign(dx) : (((i + j) % 2) ? 1 : -1);
            const shift = ox + 0.01;
            if (a.fixed) pb.x -= dir * shift;
            else if (b.fixed) pa.x += dir * shift;
            else { pa.x += dir * shift / 2; pb.x -= dir * shift / 2; }
          } else {
            const dir = Math.abs(dy) > 1e-9 ? Math.sign(dy) : (((i + j) % 2) ? 1 : -1);
            const shift = oy + 0.01;
            if (a.fixed) pb.y -= dir * shift;
            else if (b.fixed) pa.y += dir * shift;
            else { pa.y += dir * shift / 2; pb.y -= dir * shift / 2; }
          }
        }
      }
      for (const ci of movableIdx) clamp(comps[ci], pos.get(ci), dRotOf(comps[ci]));
      ov = overlapStats(posWithRot);
    }

    function collides(c, p) {
      for (const o of comps) {
        if (o.index === c.index) continue;
        const po = pos.get(o.index);
        const pc = pairClear(c, o);
        if (Math.abs(p.x - po.x) < halfW(c, dRotOf(c)) + halfW(o, dRotOf(o)) + pc && Math.abs(p.y - po.y) < halfH(c, dRotOf(c)) + halfH(o, dRotOf(o)) + pc) return true;
      }
      return false;
    }
    function findFreeSpot(c) {
      const base = pos.get(c.index);
      const step = Math.max(5, num(PL.legalizeSearchStepMil, 20));
      const angles = 16;
      const maxRadius = Math.hypot(boardBox.maxX - boardBox.minX, boardBox.maxY - boardBox.minY) + step;
      for (let r = step; r <= maxRadius; r += step) {
        for (let k = 0; k < angles; k += 1) {
          const a = (k * 2 * Math.PI) / angles;
          const p = { x: base.x + Math.cos(a) * r, y: base.y + Math.sin(a) * r };
          clamp(c, p, dRotOf(c));
          if (!collides(c, p)) return p;
        }
      }
      return null;
    }

    let relocated = 0;
    const maxMoves = Math.max(1, movable.length);
    for (let guard = 0; guard < maxMoves && ov.pairs > 0; guard += 1) {
      const bad = new Set();
      for (const a of movable) {
        const pa = pos.get(a.index);
        for (const b of comps) {
          if (a.index === b.index) continue;
          const pb = pos.get(b.index);
          const pc = pairClear(a, b);
          if (Math.abs(pa.x - pb.x) < halfW(a, dRotOf(a)) + halfW(b, dRotOf(b)) + pc && Math.abs(pa.y - pb.y) < halfH(a, dRotOf(a)) + halfH(b, dRotOf(b)) + pc) {
            bad.add(a);
            break;
          }
        }
      }
      if (!bad.size) break;
      const candidates = Array.from(bad).sort((a, b) => (a.w * a.h) - (b.w * b.h));
      let movedOne = false;
      for (const c of candidates) {
        const p = findFreeSpot(c);
        if (!p) continue;
        pos.set(c.index, p);
        relocated += 1;
        ov = overlapStats(posWithRot);
        movedOne = true;
        break;
      }
      if (!movedOne) break;
    }
    return { ov, iterations, beforePairs, relocated };
  }

  // ---------- 初始布局（多次重启取最优：兼顾加权飞线与飞线交叉数） ----------
  const restarts = Math.max(1, Math.min(12, num(PL.restarts, 8)));
  const rnd = mulberry32(num(PL.seed, 12345));
  const baselinePosOf = (c) => ({ x: c.cx, y: c.cy, dRot: 0 });
  const baseline = hpwl(baselinePosOf);
  const baselineOv = overlapStats(baselinePosOf);
  const baselineCrossings = countCrossings(baselinePosOf);
  const restartCandidates = [];
  let best = null;
  for (let r = 0; r < restarts; r += 1) {
    let init;
    if (r === 0) {
      init = new Map();
      for (const c of movable) init.set(c.index, c.reference ? { x: c.reference.cx, y: c.reference.cy } : { x: c.cx, y: c.cy });
    } else {
      const order = movable.slice().sort((a, b) => (b.w * b.h) - (a.w * a.h));
      for (let k = order.length - 1; k > 0; k -= 1) {
        const j = Math.floor(rnd() * (k + 1));
        if (Math.abs(order[k].w * order[k].h - order[j].w * order[j].h) < Math.max(order[k].w * order[k].h, order[j].w * order[j].h) * 0.6) {
          const t = order[k]; order[k] = order[j]; order[j] = t;
        }
      }
      init = shelf(order);
      if (PL.centerMainIC !== false) {
        const main = movable.slice().sort((a, b) => b.pads.length - a.pads.length)[0];
        if (main && !matchAny(PL.connectorPatterns, main.designator) && !matchAny(PL.antennaPatterns, main.designator)) {
          const p = init.get(main.index);
          p.x = (boardBox.minX + boardBox.maxX) / 2;
          p.y = (boardBox.minY + boardBox.maxY) / 2;
          clamp(main, p, 0);
        }
      }
    }
    const simRes = simulate(init);
    const pos = simRes.pos, simRot = simRes.rot;
    const simPosOf = (c) => { const p = pos.get(c.index); return { x: p.x, y: p.y, dRot: simRot.get(c.index) || 0 }; };
    const ov = overlapStats(simPosOf);
    const hp = hpwl(simPosOf);
    const cr = countCrossings(simPosOf);
    const score = hp + cr * crossingPenalty + ov.pairs * 1e9 + ov.oob * 1e9 + ov.area;
    const candidate = { pos, rot: simRot, hp, cr, ov, score, restart: r };
    restartCandidates.push(candidate);
    if (!best || score < best.score) best = candidate;
  }

  function polishCandidate(best) {
  const rotMap = new Map();
  for (const c of movable) {
    const dr = (best.rot && best.rot.get(c.index)) || (c.reference && c.reference.dRot) || 0;
    if (dr) rotMap.set(c.index, dr);
  }
  const legalized = legalizePositions(best.pos, rotMap);
  const bestPosWithRot = (c) => { const p = best.pos.get(c.index); return { x: p.x, y: p.y, dRot: rotMap.get(c.index) || 0 }; };
  best.ov = legalized.ov;
  best.hp = hpwl(bestPosWithRot);
  best.cr = countCrossings(bestPosWithRot);
  best.score = best.hp + best.cr * crossingPenalty + best.ov.pairs * 1e9 + best.ov.oob * 1e9 + best.ov.area;
  // ---------- 离散旋转解缠（排针顺位翻转 + 2脚阻容 GND 焊盘朝外） ----------
  function hpwlRot(posOf) {
    let total = 0;
    for (const n of nets) {
      if (!n.weight) continue;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of n.pads) {
        const c = comps[p.ci]; const pos = posOf(c);
        const rv = rotVec(p.dx, p.dy, pos.dRot || 0, c.layer);
        const x = pos.x + rv.dx, y = pos.y + rv.dy;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      total += n.weight * ((maxX - minX) + (maxY - minY));
    }
    return total;
  }
  function gndOrientationPenalty(c, pos, dRot, posOf) {
    if (PL.orientGndPadOutward === false || !c.isPassive2 || c.pads.length !== 2 || !c.stickies.length) return 0;
    const gPad = c.pads.find((p) => p.isGnd), sPad = c.pads.find((p) => !p.isGnd);
    if (!gPad || !sPad) return 0;
    const partner = comps[c.stickies[0].ci];
    const pp = posOf(partner);
    const rg = rotVec(gPad.dx, gPad.dy, dRot, c.layer), rs = rotVec(sPad.dx, sPad.dy, dRot, c.layer);
    const dg = Math.hypot(pos.x + rg.dx - pp.x, pos.y + rg.dy - pp.y);
    const ds = Math.hypot(pos.x + rs.dx - pp.x, pos.y + rs.dy - pp.y);
    return dg >= ds ? -12 : 18; // 非 GND 焊盘朝向核心件、GND 焊盘朝外侧开阔区得负分奖励
  }
  function connectorEdgePenalty(c, dRot) {
    if (!c.connector || !c.edge) return 0;
    const rw = halfW(c, dRot) * 2, rh = halfH(c, dRot) * 2;
    if (Math.abs(rw - rh) < 6) return 0;
    const wantVert = c.edge === 'left' || c.edge === 'right';
    return (wantVert ? rh >= rw : rw >= rh) ? 0 : 80; // 长条排针长轴必须平行于所贴板边
  }
  let rotatedCount = 0, connectorRotatedCount = 0;
  const allowRot = A.allowRotation != null ? !!A.allowRotation : PL.allowRotation !== false;
  const allowConnRot = A.allowConnectorRotation != null ? !!A.allowConnectorRotation : PL.allowConnectorRotation !== false;
  const allowIcRot = A.allowIcRotation != null ? !!A.allowIcRotation : PL.allowIcRotation !== false;
  if (allowRot) {
    const posWithRot = (c) => {
      const p = c.fixed ? { x: c.cx, y: c.cy } : best.pos.get(c.index);
      return { x: p.x, y: p.y, dRot: rotMap.get(c.index) || 0 };
    };
    // 先旋转排针/接插件解开总线交叉，再旋转外围阻容
    const rotOrder = movable.slice().sort((a, b) => (Number(!!b.connector) - Number(!!a.connector)) || (b.pads.length - a.pads.length));
    for (const c of rotOrder) {
      if (!canRotateComp(c)) continue;
      const origPt = Object.assign({}, best.pos.get(c.index));
      const baseDr = rotMap.get(c.index) || 0;
      const baseCost = hpwlRot(posWithRot) + countCrossings(posWithRot) * crossingPenalty
        + gndOrientationPenalty(c, origPt, baseDr, posWithRot) + connectorEdgePenalty(c, baseDr);
      let bestDr = baseDr, bestPt = origPt, bestCost = baseCost;
      for (const dr of [0, 90, 180, 270]) {
        if (dr === baseDr) continue;
        const candPt = clamp(c, { x: origPt.x, y: origPt.y }, dr);
        best.pos.set(c.index, candPt);
        rotMap.set(c.index, dr);
        const ov = overlapStats(posWithRot);
        if (ov.pairs === 0 && ov.oob === 0) {
          const hp = hpwlRot(posWithRot);
          const cr = countCrossings(posWithRot);
          if (baselineOv.pairs === 0 && baselineOv.oob === 0 && cr >= baselineCrossings && hp > baseline + 1e-6) continue;
          const cost = hp + cr * crossingPenalty + gndOrientationPenalty(c, candPt, dr, posWithRot) + connectorEdgePenalty(c, dr);
          if (cost < bestCost - 0.5) { bestCost = cost; bestDr = dr; bestPt = candPt; }
        }
      }
      if (bestDr !== baseDr) {
        best.pos.set(c.index, bestPt);
        rotMap.set(c.index, bestDr);
        rotatedCount += 1;
        if (c.connector) connectorRotatedCount += 1;
      } else {
        best.pos.set(c.index, origPt);
        if (baseDr) rotMap.set(c.index, baseDr); else rotMap.delete(c.index);
      }
    }
  }

  // ---------- 网格吸附 + 阻容成排成列（Bank Alignment）与统一朝向精修 ----------
  function makeEntry(c, x, y, dRot) {
    const ra = rotVec(c.a2c.dx, c.a2c.dy, dRot, c.layer);
    return { c, x, y, dRot, rot: ((c.rotation + dRot) % 360 + 360) % 360, ax: x - ra.dx, ay: y - ra.dy, ra };
  }
  function snapEntryAnchor(m) {
    const ax = Math.round(m.ax / grid) * grid, ay = Math.round(m.ay / grid) * grid;
    return { c: m.c, dRot: m.dRot, rot: m.rot, ax, ay, ra: m.ra, x: ax + m.ra.dx, y: ay + m.ra.dy };
  }
  function evalLayout(list) {
    const byIdx = new Map(list.map((x) => [x.c.index, x]));
    const posOf = (c) => {
      if (c.fixed) return { x: c.cx, y: c.cy, dRot: 0 };
      const m = byIdx.get(c.index);
      return { x: m.ax + m.ra.dx, y: m.ay + m.ra.dy, dRot: m.dRot || 0 };
    };
    const hp = hpwlRot(posOf), cr = countCrossings(posOf), ov = overlapStats(posOf);
    return Object.assign(costMetrics(posOf, hp, cr, ov), { posOf });
  }
  let chosen = movable.map((c) => makeEntry(c, best.pos.get(c.index).x, best.pos.get(c.index).y, rotMap.get(c.index) || 0));
  const snapped = chosen.map(snapEntryAnchor);
  const snapEval = evalLayout(snapped), baseEval = evalLayout(chosen);
  if (snapEval.ov.pairs === 0 && snapEval.ov.oob === 0 && snapEval.hp <= Math.max(baseEval.hp * 1.02, baseline)) chosen = snapped;

  let banksAligned = 0;
  const bankTol = Math.max(num(PL.alignPolishMil, 25), num(PL.bankAlignToleranceMil, 35));
  if (bankTol > 0 && chosen.length > 1) {
    const passIdx = [];
    for (let i = 0; i < chosen.length; i += 1) if (chosen[i].c.isPassive2) passIdx.push(i);
    const used = new Set();
    for (let ii = 0; ii < passIdx.length; ii += 1) {
      const i = passIdx[ii];
      if (used.has(i)) continue;
      const seed = chosen[i];
      const maxSpan = Math.max(seed.c.w, seed.c.h) * 4.5 + clear * 3;
      const rowGrp = [i], colGrp = [i];
      for (let jj = ii + 1; jj < passIdx.length; jj += 1) {
        const j = passIdx[jj];
        if (used.has(j)) continue;
        const o = chosen[j];
        const areaRatio = (seed.c.w * seed.c.h) / Math.max(1, o.c.w * o.c.h);
        if (areaRatio < 0.45 || areaRatio > 2.2) continue;
        if (Math.abs(o.y - seed.y) <= bankTol && Math.abs(o.x - seed.x) <= maxSpan) rowGrp.push(j);
        if (Math.abs(o.x - seed.x) <= bankTol && Math.abs(o.y - seed.y) <= maxSpan) colGrp.push(j);
      }
      const isRow = rowGrp.length >= colGrp.length;
      const grp = isRow ? rowGrp : colGrp;
      if (grp.length < 2) continue;
      const coords = grp.map((idx) => (isRow ? chosen[idx].y : chosen[idx].x)).slice().sort((a, b) => a - b);
      const lineCoord = Math.round(coords[Math.floor(coords.length / 2)] / grid) * grid;
      let alignedAny = false;
      for (const idx of grp) {
        const curEv = evalLayout(chosen);
        const cur = chosen[idx];
        // 横排并列阻容优先竖放（高>=宽），竖列堆叠阻容优先横放（宽>=高），同时保留 180° 极性优选
        const candRots = [cur.dRot];
        if (PL.uniformPassiveOrientation !== false) {
          const rw = halfW(cur.c, cur.dRot) * 2, rh = halfH(cur.c, cur.dRot) * 2;
          const matchesAxis = isRow ? (rh >= rw) : (rw >= rh);
          if (!matchesAxis) candRots.unshift((cur.dRot + 90) % 360, (cur.dRot + 270) % 360);
          else candRots.push((cur.dRot + 180) % 360);
        }
        for (const dr of candRots) {
          const candCenter = isRow ? { x: cur.x, y: lineCoord } : { x: lineCoord, y: cur.y };
          clamp(cur.c, candCenter, dr);
          const candEntry = snapEntryAnchor(makeEntry(cur.c, candCenter.x, candCenter.y, dr));
          const trial = chosen.slice();
          trial[idx] = candEntry;
          const trEv = evalLayout(trial);
          const costOk = (trEv.hp + trEv.cr * crossingPenalty) <= (curEv.hp + curEv.cr * crossingPenalty) * 1.025 + 6;
          const monoOk = !(baselineOv.pairs === 0 && baselineOv.oob === 0 && trEv.cr >= baselineCrossings && trEv.hp > baseline + 1e-6);
          if (trEv.ov.pairs === 0 && trEv.ov.oob === 0 && costOk && monoOk) {
            if (!cur.dRot && dr) rotatedCount += 1;
            chosen = trial;
            used.add(idx);
            alignedAny = true;
            break;
          }
        }
      }
      if (alignedAny) banksAligned += 1;
    }
  }
  // 单调兜底保护：若原布局本来合法且无交叉减少，绝不让最终加权飞线高于原布局
  let finalEval = evalLayout(chosen);
  if (baselineOv.pairs === 0 && baselineOv.oob === 0 && finalEval.cr >= baselineCrossings && finalEval.hp > baseline + 1e-6) {
    chosen = movable.map((c) => makeEntry(c, c.cx, c.cy, 0));
    rotatedCount = 0; connectorRotatedCount = 0; banksAligned = 0;
    finalEval = evalLayout(chosen);
  }

    // ---------- v5.7：确定性模拟退火 / 局部搜索 ----------
    // 所有移动都经过完整代价复核；任何时刻保留当前最优合法解，超时不会退到半成品。
    const preRefinementEval = finalEval;
    const preRefinementEntries = chosen.slice();
    const refineCfg = PL.refinement || {};
    const refineIterations = Math.max(0, Math.floor(num(refineCfg.iterations, 240)));
    const refineDeadline = now() + Math.max(0, num(refineCfg.maxTimeMs, 1500));
    const refineRnd = mulberry32((num(PL.seed, 12345) + Math.imul(best.restart + 1, 0x9E3779B1)) >>> 0);
    const refinement = {
      enabled: refineCfg.enabled !== false && refineIterations > 0,
      iterationsLimit: refineIterations, iterationsRun: 0, accepted: 0, timedOut: false,
      attemptedMoves: { translate: 0, swap: 0, rotate90: 0 },
      acceptedMoves: { translate: 0, swap: 0, rotate90: 0 },
      beforeCost: round(preRefinementEval.cost, 4), afterCost: round(preRefinementEval.cost, 4),
      reverted: false,
    };
    if (refinement.enabled && chosen.length) {
      const rotationEligible = allowRot ? movable.filter((c) => canRotateComp(c)) : [];
      let currentEntries = chosen.slice(), currentEval = finalEval;
      let bestAnyEntries = chosen.slice(), bestAnyEval = finalEval;
      let bestLegalEntries = finalEval.hardViolations === 0 ? chosen.slice() : null;
      let bestLegalEval = finalEval.hardViolations === 0 ? finalEval : null;
      const temperature0 = Math.max(0.01, num(refineCfg.initialTemperatureMil, 80));
      const cooling = Math.max(0.8, Math.min(0.9999, num(refineCfg.cooling, 0.985)));
      const radius = Math.max(grid, num(refineCfg.translationRadiusMil, 80));
      for (let it = 0; it < refineIterations; it += 1) {
        if ((it & 7) === 0 && now() >= refineDeadline) { refinement.timedOut = true; break; }
        refinement.iterationsRun = it + 1;
        const trial = currentEntries.slice();
        const moveRoll = refineRnd();
        let move = 'translate';
        if (moveRoll >= 0.78 && rotationEligible.length) move = 'rotate90';
        else if (moveRoll >= 0.58 && chosen.length > 1) move = 'swap';
        refinement.attemptedMoves[move] += 1;
        if (move === 'translate') {
          const idx = Math.floor(refineRnd() * trial.length);
          const cur = trial[idx];
          const steps = Math.max(1, Math.round(radius / grid));
          let dx = Math.round((refineRnd() * 2 - 1) * steps) * grid;
          let dy = Math.round((refineRnd() * 2 - 1) * steps) * grid;
          if (!dx && !dy) dx = (refineRnd() < 0.5 ? -1 : 1) * grid;
          const center = clamp(cur.c, { x: cur.x + dx, y: cur.y + dy }, cur.dRot);
          trial[idx] = makeEntry(cur.c, center.x, center.y, cur.dRot);
        } else if (move === 'swap') {
          let ia = Math.floor(refineRnd() * trial.length), ib = Math.floor(refineRnd() * trial.length);
          if (ib === ia) ib = (ib + 1) % trial.length;
          const a = trial[ia], b = trial[ib];
          const pa = clamp(a.c, { x: b.x, y: b.y }, a.dRot), pb = clamp(b.c, { x: a.x, y: a.y }, b.dRot);
          trial[ia] = makeEntry(a.c, pa.x, pa.y, a.dRot);
          trial[ib] = makeEntry(b.c, pb.x, pb.y, b.dRot);
        } else {
          const candidates = [];
          for (let i = 0; i < trial.length; i += 1) if (rotationEligible.includes(trial[i].c)) candidates.push(i);
          if (!candidates.length) continue;
          const idx = candidates[Math.floor(refineRnd() * candidates.length)], cur = trial[idx];
          const dr = (cur.dRot + 90) % 360;
          const center = clamp(cur.c, { x: cur.x, y: cur.y }, dr);
          trial[idx] = makeEntry(cur.c, center.x, center.y, dr);
        }
        const trEv = evalLayout(trial);
        const legal = trEv.hardViolations === 0;
        const currentLegal = currentEval.hardViolations === 0;
        const delta = trEv.cost - currentEval.cost;
        const temp = temperature0 * Math.pow(cooling, it);
        const accept = (!currentLegal || legal) && (delta <= 0 || (legal && refineRnd() < Math.exp(-delta / temp)));
        if (accept) {
          currentEntries = trial; currentEval = trEv;
          refinement.accepted += 1; refinement.acceptedMoves[move] += 1;
          if (trEv.cost < bestAnyEval.cost - 1e-7) { bestAnyEntries = trial.slice(); bestAnyEval = trEv; }
          if (legal && (!bestLegalEval || trEv.cost < bestLegalEval.cost - 1e-7)) { bestLegalEntries = trial.slice(); bestLegalEval = trEv; }
        }
      }
      if (refinement.timedOut && preRefinementEval.hardViolations === 0) {
        // wall-clock 截断若保留“跑到哪里算哪里”，同 seed 的 candidates/statistics 会随机器负载变化。
        // 超时统一提交精修前的最优合法解；iterationsRun/accepted 表示最终提交的精修量，故清零。
        chosen = preRefinementEntries;
        finalEval = preRefinementEval;
        refinement.reverted = true;
        refinement.revertReason = 'time-limit-deterministic-fallback';
        refinement.iterationsRun = 0;
        refinement.accepted = 0;
        refinement.attemptedMoves = { translate: 0, swap: 0, rotate90: 0 };
        refinement.acceptedMoves = { translate: 0, swap: 0, rotate90: 0 };
        W.push('restart ' + best.restart + ' 精修达到时间上限，已确定性回退到精修前最优合法解');
      } else if (bestLegalEval) {
        // 初解非法时绝不因超时把已找到的合法解换成非法初解；保留当前最优合法解。
        chosen = bestLegalEntries; finalEval = bestLegalEval;
        if (refinement.timedOut) {
          refinement.revertReason = 'time-limit-best-legal-preserved';
          W.push('restart ' + best.restart + ' 精修达到时间上限，保留本次已找到的最优合法解');
        }
      }
      else { chosen = bestAnyEntries; finalEval = bestAnyEval; }
    }
    // 旋转、网格吸附或局部搜索之后再次做完整几何合法化；不能只依赖精修前的 overlap=0。
    let finalLegalize = null;
    if (finalEval.ov.pairs > 0 || finalEval.ov.oob > 0) {
      const byIdx = new Map(chosen.map((m) => [m.c.index, m]));
      const pos = new Map(), rotations = new Map();
      for (const c of comps) {
        const m = byIdx.get(c.index);
        pos.set(c.index, c.fixed ? { x: c.cx, y: c.cy } : { x: m.x, y: m.y });
        if (m) rotations.set(c.index, m.dRot || 0);
      }
      finalLegalize = legalizePositions(pos, rotations);
      if (finalLegalize.ov.pairs === 0 && finalLegalize.ov.oob === 0) {
        chosen = chosen.map((m) => {
          const p = pos.get(m.c.index);
          return makeEntry(m.c, p.x, p.y, m.dRot || 0);
        });
        finalEval = evalLayout(chosen);
      }
    }
    // 候选选择或最终合法化仍失败时，只允许回到完整合法解，绝不提交中途 trial。
    if (finalEval.hardViolations !== 0 && preRefinementEval.hardViolations === 0) {
      chosen = preRefinementEntries;
      finalEval = preRefinementEval;
      refinement.reverted = true;
      refinement.revertReason = refinement.timedOut ? 'time-limit-deterministic-fallback' : 'final-geometry-pre-refinement-fallback';
    } else if (finalEval.hardViolations !== 0) {
      const originalEntries = movable.map((c) => makeEntry(c, c.cx, c.cy, 0));
      const originalEval = evalLayout(originalEntries);
      if (originalEval.hardViolations === 0) {
        chosen = originalEntries;
        finalEval = originalEval;
        refinement.reverted = true;
        refinement.revertReason = 'final-geometry-original-legal-fallback';
      }
    }
    refinement.afterCost = round(finalEval.cost, 4);
    // 精修前的最优合法解是硬回退线：总代价变差即恢复，不用局部指标掩盖退化。
    if (preRefinementEval.hardViolations === 0 && finalEval.cost > preRefinementEval.cost + 1e-7) {
      chosen = preRefinementEntries;
      finalEval = preRefinementEval;
      refinement.reverted = true;
      refinement.afterCost = round(finalEval.cost, 4);
      W.push('restart ' + best.restart + ' 精修总代价高于精修前合法解，已回退');
    }
    refinement.improvement = round(preRefinementEval.cost - finalEval.cost, 4);
    refinement.usableCandidate = finalEval.hardViolations === 0;
    const candidateEvidence = refinement.timedOut
      ? makeEvidence({ complete: false, reason: refinement.usableCandidate ? '精修达到时间上限；已保留完整合法候选，但搜索完整性未验证' : '精修达到时间上限且未找到完整合法候选', missing: ['refinement-search-completeness'] })
      : (refinement.usableCandidate
        ? makeEvidence({ measured: true, reason: '最终候选已完成重叠、越界及硬约束复核' })
        : makeEvidence({ knownFailure: true, reason: '最终候选仍有硬约束违规', missing: ['legal-candidate'] }));
    refinement.candidateEvidence = candidateEvidence;
    refinement.evidence = candidateEvidence;
    legalized.finalPairs = finalEval.ov.pairs;
    legalized.finalOutOfBounds = finalEval.ov.oob;
    if (finalLegalize) {
      legalized.finalPass = { pushIterations: finalLegalize.iterations, relocated: finalLegalize.relocated, afterPairs: finalLegalize.ov.pairs, outOfBounds: finalLegalize.ov.oob };
    }
    rotatedCount = chosen.filter((m) => !!m.dRot).length;
    connectorRotatedCount = chosen.filter((m) => !!m.dRot && m.c.connector).length;
    const rotatedIcs = chosen.filter((m) => m.c.isIc && m.dRot).map((m) => ({
      designator: m.c.designator, fromRotation: m.c.rotation, toRotation: m.rot, deltaRotation: m.dRot,
    }));
    return {
      restart: best.restart, chosen, finalEval, legalized, rotatedCount, connectorRotatedCount,
      banksAligned, rotatedIcs, refinement, preRefinementEval,
    };
  }

  // 前 K 个 restart 各自完整合法化、旋转和精修，再按真实总代价排序。
  const topK = Math.max(1, Math.min(restarts, Math.floor(num(A.topK != null ? A.topK : PL.topK, 3))));
  const polishedCandidates = restartCandidates.slice().sort((a, b) => (a.score - b.score) || (a.restart - b.restart)).slice(0, topK).map(polishCandidate);
  polishedCandidates.sort((a, b) => (a.finalEval.cost - b.finalEval.cost) || (a.restart - b.restart));
  const candidateIndex = A.candidateIndex == null ? 0 : Math.floor(num(A.candidateIndex, -1));
  if (candidateIndex < 0 || candidateIndex >= polishedCandidates.length) {
    return fail('INVALID_CANDIDATE_INDEX', 'candidateIndex 必须在 0..' + (polishedCandidates.length - 1) + ' 之间（按总代价升序）', await snapshot(), {
      candidates: polishedCandidates.map((c, i) => ({ index: i, restart: c.restart, cost: round(c.finalEval.cost, 4) })),
    });
  }
  const selectedCandidate = polishedCandidates[candidateIndex];
  best = selectedCandidate;
  const chosen = selectedCandidate.chosen;
  const referenceFixedEntries = referenceFixed.map((c) => ({ c, x: c.cx, y: c.cy, dRot: 0, rot: c.rotation, ax: c.anchor.x, ay: c.anchor.y, ra: c.a2c }));
  const writeEntries = chosen.concat(referenceFixedEntries);
  const finalEval = selectedCandidate.finalEval;
  const legalized = selectedCandidate.legalized;
  const rotatedCount = selectedCandidate.rotatedCount;
  const connectorRotatedCount = selectedCandidate.connectorRotatedCount;
  const banksAligned = selectedCandidate.banksAligned;
  const rotatedIcs = selectedCandidate.rotatedIcs;
  const candidates = polishedCandidates.map((c, i) => ({
    index: i, restart: c.restart, cost: round(c.finalEval.cost, 4),
    hpwl: round(c.finalEval.hp), crossings: c.finalEval.cr,
    congestionMax: c.finalEval.congestion.max, congestionMean: c.finalEval.congestion.mean,
    preRefinementCongestionMax: c.preRefinementEval.congestion.max,
    preRefinementCongestionMean: c.preRefinementEval.congestion.mean,
    overlapPairs: c.finalEval.ov.pairs, outOfBounds: c.finalEval.ov.oob,
    keepoutViolations: c.finalEval.keepoutViolations, zoneViolations: c.finalEval.zoneViolations, edgeViolations: c.finalEval.edgeViolations,
    rotatedICs: c.rotatedIcs.length,
    preRefinementCost: round(c.preRefinementEval.cost, 4),
    usableCandidate: c.refinement.usableCandidate,
    refinement: c.refinement,
  }));
  if (legalized.relocated > 0) W.push('去重叠合法化：把 ' + legalized.relocated + ' 个夹在固定障碍之间的器件挪到了最近空位');
  if (legalized.ov.pairs > 0) W.push('去重叠合法化后仍有 ' + legalized.ov.pairs + ' 对重叠（' + legalized.iterations + ' 次推开）');

  const movedList = writeEntries.map((m) => {
    const c = m.c;
    const nx = round(m.ax), ny = round(m.ay);
    const original = c.originalPlacement || { anchor: c.anchor, rotation: c.rotation };
    const rotChanged = ((m.rot - original.rotation) % 360 + 360) % 360 !== 0;
    return {
      designator: c.designator,
      from: { x: round(original.anchor.x), y: round(original.anchor.y), rotation: original.rotation },
      to: { x: nx, y: ny, rotation: m.rot },
      moved: Math.abs(nx - original.anchor.x) > 0.001 || Math.abs(ny - original.anchor.y) > 0.001 || rotChanged,
      rotated: rotChanged,
    };
  });
  const changed = movedList.filter((m) => m.moved);
  const dryRun = A.dryRun === true;
  // v5.8 8.5 返工：写回门禁纳入 keepoutViolations（含安装孔硬禁区）；
  // 无合法候选时拒绝写回且零写入，不许把压禁区布局落盘。dryRun 只报告不拦截。
  if (!dryRun && (finalEval.ov.pairs > 0 || finalEval.ov.oob > 0 || finalEval.keepoutViolations > 0)) {
    return fail('PLACEMENT_NOT_LEGAL', '布局结果仍有 ' + finalEval.ov.pairs + ' 对重叠、' + finalEval.ov.oob + ' 个越界、' + finalEval.keepoutViolations + ' 处禁布违规（含安装孔），已拒绝写回且零写入；请固定更多器件、缩小禁布或提高 legalizeMaxIterations', await snapshot(), {
      overlap: { pairs: finalEval.ov.pairs, area: round(finalEval.ov.area), outOfBounds: finalEval.ov.oob },
      keepoutViolations: finalEval.keepoutViolations, zoneViolations: finalEval.zoneViolations, edgeViolations: finalEval.edgeViolations,
      usableCandidate: false, writePerformed: false,
      hpwl: { before: round(baseline), after: round(finalEval.hp), unit: 'mil(加权 X+Y 跨度)' },
      legalize: { beforePairs: legalized.beforePairs, pushIterations: legalized.iterations, relocated: legalized.relocated, afterPairs: legalized.ov.pairs },
      components: movedList.slice(0, Math.max(1, num(A.maxItems, 200))),
      moved: changed.length, rotated: rotatedCount, restart: best.restart,
      referenceLayout: referenceLayoutResult,
    });
  }

  // ---------- 空间利用率诊断 + 写回 + 丝印位号自动规整 ----------
  let envMinX = Infinity, envMaxX = -Infinity, envMinY = Infinity, envMaxY = -Infinity;
  const finalCompBoxes = new Map();
  const finalPadBoxes = [];
  for (const c of comps) {
    const pos = finalEval.posOf(c), dr = pos.dRot || 0;
    const hw = halfW(c, dr), hh = halfH(c, dr);
    const cBox = { minX: pos.x - hw, maxX: pos.x + hw, minY: pos.y - hh, maxY: pos.y + hh, cx: pos.x, cy: pos.y, layer: c.layer };
    finalCompBoxes.set(c.id, { comp: c, box: cBox });
    if (cBox.minX < envMinX) envMinX = cBox.minX;
    if (cBox.maxX > envMaxX) envMaxX = cBox.maxX;
    if (cBox.minY < envMinY) envMinY = cBox.minY;
    if (cBox.maxY > envMaxY) envMaxY = cBox.maxY;
    for (const p of (c.allPads || [])) {
      if (p.w == null || p.h == null) continue;
      const rv = rotVec(p.dx, p.dy, dr, c.layer);
      const pw = (dr === 90 || dr === 270) ? p.h : p.w;
      const ph = (dr === 90 || dr === 270) ? p.w : p.h;
      finalPadBoxes.push({ compId: c.id, layer: c.layer, minX: pos.x + rv.dx - pw / 2, maxX: pos.x + rv.dx + pw / 2, minY: pos.y + rv.dy - ph / 2, maxY: pos.y + rv.dy + ph / 2 });
    }
  }
  const activeW = Math.max(1, envMaxX - envMinX), activeH = Math.max(1, envMaxY - envMinY);
  const spaceStatus = densityRatio < minTargetDensity ? 'loose' : (densityRatio > maxTargetDensity ? 'congested' : 'optimal');
  const idealArea = totalCompBodyArea / Math.max(0.15, (minTargetDensity + maxTargetDensity) / 2);
  const idealAspect = Math.max(0.5, Math.min(2.0, boardW / boardH));
  const recW = Math.ceil((Math.sqrt(idealArea * idealAspect) + 2 * edge) / 50) * 50;
  const recH = Math.ceil((Math.sqrt(idealArea / idealAspect) + 2 * edge) / 50) * 50;
  const spaceUtilization = {
    componentAreaSqMil: round(totalCompBodyArea),
    boardAreaSqMil: round(boardArea),
    densityRatio: round(densityRatio, 3),
    targetDensityRange: [minTargetDensity, maxTargetDensity],
    activeEnvelopeMil: { width: round(activeW), height: round(activeH), fillRatio: round((activeW * activeH) / boardArea, 3) },
    status: spaceStatus,
    recommendedBoardMil: { width: recW, height: recH },
  };
  if (spaceStatus === 'loose') W.push('当前板框空间利用率仅 ' + round(densityRatio * 100, 1) + '%（偏空旷浪费），已自动向核心区紧凑聚拢；若结构允许建议缩减板框至约 ' + recW + '×' + recH + ' mil');
  else if (spaceStatus === 'congested') W.push('当前板框空间利用率达 ' + round(densityRatio * 100, 1) + '%（偏拥挤），2 层板底层 GND 回流易被走线切碎，建议留意留出铺铜通道或评估 4 层板');

  // 丝印可读性自动整理（通过官方 eda.pcb_PrimitiveAttribute 避让裸露焊盘、隐藏冗长参数值、统一 0°/90° 正读方向）
  const silkCfg = PL.silkscreen || {};
  const wantTidySilk = (A.tidySilkscreen != null ? !!A.tidySilkscreen : silkCfg.autoTidy !== false)
    && eda.pcb_PrimitiveAttribute && typeof eda.pcb_PrimitiveAttribute.getAll === 'function';
  const silkPlan = [];
  const silkStats = { enabled: !!wantTidySilk, tidiedDesignators: 0, hiddenValues: 0, padOverlapsResolved: 0, orientationNormalized: 0, applied: 0 };
  if (wantTidySilk) {
    try {
      const attrs = (await eda.pcb_PrimitiveAttribute.getAll()) || [];
      const padClr = num(silkCfg.padClearanceMil, 6), bodyGap = num(silkCfg.bodyGapMil, 8);
      const allowedRots = Array.isArray(silkCfg.allowedOrientations) && silkCfg.allowedOrientations.length ? silkCfg.allowedOrientations : [0, 90];
      const placedSilkBoxes = [];
      const boxHits = (a, b, m) => (a.minX - m < b.maxX && a.maxX + m > b.minX && a.minY - m < b.maxY && a.maxY + m > b.minY);
      for (const a of attrs) {
        try {
          if (a.getState_PrimitiveLock && a.getState_PrimitiveLock()) continue;
          const attrLayer = num(a.getState_Layer && a.getState_Layer(), 0);
          if (attrLayer !== 3 && attrLayer !== 4) continue;
          const parentId = a.getState_ParentPrimitiveId && a.getState_ParentPrimitiveId();
          const entry = parentId ? finalCompBoxes.get(parentId) : null;
          if (!entry || (onlySet && !onlySet.has(entry.comp.designator))) continue;
          const key = String((a.getState_Key && a.getState_Key()) || '');
          const attrId = a.getState_PrimitiveId();
          if (key.toLowerCase() !== 'designator') {
            const valVis = !!(a.getState_ValueVisible && a.getState_ValueVisible());
            const keyVis = !!(a.getState_KeyVisible && a.getState_KeyVisible());
            if (silkCfg.hideValueOnSilk !== false && (valVis || keyVis)) {
              silkPlan.push({ id: attrId, patch: { valueVisible: false, keyVisible: false } });
              silkStats.hiddenValues += 1;
            }
            continue;
          }
          const comp = entry.comp, cb = entry.box;
          const sideLayer = attrLayer === 4 ? 2 : 1;
          const text = String((a.getState_Value && a.getState_Value()) || comp.designator || '');
          if (!text) continue;
          const isBig = comp.isIc || comp.connector || comp.w >= 120 || comp.h >= 120;
          const fontSize = isBig ? num(silkCfg.icFontSizeMil, 40) : num(silkCfg.passiveFontSizeMil, 32);
          const lineWidth = isBig ? num(silkCfg.icLineWidthMil, 6) : num(silkCfg.passiveLineWidthMil, 5);
          const curX = num(a.getState_X && a.getState_X(), cb.cx) + (cb.cx - comp.cx);
          const curY = num(a.getState_Y && a.getState_Y(), cb.cy) + (cb.cy - comp.cy);
          const curRot = ((num(a.getState_Rotation && a.getState_Rotation(), 0) % 360) + 360) % 360;
          const textBoxAt = (tx, ty, rot) => {
            const rawW = Math.max(fontSize * 0.8, text.length * fontSize * 0.68), rawH = fontSize + lineWidth;
            const tw = (rot === 90 || rot === 270) ? rawH : rawW, th = (rot === 90 || rot === 270) ? rawW : rawH;
            return { minX: tx - tw / 2, maxX: tx + tw / 2, minY: ty - th / 2, maxY: ty + th / 2 };
          };
          const curBox = textBoxAt(curX, curY, curRot);
          const curHitsPad = finalPadBoxes.some((pb) => pb.layer === sideLayer && boxHits(curBox, pb, padClr));
          const badRot = !allowedRots.includes(curRot);
          let bestCand = null;
          for (const rot of allowedRots) {
            const sample = textBoxAt(0, 0, rot);
            const hwT = (sample.maxX - sample.minX) / 2, hhT = (sample.maxY - sample.minY) / 2;
            const slots = [
              { x: cb.cx, y: cb.maxY + bodyGap + hhT },
              { x: cb.cx, y: cb.minY - bodyGap - hhT },
              { x: cb.minX - bodyGap - hwT, y: cb.cy },
              { x: cb.maxX + bodyGap + hwT, y: cb.cy },
              { x: cb.maxX + bodyGap + hwT, y: cb.maxY + hhT * 0.5 },
              { x: cb.minX - bodyGap - hwT, y: cb.maxY + hhT * 0.5 },
            ];
            for (let si = 0; si < slots.length; si += 1) {
              const tx = Math.round(slots[si].x), ty = Math.round(slots[si].y);
              const tb = textBoxAt(tx, ty, rot);
              let pen = si * 3 + (rot === 0 ? 0 : 6);
              if (tb.minX < boardBox.minX + 8 || tb.maxX > boardBox.maxX - 8 || tb.minY < boardBox.minY + 8 || tb.maxY > boardBox.maxY - 8) pen += 5e5;
              for (const pb of finalPadBoxes) if (pb.layer === sideLayer && boxHits(tb, pb, padClr)) pen += 1e6;
              // v5.9 阶段 5 丝印口径：丝印压焊盘严禁（1e6）；密集时允许丝印压丝印（仅作轻微偏好 200）
              for (const sb of placedSilkBoxes) if (sb.layer === attrLayer && boxHits(tb, sb, 4)) pen += 200;
              const ownDist = Math.max(0, Math.max(cb.minX - tx, tx - cb.maxX), Math.max(cb.minY - ty, ty - cb.maxY));
              for (const other of finalCompBoxes.values()) {
                if (other.comp.id === comp.id || other.box.layer !== sideLayer) continue;
                if (boxHits(tb, other.box, 2)) pen += 1.5e4;
                const od = Math.max(0, Math.max(other.box.minX - tx, tx - other.box.maxX), Math.max(other.box.minY - ty, ty - other.box.maxY));
                if (od <= ownDist + 3) pen += 3e4; // 防归属歧义：位号绝不能比自身更靠近邻居器件
              }
              if (!bestCand || pen < bestCand.pen) bestCand = { tx, ty, rot, tb, pen };
            }
          }
          if (bestCand && bestCand.pen < 5e5) {
            placedSilkBoxes.push({ layer: attrLayer, minX: bestCand.tb.minX, maxX: bestCand.tb.maxX, minY: bestCand.tb.minY, maxY: bestCand.tb.maxY });
            if (curHitsPad) silkStats.padOverlapsResolved += 1;
            if (badRot) silkStats.orientationNormalized += 1;
            if (curHitsPad || badRot || Math.hypot(bestCand.tx - curX, bestCand.ty - curY) > 3) {
              silkPlan.push({
                id: attrId,
                patch: { x: bestCand.tx, y: bestCand.ty, rotation: bestCand.rot, fontSize, lineWidth, alignMode: 5, valueVisible: true, keyVisible: false },
              });
              silkStats.tidiedDesignators += 1;
            }
          }
        } catch (e) { /* 忽略单个属性图元读取异常 */ }
      }
    } catch (e) { W.push('丝印自动规整扫描跳过：' + msgOf(e)); }
  }

  let applied = 0, saved = null;
  if (!dryRun && (changed.length || silkPlan.length)) {
    let groupId = null;
    if (cmdGuard && typeof cmdGuard.beginGuardedCommandGroup === 'function') {
      const cg = await cmdGuard.beginGuardedCommandGroup(eda, 'pcb_place', { warnings: W, recoverCommandGroup: A.recoverCommandGroup });
      if (!cg.ok) {
        return fail(cg.code || 'COMMAND_GROUP_CONFLICT', cg.message, await snapshot(), {
          applied: 0, writePerformed: false, leakedGroupId: cg.leakedGroupId || null,
        });
      }
      groupId = cg.groupId;
    } else {
      try { const g = await eda.pcb_Document.beginCommandGroup('pcb_place'); groupId = (typeof g === 'string' ? g : (g && g.groupId)) || null; } catch (e) { W.push('beginCommandGroup 失败（继续逐个修改）：' + msgOf(e)); }
    }
    try {
      for (const m of writeEntries) {
        const c = m.c;
        const nx = round(m.ax), ny = round(m.ay);
        const original = c.originalPlacement || { anchor: c.anchor, rotation: c.rotation };
        const rotChanged = ((m.rot - original.rotation) % 360 + 360) % 360 !== 0;
        if (Math.abs(nx - original.anchor.x) <= 0.001 && Math.abs(ny - original.anchor.y) <= 0.001 && !rotChanged) continue;
        const prop = rotChanged ? { x: nx, y: ny, rotation: m.rot } : { x: nx, y: ny };
        await eda.pcb_PrimitiveComponent.modify(c.id, prop);
        applied += 1;
      }
      if (silkPlan.length && eda.pcb_PrimitiveAttribute && typeof eda.pcb_PrimitiveAttribute.modify === 'function') {
        for (const sp of silkPlan) {
          try {
            await eda.pcb_PrimitiveAttribute.modify(sp.id, sp.patch);
            silkStats.applied += 1;
          } catch (e) { W.push('丝印属性修改跳过 ' + sp.id + ': ' + msgOf(e)); }
        }
      }
      if (groupId) {
        if (cmdGuard && typeof cmdGuard.commitGuardedCommandGroup === 'function') {
          const cm = await cmdGuard.commitGuardedCommandGroup(eda, groupId);
          if (!cm.ok) {
            return fail(cm.code || 'COMMAND_GROUP_COMMIT_FAILED', cm.message, await snapshot(), {
              applied, groupId, partialWrite: applied > 0,
              persistence: { requested: true, status: 'UNMEASURED', saved: false },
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
          try { await eda.pcb_Document.rollbackCommandGroup(groupId); W.push('修改失败，已回滚命令组'); } catch (e2) { W.push('rollbackCommandGroup: ' + msgOf(e2)); }
        }
      }
      return fail(codeOf(e), '移动器件失败：' + msgOf(e), await snapshot(), { appliedBeforeFailure: applied });
    }
    if (A.save !== false) {
      try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
      if (saved !== true) {
        W.push('器件修改已应用但保存未确认；请先检查画布，勿盲目重放布局');
        return fail('SAVE_FAILED', '布局已写画布但 pcb_Document.save 未明确成功；持久化 UNMEASURED', await snapshot(), {
          applied, saved, partialWrite: applied > 0,
          persistence: { requested: true, status: 'UNMEASURED', saved },
        });
      }
    }
  } else if (dryRun) {
    W.push('dryRun=true：只计算结果，没有移动器件');
  } else {
    W.push('布局结果与现有位置一致，无需移动');
  }
  let afterRats = null;
  if (!dryRun) {
    try {
      if (applied > 0) await sleep(300);
      afterRats = await readRatlines();
    } catch (e) { W.push('读取布局后飞线失败：' + msgOf(e)); }
  }
  const ratlines = (beforeRats || afterRats) ? {
    before: beforeRats ? { total: beforeRats.total, length: beforeRats.length } : null,
    after: afterRats ? { total: afterRats.total, length: afterRats.length } : null,
    deltaLength: (beforeRats && afterRats) ? round(afterRats.length - beforeRats.length, 3) : null,
    unit: 'mil',
    source: 'eda.pcb_Document.getRatlines',
  } : null;
  if (beforeRats && afterRats && afterRats.length > beforeRats.length + 0.01) W.push('布局后实际飞线总长反而增加：' + beforeRats.length + ' → ' + afterRats.length + 'mil；HPWL 下降不代表实际飞线一定变短，请复核。');

  const persistence = {
    requested: !dryRun && A.save !== false,
    status: dryRun ? 'DRY_RUN' : (A.save === false ? 'NOT_REQUESTED' : (saved === true ? 'SAVED' : 'UNMEASURED')),
    saved,
  };

  const baselineEval = (() => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of comps) {
      const hw = halfW(c, 0), hh = halfH(c, 0);
      if (c.cx - hw < minX) minX = c.cx - hw;
      if (c.cx + hw > maxX) maxX = c.cx + hw;
      if (c.cy - hh < minY) minY = c.cy - hh;
      if (c.cy + hh > maxY) maxY = c.cy + hh;
    }
    const ew = isFinite(minX) ? Math.max(0, maxX - minX) : 0;
    const eh = isFinite(minY) ? Math.max(0, maxY - minY) : 0;
    return { envelopeW: round(ew), envelopeH: round(eh), envelopeHalfPerimMil: round(ew + eh), envelopeAreaSqMil: round(ew * eh) };
  })();

  return ok(await snapshot(), {
    pcb: { board: board.name, uuid: pcbUuid },
    boardBox: { minX: round(boardBox.minX), minY: round(boardBox.minY), maxX: round(boardBox.maxX), maxY: round(boardBox.maxY) },
    hpwl: { before: round(baseline), after: round(finalEval.hp), unit: 'mil(加权 X+Y 跨度)' },
    compactness: { before: baselineEval, after: finalEval.compactness },
    interfaceOrientation: { locked: lockedInterfaces, unrecognizedConnectors },
    crossings: { before: baselineCrossings, after: finalEval.cr },
    overlap: { pairs: finalEval.ov.pairs, area: round(finalEval.ov.area), outOfBounds: finalEval.ov.oob },
    congestion: finalEval.congestion,
    optimization: {
      cost: round(finalEval.cost, 4), preRefinementCost: round(selectedCandidate.preRefinementEval.cost, 4),
      crossingPenaltyMil: crossingPenalty,
      decouplingDistanceMil: round(finalEval.decouplingDistanceMil),
      crystalDistanceMil: round(finalEval.crystalDistanceMil),
      stickyDistanceMil: round(finalEval.stickyDistanceMil),
      hardViolations: finalEval.hardViolations,
      keepoutViolations: finalEval.keepoutViolations,
      zoneViolations: finalEval.zoneViolations,
      edgeViolations: finalEval.edgeViolations,
      refinement: selectedCandidate.refinement,
    },
    candidates, candidateIndex, selectedCandidateRestart: selectedCandidate.restart,
    usableCandidate: selectedCandidate.refinement.usableCandidate,
    candidateEvidence: selectedCandidate.refinement.candidateEvidence,
    evidence: selectedCandidate.refinement.evidence,
    referenceLayout: referenceLayoutResult,
    mountingHolePlan,
    thermal: finalEval.thermal,
    persistence,
    legalize: { beforePairs: legalized.beforePairs, pushIterations: legalized.iterations, relocated: legalized.relocated, afterPairs: legalized.ov.pairs, finalPairs: legalized.finalPairs, finalOutOfBounds: legalized.finalOutOfBounds, finalPass: legalized.finalPass || null },
    spaceUtilization,
    banksAligned,
    silkscreen: silkStats,
    movable: movable.map((c) => c.designator),
    fixed: comps.filter((c) => c.fixed).map((c) => c.designator),
    connectors: comps.filter((c) => c.connector && c.edge).map((c) => ({ designator: c.designator, edge: c.edge })),
    antennas: comps.filter((c) => c.antenna).map((c) => ({ designator: c.designator, edge: c.edge || null, fixed: c.fixed })),
    decouplingAttached: stickyCount,
    zones: zoneDefs.length ? { configured: zoneDefs.length, assigned: zoneDefs.reduce((s, z) => s + z.members.length, 0), list: zoneDefs.map((z) => ({ id: z.id, edge: z.edge, bounds: { minX: z.minX, minY: z.minY, maxX: z.maxX, maxY: z.maxY }, members: z.members })) } : null,
    bindings: { decoupling: stickyCount, crystal: crystalAttached, crystalLoadCap: loadCapAttached, esd: esdAttached, regulatorCluster: regulatorAttached, passivePair: passivePairAttached },
    rotated: rotatedCount,
    rotatedIcs,
    connectorRotated: connectorRotatedCount,
    moved: changed.length, applied, dryRun, saved, restart: best.restart,
    ratlines,
    netClassOverrides: nets.map((n) => {
      const info = classifyNetDetailed(n.name, A.netClass, A.profile && A.profile.netClass);
      return info.classOverride ? { net: n.name, class: info.class, classSource: info.classSource, classOverride: info.classOverride } : null;
    }).filter(Boolean),
    components: movedList.slice(0, Math.max(1, num(A.maxItems, 200))),
    hints: ['布局后请先跑 pcb_route_plan 生成布线前计划并确认；再执行阶段二（规则→禁布→布线→铺铜→缝合→审板→DRC）。'],
  }, '布局完成：加权飞线 ' + round(baseline) + ' → ' + round(finalEval.hp) + '（飞线交叉 ' + baselineCrossings + ' → ' + finalEval.cr + '），移动 ' + changed.length + ' 个器件（旋转 ' + rotatedCount + ' 个，成排对齐 ' + banksAligned + ' 组），重叠 ' + finalEval.ov.pairs + ' 对' + (afterRats && beforeRats ? ('；官方飞线总长 ' + beforeRats.length + ' → ' + afterRats.length + ' mil') : ''));
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
