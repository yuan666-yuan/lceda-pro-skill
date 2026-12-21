// lceda-pro skill / pcb_route_gate.js (v5.3) — RT-13 斜线统计与 3W 平行间距离线质量门禁（零依赖 Node）
// 移植自 scripts/pcb_route_gate.py 与 scripts/pcb_spacing.py 的核心离线审查能力，无需 Python。
// 支持输入：
//   1) pcb_route_solve 输出 JSON（含 routes:[{net,layer,widthMil,points}]）
//   2) inspect_to_inventory snapshot JSON（unit:"mm", lines:[{net,layer,start_mm,end_mm,width_mm}]）
//   3) pcb_route_plan routeContext JSON（lines:[{net,layer,x1,y1,x2,y2,width}]，单位 mil）
// 用法：
//   node scripts/js/pcb_route_gate.js candidate.json [--report-mm 2.0] [--spacing-factor 3] [--min-parallel-mil 80]
'use strict';

const fs = require('fs');
const MM_PER_MIL = 0.0254;
const MIL_PER_MM = 1 / MM_PER_MIL;
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);

function normalizeSegments(raw) {
  const data = (raw && raw.value) ? raw.value : (raw && raw.data ? raw.data : raw);
  if (!data || typeof data !== 'object') throw new Error('输入必须是 JSON 对象');
  const segs = [];

  if (Array.isArray(data.routes)) {
    for (let ri = 0; ri < data.routes.length; ri++) {
      const r = data.routes[ri];
      if (!r || !Array.isArray(r.points) || r.points.length < 2) continue;
      const w = Number(r.widthMil || r.width || 6);
      for (let i = 1; i < r.points.length; i++) {
        const a = Array.isArray(r.points[i - 1]) ? { x: r.points[i - 1][0], y: r.points[i - 1][1] } : r.points[i - 1];
        const b = Array.isArray(r.points[i]) ? { x: r.points[i][0], y: r.points[i][1] } : r.points[i];
        segs.push({ id: 'r' + ri + '_' + i, net: String(r.net || ''), layer: Number(r.layer || 1), x1: Number(a.x), y1: Number(a.y), x2: Number(b.x), y2: Number(b.y), widthMil: w });
      }
    }
  }

  const lines = Array.isArray(data.lines) ? data.lines : (data.routeContext && Array.isArray(data.routeContext.lines) ? data.routeContext.lines : []);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    if (Array.isArray(l.start_mm) && Array.isArray(l.end_mm)) {
      segs.push({
        id: String(l.id || ('l' + i)),
        net: String(l.net || ''),
        layer: Number(l.layer || 1),
        x1: Number(l.start_mm[0]) * MIL_PER_MM,
        y1: Number(l.start_mm[1]) * MIL_PER_MM,
        x2: Number(l.end_mm[0]) * MIL_PER_MM,
        y2: Number(l.end_mm[1]) * MIL_PER_MM,
        widthMil: Number(l.width_mm || 0.1524) * MIL_PER_MM,
      });
    } else if (typeof l.x1 === 'number' && typeof l.x2 === 'number') {
      segs.push({
        id: String(l.id || ('l' + i)),
        net: String(l.net || ''),
        layer: Number(l.layer || 1),
        x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2,
        widthMil: Number(l.width || l.widthMil || 6),
      });
    }
  }
  return segs.filter((s) => s.net && isFinite(s.x1) && isFinite(s.y1) && isFinite(s.x2) && isFinite(s.y2));
}

