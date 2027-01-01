// ---------- Sieć dróg OSM, pamięć podręczna, Dijkstra i rysowanie zasięgu ----------
function openRoadCacheDb() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  if (roadCacheDbPromise) return roadCacheDbPromise;
  roadCacheDbPromise = new Promise(resolve => {
    const request = indexedDB.open('zasieg-osm-cache-poznan-v3', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('roadData')) db.createObjectStore('roadData', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return roadCacheDbPromise;
}

async function readRoadCache() {
  const db = await openRoadCacheDb();
  if (!db) return [];
  return new Promise(resolve => {
    try {
      const tx = db.transaction('roadData', 'readonly');
      const req = tx.objectStore('roadData').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}

async function saveRoadCache(entry) {
  const db = await openRoadCacheDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction('roadData', 'readwrite');
      const store = tx.objectStore('roadData');
      store.put(entry);
      tx.oncomplete = async () => {
        const all = await readRoadCache();
        if (all.length > 12) {
          all.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
          const remove = all.slice(12).map(x => x.id);
          try {
            const cleanup = db.transaction('roadData', 'readwrite');
            remove.forEach(id => cleanup.objectStore('roadData').delete(id));
          } catch {}
        }
        resolve(true);
      };
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch { resolve(false); }
  });
}

function cacheCovers(entry, lat, lon, neededRadius, mode) {
  return entry.scope === 'poznan' && entry.mode === mode && hav([entry.lat, entry.lon], [lat, lon]) + neededRadius <= entry.radius;
}

async function findCachedRoadGraph(lat, lon, neededRadius, mode) {
  let entry = roadCaches.find(x => cacheCovers(x, lat, lon, neededRadius, mode));
  if (entry) return entry;
  const stored = await readRoadCache();
  stored.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  for (const item of stored) {
    if (!cacheCovers(item, lat, lon, neededRadius, mode)) continue;
    entry = { ...item, graph: buildGraph(item.data, item.mode) };
    roadCaches.push(entry);
    return entry;
  }
  return null;
}

async function fetchRoads(lat, lon, r, mode, outerSignal) {
  const rad = Math.ceil(r);
  const wayQuery = mode === 'bicycle'
    ? `(way["highway"]["highway"!~"motorway|motorway_link|trunk|trunk_link|construction|proposed|raceway|steps|footway|pedestrian|corridor|bus_guideway|escape"]["bicycle"!="no"]["access"!~"private|no"](around:${rad},${lat},${lon})(area.poznan);way["highway"~"footway|pedestrian"]["bicycle"~"yes|designated|permissive"]["access"!~"private|no"](around:${rad},${lat},${lon})(area.poznan);)`
    : `(way["highway"]["highway"!~"motorway|motorway_link|trunk|trunk_link|construction|proposed|raceway|bus_guideway|escape|cycleway"]["foot"!="no"]["access"!~"private|no"](around:${rad},${lat},${lon})(area.poznan);way["highway"="cycleway"]["foot"~"yes|designated|permissive"]["access"!~"private|no"](around:${rad},${lat},${lon})(area.poznan);)`;
  const q = `[out:json][timeout:50];area(${POZNAN_OSM_AREA_ID})->.poznan;${wayQuery};(._;>;);out body qt;`;
  const errors = [];

  for (const baseUrl of OVERPASS) {
    for (const method of ['GET', 'POST']) {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (outerSignal && outerSignal.aborted) {
          const e = new Error('Anulowano'); e.name = 'AbortError'; throw e;
        }
        const controller = new AbortController();
        let timedOut = false;
        const onOuterAbort = () => controller.abort();
        if (outerSignal) outerSignal.addEventListener('abort', onOuterAbort, { once: true });
        const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 42000);
        try {
          const options = { method, mode: 'cors', headers: { 'Accept': 'application/json' }, signal: controller.signal };
          let url = baseUrl;
          if (method === 'GET') url += '?data=' + encodeURIComponent(q);
          else {
            options.headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
            options.body = 'data=' + encodeURIComponent(q);
          }
          const res = await fetch(url, options);
          const body = await res.text();
          if (!res.ok) {
            const detail = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 130);
            const err = new Error(`HTTP ${res.status}${detail ? ': ' + detail : ''}`);
            err.status = res.status;
            throw err;
          }
          let data;
          try { data = JSON.parse(body); }
          catch { throw new Error('serwer zwrócił odpowiedź inną niż JSON (możliwy HTML/CORS/proxy)'); }
          if (!data || !Array.isArray(data.elements)) throw new Error('odpowiedź nie zawiera elementów OSM');
          if (!data.elements.some(el => el.type === 'way')) throw new Error('w pobranym obszarze nie znaleziono dróg');
          return data;
        } catch (err) {
          if (outerSignal && outerSignal.aborted) throw err;
          const reason = timedOut ? 'timeout po 42 s' : (err.message || String(err));
          errors.push(`${new URL(baseUrl).hostname} ${method}${attempt ? ' ponowienie' : ''}: ${reason}`);
          const retryable = timedOut || [429, 502, 503, 504].includes(err.status);
          if (attempt === 0 && retryable) await sleep(err.status === 429 ? 2500 : 1200);
          else break;
        } finally {
          clearTimeout(timeout);
          if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
        }
      }
    }
  }
  throw new Error('Nie udało się pobrać sieci dróg OSM. Możliwe przeciążenie Overpass lub blokada połączenia. Spróbuj ponownie za chwilę. Szczegóły: ' + errors.join(' | '));
}

