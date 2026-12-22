// placement_benchmark.js — v5.7 布局基准：4 块固定合成板，支持对 v5.6 源码做同输入对照。
// 运行：node scripts/test/placement_benchmark.js --baseline <v5.6/pcb_place.js> [--json] [--gate]
// 不启动 EDA、不联网、零第三方依赖。HPWL/交叉/重叠来自工具；拥塞由本文件独立复核。
'use strict';

const path = require('path');
const { performance } = require('perf_hooks');
const h = require('./v57_placement.mock.js');

const CURRENT = path.join(__dirname, '..', 'js', 'pcb_place.js');
const CELL = 200, PITCH = 12, CROSS_PENALTY = 45, CONG_MAX_WEIGHT = 120, CONG_MEAN_WEIGHT = 20;

function buildDenseQfp() {
  const s = h.makeState(1800, 1400);
  const specs = [];
  for (let i = 0; i < 4; i += 1) {
    specs.push({ net: 'L' + i, dx: -100, dy: -75 + i * 50 });
    specs.push({ net: 'R' + i, dx: 100, dy: -75 + i * 50 });
    specs.push({ net: 'T' + i, dx: -75 + i * 50, dy: 100 });
    specs.push({ net: 'B' + i, dx: -75 + i * 50, dy: -100 });
  }
  addQfpPeripherals(s, specs);
  return s;
}

function addQfpPeripherals(s, specs) {
  h.addComponent(s, { designator: 'U1', x: 900, y: 700, w: 200, h: 200,
    pads: specs.map((p, i) => ({ number: i + 1, net: p.net, dx: p.dx, dy: p.dy })) });
  // 外设故意按反向/错侧散布，给 IC 旋转和局部搜索留下可量化优化空间。
  for (let i = 0; i < specs.length; i += 1) {
    const p = specs[(i * 7) % specs.length];
    const side = i % 4;
    const x = side === 0 ? 220 : (side === 1 ? 1580 : 300 + (i % 8) * 170);
    const y = side === 2 ? 120 : (side === 3 ? 1280 : 180 + (i % 8) * 140);
    h.addComponent(s, { designator: 'R' + (i + 1), x, y, w: 34, h: 18, pads: [
      { number: 1, net: p.net, dx: -17, dy: 0 }, { number: 2, net: 'NC_R' + i, dx: 17, dy: 0 },
    ] });
  }
}

function buildConnectorBus() {
  const s = h.makeState(1800, 1400);
  const upads = [], jpads = [];
  for (let i = 0; i < 8; i += 1) {
    upads.push({ number: i + 1, net: 'BUS' + i, dx: 80, dy: -140 + i * 40 });
    jpads.push({ number: i + 1, net: 'BUS' + i, dx: -30, dy: 140 - i * 40 });
  }
  h.addComponent(s, { designator: 'U1', x: 700, y: 700, w: 160, h: 360, lock: true, pads: upads });
  h.addComponent(s, { designator: 'J1', x: 1530, y: 700, w: 60, h: 340, pads: jpads });
  for (let i = 0; i < 8; i += 1) {
    h.addComponent(s, { designator: 'R' + (i + 1), x: 250 + i * 90, y: 160 + (i % 3) * 70, w: 30, h: 16, pads: [
      { number: 1, net: 'BUS' + i, dx: -15, dy: 0 }, { number: 2, net: 'NC' + i, dx: 15, dy: 0 },
    ] });
  }
  return s;
}

function buildDecouplingCluster() {
  const s = h.buildClusterBoard();
  // 再加一颗固定 IC 和第二组去耦，形成两个竞争锚点。
  h.addComponent(s, { designator: 'U2', x: 260, y: 500, w: 100, h: 100, lock: true, pads: [
    { number: 1, net: 'VCC_3V3', dx: 50, dy: 0 }, { number: 2, net: 'GND', dx: -50, dy: 0 },
  ] });
  return s;
}

function buildCongested() {
  const s = h.buildCongestionBoard();
  h.addComponent(s, { designator: 'J2', x: 1260, y: 600, w: 60, h: 300, lock: true, pads: [
    { number: 1, net: 'SIG0', dx: -30, dy: -100 }, { number: 2, net: 'SIG1', dx: -30, dy: -60 },
    { number: 3, net: 'SIG2', dx: -30, dy: -20 }, { number: 4, net: 'SIG3', dx: -30, dy: 20 },
  ] });
  return s;
}

