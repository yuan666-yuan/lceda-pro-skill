#!/usr/bin/env node
// lceda-pro skill / pcb_river_route.js (v5.9.3) — 声明式平行河道与孤立接地离线生成器（零依赖 Node）
// 用途：把 scripts/lib/route_river_kit.js 封装为正式 CLI/模块工具，直接消费 pcb_inspect / pcb_route_plan 快照，
//       通过 "U2.41" -> "J1.5" 焊盘引用自动解析真实坐标（彻底杜绝手写临时胶水脚本引入的坐标笔误/漏线/重线），
//       同时执行 0.01mil 连续几何校验、同网环路拦截、跨层正交检查与起终点连通锚定校验，输出可直接喂给 pcb_route 的 JSON。
//
// 用户硬红线：
//   - 绝不调用嘉立创官方 autoLayout / autoRouting / startAutoRouting / ULTRA_FAST，不碰 eda.* 画布 API；
//   - 纯离线确定性数学/几何计算，落盘仍须经 pcb_route(dryRun:true) + 人工确认。
//
// 用法：
//   node scripts/js/pcb_river_route.js <spec.json> [--inspect <inspect_or_plan.json>] [--out <route_args.json>]
'use strict';

const fs = require('fs');
const path = require('path');
const kit = require('../lib/route_river_kit.js');

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function extractBoardFromSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const root = raw.data && typeof raw.data === 'object' ? raw.data : raw;
  const rc = root.routeContext && typeof root.routeContext === 'object' ? root.routeContext : root;
  const padsRaw = Array.isArray(rc.pads) ? rc.pads : (Array.isArray(root.pads) ? root.pads : []);
  const linesRaw = Array.isArray(rc.lines) ? rc.lines : (Array.isArray(root.lines) ? root.lines : []);
  const viasRaw = Array.isArray(rc.vias) ? rc.vias : (Array.isArray(root.vias) ? root.vias : []);
  const keepoutsRaw = Array.isArray(rc.keepouts) ? rc.keepouts : (Array.isArray(root.keepouts) ? root.keepouts : []);
  const boardBox = rc.boardBox || (root.board && root.board.boardBox) || root.boardBox || null;
  return {
    boardBox,
    pads: padsRaw.map((p) => ({
      id: p.id || p.primitiveId || null,
      des: String(p.des || p.designator || p.comp || ''),
      pad: String(p.pad || p.padNumber || p.number || ''),
      net: String(p.net || ''),
      x: num(p.x, 0),
      y: num(p.y, 0),
      width: num(p.width, num(p.w, p.box ? (p.box.maxX - p.box.minX) : 20)),
      height: num(p.height, num(p.h, p.box ? (p.box.maxY - p.box.minY) : 20)),
      box: p.box || null,
      layer: num(p.layer, 1),
      layerIds: Array.isArray(p.layerIds) ? p.layerIds : null,
      hole: num(p.hole, num(p.holeDiameter, 0)),
      isThroughHole: p.isThroughHole === true,
    })),
    lines: linesRaw,
    vias: viasRaw,
    keepouts: keepoutsRaw,
  };
}

function buildPadIndex(pads) {
  const byKey = new Map();
  for (const p of pads || []) {
    const key = String(p.des || p.designator || p.comp || '') + '.' + String(p.pad || p.padNumber || p.number || '');
    if (key !== '.') byKey.set(key, p);
  }
  return byKey;
}