function bicycleDirection(tags) {
  if (!tags) return 0;
  if (tags['oneway:bicycle'] === 'no' || tags.cycleway === 'opposite' ||
      tags['cycleway:left'] === 'opposite_lane' || tags['cycleway:right'] === 'opposite_lane' ||
      tags['cycleway:both'] === 'opposite_lane') return 0;
  if (tags.oneway === '-1') return -1;
  if (tags.oneway === 'yes' || tags.oneway === '1' || tags.oneway === 'true' || tags.junction === 'roundabout') return 1;
  return 0;
}

function buildGraph(data, mode) {
  const nodes = new Map(), adj = new Map(), edges = [];
  const edgeSet = new Set();
  for (const el of data.elements) if (el.type === 'node') nodes.set(el.id, [el.lat, el.lon]);
  const link = (a, b, d, steps) => {
    let list = adj.get(a);
    if (!list) { list = []; adj.set(a, list); }
    list.push([b, d, steps]);
  };
  for (const w of data.elements) {
    if (w.type !== 'way') continue;
    const tags = w.tags || {};
    const isSteps = tags.highway === 'steps';
    const dir = mode === 'bicycle' ? bicycleDirection(tags) : 0;
    for (let i = 0; i < w.nodes.length - 1; i++) {
      const a = w.nodes[i], b = w.nodes[i + 1], na = nodes.get(a), nb = nodes.get(b);
      if (!na || !nb || a === b) continue;
      const d = hav(na, nb);
      if (d <= 0) continue;
      const u = dir === -1 ? b : a;
      const v = dir === -1 ? a : b;
      const bi = dir === 0;
      const key = bi ? (u < v ? `${u}_${v}` : `${v}_${u}`) : `${u}>${v}`;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({ u, v, w: d, bi, steps: isSteps });
      link(u, v, d, isSteps);
      if (bi) link(v, u, d, isSteps);
    }
  }
  return { nodes, adj, edges };
}

function dijkstra(g, seeds, maxD, stepsFactor = 1) {
  const dist = new Map(), heap = new Heap();
  for (const [nodeId, offset] of seeds) {
    if (offset <= maxD && (!dist.has(nodeId) || offset < dist.get(nodeId))) {
      dist.set(nodeId, offset);
      heap.push(offset, nodeId);
    }
  }
  while (heap.size) {
    const [d, u] = heap.pop();
    if (d > dist.get(u)) continue;
    const nbrs = g.adj.get(u);
    if (!nbrs) continue;
    for (let i = 0; i < nbrs.length; i++) {
      const [v, w, isSteps] = nbrs[i];
      const nd = d + (isSteps ? w * stepsFactor : w);
      if (nd <= maxD && nd < (dist.has(v) ? dist.get(v) : Infinity)) {
        dist.set(v, nd);
        heap.push(nd, v);
      }
    }
  }
  return dist;
}

