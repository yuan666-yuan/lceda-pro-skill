// lceda-pro skill / review_checks_v58.js (v5.8 第10段：pcb_review 新增 5 类检查，38→43；v5.9 阶段 7 增加嘉立创阻抗桥接核对)
// 纯函数离线判定，pcb_review.js 以最小钩子调用；旧 38 项判定逻辑不在此改动。
//   39 splitPlaneCrossing   跨分割参考面（高速/时钟线跨地/电源平面缝隙）
//   40 acidTrap             酸角（锐角夹铜楔形区）
//   41 creepageClearance    按电压等级爬电/电气间隙（电压缺失标 UNMEASURED，不猜电压）
//   42 thermalViaDensity    热设计与散热孔密度（散热焊盘过孔不足）
//   43 impedanceDiscontinuity 阻抗突变（线宽突变/参考层变化/焊盘下未挖空/官方阻抗桥接目标线宽核对）
// 输入 board 模型（mil）：{segments:[{net,layer,x1,y1,x2,y2,width}], vias:[{net,x,y,diameter}],
//   pads:[{comp,padNumber,net,x,y,box,layerIds}], components:[{designator,box,thermalPad,powerW}],
//   planeSplits:[{layer,gap:{minX,minY,maxX,maxY},net}], netVoltages:{NET:volts},
//   netClasses:{NET:class}, referenceLayers:{layer:refLayer}, antipads:[{x,y,radius,layer}],
//   impedanceBridge?:{...}, netTargetOhms?:{NET:ohms}}
// 平面分割/电压/叠层参考关系在实机上如何取得未核实：缺数据时对应检查标 UNMEASURED，不装测过。
'use strict';

const CHECKS_V58 = [
  { index: 39, name: 'splitPlaneCrossing', title: '跨分割参考面' },
  { index: 40, name: 'acidTrap', title: '酸角 Acid Trap' },
  { index: 41, name: 'creepageClearance', title: '爬电/电气间隙（按电压）' },
  { index: 42, name: 'thermalViaDensity', title: '热设计与散热孔密度' },
  { index: 43, name: 'impedanceDiscontinuity', title: '阻抗突变' },
];

let _jlcBridge = null;
try { _jlcBridge = require('./jlc_impedance_bridge.js'); } catch (_) { _jlcBridge = null; }

function validateImpedanceBridgeInline(record) {
  if (_jlcBridge && typeof _jlcBridge.validateBackfillRecord === 'function') {
    return _jlcBridge.validateBackfillRecord(record);
  }
  const r = record && typeof record === 'object' ? record : {};
  const errors = [];
  if (!r.stackupCode) errors.push('缺少 stackupCode');
  if (!r.sourceUrl || !/^https:\/\/(tools\.jlc\.com|www\.jlc\.com|wiki\.lceda\.cn)/i.test(String(r.sourceUrl))) {
    errors.push('sourceUrl 必须是嘉立创官方链接');
  }
  if (!r.fetchedDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.fetchedDate))) errors.push('fetchedDate 格式无效');
  if (!Array.isArray(r.targets) || !r.targets.length) errors.push('targets[] 为空');
  const resolvedTargets = (r.targets || []).filter((t) => t && t.traceWidthMil > 0 && t.targetOhm > 0).map((t) => ({
    kind: t.kind === 'differential' || t.kind === 'diff' ? 'differential' : 'singleEnded',
    targetOhm: Number(t.targetOhm),
    layer: t.layer != null ? Number(t.layer) : 1,
    traceWidthMil: Number(t.traceWidthMil),
    gapMil: t.gapMil != null ? Number(t.gapMil) : null,
    tolerancePct: t.tolerancePct > 0 ? Number(t.tolerancePct) : 10,
  }));
  return {
    ok: errors.length === 0 && resolvedTargets.length > 0,
    stackupCode: r.stackupCode || null,
    fetchedDate: r.fetchedDate || null,
    sourceUrl: r.sourceUrl || null,
    errors,
    resolvedTargets,
  };
}

