// lceda-pro skill / scripts/lib/gnd_island.js (v5.8 P0-B stage 6)
// GND 孤岛 / ratline 闭环的纯计算与官方 getRatlines 分页适配。
// 零第三方依赖；不创建图元，不调用自动布线。
'use strict';

const EPS = 0.01;
const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round = (v, p) => Math.round(v * 10 ** (p || 3)) / 10 ** (p || 3);
function numeric(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function pointOf(value) {
  if (Array.isArray(value) && value.length >= 2) {
    const x = numeric(value[0]), y = numeric(value[1]);
    return x !== null && y !== null ? { x, y } : null;
  }
  if (value && typeof value === 'object') {
    const x = numeric(value.x), y = numeric(value.y);
    return x !== null && y !== null ? { x, y } : null;
  }
  return null;
}

function endpointsOf(item) {
  const r = item || {};
  const start = pointOf(r.start) || pointOf([r.startX !== undefined ? r.startX : r.x1, r.startY !== undefined ? r.startY : r.y1]);
  const end = pointOf(r.end) || pointOf([r.endX !== undefined ? r.endX : r.x2, r.endY !== undefined ? r.endY : r.y2]);
  return { start, end };
}

function normalizeRatline(original) {
  const r = original && typeof original === 'object' ? original : {};
  const { start, end } = endpointsOf(r);
  let length = finite(r.length);
  if (length === null && start && end) length = Math.hypot(end.x - start.x, end.y - start.y);
  const coincident = !!(start && end && start.x === end.x && start.y === end.y);
  const ghost = (length !== null && length <= EPS) || coincident;
  return {
    id: r.id || r.primitiveId || null,
    net: String(r.net || r.netName || ''),
    startId: r.startId || r.startPrimitiveId || null,
    endId: r.endId || r.endPrimitiveId || null,
    start, end, length, ghost,
    unknownLength: length === null,
  };
}

function summarizeRatlines(rawItems, net, options) {
  const opts = options || {};
  const all = (Array.isArray(rawItems) ? rawItems : []).map(normalizeRatline);
  const real = all.filter((r) => !r.ghost);
  const ghosts = all.filter((r) => r.ghost);
  const target = real.filter((r) => r.net === net);
  const byNetMap = new Map();
  for (const r of real) {
    const key = r.net || '(no-net)';
    const cur = byNetMap.get(key) || { net: key, count: 0, length: 0 };
    cur.count += 1;
    cur.length += finite(r.length) || 0;
    byNetMap.set(key, cur);
  }
  const measured = opts.measured === true;
  return {
    status: measured ? 'MEASURED' : 'UNMEASURED',
    available: opts.available !== false,
    reason: measured ? null : (opts.reason || 'NO_REAL_RATLINE_DATA'),
    total: real.length,
    netTotal: target.length,
    rawTotal: all.length,
    ghostCount: ghosts.length,
    length: round(real.reduce((sum, r) => sum + (finite(r.length) || 0), 0)),
    netLength: round(target.reduce((sum, r) => sum + (finite(r.length) || 0), 0)),
    byNet: Array.from(byNetMap.values()).map((x) => ({ net: x.net, count: x.count, length: round(x.length) })),
    items: real,
    ghosts: ghosts.slice(0, 50),
    unknownLengthCount: real.filter((r) => r.unknownLength).length,
    requiresReopen: ghosts.length > 0,
  };
}

async function readRatlines(eda, net, options) {
  const opts = options || {};
  if (!eda || !eda.pcb_Document || typeof eda.pcb_Document.getRatlines !== 'function') {
    return summarizeRatlines([], net, { available: false, measured: false, reason: 'RATLINE_API_UNAVAILABLE' });
  }
  const items = [];
  let cursor;
  let guard = 0;
  try {
    do {
      const page = await eda.pcb_Document.getRatlines({ cursor, limit: 1000 });
      if (!page || !Array.isArray(page.items)) {
        return summarizeRatlines([], net, { available: false, measured: false, reason: 'RATLINE_PAGE_INVALID' });
      }
      items.push(...page.items);
      cursor = page.nextCursor;
      if (!page.hasMore || !cursor) break;
      guard += 1;
      if (guard > 100) {
        return summarizeRatlines(items, net, { available: false, measured: false, reason: 'RATLINE_PAGINATION_TRUNCATED' });
      }
    } while (true);
  } catch (e) {
    return summarizeRatlines([], net, { available: false, measured: false, reason: 'RATLINE_READ_FAILED: ' + String((e && e.message) || e) });
  }
  // 旧 mock 的 items:[] 与真实“已闭环”无法区分；before 必须诚实标 UNMEASURED。
  // after 在 before 已有真实飞线时允许空数组表示 0 条剩余飞线。
  const normalized = items.map(normalizeRatline);
  const hasReal = normalized.some((r) => !r.ghost);
  return summarizeRatlines(items, net, {
    available: true,
    measured: hasReal || opts.emptyMeasured === true,
    reason: hasReal ? null : (normalized.length ? 'ONLY_ZERO_LENGTH_GHOSTS' : 'RATLINES_EMPTY_UNMEASURED'),
  });
}

function DSU(size) {
  const parent = Array.from({ length: size }, (_, i) => i);
  const rank = Array.from({ length: size }, () => 0);
  function find(x) {
    let n = x;
    while (parent[n] !== n) n = parent[n];
    while (parent[x] !== x) { const next = parent[x]; parent[x] = n; x = next; }
    return n;
  }
  function union(a, b) {
    let ra = find(a), rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) { const t = ra; ra = rb; rb = t; }
    parent[rb] = ra;
    if (rank[ra] === rank[rb]) rank[ra] += 1;
  }
  return { find, union, parent: parent.slice() };
}

