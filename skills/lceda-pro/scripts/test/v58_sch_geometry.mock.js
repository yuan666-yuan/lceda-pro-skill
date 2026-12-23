// v58_sch_geometry.mock.js — v5.8 第10段追加任务2：制图几何独立校验（干净重写）
// 每类检查阳性（造坏图抓得到）+ 阴性（好图不误报）；校验器与生成器无共享几何函数 grep 证明。
// 运行：node scripts/test/v58_sch_geometry.mock.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const geo = require(path.join(ROOT, 'scripts', 'lib', 'sch_geometry_check.js'));

let passed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function goodDrawing() {
  return {
    components: [
      { designator: 'U1', body: { minX: 400, minY: 360, maxX: 600, maxY: 440 } },
      { designator: 'R1', body: { minX: 140, minY: 380, maxX: 260, maxY: 420 } },
    ],
    wires: [
      { net: 'SIG', points: [[260, 400], [330, 400], [330, 460], [400, 460]] },
      { net: 'GND', points: [[200, 300], [700, 300]] },
      { net: 'GND', points: [[500, 200], [500, 360]] },
    ],
    labels: [{ net: 'SIG', x: 330, y: 430 }],
    junctions: [{ x: 500, y: 300, expectedBranches: 4 }],
    texts: [{ text: 'U1', x: 500, y: 470, owner: 'U1' }, { text: '10k', x: 200, y: 450, owner: 'R1' }],
  };
}

test('1 好图全项不误报（阴性）', () => {
  const r = geo.auditDrawingGeometry(goodDrawing());
  assert.strictEqual(r.ok, true, JSON.stringify(r.findings));
  assert.deepStrictEqual(r.counts, { wireThroughBody: 0, labelOffWire: 0, junctionBranch: 0, textEnvelope: 0, errors: 0, warnings: 0 });
});

test('2 导线穿器件本体抓出（阳性），贴边引线不误报', () => {
  const bad = goodDrawing();
  bad.wires.push({ net: 'BAD', points: [[300, 400], [700, 400]] }); // 横穿 U1 本体
  const r = geo.auditDrawingGeometry(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.findings.some((f) => f.type === 'wire-through-body' && f.component === 'U1' && f.net === 'BAD'));
  const edge = goodDrawing();
  edge.wires.push({ net: 'EDGE', points: [[400, 400], [330, 400]] }); // 端点落在 U1 左边引脚处
  const r2 = geo.auditDrawingGeometry(edge);
  assert.strictEqual(r2.counts.wireThroughBody, 0, JSON.stringify(r2.findings));
});

test('3 网络标签悬空/压异网线抓出（阳性），压同名线通过', () => {
  const bad = goodDrawing();
  bad.labels = [{ net: 'SIG', x: 330, y: 500 }];
  const r = geo.auditDrawingGeometry(bad);
  assert.ok(r.findings.some((f) => f.type === 'label-off-wire' && f.net === 'SIG' && !f.onForeignNet));
  const foreign = goodDrawing();
  foreign.labels = [{ net: 'SIG', x: 300, y: 300 }]; // 压在 GND 横线上
  const r2 = geo.auditDrawingGeometry(foreign);
  assert.ok(r2.findings.some((f) => f.type === 'label-off-wire' && f.onForeignNet === 'GND'));
});

test('4 结点头分支计数：T 型 3 分支通过，假结点/计数不符抓出', () => {
  const tJunction = {
    components: [],
    wires: [
      { net: 'A', points: [[0, 0], [100, 0]] },
      { net: 'A', points: [[50, 0], [50, 50]] },
    ],
    labels: [], texts: [],
    junctions: [{ x: 50, y: 0, expectedBranches: 3 }],
  };
  assert.strictEqual(geo.auditDrawingGeometry(tJunction).ok, true);
  assert.strictEqual(geo.countIncidentBranches(50, 0, tJunction.wires).branches, 3);
  const fake = JSON.parse(JSON.stringify(tJunction));
  fake.junctions = [{ x: 100, y: 0 }]; // 线端假结点只有 1 分支
  const r = geo.auditDrawingGeometry(fake);
  assert.ok(r.findings.some((f) => f.type === 'junction-branch-mismatch' && f.actualBranches === 1));
  const wrong = JSON.parse(JSON.stringify(tJunction));
  wrong.junctions = [{ x: 50, y: 0, expectedBranches: 4 }];
  assert.ok(geo.auditDrawingGeometry(wrong).findings.some((f) => f.type === 'junction-branch-mismatch' && f.expectedBranches === 4 && f.actualBranches === 3));
});