function num(v, d) { return (typeof v === 'number' && isFinite(v) ? v : d); }
function round(v, p) { return Math.round(v * 10 ** (p || 1)) / 10 ** (p || 1); }
function segLen(s) { return Math.hypot(s.x2 - s.x1, s.y2 - s.y1); }
function pointSegDist(px, py, s) {
  const dx = s.x2 - s.x1; const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 < 1e-12 ? 0 : ((px - s.x1) * dx + (py - s.y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}
function segSegDist(a, b) {
  // 相交判定（叉积符号）
  const orient = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
  const d2 = orient(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
  const d3 = orient(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
  const d4 = orient(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(
    pointSegDist(a.x1, a.y1, b), pointSegDist(a.x2, a.y2, b),
    pointSegDist(b.x1, b.y1, a), pointSegDist(b.x2, b.y2, a),
  );
}
function segCrossesRect(s, r) {
  // 线段与矩形内部相交：端点在内，或与任一边相交
  const inside = (x, y) => x > r.minX && x < r.maxX && y > r.minY && y < r.maxY;
  if (inside(s.x1, s.y1) || inside(s.x2, s.y2)) return true;
  const edges = [
    { x1: r.minX, y1: r.minY, x2: r.maxX, y2: r.minY },
    { x1: r.maxX, y1: r.minY, x2: r.maxX, y2: r.maxY },
    { x1: r.maxX, y1: r.maxY, x2: r.minX, y2: r.maxY },
    { x1: r.minX, y1: r.maxY, x2: r.minX, y2: r.minY },
  ];
  return edges.some((e) => segSegDist(s, e) < 1e-9);
}
function boxGap(a, b) {
  const dx = Math.max(0, Math.max(a.minX - b.maxX, b.minX - a.maxX));
  const dy = Math.max(0, Math.max(a.minY - b.maxY, b.minY - a.maxY));
  return Math.hypot(dx, dy);
}
function isHighSpeedNet(board, net, classify) {
  const cls = (board.netClasses && board.netClasses[net]) || (classify ? classify(net) : null);
  return cls === 'highSpeed' || cls === 'clock' || cls === 'diffPair';
}

// 39 跨分割参考面
function checkSplitPlaneCrossing(board, opts) {
  const o = opts || {};
  const findings = [];
  const splits = board.planeSplits || [];
  if (!splits.length) {
    findings.push({
      category: 'splitPlaneCrossing', severity: 'warning', evidence: 'UNMEASURED', subType: 'no-split-data',
      message: '跨分割参考面：未提供平面分割数据（planeSplits），无法判定高速/时钟线是否跨缝，标 UNMEASURED',
    });
    return findings;
  }
  const refOf = (layer) => (board.referenceLayers ? board.referenceLayers[layer] : undefined);
  for (const s of board.segments || []) {
    if (!isHighSpeedNet(board, s.net, o.classify)) continue;
    for (const sp of splits) {
      if (!sp.gap) continue;
      const ref = refOf(s.layer);
      const applies = ref != null ? Number(ref) === Number(sp.layer)
        : (Array.isArray(sp.referenceFor) ? sp.referenceFor.map(Number).includes(Number(s.layer)) : Math.abs(Number(s.layer) - Number(sp.layer)) === 1);
      if (!applies) continue;
      if (segCrossesRect(s, sp.gap)) {
        findings.push({
          category: 'splitPlaneCrossing', severity: 'error', net: s.net, layer: s.layer,
          planeLayer: sp.layer, planeNet: sp.net || null,
          point: { x: round((s.x1 + s.x2) / 2), y: round((s.y1 + s.y2) / 2) },
          message: '跨分割参考面：高速/时钟网 ' + s.net + '（层 ' + s.layer + '）跨过层 ' + sp.layer + ' 平面缝隙，回流路径被切断',
        });
      }
    }
  }
  return findings;
}

// 40 酸角：同网同层两段在交点形成 <50° 锐角楔形且两段足够长（夹铜区蚀刻残留风险）。
// 与旧 acuteAngle 区别：旧项查转向>90° 的拐角；本项查楔形夹角与深度（长段夹铜）。
function checkAcidTrap(board, opts) {
  const o = opts || {};
  const maxWedgeDeg = num(o.acidTrapMaxWedgeDeg, 50);
  const minLenFactor = num(o.acidTrapMinLenFactor, 3);
  const findings = [];
  const segs = board.segments || [];
  const nodes = new Map();
  segs.forEach((s, i) => {
    for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) {
      const key = s.net + '|' + s.layer + '|' + Math.round(x) + '|' + Math.round(y);
      if (!nodes.has(key)) nodes.set(key, { x, y, items: [] });
      nodes.get(key).items.push(i);
    }
  });
  const farOf = (s, pt) => (Math.hypot(s.x1 - pt.x, s.y1 - pt.y) > Math.hypot(s.x2 - pt.x, s.y2 - pt.y)
    ? { x: s.x1, y: s.y1 } : { x: s.x2, y: s.y2 });
  for (const node of nodes.values()) {
    const idx = Array.from(new Set(node.items));
    for (let a = 0; a < idx.length; a += 1) {
      for (let b = a + 1; b < idx.length; b += 1) {
        const s1 = segs[idx[a]]; const s2 = segs[idx[b]];
        const f1 = farOf(s1, node); const f2 = farOf(s2, node);
        const v1 = { x: f1.x - node.x, y: f1.y - node.y };
        const v2 = { x: f2.x - node.x, y: f2.y - node.y };
        const l1 = Math.hypot(v1.x, v1.y); const l2 = Math.hypot(v2.x, v2.y);
        if (l1 < 1e-6 || l2 < 1e-6) continue;
        const cos = Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / (l1 * l2)));
        const wedge = Math.acos(cos) * 180 / Math.PI;
        const w = Math.max(num(s1.width, 6), num(s2.width, 6));
        if (wedge < maxWedgeDeg && Math.min(l1, l2) > minLenFactor * w) {
          // 交点落在同网焊盘内不算夹铜
          const inPad = (board.pads || []).some((p) => p.box && p.net === s1.net
            && node.x >= p.box.minX && node.x <= p.box.maxX && node.y >= p.box.minY && node.y <= p.box.maxY);
          if (inPad) continue;
          findings.push({
            category: 'acidTrap', severity: 'warning', net: s1.net, layer: s1.layer,
            point: { x: round(node.x), y: round(node.y) }, wedgeDeg: round(wedge),
            message: '酸角：网 ' + s1.net + '（层 ' + s1.layer + '）在 (' + round(node.x) + ',' + round(node.y) + 'mil) 形成 ' + round(wedge) + '° 锐角夹铜楔形，蚀刻残留/断线风险，建议改钝角或加泪滴过渡',
          });
        }
      }
    }
  }
  return findings;
}

// 爬电/间隙估算表（mil）：按电位差分档的保守工程估算，非标准原文；
// 正式判定须按适用标准（污染等级/材料组别/海拔）复核，数值口径标 UNMEASURED。
const CREEPAGE_TABLE = [
  { maxVolts: 15, clearanceMil: 8, creepageMil: 12 },
  { maxVolts: 30, clearanceMil: 16, creepageMil: 24 },
  { maxVolts: 60, clearanceMil: 32, creepageMil: 48 },
  { maxVolts: 150, clearanceMil: 64, creepageMil: 100 },
  { maxVolts: 300, clearanceMil: 100, creepageMil: 160 },
  { maxVolts: Infinity, clearanceMil: 160, creepageMil: 320 },
];
function requiredSpacingMil(deltaVolts) {
  const row = CREEPAGE_TABLE.find((r) => Math.abs(deltaVolts) <= r.maxVolts) || CREEPAGE_TABLE[CREEPAGE_TABLE.length - 1];
  return { clearanceMil: row.clearanceMil, creepageMil: row.creepageMil, requiredMil: Math.max(row.clearanceMil, row.creepageMil) };
}

// 41 爬电/电气间隙：电压数据缺失标 UNMEASURED，不猜电压。
function checkCreepageClearance(board, opts) {
  const findings = [];
  const voltages = board.netVoltages || (opts && opts.netVoltages) || null;
  const netsPresent = new Set();
  for (const s of board.segments || []) if (s.net) netsPresent.add(s.net);
  for (const p of board.pads || []) if (p.net) netsPresent.add(p.net);
  if (!voltages || !Object.keys(voltages).length) {
    findings.push({
      category: 'creepageClearance', severity: 'warning', evidence: 'UNMEASURED', subType: 'voltage-missing',
      message: '爬电/电气间隙：未提供各网络电压（netVoltages），不猜电压，标 UNMEASURED；请补电压表后复查',
    });
    return findings;
  }
  const missing = Array.from(netsPresent).filter((n) => typeof voltages[n] !== 'number');
  if (missing.length) {
    findings.push({
      category: 'creepageClearance', severity: 'warning', evidence: 'UNMEASURED', subType: 'voltage-missing',
      nets: missing.slice(0, 20),
      message: '爬电/电气间隙：网络 ' + missing.slice(0, 8).join(', ') + ' 缺电压数据，相关间距标 UNMEASURED（不猜电压）',
    });
  }
  const pads = (board.pads || []).filter((p) => p.box && typeof voltages[p.net] === 'number');
  for (let i = 0; i < pads.length; i += 1) {
    for (let j = i + 1; j < pads.length; j += 1) {
      const a = pads[i]; const b = pads[j];
      if (a.net === b.net) continue;
      const dv = Math.abs(voltages[a.net] - voltages[b.net]);
      if (dv < 15) continue;
      const req = requiredSpacingMil(dv);
      const gap = boxGap(a.box, b.box);
      if (gap < req.requiredMil) {
        findings.push({
          category: 'creepageClearance', severity: 'error', subType: 'pad-pad',
          nets: [a.net, b.net], deltaVolts: round(dv), gapMil: round(gap), requiredMil: req.requiredMil,
          pads: [a.comp + '.' + a.padNumber, b.comp + '.' + b.padNumber],
          evidence: 'UNMEASURED',
          message: '爬电/间隙不足：' + a.comp + '.' + a.padNumber + '(' + a.net + ') 与 ' + b.comp + '.' + b.padNumber + '(' + b.net + ') 电位差 ' + round(dv) + 'V，间距仅 ' + round(gap) + 'mil < 估算要求 ' + req.requiredMil + 'mil（估算表口径 UNMEASURED，须按标准复核）',
        });
      }
    }
  }
  const segs = (board.segments || []).filter((s) => typeof voltages[s.net] === 'number');
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      const a = segs[i]; const b = segs[j];
      if (a.net === b.net || a.layer !== b.layer) continue;
      const dv = Math.abs(voltages[a.net] - voltages[b.net]);
      if (dv < 15) continue;
      const req = requiredSpacingMil(dv);
      const gap = segSegDist(a, b) - (num(a.width, 6) + num(b.width, 6)) / 2;
      if (gap < req.requiredMil) {
        findings.push({
          category: 'creepageClearance', severity: 'error', subType: 'trace-trace',
          nets: [a.net, b.net], layer: a.layer, deltaVolts: round(dv), gapMil: round(gap), requiredMil: req.requiredMil,
          evidence: 'UNMEASURED',
          message: '爬电/间隙不足：层 ' + a.layer + ' 上 ' + a.net + ' 与 ' + b.net + ' 电位差 ' + round(dv) + 'V，铜间距仅 ' + round(gap) + 'mil < 估算要求 ' + req.requiredMil + 'mil（估算表口径 UNMEASURED）',
        });
      }
    }
  }
  return findings;
}

