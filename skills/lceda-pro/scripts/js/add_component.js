// lceda-pro skill / add_component.js
// 官方 API：eda.lib_Device.search / getByLcscIds / searchByProperties；eda.sch_SourcePrimitiveComponent.add/get；
//           eda.sch_SourceDocument.waitForPersistReady。Source API 不依赖打开图页，不触发渲染/弹窗。
const TOOL = 'add_component';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });
const U = (r) => {
  if (r && typeof r === 'object' && 'ok' in r) {
    if (r.ok) return r.value;
    const e = new Error((r.error && r.error.message) || 'SOURCE_ERROR');
    e.code = (r.error && r.error.code) || 'SOURCE_ERROR';
    throw e;
  }
  return r;
};
const RESERVED = ['Symbol', 'SymbolName', 'Device', 'DeviceName', 'Devices', 'Footprint', 'FootprintName', 'Footprints', 'Unique ID'];

async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) {
    return { open: false };
  }
}

async function resolveSchematic() {
  const p = await eda.dmt_Project.getCurrentProjectInfo();
  if (!p) throw Object.assign(new Error('当前没有打开的工程：先用 `lceda-pro open --path <工程>` 打开，或先调 create_project'), { code: 'NO_PROJECT' });
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) throw Object.assign(new Error('工程内没有 Board：先用 create_project/createBoard 创建原理图+PCB'), { code: 'NO_BOARD' });
  let board = boards[0];
  if (A.board) {
    board = boards.find((b) => b.name === A.board);
    if (!board) throw Object.assign(new Error('找不到 Board: ' + A.board + '；现有: ' + boards.map((b) => b.name).join(', ')), { code: 'NO_BOARD' });
  }
  if (!board.schematic) throw Object.assign(new Error('Board ' + board.name + ' 没有关联原理图'), { code: 'NO_SCHEMATIC' });
  const pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo()) || [];
  const candidates = pages.filter((x) => x.parentSchematicUuid === board.schematic.uuid);
  if (!candidates.length) throw Object.assign(new Error('Board ' + board.name + ' 的原理图没有图页'), { code: 'NO_SCHEMATIC' });
  let page = candidates[0];
  if (A.page) {
    page = candidates.find((x) => x.name === A.page);
    if (!page) throw Object.assign(new Error('找不到图页: ' + A.page + '；现有: ' + candidates.map((x) => x.name).join(', ')), { code: 'NO_SCHEMATIC' });
  }
  const schInfo = await eda.dmt_Schematic.getSchematicInfo(board.schematic.uuid);
  if (!schInfo || !schInfo.name) throw Object.assign(new Error('读取原理图属性失败'), { code: 'NO_SCHEMATIC' });
  return { projectId: p.uuid, boardName: board.name, schematicUuid: schInfo.uuid, schematicName: schInfo.name, pageName: page.name, pageUuid: page.uuid };
}

async function searchDevice(keyword, libraryUuid) {
  const isLcsc = /^C\d{3,}$/i.test(keyword);
  let list = [];
  if (isLcsc) {
    const r = await eda.lib_Device.getByLcscIds(keyword.toUpperCase(), libraryUuid);
    list = Array.isArray(r) ? r : (r && (r.list || r.devices || r.items)) || (r ? [r] : []);
  }
  if (!list.length) {
    try {
      list = (await eda.lib_Device.search(keyword, libraryUuid, undefined, undefined, 20, 1)) || [];
    } catch (e) {
      if (codeOf(e) === 'DOCUMENT_NOT_READY') {
        W.push('库列表尚未就绪，2.5s 后重试一次');
        await sleep(2500);
        list = (await eda.lib_Device.search(keyword, libraryUuid, undefined, undefined, 20, 1)) || [];
      } else throw e;
    }
  }
  if (!list.length && isLcsc) {
    // 冷启动兜底：按属性精确检索
    list = (await eda.lib_Device.searchByProperties({ supplierId: keyword.toUpperCase() }, libraryUuid, undefined, undefined, 10, 1)) || [];
  }
  return list;
}