test('5 文字包络碰撞抓出（阳性，UNMEASURED），远离不误报', () => {
  const bad = goodDrawing();
  bad.texts = [{ text: 'VERYLONGDESIGNATOR', x: 500, y: 400, owner: 'R1' }]; // 压 U1 本体
  const r = geo.auditDrawingGeometry(bad);
  const hit = r.findings.find((f) => f.type === 'text-envelope-collision');
  assert.ok(hit && hit.evidence === 'UNMEASURED', JSON.stringify(r.findings));
  const wireHit = goodDrawing();
  wireHit.texts = [{ text: 'SIG', x: 330, y: 430, owner: 'U1' }]; // 压 SIG 竖线
  assert.ok(geo.auditDrawingGeometry(wireHit).findings.some((f) => f.type === 'text-envelope-collision' && f.net === 'SIG'));
});

test('6 独立几何原语：参数化裁剪/投影参数/字符类别宽表', () => {
  const iv = geo.clipParameterInterval(0, 50, 100, 50, { minX: 40, maxX: 60, minY: 0, maxY: 100 });
  assert.ok(Math.abs(iv.t0 - 0.4) < 1e-9 && Math.abs(iv.t1 - 0.6) < 1e-9);
  assert.strictEqual(geo.clipParameterInterval(0, 150, 100, 150, { minX: 40, maxX: 60, minY: 0, maxY: 100 }), null);
  const proj = geo.projectionOnSegment(50, 51, 0, 50, 100, 50, 1.5);
  assert.strictEqual(proj.onLine, true);
  assert.strictEqual(geo.projectionOnSegment(150, 50, 0, 50, 100, 50, 1.5).onLine, false, '延长线上不算压线');
  const narrow = geo.glyphRunEnvelope('iiii', 0, 0);
  const wide = geo.glyphRunEnvelope('MMMM', 0, 0);
  assert.ok(wide.width > narrow.width * 2, '宽字符包络应显著宽于窄字符（与生成器每字符7单位口径不同）');
  assert.strictEqual(narrow.evidence, 'UNMEASURED');
});

test('7 grep 证明：校验器函数名在生成器 sch_from_spec.js 中零出现（无共享几何函数）', () => {
  const checkerSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'sch_geometry_check.js'), 'utf8');
  const generatorSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'js', 'sch_from_spec.js'), 'utf8');
  const fnNames = Array.from(checkerSrc.matchAll(/^function\s+([A-Za-z_$][\w$]*)\s*\(/gm)).map((m) => m[1]);
  assert.ok(fnNames.length >= 5, '校验器函数清单：' + fnNames.join(','));
  for (const name of fnNames) {
    // 生成器只许通过 SCH_GEOMETRY.<name> 调用校验器（钩子），不许定义同名函数（共享实现）
    assert.ok(!new RegExp('function\\s+' + name + '\\s*\\(').test(generatorSrc), '共享函数定义泄漏：' + name + ' 在生成器中有定义');
    const bareCalls = generatorSrc.split(name).length - 1;
    const hookCalls = generatorSrc.split('SCH_GEOMETRY.' + name).length - 1;
    assert.strictEqual(bareCalls, hookCalls, name + ' 在生成器中只能以 SCH_GEOMETRY. 钩子形式出现');
  }
  // 反向：生成器标志性几何函数名也不出现在校验器中
  for (const name of ['segmentIntersectsBox', 'pointSegmentDistance', 'estimatedAttributeBoxes', 'annotationBox', 'boxesOverlap', 'componentFullBox']) {
    assert.ok(!checkerSrc.includes(name), '校验器引用了生成器几何函数：' + name);
  }
  console.log('  grep proof: checker functions [' + fnNames.join(', ') + '] absent from sch_from_spec.js');
});

(async () => {
  for (const t of tests) {
    try { await t.fn(); passed += 1; console.log('ok - ' + t.name); }
    catch (e) { console.error('FAIL - ' + t.name + ': ' + (e && e.stack || e)); process.exitCode = 1; }
  }
  console.log('SCH GEOMETRY: ' + passed + '/' + tests.length + ' passed');
  if (passed !== tests.length) process.exitCode = 1;
})();
