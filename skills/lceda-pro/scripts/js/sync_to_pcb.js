// lceda-pro skill / sync_to_pcb.js
// 官方 API：eda.dmt_EditorControl.openDocument/waitForDocumentReady/activateDocument；
//           eda.pcb_Document.importChanges / save；eda.pcb_PrimitiveComponent.getAll；eda.pcb_Net.getAllNetsName
// 关键：无头同步必须 importChanges(schematicUuid|undefined, true)；返回 false = 未成功。
const TOOL = 'sync_to_pcb';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const fail = (code, message, project, data) => ({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (project, data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 });


// v5.8 第10段：连接契约 sync 后核对（可选 args.contract + args.measuredNetlist）。
function loadSchContractV58() {
  try { if (typeof require === 'function') return require('../lib/sch_contract.js'); } catch (e) { /* 继续搜索 */ }
  try {
    if (typeof process === 'object' && process && typeof process.getBuiltinModule === 'function') {
      const mod = process.getBuiltinModule('module'); const fs = process.getBuiltinModule('fs'); const path = process.getBuiltinModule('path');
      if (mod && fs && path) {
        const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
        for (const seed of seeds) {
          let dir = seed;
          for (let i = 0; i < 6; i += 1) {
            for (const rel of ['scripts/lib/sch_contract.js', 'lib/sch_contract.js', '../lib/sch_contract.js']) {
              const cand = path.resolve(dir, rel);
              if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
            }
            const parent = path.dirname(dir); if (parent === dir) break; dir = parent;
          }
        }
      }
    }
  } catch (e) { /* UNMEASURED */ }
  return null;
}

async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
function canvasHint(e) {
  const m = msgOf(e);
  if (/没有相关订阅|扩展 API 不可用|extensionApi/i.test(m)) {
    return '；提示：PCB 编辑器模块未加载。在线模式且 pro.lceda.cn 不可达时必然出现；请把客户端切到离线/半离线模式并重启。';
  }
  return '';
}
async function openAndActivate(uuid, label) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开' + label + '失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  // 不调用 waitForDocumentReady：PCB 编辑器模块异常时它会永久挂起，改为直接激活 + 让后续 API 自己报错
  const act = await eda.dmt_EditorControl.activateDocument(tab);
  if (!act) throw Object.assign(new Error('激活' + label + '失败（activateDocument 返回 false）'), { code: 'OPEN_DOC_FAILED' });
  await sleep(500);
  return tab;
}

