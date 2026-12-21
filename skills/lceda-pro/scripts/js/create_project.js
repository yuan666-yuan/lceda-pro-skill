// lceda-pro skill / create_project.js
// 在 `lceda-pro invoke --session <id> --code-file create_project.js --args {...}` 中执行的 async 函数体。
// 官方 API：eda.dmt_Project.createProject / openProject / waitForReady；eda.dmt_Board.createBoard
//           eda.dmt_Schematic.createSchematic(Page) / getAllSchematicsInfo；eda.sch_SourceDocument.waitForPersistReady
const TOOL = 'create_project';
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
    const pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo().catch(() => [])) || [];
    const pcbs = (await eda.dmt_Pcb.getAllPcbsInfo().catch(() => [])) || [];
    return {
      open: true,
      uuid: p.uuid,
      friendlyName: p.friendlyName,
      name: p.name,
      boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })),
      pages: pages.map((x) => ({ uuid: x.uuid, name: x.name, schematic: x.parentSchematicUuid })),
      pcbs: pcbs.map((x) => ({ uuid: x.uuid, name: x.name })),
    };
  } catch (e) {
    return { open: false, error: msgOf(e) };
  }
}

// 轮询实际工程树，替代可能长时间不返回的 waitForReady（可见窗口/新建工程场景）
async function waitBoards(projectUuid, timeoutMs) {
  const end = Date.now() + timeoutMs;
  let last = [];
  while (Date.now() < end) {
    try {
      const info = await eda.dmt_Project.getCurrentProjectInfo();
      if (info && (!projectUuid || info.uuid === projectUuid)) {
        const b = await eda.dmt_Board.getAllBoardsInfo();
        if (Array.isArray(b)) {
          last = b;
          if (b.length) return b;
        }
      }
    } catch (e) { /* 工程树刷新中，继续轮询 */ }
    await sleep(700);
  }
  return last;
}

try {
  const name = A.name || A.friendlyName;
  if (!name || typeof name !== 'string') return fail('INVALID_ARGS', '缺少必填参数 name（工程友好名称）', null);
  const fileFormat = A.fileFormat === 'eprj2' ? 'eprj2' : 'eprj3';
  const wantPages = Math.max(1, parseInt(A.schematicPages || 1, 10) || 1);
  const createPcb = A.createPcb !== false;

  const projectUuid = await eda.dmt_Project.createProject(
    name,
    A.projectName || undefined,
    undefined,
    undefined,
    A.description || 'DeepSeek Harness lceda-pro skill',
    undefined,
    fileFormat,
  );
  if (!projectUuid) {
    return fail('CREATE_FAILED', 'createProject 返回 undefined：工程名可能重复，或当前模式/登录态不允许新建工程', null, { name, fileFormat });
  }

  const opened = await eda.dmt_Project.openProject(projectUuid);
  if (!opened) return fail('OPEN_DOC_FAILED', '新工程已创建但 openProject 返回 false，无法切换到该工程', null, { projectUuid });
  // 不使用 waitForReady：在可见窗口/新建工程场景下它可能长时间不返回；改为轮询实际数据
  let boards = await waitBoards(projectUuid, 30000);
  if (!Array.isArray(boards) || boards.length === 0) W.push('30s 内未读到 Board，继续尝试创建');

  let boardName = null;
  let schematicUuid = null;
  let pcbUuid = null;
  if (createPcb && boards.length === 0) {
    boardName = await eda.dmt_Board.createBoard();
    if (!boardName) return fail('CREATE_FAILED', 'createBoard 返回 undefined：无法创建原理图+PCB 板对', await snapshot(), { projectUuid });
    await sleep(800);
    boards = (await waitBoards(projectUuid, 20000)) || [];
  } else if (!createPcb && boards.length === 0) {
    schematicUuid = await eda.dmt_Schematic.createSchematic();
    if (!schematicUuid) return fail('CREATE_FAILED', 'createSchematic 返回 undefined：无法创建原理图', await snapshot(), { projectUuid });
    await sleep(600);
    await waitBoards(projectUuid, 15000);
  }

  const board = boards.find((b) => b.name === boardName) || boards[0] || null;
  if (board) {
    schematicUuid = (board.schematic && board.schematic.uuid) || schematicUuid;
    pcbUuid = (board.pcb && board.pcb.uuid) || null;
    boardName = board.name;
  }
  // 已有 Board 但没有 PCB（离线模式新建工程常见）：补建 PCB
  if (createPcb && board && !pcbUuid) {
    const madePcb = await eda.dmt_Pcb.createPcb(boardName || undefined).catch(() => undefined);
    if (madePcb) {
      pcbUuid = madePcb;
      W.push('Board 原本没有 PCB，已补建 PCB：' + madePcb);
      await sleep(800);
      boards = (await waitBoards(projectUuid, 20000)) || boards;
      const b2 = boards.find((b) => b.name === boardName) || boards[0];
      if (b2 && b2.pcb) pcbUuid = b2.pcb.uuid || pcbUuid;
    } else {
      W.push('Board 没有 PCB，且 createPcb 失败；sync_to_pcb 将无法使用');
    }
  }
  if (!schematicUuid && !createPcb) {
    W.push('工程内没有 Board；仅创建了独立原理图（parentBoardName 可能为空）');
  }

  // 追加图页
  if (schematicUuid && wantPages > 1) {
    const added = [];
    for (let i = 1; i < wantPages; i += 1) {
      const pageUuid = await eda.dmt_Schematic.createSchematicPage(schematicUuid);
      if (pageUuid) added.push(pageUuid);
      else W.push('createSchematicPage 第 ' + (i + 1) + ' 页返回 undefined');
    }
    W.push('已追加图页数：' + added.length);
    await sleep(500);
    await waitBoards(projectUuid, 15000);
  }

  // 等待异步落盘（eprj3 文件夹工程有意义；云端工程会返回 notApplicable）
  let persist = null;
  try {
    persist = await eda.sch_SourceDocument.waitForPersistReady({ projectId: projectUuid, timeoutMs: 60000 });
  } catch (e) {
    W.push('waitForPersistReady 异常：' + msgOf(e));
  }

  const project = await snapshot();
  return ok(project, {
    projectUuid,
    fileFormat,
    boardName,
    schematicUuid,
    pcbUuid,
    requestedPages: wantPages,
    persist,
  }, '工程已创建：' + name + (boardName ? '（Board: ' + boardName + '）' : ''));
} catch (e) {
  const m = msgOf(e);
  const hint = /username|login|auth/i.test(m)
    ? '当前为在线模式且登录态不可用：请登录客户端，或切换到离线/半离线模式后重试（GUI-only 步骤请交给用户）'
    : undefined;
  return fail(codeOf(e), m + (hint ? '；提示：' + hint : ''), await snapshot());
}