function resolveEndpoint(ref, expectedNet, padIndex, ctxLabel) {
  if (Array.isArray(ref) && ref.length >= 2) {
    const x = Number(ref[0]), y = Number(ref[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { ok: false, error: { type: 'invalid-coord', context: ctxLabel, ref } };
    }
    return { ok: true, point: [x, y], pad: null };
  }
  if (typeof ref === 'string') {
    const pad = padIndex.get(ref.trim());
    if (!pad) return { ok: false, error: { type: 'pad-not-found', context: ctxLabel, ref } };
    if (expectedNet && pad.net && pad.net !== expectedNet) {
      return { ok: false, error: { type: 'pad-net-mismatch', context: ctxLabel, ref, expectedNet, actualNet: pad.net } };
    }
    return { ok: true, point: [pad.x, pad.y], pad };
  }
  if (ref && typeof ref === 'object') {
    if (ref.des != null || ref.designator != null || ref.comp != null) {
      const key = String(ref.des || ref.designator || ref.comp) + '.' + String(ref.pad || ref.padNumber || ref.number || '');
      const pad = padIndex.get(key);
      if (!pad) return { ok: false, error: { type: 'pad-not-found', context: ctxLabel, ref: key } };
      if (expectedNet && pad.net && pad.net !== expectedNet) {
        return { ok: false, error: { type: 'pad-net-mismatch', context: ctxLabel, ref: key, expectedNet, actualNet: pad.net } };
      }
      return { ok: true, point: [pad.x, pad.y], pad };
    }
    if (Number.isFinite(Number(ref.x)) && Number.isFinite(Number(ref.y))) {
      return { ok: true, point: [Number(ref.x), Number(ref.y)], pad: null };
    }
  }
  return { ok: false, error: { type: 'invalid-endpoint', context: ctxLabel, ref } };
}

function generate(spec, externalBoard) {
  if (!spec || typeof spec !== 'object') {
    return { ok: false, tool: 'pcb_river_route', code: 'INVALID_SPEC', message: 'spec 必须是 JSON 对象', errors: [{ type: 'invalid-spec' }] };
  }
  const board = extractBoardFromSnapshot(externalBoard || spec.board || spec.inspect || spec.routePlan || null) || { boardBox: null, pads: [], lines: [], vias: [], keepouts: [] };
  const padIndex = buildPadIndex(board.pads);
  const opts = Object.assign({}, spec.options || {});

  const resolutionErrors = [];
  const allRoutes = [];
  const allVias = [];
  const riversSummary = [];

  // 1) T1 声明式手工路径（支持焊盘引用 ["U2.5", [x, y], "X1.1"]）
  for (let mi = 0; mi < (spec.manualRoutes || []).length; mi++) {
    const mr = spec.manualRoutes[mi];
    if (!mr || !mr.net || !Array.isArray(mr.points) || mr.points.length < 2) {
      resolutionErrors.push({ type: 'invalid-manual-route', index: mi });
      continue;
    }
    const pts = [];
    let bad = false;
    for (let pi = 0; pi < mr.points.length; pi++) {
      const r = resolveEndpoint(mr.points[pi], mr.net, padIndex, 'manualRoutes[' + mi + '].points[' + pi + ']');
      if (!r.ok) { resolutionErrors.push(r.error); bad = true; break; }
      pts.push(r.point);
    }
    if (!bad) {
      allRoutes.push({
        net: String(mr.net),
        layer: num(mr.layer, 1),
        widthMil: num(mr.widthMil, 6),
        points: kit.cleanPoints(pts),
      });
    }
  }
  for (const mv of spec.manualVias || []) {
    if (!mv || !mv.net) continue;
    allVias.push({
      net: String(mv.net),
      x: kit.snap(num(mv.x, 0), 2),
      y: kit.snap(num(mv.y, 0), 2),
      holeMil: num(mv.holeMil, num(mv.hole, 12)),
      diameterMil: num(mv.diameterMil, num(mv.diameter, 20)),
    });
  }

  // 2) T2 声明式平行河道（自动解析焊盘坐标并调用 kit.buildParallelRiver）
  for (let ri = 0; ri < (spec.rivers || []).length; ri++) {
    const rv = spec.rivers[ri];
    if (!rv || !Array.isArray(rv.items) || !rv.items.length) {
      resolutionErrors.push({ type: 'empty-river', index: ri, name: rv && rv.name || null });
      continue;
    }
    const resolvedItems = [];
    let okRiver = true;
    for (let ii = 0; ii < rv.items.length; ii++) {
      const it = rv.items[ii];
      const rf = resolveEndpoint(it.from, it.net, padIndex, 'rivers[' + ri + '].items[' + ii + '].from');
      const rt = resolveEndpoint(it.to, it.net, padIndex, 'rivers[' + ri + '].items[' + ii + '].to');
      if (!rf.ok) { resolutionErrors.push(rf.error); okRiver = false; continue; }
      if (!rt.ok) { resolutionErrors.push(rt.error); okRiver = false; continue; }
      const inferredNet = it.net || (rf.pad && rf.pad.net) || (rt.pad && rt.pad.net) || '';
      if (!inferredNet) {
        resolutionErrors.push({ type: 'missing-net', context: 'rivers[' + ri + '].items[' + ii + ']' });
        okRiver = false;
        continue;
      }
      resolvedItems.push(Object.assign({}, it, { net: String(inferredNet), from: rf.point, to: rt.point }));
    }
    if (!okRiver) continue;
    const built = kit.buildParallelRiver(Object.assign({}, rv, { items: resolvedItems }));
    if (!built.ok) {
      resolutionErrors.push({ type: 'river-build-failed', index: ri, name: rv.name || null, code: built.code });
      continue;
    }
    for (const r of built.routes) allRoutes.push(r);
    for (const v of built.vias) allVias.push(v);
    riversSummary.push({
      name: rv.name || ('river_' + (ri + 1)),
      orientation: rv.orientation === 'horizontal' ? 'horizontal' : 'vertical',
      layer: num(rv.layer, 1),
      nets: resolvedItems.length,
      routes: built.routes.length,
      vias: built.vias.length,
      lanes: built.lanes,
    });
  }

  // 3) 可选孤立 SMD GND 焊盘逃逸搜孔
  let gndEscape = null;
  if (Array.isArray(spec.isolatedGndPads) && spec.isolatedGndPads.length) {
    const targets = [];
    for (let gi = 0; gi < spec.isolatedGndPads.length; gi++) {
      const raw = spec.isolatedGndPads[gi];
      if (typeof raw === 'string') {
        const pad = padIndex.get(raw.trim());
        if (!pad) { resolutionErrors.push({ type: 'pad-not-found', context: 'isolatedGndPads[' + gi + ']', ref: raw }); continue; }
        targets.push(pad);
      } else if (raw && typeof raw === 'object') {
        targets.push(raw);
      }
    }
    const existingWithBatch = Object.assign({}, board, {
      lines: (board.lines || []).concat(allRoutes.flatMap((r) => {
        const segs = [];
        for (let k = 1; k < r.points.length; k++) {
          segs.push({ net: r.net, layer: r.layer, width: r.widthMil, x1: r.points[k - 1][0], y1: r.points[k - 1][1], x2: r.points[k][0], y2: r.points[k][1] });
        }
        return segs;
      })),
      vias: (board.vias || []).concat(allVias),
    });
    gndEscape = kit.solveIsolatedGndPads(existingWithBatch, targets, spec.isolatedGndOptions || {});
    for (const r of gndEscape.routes) allRoutes.push(r);
    for (const v of gndEscape.vias) allVias.push(v);
  }

  // 4) 0.01mil 连续几何校验 + 同网环路拦截 + 跨层正交 + 可选起终点连通校验
  const verifyOpts = Object.assign({
    checkSameNetLoops: true,
    checkCrossLayerOrthogonal: true,
    checkEndpoints: board.pads.length > 0 && opts.checkEndpoints !== false,
  }, opts);
  const verification = kit.verifyBatchGeometry(board, allRoutes, allVias, verifyOpts);
  const errors = resolutionErrors.concat(verification.errors || []);
  const gndFailed = gndEscape && gndEscape.failed && gndEscape.failed.length ? gndEscape.failed : [];
  const ok = errors.length === 0 && gndFailed.length === 0;

  return {
    ok,
    tool: 'pcb_river_route',
    code: ok ? 'OK' : (resolutionErrors.length ? 'ENDPOINT_RESOLUTION_ERROR' : 'GEOMETRY_VERIFICATION_FAILED'),
    message: ok
      ? '平行河道生成并通过离线 0.01mil 校验：' + allRoutes.length + ' 条路径 / ' + allVias.length + ' 个过孔（请再经 pcb_route dryRun:true + 人工确认落线）'
      : '离线生成/校验发现 ' + errors.length + ' 项错误' + (gndFailed.length ? '、' + gndFailed.length + ' 个孤立 GND 焊盘未解出' : ''),
    manualOnly: true,
    autoLayoutUsed: false,
    autoRoutingUsed: false,
    riversSummary,
    gndEscape: gndEscape ? { solved: gndEscape.solved, failed: gndEscape.failed } : null,
    verification: {
      ok: verification.ok,
      errors,
      warnings: verification.warnings || [],
      stats: verification.stats,
    },
    pcbRoutePayload: {
      dryRun: true,
      confirmed: false,
      routes: allRoutes,
      vias: allVias,
    },
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { generate, extractBoardFromSnapshot, resolveEndpoint };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: node scripts/js/pcb_river_route.js <spec.json> [--inspect <inspect_or_plan.json>] [--out <pcb_route_args.json>]');
    process.exit(0);
  }
  const specFile = argv[0];
  let inspectFile = null, outFile = null;
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--inspect' && argv[i + 1]) { inspectFile = argv[++i]; }
    else if (argv[i] === '--out' && argv[i + 1]) { outFile = argv[++i]; }
  }
  const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  const extBoard = inspectFile ? JSON.parse(fs.readFileSync(inspectFile, 'utf8')) : null;
  const res = generate(spec, extBoard);
  if (outFile) {
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(res.pcbRoutePayload, null, 2), 'utf8');
  }
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  if (!res.ok) process.exitCode = 1;
}
