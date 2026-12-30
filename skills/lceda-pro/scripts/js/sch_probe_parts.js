// lceda-pro skill / sch_probe_parts.js (v5.5) — 通用器件与引脚批量只读探测工具
// 用途：画任何陌生板子前，一次 CLI 调用并发查回所有候选器件的真实立创 UUID、封装、全部引脚号与精确引脚名，
//       彻底消除 sch_from_spec 因盲猜引脚名（如 PA0 vs PA0-WKUP、GND vs GND_1）导致的反复试错。
// 特点：纯只读 Source/Library API，支持 -Headless，不修改工程/原理图；相同料号自动去重缓存。
//
// 参数（__CLI__.args）：
// {
//   "parts": [
//     "C8734",
//     { "query": "C14663", "designator": "C1" },
//     { "lcsc": "C165948", "subPartName": "", "libraryUuid": "" }
//   ],
//   "concurrency": 6,          // 可选，默认 6（1..12）
//   "includePinCoords": false, // 可选，true 时附带符号局部坐标 x/y 与出线边 side
//   "maxCandidates": 3         // 可选，找不到精确匹配时最多返回的候选器件摘要数
// }
const TOOL = 'sch_probe_parts';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_probe_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const unwrapSoft = (r) => {
  if (r && typeof r === 'object' && 'ok' in r && ('value' in r || 'error' in r)) return r.ok ? r.value : undefined;
  return r;
};
const fail = (code, message, data) => ({ ok: false, tool: TOOL, code, message, project: null, data: data || null, warnings: W, elapsedMs: now() - T0 });
const ok = (data, message) => ({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project: null, data, warnings: W, elapsedMs: now() - T0 });

function normPartRequest(item, idx) {
  if (typeof item === 'string') {
    const q = item.trim();
    return { index: idx, query: q, designator: null, libraryUuid: undefined, subPartName: undefined };
  }
  if (item && typeof item === 'object') {
    const q = String(item.query || item.lcsc || item.library || item.part || item.name || '').trim();
    return {
      index: idx,
      query: q,
      designator: item.designator || item.ref || null,
      libraryUuid: item.libraryUuid || undefined,
      subPartName: item.subPartName || undefined,
    };
  }
  return { index: idx, query: '', designator: null, libraryUuid: undefined, subPartName: undefined };
}

async function searchDevice(keyword, libraryUuid) {
  const isLcsc = /^C\d{3,}$/i.test(keyword);
  let list = [];
  if (isLcsc && eda.lib_Device && typeof eda.lib_Device.getByLcscIds === 'function') {
    const r = await eda.lib_Device.getByLcscIds(keyword.toUpperCase(), libraryUuid);
    list = Array.isArray(r) ? r : (r && (r.list || r.devices || r.items)) || (r ? [r] : []);
  }
  if (!list.length && eda.lib_Device && typeof eda.lib_Device.search === 'function') {
    try {
      list = (await eda.lib_Device.search(keyword, libraryUuid, undefined, undefined, 20, 1)) || [];
    } catch (e) {
      if (codeOf(e) === 'DOCUMENT_NOT_READY') {
        W.push('库列表尚未就绪，2s 后重试: ' + keyword);
        await sleep(2000);
        list = (await eda.lib_Device.search(keyword, libraryUuid, undefined, undefined, 20, 1)) || [];
      } else throw e;
    }
  }
  if (!list.length && isLcsc && eda.lib_Device && typeof eda.lib_Device.searchByProperties === 'function') {
    list = (await eda.lib_Device.searchByProperties({ supplierId: keyword.toUpperCase() }, libraryUuid, undefined, undefined, 10, 1)) || [];
  }
  return Array.isArray(list) ? list : [];
}

function chooseDevice(list, keyword) {
  const kw = String(keyword).toLowerCase();
  return list.find((d) => String(d.name || '').toLowerCase() === kw)
    || list.find((d) => String((d.otherProperty && d.otherProperty['Supplier Part']) || d.supplierId || '').toLowerCase() === kw)
    || list[0]
    || null;
}

