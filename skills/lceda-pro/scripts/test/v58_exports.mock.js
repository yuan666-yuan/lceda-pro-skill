// v5.8 P1-5：BOM analysis 与网表/STEP/PDF 导出纯离线测试，不启动 EDA。
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

function loadTool(file) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8');
  return new Function('eda', '__CLI__', 'return (async()=>{' + src + '})()');
}
const TOOLS = {
  bom: loadTool('export_bom.js'),
  netlist: loadTool('export_netlist.js'),
  step: loadTool('export_step.js'),
  pdf: loadTool('export_pdf.js'),
};
let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log('ok - ' + name);
}
function component(designator, supplierId, addIntoBom, otherProperty) {
  return {
    getState_PrimitiveId: () => 'id-' + designator,
    getState_Designator: () => designator,
    getState_SupplierId: () => supplierId,
    getState_AddIntoBom: () => addIntoBom,
    getState_OtherProperty: () => otherProperty,
  };
}
function makeEda() {
  const paths = new Set(['C:/work/mfg']);
  const calls = { bom: [], netlist: [], step: [], pdf: [], saves: [], getAll: [] };
  const state = {
    paths,
    calls,
    components: [],
    netlistFile: { name: 'Board.net', size: 456 },
    stepFile: { name: 'Board.step', size: 789 },
    pdfFile: { name: 'Board.pdf', size: 1234 },
    existsAfterSave: true,
  };
  const eda = {
    sys_Timer: { setTimeoutTimer: (name, ms, callback) => callback() },
    sys_FileSystem: {
      async existsPathInFileSystem(p) { return paths.has(p); },
      async createDirectoryInFileSystem(p) { paths.add(p); return true; },
      async saveFileToFileSystem(p, file) {
        calls.saves.push({ path: p, file });
        if (state.existsAfterSave) paths.add(p);
        return true;
      },
    },
    dmt_Project: { async getCurrentProjectInfo() { return { uuid: 'project-1', friendlyName: 'Mock' }; } },
    dmt_Board: { async getAllBoardsInfo() { return [{ name: 'Board1', schematic: { uuid: 'sch-1' }, pcb: { uuid: 'pcb-1' } }]; } },
    dmt_EditorControl: {
      async openDocument(uuid) { return 'tab-' + uuid; },
      async activateDocument(tab) { return !!tab; },
    },
    sch_PrimitiveComponent: {
      async getAll(...args) { calls.getAll.push(args); return state.components; },
    },
    sch_ManufactureData: {
      async getBomFile(...args) { calls.bom.push({ source: 'schematic', args }); return { name: 'BOM.xlsx', size: 321 }; },
      async getNetlistFile(...args) { calls.netlist.push({ source: 'schematic', args }); return state.netlistFile; },
    },
    pcb_ManufactureData: {
      async getBomFile(...args) { calls.bom.push({ source: 'pcb', args }); return { name: 'BOM.xlsx', size: 321 }; },
      async getNetlistFile(...args) { calls.netlist.push({ source: 'pcb', args }); return state.netlistFile; },
      async get3DFile(...args) { calls.step.push(args); return state.stepFile; },
      async getPdfFile(...args) { calls.pdf.push(args); return state.pdfFile; },
    },
  };
  return { eda, state, calls };
}
async function run(tool, fixture, args) {
  return tool(fixture.eda, { args: Object.assign({ outputDir: 'C:/work/mfg' }, args || {}) });
}