// 42 热与散热孔：散热焊盘（显式 thermalPad，或大面积 GND 焊盘）内/边过孔密度。
function checkThermalViaDensity(board, opts) {
  const o = opts || {};
  const pitchMil = num(o.thermalViaPitchMil, 50);
  const findings = [];
  const vias = board.vias || [];
  const targets = [];
  for (const c of board.components || []) {
    if (c.thermalPad && c.thermalPad.box) {
      targets.push({ designator: c.designator, box: c.thermalPad.box, net: c.thermalPad.net || 'GND', powerW: c.powerW });
    } else if (typeof c.powerW === 'number' && c.powerW >= num(o.thermalPowerWarnW, 1) && c.box) {
      targets.push({ designator: c.designator, box: c.box, net: null, powerW: c.powerW, inferred: true });
    }
  }
  // 大面积 GND 焊盘视为散热焊盘（面积阈值默认 120x120mil）
  const minArea = num(o.thermalPadMinAreaMil2, 120 * 120);
  for (const p of board.pads || []) {
    if (!p.box || !/^(GND|AGND|DGND|PGND|VSS)/i.test(String(p.net || ''))) continue;
    const area = (p.box.maxX - p.box.minX) * (p.box.maxY - p.box.minY);
    if (area >= minArea && !targets.some((t) => t.designator === p.comp)) {
      targets.push({ designator: p.comp, box: p.box, net: p.net, padNumber: p.padNumber });
    }
  }
  if (!targets.length) {
    findings.push({
      category: 'thermalViaDensity', severity: 'warning', evidence: 'UNMEASURED', subType: 'no-thermal-data',
      message: '热与散热孔：未识别到散热焊盘/大功率器件（无 thermalPad/powerW/大面积 GND 焊盘数据），标 UNMEASURED',
    });
    return findings;
  }
  for (const t of targets) {
    const area = Math.max(0, (t.box.maxX - t.box.minX) * (t.box.maxY - t.box.minY));
    const required = Math.max(4, Math.ceil(area / (pitchMil * pitchMil)));
    const margin = num(o.thermalViaMarginMil, 20);
    const count = vias.filter((v) => (!t.net || !v.net || v.net === t.net)
      && v.x >= t.box.minX - margin && v.x <= t.box.maxX + margin
      && v.y >= t.box.minY - margin && v.y <= t.box.maxY + margin).length;
    if (count < required) {
      findings.push({
        category: 'thermalViaDensity', severity: 'warning', designator: t.designator,
        viaCount: count, requiredVias: required, padAreaMil2: Math.round(area),
        message: '散热孔不足：' + t.designator + ' 散热焊盘约 ' + Math.round(area) + 'mil²，按 ' + pitchMil + 'mil 网格需 ≥' + required + ' 个散热过孔，实测 ' + count + ' 个',
      });
    }
  }
  return findings;
}

