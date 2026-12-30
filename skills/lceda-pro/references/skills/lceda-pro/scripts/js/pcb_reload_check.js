// lceda-pro skill / pcb_reload_check.js (v5.9.4)
// 专用于大改线/水滴圆弧布线/大量打孔后的“保存 → 关闭标签 → 重开 → 计数与飞线前后比对”幂等验证，
// 防止 LCEDA Pro 内存连通延迟、幽灵飞线或圆弧重开拆断导致静默回归。不修改任何板面图元。
const TOOL = 'pcb_reload_check';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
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

async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
function canvasHint(e) {
  const m = msgOf(e);
  return /没有相关订阅|扩展 API 不可用|extensionApi/i.test(m)
    ? '；提示：PCB 编辑器未加载（在线模式 + 网络不可达时常见），请切离线/半离线模式。'
    : '';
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
async function safeCount(ns) {
  if (!ns || typeof ns.getAll !== 'function') return null;
  try {
    const list = await ns.getAll();
    return Array.isArray(list) ? list.length : null;
  } catch (e) { return null; }
}
async function readRatlineStats() {
  const out = { raw: 0, real: 0, ghosts: 0, nets: [] };
  if (!eda.pcb_Document || typeof eda.pcb_Document.getRatlines !== 'function') return out;
  const r = await eda.pcb_Document.getRatlines({ maxItems: 5000 });
  const items = (r && Array.isArray(r.items)) ? r.items : (Array.isArray(r) ? r : []);
  out.raw = items.length;
  const realNets = new Set();
  for (const it of items) {
    const len = typeof it.length === 'number' && isFinite(it.length) ? it.length
      : (it.start && it.end && isFinite(it.start.x) && isFinite(it.end.x) ? Math.hypot(it.end.x - it.start.x, it.end.y - it.start.y) : null);
    if (len !== null && len <= 0.01) {
      out.ghosts += 1;
    } else {
      out.real += 1;
      if (it.net) realNets.add(String(it.net));
    }
  }
  out.nets = Array.from(realNets).slice(0, 30);
  return out;
}
async function captureBoardStats() {
  const [lines, arcs, vias, pours, fills, components, rats] = await Promise.all([
    safeCount(eda.pcb_PrimitiveLine),
    safeCount(eda.pcb_PrimitiveArc),
    safeCount(eda.pcb_PrimitiveVia),
    safeCount(eda.pcb_PrimitivePour),
    safeCount(eda.pcb_PrimitiveFill),
    safeCount(eda.pcb_PrimitiveComponent),
    readRatlineStats(),
  ]);
  let nets = null;
  try {
    if (eda.pcb_Net && typeof eda.pcb_Net.getAllNetsName === 'function') {
      const n = await eda.pcb_Net.getAllNetsName();
      if (Array.isArray(n)) nets = n.length;
    }
  } catch (e) { /* ignore */ }
  return { lines, arcs, vias, pours, fills, components, nets, ratlines: rats };
}
const diffNum = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : null);