function angleDeg(dx, dy) {
  let a = Math.atan2(dy, dx) * 180 / Math.PI;
  while (a < 0) a += 360;
  return a;
}
function angDiff(a, b) {
  let d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function runRouteGate(input, opts) {
  const o = Object.assign({ reportMm: 2.0, spacingFactor: 3, minParallelMil: 80, minWidthMil: 4 }, opts || {});
  const segs = normalizeSegments(input);
  if (!segs.length) {
    return { ok: false, tool: 'pcb_route_gate', code: 'NO_SEGMENTS', message: '未找到任何有效走线段（需要 routes 或 lines）', rt13: null, spacing3W: null, errors: ['无有效走线段'] };
  }

  let totalLenMil = 0, diagLenMil = 0, diagCount = 0;
  const nonGridAngles = [];
  const narrowTraces = [];
  const longDiagonals = [];
  const zeroLength = [];
  const reportMil = o.reportMm * MIL_PER_MM;

  for (const s of segs) {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) { zeroLength.push({ id: s.id, net: s.net, layer: s.layer }); continue; }
    totalLenMil += len;
    if (s.widthMil < o.minWidthMil - 1e-3) {
      narrowTraces.push({ id: s.id, net: s.net, layer: s.layer, widthMil: round(s.widthMil, 2), minWidthMil: o.minWidthMil });
    }
    const a = angleDeg(dx, dy);
    const rem45 = Math.abs(a - Math.round(a / 45) * 45);
    if (rem45 > 0.5) nonGridAngles.push({ id: s.id, net: s.net, layer: s.layer, angleDeg: round(a, 1) });
    const isAxial = (Math.abs(dx) < 1e-3 || Math.abs(dy) < 1e-3);
    if (!isAxial) {
      diagCount += 1;
      diagLenMil += len;
      if (len >= reportMil) {
        longDiagonals.push({
          id: s.id, net: s.net, layer: s.layer,
          lengthMil: round(len, 1), lengthMm: round(len * MM_PER_MIL, 2),
          angleDeg: round(a, 1),
        });
      }
    }
  }
  longDiagonals.sort((a, b) => b.lengthMil - a.lengthMil);

  const spacingFindings = [];
  const pairSeen = new Set();
  for (let i = 0; i < segs.length; i++) {
    const a = segs[i];
    const lx = a.x2 - a.x1, ly = a.y2 - a.y1, lenA = Math.hypot(lx, ly);
    if (lenA < 20) continue;
    const da = angleDeg(lx, ly), ux = lx / lenA, uy = ly / lenA;
    for (let j = i + 1; j < segs.length; j++) {
      const b = segs[j];
      if (b.layer !== a.layer || b.net === a.net) continue;
      const mx = b.x2 - b.x1, my = b.y2 - b.y1, lenB = Math.hypot(mx, my);
      if (lenB < 20) continue;
      const db = angleDeg(mx, my);
      if (Math.min(angDiff(da, db), angDiff((da + 180) % 360, db)) > 5) continue;
      const t1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy;
      const t2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
      const ov = Math.min(lenA, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2));
      if (ov < o.minParallelMil) continue;
      const centerGap = Math.abs((b.x1 - a.x1) * (-uy) + (b.y1 - a.y1) * ux);
      const basisW = Math.max(a.widthMil, b.widthMil);
      const target = basisW * o.spacingFactor;
      if (centerGap < target - 0.1) {
        const pk = [a.net, b.net].sort().join('|') + '@' + a.layer;
        if (pairSeen.has(pk)) continue;
        pairSeen.add(pk);
        spacingFindings.push({
          nets: [a.net, b.net], layer: a.layer,
          parallelMil: round(ov, 1), centerGapMil: round(centerGap, 2),
          edgeGapMil: round(centerGap - (a.widthMil + b.widthMil) / 2, 2),
          target3WMil: round(target, 2),
        });
      }
    }
  }

  const hardErrors = zeroLength.length + nonGridAngles.length + narrowTraces.length;
  return {
    ok: hardErrors === 0,
    tool: 'pcb_route_gate',
    code: hardErrors === 0 ? 'OK' : 'GATE_FAILED',
    message: hardErrors === 0
      ? 'RT-13/3W 离线门禁通过（共 ' + segs.length + ' 段；斜线占比 ' + round(diagLenMil / Math.max(1, totalLenMil) * 100, 1) + '%；3W 提示 ' + spacingFindings.length + ' 对）'
      : '离线门禁失败：零长段 ' + zeroLength.length + ' / 非 45° 段 ' + nonGridAngles.length + ' / 超细线宽 ' + narrowTraces.length,
    summary: {
      segments: segs.length,
      totalLengthMil: round(totalLenMil, 2),
      totalLengthMm: round(totalLenMil * MM_PER_MIL, 2),
      zeroLength: zeroLength.length,
      nonGridAngles: nonGridAngles.length,
      narrowTraces: narrowTraces.length,
    },
    rt13: {
      advisoryOnly: true,
      diagonalSegments: diagCount,
      diagonalLengthMil: round(diagLenMil, 2),
      diagonalLengthMm: round(diagLenMil * MM_PER_MIL, 2),
      diagonalRatioPct: round(diagLenMil / Math.max(1, totalLenMil) * 100, 1),
      reportThresholdMm: o.reportMm,
      longDiagonals: longDiagonals.slice(0, 30),
    },
    spacing3W: {
      advisoryOnly: true,
      factor: o.spacingFactor,
      minParallelMil: o.minParallelMil,
      candidates: spacingFindings.slice(0, 40),
    },
    issues: { zeroLength, nonGridAngles: nonGridAngles.slice(0, 30), narrowTraces: narrowTraces.slice(0, 30) },
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runRouteGate, normalizeSegments };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let file = null;
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--report-mm') opts.reportMm = Number(args[++i]);
    else if (args[i] === '--spacing-factor') opts.spacingFactor = Number(args[++i]);
    else if (args[i] === '--min-parallel-mil') opts.minParallelMil = Number(args[++i]);
    else if (args[i] === '--min-width-mil') opts.minWidthMil = Number(args[++i]);
    else if (!file) file = args[i];
  }
  const raw = file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8');
  const res = runRouteGate(JSON.parse(raw), opts);
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  if (!res.ok) process.exit(1);
}