function buildBoards() {
  return [
    { id: 'dense-qfp', build: buildDenseQfp },
    { id: 'connector-bus', build: buildConnectorBus },
    { id: 'decoupling-cluster', build: buildDecouplingCluster },
    { id: 'congested-2layer', build: buildCongested },
  ];
}

function benchArgs() {
  return h.args({
    iterations: 45, restarts: 4, topK: 3, seed: 12345,
    refinement: { enabled: true, iterations: 260, maxTimeMs: 10000, cooling: 0.985, translationRadiusMil: 100 },
  });
}

function rot(dx, dy, rotation) {
  const k = ((rotation % 360) + 360) % 360;
  if (k === 90) return { x: -dy, y: dx };
  if (k === 180) return { x: -dx, y: -dy };
  if (k === 270) return { x: dy, y: -dx };
  return { x: dx, y: dy };
}

// 独立拥塞复核：v5.6 没有 congestion 字段，也能用输出坐标计算同一口径。
function externalCongestion(state, result) {
  const moved = new Map((result.data.components || []).map((m) => [m.designator, m]));
  const comps = state.components.map((c) => {
    const m = moved.get(c.designator);
    return { c, x: m ? m.to.x : c.x, y: m ? m.to.y : c.y, rotation: m ? m.to.rotation : c.rotation };
  });
  const nx = Math.ceil(state.width / CELL), ny = Math.ceil(state.height / CELL), bins = [];
  for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) bins.push({ x, y, demand: 0, capacity: 0 });
  const at = (x, y) => {
    const bx = Math.max(0, Math.min(nx - 1, Math.floor(x / CELL))), by = Math.max(0, Math.min(ny - 1, Math.floor(y / CELL)));
    return by * nx + bx;
  };
  const nets = new Map();
  for (const p of comps) for (const pad of p.c.pads) {
    if (!pad.net || /^GND/.test(pad.net)) continue;
    if (!nets.has(pad.net)) nets.set(pad.net, []);
    const rv = rot(pad.dx, pad.dy, p.rotation);
    nets.get(pad.net).push({ x: p.x + rv.x, y: p.y + rv.y });
  }
  for (const pads of nets.values()) {
    if (pads.length < 2 || pads.length > 8) continue;
    for (let i = 0; i + 1 < pads.length; i += 1) {
      const a = pads[i], b = pads[i + 1], len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (len < 0.001) continue;
      const touched = new Set(), samples = Math.max(1, Math.ceil(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / 100));
      for (let k = 0; k <= samples; k += 1) touched.add(at(a.x + (b.x - a.x) * k / samples, a.y + (b.y - a.y) * k / samples));
      for (const bi of touched) bins[bi].demand += len / touched.size;
    }
  }
  for (const bin of bins) {
    const rect = { minX: bin.x * CELL, minY: bin.y * CELL, maxX: Math.min(state.width, (bin.x + 1) * CELL), maxY: Math.min(state.height, (bin.y + 1) * CELL) };
    let free = 0;
    for (let layer = 1; layer <= 2; layer += 1) {
      let used = 0;
      for (const p of comps) {
        if (p.c.layer !== layer) continue;
        const swap = p.rotation % 180 !== 0, w = swap ? p.c.h : p.c.w, hh = swap ? p.c.w : p.c.h;
        const cb = { minX: p.x - w / 2, maxX: p.x + w / 2, minY: p.y - hh / 2, maxY: p.y + hh / 2 };
        used += Math.max(0, Math.min(rect.maxX, cb.maxX) - Math.max(rect.minX, cb.minX))
          * Math.max(0, Math.min(rect.maxY, cb.maxY) - Math.max(rect.minY, cb.minY));
      }
      free += Math.max(0, (rect.maxX - rect.minX) * (rect.maxY - rect.minY) - used);
    }
    bin.capacity = free / PITCH;
  }
  let max = 0, sum = 0;
  for (const b of bins) {
    b.ratio = b.demand > 0 ? b.demand / Math.max(1, b.capacity) : 0;
    max = Math.max(max, b.ratio); sum += b.ratio;
  }
  return { max, mean: bins.length ? sum / bins.length : 0 };
}