function layersOf(x) {
  if (Array.isArray(x.layers) && x.layers.length) return x.layers.map(Number).filter(Number.isFinite);
  if (Array.isArray(x.layerIds) && x.layerIds.length) return x.layerIds.map(Number).filter(Number.isFinite);
  const layer = finite(Number(x.layer));
  return layer !== null ? [layer] : [];
}

function nodeLabel(node) {
  if (node.type === 'pad') return String(node.designator || '?') + '.' + String(node.pad || '?');
  return String(node.id || node.key);
}

function publicNode(node) {
  return {
    id: node.id || null,
    type: node.type,
    designator: node.designator || null,
    pad: node.pad || null,
    node: nodeLabel(node),
    net: node.net,
    x: finite(node.x), y: finite(node.y),
    layers: layersOf(node),
  };
}

function boxOf(pad) {
  if (pad.box) return pad.box;
  if (pad.bbox) return pad.bbox;
  const hw = finite(pad.hw), hh = finite(pad.hh);
  if (hw !== null && hh !== null) return { minX: pad.x - hw, maxX: pad.x + hw, minY: pad.y - hh, maxY: pad.y + hh };
  return null;
}

function endpointTouchesNode(point, node) {
  if (!point) return false;
  if (node.type === 'line') {
    return Math.hypot(point.x - node.x1, point.y - node.y1) <= 1 || Math.hypot(point.x - node.x2, point.y - node.y2) <= 1;
  }
  if (node.type === 'via') return Math.hypot(point.x - node.x, point.y - node.y) <= Math.max(1, finite(node.r) || 0) + 0.5;
  const b = boxOf(node);
  if (b) return point.x >= b.minX - 0.5 && point.x <= b.maxX + 0.5 && point.y >= b.minY - 0.5 && point.y <= b.maxY + 0.5;
  return Math.hypot(point.x - node.x, point.y - node.y) <= 1;
}

function sharesLayer(a, b) {
  if (a.type === 'via' || b.type === 'via') return true;
  const al = layersOf(a), bl = layersOf(b);
  if (!al.length || !bl.length) return true;
  return al.some((l) => bl.includes(l));
}