try {
  const p = await waitProject(30000);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board ' + board.name + ' 没有关联 PCB', await snapshot());

  const tab1 = await eda.dmt_EditorControl.openDocument(pcbUuid);
  if (!tab1) return fail('OPEN_DOC_FAILED', '打开 PCB 失败（openDocument 返回 undefined）', await snapshot(), { pcbUuid });
  await eda.dmt_EditorControl.activateDocument(tab1);
  await sleep(400);

  const before = await captureBoardStats();

  // v6.0 僵尸命令组前置拦截：在 closeDocument() 前探活，避免未提交命令组在关标签时触发整板静默回滚！
  if (cmdGuard && typeof cmdGuard.detectOpenCommandGroup === 'function' && A.skipCommandGroupProbe !== true) {
    const probe = await cmdGuard.detectOpenCommandGroup(eda, { recoverCommandGroup: A.recoverCommandGroup });
    if (probe && probe.conflict) {
      return fail(probe.code || 'COMMAND_GROUP_CONFLICT', probe.message, await snapshot(), {
        pcb: { board: board.name, uuid: pcbUuid, name: board.pcb && board.pcb.name },
        leakedGroupId: probe.leakedGroupId || null,
        before, closed: false, saved: false, passed: false,
      });
    }
    if (probe && probe.recovered) W.push('重开前已按 recoverCommandGroup 恢复僵尸命令组 ' + probe.recovered.groupId);
  }

  let saved = null;
  if (A.saveBeforeClose !== false && eda.pcb_Document && typeof eda.pcb_Document.save === 'function') {
    try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('关闭前保存失败：' + msgOf(e)); }
  }

  let closed = false;
  if (eda.dmt_EditorControl && typeof eda.dmt_EditorControl.closeDocument === 'function') {
    try {
      const c = await eda.dmt_EditorControl.closeDocument(tab1);
      closed = c !== false;
      await sleep(350);
    } catch (e) {
      W.push('closeDocument 失败（无法完成真关闭重开，结果降级提示）：' + msgOf(e));
    }
  } else {
    W.push('当前客户端不支持 closeDocument，仅重新激活文档回读');
  }

  const tab2 = await eda.dmt_EditorControl.openDocument(pcbUuid);
  if (!tab2) return fail('OPEN_DOC_FAILED', '重开 PCB 失败（openDocument 返回 undefined）', await snapshot(), { pcbUuid, before, saved, closed });
  await eda.dmt_EditorControl.activateDocument(tab2);
  const waitMs = Math.max(200, Math.min(5000, Math.round(num(A.waitAfterReopenMs, 800))));
  await sleep(waitMs);

  const after = await captureBoardStats();
  const diff = {
    lines: diffNum(after.lines, before.lines),
    arcs: diffNum(after.arcs, before.arcs),
    vias: diffNum(after.vias, before.vias),
    pours: diffNum(after.pours, before.pours),
    fills: diffNum(after.fills, before.fills),
    components: diffNum(after.components, before.components),
    nets: diffNum(after.nets, before.nets),
    realRatlines: after.ratlines.real - before.ratlines.real,
    ghostRatlines: after.ratlines.ghosts - before.ratlines.ghosts,
  };

  const reasons = [];
  if (after.ratlines.real > before.ratlines.real) reasons.push('重开后真实飞线增加：' + before.ratlines.real + ' -> ' + after.ratlines.real + (after.ratlines.nets.length ? ' (' + after.ratlines.nets.slice(0, 8).join(',') + ')' : ''));
  if (diff.arcs !== null && diff.arcs < 0) reasons.push('重开后圆弧减少：' + before.arcs + ' -> ' + after.arcs + '（可能触发圆弧中段拆断）');
  if (diff.lines !== null && diff.lines < 0) reasons.push('重开后走线段减少：' + before.lines + ' -> ' + after.lines);
  if (diff.vias !== null && diff.vias < 0) reasons.push('重开后过孔减少：' + before.vias + ' -> ' + after.vias);
  if (diff.pours !== null && diff.pours < 0) reasons.push('重开后铺铜减少：' + before.pours + ' -> ' + after.pours);
  if (diff.components !== null && diff.components < 0) reasons.push('重开后器件减少：' + before.components + ' -> ' + after.components);

  let drc = { requested: A.runDrc === true, executed: false, pass: null };
  if (A.runDrc === true && eda.pcb_Drc && typeof eda.pcb_Drc.check === 'function') {
    try {
      const strict = A.strict !== false;
      const pass = await eda.pcb_Drc.check(strict, false);
      drc = { requested: true, executed: true, strict, pass: pass === true };
      if (pass !== true) reasons.push('重开后官方 DRC 未通过（strict=' + strict + '）');
    } catch (e) {
      W.push('重开后官方 DRC 执行失败：' + msgOf(e));
    }
  }

  const passed = reasons.length === 0;
  const payload = {
    pcb: { board: board.name, uuid: pcbUuid, name: board.pcb && board.pcb.name },
    saved, closed, passed, before, after, diff, reasons, drc,
  };
  if (!passed) {
    return fail('RELOAD_LOSS_DETECTED', '保存重开幂等复核未通过：' + reasons.join('；'), await snapshot(), payload);
  }
  return ok(await snapshot(), payload, '保存重开幂等复核通过（closed=' + closed + '，lines=' + after.lines + '，arcs=' + after.arcs + '，vias=' + after.vias + '，realRatlines=' + after.ratlines.real + '）');
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
