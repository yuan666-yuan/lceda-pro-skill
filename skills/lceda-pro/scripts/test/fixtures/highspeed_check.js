// lceda-pro skill / highspeed_check.js (v3.7) — 高速总线离线检查（纯函数，不依赖画布）
//
// 用途：给 pcb_review 的 data.highSpeedMetrics / findings 提供数据，也可独立 node 运行：
//   node scripts/js/highspeed_check.js input.json > report.json
//
// 输入（JSON）：
// {
//   "segments": [{net,layer,x1,y1,x2,y2,width}],
//   "vias":     [{net,x,y,diameter}],
//   "busGroups":[ {id, nets:[...], maxDeltaMil?:200, viaLengthMil?:20} ],
//   "diffPairs":[ {name, pNet, nNet, maxSkewMil?:20, pitchMil?:10,
//                  spacingToleranceMil?:2, spacingJumpMil?:5, maxSpacingJumps?:0} ],
//   "clockNets":[ {net, maxLengthMil?:4000, maxVias?:2, spacingFactor?:3} ],
//   "options":   {viaLengthMil:20, busMaxLengthDeltaMil:200, diffPairMaxSkewMil:20,
//                 clockMaxLengthMil:4000, clockMaxVias:2, clockSpacingFactor:3, sampleStepMil:5}
// }
//
// 输出 {findings:[...], metrics:{busGroups,...,diffPairs,...,clockNets...},
//       summary:{byCategory, errorCategories, totalFindings, passed}}
// finding 的形状与 pcb_review 现有 31 项一致（category / severity / message + 数值字段），
// 新增 3 个 category：busLength / diffPairHighSpeed / clockNet。
//
// 阈值默认值来源（也写进 CHANGES-v3.7.md）：
//   - busMaxLengthDeltaMil=200、diffPairMaxSkewMil=20：用户 v3.7 任务明确给定；
//   - viaLengthMil=20（每孔折算）、diffPairSpacingToleranceMil=2、spacingJumpMil=5、
//     maxSpacingJumps=0、sampleStepMil=5：本 skill 的保守默认（可在 options/组里覆盖）；
//   - clockMaxLengthMil=4000、clockMaxVias=2、clockSpacingFactor=3：沿用 review 的
//     highSpeedMaxVias=2 / highSpeedSpacingFactor=3 口径的保守默认，不是 JEDEC 硬指标，
//     必须按器件手册/协议/实际板子覆盖。
'use strict';

const DEFAULTS = {
  viaLengthMil: 20,
  busMaxLengthDeltaMil: 200,
  diffPairMaxSkewMil: 20,
  diffPairSpacingToleranceMil: 2,
  diffPairSpacingJumpMil: 5,
  diffPairMaxSpacingJumps: 0,
  diffPairPitchMil: 0, // 0 = 未给目标间距：只报测量值，不判平均间距
  clockMaxLengthMil: 4000,
  clockMaxVias: 2,
  clockSpacingFactor: 3,
  sampleStepMil: 5,
};

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p == null ? 2 : p)) / 10 ** (p == null ? 2 : p);

function distPointSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// 两个线段的最小距离（足够用于启发式检查；端点采样 + 相交判定）
function segSegDist(a, b) {
  // 共线/相交粗略判定：如果任一端点在对方上为 0，再用端点-线段距离取最小
  const d = Math.min(
    distPointSeg(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2),
    distPointSeg(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2),
    distPointSeg(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2),
    distPointSeg(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2)
  );
  // 相交（proper intersection）→ 0（用方向叉积）
  const d1x = a.x2 - a.x1, d1y = a.y2 - a.y1;
  const d2x = b.x2 - b.x1, d2y = b.y2 - b.y1;
  const cross = d1x * d2y - d1y * d2x;
  if (Math.abs(cross) > 1e-9) {
    const t = ((b.x1 - a.x1) * d2y - (b.y1 - a.y1) * d2x) / cross;
    const u = ((b.x1 - a.x1) * d1y - (b.y1 - a.y1) * d1x) / cross;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return d;
}

function measureNetLengths(segments, vias, viaLengthMil) {
  const viaLen = num(viaLengthMil, DEFAULTS.viaLengthMil);
  const out = {};
  for (const s of segments || []) {
    if (!s.net) continue;
    const o = out[s.net] || (out[s.net] = { lengthMil: 0, viaCount: 0 });
    o.lengthMil += Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  }
  for (const v of vias || []) {
    if (!v.net) continue;
    const o = out[v.net] || (out[v.net] = { lengthMil: 0, viaCount: 0 });
    o.viaCount += 1;
  }
  for (const k of Object.keys(out)) {
    out[k].lengthWithViasMil = out[k].lengthMil + out[k].viaCount * viaLen;
    out[k].lengthMil = round(out[k].lengthMil, 2);
    out[k].lengthWithViasMil = round(out[k].lengthWithViasMil, 2);
  }
  return out;
}

// 对差分对：沿 P 线每 sampleStepMil 采一点，量到 N 线的最短中心距，
// 统计平均间距 + 相邻采样点间距突变数。
function measureDiffPair(pNet, nNet, segs, options) {
  const step = Math.max(0.5, num(options.sampleStepMil, DEFAULTS.sampleStepMil));
  const pSegs = (segs || []).filter((s) => s.net === pNet);
  const nSegs = (segs || []).filter((s) => s.net === nNet);
  if (!pSegs.length || !nSegs.length) return { avgSpacingMil: null, spacingJumps: 0, samples: 0, maxSpacingMil: null, minSpacingMil: null };
  let sum = 0, count = 0, jumps = 0, minGap = Infinity, maxGap = 0;
  const jumpMil = Math.max(0.01, num(options.diffPairSpacingJumpMil, DEFAULTS.diffPairSpacingJumpMil));
  const pitch = num(options.diffPairPitchMil, 0);
  let inBad = false;
  for (const ps of pSegs) {
    const len = Math.hypot(ps.x2 - ps.x1, ps.y2 - ps.y1);
    const n = Math.max(1, Math.ceil(len / step));
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = ps.x1 + (ps.x2 - ps.x1) * t, y = ps.y1 + (ps.y2 - ps.y1) * t;
      let g = Infinity;
      for (const ns of nSegs) g = Math.min(g, distPointSeg(x, y, ns.x1, ns.y1, ns.x2, ns.y2));
      sum += g; count++;
      if (g < minGap) minGap = g;
      if (g > maxGap) maxGap = g;
      if (pitch > 0) {
        // 有目标 pitch：偏离 pitch 超过 jumpMil 的连续采样段 = 一处“间距突变/不均匀段”
        const bad = Math.abs(g - pitch) > jumpMil;
        if (bad && !inBad) jumps++;
        inBad = bad;
      } else if (prev != null && Math.abs(g - prev) > jumpMil) jumps++;
      prev = g;
    }
  }
  return {
    avgSpacingMil: count ? round(sum / count, 2) : null,
    spacingJumps: jumps,
    samples: count,
    maxSpacingMil: count ? round(maxGap, 2) : null,
    minSpacingMil: count ? round(minGap, 2) : null,
  };
}

function normalizeBusGroups(data) {
  const raw = data.busGroups;
  return Array.isArray(raw) ? raw : [];
}
function normalizeDiffPairs(data) {
  let raw = data.diffPairs;
  if (!raw) return [];
  if (!Array.isArray(raw)) raw = Object.values(raw);
  return raw.map((p) => {
    if (typeof p === 'string') return { name: p, pNet: p.split('/')[0], nNet: p.split('/')[1] };
    const pNet = p.pNet || p.p || p.pNetName || p.positiveNet || '';
    const nNet = p.nNet || p.n || p.nNetName || p.negativeNet || '';
    return Object.assign({}, p, { name: p.name || (pNet + '/' + nNet), pNet, nNet });
  }).filter((p) => p.pNet && p.nNet);
}
function normalizeClocks(data) {
  let raw = data.clockNets || data.clocks || [];
  if (!Array.isArray(raw)) raw = Object.values(raw);
  return raw.map((c) => (typeof c === 'string' ? { net: c } : c)).filter((c) => c && c.net);
}

