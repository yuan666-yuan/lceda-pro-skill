// lceda-pro skill / export_project.js (v5.9.4)
// 官方 API：eda.sys_FileManager.getProjectFile(fileName?)
//           eda.sys_FileSystem.existsPathInFileSystem / createDirectoryInFileSystem / saveFileToFileSystem
// 只读导出当前打开工程的 .epro2 / .eprj2 工程副本（不修改原工程）；保存需要「外部交互/文件导出」权限。
const TOOL = 'export_project';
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

  if (!eda.sys_FileManager || typeof eda.sys_FileManager.getProjectFile !== 'function') {
    return fail('API_UNAVAILABLE', '当前客户端不支持 eda.sys_FileManager.getProjectFile', await snapshot(), { manualExportPath: '文件 -> 导出 -> 立创EDA专业版（工程）' });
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

  const baseName = String(A.fileName || (p.friendlyName ? ('ProPrj_' + p.friendlyName) : 'Project')).replace(/[\\/:*?"<>|]/g, '_');
  const file = await eda.sys_FileManager.getProjectFile(baseName);
  if (!file) {
    return fail('EXPORT_FAILED', 'getProjectFile 返回空（可能未保存或导出被拒绝）', await snapshot(), { fileName: baseName, manualExportPath: '文件 -> 导出 -> 立创EDA专业版（工程）' });
  }

  let outName = String(file.name || baseName).replace(/^.*[\\/]/, '');
  if (!/\.(epro2|eprj2|epro|eprj3)$/i.test(outName)) {
    const ext = A.extension ? String(A.extension).replace(/^\./, '') : 'epro2';
    outName += '.' + ext;
  }
  if (A.fileName && /\.(epro2|eprj2|epro|eprj3)$/i.test(String(A.fileName))) {
    outName = String(A.fileName).replace(/^.*[\\/]/, '');
  }
  const fullPath = dir + '/' + outName;
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(fullPath, file);
  if (saved !== true) {
    const dotHint = /\/\./.test(fullPath) ? '（提示：LCEDA 客户端会拒绝写入包含 .xxx 隐藏目录的路径，请改用普通目录）' : '';
    return fail('SAVE_FAILED', 'saveFileToFileSystem 返回 false：父目录不可写、未开启外部交互权限，或被客户端拒绝' + dotHint, await snapshot(), { fullPath, fileName: outName, size: file.size });
  }

  let exists = null;
  try { exists = await eda.sys_FileSystem.existsPathInFileSystem(fullPath); } catch (e) { W.push('存在性校验失败：' + msgOf(e)); }
  const size = typeof file.size === 'number' ? file.size : null;
  if (exists === false || (size !== null && size <= 0)) {
    return fail('SAVE_FAILED', '工程副本落盘校验未通过（exists=' + exists + ', size=' + size + '）', await snapshot(), { fullPath, file: { name: outName, size }, exists, dirReady });
  }

  return ok(await snapshot(), { file: { name: outName, size }, savedPath: fullPath, exists, dirReady }, '工程副本已导出：' + fullPath);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