function pinSideOf(pin, bbox) {
  if (!bbox || typeof pin.x !== 'number' || typeof pin.y !== 'number') return null;
  const dl = Math.abs(pin.x - bbox.minX);
  const dr = Math.abs(pin.x - bbox.maxX);
  const db = Math.abs(pin.y - bbox.minY);
  const dt = Math.abs(pin.y - bbox.maxY);
  const m = Math.min(dl, dr, db, dt);
  if (m === dl) return 'left';
  if (m === dr) return 'right';
  if (m === dt) return 'top';
  return 'bottom';
}

function sortPins(pins) {
  return pins.slice().sort((a, b) => {
    const na = Number(a.number), nb = Number(b.number);
    const fa = isFinite(na) && String(na) === String(a.number);
    const fb = isFinite(nb) && String(nb) === String(b.number);
    if (fa && fb) return na - nb;
    if (fa) return -1;
    if (fb) return 1;
    return String(a.number || '').localeCompare(String(b.number || ''));
  });
}

async function probeOne(req, opts) {
  if (!req.query) return { query: '', designator: req.designator, found: false, error: 'EMPTY_QUERY', pins: [] };
  const list = await searchDevice(req.query, req.libraryUuid);
  const dev = chooseDevice(list, req.query);
  if (!dev || typeof dev !== 'object') {
    return { query: req.query, designator: req.designator, found: false, error: 'DEVICE_NOT_FOUND', candidates: [], pins: [] };
  }

  let full = dev;
  let sym = dev.symbol || (dev.association && dev.association.symbol) || null;
  let fp = dev.footprint || (dev.association && dev.association.footprint) || null;
  if ((!sym || !sym.uuid || !sym.libraryUuid || !fp) && dev.uuid && eda.lib_Device && typeof eda.lib_Device.get === 'function') {
    try {
      const g = unwrapSoft(await eda.lib_Device.get(dev.uuid, dev.libraryUuid));
      if (g && typeof g === 'object') {
        full = Object.assign({}, dev, g);
        sym = sym || (g.association && g.association.symbol) || g.symbol || null;
        fp = fp || (g.association && g.association.footprint) || g.footprint || null;
      }
    } catch (e) {
      W.push('lib_Device.get(' + req.query + ') 失败: ' + msgOf(e));
    }
  }

  let geom = null;
  if (sym && sym.uuid && sym.libraryUuid && eda.lib_Symbol && typeof eda.lib_Symbol.getGeometry === 'function') {
    try {
      geom = unwrapSoft(await eda.lib_Symbol.getGeometry(sym.uuid, sym.libraryUuid, req.subPartName || undefined)) || null;
    } catch (e) {
      W.push('lib_Symbol.getGeometry(' + req.query + ') 失败: ' + msgOf(e));
    }
  }

  const bbox = (geom && (geom.bodyBBox || geom.fullBBox)) || null;
  const rawPins = (geom && Array.isArray(geom.pins)) ? geom.pins : [];
  const pins = sortPins(rawPins.map((p) => {
    const item = {
      number: String(p.pinNumber != null ? p.pinNumber : (p.number != null ? p.number : '')),
      name: String(p.pinName != null ? p.pinName : (p.name != null ? p.name : '')),
    };
    if (opts.includePinCoords) {
      if (typeof p.x === 'number') item.x = Math.round(p.x * 100) / 100;
      if (typeof p.y === 'number') item.y = Math.round(p.y * 100) / 100;
      const side = pinSideOf(p, bbox);
      if (side) item.side = side;
    }
    return item;
  }));

  const op = (full && full.otherProperty) || {};
  const lcsc = op['Supplier Part'] || full.supplierId || (/^C\d{3,}$/i.test(req.query) ? req.query.toUpperCase() : null);
  const footprintName = (fp && (fp.name || fp.displayName)) || op.FootprintName || op['Supplier Footprint'] || full.footprintName || null;

  const pin1 = rawPins.find((p) => String(p.pinNumber != null ? p.pinNumber : (p.number != null ? p.number : '')) === '1') || rawPins[0] || null;
  const pin1Side = pin1 ? pinSideOf(pin1, bbox) : null;
  const pinSummary = pins.map((p) => (p.name && p.name !== p.number ? (p.number + ':' + p.name) : p.number)).join(', ');
  const out = {
    query: req.query,
    designator: req.designator,
    found: true,
    device: {
      uuid: full.uuid || null,
      libraryUuid: full.libraryUuid || null,
      name: full.name || full.displayName || req.query || null,
      lcsc: lcsc || null,
      manufacturer: op.Manufacturer || full.manufacturer || null,
      manufacturerPart: op['Manufacturer Part'] || full.manufacturerId || null,
      footprint: footprintName,
      symbolUuid: (sym && sym.uuid) || null,
      symbolLibraryUuid: (sym && sym.libraryUuid) || null,
    },
    pinCount: pins.length,
    pin1Side,
    pins,
    pinSummary,
  };
  if (bbox && typeof bbox.minX === 'number' && typeof bbox.maxX === 'number') {
    out.bodySize = {
      width: Math.round((bbox.maxX - bbox.minX) * 100) / 100,
      height: Math.round((bbox.maxY - bbox.minY) * 100) / 100,
    };
  }
  if (opts.maxCandidates > 0 && list.length > 1) {
    out.otherCandidates = list.slice(1, 1 + opts.maxCandidates).map((d) => ({
      name: d.name || null,
      lcsc: (d.otherProperty && d.otherProperty['Supplier Part']) || d.supplierId || null,
      uuid: d.uuid || null,
    }));
  }
  return out;
}

