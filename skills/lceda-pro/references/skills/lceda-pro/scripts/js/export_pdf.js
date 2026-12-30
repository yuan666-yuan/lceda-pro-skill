// lceda-pro skill / export_pdf.js
// 官方 API：eda.pcb_ManufactureData.getPdfFile(fileName, outputMethod, contentConfig, watermark, graphPageConfig)
const TOOL = 'export_pdf';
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
  const source = A.source === 'schematic' ? 'schematic' : 'pcb';
  const outputMethod = String(A.outputMethod || 'MULTI_PAGE_PDF');
  const manualExportPath = source === 'schematic'
    ? '原理图编辑器：文件 > 导出 > PDF，选择图页并保存'
    : 'PCB 编辑器：文件 > 导出 > PDF，选择输出方式与图页并保存';
  errorData = {
    status: 'UNMEASURED', source, outputMethod, outputMethodStatus: 'UNMEASURED', savedPath: null, exists: null,
    file: { name: null, size: null }, verification: { attempted: false, exists: null, size: null, passed: false }, manualExportPath,
  };
  // outputMethod 枚举值包内无实机核实依据，标 UNMEASURED；仅作入参白名单，不宣称官方枚举已确认。
  if (source === 'schematic') return fail('API_UNAVAILABLE', 'sch_ManufactureData.getPdfFile 官方路径 UNMEASURED（包内无核实依据），请用手动导出路径', await snapshot(), errorData);
  if (!['MULTI_PAGE_PDF', 'MULTIPLE_SINGLE_PAGE_PDF', 'SINGLE_PAGE_PDF'].includes(outputMethod)) {
    return fail('INVALID_ARGS', 'outputMethod 不在包内白名单（枚举本身 UNMEASURED）：' + outputMethod, await snapshot(), errorData);
  }
  if (!eda.pcb_ManufactureData || typeof eda.pcb_ManufactureData.getPdfFile !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端不支持 eda.pcb_ManufactureData.getPdfFile', await snapshot(), errorData);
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
  const fileName = String(A.fileName || 'PCB');
  const contentConfig = {
    displayAttributesAsMenu: A.displayAttributesAsMenu === true,
    showOutlineOnly: A.showOutlineOnly === true,
  };
  const watermark = A.watermark && typeof A.watermark === 'object' ? A.watermark : undefined;
  const graphPageConfig = Array.isArray(A.graphPageConfig) ? A.graphPageConfig : undefined;
  let pdf = null;
  try { pdf = await eda.pcb_ManufactureData.getPdfFile(fileName, outputMethod, contentConfig, watermark, graphPageConfig); }
  catch (e) { return fail('EXPORT_FAILED', 'PDF 导出失败：' + msgOf(e), await snapshot(), errorData); }
  if (!pdf) return fail('EXPORT_FAILED', 'getPdfFile 返回空，未生成 PDF', await snapshot(), errorData);

  let outName = String(pdf.name || (fileName + (outputMethod === 'MULTIPLE_SINGLE_PAGE_PDF' ? '.zip' : '.pdf'))).replace(/^.*[\\/]/, '');
  if (!/\.(pdf|zip)$/i.test(outName)) outName += outputMethod === 'MULTIPLE_SINGLE_PAGE_PDF' ? '.zip' : '.pdf';
  const fullPath = dir + '/' + outName;
  errorData.savedPath = fullPath;
  errorData.file = { name: outName, size: typeof pdf.size === 'number' ? pdf.size : null };
  errorData.contentConfig = contentConfig;
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(fullPath, pdf);
  if (saved !== true) return fail('SAVE_FAILED', 'saveFileToFileSystem 返回 false', await snapshot(), errorData);
  let exists = null;
  try { exists = (await eda.sys_FileSystem.existsPathInFileSystem(fullPath)) === true; }
  catch (e) { W.push('存在性校验失败：' + msgOf(e)); }
  const size = typeof pdf.size === 'number' && Number.isFinite(pdf.size) ? pdf.size : null;
  errorData.exists = exists;
  errorData.file.size = size;
  errorData.verification = { attempted: true, exists, size, passed: exists === true && size != null && size > 0 };
  if (!errorData.verification.passed) return fail('EXPORT_FAILED', 'PDF 落盘校验未通过：要求 exists=true 且 size>0', await snapshot(), errorData);

  return ok(await snapshot(), {
    status: 'EXPORTED', source, outputMethod, outputMethodStatus: 'UNMEASURED', contentConfig, savedPath: fullPath, exists,
    file: { name: outName, size }, verification: errorData.verification, dirReady,
  }, 'PDF 已导出并校验：' + fullPath);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot(), errorData);
}
