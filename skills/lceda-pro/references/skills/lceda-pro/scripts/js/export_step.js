// lceda-pro skill / export_step.js
// 官方 API：eda.pcb_ManufactureData.get3DFile(fileName, 'step', ['Component Model'], 'Outfit', autoGenerateModels)
const TOOL = 'export_step';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data, warnings: W, elapsedMs: now() - T0 });
const normalizeDir = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
let errorData = null;

async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function waitProject(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const p = await eda.dmt_Project.getCurrentProjectInfo();
      const boards = await eda.dmt_Board.getAllBoardsInfo();
      if (p && Array.isArray(boards) && boards.length) return p;
    } catch (e) { /* 工程加载中 */ }
    await sleep(700);
  }
  try { return await eda.dmt_Project.getCurrentProjectInfo(); } catch (e) { return null; }
}
async function ensureOpen(uuid) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab || (await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw new Error('打开/激活 PCB 失败');
  await sleep(500);
}

try {
  if (!A.outputDir || typeof A.outputDir !== 'string') return fail('INVALID_ARGS', '缺少必填参数 outputDir（绝对输出目录）', null);
  const autoGenerateModels = A.autoGenerateModels !== false;
  const manualExportPath = 'PCB 编辑器：文件 > 导出 > 3D 模型（STEP），选择装配体与元件模型并保存';
  errorData = {
    status: 'UNMEASURED', savedPath: null, exists: null, autoGenerateModels,
    automaticModelGeneration: autoGenerateModels,
    file: { name: null, size: null }, verification: { attempted: false, exists: null, size: null, passed: false }, manualExportPath,
  };
  if (!eda.pcb_ManufactureData || typeof eda.pcb_ManufactureData.get3DFile !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端不支持 eda.pcb_ManufactureData.get3DFile', await snapshot(), errorData);
  }
  const dir = normalizeDir(A.outputDir);
  if (A.allowDotDir !== true && /(?:^|\/)\.[^\/]+/.test(dir)) {
    return fail('EXPORT_DOT_DIR_FORBIDDEN', 'LCEDA Pro 拒绝写入包含隐藏点目录（如 .gemini）的路径：' + dir + '；请改用普通目录（如 C:/Users/.../Documents/...）', null, { outputDir: dir });
  }
  const p = await waitProject(30000);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程', await snapshot(), errorData);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot(), errorData);
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot(), errorData); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot(), errorData);

  let dirReady = false;
  try {
    dirReady = (await eda.sys_FileSystem.existsPathInFileSystem(dir)) === true;
    if (!dirReady) dirReady = (await eda.sys_FileSystem.createDirectoryInFileSystem(dir)) === true;
  } catch (e) { W.push('检查/创建输出目录失败：' + msgOf(e)); }
  errorData.dirReady = dirReady;
  if (!dirReady) return fail('OUTPUT_DIR_UNAVAILABLE', '输出目录不存在且创建失败：' + dir, await snapshot(), errorData);

  await ensureOpen(pcbUuid);
  const fileName = String(A.fileName || 'Board');
  let step = null;
  try { step = await eda.pcb_ManufactureData.get3DFile(fileName, 'step', ['Component Model'], 'Outfit', autoGenerateModels); }
  catch (e) { return fail('EXPORT_FAILED', 'STEP 导出失败：' + msgOf(e), await snapshot(), errorData); }
  if (!step) return fail('EXPORT_FAILED', 'get3DFile 返回空，未生成 STEP', await snapshot(), errorData);

  let outName = String(step.name || (fileName + '.step')).replace(/^.*[\\/]/, '');
  if (!/\.step$/i.test(outName)) outName += '.step';
  const fullPath = dir + '/' + outName;
  errorData.savedPath = fullPath;
  errorData.file = { name: outName, size: typeof step.size === 'number' ? step.size : null };
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(fullPath, step);
  if (saved !== true) return fail('SAVE_FAILED', 'saveFileToFileSystem 返回 false', await snapshot(), errorData);
  let exists = null;
  try { exists = (await eda.sys_FileSystem.existsPathInFileSystem(fullPath)) === true; }
  catch (e) { W.push('存在性校验失败：' + msgOf(e)); }
  const size = typeof step.size === 'number' && Number.isFinite(step.size) ? step.size : null;
  errorData.exists = exists;
  errorData.file.size = size;
  errorData.verification = { attempted: true, exists, size, passed: exists === true && size != null && size > 0 };
  if (!errorData.verification.passed) return fail('EXPORT_FAILED', 'STEP 落盘校验未通过：要求 exists=true 且 size>0', await snapshot(), errorData);

  return ok(await snapshot(), {
    status: 'EXPORTED', savedPath: fullPath, exists, autoGenerateModels,
    automaticModelGeneration: autoGenerateModels,
    file: { name: outName, size }, verification: errorData.verification, dirReady,
  }, 'STEP 已导出并校验：' + fullPath);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot(), errorData);
}
