// lceda-pro skill / export_board_image.js (v6.0.0)
// 官方 API：eda.dmt_EditorControl.openDocument / activateDocument / zoomToAllPrimitives / getCurrentRenderedAreaImage
//           eda.dmt_Schematic.getAllSchematicPagesInfo（当 target === 'schematic' 时定位指定原理图页）
//           eda.sys_FileSystem.existsPathInFileSystem / createDirectoryInFileSystem / saveFileToFileSystem
// 只读导出当前 PCB 或原理图指定页渲染视图 PNG 截图（自动缩放到全部图元，不修改任何图元）；保存需要「外部交互/文件导出」权限。
const TOOL = 'export_board_image';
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
const normalizeDir = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');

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
async function openAndActivate(uuid) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开 PCB 失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  const act = await eda.dmt_EditorControl.activateDocument(tab);
  if (!act) throw Object.assign(new Error('激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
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
  if (!A.outputDir || typeof A.outputDir !== 'string') return fail('INVALID_ARGS', '缺少必填参数 outputDir（绝对输出目录）', null);
  const dir = normalizeDir(A.outputDir);
  if (A.allowDotDir !== true && /(?:^|\/)\.[^\/]+/.test(dir)) {
    return fail('EXPORT_DOT_DIR_FORBIDDEN', 'LCEDA Pro 拒绝写入包含隐藏点目录（如 .gemini）的路径：' + dir + '；请改用普通目录（如 C:/Users/.../Documents/...）', null, { outputDir: dir });
  }
  const p = await waitProject(30000);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const target = String(A.target || 'pcb').toLowerCase() === 'schematic' ? 'schematic' : 'pcb';
  let docUuid = null;
  let docLabel = null;
  if (target === 'schematic') {
    const schUuid = board.schematic && board.schematic.uuid;
    if (!schUuid) return fail('NO_SCHEMATIC', 'Board ' + board.name + ' 没有关联原理图', await snapshot());
    let pages = (board.schematic && Array.isArray(board.schematic.page) ? board.schematic.page : null);
    if ((!pages || !pages.length) && eda.dmt_Schematic && typeof eda.dmt_Schematic.getAllSchematicPagesInfo === 'function') {
      pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo(schUuid).catch(() => [])) || [];
    }
    if (!pages || !pages.length) return fail('NO_SCHEMATIC_PAGE', '找不到原理图图页', await snapshot(), { schUuid });
    let pickedPage = pages[0];
    if (A.page != null) {
      if (typeof A.page === 'number') {
        if (A.page >= 1 && A.page <= pages.length) pickedPage = pages[A.page - 1];
        else if (A.page === 0 && pages[0]) pickedPage = pages[0];
        else return fail('NO_SCHEMATIC_PAGE', '找不到原理图图页：' + A.page, await snapshot(), { availablePages: pages.map((pg) => pg.name) });
      } else {
        const key = String(A.page);
        pickedPage = pages.find((pg) => pg.name === key || pg.uuid === key) || null;
        if (!pickedPage) return fail('NO_SCHEMATIC_PAGE', '找不到原理图图页：' + key, await snapshot(), { availablePages: pages.map((pg) => pg.name) });
      }
    }
    docUuid = pickedPage.uuid;
    docLabel = pickedPage.name || 'SCH';
  } else {
    docUuid = board.pcb && board.pcb.uuid;
    if (!docUuid) return fail('NO_PCB', 'Board ' + board.name + ' 没有关联 PCB', await snapshot());
    docLabel = (board.pcb && board.pcb.name) || 'PCB';
  }
  const pcbUuid = board.pcb && board.pcb.uuid;

  if (!eda.dmt_EditorControl || typeof eda.dmt_EditorControl.getCurrentRenderedAreaImage !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端不支持 eda.dmt_EditorControl.getCurrentRenderedAreaImage', await snapshot(), { target, docUuid, pcbUuid });
  }

  let dirReady = false;
  try {
    dirReady = await eda.sys_FileSystem.existsPathInFileSystem(dir);
    if (!dirReady) {
      const made = await eda.sys_FileSystem.createDirectoryInFileSystem(dir);
      dirReady = made === true;
      if (!dirReady) W.push('createDirectoryInFileSystem 返回 false，继续尝试导出');
    }
  } catch (e) {
    W.push('检查/创建输出目录失败（可能需要外部交互权限）：' + msgOf(e) + '；将直接尝试导出');
  }

  await openAndActivate(docUuid);
  let zoomed = false;
  if (A.zoom !== false) {
    const zoomFn = typeof eda.dmt_EditorControl.zoomToAllPrimitives === 'function'
      ? 'zoomToAllPrimitives'
      : (target === 'pcb' && typeof eda.dmt_EditorControl.zoomToBoardOutline === 'function' ? 'zoomToBoardOutline' : null);
    if (zoomFn) {
      try {
        await eda.dmt_EditorControl[zoomFn]();
        zoomed = true;
        const waitMs = Math.max(100, Math.min(3000, Math.round(num(A.waitMs, 400))));
        await sleep(waitMs);
      } catch (e) {
        W.push(zoomFn + ' 失败，继续按当前视野截图：' + msgOf(e));
      }
    }
  }

  const img = await eda.dmt_EditorControl.getCurrentRenderedAreaImage();
  if (!img) {
    return fail('EXPORT_FAILED', 'getCurrentRenderedAreaImage 返回空（画布未渲染或处于无头模式）' + canvasHint({ message: '画布' }), await snapshot(), { target, docUuid, pcbUuid, zoomed });
  }

  const reqName = String(A.fileName || ((target === 'schematic' ? 'sch_' : 'board_') + docLabel)).replace(/[\\/:*?"<>|]/g, '_');
  let outName = reqName.replace(/^.*[\\/]/, '');
  if (!/\.(png|jpg|jpeg|webp)$/i.test(outName)) outName += '.png';
  const fullPath = dir + '/' + outName;
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(fullPath, img);
  if (saved !== true) {
    const dotHint = /\/\./.test(fullPath) ? '（提示：LCEDA 客户端会拒绝写入包含 .xxx 隐藏目录的路径，请改用普通目录）' : '';
    return fail('SAVE_FAILED', 'saveFileToFileSystem 返回 false：父目录不可写、未开启外部交互权限，或被客户端拒绝' + dotHint, await snapshot(), { fullPath, fileName: outName, size: img.size });
  }

  let exists = null;
  try { exists = await eda.sys_FileSystem.existsPathInFileSystem(fullPath); } catch (e) { W.push('存在性校验失败：' + msgOf(e)); }
  const size = typeof img.size === 'number' ? img.size : null;
  if (exists === false || (size !== null && size <= 0)) {
    return fail('SAVE_FAILED', (target === 'schematic' ? '原理图' : 'PCB') + '渲染图落盘校验未通过（exists=' + exists + ', size=' + size + '）', await snapshot(), { target, fullPath, file: { name: outName, size }, exists, dirReady, zoomed });
  }

  return ok(await snapshot(), { target, doc: { uuid: docUuid, name: docLabel }, pcb: target === 'pcb' ? { uuid: pcbUuid, name: docLabel } : null, zoomed, file: { name: outName, size }, savedPath: fullPath, exists, dirReady }, (target === 'schematic' ? '原理图' : 'PCB') + '渲染图已导出：' + fullPath);
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
