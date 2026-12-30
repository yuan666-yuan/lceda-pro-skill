// lceda-pro skill / export_gerber.js
// 官方 API：eda.pcb_ManufactureData.getGerberFile(fileName, colorSilkscreen, unit, digitalFormat?, other?, layers?, objects?)
//           eda.sys_FileSystem.existsPathInFileSystem / createDirectoryInFileSystem / saveFileToFileSystem
// 依赖：PCB 文档需打开并激活；保存需要「外部交互/文件导出」权限。
const TOOL = 'export_gerber';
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
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board ' + board.name + ' 没有关联 PCB', await snapshot());

  // 确保输出目录存在（不创建目录时 saveFileToFileSystem 会返回 false）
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

  await openAndActivate(pcbUuid);
  const fileName = (A.fileName || 'Gerber').toString();
  const unit = A.unit === 'inch' ? 'inch' : 'mm';
  const gerber = await eda.pcb_ManufactureData.getGerberFile(fileName, A.colorSilkscreen === true, unit);
  if (!gerber) return fail('EXPORT_FAILED', 'getGerberFile 返回空（PCB 未激活/编辑器模块未加载/导出被拒绝）' + canvasHint({ message: '画布' }), await snapshot(), { pcbUuid });

  let outName = (gerber.name || (fileName + '.zip')).replace(/^.*[\\/]/, '');
  if (!/\.zip$/i.test(outName)) outName += '.zip';
  const fullPath = dir + '/' + outName;
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(fullPath, gerber);
  if (saved !== true) {
    return fail('SAVE_FAILED', 'saveFileToFileSystem 返回 false：父目录不可写、未开启外部交互权限，或被客户端拒绝', await snapshot(), { fullPath, fileName: gerber.name, size: gerber.size });
  }
  let exists = null;
  try { exists = await eda.sys_FileSystem.existsPathInFileSystem(fullPath); } catch (e) { W.push('存在性校验失败：' + msgOf(e)); }
  if (exists === false) W.push('落盘后存在性校验为 false：请人工确认 ' + fullPath);

  return ok(await snapshot(), { pcb: { uuid: pcbUuid, name: board.pcb && board.pcb.name }, file: { name: outName, size: gerber.size }, savedPath: fullPath, exists, dirReady }, 'Gerber 已导出：' + fullPath);
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
