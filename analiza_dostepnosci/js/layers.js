// ---------- Podkład BDOT10k i warstwy EGiB ----------
const bdotStatusEl = document.getElementById('bdotStatus');
function setBdotStatus(text, state = 'info') {
  const isErr = state === true || state === 'error';
  bdotHasError = isErr;
  syncLayersAlert();
  bdotStatusEl.textContent = text;
  bdotStatusEl.className = 'data-pill' + (isErr ? ' error' : state === 'ok' ? ' ok' : '');
}

const bdotZabRenderer    = L.canvas({ pane: 'bdot-zab', padding: 0.5 });
const bdotReliefRenderer = L.canvas({ pane: 'bdot-relief', padding: 0.5 });
const bdotInfraRenderer  = L.canvas({ pane: 'bdot-infra', padding: 0.5 });
const bdotBudRenderer    = L.canvas({ pane: 'bdot-bud', padding: 0.5 });

const ROAD = {
  A:  { color: '#d4652f', casing: '#8a3d18', weight: 4.5, pad: 2.2 },
  S:  { color: '#e07a32', casing: '#8a3d18', weight: 4, pad: 2 },
  GP: { color: '#e6a33c', casing: '#8d6424', weight: 3.6, pad: 1.8 },
  G:  { color: '#efd06a', casing: '#8a7040', weight: 3.2, pad: 1.6 },
  Z:  { color: '#fffdf8', casing: '#8d8680', weight: 2.6, pad: 1.5 },
  L:  { color: '#fffdf8', casing: '#a39c94', weight: 1.8, pad: 1.3 },
  W:  { color: '#f6f1e8', casing: '#cfc6ba', weight: 1.1, pad: 0.8 }
};
const ROAD_RANK = { W: 0, L: 1, Z: 2, G: 3, GP: 4, S: 5, A: 6 };

const bdotGroups = {
  zab: L.layerGroup(), poz: L.layerGroup(), pozMid: L.layerGroup(),
  ska: L.layerGroup(), tor: L.layerGroup(), dro: L.layerGroup(), bud: L.layerGroup()
};
const bdotWant = { zab: true, poz: true, ska: true, tor: true, dro: true, bud: true };
let bdotBudGrid = null, bdotPozMidGrid = null, bdotRoadLabelGrid = null, bdotReliefReady = false;

function roadKind(f) {
  const t = (f.properties.klasa || '').toLowerCase();
  if (t.startsWith('autostrada')) return 'A';
  if (t.startsWith('droga ekspresowa')) return 'S';
  if (t.startsWith('droga główna ruchu')) return 'GP';
  if (t.startsWith('droga główna')) return 'G';
  if (t.startsWith('droga zbiorcza')) return 'Z';
  if (t.startsWith('droga lokalna')) return 'L';
  return 'W';
}
function zabudowaColor(rodzaj) {
  const r = (rodzaj || '').toLowerCase();
  if (r.startsWith('jednorodzinna')) return '#f4e4d4';
  if (r.startsWith('wielorodzinna')) return '#ecd4c6';
  if (r.startsWith('handlowo')) return '#f3e2c2';
  if (r.startsWith('przemys')) return '#e3e0d4';
  return '#efe6da';
}
function budColors(funkcja) {
  const t = (funkcja || '').toLowerCase();
  if (t.includes('wielorodzin')) return ['#c45c4c', '#7d3b32'];
  if (t.includes('jednorodzin') || t.includes('letnisk') || t.includes('kemping')) return ['#e0b89a', '#8d6248'];
  if (t.includes('gara')) return ['#c5c8cc', '#6e7378'];
  if (t.includes('gospodarcz')) return ['#d2c2a4', '#7a6a4e'];
  if (t.includes('magazyn') || t.includes('produkcyj') || t.includes('warsztat') || t.includes('silos')) return ['#b7aa96', '#6d6254'];
  if (t.includes('szko') || t.includes('przedszk') || t.includes('uczel') || t.includes('kultur') || t.includes('bibliotek')) return ['#e6cd6a', '#8a7030'];
  if (t.includes('szpital') || t.includes('zdrow') || t.includes('aptek')) return ['#e48b98', '#8a4450'];
  if (t.includes('kości') || t.includes('kosci') || t.includes('kaplic')) return ['#a894d0', '#5c4e86'];
  if (t.includes('handl') || t.includes('usług') || t.includes('uslug') || t.includes('firm') || t.includes('biurow') || t.includes('towarow')) return ['#e2a35a', '#8a5e2c'];
  if (t.includes('hotel') || t.includes('restaurac') || t.includes('hostel')) return ['#e08a4a', '#8a4e24'];
  if (t.includes('transformator')) return ['#b7bcc4', '#5c6570'];
  return ['#d0b2a4', '#7a564c'];
}
function isIndexContour(h) {
  return typeof h === 'number' && Math.abs(h / 5 - Math.round(h / 5)) < 0.02;
}