// 43 阻抗突变：线宽突变 / 参考层变化 / 焊盘下未挖空（antipad 缺失）/ 嘉立创官方阻抗桥接目标线宽核对。
function checkImpedanceDiscontinuity(board, opts) {
  const o = opts || {};
  const widthRatioMax = num(o.impedanceWidthRatioMax, 1.5);
  const findings = [];
  const segs = board.segments || [];
  // 线宽突变：同网同层在交点相接的两段线宽比超限（颈缩短段豁免：短段长度<60mil 不报）
  const nodes = new Map();
  segs.forEach((s, i) => {
    for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) {
      const key = s.net + '|' + s.layer + '|' + Math.round(x) + '|' + Math.round(y);
      if (!nodes.has(key)) nodes.set(key, { x, y, items: [] });
      nodes.get(key).items.push(i);
    }
  });
  for (const node of nodes.values()) {
    const idx = Array.from(new Set(node.items));
    for (let a = 0; a < idx.length; a += 1) {
      for (let b = a + 1; b < idx.length; b += 1) {
        const s1 = segs[idx[a]]; const s2 = segs[idx[b]];
        if (!isHighSpeedNet(board, s1.net, o.classify) && !o.allNets) continue;
        const w1 = num(s1.width, 0); const w2 = num(s2.width, 0);
        if (!(w1 > 0 && w2 > 0)) continue;
        const ratio = Math.max(w1, w2) / Math.min(w1, w2);
        if (ratio <= widthRatioMax) continue;
        if (Math.min(segLen(s1), segLen(s2)) < num(o.neckExemptLenMil, 60)) continue;
        findings.push({
          category: 'impedanceDiscontinuity', severity: 'warning', subType: 'widthStep',
          net: s1.net, layer: s1.layer, point: { x: round(node.x), y: round(node.y) },
          widthsMil: [round(w1), round(w2)], ratio: round(ratio, 2),
          message: '阻抗突变（线宽突变）：网 ' + s1.net + ' 在 (' + round(node.x) + ',' + round(node.y) + 'mil) 线宽 ' + round(w1) + '→' + round(w2) + 'mil（比 ' + round(ratio, 2) + '），建议渐变过渡',
        });
      }
    }
  }
  // 参考层变化：同一高速网走线层对应的参考层不一致
  if (board.referenceLayers) {
    const byNet = new Map();
    for (const s of segs) {
      if (!isHighSpeedNet(board, s.net, o.classify)) continue;
      const ref = board.referenceLayers[s.layer];
      if (ref == null) continue;
      if (!byNet.has(s.net)) byNet.set(s.net, new Map());
      byNet.get(s.net).set(Number(ref), (byNet.get(s.net).get(Number(ref)) || 0) + segLen(s));
    }
    for (const [net, refs] of byNet) {
      if (refs.size > 1) {
        findings.push({
          category: 'impedanceDiscontinuity', severity: 'warning', subType: 'referenceLayerChange',
          net, referenceLayers: Array.from(refs.keys()),
          message: '阻抗突变（参考层变化）：高速网 ' + net + ' 的参考层在 ' + Array.from(refs.keys()).join('/') + ' 之间切换，阻抗与回流路径不一致，换层处应加回流过孔并复核阻抗',
        });
      }
    }
  }
  // 焊盘下未挖空：高速线从异网大焊盘投影下穿过（相邻层），且无 antipad 覆盖
  const antipads = board.antipads || [];
  for (const s of segs) {
    if (!isHighSpeedNet(board, s.net, o.classify)) continue;
    for (const p of board.pads || []) {
      if (!p.box || p.net === s.net) continue;
      const padLayers = Array.isArray(p.layerIds) && p.layerIds.length ? p.layerIds.map(Number) : [Number(p.layer || 1)];
      if (padLayers.includes(Number(s.layer))) continue; // 同层由间距/短路检查管
      if (!padLayers.some((l) => Math.abs(l - Number(s.layer)) === 1)) continue;
      const area = (p.box.maxX - p.box.minX) * (p.box.maxY - p.box.minY);
      if (area < num(o.antipadPadMinAreaMil2, 80 * 80)) continue;
      if (!segCrossesRect(s, p.box)) continue;
      const cx = (p.box.minX + p.box.maxX) / 2; const cy = (p.box.minY + p.box.maxY) / 2;
      const covered = antipads.some((a) => Number(a.layer) === Number(s.layer)
        && Math.hypot(a.x - cx, a.y - cy) <= num(a.radius, 0));
      if (!covered) {
        findings.push({
          category: 'impedanceDiscontinuity', severity: 'warning', subType: 'padAntipadMissing',
          net: s.net, layer: s.layer, pad: p.comp + '.' + p.padNumber, padNet: p.net,
          evidence: antipads.length ? undefined : 'UNMEASURED',
          message: '阻抗突变（焊盘下未挖空）：高速网 ' + s.net + '（层 ' + s.layer + '）从异网大焊盘 ' + p.comp + '.' + p.padNumber + '(' + p.net + ') 投影下穿过，未见 antipad 挖空，寄生电容致阻抗跌落' + (antipads.length ? '' : '（antipad 数据未提供，标 UNMEASURED）'),
        });
      }
    }
  }
  // v5.9 阶段 7：嘉立创官方阻抗桥接目标线宽核对
  const bridgeRec = board.impedanceBridge || o.impedanceBridge || null;
  if (bridgeRec) {
    const bVal = validateImpedanceBridgeInline(bridgeRec);
    if (!bVal.ok) {
      findings.push({
        category: 'impedanceDiscontinuity', severity: 'warning', subType: 'bridgeInvalid',
        errors: bVal.errors,
        message: '阻抗桥接校验失败：提供的嘉立创官方回填记录无效（' + bVal.errors.join('；') + '），未按桥接口径判定',
      });
    } else {
      const neckExempt = num(o.neckExemptLenMil, 60);
      const worstByNetLayer = new Map();
      for (const s of segs) {
        if (!isHighSpeedNet(board, s.net, o.classify)) continue;
        if (segLen(s) < neckExempt) continue;
        const w = num(s.width, 0);
        if (!(w > 0)) continue;
        const cls = (board.netClasses && board.netClasses[s.net]) || (o.classify ? o.classify(s.net) : null);
        const kind = cls === 'diffPair' ? 'differential' : 'singleEnded';
        const wantOhm = board.netTargetOhms && typeof board.netTargetOhms[s.net] === 'number'
          ? board.netTargetOhms[s.net] : null;
        const target = bVal.resolvedTargets.find((t) => t.kind === kind && Number(t.layer) === Number(s.layer)
          && (wantOhm == null || Math.abs(t.targetOhm - wantOhm) <= 1))
          || bVal.resolvedTargets.find((t) => t.kind === kind && (wantOhm == null || Math.abs(t.targetOhm - wantOhm) <= 1));
        if (!target) continue;
        const tolPct = num(o.bridgeWidthTolerancePct, num(target.tolerancePct, 10));
        const devPct = Math.abs(w - target.traceWidthMil) / target.traceWidthMil * 100;
        if (devPct > tolPct + 1e-9) {
          const key = s.net + '|' + s.layer;
          const prev = worstByNetLayer.get(key);
          if (!prev || devPct > prev.devPct) worstByNetLayer.set(key, { s, w, target, devPct, tolPct });
        }
      }
      for (const item of worstByNetLayer.values()) {
        findings.push({
          category: 'impedanceDiscontinuity', severity: 'warning', subType: 'bridgeTargetMismatch',
          net: item.s.net, layer: item.s.layer,
          stackupCode: bVal.stackupCode, fetchedDate: bVal.fetchedDate, sourceUrl: bVal.sourceUrl,
          targetOhm: item.target.targetOhm, expectedWidthMil: item.target.traceWidthMil,
          actualWidthMil: round(item.w, 2), deviationPct: round(item.devPct, 1), tolerancePct: item.tolPct,
          message: '阻抗目标线宽不符（嘉立创桥接 ' + bVal.stackupCode + ' / ' + item.target.targetOhm + 'Ω）：网 '
            + item.s.net + '（层 ' + item.s.layer + '）实际线宽 ' + round(item.w, 2) + 'mil，官方回填要求 '
            + item.target.traceWidthMil + 'mil（偏差 ' + round(item.devPct, 1) + '% > ±' + item.tolPct + '%）',
        });
      }
    }
  }
  return findings;
}