function metrics(state, result, elapsedMs) {
  if (!result.ok) return { ok: false, code: result.code, message: result.message, elapsedMs };
  const cg = externalCongestion(state, result);
  const overlap = result.data.overlap.pairs, oob = result.data.overlap.outOfBounds;
  const hpwl = result.data.hpwl.after, crossings = result.data.crossings.after;
  const comparisonCost = hpwl + CROSS_PENALTY * crossings + CONG_MAX_WEIGHT * cg.max + CONG_MEAN_WEIGHT * cg.mean + 1e9 * (overlap + oob);
  return {
    ok: true, hpwl, crossings, congestionMax: cg.max, congestionMean: cg.mean,
    overlap, outOfBounds: oob, comparisonCost, elapsedMs,
    internalCost: result.data.optimization ? result.data.optimization.cost : null,
    rotatedIcs: result.data.rotatedIcs ? result.data.rotatedIcs.length : 0,
  };
}

function rounded(m) {
  const out = Object.assign({}, m);
  for (const k of ['hpwl', 'congestionMax', 'congestionMean', 'comparisonCost', 'internalCost', 'elapsedMs']) {
    if (typeof out[k] === 'number') out[k] = Math.round(out[k] * 1000) / 1000;
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const bi = argv.indexOf('--baseline');
  const baseline = bi >= 0 ? argv[bi + 1] : null;
  const rows = [];
  for (const bd of buildBoards()) {
    const currentTool = h.loadTool(CURRENT), baselineTool = baseline ? h.loadTool(path.resolve(baseline)) : null;
    let t = performance.now();
    const curResult = await h.run(bd.build(), benchArgs(), currentTool);
    const current = rounded(metrics(bd.build(), curResult, performance.now() - t));
    let base = null, improvementPct = null;
    if (baselineTool) {
      t = performance.now();
      const baseResult = await h.run(bd.build(), benchArgs(), baselineTool);
      base = rounded(metrics(bd.build(), baseResult, performance.now() - t));
      if (base.ok && current.ok) improvementPct = Math.round((base.comparisonCost - current.comparisonCost) / base.comparisonCost * 10000) / 100;
    }
    rows.push({ id: bd.id, baseline: base, current, improvementPct });
  }
  if (argv.includes('--json')) console.log(JSON.stringify({ comparisonCostFormula: 'HPWL + 45*crossings + 120*congestionMax + 20*congestionMean + 1e9*(overlap+outOfBounds)', rows }, null, 2));
  else {
    console.log('board | version | HPWL | cross | congMax | congMean | overlap | OOB | comparisonCost | ms');
    for (const r of rows) {
      for (const [ver, m] of [['v5.6', r.baseline], ['v5.7', r.current]]) {
        if (!m) continue;
        if (!m.ok) { console.log(r.id + ' | ' + ver + ' | FAILED ' + m.code); continue; }
        console.log([r.id, ver, m.hpwl, m.crossings, m.congestionMax, m.congestionMean, m.overlap, m.outOfBounds, m.comparisonCost, m.elapsedMs].join(' | '));
      }
      if (r.improvementPct != null) console.log(r.id + ' | total-cost improvement | ' + r.improvementPct + '%');
    }
  }
  const badGeometry = rows.some((r) => !r.current.ok || r.current.overlap !== 0 || r.current.outOfBounds !== 0);
  const regressions = rows.filter((r) => r.improvementPct != null && r.improvementPct < -2);
  const improved = rows.filter((r) => r.improvementPct != null && r.improvementPct >= 5).length;
  if (argv.includes('--gate') && (badGeometry || regressions.length || (baseline && improved < 2))) {
    console.error('GATE FAILED: zero-overlap/OOB=' + !badGeometry + ', >=5% improved boards=' + improved + '/4, regressions<-2%=' + regressions.length);
    process.exitCode = 2;
  }
}

if (require.main === module) main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });

module.exports = { buildBoards, externalCongestion, metrics, benchArgs };