function showBdotGroup(name, on) {
  if (on) bdotGroups[name].addTo(map);
  else if (map.hasLayer(bdotGroups[name])) map.removeLayer(bdotGroups[name]);
}
function renderBdotPozMid() {
  bdotGroups.pozMid.clearLayers();
  if (!bdotPozMidGrid || !bdotWant.poz || map.getZoom() < 14) {
    if (map.hasLayer(bdotGroups.pozMid)) map.removeLayer(bdotGroups.pozMid);
    return;
  }
  const v = map.getBounds().pad(0.15);
  const vis = bdotPozMidGrid.query(v.getSouth(), v.getWest(), v.getNorth(), v.getEast(), 8000).map(it => it.f);
  if (vis.length) {
    bdotGroups.pozMid.addLayer(L.geoJSON(vis, {
      renderer: bdotReliefRenderer, interactive: false,
      style: { color: '#b3a48e', weight: 0.7, opacity: 0.75 }
    }));
  }
  if (!map.hasLayer(bdotGroups.pozMid)) bdotGroups.pozMid.addTo(map);
}
function syncBdotContours() {
  if (!bdotReliefReady) return;
  showBdotGroup('poz', bdotWant.poz);
  showBdotGroup('ska', bdotWant.ska);
  renderBdotPozMid();
}
function renderBdotBuildings() {
  bdotGroups.bud.clearLayers();
  if (!bdotBudGrid || !bdotWant.bud || map.getZoom() < 15) {
    if (map.hasLayer(bdotGroups.bud)) map.removeLayer(bdotGroups.bud);
    return;
  }
  const v = map.getBounds().pad(0.15);
  const vis = bdotBudGrid.query(v.getSouth(), v.getWest(), v.getNorth(), v.getEast(), 10000).map(it => it.f);
  if (vis.length) {
    bdotGroups.bud.addLayer(L.geoJSON(vis, {
      renderer: bdotBudRenderer, interactive: false,
      style: f => { const c = budColors(f.properties.funkcja); return { color: c[1], weight: 0.6, fillColor: c[0], fillOpacity: 0.94 }; }
    }));
  }
  if (!map.hasLayer(bdotGroups.bud)) bdotGroups.bud.addTo(map);
}

[['l-zab', 'zab'], ['l-tor', 'tor'], ['l-dro', 'dro']].forEach(([id, key]) =>
  document.getElementById(id).addEventListener('change', e => { bdotWant[key] = e.target.checked; showBdotGroup(key, bdotWant[key]); }));
[['l-poz', 'poz'], ['l-ska', 'ska']].forEach(([id, key]) =>
  document.getElementById(id).addEventListener('change', e => { bdotWant[key] = e.target.checked; syncBdotContours(); }));
document.getElementById('l-bud').addEventListener('change', e => { bdotWant.bud = e.target.checked; renderBdotBuildings(); });

