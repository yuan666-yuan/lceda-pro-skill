// lceda-pro skill / sync_to_pcb.js
// 官方 API：eda.dmt_EditorControl.openDocument/waitForDocumentReady/activateDocument；
//           eda.pcb_Document.importChanges / save；eda.pcb_PrimitiveComponent.getAll；eda.pcb_Net.getAllNetsName
// 关键：无头同步必须 importChanges(schematicUuid|undefined, true)；返回 false = 未成功。
const TOOL = 'sync_to_pcb';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });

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
  if (/没有相关订阅|扩展 API 不可用|extensionApi/i.test(m)) {
    return '；提示：PCB 编辑器模块未加载。在线模式且 pro.lceda.cn 不可达时必然出现；请把客户端切到离线/半离线模式并重启。';
  }
  return '';
}
async function openAndActivate(uuid, label) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开' + label + '失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  // 不调用 waitForDocumentReady：PCB 编辑器模块异常时它会永久挂起，改为直接激活 + 让后续 API 自己报错
  const act = await eda.dmt_EditorControl.activateDocument(tab);
  if (!act) throw Object.assign(new Error('激活' + label + '失败（activateDocument 返回 false）'), { code: 'OPEN_DOC_FAILED' });
  await sleep(500);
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

try {
  const p = await waitProject(30000);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board（先 create_project）', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  let pcbUuid = board.pcb && board.pcb.uuid;
  if (A.pcb) {
    const pcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || [];
    const hit = pcbs.find((x) => x.name === A.pcb || x.uuid === A.pcb);
    if (!hit) return fail('NO_PCB', '找不到 PCB: ' + A.pcb, await snapshot());
    pcbUuid = hit.uuid;
  }
  if (!pcbUuid) return fail('NO_PCB', 'Board ' + board.name + ' 没有关联 PCB', await snapshot());
  const schematicUuid = board.schematic && board.schematic.uuid;

  const tabId = await openAndActivate(pcbUuid, 'PCB');
  const force = A.force !== false;

  let imported = false;
  try {
    imported = await eda.pcb_Document.importChanges(schematicUuid, force);
  } catch (e) {
    return fail('CANVAS_API_UNAVAILABLE', 'importChanges 调用失败：' + msgOf(e) + canvasHint(e), await snapshot(), { pcbUuid, force });
  }
  if (imported !== true) {
    return fail('IMPORT_FAILED', 'importChanges 返回 ' + String(imported) + '：没有完成导入。若 force=true 仍失败，常见原因是 PCB 文档未激活/原理图无变更/云端工程限制', await snapshot(), { pcbUuid, force });
  }

  let saved = null;
  if (A.save !== false) {
    try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 异常：' + msgOf(e)); }
    if (saved === false) W.push('pcb_Document.save 返回 false：落盘可能未完成，敏感流程请回读文件核验');
  }

  let components = null;
  let designators = null;
  let nets = null;
  if (A.verify !== false) {
    try {
      const comps = await eda.pcb_PrimitiveComponent.getAll();
      components = Array.isArray(comps) ? comps.length : null;
      designators = (comps || []).slice(0, 100).map((c) => { try { return c.getState_Designator(); } catch (e) { return null; } }).filter(Boolean);
    } catch (e) { W.push('回读 PCB 器件失败：' + msgOf(e)); }
    try { nets = await eda.pcb_Net.getAllNetsName(); } catch (e) { W.push('回读 PCB 网络失败：' + msgOf(e)); }
  }

  return ok(await snapshot(), {
    pcb: { uuid: pcbUuid, name: A.pcb || null },
    schematicUuid,
    force,
    imported,
    saved,
    components,
    designators,
    netCount: Array.isArray(nets) ? nets.length : null,
    nets: Array.isArray(nets) ? nets.slice(0, 100) : null,
    openedTab: tabId,
  }, '原理图变更已导入 PCB' + (components != null ? '（PCB 器件数：' + components + '）' : ''));
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