function buildGroundGraph(input) {
  const src = input || {};
  const net = String(src.net || 'GND');
  const nodes = [];
  for (const p of (src.pads || [])) {
    if (String(p.net || '') !== net || finite(p.x) === null || finite(p.y) === null) continue;
    nodes.push(Object.assign({}, p, { type: 'pad', key: 'pad:' + String(p.id || nodeLabel(Object.assign({ type: 'pad' }, p))), id: p.id || null,
      designator: p.designator || p.des || '', pad: p.pad || p.padNumber || p.number || '' }));
  }
  for (const v of (src.vias || [])) {
    if (String(v.net || '') !== net || finite(v.x) === null || finite(v.y) === null) continue;
    nodes.push(Object.assign({}, v, { type: 'via', key: 'via:' + String(v.id || (v.x + ',' + v.y)), id: v.id || null, layers: layersOf(v).length ? layersOf(v) : [1, 2] }));
  }
  for (const l of (src.lines || [])) {
    if (String(l.net || '') !== net || ![l.x1, l.y1, l.x2, l.y2].every((v) => finite(v) !== null)) continue;
    nodes.push(Object.assign({}, l, { type: 'line', key: 'line:' + String(l.id || (l.x1 + ',' + l.y1 + '-' + l.x2 + ',' + l.y2)), id: l.id || null }));
  }
  const byId = new Map();
  nodes.forEach((n, i) => { n.index = i; if (n.id) byId.set(String(n.id), i); });
  const dsu = DSU(nodes.length);
  // 实际铜连接：线端点落在同层焊盘/过孔，或同层线端点互接。
  for (const line of nodes.filter((n) => n.type === 'line')) {
    for (const other of nodes) {
      if (other.index === line.index || !sharesLayer(line, other)) continue;
      const a = { x: line.x1, y: line.y1 }, b = { x: line.x2, y: line.y2 };
      if (other.type === 'line') {
        if (other.index < line.index) continue;
        if ([a, b].some((p) => endpointTouchesNode(p, other))) dsu.union(line.index, other.index);
      } else if (endpointTouchesNode(a, other) || endpointTouchesNode(b, other)) dsu.union(line.index, other.index);
    }
  }

  const rats = (Array.isArray(src.ratlines) ? src.ratlines : []).map(normalizeRatline).filter((r) => !r.ghost && r.net === net);
  const external = [];
  function resolve(id, point, side) {
    if (id && byId.has(String(id))) return byId.get(String(id));
    if (point) {
      const hits = nodes.filter((n) => endpointTouchesNode(point, n));
      hits.sort((a, b) => (a.type === 'pad' ? -1 : 0) - (b.type === 'pad' ? -1 : 0));
      if (hits.length) return hits[0].index;
    }
    const key = 'external:' + String(id || side + ':' + (point ? point.x + ',' + point.y : 'unknown'));
    const existing = external.findIndex((n) => n.key === key);
    if (existing >= 0) return existing;
    const n = { key, id: id || null, type: 'external', designator: '', pad: '', net,
      x: point ? point.x : null, y: point ? point.y : null, layers: [], index: nodes.length + external.length };
    external.push(n);
    return n.index;
  }

  const resolvedRats = rats.map((r, index) => {
    const startIndex = resolve(r.startId, r.start, 'start' + index);
    const endIndex = resolve(r.endId, r.end, 'end' + index);
    return { rat: r, index, startIndex, endIndex };
  });
  const allNodes = nodes.concat(external);
  const logical = DSU(allNodes.length);
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) if (dsu.find(i) === dsu.find(j)) logical.union(i, j);
  }
  for (const r of resolvedRats) logical.union(r.startIndex, r.endIndex);
  const unresolved = resolvedRats.map(({ rat, startIndex, endIndex }) => {
    const startNode = allNodes[startIndex], endNode = allNodes[endIndex];
    const padCandidates = [startNode, endNode].filter((n) => n && n.type === 'pad');
    const selected = padCandidates[0] || startNode || endNode;
    const samePhysical = startIndex < nodes.length && endIndex < nodes.length && dsu.find(startIndex) === dsu.find(endIndex);
    return {
      designator: selected && selected.designator ? selected.designator : null,
      pad: selected && selected.pad ? selected.pad : null,
      node: selected ? nodeLabel(selected) : null,
      net,
      startId: rat.startId || (startNode && startNode.id) || null,
      endId: rat.endId || (endNode && endNode.id) || null,
      reason: samePhysical ? 'STALE_RATLINE_SAME_PHYSICAL_COMPONENT' : 'GND_ISLAND_OPEN',
      ratIndex: resolvedRats.findIndex((r) => r.rat === rat),
      start: rat.start, end: rat.end, length: rat.length,
      startNode: startNode ? publicNode(startNode) : null,
      endNode: endNode ? publicNode(endNode) : null,
      islandId: 'island-' + logical.find(startIndex),
    };
  });
  const groups = new Map();
  allNodes.forEach((n, i) => {
    const root = logical.find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(i);
  });
  const islands = Array.from(groups.entries()).map(([root, indices]) => {
    const open = unresolved.filter((u) => {
      const rr = resolvedRats[u.ratIndex];
      return rr && logical.find(rr.startIndex) === root;
    });
    return {
      id: 'island-' + root,
      net,
      closed: open.length === 0,
      status: open.length ? 'OPEN' : 'CLOSED_BY_GRAPH',
      nodeCount: indices.length,
      nodes: indices.map((i) => publicNode(allNodes[i])),
      unresolvedCount: open.length,
    };
  });
  return { net, islands, unresolved, nodes: nodes.map(publicNode) };
}

function projectRatlines(before, input) {
  const src = input || {};
  if (!before || before.status !== 'MEASURED') {
    return summarizeRatlines([], src.net || 'GND', { available: false, measured: false, reason: 'BEFORE_UNMEASURED' });
  }
  const ids = new Set((src.targetIds || []).filter(Boolean).map(String));
  const labels = new Set((src.targetNodes || []).filter(Boolean).map(String));
  const pads = (src.pads || []).filter((p) => ids.has(String(p.id)) || labels.has(String((p.designator || p.des) + '.' + (p.pad || p.padNumber || p.number))));
  const remaining = before.items.filter((r) => {
    if (r.net !== src.net) return true;
    if ((r.startId && ids.has(String(r.startId))) || (r.endId && ids.has(String(r.endId)))) return false;
    return !pads.some((p) => endpointTouchesNode(r.start, Object.assign({ type: 'pad' }, p)) || endpointTouchesNode(r.end, Object.assign({ type: 'pad' }, p)));
  });
  const projected = summarizeRatlines(remaining, src.net || 'GND', { available: true, measured: true });
  projected.ghostCount = before.ghostCount;
  projected.rawTotal = remaining.length + before.ghostCount;
  projected.ghosts = before.ghosts;
  projected.requiresReopen = before.requiresReopen;
  return projected;
}

module.exports = {
  EPS,
  normalizeRatline,
  summarizeRatlines,
  readRatlines,
  buildGroundGraph,
  projectRatlines,
};
