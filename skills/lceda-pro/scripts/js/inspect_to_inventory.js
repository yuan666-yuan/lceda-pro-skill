#!/usr/bin/env node
// lceda-pro skill / inspect_to_inventory.js (v5.1)
// 零依赖纯 Node 数据桥接脚本：把 pcb_inspect 或 pcb_route_plan 的 JSON 输出
// 转换为内嵌 yyy Python 工具链可直接消费的标准输入格式（单位 mil → mm）。
//
// 用法：
//   node scripts/js/inspect_to_inventory.js <input.json> [--format snapshot|place|inventory] [--output out.json] [--edge-band-mm 2.5]
//
// 支持格式：
//   - snapshot  → schema: "easyeda-pcb-snapshot/v1"（适配 pcb_route_gate.py / pcb_spacing.py / pcb_route_audit.py）
//   - place     → { board, parts, keepouts }（适配 place_check.py / place_opt.py）
//   - inventory → { components }（适配清单核对 / silkscreen_values.py 风格）
'use strict';

const fs = require('fs');
const path = require('path');

const MM_PER_MIL = 0.0254;
const roundMm = (mil) => Math.round(Number(mil) * MM_PER_MIL * 1e6) / 1e6;
const finiteNum = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function sideFromLayer(layer) {
  if (layer === 1 || String(layer).toUpperCase() === 'TOP') return 'top';
  if (layer === 2 || String(layer).toUpperCase() === 'BOTTOM') return 'bottom';
  return null;
}

function kindFromDesignator(des) {
  const m = String(des || '').match(/^[A-Za-z]+/);
  return m ? m[0].toUpperCase() : '';
}

function unwrapInput(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('输入必须是 JSON 对象');
  if (raw.ok === false) throw new Error('输入工具结果 ok=false，拒绝转换：' + (raw.message || raw.code || ''));
  const data = raw.data && typeof raw.data === 'object' ? raw.data : raw;
  const project = raw.project && typeof raw.project === 'object' ? raw.project : null;
  return { raw, data, project };
}

function extractBoardBoxMil(data) {
  const bb = (data.board && (data.board.boardBox || data.board.box || data.board.bbox))
    || (data.routeContext && data.routeContext.boardBox)
    || data.boardBox
    || null;
  if (bb && typeof bb.minX === 'number' && typeof bb.maxX === 'number' && typeof bb.minY === 'number' && typeof bb.maxY === 'number') {
    return bb;
  }
  const comps = Array.isArray(data.components) ? data.components : [];
  if (comps.length) {
    const xs = [], ys = [];
    for (const c of comps) {
      const b = c.box || c.bbox;
      if (b && typeof b.minX === 'number') { xs.push(b.minX, b.maxX); ys.push(b.minY, b.maxY); }
      else if (typeof c.x === 'number' && typeof c.y === 'number') { xs.push(c.x); ys.push(c.y); }
    }
    if (xs.length >= 2 && ys.length >= 2) {
      return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    }
  }
  return null;
}

