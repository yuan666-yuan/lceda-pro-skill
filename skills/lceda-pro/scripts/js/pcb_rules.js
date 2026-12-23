// lceda-pro skill / pcb_rules.js (v3.0)
// 将按 profile 分类的网络类（GND/PWR/HIGH_CURRENT/SWITCHING/HIGH_SPEED/ANALOG）及可选等长组
// 增量同步到 PCB 官方 DRC 规则（只新增/追加，绝不删除或覆盖用户已有网络类）。
// 官方 API：eda.pcb_Drc.getAllNetClasses / createNetClass / addNetToNetClass /
//          getAllEqualLengthNetGroups / createEqualLengthNetGroup / addNetToEqualLengthNetGroup /
//          getCurrentRuleConfiguration / eda.pcb_Net.getAllNetsName / eda.pcb_Document.save
const TOOL = 'pcb_rules';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });
const DEFAULTS = {
  netPatterns: {
    ground: ['^GND', '^AGND$', '^DGND$', '^PGND$', '^GNDA$', '^GNDD$', '^VSS', '^0V$'],
    power: ['^VCC', '^VDD', '^VBAT', '^VIN', '^VBUS', '^VSYS', '^VOUT', '^VCORE', '^\\+?3V3', '^\\+?5V', '^\\+?12V', '^\\+?24V', '^PWR', '^AVDD', '^DVDD', '^VREF'],
    highCurrent: ['^MOTOR', '^VCHG', '^BAT_?P', '^VDRV', '^COIL', '^HEATER'],
    switching: ['^SW\\d*$', '^LX\\d*$', '^PH\\d*$', '^PHASE', '^BUCK_?SW', '^BOOST_?SW', '^BOOT_?CAP', '^BST\\d*$'],
    analogSensitive: ['^FB\\d*$', '^VFB', '^VSENSE', '^COMP\\d*$', '^ADC', '^AIN', '^MIC', '^AUDIO', '^NTC', '^IREF'],
    lowSpeed: ['^SWD', 'SWDIO$', 'SWCLK$', '^JTAG', '^(JTAG_?|J)?(TCK|TMS|TDI|TDO|N?TRST)$'],
    highSpeed: ['^CLK', 'CLK$', '^XTAL', '^OSC', '^USB_?D[+-]?[PNM]?$', '^D[+-]$', '^MISO', '^MOSI', '^SCK', '^QSPI', '^SDIO', '^ETH_', '^MIPI', '^HDMI', '^DDR', '^CAN_?[HL]$', '^RS485'],
  },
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
const matchAny = (list, s) => (Array.isArray(list) ? list : []).some((p) => { try { return (p instanceof RegExp ? p : new RegExp(String(p))).test(String(s || '')); } catch (e) { return false; } });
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

function normalizeList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'object') return Object.entries(raw).map(([k, v]) => (isObj(v) ? Object.assign({ name: k }, v) : { name: k, nets: [] }));
  return [];
}

