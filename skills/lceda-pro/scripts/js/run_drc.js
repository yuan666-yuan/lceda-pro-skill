// lceda-pro skill / run_drc.js
// 官方 API：eda.sch_Drc.check(strict,false,true)（返回 ISCH_DrcError[]）；
//           eda.pcb_Drc.checkDetailed({includeGroups:true})（返回 IPCB_DrcResult）；
//           eda.pcb_Drc.getDrcResult()（读取最近一次结果）；文档激活前置同 sync_to_pcb。
const TOOL = 'run_drc';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });
const MAX = Math.min(200, Math.max(1, parseInt(A.maxItems || 50, 10) || 50));

async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
function canvasHint(e) {
  const m = msgOf(e);
  return /没有相关订阅|扩展 API 不可用|extensionApi/i.test(m)
    ? '；提示：目标编辑器模块未加载（在线模式 + 网络不可达时常见），请切离线/半离线模式后重试。'
    : '';
}
async function openAndActivate(uuid, label) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开' + label + '失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  const act = await eda.dmt_EditorControl.activateDocument(tab);
  if (!act) throw Object.assign(new Error('激活' + label + '失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(800);
  return tab;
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
function summarizeSch(items) {
  const arr = Array.isArray(items) ? items : [];
  const by = { fatalError: 0, error: 0, warn: 0 };
  for (const x of arr) { const t = x && x.type; if (t in by) by[t] += 1; }
  return {
    total: arr.length,
    pass: arr.length === 0,
    counts: by,
    items: arr.slice(0, MAX).map((x) => ({
      type: x && x.type,
      rule: x && x.rule,
      net: x && x.net,
      primitives: x && Array.isArray(x.primitives) ? x.primitives.slice(0, 5) : undefined,
    })),
    truncated: arr.length > MAX,
  };
}
function summarizePcb(result) {
  if (!result) return null;
  const total = typeof result.totalCount === 'number' ? result.totalCount : (result.violations || []).length;
  return {
    state: result.state,
    total,
    failedItems: result.failedItems,
    pass: result.state === 'passed' && total === 0,
    complete: result.state !== 'incomplete',
    groups: result.groups || null,
    items: (result.violations || []).slice(0, MAX).map((v) => ({
      ruleName: v.ruleName, errorType: v.errorType, layerIds: v.layerIds,
      position: v.position, obj1: v.obj1, obj1Type: v.obj1Type, obj2: v.obj2, obj2Type: v.obj2Type,
      explanation: v.explanation, minDistance: v.minDistance, clearance: v.clearance,
    })),
    truncated: (result.violations || []).length > MAX,
  };
}

try {
  const p = await waitProject(30000);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo()) || [];
  const candidates = board.schematic ? pages.filter((x) => x.parentSchematicUuid === board.schematic.uuid) : [];
  const pcbUuid = board.pcb && board.pcb.uuid;
  const target = A.target || 'both';
  if ((target === 'schematic' || target === 'both') && !candidates.length) return fail('NO_SCHEMATIC', 'Board 没有原理图图页，无法跑原理图 DRC', await snapshot());
  if ((target === 'pcb' || target === 'both') && !pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB，无法跑 PCB DRC', await snapshot());
  const strict = A.strict !== false;

  const out = { strict, target, schematic: null, pcb: null };
  let fatal = false;

  if (target === 'schematic' || target === 'both') {
    try {
      await openAndActivate(candidates[0].uuid, '原理图图页');
      try { await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 }); } catch (e) { W.push('waitForAllDocsConsistent 未完成：' + msgOf(e)); }
      const errs = await eda.sch_Drc.check(strict, false, true);
      out.schematic = summarizeSch(errs);
      out.schematic.page = candidates[0].name;
    } catch (e) {
      out.schematic = { error: msgOf(e), code: codeOf(e) };
      fatal = true;
      W.push('原理图 DRC 失败：' + msgOf(e) + canvasHint(e));
    }
  }

  if (target === 'pcb' || target === 'both') {
    try {
      await openAndActivate(pcbUuid, 'PCB');
      let result = null;
      try {
        result = await eda.pcb_Drc.checkDetailed({ includeGroups: true });
      } catch (e) {
        if (codeOf(e) === 'INCOMPLETE_RESULT' || /INCOMPLETE_RESULT/.test(msgOf(e))) {
          W.push('checkDetailed 返回 INCOMPLETE_RESULT：部分规则检查失败，结果不完整');
          try { result = await eda.pcb_Drc.getDrcResult(); } catch (e2) { W.push('getDrcResult 也失败：' + msgOf(e2)); }
        } else throw e;
      }
      out.pcb = summarizePcb(result);
    } catch (e) {
      out.pcb = { error: msgOf(e), code: codeOf(e) };
      fatal = true;
      W.push('PCB DRC 失败：' + msgOf(e) + canvasHint(e));
    }
  }

  const project = await snapshot();
  if (fatal) return fail('CANVAS_API_UNAVAILABLE', '至少一个目标的 DRC 未能执行（详见 data 中各目标 error）', project, out);
  const schPass = out.schematic ? out.schematic.pass : null;
  const pcbPass = out.pcb ? out.pcb.pass : null;
  return ok(project, out, 'DRC 完成：原理图 ' + (schPass == null ? '-' : schPass ? '通过' : '不通过') + '，PCB ' + (pcbPass == null ? '-' : pcbPass ? '通过' : '不通过'));
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