function drawZabudowa() {
  bdotGroups.zab.addLayer(L.geoJSON(window.BDOT_PTZB, {
    renderer: bdotZabRenderer, interactive: false,
    style: f => ({ color: '#e4d5c6', weight: 0.4, fillColor: zabudowaColor(f.properties.rodzaj), fillOpacity: 0.95 })
  }));
  if (bdotWant.zab) bdotGroups.zab.addTo(map);
}
function indexRoadLabels(features) {
  const grid = new SpatialGrid(0.008);
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const name = f.properties && f.properties.ulica;
    if (!name || !f.geometry) continue;
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates]
      : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
    const rank = ROAD_RANK[roadKind(f)];
    for (const coords of lines) {
      if (coords.length < 2) continue;
      // Znajdź najdłuższy prosty odcinek linii do ładnego umieszczenia etykiety
      let bestLen = 0, bestA = null, bestB = null;
      for (let j = 0; j < coords.length - 1; j++) {
        const a = coords[j], b = coords[j + 1];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len > bestLen) { bestLen = len; bestA = a; bestB = b; }
      }
      if (!bestA || bestLen < 1e-5) continue;
      const item = { _name: name, _rank: rank, _len: bestLen, _a: [bestA[1], bestA[0]], _b: [bestB[1], bestB[0]] };
      const minLat = Math.min(bestA[1], bestB[1]), maxLat = Math.max(bestA[1], bestB[1]);
      const minLng = Math.min(bestA[0], bestB[0]), maxLng = Math.max(bestA[0], bestB[0]);
      grid.add(item, [minLat, minLng, maxLat, maxLng]);
    }
  }
  bdotRoadLabelGrid = grid;
  if (typeof labelsLayer !== 'undefined' && labelsLayer.redraw) labelsLayer.redraw();
}
function drawRoads() {
  const features = window.BDOT_JEZDNIE.features.slice().sort((a, b) => ROAD_RANK[roadKind(a)] - ROAD_RANK[roadKind(b)]);
  const data = { type: 'FeatureCollection', features };
  bdotGroups.dro.addLayer(L.geoJSON(data, {
    renderer: bdotInfraRenderer, interactive: false,
    style: f => { const sp = ROAD[roadKind(f)]; return { color: sp.casing, weight: sp.weight + sp.pad, lineCap: 'round', lineJoin: 'round' }; }
  }));
  bdotGroups.dro.addLayer(L.geoJSON(data, {
    renderer: bdotInfraRenderer, interactive: false,
    style: f => { const sp = ROAD[roadKind(f)]; return { color: sp.color, weight: sp.weight, lineCap: 'round', lineJoin: 'round' }; }
  }));
  if (bdotWant.dro) bdotGroups.dro.addTo(map);
  indexRoadLabels(features);
}
function drawRails() {
  bdotGroups.tor.addLayer(L.geoJSON(window.BDOT_TORY, {
    renderer: bdotInfraRenderer, interactive: false,
    style: { color: '#3e4650', weight: 1.6, lineCap: 'butt' }
  }));
  if (bdotWant.tor) bdotGroups.tor.addTo(map);
}
async function drawRelief() {
  const index = [], mid = [], slopes = [];
  for (const f of window.BDOT_RZEZBA.features) {
    const rodzaj = (f.properties.rodzaj || '').toLowerCase();
    if (rodzaj.startsWith('skarpa')) slopes.push(f);
    else if (isIndexContour(f.properties.wysokosc)) index.push(f);
    else mid.push(f);
  }
  const fc = features => ({ type: 'FeatureCollection', features });
  bdotGroups.ska.addLayer(L.geoJSON(fc(slopes), { renderer: bdotReliefRenderer, interactive: false, style: { color: '#7a6248', weight: 1.2, opacity: 0.85 } }));
  bdotGroups.poz.addLayer(L.geoJSON(fc(index), { renderer: bdotReliefRenderer, interactive: false, style: { color: '#6e5b45', weight: 1.25, opacity: 0.9 } }));
  bdotPozMidGrid = await buildGridAsync(mid, 0.01);
  bdotReliefReady = true;
  syncBdotContours();
}
async function drawBuildings() {
  bdotBudGrid = await buildGridAsync(window.BDOT_BUDYNKI.features, 0.006);
  renderBdotBuildings();
}