try {
  if (!eda.pcb_Drc) return fail('API_UNAVAILABLE', '当前客户端没有 eda.pcb_Drc', await snapshot());
  const p = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  const board = A.board ? boards.find((b) => b.name === A.board) : boards[0];
  if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot());
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot());
  await openAndActivate(pcbUuid);

  const allNets = ((await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName())) || []).filter(Boolean);
  const netSet = new Set(allNets);
  const dryRun = A.dryRun === true;
  const classPrefix = typeof A.classPrefix === 'string' ? A.classPrefix : 'SKILL_';
  const CLASS_MAP = {
    ground: classPrefix + 'GND',
    switching: classPrefix + 'SWITCHING',
    highCurrent: classPrefix + 'HIGH_CURRENT',
    power: classPrefix + 'POWER',
    analogSensitive: classPrefix + 'ANALOG',
    highSpeed: classPrefix + 'HIGH_SPEED',
    lowSpeed: classPrefix + 'LOW_SPEED',
  };

  // 按分类汇总目标网络类（可通过 A.netClasses 覆盖/追加）
  const targetClasses = new Map();
  if (isObj(A.netClasses)) {
    for (const [k, v] of Object.entries(A.netClasses)) {
      const list = (Array.isArray(v) ? v : []).filter((n) => netSet.has(n));
      if (list.length) targetClasses.set(k, Array.from(new Set(list)));
    }
  } else {
    for (const net of allNets) {
      const cls = classifyNet(net);
      const cname = CLASS_MAP[cls];
      if (!cname) continue;
      if (!targetClasses.has(cname)) targetClasses.set(cname, []);
      targetClasses.get(cname).push(net);
    }
  }

  const existingClasses = normalizeList(await eda.pcb_Drc.getAllNetClasses().catch(() => []));
  const classByName = new Map(existingClasses.map((c) => [String(c.name || ''), new Set(Array.isArray(c.nets) ? c.nets : [])]));
  const createdClasses = [], updatedClasses = [], skippedClasses = [], failedClasses = [];

  for (const [cname, nets] of targetClasses.entries()) {
    const curSet = classByName.get(cname);
    if (!curSet) {
      if (dryRun) { createdClasses.push({ name: cname, nets, dryRun: true }); continue; }
      if (typeof eda.pcb_Drc.createNetClass !== 'function') { failedClasses.push({ name: cname, reason: 'createNetClass-unavailable' }); continue; }
      try {
        const r = await eda.pcb_Drc.createNetClass(cname, nets, null);
        if (r === false) failedClasses.push({ name: cname, reason: 'returned-false' });
        else { createdClasses.push({ name: cname, nets }); classByName.set(cname, new Set(nets)); }
      } catch (e) { failedClasses.push({ name: cname, error: msgOf(e) }); }
    } else {
      const missing = nets.filter((n) => !curSet.has(n));
      if (!missing.length) { skippedClasses.push({ name: cname, count: curSet.size }); continue; }
      if (dryRun) { updatedClasses.push({ name: cname, added: missing, dryRun: true }); continue; }
      if (typeof eda.pcb_Drc.addNetToNetClass !== 'function') { failedClasses.push({ name: cname, reason: 'addNetToNetClass-unavailable' }); continue; }
      try {
        const r = await eda.pcb_Drc.addNetToNetClass(cname, missing);
        if (r === false) failedClasses.push({ name: cname, added: missing, reason: 'returned-false' });
        else { updatedClasses.push({ name: cname, added: missing }); missing.forEach((n) => curSet.add(n)); }
      } catch (e) { failedClasses.push({ name: cname, added: missing, error: msgOf(e) }); }
    }
  }

  // 可选等长网络组（显式 A.equalLengthGroups: [{name, nets:[]}]）
  const createdGroups = [], updatedGroups = [], skippedGroups = [], failedGroups = [];
  if (Array.isArray(A.equalLengthGroups) && A.equalLengthGroups.length) {
    const existingGroups = normalizeList(await (eda.pcb_Drc.getAllEqualLengthNetGroups ? eda.pcb_Drc.getAllEqualLengthNetGroups().catch(() => []) : []));
    const grpByName = new Map(existingGroups.map((g) => [String(g.name || ''), new Set(Array.isArray(g.nets) ? g.nets : [])]));
    for (const g of A.equalLengthGroups) {
      if (!g || !g.name || !Array.isArray(g.nets)) continue;
      const valid = Array.from(new Set(g.nets.filter((n) => netSet.has(n))));
      if (valid.length < 2) { skippedGroups.push({ name: g.name, reason: 'less-than-2-valid-nets' }); continue; }
      const cur = grpByName.get(g.name);
      if (!cur) {
        if (dryRun) { createdGroups.push({ name: g.name, nets: valid, dryRun: true }); continue; }
        if (typeof eda.pcb_Drc.createEqualLengthNetGroup !== 'function') { failedGroups.push({ name: g.name, reason: 'api-unavailable' }); continue; }
        try {
          const r = await eda.pcb_Drc.createEqualLengthNetGroup(g.name, valid, null);
          if (r === false) failedGroups.push({ name: g.name, reason: 'returned-false' });
          else createdGroups.push({ name: g.name, nets: valid });
        } catch (e) { failedGroups.push({ name: g.name, error: msgOf(e) }); }
      } else {
        const missing = valid.filter((n) => !cur.has(n));
        if (!missing.length) { skippedGroups.push({ name: g.name, count: cur.size }); continue; }
        if (dryRun) { updatedGroups.push({ name: g.name, added: missing, dryRun: true }); continue; }
        try {
          const r = await eda.pcb_Drc.addNetToEqualLengthNetGroup(g.name, missing);
          if (r === false) failedGroups.push({ name: g.name, added: missing, reason: 'returned-false' });
          else updatedGroups.push({ name: g.name, added: missing });
        } catch (e) { failedGroups.push({ name: g.name, added: missing, error: msgOf(e) }); }
      }
    }
  }

  let ruleConfigSnapshot = null;
  if (A.includeRuleConfig === true && typeof eda.pcb_Drc.getCurrentRuleConfiguration === 'function') {
    try { ruleConfigSnapshot = await eda.pcb_Drc.getCurrentRuleConfiguration(); } catch (e) { W.push('getCurrentRuleConfiguration: ' + msgOf(e)); }
  }
  const changed = createdClasses.length + updatedClasses.length + createdGroups.length + updatedGroups.length;
  let saved = null;
  if (!dryRun && changed > 0 && A.save !== false) {
    try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
  }
  return ok(await snapshot(), {
    pcb: { board: board.name, uuid: pcbUuid }, dryRun, saved,
    netClasses: { created: createdClasses, updated: updatedClasses, skipped: skippedClasses, failed: failedClasses },
    equalLengthGroups: { created: createdGroups, updated: updatedGroups, skipped: skippedGroups, failed: failedGroups },
    ruleConfigSnapshot,
    netClassOverrides: allNets.map((net) => {
      const info = classifyNetDetailed(net, A.netClass, A.profile && A.profile.netClass);
      return info.classOverride ? { net, class: info.class, classSource: info.classSource, classOverride: info.classOverride } : null;
    }).filter(Boolean),
  }, 'DRC 规则同步完成：新建网络类 ' + createdClasses.length + '，追加 ' + updatedClasses.length + '，等长组新建 ' + createdGroups.length);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