function footprintName(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  return value.name || value.uuid || null;
}
async function readDiffSnapshot(label) {
  const out = { components: null, nets: null, footprintStatus: 'UNMEASURED' };
  try {
    const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
    out.components = comps.map((c) => {
      let footprint = null;
      let footprintReadable = false;
      try {
        if (typeof c.getState_Footprint === 'function') {
          footprint = footprintName(c.getState_Footprint());
          footprintReadable = true;
        }
      } catch (e) { /* 单个器件封装读不到时保留 UNMEASURED */ }
      return {
        id: (() => { try { return c.getState_PrimitiveId(); } catch (e) { return null; } })(),
        designator: (() => { try { return c.getState_Designator() || null; } catch (e) { return null; } })(),
        footprint,
        footprintReadable,
        x: (() => { try { return Number(c.getState_X()); } catch (e) { return null; } })(),
        y: (() => { try { return Number(c.getState_Y()); } catch (e) { return null; } })(),
      };
    });
    out.footprintStatus = out.components.every((c) => c.footprintReadable) ? 'MEASURED' : 'UNMEASURED';
  } catch (e) { W.push(label + '回读 PCB 器件失败：' + msgOf(e)); }
  try {
    const readNets = eda.pcb_Net && (eda.pcb_Net.getAllNetsName || eda.pcb_Net.getAllNetName);
    if (typeof readNets !== 'function') throw new Error('pcb_Net.getAllNetsName/getAllNetName 不可用');
    const names = await readNets.call(eda.pcb_Net);
    if (!Array.isArray(names)) throw new Error('返回值不是数组');
    out.nets = names.filter(Boolean);
  } catch (e) { W.push(label + '回读 PCB 网络失败：' + msgOf(e)); }
  return out;
}
function positionKey(c) {
  return Number.isFinite(c.x) && Number.isFinite(c.y) ? c.x.toFixed(3) + ',' + c.y.toFixed(3) : null;
}
function buildDiff(before, after) {
  // 新增字段仅作同步后诊断；importChanges/force/save 成败及返回错误码不由此处改写。
  const componentsMeasured = !!(before.components && after.components);
  const netsMeasured = !!(before.nets && after.nets);
  const byDes = (cs) => {
    const groups = new Map();
    for (const c of cs || []) if (c.designator) groups.set(c.designator, (groups.get(c.designator) || []).concat([c]));
    return groups;
  };
  const beforeByDes = byDes(before.components), afterByDes = byDes(after.components);
  const componentSnapshotStatus = componentsMeasured ? 'PARTIAL_OBSERVATION' : 'UNMEASURED';
  const unkeyedOrDuplicate = componentsMeasured && ((before.components || []).some((c) => !c.designator) || (after.components || []).some((c) => !c.designator)
    || Array.from(beforeByDes.values()).some((g) => g.length > 1) || Array.from(afterByDes.values()).some((g) => g.length > 1));
  // 重复位号或有缺位号的器件会破坏集合差；保留原始计数，增删/改名结果必须 UNMEASURED。
  const setsMeasured = componentsMeasured && !unkeyedOrDuplicate;
  const added = setsMeasured ? Array.from(afterByDes.keys()).filter((d) => !beforeByDes.has(d)).sort() : null;
  const removed = setsMeasured ? Array.from(beforeByDes.keys()).filter((d) => !afterByDes.has(d)).sort() : null;
  const renamedSuspects = [];
  if (setsMeasured) {
    const usedAdded = new Set();
    for (const oldDes of removed) {
      const old = beforeByDes.get(oldDes)[0];
      const pos = positionKey(old);
      if (!old.footprint || !pos) continue;
      const hit = added.find((newDes) => {
        if (usedAdded.has(newDes)) return false;
        const cur = afterByDes.get(newDes)[0];
        return cur.footprint === old.footprint && positionKey(cur) === pos;
      });
      if (hit) {
        usedAdded.add(hit);
        renamedSuspects.push({ from: oldDes, to: hit, footprint: old.footprint, x: old.x, y: old.y, heuristic: 'same-footprint-and-position' });
      }
    }
  }
  // 空表无法区分“确实无网络”与“未返回数据”；非空数组只证实 mock 差集，实机语义仍须实测。
  const netsComparable = netsMeasured && before.nets.length > 0 && after.nets.length > 0;
  const beforeNet = new Set(before.nets || []), afterNet = new Set(after.nets || []);
  const footprintMeasured = componentsMeasured && before.footprintStatus === 'MEASURED' && after.footprintStatus === 'MEASURED';
  const unmeasuredReasons = [];
  if (!componentsMeasured) unmeasuredReasons.push('componentSnapshotUnavailable');
  else if (unkeyedOrDuplicate) unmeasuredReasons.push('designatorMissingOrDuplicate');
  if (!netsComparable) unmeasuredReasons.push(netsMeasured ? 'netSnapshotEmpty' : 'netSnapshotUnavailable');
  if (!footprintMeasured) unmeasuredReasons.push('footprintStatusNotMeasured');
  unmeasuredReasons.push('apiReadbackShapesLiveUnmeasured');
  return {
    status: 'UNMEASURED', // 需要真实前后回读证据才可升级；当前 API 形状/prop 语义尚未实机证实。
    unmeasuredReasons,
    netDiffStatus: netsComparable ? 'MOCK_COMPARABLE_LIVE_UNMEASURED' : 'UNMEASURED',
    componentDiffStatus: componentSnapshotStatus,
    addedComponents: setsMeasured ? added : null,
    removedComponents: setsMeasured ? removed : null,
    renamedSuspects: setsMeasured ? renamedSuspects : null,
    addedNets: netsComparable ? Array.from(afterNet).filter((n) => !beforeNet.has(n)).sort() : null,
    removedNets: netsComparable ? Array.from(beforeNet).filter((n) => !afterNet.has(n)).sort() : null,
    componentsWithoutFootprint: footprintMeasured
      ? after.components.filter((c) => !c.footprint).map((c) => ({ designator: c.designator, primitiveId: c.id }))
      : null,
    componentsWithoutFootprintStatus: footprintMeasured ? 'MEASURED' : 'UNMEASURED',
    renamedHeuristic: 'same-footprint-and-position（仅疑似改名，需人工确认）',
    before: { componentCount: before.components ? before.components.length : null, netCount: before.nets ? before.nets.length : null },
    after: { componentCount: after.components ? after.components.length : null, netCount: after.nets ? after.nets.length : null },
  };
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
  const p = await waitProject(30000);
  if (!p) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board（先 create_project）', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  let pcbUuid = board.pcb && board.pcb.uuid;
  if (A.pcb) {
    const pcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || [];
    const hit = pcbs.find((x) => x.name === A.pcb || x.uuid === A.pcb);
    if (!hit) return fail('NO_PCB', '找不到 PCB: ' + A.pcb, await snapshot());
    pcbUuid = hit.uuid;
  }
  if (!pcbUuid) return fail('NO_PCB', 'Board ' + board.name + ' 没有关联 PCB', await snapshot());
  const schematicUuid = board.schematic && board.schematic.uuid;

  const tabId = await openAndActivate(pcbUuid, 'PCB');
  const force = A.force !== false;
  const beforeDiff = A.verify !== false ? await readDiffSnapshot('同步前') : null;

  let imported = false;
  try {
    imported = await eda.pcb_Document.importChanges(schematicUuid, force);
  } catch (e) {
    return fail('CANVAS_API_UNAVAILABLE', 'importChanges 调用失败：' + msgOf(e) + canvasHint(e), await snapshot(), { pcbUuid, force });
  }
  if (imported !== true) {
    return fail('IMPORT_FAILED', 'importChanges 返回 ' + String(imported) + '：没有完成导入。若 force=true 仍失败，常见原因是 PCB 文档未激活/原理图无变更/云端工程限制', await snapshot(), { pcbUuid, force });
  }

  let saved = null;
  if (A.save !== false) {
    try { saved = await eda.pcb_Document.save(); } catch (e) { W.push('保存 PCB 异常：' + msgOf(e)); }
    if (saved === false) W.push('pcb_Document.save 返回 false：落盘可能未完成，敏感流程请回读文件核验');
  }

  let components = null;
  let designators = null;
  let nets = null;
  let diff = null;
  if (A.verify !== false) {
    const afterDiff = await readDiffSnapshot('同步后');
    components = afterDiff.components ? afterDiff.components.length : null;
    designators = afterDiff.components ? afterDiff.components.slice(0, 100).map((c) => c.designator).filter(Boolean) : null;
    nets = afterDiff.nets;
    diff = buildDiff(beforeDiff, afterDiff);
  }

  return ok(await snapshot(), {
    pcb: { uuid: pcbUuid, name: A.pcb || null },
    schematicUuid,
    force,
    imported,
    saved,
    components,
    designators,
    netCount: Array.isArray(nets) ? nets.length : null,
    nets: Array.isArray(nets) ? nets.slice(0, 100) : null,
    diff,
    contractCheck: (() => {
      if (!A.contract) return null;
      const lib = loadSchContractV58();
      if (!lib) return { status: 'UNMEASURED', reason: 'sch_contract.js 未加载' };
      if (!A.measuredNetlist) return { status: 'UNMEASURED', reason: 'sync_to_pcb 只回读网络名，引脚级 PCB 网表未提供（args.measuredNetlist），契约 sync 后核对标 UNMEASURED' };
      return lib.verifyContractAfterSync(A.contract, A.measuredNetlist, { spec: A.spec });
    })(),
    openedTab: tabId,
  }, '原理图变更已导入 PCB' + (components != null ? '（PCB 器件数：' + components + '）' : ''));
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