const BDOT_PATHS = [
  'bdot-data/', '../bdot-data/', '../../bdot-data/', '../../../bdot-data/',
  'BDOT_pliki/bdot-data/', '../BDOT_pliki/bdot-data/', '../../BDOT_pliki/bdot-data/', '../../../BDOT_pliki/bdot-data/'
];
const BDOT_STEPS = [
  ['zabudowa', 'ptzb.js', 'BDOT_PTZB', drawZabudowa],
  ['jezdnie', 'jezdnie.js', 'BDOT_JEZDNIE', drawRoads],
  ['tory', 'tory.js', 'BDOT_TORY', drawRails],
  ['poziomice', 'rzezba.js', 'BDOT_RZEZBA', drawRelief],
  ['budynki', 'budynki.js', 'BDOT_BUDYNKI', drawBuildings]
];
const bdotDrawn = new Set();
const bdotPick = document.getElementById('bdotPick');

async function runBdotLoad(urlFor) {
  const failed = [];
  for (const [label, file, globalName, draw] of BDOT_STEPS) {
    if (bdotDrawn.has(label)) continue;
    setBdotStatus('Wczytywanie: ' + label + '…');
    try {
      if (!window[globalName]) {
        const url = urlFor(file);
        if (!url) throw new Error(file);
        await loadScript(url);
      }
      await draw();
      bdotDrawn.add(label);
    } catch (err) { failed.push(label); }
  }
  if (failed.length) {
    setBdotStatus('Nie wczytano: ' + failed.join(', ') + '. Wskaż ręcznie folder z danymi BDOT.', 'error');
    bdotPick.hidden = false;
  } else {
    setBdotStatus('Mapa BDOT10k gotowa.', 'ok');
    bdotPick.hidden = true;
  }
}
async function findBdotBase() {
  for (const base of BDOT_PATHS) {
    try { await loadScript(base + 'ptzb.js'); return base; } catch (err) {}
  }
  if (location.protocol !== 'file:') {
    setBdotStatus('Przeszukiwanie folderów…');
    for (const base of (await discoverDirs()).filter(u => /bdot/i.test(lastSeg(u)))) {
      try { await loadScript(base + 'ptzb.js'); return base; } catch (err) {}
    }
  }
  return null;
}
(async function loadBdot() {
  setBdotStatus('Szukanie danych mapy…');
  const base = await findBdotBase();
  if (base === null) {
    setBdotStatus('Nie znaleziono danych BDOT (bdot-data/ptzb.js). Wskaż folder ręcznie poniżej.', 'error');
    bdotPick.hidden = false;
    return;
  }
  await runBdotLoad(file => base + file);
})();
document.getElementById('bdotPickBtn').addEventListener('click', () => document.getElementById('bdotFolder').click());
document.getElementById('bdotFolder').addEventListener('change', async e => {
  const urls = {};
  for (const f of e.target.files) if (/\.js$/i.test(f.name)) urls[f.name] = URL.createObjectURL(new Blob([f], { type: 'text/javascript' }));
  if (!Object.keys(urls).length) return setBdotStatus('W wybranym folderze nie ma plików .js. Wskaż folder z danymi BDOT.', 'error');
  try { await runBdotLoad(file => urls[file] || null); }
  finally { Object.values(urls).forEach(u => URL.revokeObjectURL(u)); }
});

