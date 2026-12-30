// lceda-pro skill / export_pnp.js (v3.0)
// 导出嘉立创 SMT 贴片坐标文件（Pick and Place / CPL），与 export_gerber / export_bom 组成完整生产三件套。
// 官方 API：eda.pcb_ManufactureData.getPickAndPlaceFile(fileName?, fileType?:'xlsx'|'csv', unit?:'mm'|'mil')
//          eda.sys_FileSystem.saveFileToFileSystem / existsPathInFileSystem / createDirectoryInFileSystem
const TOOL = 'export_pnp';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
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
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function ensureOpen(uuid) {
  try {
    const tab = await eda.dmt_EditorControl.openDocument(uuid);
    if (!tab) return false;
    const activated = (await eda.dmt_EditorControl.activateDocument(tab)) === true;
    await sleep(500);
    return activated;
  } catch (e) {
    W.push('打开/激活 PCB 失败：' + msgOf(e));
    return false;
  }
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
  if (!eda.pcb_ManufactureData || typeof eda.pcb_ManufactureData.getPickAndPlaceFile !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端不支持 eda.pcb_ManufactureData.getPickAndPlaceFile', await snapshot());
  }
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
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB，无法导出贴片坐标文件', await snapshot());

  const fileType = A.fileType === 'xlsx' ? 'xlsx' : 'csv';
  const unit = A.unit === 'mil' ? 'mil' : 'mm';
  const fileName = String(A.fileName || 'PickAndPlace');

  let dirReady = false;
  try {
    dirReady = await eda.sys_FileSystem.existsPathInFileSystem(dir);
    if (!dirReady) dirReady = (await eda.sys_FileSystem.createDirectoryInFileSystem(dir)) === true;
  } catch (e) {
    W.push('检查/创建输出目录失败（可能需要外部交互权限）：' + msgOf(e));
  }

  await ensureOpen(pcbUuid);
  let pnp = null, lastErr = null;
  try {
    pnp = await eda.pcb_ManufactureData.getPickAndPlaceFile(fileName, fileType, unit);
  } catch (e) {
    lastErr = e;
    if (/DOCUMENT_NOT_ACTIVE|没有相关订阅|未激活|not active/i.test(msgOf(e))) {
      W.push('贴片坐标导出要求 PCB 激活，重新激活后重试');
      if (await ensureOpen(pcbUuid)) {
        try { pnp = await eda.pcb_ManufactureData.getPickAndPlaceFile(fileName, fileType, unit); } catch (e2) { lastErr = e2; }
      }
    }
  }
  if (!pnp) return fail('EXPORT_FAILED', '贴片坐标（CPL）导出失败：' + (lastErr ? msgOf(lastErr) : '返回空'), await snapshot(), { fileType, unit });

  let outName = (pnp.name || (fileName + '.' + fileType)).replace(/^.*[\\/]/, '');
  if (!new RegExp('\\.' + fileType + '$', 'i').test(outName)) outName += '.' + fileType;
  const fullPath = dir + '/' + outName;
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(fullPath, pnp);
  if (saved !== true) return fail('SAVE_FAILED', 'saveFileToFileSystem 返回 false：父目录不可写/未开启外部交互权限', await snapshot(), { fullPath });
  let exists = null;
  try { exists = await eda.sys_FileSystem.existsPathInFileSystem(fullPath); } catch (e) { W.push('存在性校验失败：' + msgOf(e)); }
  if (exists === false) W.push('落盘后存在性校验为 false：请人工确认 ' + fullPath);

  return ok(await snapshot(), {
    pcb: { board: board.name, uuid: pcbUuid },
    fileType, unit, file: { name: outName, size: pnp.size }, savedPath: fullPath, exists, dirReady,
  }, '贴片坐标（CPL）已导出：' + fullPath);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
