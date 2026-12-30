// lceda-pro skill / export_bom.js
// 官方 API：eda.sch_ManufactureData.getBomFile(fileName, fileType, template?, filterOptions?, ...)
//           eda.pcb_ManufactureData.getBomFile(...)；eda.sys_FileSystem.saveFileToFileSystem
// 注：csv 导出实际是「带 BOM(FF FE) 的 UTF-16LE 制表符分隔文本」，扩展名仍为 .csv。
const TOOL = 'export_bom';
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
async function ensureOpen(uuid, label) {
  try {
    const tab = await eda.dmt_EditorControl.openDocument(uuid);
    if (!tab) return false;
    const ok = (await eda.dmt_EditorControl.activateDocument(tab)) === true;
    await sleep(500);
    return ok;
  } catch (e) {
    W.push('打开/激活 ' + label + ' 失败：' + msgOf(e));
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

function optionalState(component, method) {
  try { return component && typeof component[method] === 'function' ? component[method]() : undefined; }
  catch (e) { return undefined; }
}
function isDnp(value) {
  if (value === false || value === 0) return true;
  return typeof value === 'string' && /^(false|no|0)$/i.test(value.trim());
}
function groupAnalysisItems(items) {
  const groups = new Map();
  for (const item of items) {
    const key = [item.lcscStatus, item.lcsc, item.libraryType, item.jlcLibraryCategory].join('|');
    if (!groups.has(key)) groups.set(key, {
      lcsc: item.lcsc,
      lcscStatus: item.lcscStatus,
      libraryType: item.libraryType,
      jlcLibraryCategory: item.jlcLibraryCategory,
      count: 0,
      designators: [],
    });
    const group = groups.get(key);
    group.count += 1;
    group.designators.push(item.designator);
  }
  return Array.from(groups.values());
}
async function analyzeLoadedSchematicComponents() {
  const empty = {
    status: 'UNMEASURED',
    scope: 'LOADED_SCHEMATIC_PAGES',
    components: [],
    groups: { included: [], dnp: [] },
    invalidLcsc: [],
    missingLcsc: [],
    commercial: { stock: 'UNMEASURED', price: 'UNMEASURED' },
  };
  try {
    if (!eda.sch_PrimitiveComponent || typeof eda.sch_PrimitiveComponent.getAll !== 'function') {
      return Object.assign(empty, { error: 'eda.sch_PrimitiveComponent.getAll 不可用' });
    }
    // allSchematicPages=true 仍只读取已加载图页；不打开图页、不修改工程。
    const components = (await eda.sch_PrimitiveComponent.getAll('part', true)) || [];
    const items = components.map((component, index) => {
      const other = optionalState(component, 'getState_OtherProperty') || {};
      const supplierValue = optionalState(component, 'getState_SupplierId');
      const supplierFallback = other.supplierId != null ? other.supplierId : other['Supplier Part'];
      const rawLcsc = supplierValue == null || String(supplierValue).trim() === '' ? supplierFallback : supplierValue;
      const lcscText = rawLcsc == null ? '' : String(rawLcsc).trim();
      const lcscStatus = !lcscText ? 'UNMEASURED' : (/^C\d+$/.test(lcscText) ? 'VALID' : 'INVALID');
      const rawLibraryType = other.libraryType != null ? other.libraryType
        : (other.jlcLibraryCategory != null ? other.jlcLibraryCategory
          : (component.libraryType != null ? component.libraryType : component.jlcLibraryCategory));
      const libraryType = rawLibraryType == null || String(rawLibraryType).trim() === '' ? 'UNMEASURED' : String(rawLibraryType);
      const jlcLibraryCategory = libraryType === 'standard' ? 'STANDARD' : (libraryType === 'extend' ? 'EXTEND' : 'UNMEASURED');
      const addIntoBom = optionalState(component, 'getState_AddIntoBom');
      return {
        primitiveId: String(optionalState(component, 'getState_PrimitiveId') || ('loaded-' + (index + 1))),
        designator: String(optionalState(component, 'getState_Designator') || 'UNMEASURED'),
        lcsc: lcscText || 'UNMEASURED',
        lcscStatus,
        addIntoBom: addIntoBom == null ? 'UNMEASURED' : addIntoBom,
        dnp: isDnp(addIntoBom),
        libraryType,
        jlcLibraryCategory,
      };
    });
    const dnp = items.filter((item) => item.dnp);
    const included = items.filter((item) => !item.dnp);
    return {
      status: 'MEASURED',
      scope: 'LOADED_SCHEMATIC_PAGES',
      summary: {
        total: items.length,
        included: included.length,
        dnp: dnp.length,
        invalidLcsc: items.filter((item) => item.lcscStatus === 'INVALID').length,
        missingLcsc: items.filter((item) => item.lcscStatus === 'UNMEASURED').length,
        libraryTypeUnmeasured: items.filter((item) => item.libraryType === 'UNMEASURED').length,
      },
      components: items,
      groups: { included: groupAnalysisItems(included), dnp: groupAnalysisItems(dnp) },
      invalidLcsc: items.filter((item) => item.lcscStatus === 'INVALID'),
      missingLcsc: items.filter((item) => item.lcscStatus === 'UNMEASURED'),
      commercial: { stock: 'UNMEASURED', price: 'UNMEASURED' },
    };
  } catch (e) {
    return Object.assign(empty, { error: msgOf(e) });
  }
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
  const source = A.source === 'pcb' ? 'pcb' : 'schematic';
  const fileType = A.fileType === 'csv' ? 'csv' : 'xlsx';
  const fileName = (A.fileName || 'BOM').toString();

  let dirReady = false;
  try {
    dirReady = await eda.sys_FileSystem.existsPathInFileSystem(dir);
    if (!dirReady) dirReady = (await eda.sys_FileSystem.createDirectoryInFileSystem(dir)) === true;
  } catch (e) {
    W.push('检查/创建输出目录失败（可能需要外部交互权限）：' + msgOf(e));
  }

  // v5.9.3 实机修复：
  // 1) source:'schematic' 保持官方过滤（含 Convert to PCB=yes），且在当前焦停在 PCB 页导致 getBomFile 返回 null（而非抛错）时也自动激活原理图重试一次；
  // 2) source:'pcb' 默认不传原理图专有的 Convert to PCB 过滤（在 Pro v4.1.140 会把 PCB 器件全滤空），并默认传完整分组列（含 Designator / Footprint / Value / LCSC Part）；
  // 3) 落盘前校验非零字节；CSV 且有 arrayBuffer 时额外校验数据行数，防止 0 行空表假报成功。
  const PCB_DEFAULT_STATS = ['No.', 'Quantity'];
  const PCB_DEFAULT_PROPS = ['Designator', 'Footprint', 'Value', 'Comment', 'Device', 'Supplier Part', 'Supplier', 'Manufacturer', 'Manufacturer Part'];
  const PCB_DEFAULT_COLS = [
    { property: 'No.', title: 'No.', orderWeight: 100 },
    { property: 'Quantity', title: 'Quantity', orderWeight: 90 },
    { property: 'Designator', title: 'Designator', sort: 'asc', group: 'No', orderWeight: 80 },
    { property: 'Footprint', title: 'Footprint', group: 'Yes', orderWeight: 70 },
    { property: 'Value', title: 'Value', group: 'Yes', orderWeight: 60 },
    { property: 'Comment', title: 'Comment', group: 'Yes', orderWeight: 50 },
    { property: 'Device', title: 'Device', group: 'Yes', orderWeight: 40 },
    { property: 'Supplier Part', title: 'LCSC Part', group: 'Yes', orderWeight: 30 },
    { property: 'Supplier', title: 'Supplier', group: 'Yes', orderWeight: 20 },
    { property: 'Manufacturer', title: 'Manufacturer', group: 'Yes', orderWeight: 10 },
    { property: 'Manufacturer Part', title: 'Manufacturer Part', group: 'Yes', orderWeight: 5 },
  ];
  const defaultSchFilter = [{ property: 'Add into BOM', includeValue: 'yes' }, { property: 'Convert to PCB', includeValue: 'yes' }];
  const filterOptions = A.filterOptions !== undefined ? A.filterOptions : (source === 'pcb' ? undefined : defaultSchFilter);
  const templateArg = A.template !== undefined ? A.template : undefined;
  const invokeGetBom = async () => {
    if (source === 'pcb') {
      if (A.useDefaultColumns === false) {
        return await eda.pcb_ManufactureData.getBomFile(fileName, fileType, templateArg, filterOptions);
      }
      const stats = Array.isArray(A.statistics) ? A.statistics : PCB_DEFAULT_STATS;
      const props = Array.isArray(A.property) ? A.property : PCB_DEFAULT_PROPS;
      const cols = Array.isArray(A.columns) ? A.columns : PCB_DEFAULT_COLS;
      return await eda.pcb_ManufactureData.getBomFile(fileName, fileType, templateArg, filterOptions, stats, props, cols);
    }
    if (Array.isArray(A.columns)) {
      return await eda.sch_ManufactureData.getBomFile(fileName, fileType, templateArg, filterOptions, A.statistics, A.property, A.columns);
    }
    return await eda.sch_ManufactureData.getBomFile(fileName, fileType, templateArg, filterOptions);
  };
  let bom = null;
  let lastErr = null;
  let retriedAfterActivate = false;
  if (source === 'pcb' && (!board.pcb || !board.pcb.uuid)) {
    return fail('NO_PCB', 'Board 没有关联 PCB，无法从 PCB 导出 BOM', await snapshot());
  }
  try {
    bom = await invokeGetBom();
  } catch (e) {
    lastErr = e;
  }
  // 制造数据接口可能因目标文档未激活而抛错或直接返回 null/undefined：激活目标文档后重试一次
  const targetUuid = source === 'pcb' ? board.pcb && board.pcb.uuid : board.schematic && board.schematic.uuid;
  const shouldRetryActivate = !bom && targetUuid && (!lastErr || /DOCUMENT_NOT_ACTIVE|没有相关订阅|未激活|not active/i.test(msgOf(lastErr)));
  if (shouldRetryActivate) {
    W.push('BOM 接口首次' + (lastErr ? '报错（需激活文档）' : '返回空（目标文档可能未激活）') + '，已打开目标文档后重试');
    const activated = await ensureOpen(targetUuid, source === 'pcb' ? 'PCB' : '原理图图页');
    if (activated) {
      retriedAfterActivate = true;
      lastErr = null;
      try {
        bom = await invokeGetBom();
      } catch (e2) { lastErr = e2; }
    }
  }
  if (!bom) return fail('EXPORT_FAILED', 'BOM 导出失败：' + (lastErr ? msgOf(lastErr) : '返回空'), await snapshot(), { source, fileType, retriedAfterActivate });
  if (typeof bom.size === 'number' && bom.size <= 0) {
    return fail('EXPORT_FAILED', 'BOM 导出为空文件（0 字节），拒绝落盘并判失败', await snapshot(), { source, fileType, file: { name: bom.name || null, size: bom.size } });
  }

  let dataRows = null;
  if (fileType === 'csv' && typeof bom.arrayBuffer === 'function') {
    try {
      const buf = await bom.arrayBuffer();
      const u8 = new Uint8Array(buf);
      const isUtf16Le = u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe;
      const dec = new TextDecoder(isUtf16Le ? 'utf-16le' : 'utf-8');
      const text = dec.decode(isUtf16Le ? u8.slice(2) : u8);
      const nonEmptyLines = text.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
      dataRows = Math.max(0, nonEmptyLines.length - 1);
      if (dataRows === 0) {
        let compCount = 0;
        try {
          if (source === 'pcb' && eda.pcb_PrimitiveComponent && typeof eda.pcb_PrimitiveComponent.getAll === 'function') {
            compCount = ((await eda.pcb_PrimitiveComponent.getAll()) || []).length;
          } else if (eda.sch_PrimitiveComponent && typeof eda.sch_PrimitiveComponent.getAll === 'function') {
            compCount = ((await eda.sch_PrimitiveComponent.getAll('part', true)) || []).length;
          }
        } catch (e) { /* ignore */ }
        if (compCount > 0) {
          return fail('EMPTY_BOM', '导出的 CSV BOM 仅有表头、0 行器件数据（当前文档存在 ' + compCount + ' 个器件，请检查过滤条件或改用 source:"pcb"/激活对应文档）', await snapshot(), { source, fileType, dataRows: 0, componentCount: compCount });
        }
      }
    } catch (e) { W.push('校验 CSV BOM 行数失败：' + msgOf(e)); }
  }

  let outName = (bom.name || (fileName + '.' + fileType)).replace(/^.*[\\/]/, '');
  if (!new RegExp('\\.' + fileType + '$', 'i').test(outName)) outName += '.' + fileType;
  const fullPath = dir + '/' + outName;
  const saved = await eda.sys_FileSystem.saveFileToFileSystem(fullPath, bom);
  if (saved !== true) return fail('SAVE_FAILED', 'saveFileToFileSystem 返回 false：父目录不可写/未开启外部交互权限', await snapshot(), { fullPath });
  let exists = null;
  try { exists = await eda.sys_FileSystem.existsPathInFileSystem(fullPath); } catch (e) { W.push('存在性校验失败：' + msgOf(e)); }
  if (exists === false) W.push('落盘后存在性校验为 false：请人工确认 ' + fullPath);
  if (fileType === 'csv') W.push('csv 内容为带 BOM(FF FE) 的 UTF-16LE 制表符分隔文本，按 UTF-16LE + Tab 解析');

  const analysis = await analyzeLoadedSchematicComponents();
  return ok(await snapshot(), { source, fileType, file: { name: outName, size: bom.size }, savedPath: fullPath, exists, dirReady, retriedAfterActivate, verification: { attempted: true, size: bom.size, dataRows }, analysis }, 'BOM 已导出：' + fullPath);
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot());
}