// ---------- Działki i budynki EGiB ----------
const EGIB_PATHS = ['egib-data/', '../egib-data/', '../../egib-data/', '../../../egib-data/'];
const EGIB_MIN_ZOOM = 16;
const egibRenderer = L.canvas({ pane: 'egib', padding: 0.5 });
const egib = {
  dz:  { grid: null, count: 0, hasAttrs: false, ready: false, want: true, layer: L.layerGroup(),
         style: { color: '#7a4fa0', weight: 1, opacity: 0.85, fillOpacity: 0 } },
  bud: { grid: null, count: 0, hasAttrs: false, ready: false, want: true, layer: L.layerGroup(),
         style: { color: '#8a5a3a', weight: 1, opacity: 0.9, fillColor: '#d8c3a5', fillOpacity: 0.3 } }
};
const EGIB_STEPS = [['działki', 'dzialki.js', 'EGIB_DZIALKI', 'dz', 'dzialki.geojson'], ['budynki', 'bud.js', 'EGIB_BUD', 'bud', 'bud.geojson']];
const EGIB_FIELDS = {
  dz: {
    id: ['^id_?dzia', 'identyfikator', '^id_?dz', '^id$'],
    nr: ['numer_?dzia', 'nr_?dzia', 'numer_?ew', '^nr$', '^numer$'],
    obr: ['nazwa_?obr', 'obr_?nazw', '^obr', 'obr'],
    pow: ['pole_?ewid', 'powierzchnia', '^pole']
  },
  bud: { fun: ['funkcj', 'rodzaj', 'przezn'], kond: ['kondyg'] }
};
function normalizeEgib(key, fc) {
  const cols = Object.keys((fc.features[0] && fc.features[0].properties) || {});
  if (cols.includes(key === 'dz' ? 'nr' : 'fun') || cols.includes('kond')) return fc;
  const fieldMap = {};
  for (const [k, pats] of Object.entries(EGIB_FIELDS[key])) {
    for (const p of pats) { const c = cols.find(x => new RegExp(p, 'i').test(x)); if (c) { fieldMap[k] = c; break; } }
  }
  for (const f of fc.features) {
    const p = f.properties || {}, q = {};
    for (const [k, c] of Object.entries(fieldMap)) if (p[c] != null && p[c] !== '') q[k] = p[c];
    f.properties = q;
  }
  return fc;
}

const egibStatusEl = document.getElementById('egibStatus');
const egibPickEl = document.getElementById('egibPick');
function setEgibStatus(text, state = 'info') {
  const isErr = state === true || state === 'error';
  egibHasError = isErr;
  syncLayersAlert();
  egibStatusEl.textContent = text;
  egibStatusEl.className = 'data-pill' + (isErr ? ' error' : state === 'ok' ? ' ok' : '');
}

function syncOnlineEgib() {
  const needed = [];
  if (!egib.dz.ready && egib.dz.want) needed.push('dzialki');
  if (!egib.bud.ready && egib.bud.want) needed.push('budynki');
  if (!needed.length) {
    if (map.hasLayer(egibLayer)) map.removeLayer(egibLayer);
    return;
  }
  const layerStr = needed.join(',');
  if (layerStr !== currentOnlineEgibLayers) {
    currentOnlineEgibLayers = layerStr;
    egibLayer.setParams({ layers: layerStr });
  }
  if (!map.hasLayer(egibLayer)) egibLayer.addTo(map);
}