async function run() {
  if (!activePoint) return;
  const start = { lat: activePoint.lat, lng: activePoint.lng };
  const sourcePointId = activePoint.id;
  const minutes = selectedMinutes();
  const sp = USERS[selectedUserKey()];
  const mPerMin = sp.kmh * 1000 / 60;
  const maxD = mPerMin * minutes;
  cancelActiveRun();
  const token = runId;
  const controller = new AbortController();
  activeRunAbort = controller;
  runBtn.disabled = true;
  try {
    const radius = Math.ceil(maxD * 1.15 + 120);
    let cached = await findCachedRoadGraph(start.lat, start.lng, radius, sp.mode);
    if (!cached) {
      setStatus('Pobieranie sieci dróg OSM… (pierwsze pobranie tego obszaru może potrwać kilka sekund)', 'busy');
      showMapToast('Pobieranie sieci dróg OSM…', 'busy');
      const data = await fetchRoads(start.lat, start.lng, radius, sp.mode, controller.signal);
      if (token !== runId || activePoint?.id !== sourcePointId) return;
      cached = {
        id: `poznan_${sp.mode}_${start.lat.toFixed(5)}_${start.lng.toFixed(5)}_${radius}`,
        scope: 'poznan', lat: start.lat, lon: start.lng, radius, mode: sp.mode,
        data, graph: buildGraph(data, sp.mode), savedAt: Date.now()
      };
      roadCaches.push(cached);
      saveRoadCache({ id: cached.id, scope: 'poznan', lat: cached.lat, lon: cached.lon, radius: cached.radius,
        mode: cached.mode, data: cached.data, savedAt: cached.savedAt });
    } else {
      setStatus('Wykorzystuję lokalnie zapisaną sieć dróg OSM…', 'busy');
      showMapToast('Liczenie zasięgu…', 'busy');
    }
    if (token !== runId || activePoint?.id !== sourcePointId) return;
    setStatus('Liczenie zasięgu…', 'busy');
    await new Promise(r => setTimeout(r, 16));
    const g = cached.graph;
    if (!g.edges.length) throw new Error('W pobranym obszarze nie znaleziono dróg w danych OSM.');

    const startPt = [start.lat, start.lng];
    let bestEdge = null, bestProj = null, snap = Infinity;
    for (let i = 0; i < g.edges.length; i++) {
      const e = g.edges[i];
      const pu = g.nodes.get(e.u), pv = g.nodes.get(e.v);
      const proj = projectPointOnSegment(startPt, pu, pv);
      if (proj.dist < snap) { snap = proj.dist; bestEdge = e; bestProj = proj; }
    }
    if (!bestEdge) throw new Error('W pobliżu tego punktu nie ma dróg w danych OSM.');
    if (snap > maxD) throw new Error('Najbliższa droga jest dalej niż zasięg (' + fmt(snap) + ' m). Wybierz punkt bliżej ulicy.');

    const stepsFactor = sp.stepsFactor || 1;
    const edgeFactor = bestEdge.steps ? stepsFactor : 1;
    const seeds = [];
    let snapSplit = null;
    if (bestProj.t <= 1e-4) {
      seeds.push([bestEdge.u, snap]);
    } else if (bestProj.t >= 1 - 1e-4) {
      seeds.push([bestEdge.v, snap]);
    } else {
      const lenToU = bestEdge.w * bestProj.t;
      const lenToV = bestEdge.w * (1 - bestProj.t);
      const dToV = snap + lenToV * edgeFactor;
      if (dToV <= maxD) seeds.push([bestEdge.v, dToV]);
      if (bestEdge.bi) {
        const dToU = snap + lenToU * edgeFactor;
        if (dToU <= maxD) seeds.push([bestEdge.u, dToU]);
      }
      snapSplit = { edge: bestEdge, pt: bestProj.pt, t: bestProj.t, lenToU, lenToV };
    }

    const dist = dijkstra(g, seeds, maxD, stepsFactor);
    if (token !== runId || activePoint?.id !== sourcePointId) return;
    render(g, dist, maxD, minutes, sp, snap, startPt, bestProj.pt, sourcePointId, snapSplit);
    setStatus(`Dodano analizę: ${sp.name}, ${minutes} min. Możesz dodać kolejną warstwę do porównania.`, 'ok');
    showMapToast(`Dodano: ${sp.name} · ${minutes} min`, 'info', 2600);
  } catch (err) {
    if (token === runId && err.name !== 'AbortError') {
      setStatus(err.message, 'error');
      showMapToast('Nie udało się policzyć zasięgu', 'error', 3600);
    }
  } finally {
    if (token === runId) {
      runBtn.disabled = false;
      activeRunAbort = null;
    }
  }
}