function runHighSpeedChecks(data) {
  const input = data || {};
  const opts = Object.assign({}, DEFAULTS, input.options || {});
  const segs = input.segments || input.segs || [];
  const vias = input.vias || [];
  const lengths = measureNetLengths(segs, vias, opts.viaLengthMil);
  const findings = [];
  const metrics = { busGroups: [], diffPairs: [], clockNets: [] };

  for (const g of normalizeBusGroups(input)) {
    const nets = (g.nets || g.netNames || []).map(String);
    const viaLen = num(g.viaLengthMil, opts.viaLengthMil);
    const thr = num(g.maxDeltaMil, num(g.maxLengthDeltaMil, opts.busMaxLengthDeltaMil));
    const present = nets.filter((n) => lengths[n]);
    const missing = nets.filter((n) => !lengths[n]);
    const rows = present.map((n) => ({
      net: n,
      lengthMil: lengths[n].lengthMil,
      viaCount: lengths[n].viaCount,
      lengthWithViasMil: round(lengths[n].lengthMil + lengths[n].viaCount * viaLen, 2),
    })).sort((a, b) => a.lengthWithViasMil - b.lengthWithViasMil);
    const m = {
      id: g.id || g.name || 'bus', nets, present, missing,
      viaLengthMil: viaLen, thresholdMil: thr,
      maxDeltaMil: rows.length ? round(rows[rows.length - 1].lengthWithViasMil - rows[0].lengthWithViasMil, 2) : null,
      maxNet: rows.length ? rows[rows.length - 1].net : null,
      minNet: rows.length ? rows[0].net : null,
      lengths: rows, withinTolerance: true,
    };
    if (rows.length >= 2) {
      m.withinTolerance = m.maxDeltaMil <= thr + 1e-6;
      if (!m.withinTolerance) {
        findings.push({
          category: 'busLength', severity: 'error', check: 'busLength', group: m.id,
          nets, maxNet: m.maxNet, minNet: m.minNet,
          maxLengthMil: rows[rows.length - 1].lengthWithViasMil, minLengthMil: rows[0].lengthWithViasMil,
          maxDeltaMil: m.maxDeltaMil, thresholdMil: thr,
          message: '总线组 ' + m.id + ' 组内最大长度差 ' + m.maxDeltaMil + 'mil > 阈值 ' + thr + 'mil：最长 ' + m.maxNet + '=' + rows[rows.length - 1].lengthWithViasMil + 'mil，最短 ' + m.minNet + '=' + rows[0].lengthWithViasMil + 'mil',
        });
      }
    }
    metrics.busGroups.push(m);
  }

  for (const pair of normalizeDiffPairs(input)) {
    const pNet = pair.pNet, nNet = pair.nNet;
    const p = lengths[pNet], n = lengths[nNet];
    const viaLen = num(pair.viaLengthMil, opts.viaLengthMil);
    const pLen = p ? round(p.lengthMil + p.viaCount * viaLen, 2) : null;
    const nLen = n ? round(n.lengthMil + n.viaCount * viaLen, 2) : null;
    const skew = pLen != null && nLen != null ? round(Math.abs(pLen - nLen), 2) : null;
    const maxSkew = num(pair.maxSkewMil, opts.diffPairMaxSkewMil);
    const pitch = num(pair.pitchMil, opts.diffPairPitchMil);
    const tol = num(pair.spacingToleranceMil, opts.diffPairSpacingToleranceMil);
    const geo = measureDiffPair(pNet, nNet, segs, Object.assign({}, opts, {
      diffPairSpacingJumpMil: num(pair.spacingJumpMil, opts.diffPairSpacingJumpMil),
      diffPairPitchMil: pitch,
    }));
    const maxJumps = num(pair.maxSpacingJumps, opts.diffPairMaxSpacingJumps);
    const m = Object.assign({
      name: pair.name || (pNet + '/' + nNet), pair: pair.name || (pNet + '/' + nNet), pNet, nNet,
      pLengthMil: pLen, nLengthMil: nLen, skewMil: skew, thresholdMil: maxSkew,
      pitchMil: pitch || null, spacingToleranceMil: tol,
      maxSpacingJumps: maxJumps, spacingJumpMil: num(pair.spacingJumpMil, opts.diffPairSpacingJumpMil),
      withinSkew: skew != null ? skew <= maxSkew + 1e-6 : null,
      withinAvgSpacing: (pitch > 0 && geo.avgSpacingMil != null) ? Math.abs(geo.avgSpacingMil - pitch) <= tol + 1e-6 : null,
      withinJumps: geo.spacingJumps <= maxJumps,
    }, geo);
    m.withinTolerance = (m.withinSkew !== false) && (m.withinAvgSpacing !== false) && m.withinJumps;

    if (skew != null && skew > maxSkew + 1e-6) {
      findings.push({
        category: 'diffPairHighSpeed', severity: 'error', check: 'diffPairHighSpeed', subType: 'lengthSkew',
        pair: m.name, pNet, nNet, pLengthMil: pLen, nLengthMil: nLen,
        skewMil: skew, thresholdMil: maxSkew,
        message: '差分对 ' + m.name + ' 对内长度差 ' + skew + 'mil > 阈值 ' + maxSkew + 'mil（P=' + pLen + '，N=' + nLen + '，含过孔折算 ' + viaLen + 'mil/孔）',
      });
    }
    if (pitch > 0 && geo.avgSpacingMil != null && Math.abs(geo.avgSpacingMil - pitch) > tol + 1e-6) {
      findings.push({
        category: 'diffPairHighSpeed', severity: 'error', check: 'diffPairHighSpeed', subType: 'averageSpacing',
        pair: m.name, pNet, nNet, avgSpacingMil: geo.avgSpacingMil, pitchMil: pitch, toleranceMil: tol,
        minSpacingMil: geo.minSpacingMil, maxSpacingMil: geo.maxSpacingMil,
        message: '差分对 ' + m.name + ' 平均中心间距 ' + geo.avgSpacingMil + 'mil 偏离目标 ' + pitch + 'mil（容差 ±' + tol + 'mil）',
      });
    }
    if (geo.spacingJumps > maxJumps) {
      findings.push({
        category: 'diffPairHighSpeed', severity: 'error', check: 'diffPairHighSpeed', subType: 'spacingJump',
        pair: m.name, pNet, nNet, spacingJumps: geo.spacingJumps, maxSpacingJumps: maxJumps,
        spacingJumpMil: m.spacingJumpMil, avgSpacingMil: geo.avgSpacingMil,
        message: '差分对 ' + m.name + ' 间距突变 ' + geo.spacingJumps + ' 处 > 允许 ' + maxJumps + '（相邻采样点中心距变化 > ' + m.spacingJumpMil + 'mil）',
      });
    }
    metrics.diffPairs.push(m);
  }

  for (const c of normalizeClocks(input)) {
    const net = String(c.net);
    const L = lengths[net];
    const viaLen = num(c.viaLengthMil, opts.viaLengthMil);
    const lenWithVias = L ? round(L.lengthMil + L.viaCount * viaLen, 2) : null;
    const maxLen = num(c.maxLengthMil, opts.clockMaxLengthMil);
    const maxVias = num(c.maxVias, opts.clockMaxVias);
    const factor = num(c.spacingFactor, opts.clockSpacingFactor);
    const cSegs = segs.filter((s) => s.net === net);
    const width = cSegs.length ? Math.max.apply(null, cSegs.map((s) => num(s.width, 6))) : 6;
    let minCenter = Infinity, partner = null;
    for (const a of cSegs) {
      for (const b of segs) {
        if (b.net === net) continue;
        if (a.layer !== b.layer) continue;
        const d = segSegDist(a, b);
        if (d < minCenter) { minCenter = d; partner = b.net; }
      }
    }
    const required = round(width * factor, 2);
    const m = {
      net, lengthMil: lenWithVias, rawLengthMil: L ? L.lengthMil : null,
      viaCount: L ? L.viaCount : null, viaLengthMil: viaLen,
      maxLengthMil: maxLen, maxVias, widthMil: width, spacingFactor: factor,
      minCenterSpacingMil: isFinite(minCenter) ? round(minCenter, 2) : null,
      nearestNet: partner, requiredCenterSpacingMil: required,
      withinLength: lenWithVias != null ? lenWithVias <= maxLen + 1e-6 : null,
      withinVias: L ? L.viaCount <= maxVias : null,
      withinSpacing: isFinite(minCenter) ? minCenter >= required - 1e-6 : true,
    };
    m.withinTolerance = (m.withinLength !== false) && (m.withinVias !== false) && m.withinSpacing;
    if (m.withinLength === false) {
      findings.push({ category: 'clockNet', severity: 'error', check: 'clockNet', subType: 'length', net, lengthMil: lenWithVias, maxLengthMil: maxLen, message: '时钟网 ' + net + ' 长度 ' + lenWithVias + 'mil（含过孔折算）> 上限 ' + maxLen + 'mil' });
    }
    if (m.withinVias === false) {
      findings.push({ category: 'clockNet', severity: 'error', check: 'clockNet', subType: 'viaCount', net, viaCount: L.viaCount, maxVias, message: '时钟网 ' + net + ' 过孔数 ' + L.viaCount + ' > 上限 ' + maxVias });
    }
    if (m.withinSpacing === false) {
      findings.push({ category: 'clockNet', severity: 'error', check: 'clockNet', subType: 'spacing', net, minCenterSpacingMil: m.minCenterSpacingMil, requiredCenterSpacingMil: required, nearestNet: partner, widthMil: width, spacingFactor: factor, message: '时钟网 ' + net + ' 与相邻网 ' + partner + ' 最小中心间距 ' + m.minCenterSpacingMil + 'mil < ' + factor + 'W = ' + required + 'mil' });
    }
    metrics.clockNets.push(m);
  }

  const byCategory = {};
  let errors = 0;
  for (const f of findings) { byCategory[f.category] = (byCategory[f.category] || 0) + 1; if (f.severity === 'error') errors++; }
  return {
    findings,
    metrics,
    summary: { byCategory, errorCategories: Object.keys(byCategory), totalFindings: findings.length, errors, passed: errors === 0 },
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runHighSpeedChecks, measureNetLengths, measureDiffPair, segSegDist, distPointSeg, DEFAULTS };
}
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  const fs = require('fs');
  const file = process.argv[2];
  const raw = file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8');
  const out = runHighSpeedChecks(JSON.parse(raw));
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  process.exitCode = out.summary.passed ? 0 : 1;
}