async function indexEgib(key, fc) {
  fc = normalizeEgib(key, fc);
  const grid = await buildGridAsync(fc.features, 0.005);
  egib[key].grid = grid;
  egib[key].count = grid.items.length;
  egib[key].hasAttrs = grid.items.some(it => {
    const p = it.f.properties || {};
    return Boolean(p.id || p.nr || p.obr || p.fun || p.kond);
  });
  egib[key].ready = true;
  egib[key].layer.addTo(map);
  syncOnlineEgib();
  renderEgib(key);
}
function renderEgib(key) {
  const e = egib[key];
  e.layer.clearLayers();
  if (!e.ready || !e.want || !e.grid || map.getZoom() < EGIB_MIN_ZOOM) return;
  const v = map.getBounds().pad(0.1);
  const vis = e.grid.query(v.getSouth(), v.getWest(), v.getNorth(), v.getEast(), 8000).map(it => it.f);
  if (vis.length) e.layer.addLayer(L.geoJSON(vis, { renderer: egibRenderer, interactive: false, style: e.style }));
}

map.on('moveend', () => {
  renderBdotPozMid();
  renderBdotBuildings();
  renderEgib('dz');
  renderEgib('bud');
});
[['l-dz', 'dz'], ['l-eb', 'bud']].forEach(([id, key]) =>
  document.getElementById(id).addEventListener('change', ev => {
    egib[key].want = ev.target.checked;
    syncOnlineEgib();
    renderEgib(key);
  }));

async function runEgibLoad(urlFor, jsonFor) {
  const failed = [];
  for (const [label, file, globalName, key, geoFile] of EGIB_STEPS) {
    if (egib[key].ready) continue;
    setEgibStatus('Wczytywanie: ' + label + '…');
    try {
      let data = window[globalName];
      if (!data) {
        const url = urlFor(file);
        if (url) { try { await loadScript(url); data = window[globalName]; } catch (err) {} }
      }
      if (!data) data = await jsonFor(geoFile);
      if (!data || !data.features) throw new Error(file);
      await indexEgib(key, data);
    } catch (err) { failed.push(label); }
  }
  syncOnlineEgib();
  if (failed.length) {
    setEgibStatus('Nie wczytano lokalnych danych: ' + failed.join(', ') + '. Działa warstwa online GUGiK.', 'error');
    egibPickEl.hidden = false;
  } else {
    setEgibStatus(`Lokalne EGiB gotowe: ${egib.dz.count.toLocaleString('pl-PL')} działek, ${egib.bud.count.toLocaleString('pl-PL')} budynków.`, 'ok');
    egibPickEl.hidden = true;
  }
}

const EGIB_RAW_PATHS = ['EGiB_pliki/', '../EGiB_pliki/', '../../EGiB_pliki/', '../../../EGiB_pliki/'];
const EGIB_RAW = [['działki', ['EGiB_dzialki', 'EGiB_działki'], 'dz'], ['budynki', ['EGiB_bud'], 'bud']];