function render(g, dist, maxD, minutes, sp, snap, startPt, snapPt, sourcePointId, snapSplit) {
  const group = L.layerGroup();
  const color = ['#0d6e6e','#c2662d','#4b6cb7','#83589c','#3c8252','#b58324'][(analysisCounter++) % 6];
  const segs = [];
  const hullPts = [];
  let roadLen = 0;
  const stepsFactor = sp.stepsFactor || 1;

  const sample = (a, b, len) => {
    const n = Math.max(1, Math.ceil(len / 80));
    for (let i = 0; i <= n; i++) hullPts.push(lerp(a, b, i / n));
  };

  function collectEdge(pu, pv, du, dv, w, bi, factor) {
    const cost = w * factor;
    const ru = du !== undefined ? maxD - du : -1;
    const rv = bi && dv !== undefined ? maxD - dv : -1;
    if (bi) {
      if (ru >= 0 && rv >= 0 && ru + rv >= cost) {
        segs.push([pu, pv]);
        roadLen += w;
        sample(pu, pv, w);
        return;
      }
      if (ru > 0) {
        const frac = Math.min(1, ru / cost), end = frac >= 1 ? pv : lerp(pu, pv, frac);
        segs.push([pu, end]);
        roadLen += w * frac;
        sample(pu, end, w * frac);
      }
      if (rv > 0) {
        const frac = Math.min(1, rv / cost), end = frac >= 1 ? pu : lerp(pv, pu, frac);
        segs.push([pv, end]);
        roadLen += w * frac;
        sample(pv, end, w * frac);
      }
    } else if (ru > 0) {
      const frac = Math.min(1, ru / cost), end = frac >= 1 ? pv : lerp(pu, pv, frac);
      segs.push([pu, end]);
      roadLen += w * frac;
      sample(pu, end, w * frac);
    }
  }

  for (let i = 0; i < g.edges.length; i++) {
    const e = g.edges[i];
    if (snapSplit && e === snapSplit.edge) continue;
    const du = dist.get(e.u), dv = dist.get(e.v);
    if (du === undefined && (!e.bi || dv === undefined)) continue;
    collectEdge(g.nodes.get(e.u), g.nodes.get(e.v), du, dv, e.w, e.bi, e.steps ? stepsFactor : 1);
  }

  if (snapSplit) {
    const e = snapSplit.edge;
    const factor = e.steps ? stepsFactor : 1;
    const pu = g.nodes.get(e.u), pv = g.nodes.get(e.v);
    collectEdge(snapSplit.pt, pv, snap, dist.get(e.v), snapSplit.lenToV, e.bi, factor);
    if (e.bi) collectEdge(snapSplit.pt, pu, snap, dist.get(e.u), snapSplit.lenToU, true, factor);
    else if (dist.has(e.u)) collectEdge(pu, snapSplit.pt, dist.get(e.u), undefined, snapSplit.lenToU, false, factor);
  }

  let areaHa = null, polyFeature = null;
  try {
    let pts = hullPts;
    if (pts.length > 1800) { const step = Math.ceil(pts.length / 1800); pts = pts.filter((_, i) => i % step === 0); }
    const fc = turf.featureCollection(pts.map(p => turf.point([p[1], p[0]])));
    let poly = null;
    try { poly = turf.concave(fc, { maxEdge: sp.mode === 'bicycle' ? 0.35 : 0.25, units: 'kilometers' }); } catch (e) { poly = null; }
    if (!poly) poly = turf.convex(fc);
    if (poly) {
      areaHa = turf.area(poly) / 10000;
      polyFeature = poly;
      L.geoJSON(poly, { style: { color, weight: 1.5, opacity: 0.78, fillColor: color, fillOpacity: 0.14 } }).addTo(group);
    }
  } catch (e) {}

  if (segs.length) L.polyline(segs, { color, weight: 3, opacity: 0.9, interactive: false }).addTo(group);
  if (snap > 15) L.polyline([startPt, snapPt], { color, weight: 2, dashArray: '4 5', opacity: 0.8 }).addTo(group);

  const rows = [
    ['Użytkownik', `${sp.name} (${fmt(sp.kmh, 1)} km/h)`],
    ['Czas analizy', `${minutes} min`],
    ['Maks. droga po sieci', `${fmt(maxD)} m`],
    ['Długość dróg w zasięgu', `${fmt(roadLen / 1000, 1)} km`],
    ['Obszar zasięgu', areaHa === null ? 'brak' : `${fmt(areaHa, 1)} ha`],
    ['Do najbliższej drogi', `${fmt(snap)} m`]
  ];

  group.addTo(map);
  const analysis = {
    id: analysisCounter,
    pointId: sourcePointId,
    mode: sp.mode,
    name: `${sp.name} · ${minutes} min`,
    color, group, visible: true, rows,
    geo: { poly: polyFeature, segs, snapLine: snap > 15 ? [startPt, snapPt] : null },
    meta: {
      uzytkownik: sp.name, tryb: sp.mode, predkosc_kmh: sp.kmh, czas_min: minutes,
      maks_droga_m: Math.round(maxD),
      dlugosc_drog_km: Math.round(roadLen / 100) / 10,
      obszar_ha: areaHa === null ? null : Math.round(areaHa * 10) / 10,
      do_drogi_m: Math.round(snap)
    }
  };
  analyses.push(analysis);
  selectedAnalysisId = analysis.id;
  refreshAnalysisList();
  const b = L.latLngBounds(hullPts.length ? hullPts : [startPt]);
  map.fitBounds(b.pad(0.15), { animate: true, maxZoom: 17 });
}