try {
  if (!A.designator || typeof A.designator !== 'string') return fail('INVALID_ARGS', '缺少必填参数 designator（位号，如 R1）', null);
  if (!A.library || typeof A.library !== 'string') return fail('INVALID_ARGS', '缺少必填参数 library（器件名或立创 C 编号）', null);
  const designator = A.designator.trim();
  if (!/^[A-Za-z_]*\d+[A-Za-z0-9_]*$/.test(designator)) W.push('位号 "' + designator + '" 不符合常规格式（如 R1），可能被 DRC 的位号规则判为非法');

  const ctx = await resolveSchematic();
  const list = await searchDevice(A.library.trim(), A.libraryUuid);
  if (!list || !list.length) {
    return fail('DEVICE_NOT_FOUND', '库中找不到器件："' + A.library + '"（可换关键字、传立创 C 编号，或先确认系统库已就绪）', await snapshot(), { context: ctx });
  }
  const kw = A.library.trim().toLowerCase();
  const dev = list.find((d) => String(d.name || '').toLowerCase() === kw)
    || list.find((d) => String((d.otherProperty && d.otherProperty['Supplier Part']) || '').toLowerCase() === kw)
    || list[0];
  if (!dev || !dev.uuid || !dev.libraryUuid) {
    return fail('DEVICE_NOT_FOUND', '搜索结果缺少 uuid/libraryUuid，无法放置（可能命中了不支持的结果类型）', await snapshot(), { context: ctx, first: list[0] || null });
  }

  const props = {};
  for (const k of Object.keys(A.params || {})) {
    if (RESERVED.includes(k)) { W.push('属性 ' + k + ' 由器件/封装内部维护，已忽略（不能通过 properties 改）'); continue; }
    props[k] = String(A.params[k]);
  }
  if (A.value != null && props.Value == null) props.Value = String(A.value);

  const digits = designator.match(/(\d+)/);
  const n = digits ? parseInt(digits[1], 10) : 1;
  const x = typeof A.x === 'number' ? A.x : 300 + ((n - 1) % 10) * 200;
  const y = typeof A.y === 'number' ? A.y : 300 + Math.floor((n - 1) / 10) * 150;
  if (typeof A.x !== 'number' || typeof A.y !== 'number') W.push('未同时给出 x/y，已按位号自动排布（x=' + x + ', y=' + y + '，原理图单位 0.01inch）');

  const created = U(await eda.sch_SourcePrimitiveComponent.add({
    projectId: ctx.projectId,
    schematicName: ctx.schematicName,
    pageName: ctx.pageName,
    libraryUuid: dev.libraryUuid,
    name: dev.name,
    x,
    y,
    designator,
    rotation: typeof A.rotation === 'number' ? A.rotation : 0,
    mirror: A.mirror === true,
    subPartName: A.subPartName || undefined,
    properties: Object.keys(props).length ? props : undefined,
  }));
  if (!created || !created.primitiveId) return fail('CREATE_FAILED', 'Source API 未返回 primitiveId', await snapshot(), { context: ctx });

  let verified = null;
  try {
    const got = U(await eda.sch_SourcePrimitiveComponent.get({
      projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName, designator: created.designator || designator,
    }));
    verified = got ? { primitiveId: got.primitiveId, designator: got.designator, x: got.x, y: got.y, rotation: got.rotation, mirror: got.mirror } : null;
  } catch (e) {
    W.push('放置后回读失败（不影响本次放置）：' + msgOf(e));
  }

  let persist = null;
  try { persist = await eda.sch_SourceDocument.waitForPersistReady({ projectId: ctx.projectId, timeoutMs: 60000 }); } catch (e) { W.push('waitForPersistReady: ' + msgOf(e)); }

  return ok(await snapshot(), {
    primitiveId: created.primitiveId,
    designator: created.designator || designator,
    device: { name: dev.name, uuid: dev.uuid, libraryUuid: dev.libraryUuid, footprintName: dev.footprintName || null },
    page: { schematicName: ctx.schematicName, pageName: ctx.pageName, board: ctx.boardName },
    position: { x, y, rotation: typeof A.rotation === 'number' ? A.rotation : 0 },
    properties: props,
    verified,
    persist,
  }, '已放置 ' + (created.designator || designator) + '（' + dev.name + '）');
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
