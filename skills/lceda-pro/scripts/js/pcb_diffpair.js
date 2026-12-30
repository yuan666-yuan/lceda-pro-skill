// lceda-pro skill / pcb_diffpair.js
// 按 profile.netPatterns.diffPairs（或显式 pairs）在 PCB DRC 中创建差分对定义。
// 只创建缺失的差分对；已有同网络对的跳过；同名不同网络的记为冲突，不覆盖。
// 官方 API（beta）：eda.pcb_Drc.getAllDifferentialPairs、createDifferentialPair(name, positiveNet, negativeNet)、
//                   eda.pcb_Net.getAllNetsName、eda.pcb_Document.save。
const TOOL = 'pcb_diffpair';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });
const DEFAULTS = { netPatterns: { diffPairs: [['USB_DP', 'USB_DM']], autoDetectDiffPairs: true } };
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
        found.push({ name: 'DP_' + base.replace(/[^A-Za-z0-9_]/g, '_'), p, n: cand, source: 'auto', impedanceHint: impedanceHint(p) });
        break;
      }
    }
  }
  return found;
}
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
const NP = P.netPatterns || {};
const matchers = (list) => (Array.isArray(list) ? list : []).map((p) => (p instanceof RegExp ? p : new RegExp(String(p))));
const matchAny = (list, s) => matchers(list).some((r) => r.test(String(s || '')));
const pairKey = (p, n) => [String(p), String(n)].sort().join('|');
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

