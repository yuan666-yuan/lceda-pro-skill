// v59_stage4_defaults_grid.mock.js — 阶段 4：默认参数回调 + multiStrategy 自动触发 + 5mil 网格裁剪保护测试
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { solve, shouldAutoMultiStrategy } = require('../js/pcb_route_solve.js');

const ROOT = path.resolve(__dirname, '..', '..');
let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok - ' + name);
  } catch (e) {
    console.error('FAIL - ' + name + ': ' + e.message);
    process.exitCode = 1;
  }
}

// 1. 默认值核查：heuristicWeight === 1.05
test('1. 默认值核查：heuristicWeight 默认回调至 1.05', () => {
  const res = solve({
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 400 },
      pads: [
        { designator: 'R1', padNumber: '1', net: 'SIG1', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
        { designator: 'R2', padNumber: '1', net: 'SIG1', x: 400, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
      ],
      lines: [], vias: [], keepouts: [],
    },
    nets: ['SIG1'],
  });
  assert.strictEqual(res.solved.length, 1);
  assert.strictEqual(res.stats.heuristicWeight, 1.05, '默认 heuristicWeight 应为 1.05，实际 ' + res.stats.heuristicWeight);
});

// 2. SKILL.md 可查降档重试顺序
test('2. SKILL.md 明确写入布不通降档顺序（multiStrategy -> viaClearanceStrict -> 线宽/间距）', () => {
  const md = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
  const idx1 = md.indexOf('multiStrategy');
  const idxOrder = md.indexOf('先开 `multiStrategy`');
  assert.ok(idx1 > 0 && idxOrder > 0, 'SKILL.md 缺少降档顺序说明');
  const snippet = md.slice(idxOrder, idxOrder + 160);
  assert.ok(snippet.includes('viaClearanceStrict'), '降档顺序应包含 viaClearanceStrict');
  assert.ok(snippet.includes('线宽/间距'), '降档顺序应包含线宽/间距');
  assert.ok(snippet.indexOf('multiStrategy') < snippet.indexOf('viaClearanceStrict'));
  assert.ok(snippet.indexOf('viaClearanceStrict') < snippet.indexOf('线宽/间距'));
});

// 3. multiStrategy 自动触发开关两路覆盖（简单板关、密集板自动开、显式 false 关）
test('3. multiStrategy 开启条件覆盖开/关两路与显式覆盖', () => {
  // 关路：简单板（6 网、12 焊盘）
  const smallPads = [], smallNets = [];
  for (let i = 0; i < 6; i++) {
    const net = 'S' + i;
    smallNets.push({ net, widthMil: 6 });
    smallPads.push({ designator: 'A' + i, padNumber: '1', net, x: 100, y: 100 + i * 50, width: 20, height: 20, layer: 1, layerIds: [1] });
    smallPads.push({ designator: 'B' + i, padNumber: '1', net, x: 500, y: 100 + i * 50, width: 20, height: 20, layer: 1, layerIds: [1] });
  }
  const smallInp = { routeContext: { boardBox: { minX: 0, minY: 0, maxX: 700, maxY: 500 }, pads: smallPads, lines: [], vias: [], keepouts: [] }, nets: smallNets };
  assert.strictEqual(shouldAutoMultiStrategy(smallInp).triggered, false);
  const smallRes = solve(smallInp);
  assert.ok(!smallRes.stats.multiStrategy, '简单板不应自动触发 multiStrategy');

  // 开路：密集板（22 普通网，20mil 间距，60+ 焊盘）未显式传 multiStrategy 时自动触发
  const densePads = [], denseNets = [];
  for (let i = 0; i < 22; i++) {
    const net = 'D' + i;
    denseNets.push({ net, widthMil: 5 });
    densePads.push({ designator: 'U1', padNumber: String(i + 1), net, x: 200 + i * 20, y: 200, width: 10, height: 20, layer: 1, layerIds: [1] });
    densePads.push({ designator: 'J1', padNumber: String(i + 1), net, x: 150 + i * 40, y: 600, width: 24, height: 24, layer: 1, layerIds: [1] });
  }
  for (let i = 0; i < 20; i++) {
    densePads.push({ designator: 'U1', padNumber: String(30 + i), net: 'NC_' + i, x: 200 + i * 20, y: 100, width: 10, height: 20, layer: 1, layerIds: [1] });
  }
  const denseInp = { routeContext: { boardBox: { minX: 0, minY: 0, maxX: 1200, maxY: 800 }, pads: densePads, lines: [], vias: [], keepouts: [] }, nets: denseNets, options: { clearanceMil: 5, returnViaSuggestions: false } };
  assert.strictEqual(shouldAutoMultiStrategy(denseInp).triggered, true);
  const denseAutoRes = solve(denseInp);
  assert.ok(denseAutoRes.stats.multiStrategy && denseAutoRes.stats.multiStrategy.enabled === true && denseAutoRes.stats.multiStrategy.autoTriggered === true, '密集板应自动开启 multiStrategy');

  // 显式关闭：即使密集板，显式 multiStrategy:false 也不得自动开启
  const denseOffInp = Object.assign({}, denseInp, { options: Object.assign({}, denseInp.options, { multiStrategy: false }) });
  const denseOffRes = solve(denseOffInp);
  assert.ok(!denseOffRes.stats.multiStrategy, '显式 multiStrategy:false 必须尊重关闭');
});

