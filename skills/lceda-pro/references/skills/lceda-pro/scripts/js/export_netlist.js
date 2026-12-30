// lceda-pro skill / export_netlist.js
// 官方 API：eda.pcb_ManufactureData / sch_ManufactureData.getNetlistFile(fileName, netlistType)
// 只通过 eda.sys_FileSystem 落盘；exists=true 且 File.size>0 才报告成功。
const TOOL = 'export_netlist';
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
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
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
async function ensureOpen(uuid, label) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab || (await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw new Error('打开/激活 ' + label + ' 失败');
  await sleep(500);
}

try {
  if (!A.outputDir || typeof A.outputDir !== 'string') return fail('INVALID_ARGS', '缺少必填参数 outputDir（绝对输出目录）', null);
  if (A.source != null && A.source !== 'pcb' && A.source !== 'schematic') return fail('INVALID_ARGS', 'source 仅支持 pcb/schematic', null);
  const source = A.source === 'schematic' ? 'schematic' : 'pcb';
  const netlistType = String(A.netlistType || 'JLCEDA_PRO');
  const manualExportPath = source === 'pcb'
    ? 'PCB 编辑器：文件 > 导出 > 网表（Netlist），选择格式并保存'
    : '原理图编辑器：文件 > 导出 > 网表（Netlist），选择格式并保存';
  // netlistType 枚举值包内无实机核实依据，标 UNMEASURED；透传给官方 API，不宣称已确认。
  errorData = {
    status: 'UNMEASURED', source, netlistType, netlistTypeStatus: 'UNMEASURED', savedPath: null, exists: null,
    file: { name: null, size: null }, verification: { attempted: false, exists: null, size: null, passed: false }, manualExportPath,
  };
  const manufacture = source === 'pcb' ? eda.pcb_ManufactureData : eda.sch_ManufactureData;
  if (!manufacture || typeof manufacture.getNetlistFile !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端不支持 ' + (source === 'pcb' ? 'pcb' : 'sch') + '_ManufactureData.getNetlistFile', await snapshot(), errorData);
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
  const document = source === 'pcb' ? board.pcb : board.schematic;
  if (!document || !document.uuid) return fail(source === 'pcb' ? 'NO_PCB' : 'NO_SCHEMATIC', 'Board 没有关联目标文档', await snapshot(), errorData);

  let dirReady = false;
  try {
    dirReady = (await eda.sys_FileSystem.existsPathInFileSystem(dir)) === true;
    if (!dirReady) dirReady = (await eda.sys_FileSystem.createDirectoryInFileSystem(dir)) === true;
  } catch (e) { W.push('检查/创建输出目录失败：' + msgOf(e)); }
  errorData.dirReady = dirReady;
  if (!dirReady) return fail('OUTPUT_DIR_UNAVAILABLE', '输出目录不存在且创建失败：' + dir, await snapshot(), errorData);

  await ensureOpen(document.uuid, source === 'pcb' ? 'PCB' : '原理图');
  const fileName = String(A.fileName || 'Netlist');
  let netlist = null;
  try { netlist = await manufacture.getNetlistFile(fileName, netlistType); }
  catch (e) { return fail('EXPORT_FAILED', '网表导出失败：' + msgOf(e), await snapshot(), errorData); }
  if (!netlist) return fail('EXPORT_FAILED', 'getNetlistFile 返回空，未生成网表', await snapshot(), errorData);

  const outName = String(netlist.name || fileName).replace(/^.*[\\/]/, '');
  const fullPath = dir + '/' + outName;
  errorData.savedPath = fullPath;
  errorData.file = { name: outName, size: typeof netlist.size === 'number' ? netlist.size : null };
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(fullPath, netlist);
  if (saved !== true) return fail('SAVE_FAILED', 'saveFileToFileSystem 返回 false', await snapshot(), errorData);
  let exists = null;
  try { exists = (await eda.sys_FileSystem.existsPathInFileSystem(fullPath)) === true; }
  catch (e) { W.push('存在性校验失败：' + msgOf(e)); }
  const size = typeof netlist.size === 'number' && Number.isFinite(netlist.size) ? netlist.size : null;
  errorData.exists = exists;
  errorData.file.size = size;
  errorData.verification = { attempted: true, exists, size, passed: exists === true && size != null && size > 0 };
  if (!errorData.verification.passed) return fail('EXPORT_FAILED', '网表落盘校验未通过：要求 exists=true 且 size>0', await snapshot(), errorData);

  return ok(await snapshot(), {
    status: 'EXPORTED', source, netlistType, netlistTypeStatus: 'UNMEASURED', savedPath: fullPath, exists,
    file: { name: outName, size }, verification: errorData.verification, dirReady,
  }, '网表已导出并校验：' + fullPath);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot(), errorData);
}