function toSnapshot(input) {
  const { data, project } = unwrapInput(input);
  const rc = (data.routeContext && typeof data.routeContext === 'object') ? data.routeContext : {};
  const comps = Array.isArray(data.components) ? data.components : [];
  const pins = Array.isArray(rc.pads) ? rc.pads : (Array.isArray(data.pins) ? data.pins : []);
  const linesRaw = Array.isArray(rc.lines) ? rc.lines : (Array.isArray(data.lines) ? data.lines : []);
  const viasRaw = Array.isArray(rc.vias) ? rc.vias : (Array.isArray(data.vias) ? data.vias : []);
  const poursRaw = Array.isArray(data.pours) ? data.pours : [];
  const boardInfo = (project && Array.isArray(project.boards) && project.boards[0]) || null;
  const pcbId = (data.pcb && data.pcb.uuid) || (boardInfo && boardInfo.pcb) || null;
  const projId = (project && project.uuid) || null;
  const projName = (project && project.friendlyName) || null;

  const pinsByComp = new Map();
  for (const p of pins) {
    const key = String(p.comp || p.designator || p.component || '');
    if (!pinsByComp.has(key)) pinsByComp.set(key, []);
    pinsByComp.get(key).push(p);
  }

  const parts = comps.map((c, idx) => {
    const ref = c.designator || c.ref || null;
    const layer = finiteNum(c.layer, 1);
    const cpads = (ref && pinsByComp.get(ref)) || (Array.isArray(c.pads) ? c.pads : []);
    return {
      id: c.id || ('comp-' + idx),
      ref,
      x_mm: roundMm(finiteNum(c.x, 0)),
      y_mm: roundMm(finiteNum(c.y, 0)),
      rotation_deg: finiteNum(c.rotation, finiteNum(c.rotation_deg, 0)),
      layer,
      side: sideFromLayer(layer),
      locked: Boolean(c.locked),
      pads: cpads.map((p, pi) => ({
        id: p.id || (ref + '-pad-' + pi),
        number: String(p.pad != null ? p.pad : (p.padNumber != null ? p.padNumber : (p.number != null ? p.number : pi + 1))),
        net: p.net || null,
        layer: finiteNum(p.layer, (Array.isArray(p.layerIds) && p.layerIds[0]) || layer),
        x_mm: roundMm(finiteNum(p.x, 0)),
        y_mm: roundMm(finiteNum(p.y, 0)),
        rotation_deg: finiteNum(p.rotation, 0),
        shape_mil: p.box || (typeof p.width === 'number' ? { width: p.width, height: finiteNum(p.height, p.width) } : null),
      })),
    };
  });

  const lines = linesRaw.map((l, idx) => ({
    id: l.id || ('line-' + idx),
    layer: finiteNum(l.layer, 1),
    net: l.net || null,
    start_mm: [roundMm(finiteNum(l.x1, l.sx || 0)), roundMm(finiteNum(l.y1, l.sy || 0))],
    end_mm: [roundMm(finiteNum(l.x2, l.ex || 0)), roundMm(finiteNum(l.y2, l.ey || 0))],
    width_mm: roundMm(finiteNum(l.width, l.w || 6)),
    locked: Boolean(l.locked),
  }));

  const vias = viasRaw.map((v, idx) => ({
    id: v.id || ('via-' + idx),
    net: v.net || null,
    type: v.type != null ? v.type : 0,
    x_mm: roundMm(finiteNum(v.x, 0)),
    y_mm: roundMm(finiteNum(v.y, 0)),
    diameter_mm: roundMm(finiteNum(v.diameter, v.dia || 20)),
    hole_mm: roundMm(finiteNum(v.hole, 12)),
    locked: Boolean(v.locked),
  }));

  const pours = poursRaw.map((p, idx) => ({
    id: p.id || ('pour-' + idx),
    name: p.name || '',
    net: p.net || null,
    layer: finiteNum(p.layer, 1),
    locked: Boolean(p.locked),
  }));

  const netsSet = new Set();
  for (const n of (Array.isArray(data.nets) ? data.nets : [])) if (n) netsSet.add(typeof n === 'string' ? n : String(n.name || ''));
  for (const l of lines) if (l.net) netsSet.add(l.net);
  for (const v of vias) if (v.net) netsSet.add(v.net);
  for (const p of pins) if (p.net) netsSet.add(p.net);
  netsSet.delete('');

  const boardBox = extractBoardBoxMil(data);
  const warnings = [];
  if (!lines.length && data.traces && finiteNum(data.traces.lines, 0) > 0) {
    warnings.push('输入来源为 pcb_inspect 汇总快照（不含逐段走线坐标）；如需供 pcb_route_gate.py / pcb_spacing.py 检查，请传入 pcb_route_plan 的完整输出 JSON。');
  }

  return {
    schema: 'easyeda-pcb-snapshot/v1',
    sourceTool: rawSourceName(input),
    project: { id: projId, name: projName },
    document: { id: pcbId, projectId: projId, type: 3 },
    coordinateOrigin: 'EDA 原点',
    boardBox_mm: boardBox ? {
      minX: roundMm(boardBox.minX), minY: roundMm(boardBox.minY),
      maxX: roundMm(boardBox.maxX), maxY: roundMm(boardBox.maxY),
    } : null,
    parts,
    nets: Array.from(netsSet),
    lines,
    arcs: [],
    polylines: [],
    vias,
    pours,
    warnings,
  };
}

function rawSourceName(input) {
  return (input && input.tool) ? String(input.tool) : 'unknown';
}

