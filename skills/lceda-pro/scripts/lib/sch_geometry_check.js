// lceda-pro skill / sch_geometry_check.js (v5.8 第10段追加任务2：制图几何独立校验，干净重写)
// 独立性声明（硬性要求）：本校验器的几何判定与生成器 sch_from_spec.js 独立实现，
// 不共用任何坐标公式函数——
//   * 生成器用「线段-矩形相交布尔判定 + 点到线段距离 + 每字符7单位文字框」；
//   * 本校验器用「参数化裁剪（Liang-Barsky 风格求线段进入矩形的参数区间）、
//     投影参数 t∈[0,1] 的点在线判定、按字符类别宽表（窄/宽/CJK 分档）的文字包络、
//     交点处入射分支计数」。
// 两套实现只共享输入数据形状，不共享函数；grep 证明见测试 v58_sch_geometry.mock.js
// （校验器函数名在 sch_from_spec.js 中零出现）。系统性坐标错误因此有机会被查出。
// 本文件为自写实现，不参考任何 GPL/AGPL 项目源码/注释/命名。
'use strict';

// ---- 独立几何原语（命名与生成器无一重合） ----

// 参数化裁剪：线段 P(t)=A+t*(B-A), t∈[0,1] 与轴对齐矩形的交区间。
// 返回 null（不交）或 {t0,t1}（进入/离开参数）。端点恰在边上算相交（t 区间非空）。
function clipParameterInterval(ax, ay, bx, by, rect) {
  const dx = bx - ax;
  const dy = by - ay;
  let tEnter = 0;
  let tLeave = 1;
  const slabs = [
    { p: -dx, q: ax - rect.minX },
    { p: dx, q: rect.maxX - ax },
    { p: -dy, q: ay - rect.minY },
    { p: dy, q: rect.maxY - ay },
  ];
  for (const s of slabs) {
    if (Math.abs(s.p) < 1e-12) {
      if (s.q < 0) return null; // 平行且在 slab 外
      continue;
    }
    const t = s.q / s.p;
    if (s.p < 0) { if (t > tLeave) return null; if (t > tEnter) tEnter = t; }
    else { if (t < tEnter) return null; if (t < tLeave) tLeave = t; }
  }
  return tEnter <= tLeave ? { t0: tEnter, t1: tLeave } : null;
}

// 点在线段判定：投影参数 + 垂距，两者独立于生成器的距离函数写法。
function projectionOnSegment(px, py, ax, ay, bx, by, tol) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 < 1e-12 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  const cx = ax + Math.max(0, Math.min(1, t)) * dx;
  const cy = ay + Math.max(0, Math.min(1, t)) * dy;
  const dist = Math.hypot(px - cx, py - cy);
  return { t, dist, onLine: t >= -1e-9 && t <= 1 + 1e-9 && dist <= (tol == null ? 1.5 : tol) };
}

// 文字包络：按字符类别分档宽（与生成器「每字符7单位」不同口径，故意独立）：
// 窄字符 iIlj.,:;'|! 宽 3.5；宽字符 MW@% 宽 10；CJK 宽 12；其余 6.5；字高 12。
// 仍是估算：实测 bbox 未核实，标 UNMEASURED，只作碰撞预警。
function glyphRunEnvelope(text, x, y, anchor) {
  const s = String(text == null ? '' : text);
  let w = 0;
  for (const ch of s) {
    if ('iIlj.,:;\'|! '.includes(ch)) w += 3.5;
    else if ('MW@%'.includes(ch)) w += 10;
    else if (ch >= '一' && ch <= '鿿') w += 12;
    else w += 6.5;
  }
  w = Math.max(w, 7);
  const h = 12;
  const a = anchor || 'center';
  const minX = a === 'left' ? x : (a === 'right' ? x - w : x - w / 2);
  return {
    minX, maxX: minX + w, minY: y - h / 2, maxY: y + h / 2,
    width: w, height: h, estimated: true, evidence: 'UNMEASURED',
  };
}