function rawFetcher(base) {
  return async (name, asText) => {
    try { const r = await fetch(encodeURI(base + name)); if (!r.ok) return null; return asText ? await r.text() : await r.arrayBuffer(); }
    catch (err) { return null; }
  };
}
function firstCoord(c) { return typeof c[0] === 'number' ? c : firstCoord(c[0]); }
function pickTransform(prjText, sample) {
  const cands = [];
  if (prjText) { try { const t = proj4(prjText, 'EPSG:4326'); cands.push(c => t.forward(c)); } catch (err) {} }
  for (const code of ['EPSG:2180', 'EPSG:2177']) { const t = proj4(code, 'EPSG:4326'); cands.push(c => t.forward(c)); }
  for (const f of cands) {
    for (const swap of [false, true]) {
      try {
        const r = f(swap ? [sample[1], sample[0]] : [sample[0], sample[1]]);
        if (poznanBounds.contains([r[1], r[0]])) return c => f(swap ? [c[1], c[0]] : [c[0], c[1]]);
      } catch (err) {}
    }
  }
  return null;
}
function projectCoords(c, fwd) {
  if (typeof c[0] === 'number') { const r = fwd(c); c[0] = r[0]; c[1] = r[1]; c.length = 2; return; }
  for (let i = 0; i < c.length; i++) projectCoords(c[i], fwd);
}
function finishEgib(failed, noAttrs) {
  syncOnlineEgib();
  if (failed.length) {
    setEgibStatus('Nie wczytano: ' + failed.join(', ') + '. Działa warstwa online GUGiK.', 'error');
    egibPickEl.hidden = false;
    return;
  }
  setEgibStatus(`Lokalne EGiB (SHP): ${egib.dz.count.toLocaleString('pl-PL')} działek, ${egib.bud.count.toLocaleString('pl-PL')} budynków.`
    + (noAttrs ? ' Numery działek pobierane są z ULDK.' : ''), 'ok');
  egibPickEl.hidden = true;
}
async function loadRawEgib(getFile) {
  if (typeof shapefile === 'undefined') {
    setEgibStatus('Nie wczytano biblioteki do plików SHP (sprawdź internet).', 'error');
    egibPickEl.hidden = false;
    return;
  }
  const failed = []; let noAttrs = false;
  for (const [label, stems, key] of EGIB_RAW) {
    if (egib[key].ready) continue;
    try {
      setEgibStatus(`Wczytywanie ${label} (SHP)…`);
      await yieldFrame();
      let stem = null, shp = null;
      for (const st of stems) { shp = await getFile(st + '.shp'); if (shp) { stem = st; break; } }
      if (!shp) throw new Error('brak pliku ' + stems[0] + '.shp');
      const dbf = await getFile(stem + '.dbf');
      const prj = await getFile(stem + '.prj', true);
      if (!dbf) noAttrs = true;
      const fc = await shapefile.read(shp, dbf || undefined, { encoding: 'utf-8' });
      const first = fc.features.find(f => f.geometry);
      if (!first) throw new Error('plik bez obiektów');
      const fwd = pickTransform(prj, firstCoord(first.geometry.coordinates));
      if (!fwd) throw new Error('nie rozpoznano układu współrzędnych');
      const total = fc.features.length, CHUNK = 2500;
      for (let i = 0; i < total; i++) {
        const f = fc.features[i];
        if (f.geometry) projectCoords(f.geometry.coordinates, fwd);
        if ((i + 1) % CHUNK === 0 || i === total - 1) {
          setEgibStatus(`Przeliczanie współrzędnych: ${label} (${Math.round(((i + 1) / total) * 100)}%)…`);
          await yieldFrame();
        }
      }
      setEgibStatus(`Indeksowanie: ${label}…`);
      await yieldFrame();
      await indexEgib(key, fc);
    } catch (err) { console.error('EGiB SHP:', label, err); failed.push(label); }
  }
  finishEgib(failed, noAttrs);
}