try {
  if (!eda.pcb_Drc || typeof eda.pcb_Drc.getAllDifferentialPairs !== 'function' || typeof eda.pcb_Drc.createDifferentialPair !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端没有 pcb_Drc.getAllDifferentialPairs / createDifferentialPair（需要支持差分对定义的 EDA 版本）', await snapshot());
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

  let allNets = [];
  try { allNets = (await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName())) || []; } catch (e) { W.push('读取网络名失败：' + msgOf(e)); }
  const netSet = new Set(allNets.filter(Boolean));
  let existing = [];
  try { existing = normalizePairs(await eda.pcb_Drc.getAllDifferentialPairs()); } catch (e) { W.push('读取已有差分对失败：' + msgOf(e)); }
  const existingByKey = new Map();
  const existingByName = new Map();
  for (const x of existing) {
    if (x.p && x.n) existingByKey.set(pairKey(x.p, x.n), x);
    if (x.name) existingByName.set(x.name, x);
  }

  const requested = [];
  const invalid = [];
  if (Array.isArray(A.pairs)) {
    for (const item of A.pairs) {
      if (!item || typeof item !== 'object') { invalid.push({ item, reason: 'not-an-object' }); continue; }
      const p = String(item.p || item.positiveNet || '');
      const n = String(item.n || item.negativeNet || '');
      const name = String(item.name || (p && n ? p + '_' + n : ''));
      if (!p || !n) { invalid.push({ item, reason: 'missing-net' }); continue; }
      requested.push({ name, p, n, source: 'args' });
    }
  }
  const defs = Array.isArray(NP.diffPairs) ? NP.diffPairs : [];
  if (!Array.isArray(A.pairs) || !A.pairs.length) {
    for (const def of defs) {
      if (!Array.isArray(def) || def.length < 2) { invalid.push({ item: def, reason: 'profile-pair-not-single-patterns' }); continue; }
      const pNets = allNets.filter((x) => matchAny([String(def[0])], x));
      const nNets = allNets.filter((x) => matchAny([String(def[1])], x));
      if (pNets.length !== 1 || nNets.length !== 1) {
        invalid.push({ patterns: def, pCandidates: pNets, nCandidates: nNets, reason: 'not-unique-in-current-nets' });
        continue;
      }
      requested.push({ name: pNets[0] + '_' + nNets[0], p: pNets[0], n: nNets[0], source: 'profile', impedanceHint: impedanceHint(pNets[0]) });
    }
  }
  const autoDetect = A.autoDetect === true || (A.autoDetect !== false && NP.autoDetectDiffPairs !== false && (!Array.isArray(A.pairs) || !A.pairs.length));
  const autoDetected = autoDetect ? autoDiscoverDiffPairs(allNets.filter(Boolean)) : [];
  for (const ap of autoDetected) requested.push(ap);

  const dryRun = A.dryRun === true || A.create === false;
  const created = [], skippedExisting = [], conflicts = [], failed = [];
  const seenRequested = new Set();
  for (const req of requested) {
    const key = pairKey(req.p, req.n);
    if (!netSet.has(req.p) || !netSet.has(req.n)) { invalid.push({ ...req, reason: 'net-not-found' }); continue; }
    if (seenRequested.has(key)) continue;
    seenRequested.add(key);
    if (existingByKey.has(key)) { skippedExisting.push({ ...req, existingName: existingByKey.get(key).name }); continue; }
    const name = req.name || (req.p + '_' + req.n);
    if (existingByName.has(name)) { conflicts.push({ ...req, name, reason: 'pair-name-exists', existing: existingByName.get(name) }); continue; }
    if (dryRun) { skippedExisting.push({ ...req, name, dryRun: true }); continue; }
    try {
      const r = await eda.pcb_Drc.createDifferentialPair(name, req.p, req.n);
      if (r === false) { failed.push({ ...req, name, reason: 'createDifferentialPair-returned-false' }); continue; }
      const rec = { name, p: req.p, n: req.n, source: req.source, impedanceHint: req.impedanceHint || impedanceHint(req.p) };
      created.push(rec);
      existingByKey.set(key, rec);
      existingByName.set(name, rec);
    } catch (e) { failed.push({ ...req, name, error: msgOf(e) }); }
  }

  // v6.0：可选协议级差分等长公差配置（绕开 Pro v4.1.x 系统预设只读锁：克隆并保存为自定义配置再激活）
  const PROTOCOL_TOL_MM = { 'usb-fs': 10, 'can': 10, 'rs485': 10, 'usb-hs': 1.27, 'rgmii': 2.0, 'ethercat': 2.0, 'mii': 5.0 };
  let requestedTolMm = (typeof A.lengthToleranceMm === 'number' && isFinite(A.lengthToleranceMm) && A.lengthToleranceMm > 0) ? A.lengthToleranceMm : null;
  if (requestedTolMm == null && typeof A.protocol === 'string') {
    const pk = A.protocol.trim().toLowerCase();
    if (PROTOCOL_TOL_MM[pk] != null) requestedTolMm = PROTOCOL_TOL_MM[pk];
  }
  let toleranceUpdate = null;
  if (requestedTolMm != null) {
    const customConfigName = String(A.customRuleConfigName || 'Custom_DiffPair_Rules').trim();
    if (dryRun) {
      toleranceUpdate = { requestedMm: requestedTolMm, customConfigName, dryRun: true, applied: false };
    } else if (typeof eda.pcb_Drc.getCurrentRuleConfiguration === 'function' && typeof eda.pcb_Drc.overwriteCurrentRuleConfiguration === 'function') {
      try {
        const cfg = await eda.pcb_Drc.getCurrentRuleConfiguration();
        const cloned = JSON.parse(JSON.stringify(cfg || {}));
        let patchedCount = 0;
        const patchDiffObj = (obj) => {
          if (!obj || typeof obj !== 'object') return;
          for (const k of Object.keys(obj)) {
            const v = obj[k];
            if (/tolerance|maxLengthDiff|lengthDiff/i.test(k) && typeof v === 'number') {
              obj[k] = requestedTolMm;
              patchedCount += 1;
            } else if (v && typeof v === 'object') {
              patchDiffObj(v);
            }
          }
        };
        if (cloned.DifferentialPair || cloned['Differential Pair'] || cloned.HighSpeed) {
          patchDiffObj(cloned.DifferentialPair || cloned['Differential Pair'] || cloned.HighSpeed);
        }
        if (typeof eda.pcb_Drc.saveRuleConfiguration === 'function') {
          await eda.pcb_Drc.saveRuleConfiguration(cloned, customConfigName, true).catch((e) => { W.push('saveRuleConfiguration(' + customConfigName + '): ' + msgOf(e)); });
        }
        const ov = await eda.pcb_Drc.overwriteCurrentRuleConfiguration(cloned);
        toleranceUpdate = { requestedMm: requestedTolMm, customConfigName, patchedFields: patchedCount, applied: ov !== false };
      } catch (e) {
        W.push('更新差分等长公差失败：' + msgOf(e));
        toleranceUpdate = { requestedMm: requestedTolMm, customConfigName, applied: false, error: msgOf(e) };
      }
    } else {
      W.push('当前客户端缺少 getCurrentRuleConfiguration/overwriteCurrentRuleConfiguration，无法自动写入差分等长公差');
      toleranceUpdate = { requestedMm: requestedTolMm, applied: false, reason: 'API_UNAVAILABLE' };
    }
  }

  let saved = null;
  if (!dryRun && (created.length || (toleranceUpdate && toleranceUpdate.applied)) && A.save !== false) {
    try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 失败：' + msgOf(e)); }
  }

  const data = {
    pcb: { board: board.name, uuid: pcbUuid },
    dryRun, created, skippedExisting, conflicts, invalid, failed,
    existingBefore: existing.length, existingAfter: existing.length + created.length,
    toleranceUpdate, saved,
    profileDiffPairs: defs,
    notes: [
      '差分对定义是 PCB 的 DRC 配置，不是走线；用户规则禁用自动布线，成对/等长需 AI 用显式 pcb_route 路线自己画。',
      '已有同网络对的跳过；同名不同网络的记为 conflict 且不覆盖。',
      '只创建、不删除。要删除已有差分对请在 EDA 里操作或单独处理。',
    ],
  };
  return ok(await snapshot(), data, '差分对检查完成：新建 ' + created.length + '，已有 ' + skippedExisting.length + '，冲突 ' + conflicts.length + '，无效/未解析 ' + invalid.length + '，失败 ' + failed.length);
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