function rectsTouchInterior(r1, r2, shrink) {
  const s = shrink || 0;
  return r1.minX + s < r2.maxX && r1.maxX - s > r2.minX && r1.minY + s < r2.maxY && r1.maxY - s > r2.minY;
}

// 交点入射分支计数：每条线段若端点落在交点记 1 分支；若交点落在线段内部记 2 分支
// （穿过）；T 型接头应为 3，十字应为 4，普通拐点应为 2。
function countIncidentBranches(jx, jy, segments, tol) {
  const t = tol == null ? 1.5 : tol;
  let branches = 0;
  const detail = [];
  segments.forEach((seg, i) => {
    const pts = seg.points || [[seg.x1, seg.y1], [seg.x2, seg.y2]];
    for (let k = 0; k + 1 < pts.length; k += 1) {
      const a = pts[k]; const b = pts[k + 1];
      const proj = projectionOnSegment(jx, jy, a[0], a[1], b[0], b[1], t);
      if (!proj.onLine) continue;
      const atEnd = proj.t <= 1e-6 || proj.t >= 1 - 1e-6;
      const add = atEnd ? 1 : 2;
      branches += add;
      detail.push({ segment: i, net: seg.net || null, kind: atEnd ? 'endpoint' : 'through', branches: add });
    }
  });
  return { branches, detail };
}