// 4. 大板（4000x3000mil，全板 480000 格 > 360000）+ 19.7mil pitch QFP 密脚逃逸：自动裁剪保 5mil 网格
test('4. 合成密脚板（19.7mil pitch QFP 于 4000×3000mil 大板）：自动裁剪保 5mil 网格且高逃逸率', () => {
  const pads = [], nets = [], padExits = [];
  const pitch = 19.7; // 0.5mm QFP
  // 右侧 8 脚 + 左侧 8 脚 = 16 根普通信号网，位于大板中央 (1500..2500, 1100..1900)
  for (let i = 0; i < 8; i++) {
    const netR = 'QFP_R' + i;
    const yr = 1400 + i * pitch;
    pads.push({ designator: 'U1', padNumber: String(i + 1), net: netR, x: 1850, y: yr, width: 22, height: 10, layer: 1, layerIds: [1] });
    pads.push({ designator: 'JR', padNumber: String(i + 1), net: netR, x: 2350, y: 1220 + i * 70, width: 28, height: 28, layer: 12, layerIds: [1, 2] });
    padExits.push({ designator: 'U1', padNumber: String(i + 1), net: netR, layer: 1, exitX: 1880, exitY: yr });
    nets.push({ net: netR, widthMil: 5 });

    const netL = 'QFP_L' + i;
    const yl = 1400 + i * pitch;
    pads.push({ designator: 'U1', padNumber: String(i + 9), net: netL, x: 1650, y: yl, width: 22, height: 10, layer: 1, layerIds: [1] });
    pads.push({ designator: 'JL', padNumber: String(i + 1), net: netL, x: 1150, y: 1220 + i * 70, width: 28, height: 28, layer: 12, layerIds: [1, 2] });
    padExits.push({ designator: 'U1', padNumber: String(i + 9), net: netL, layer: 1, exitX: 1620, exitY: yl });
    nets.push({ net: netL, widthMil: 5 });
  }
  const keepouts = [{ minX: 1670, minY: 1380, maxX: 1830, maxY: 1560, layers: [1, 2] }];
  const res = solve({
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 4000, maxY: 3000 }, // 480,000 cells at 5mil!
      pads, lines: [], vias: [], keepouts, padExits,
    },
    nets,
    options: { clearanceMil: 5, layers: [1, 2], returnViaSuggestions: false },
  });
  console.log('  [合成密脚板 19.7mil QFP @ 4000x3000mil] gridMil=' + res.stats.gridMil +
    ', cropped=' + !!(res.stats.gridCrop && res.stats.gridCrop.cropped) +
    ', escape=' + res.solved.length + '/' + nets.length);
  assert.strictEqual(res.stats.gridMil, 5, '不得放粗到 10mil，必须保持 5mil 网格');
  assert.ok(res.stats.gridCrop && res.stats.gridCrop.cropped === true, '应记录自动包围盒裁剪');
  assert.strictEqual(res.solved.length, 16, '19.7mil pitch QFP 16 脚应全部逃逸布通，实际 ' + res.solved.length + '/16: ' + JSON.stringify(res.failed));
});

// 5. 超大板（4500x4500mil）四角均有网 -> 自动分批分区裁剪保 5mil 网格
test('5. 超大板（4500×4500mil）全板分布网络自动分批分区裁剪保 5mil 网格', () => {
  const pads = [], nets = [];
  const corners = [[200, 200, 600, 200], [200, 300, 600, 300], [3800, 4100, 4200, 4100], [3800, 4200, 4200, 4200]];
  for (let i = 0; i < corners.length; i++) {
    const [x1, y1, x2, y2] = corners[i];
    const net = 'FAR' + i;
    nets.push({ net, widthMil: 6 });
    pads.push({ designator: 'FA' + i, padNumber: '1', net, x: x1, y: y1, width: 20, height: 20, layer: 1, layerIds: [1] });
    pads.push({ designator: 'FB' + i, padNumber: '1', net, x: x2, y: y2, width: 20, height: 20, layer: 1, layerIds: [1] });
  }
  const res = solve({
    routeContext: { boardBox: { minX: 0, minY: 0, maxX: 4500, maxY: 4500 }, pads, lines: [], vias: [], keepouts: [] },
    nets,
    options: { batchSize: 2, layers: [1, 2], clearanceMil: 6, returnViaSuggestions: false },
  });
  assert.strictEqual(res.solved.length, 4, JSON.stringify(res.failed));
  assert.strictEqual(res.stats.autoBatch, true, '活动包围盒超 360000 格应自动进入分批裁剪');
  assert.strictEqual(res.stats.gridMil, 5, '各分区批次实际步距必须保持 5mil，实际 ' + res.stats.gridMil);
});

if (process.exitCode) console.error('STAGE 4 TESTS FAILED');
else console.log('ALL ' + passed + ' STAGE 4 DEFAULTS & GRID TESTS PASSED');