(async () => {
  await test('BOM analysis 校验 C 编号，非法与缺失分别列出且不改官方导出形状', async () => {
    const f = makeEda();
    f.state.components = [
      component('R1', 'C25804', true, { libraryType: 'standard' }),
      component('U1', 'bad-123', true, { libraryType: 'extend' }),
      component('J1', undefined, true, {}),
      component('C1', undefined, true, { 'Supplier Part': 'C14663' }),
    ];
    const r = await run(TOOLS.bom, f, { fileName: 'BOM', fileType: 'xlsx' });
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.savedPath, 'C:/work/mfg/BOM.xlsx');
    assert.strictEqual(r.data.exists, true);
    assert.strictEqual(r.data.file.size, 321);
    assert.strictEqual(r.data.analysis.components[0].lcscStatus, 'VALID');
    assert.deepStrictEqual(r.data.analysis.invalidLcsc.map((x) => x.designator), ['U1']);
    assert.deepStrictEqual(r.data.analysis.missingLcsc.map((x) => x.designator), ['J1']);
    assert.strictEqual(r.data.analysis.missingLcsc[0].lcsc, 'UNMEASURED');
    assert.strictEqual(r.data.analysis.components[3].lcsc, 'C14663');
    assert.strictEqual(r.data.analysis.components[3].lcscStatus, 'VALID');
    assert.deepStrictEqual(f.calls.getAll[0], ['part', true]);
    assert.strictEqual(f.calls.bom[0].args[0], 'BOM');
    assert.strictEqual(f.calls.bom[0].args[1], 'xlsx');
    assert.deepStrictEqual(f.calls.bom[0].args[3], [{ property: 'Add into BOM', includeValue: 'yes' }, { property: 'Convert to PCB', includeValue: 'yes' }]);
  });

  await test('BOM analysis 将 false/no/0 全部归为 DNP 并独立分组', async () => {
    const f = makeEda();
    f.state.components = [
      component('R1', 'C1', false, {}),
      component('R2', 'C1', 'no', {}),
      component('R3', 'C1', 0, {}),
      component('R4', 'C2', true, {}),
    ];
    const r = await run(TOOLS.bom, f, {});
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.analysis.summary.dnp, 3);
    assert.strictEqual(r.data.analysis.summary.included, 1);
    assert.strictEqual(r.data.analysis.groups.dnp.length, 1);
    assert.strictEqual(r.data.analysis.groups.dnp[0].count, 3);
    assert.deepStrictEqual(r.data.analysis.groups.dnp[0].designators, ['R1', 'R2', 'R3']);
    assert.deepStrictEqual(r.data.analysis.groups.included[0].designators, ['R4']);
  });

  await test('BOM analysis 只读官方库类别字段，缺失 UNMEASURED 且不编库存价格', async () => {
    const f = makeEda();
    f.state.components = [
      component('R1', 'C1', true, { libraryType: 'standard' }),
      component('R2', 'C2', true, { jlcLibraryCategory: 'extend' }),
      component('U1', 'C3', true, {}),
    ];
    const r = await run(TOOLS.bom, f, {});
    assert.strictEqual(r.data.analysis.components[0].jlcLibraryCategory, 'STANDARD');
    assert.strictEqual(r.data.analysis.components[1].jlcLibraryCategory, 'EXTEND');
    assert.strictEqual(r.data.analysis.components[2].libraryType, 'UNMEASURED');
    assert.strictEqual(r.data.analysis.components[2].jlcLibraryCategory, 'UNMEASURED');
    assert.deepStrictEqual(r.data.analysis.commercial, { stock: 'UNMEASURED', price: 'UNMEASURED' });
    for (const item of r.data.analysis.components) {
      assert.strictEqual(Object.prototype.hasOwnProperty.call(item, 'stock'), false);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(item, 'price'), false);
    }
  });

  await test('export_netlist PCB 成功形状与官方调用参数正确', async () => {
    const f = makeEda();
    const r = await run(TOOLS.netlist, f, { source: 'pcb', fileName: 'Board', netlistType: 'PADS' });
    assert.strictEqual(r.ok, true, r.message);
    assert.deepStrictEqual(f.calls.netlist[0], { source: 'pcb', args: ['Board', 'PADS'] });
    assert.strictEqual(r.data.savedPath, 'C:/work/mfg/Board.net');
    assert.strictEqual(r.data.exists, true);
    assert.strictEqual(r.data.file.size, 456);
    assert.strictEqual(r.data.netlistType, 'PADS');
    assert.strictEqual(r.data.verification.attempted, true);
    assert.strictEqual(r.data.verification.passed, true);
  });

  await test('export_netlist schematic 使用 sch_ManufactureData 官方路径', async () => {
    const f = makeEda();
    const r = await run(TOOLS.netlist, f, { source: 'schematic', fileName: 'Schematic', netlistType: 'Protel2' });
    assert.strictEqual(r.ok, true, r.message);
    assert.deepStrictEqual(f.calls.netlist[0], { source: 'schematic', args: ['Schematic', 'Protel2'] });
    assert.strictEqual(r.data.source, 'schematic');
  });

  await test('export_step 成功形状、固定参数与默认自动生成标记正确', async () => {
    const f = makeEda();
    const r = await run(TOOLS.step, f, { fileName: 'Board' });
    assert.strictEqual(r.ok, true, r.message);
    assert.deepStrictEqual(f.calls.step[0], ['Board', 'step', ['Component Model'], 'Outfit', true]);
    assert.strictEqual(r.data.savedPath, 'C:/work/mfg/Board.step');
    assert.strictEqual(r.data.exists, true);
    assert.strictEqual(r.data.file.size, 789);
    assert.strictEqual(r.data.autoGenerateModels, true);
    assert.strictEqual(r.data.automaticModelGeneration, true);
    assert.strictEqual(r.data.verification.attempted, true);
  });

  await test('export_step autoGenerateModels=false 原样传递并明确标记', async () => {
    const f = makeEda();
    const r = await run(TOOLS.step, f, { fileName: 'NoAuto', autoGenerateModels: false });
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(f.calls.step[0][4], false);
    assert.strictEqual(r.data.autoGenerateModels, false);
    assert.strictEqual(r.data.automaticModelGeneration, false);
  });

  await test('export_pdf 默认 MULTI_PAGE_PDF 并支持两个 contentConfig 开关', async () => {
    const f = makeEda();
    const watermark = { show: true, content: 'mock' };
    const graphPageConfig = [{ name: 'BOM', checked: true }];
    const r = await run(TOOLS.pdf, f, {
      fileName: 'Assembly', showOutlineOnly: true, displayAttributesAsMenu: true, watermark, graphPageConfig,
    });
    assert.strictEqual(r.ok, true, r.message);
    assert.deepStrictEqual(f.calls.pdf[0], [
      'Assembly', 'MULTI_PAGE_PDF',
      { displayAttributesAsMenu: true, showOutlineOnly: true }, watermark, graphPageConfig,
    ]);
    assert.strictEqual(r.data.outputMethod, 'MULTI_PAGE_PDF');
    assert.strictEqual(r.data.savedPath, 'C:/work/mfg/Board.pdf');
    assert.strictEqual(r.data.exists, true);
    assert.strictEqual(r.data.file.size, 1234);
    assert.strictEqual(r.data.verification.attempted, true);
  });

  await test('export_netlist API 不可用时 API_UNAVAILABLE + UNMEASURED + 手动路径', async () => {
    const f = makeEda();
    delete f.eda.pcb_ManufactureData.getNetlistFile;
    const r = await run(TOOLS.netlist, f, { source: 'pcb' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'API_UNAVAILABLE');
    assert.strictEqual(r.data.status, 'UNMEASURED');
    assert.strictEqual(r.data.verification.attempted, false);
    assert.match(r.data.manualExportPath, /文件 > 导出 > 网表/);
  });

  await test('export_netlist 官方空返回时 EXPORT_FAILED，不伪报成功', async () => {
    const f = makeEda();
    f.state.netlistFile = undefined;
    const r = await run(TOOLS.netlist, f, { source: 'pcb' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'EXPORT_FAILED');
    assert.strictEqual(r.data.status, 'UNMEASURED');
    assert.strictEqual(r.data.exists, null);
    assert.match(r.data.manualExportPath, /网表/);
  });

  await test('export_step API 不可用时 UNMEASURED 且提供 STEP 手动路径', async () => {
    const f = makeEda();
    delete f.eda.pcb_ManufactureData.get3DFile;
    const r = await run(TOOLS.step, f, {});
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'API_UNAVAILABLE');
    assert.strictEqual(r.data.status, 'UNMEASURED');
    assert.match(r.data.manualExportPath, /3D 模型（STEP）/);
  });

  await test('export_step 官方空返回时 EXPORT_FAILED + UNMEASURED + 手动路径', async () => {
    const f = makeEda();
    f.state.stepFile = undefined;
    const r = await run(TOOLS.step, f, {});
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'EXPORT_FAILED');
    assert.strictEqual(r.data.status, 'UNMEASURED');
    assert.match(r.data.manualExportPath, /STEP/);
  });

  await test('export_pdf API 不可用时 UNMEASURED 且提供 PDF 手动路径', async () => {
    const f = makeEda();
    delete f.eda.pcb_ManufactureData.getPdfFile;
    const r = await run(TOOLS.pdf, f, {});
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'API_UNAVAILABLE');
    assert.strictEqual(r.data.status, 'UNMEASURED');
    assert.match(r.data.manualExportPath, /文件 > 导出 > PDF/);
  });

  await test('export_pdf schematic 无核实官方路径时直接 UNMEASURED', async () => {
    const f = makeEda();
    const r = await run(TOOLS.pdf, f, { source: 'schematic' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'API_UNAVAILABLE');
    assert.strictEqual(r.data.status, 'UNMEASURED');
    assert.strictEqual(r.data.source, 'schematic');
    assert.match(r.data.manualExportPath, /原理图编辑器：文件 > 导出 > PDF/);
    assert.strictEqual(f.calls.pdf.length, 0);
  });

  await test('export_pdf 官方空返回时 EXPORT_FAILED + UNMEASURED + 手动路径', async () => {
    const f = makeEda();
    f.state.pdfFile = undefined;
    const r = await run(TOOLS.pdf, f, {});
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'EXPORT_FAILED');
    assert.strictEqual(r.data.status, 'UNMEASURED');
    assert.match(r.data.manualExportPath, /PDF/);
  });

  await test('任一类导出零字节均校验失败，不返回成功', async () => {
    const f = makeEda();
    f.state.netlistFile = { name: 'Empty.net', size: 0 };
    const r = await run(TOOLS.netlist, f, {});
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'EXPORT_FAILED');
    assert.strictEqual(r.data.status, 'UNMEASURED');
    assert.strictEqual(r.data.verification.attempted, true);
    assert.strictEqual(r.data.verification.size, 0);
    assert.strictEqual(r.data.verification.passed, false);
  });

  await test('落盘后 exists=false 时校验失败并保留 attempted=true', async () => {
    const f = makeEda();
    f.state.existsAfterSave = false;
    const r = await run(TOOLS.pdf, f, {});
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'EXPORT_FAILED');
    assert.strictEqual(r.data.exists, false);
    assert.strictEqual(r.data.verification.attempted, true);
    assert.strictEqual(r.data.verification.passed, false);
  });

  console.log('ALL ' + passed + ' V5.8 EXPORT TESTS PASSED (MOCK ONLY)');
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exit(1);
});