// ---- 四类检查 ----
// drawing 模型：
// { components:[{designator, body:{minX,minY,maxX,maxY}}],
//   wires:[{net, points:[[x,y],...]}],
//   labels:[{net,x,y}],
//   junctions:[{x,y, expectedBranches?}],
//   texts:[{text,x,y,anchor?, owner?}] }
function auditDrawingGeometry(drawing, opts) {
  const o = opts || {};
  const tol = o.tolerance == null ? 1.5 : o.tolerance;
  const findings = [];
  const comps = (drawing && drawing.components) || [];
  const wires = (drawing && drawing.wires) || [];
  const labels = (drawing && drawing.labels) || [];
  const junctions = (drawing && drawing.junctions) || [];
  const texts = (drawing && drawing.texts) || [];

  // 1) 导线穿器件本体：裁剪区间与本体内部有正长度重叠才算穿（贴边/端点落在引脚边不算）。
  //    本体先内缩 shrink（默认 2 单位）避开引脚根部贴边误报。
  const shrink = o.bodyShrink == null ? 2 : o.bodyShrink;
  for (const w of wires) {
    const pts = w.points || [];
    for (let k = 0; k + 1 < pts.length; k += 1) {
      for (const c of comps) {
        if (!c.body) continue;
        const inner = {
          minX: c.body.minX + shrink, maxX: c.body.maxX - shrink,
          minY: c.body.minY + shrink, maxY: c.body.maxY - shrink,
        };
        if (inner.minX >= inner.maxX || inner.minY >= inner.maxY) continue;
        const iv = clipParameterInterval(pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1], inner);
        if (iv && iv.t1 - iv.t0 > 1e-6) {
          findings.push({
            type: 'wire-through-body', severity: 'error', net: w.net || null, component: c.designator,
            segment: [pts[k], pts[k + 1]], clip: iv,
            message: '导线穿器件本体：' + (w.net || '?') + ' 穿过 ' + c.designator,
          });
        }
      }
    }
  }

  // 2) 网络标签必须压在同名网络的线上（投影判定）；压在异网线上或悬空都报。
  for (const lab of labels) {
    let onOwn = false;
    let onForeign = null;
    for (const w of wires) {
      const pts = w.points || [];
      for (let k = 0; k + 1 < pts.length; k += 1) {
        const proj = projectionOnSegment(lab.x, lab.y, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1], tol);
        if (!proj.onLine) continue;
        if (String(w.net || '').toUpperCase() === String(lab.net || '').toUpperCase()) onOwn = true;
        else onForeign = w.net;
      }
    }
    if (!onOwn) {
      findings.push({
        type: 'label-off-wire', severity: 'error', net: lab.net, point: { x: lab.x, y: lab.y },
        onForeignNet: onForeign,
        message: onForeign
          ? '网络标签压在异网线上：' + lab.net + ' 标签落在 ' + onForeign + ' 的导线上'
          : '网络标签未压在线上：' + lab.net + ' 标签悬空（同名导线无一通过标签点）',
      });
    }
  }

  // 3) 结点头分支计数：给了 expectedBranches 就核对；没给则分支 <3 的结点是假结点（应删或补线）。
  for (const j of junctions) {
    const counted = countIncidentBranches(j.x, j.y, wires, tol);
    const expected = j.expectedBranches != null ? j.expectedBranches : null;
    if (expected != null && counted.branches !== expected) {
      findings.push({
        type: 'junction-branch-mismatch', severity: 'error', point: { x: j.x, y: j.y },
        expectedBranches: expected, actualBranches: counted.branches, detail: counted.detail,
        message: '结点头分支计数不符：(' + j.x + ',' + j.y + ') 期望 ' + expected + ' 分支，实测 ' + counted.branches,
      });
    } else if (expected == null && counted.branches < 3) {
      findings.push({
        type: 'junction-branch-mismatch', severity: 'error', point: { x: j.x, y: j.y },
        expectedBranches: '>=3', actualBranches: counted.branches, detail: counted.detail,
        message: '假结点头：(' + j.x + ',' + j.y + ') 只有 ' + counted.branches + ' 分支（结点至少应连 3 分支）',
      });
    }
  }

  // 4) 文字包络不与器件本体/导线碰撞（包络为独立估算口径，标 UNMEASURED，warning 级）。
  for (const t of texts) {
    const env = glyphRunEnvelope(t.text, t.x, t.y, t.anchor);
    for (const c of comps) {
      if (!c.body || (t.owner && t.owner === c.designator)) continue;
      if (rectsTouchInterior(env, c.body, 0)) {
        findings.push({
          type: 'text-envelope-collision', severity: 'warning', text: t.text, component: c.designator,
          envelope: env, evidence: 'UNMEASURED',
          message: '文字包络与器件碰撞（估算口径 UNMEASURED）："' + t.text + '" × ' + c.designator,
        });
      }
    }
    for (const w of wires) {
      const pts = w.points || [];
      for (let k = 0; k + 1 < pts.length; k += 1) {
        const iv = clipParameterInterval(pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1], env);
        if (iv && iv.t1 - iv.t0 > 1e-6) {
          findings.push({
            type: 'text-envelope-collision', severity: 'warning', text: t.text, net: w.net || null,
            envelope: env, evidence: 'UNMEASURED',
            message: '文字包络与导线碰撞（估算口径 UNMEASURED）："' + t.text + '" × ' + (w.net || '?'),
          });
          break;
        }
      }
    }
  }

  const errors = findings.filter((f) => f.severity === 'error');
  return {
    ok: errors.length === 0,
    status: errors.length === 0 ? 'PASS' : 'FAIL',
    findings,
    counts: {
      wireThroughBody: findings.filter((f) => f.type === 'wire-through-body').length,
      labelOffWire: findings.filter((f) => f.type === 'label-off-wire').length,
      junctionBranch: findings.filter((f) => f.type === 'junction-branch-mismatch').length,
      textEnvelope: findings.filter((f) => f.type === 'text-envelope-collision').length,
      errors: errors.length,
      warnings: findings.length - errors.length,
    },
    independence: '校验器几何（参数化裁剪/投影参数/字符类别宽表/分支计数）与生成器 sch_from_spec 独立实现，无共享几何函数',
    textEvidence: 'UNMEASURED',
  };
}

module.exports = {
  auditDrawingGeometry,
  clipParameterInterval,
  projectionOnSegment,
  glyphRunEnvelope,
  countIncidentBranches,
  rectsTouchInterior,
};