(async function loadEgib() {
  setEgibStatus('Szukanie danych EGiB…');
  const converted = async list => {
    for (const b of list) {
      try { await loadScript(b + 'dzialki.js'); return b; } catch (err) {}
      if (location.protocol !== 'file:') {
        try { const r = await fetch(b + 'dzialki.geojson'); if (r.ok) { window.EGIB_DZIALKI = await r.json(); return b; } } catch (err) {}
      }
    }
    return null;
  };
  const raw = async list => {
    if (location.protocol === 'file:') return null;
    for (const b of list) for (const st of ['EGiB_dzialki', 'EGiB_działki', 'EGiB_bud']) {
      const url = encodeURI(b + st + '.shp');
      try {
        const r = await fetch(url, { method: 'HEAD' });
        if (r.ok) return b;
        if (r.status === 404) continue;
      } catch (err) {}
      const ctrl = new AbortController();
      try {
        const r2 = await fetch(url, { headers: { Range: 'bytes=0-99' }, signal: ctrl.signal });
        const ok = r2.ok;
        ctrl.abort();
        if (ok) return b;
      } catch (err) {}
    }
    return null;
  };
  let base = await converted(EGIB_PATHS);
  let rawBase = base ? null : await raw(EGIB_RAW_PATHS);
  if (!base && !rawBase && location.protocol !== 'file:') {
    setEgibStatus('Przeszukiwanie folderów…');
    const dirs = (await discoverDirs()).filter(u => /egib/i.test(lastSeg(u)));
    base = await converted(dirs);
    if (!base) rawBase = await raw(dirs);
  }
  if (rawBase) return loadRawEgib(rawFetcher(rawBase));
  if (!base) {
    if (location.protocol === 'file:') {
      setEgibStatus('Strona otwarta z dysku (file://) — przeglądarka blokuje automatyczne wczytanie plików .shp. Działa warstwa online GUGiK (możesz też wskazać folder ręcznie albo otworzyć przez Live Server).', 'error');
    } else {
      setEgibStatus('Nie znaleziono lokalnych plików EGiB. Działa warstwa online GUGiK (możesz wskazać folder ręcznie poniżej).', 'error');
    }
    egibPickEl.hidden = false;
    return;
  }
  await runEgibLoad(file => base + file, async name => {
    try { const r = await fetch(base + name); return r.ok ? await r.json() : null; } catch (err) { return null; }
  });
})();
document.getElementById('egibPickBtn').addEventListener('click', () => document.getElementById('egibFolder').click());
document.getElementById('egibFolder').addEventListener('change', async e => {
  const urls = {}, jsons = {}, all = {};
  for (const f of e.target.files) {
    all[norm(f.name)] = f;
    if (/\.js$/i.test(f.name)) urls[f.name] = URL.createObjectURL(new Blob([f], { type: 'text/javascript' }));
    else if (/\.(geo)?json$/i.test(f.name)) jsons[f.name.toLowerCase()] = f;
  }
  if (!Object.keys(urls).length && !Object.keys(jsons).length) {
    if (all['egib_dzialki.shp'] || all['egib_bud.shp']) {
      return loadRawEgib(async (name, asText) => { const f = all[norm(name)]; return f ? (asText ? f.text() : f.arrayBuffer()) : null; });
    }
    return setEgibStatus('W wybranym folderze nie ma plików EGiB (.shp, .js ani .geojson).', 'error');
  }
  try { await runEgibLoad(file => urls[file] || null, async name => jsons[name] ? JSON.parse(await jsons[name].text()) : null); }
  finally { Object.values(urls).forEach(u => URL.revokeObjectURL(u)); }
});

// Lokalne wyszukiwanie działek
function localParcel(f) {
  const p = f.properties || {};
  const hasAttrs = Boolean(p.id || p.nr || p.obr);
  return { id: p.id || '', label: `${p.obr || ''} ${p.nr || ''}`.trim() || p.id || 'bez numeru', hasAttrs, geometry: f.geometry };
}
function localParcelAt(lat, lng) {
  if (!egib.dz.grid || typeof turf === 'undefined') return null;
  const pt = turf.point([lng, lat]);
  const cands = egib.dz.grid.query(lat, lng, lat, lng);
  for (let i = 0; i < cands.length; i++) {
    if (turf.booleanPointInPolygon(pt, cands[i].f)) return localParcel(cands[i].f);
  }
  return null;
}
function localParcelSearch(text) {
  if (!egib.dz.grid || !egib.dz.hasAttrs) return null;
  const t = text.toLowerCase().replace(/\s+/g, ' ').trim();
  const m = /^(.*?)\s*(\d+(?:\/\d+)?[a-z]?)$/.exec(t);
  const nr = m ? m[2] : t, obr = m ? m[1].trim() : '';
  const out = [];
  for (const x of egib.dz.grid.items) {
    const p = x.f.properties || {};
    const idOk = String(p.id || '').toLowerCase() === t;
    const nrOk = String(p.nr || '').toLowerCase() === nr && (!obr || String(p.obr || '').toLowerCase().includes(obr));
    if (idOk || nrOk) { out.push(localParcel(x.f)); if (out.length >= 20) break; }
  }
  return out;
}
