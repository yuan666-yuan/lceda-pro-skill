// lceda-pro skill / wire_schematic.js
// 官方 API：eda.sch_SourcePrimitiveComponent.get（pins[].x/y 即连接点，已含旋转/镜像；
//           不再调用 beta 的 sch_SourcePin.getGeometry，避免其偶发挂起）；eda.sch_SourcePrimitiveWire.add；
//           eda.sch_SourceDocument.waitForPersistReady。整条连线会作为「一个导线组」写入，网络名写在组上。
const TOOL = 'wire_schematic';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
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
async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function resolveSchematic() {
  const p = await eda.dmt_Project.getCurrentProjectInfo();
  if (!p) throw Object.assign(new Error('当前没有打开的工程'), { code: 'NO_PROJECT' });
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) throw Object.assign(new Error('工程内没有 Board'), { code: 'NO_BOARD' });
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) throw Object.assign(new Error('找不到 Board: ' + A.board), { code: 'NO_BOARD' }); }
  if (!board.schematic) throw Object.assign(new Error('Board 没有关联原理图'), { code: 'NO_SCHEMATIC' });
  const pages = (await eda.dmt_Schematic.getAllSchematicPagesInfo()) || [];
  const candidates = pages.filter((x) => x.parentSchematicUuid === board.schematic.uuid);
  if (!candidates.length) throw Object.assign(new Error('原理图没有图页'), { code: 'NO_SCHEMATIC' });
  let page = candidates[0];
  if (A.page) { page = candidates.find((x) => x.name === A.page); if (!page) throw Object.assign(new Error('找不到图页: ' + A.page), { code: 'NO_SCHEMATIC' }); }
  const schInfo = await eda.dmt_Schematic.getSchematicInfo(board.schematic.uuid);
  if (!schInfo || !schInfo.name) throw Object.assign(new Error('读取原理图属性失败'), { code: 'NO_SCHEMATIC' });
  return { projectId: p.uuid, boardName: board.name, schematicName: schInfo.name, pageName: page.name, pageUuid: page.uuid };
}

async function pinOf(ctx, ref, label) {
  if (!ref || (!ref.designator && typeof ref.x !== 'number')) throw Object.assign(new Error(label + ' 缺少 designator 或显式坐标 x/y'), { code: 'INVALID_ARGS' });
  // 显式坐标旁路：几何接口（beta）不可用/挂起时，用调用方给的原点坐标直接连线
  if (typeof ref.x === 'number' && typeof ref.y === 'number') {
    return { designator: ref.designator ? String(ref.designator) : '', pinNumber: ref.pin != null ? String(ref.pin) : '', pinName: null, x: ref.x, y: ref.y, side: null, explicit: true };
  }
  const comp = U(await eda.sch_SourcePrimitiveComponent.get({ projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName, designator: String(ref.designator) }));
  if (!comp || !comp.primitiveId) throw Object.assign(new Error('找不到器件 ' + ref.designator), { code: 'NOT_FOUND' });
  // pins[].x/y 与 getGeometry 的连接点一致，且随器件旋转/镜像联动；用 get 避免 getGeometry 的 beta 挂起风险
  const pins = Array.isArray(comp.pins) ? comp.pins : [];
  const want = String(ref.pin);
  const pin = pins.find((p) => String(p.pinNumber) === want) || pins.find((p) => String(p.pinName) === want);
  if (!pin) {
    const sample = pins.slice(0, 20).map((p) => p.pinNumber).join(', ');
    throw Object.assign(new Error('器件 ' + ref.designator + ' 上找不到引脚 "' + want + '"；可用引脚示例: ' + sample), { code: 'PIN_NOT_FOUND' });
  }
  return { designator: String(ref.designator), pinNumber: pin.pinNumber, pinName: pin.pinName, x: pin.x, y: pin.y, side: null, explicit: false };
}

try {
  if (!A.net || typeof A.net !== 'string') return fail('INVALID_ARGS', '缺少必填参数 net（网络名称）', null);
  const ctx = await resolveSchematic();
  const p1 = await pinOf(ctx, A.from, 'from');
  const p2 = await pinOf(ctx, A.to, 'to');

  const pts = [[p1.x, p1.y]];
  if (Array.isArray(A.waypoints)) {
    for (const w of A.waypoints) {
      if (!Array.isArray(w) || w.length !== 2 || typeof w[0] !== 'number' || typeof w[1] !== 'number') {
        return fail('INVALID_ROUTE', 'waypoints 每项必须是 [x,y] 数字对', await snapshot(), { ctx, p1, p2 });
      }
      pts.push([w[0], w[1]]);
    }
  } else if (p1.x !== p2.x && p1.y !== p2.y) {
    if (A.route === 'v-first') pts.push([p1.x, p2.y]);
    else pts.push([p2.x, p1.y]);
  }
  pts.push([p2.x, p2.y]);
  // 去掉连续重复点（0 长度线段会被 Source API 跳过，这里先清理）
  const clean = [];
  for (const q of pts) {
    const last = clean[clean.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) clean.push(q);
  }
  // 校验：每段必须水平或垂直（嘉立创 EDA 连通性/DRC 预期）
  for (let i = 1; i < clean.length; i += 1) {
    const a = clean[i - 1];
    const b = clean[i];
    if (a[0] !== b[0] && a[1] !== b[1]) {
      return fail('INVALID_ROUTE', '第 ' + i + ' 段是斜线（' + JSON.stringify(a) + '→' + JSON.stringify(b) + '）：请提供水平/垂直 waypoints，或改用 h-first/v-first', await snapshot(), { ctx, points: clean });
    }
  }
  const line = [];
  for (const q of clean) { line.push(q[0], q[1]); }
  if (clean.length < 2) return fail('INVALID_ROUTE', '起点与终点重合，无法连线', await snapshot(), { ctx, p1, p2 });

  const wire = U(await eda.sch_SourcePrimitiveWire.add({
    projectId: ctx.projectId, schematicName: ctx.schematicName, pageName: ctx.pageName, line, net: A.net.trim(),
  }));
  if (!wire || !wire.primitiveId) return fail('CREATE_FAILED', 'Source API 未返回导线 primitiveId', await snapshot(), { ctx });

  let persist = null;
  try { persist = await eda.sch_SourceDocument.waitForPersistReady({ projectId: ctx.projectId, timeoutMs: 60000 }); } catch (e) { W.push('waitForPersistReady: ' + msgOf(e)); }

  return ok(await snapshot(), {
    primitiveId: wire.primitiveId,
    net: wire.net || A.net.trim(),
    from: { designator: p1.designator, pin: p1.pinNumber, x: p1.x, y: p1.y },
    to: { designator: p2.designator, pin: p2.pinNumber, x: p2.x, y: p2.y },
    points: clean,
    page: { schematicName: ctx.schematicName, pageName: ctx.pageName, board: ctx.boardName },
    persist,
  }, '已连线 ' + p1.designator + '.' + p1.pinNumber + ' → ' + p2.designator + '.' + p2.pinNumber + '（' + (wire.net || A.net.trim()) + '）');
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