const RUNNERS = {
  splitPlaneCrossing: checkSplitPlaneCrossing,
  acidTrap: checkAcidTrap,
  creepageClearance: checkCreepageClearance,
  thermalViaDensity: checkThermalViaDensity,
  impedanceDiscontinuity: checkImpedanceDiscontinuity,
};

function runReviewChecksV58(board, opts) {
  const o = opts || {};
  const enabled = Array.isArray(o.enabled) ? o.enabled : CHECKS_V58.map((c) => c.name);
  const findings = [];
  const byCheck = {};
  for (const c of CHECKS_V58) {
    if (!enabled.includes(c.name)) continue;
    try {
      const list = RUNNERS[c.name](board || {}, o);
      byCheck[c.name] = list.length;
      for (const f of list) findings.push(f);
    } catch (e) {
      byCheck[c.name] = 1;
      findings.push({ category: 'checkError', severity: 'error', check: c.name, message: '检查 ' + c.name + ' 执行失败：' + (e && e.message || e) });
    }
  }
  return { findings, byCheck, checkCount: 43, newChecks: CHECKS_V58 };
}

module.exports = {
  CHECKS_V58,
  CREEPAGE_TABLE,
  requiredSpacingMil,
  checkSplitPlaneCrossing,
  checkAcidTrap,
  checkCreepageClearance,
  checkThermalViaDensity,
  checkImpedanceDiscontinuity,
  runReviewChecksV58,
};