function toPlaceCheck(input, opts = {}) {
  const { data } = unwrapInput(input);
  const boardBox = extractBoardBoxMil(data);
  if (!boardBox) throw new Error('无法确定板框尺寸（缺少 boardBox / components 包围盒）');
  const ox = boardBox.minX, oy = boardBox.minY;
  const bw = Math.max(0.1, roundMm(boardBox.maxX - boardBox.minX));
  const bh = Math.max(0.1, roundMm(boardBox.maxY - boardBox.minY));
  const edgeBand = finiteNum(opts.edgeBandMm, 2.5);

  const comps = Array.isArray(data.components) ? data.components : [];
  if (!comps.length) throw new Error('输入中未包含 components 数组，无法生成 place_check 输入');

  const parts = comps.map((c, idx) => {
    const ref = String(c.designator || c.ref || ('U_AUTO_' + (idx + 1)));
    const b = c.box || c.bbox;
    const cx = b ? (b.minX + b.maxX) / 2 : finiteNum(c.x, ox);
    const cy = b ? (b.minY + b.maxY) / 2 : finiteNum(c.y, oy);
    const wMil = b ? Math.max(1, b.maxX - b.minX) : Math.max(1, finiteNum(c.width, finiteNum(c.w, 20)));
    const hMil = b ? Math.max(1, b.maxY - b.minY) : Math.max(1, finiteNum(c.height, finiteNum(c.h, 20)));
    const layer = finiteNum(c.layer, 1);
    const side = sideFromLayer(layer) || 'top';
    const isEdge = /^(J|P|USB|CON|CN|HDR|SW|ANT)\d*/i.test(ref);
    return {
      ref,
      x: roundMm(cx - ox),
      y: roundMm(cy - oy),
      w: roundMm(wMil),
      h: roundMm(hMil),
      rot: finiteNum(c.rotation, finiteNum(c.rotation_deg, 0)),
      side,
      at_edge: isEdge,
    };
  });

  const regions = Array.isArray(data.regions) ? data.regions : [];
  const keepouts = [];
  for (let i = 0; i < regions.length; i += 1) {
    const r = regions[i];
    const b = r && (r.box || r.bbox);
    if (!b || typeof b.minX !== 'number') continue;
    keepouts.push({
      name: String(r.name || ('keepout-' + (i + 1))),
      x: roundMm(b.minX - ox),
      y: roundMm(b.minY - oy),
      w: Math.max(0.01, roundMm(b.maxX - b.minX)),
      h: Math.max(0.01, roundMm(b.maxY - b.minY)),
      side: sideFromLayer(r.layer) || 'both',
    });
  }

  return {
    board: { w: bw, h: bh, edge_band: edgeBand },
    parts,
    keepouts,
  };
}

function toInventory(input) {
  const { data } = unwrapInput(input);
  const comps = Array.isArray(data.components) ? data.components : [];
  return {
    components: comps.map((c, idx) => {
      const des = String(c.designator || c.ref || ('C_' + (idx + 1)));
      const layer = finiteNum(c.layer, 1);
      return {
        id: String(c.id || ('pcb-' + des)),
        designator: des,
        kind: kindFromDesignator(des),
        value: c.value != null ? String(c.value) : '',
        side: sideFromLayer(layer) || 'top',
        populated: c.populated !== false,
        value_source: '由 inspect_to_inventory.js 从 ' + rawSourceName(input) + ' 转换（请核对 BOM/装配版本）',
      };
    }),
  };
}

function convert(input, format = 'snapshot', opts = {}) {
  const f = String(format || 'snapshot').toLowerCase();
  if (f === 'snapshot') return toSnapshot(input);
  if (f === 'place') return toPlaceCheck(input, opts);
  if (f === 'inventory') return toInventory(input);
  throw new Error('不支持的 --format: ' + format + '（可用：snapshot / place / inventory）');
}

function parseArgs(argv) {
  const out = { input: null, format: 'snapshot', output: null, edgeBandMm: 2.5 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--format' || a === '-f') out.format = argv[++i];
    else if (a === '--output' || a === '-o') out.output = argv[++i];
    else if (a === '--edge-band-mm') out.edgeBandMm = Number(argv[++i]);
    else if (a === '--help' || a === '-h') out.help = true;
    else if (!out.input) out.input = a;
    else throw new Error('未知参数: ' + a);
  }
  return out;
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help || !args.input) {
      console.log('Usage: node scripts/js/inspect_to_inventory.js <input.json> [--format snapshot|place|inventory] [--output out.json] [--edge-band-mm 2.5]');
      process.exit(args.help ? 0 : 2);
    }
    const rawText = fs.readFileSync(path.resolve(args.input), 'utf8').replace(/^\uFEFF/, '');
    const input = JSON.parse(rawText);
    const result = convert(input, args.format, { edgeBandMm: args.edgeBandMm });
    const json = JSON.stringify(result, null, 2);
    if (args.output) {
      fs.writeFileSync(path.resolve(args.output), json, 'utf8');
      console.log(JSON.stringify({ ok: true, format: args.format, output: path.resolve(args.output) }));
    } else {
      console.log(json);
    }
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: e.message || String(e) }));
    process.exit(2);
  }
}

module.exports = { convert, toSnapshot, toPlaceCheck, toInventory };