return (async () => {
  try {
    const rawParts = Array.isArray(A.parts) ? A.parts : (Array.isArray(A.queries) ? A.queries : (A.query ? [A.query] : []));
    if (!rawParts.length) {
      return fail('INVALID_ARGS', '缺少必填参数 parts（字符串或对象数组，如 ["C8734", {"query":"C14663","designator":"C1"}]）');
    }
    if (!eda || !eda.lib_Device) {
      return fail('API_UNAVAILABLE', '当前环境缺少 eda.lib_Device API');
    }

    const reqs = rawParts.map(normPartRequest);
    const opts = {
      concurrency: Math.max(1, Math.min(12, Number(A.concurrency) || 6)),
      includePinCoords: !!A.includePinCoords,
      maxCandidates: A.maxCandidates == null ? 2 : Math.max(0, Number(A.maxCandidates) || 0),
    };

    // 相同 query+libraryUuid+subPartName 自动去重，减少重复库查询
    const uniqueMap = new Map();
    const uniqueReqs = [];
    for (const r of reqs) {
      const k = r.query.toUpperCase() + '|' + (r.libraryUuid || '') + '|' + (r.subPartName || '');
      if (!uniqueMap.has(k)) {
        uniqueMap.set(k, null);
        uniqueReqs.push({ key: k, req: r });
      }
    }

    for (let i = 0; i < uniqueReqs.length; i += opts.concurrency) {
      const batch = uniqueReqs.slice(i, i + opts.concurrency);
      const resBatch = await Promise.all(batch.map((b) => probeOne(b.req, opts).catch((e) => ({
        query: b.req.query, designator: b.req.designator, found: false, error: codeOf(e) + ': ' + msgOf(e), pins: [],
      }))));
      for (let j = 0; j < batch.length; j++) {
        uniqueMap.set(batch[j].key, resBatch[j]);
      }
    }

    const results = reqs.map((r) => {
      const k = r.query.toUpperCase() + '|' + (r.libraryUuid || '') + '|' + (r.subPartName || '');
      const base = uniqueMap.get(k);
      return Object.assign({}, base, { designator: r.designator });
    });

    const missing = results.filter((r) => !r.found).map((r) => r.query || '(empty)');
    const totalPins = results.reduce((s, r) => s + (r.pinCount || 0), 0);
    return ok({
      summary: {
        requested: reqs.length,
        uniqueProbed: uniqueReqs.length,
        found: results.filter((r) => r.found).length,
        missingCount: missing.length,
        missing,
        totalPins,
      },
      parts: results,
    }, 'probed ' + results.filter((r) => r.found).length + '/' + reqs.length + ' parts (unique ' + uniqueReqs.length + ')');
  } catch (e) {
    return fail(codeOf(e), msgOf(e));
  }
})();
