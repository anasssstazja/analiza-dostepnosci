// ---------- Mapa, nawigacja panelu, punkty startowe i lista wyników ----------
const sidebarWrap = document.getElementById('sidebarWrap');
const mapToastEl = document.getElementById('mapToast');
const resultsBadgeEl = document.getElementById('resultsBadge');
const layersAlertDot = document.getElementById('layersAlertDot');
const runBtn = document.getElementById('run');
const runLabelEl = document.getElementById('runLabel');
const statusEl = document.getElementById('status');

function switchTab(tabName) {
  ['analiza', 'wyniki', 'warstwy'].forEach(name => {
    const active = name === tabName;
    document.getElementById('tab-' + name).setAttribute('aria-selected', String(active));
    document.getElementById('view-' + name).classList.toggle('active', active);
  });
}
['analiza', 'wyniki', 'warstwy'].forEach(name =>
  document.getElementById('tab-' + name).addEventListener('click', () => switchTab(name)));
document.getElementById('goResultsBtn').addEventListener('click', () => switchTab('wyniki'));

document.getElementById('toggleSidebar').addEventListener('click', () => {
  sidebarWrap.classList.toggle('collapsed');
  setTimeout(() => map.invalidateSize(), 240);
});

const infoModal = document.getElementById('infoModal');
document.getElementById('infoBtn').addEventListener('click', () => infoModal.showModal());
document.getElementById('closeInfoBtn').addEventListener('click', () => infoModal.close());
infoModal.addEventListener('click', e => { if (e.target === infoModal) infoModal.close(); });

function syncLayersAlert() {
  layersAlertDot.classList.toggle('show', bdotHasError || egibHasError);
}

let toastTimer = null;
function showMapToast(text, kind = 'info', autoHideMs = 0) {
  clearTimeout(toastTimer);
  if (!text) { mapToastEl.className = 'map-toast hidden'; return; }
  mapToastEl.className = 'map-toast' + (kind === 'busy' ? ' busy' : kind === 'error' ? ' error' : '');
  const icon = kind === 'busy'
    ? '<span class="spinner"></span>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="10" r="3"></circle><path d="M12 21.7C17.3 17 20 13 20 10a8 8 0 1 0-16 0c0 3 2.7 7 8 11.7z"></path></svg>';
  mapToastEl.innerHTML = icon + '<span>' + esc(text) + '</span>';
  if (autoHideMs > 0) {
    toastTimer = setTimeout(() => { mapToastEl.className = 'map-toast hidden'; }, autoHideMs);
  }
}

function setStatus(text, kind = 'info') {
  const mode = kind === true ? 'error' : kind === false ? 'info' : kind;
  statusEl.className = 'status-banner' + (mode === 'error' ? ' error' : mode === 'ok' ? ' ok' : mode === 'busy' ? ' busy' : '');
  statusEl.innerHTML = (mode === 'busy' ? '<span class="spinner"></span>' : '') + '<span>' + esc(text) + '</span>';
}

// ---------- Inicjalizacja mapy Leaflet ----------
const map = L.map('map', {
  preferCanvas: true,
  zoomControl: false,
  maxZoom: 19,
  maxBounds: POZNAN_VIEW_BOUNDS,
  maxBoundsViscosity: 0.85,
  minZoom: 11
}).setView(START_VIEW, START_ZOOM);
map.setMaxBounds(POZNAN_VIEW_BOUNDS);
L.control.zoom({ position: 'topright' }).addTo(map);

map.createPane('bdot-zab');    map.getPane('bdot-zab').style.zIndex = 235;
map.createPane('bdot-relief'); map.getPane('bdot-relief').style.zIndex = 242;
map.createPane('bdot-infra');  map.getPane('bdot-infra').style.zIndex = 250;
map.createPane('bdot-bud');    map.getPane('bdot-bud').style.zIndex = 260;
map.createPane('egib');        map.getPane('egib').style.zIndex = 300;
map.createPane('labels');      map.getPane('labels').style.zIndex = 450;
map.getPane('labels').style.pointerEvents = 'none';
map.attributionControl.addAttribution('Podkład: BDOT10k &copy; GUGiK');
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
map.fitBounds(BDOT_BOUNDS, { padding: [12, 12] });

const labelsLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png', {
  pane: 'labels', maxZoom: 20, subdomains: 'abcd',
  attribution: '&copy; OpenStreetMap, &copy; CARTO'
}).addTo(map);
document.getElementById('l-labels').addEventListener('change', e => {
  if (e.target.checked) labelsLayer.addTo(map);
  else if (map.hasLayer(labelsLayer)) map.removeLayer(labelsLayer);
});

const egibLayer = L.tileLayer.wms('https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaEwidencjiGruntow/wss/service/pub/guest/G2_GO_WMS/MapServer/WMSServer', {
  layers: 'dzialki,budynki',
  styles: '',
  format: 'image/png',
  transparent: true,
  version: '1.1.1',
  attribution: 'Dane EGiB: GUGiK / KIEG',
  opacity: 0.9,
  pane: 'egib',
  maxZoom: 20
}).addTo(map);
let currentOnlineEgibLayers = 'dzialki,budynki';

function selectedUserKey() {
  const checked = document.querySelector('input[name="userType"]:checked');
  return checked ? checked.value : 'adult';
}
function selectedMinutes() {
  const checked = document.querySelector('input[name="time"]:checked');
  return checked ? +checked.value : 10;
}
function updateUserHint() {
  const u = USERS[selectedUserKey()];
  const min = selectedMinutes();
  const maxD = Math.round((u.kmh * 1000 / 60) * min);
  runLabelEl.textContent = `Oblicz zasięg: ${u.name.toLowerCase()} (${min} min)`;
  document.getElementById('maxDistHint').textContent = maxD >= 1000
    ? `maks. ${fmt(maxD / 1000, 2)} km`
    : `maks. ${fmt(maxD)} m`;
}

map.on('click', e => createStartPoint(e.latlng));
runBtn.addEventListener('click', () => activePoint ? run() : setStatus('Najpierw kliknij na mapie lub wyszukaj adres, aby dodać punkt startowy.', 'error'));
document.querySelectorAll('input[name="userType"]').forEach(r => r.addEventListener('change', updateUserHint));
document.querySelectorAll('input[name="time"]').forEach(r => r.addEventListener('change', updateUserHint));

function cancelActiveRun() {
  runId++;
  if (activeRunAbort) {
    activeRunAbort.abort();
    activeRunAbort = null;
  }
  runBtn.disabled = false;
}

// ---------- Punkty startowe ----------
function pointIcon(id, active) {
  return L.divIcon({
    className: 'pt-icon', iconSize: [28, 28], iconAnchor: [14, 14],
    html: `<div class="pt-dot${active ? ' active' : ''}">${id}</div>`
  });
}

function pn(p) { return startPoints.indexOf(p) + 1; }
function pointLabel(p) { return `Punkt ${pn(p)}` + (p.note ? ` – ${p.note}` : ''); }

function refreshMarkers() {
  startPoints.forEach(p => {
    const active = p === activePoint;
    p.marker.setIcon(pointIcon(pn(p), active));
    p.marker.setTooltipContent(`Punkt ${pn(p)}` + (active ? ' · aktywny' : ''));
    p.marker.setZIndexOffset(active ? 1000 : 0);
  });
}

function renderActivePointCard() {
  const slot = document.getElementById('activePointSlot');
  const countHint = document.getElementById('pointsCountHint');
  countHint.textContent = startPoints.length ? `${startPoints.length} na mapie` : 'kliknij mapę';
  slot.innerHTML = '';

  if (!activePoint) {
    slot.innerHTML = `
      <div class="point-empty">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="10" r="3"/><path d="M12 21.7C17.3 17 20 13 20 10a8 8 0 1 0-16 0c0 3 2.7 7 8 11.7z"/></svg>
        <span>Kliknij wybrane miejsce na mapie Poznania lub wyszukaj adres powyżej.</span>
      </div>`;
    return;
  }

  const box = document.createElement('div');
  box.className = 'active-point-box';
  const num = document.createElement('span');
  num.className = 'pt-pill-num';
  num.textContent = String(pn(activePoint));
  const info = document.createElement('div');
  info.className = 'active-point-info';
  const nameEl = document.createElement('div');
  nameEl.className = 'active-point-name';
  nameEl.textContent = activePoint.note || `Punkt ${pn(activePoint)}`;
  const coordsEl = document.createElement('div');
  coordsEl.className = 'active-point-coords';
  coordsEl.textContent = `${activePoint.lat.toFixed(5)}, ${activePoint.lng.toFixed(5)}`;
  info.append(nameEl, coordsEl);

  const centerBtn = document.createElement('button');
  centerBtn.type = 'button';
  centerBtn.className = 'icon-btn';
  centerBtn.title = 'Pokaż ten punkt na środku mapy';
  centerBtn.setAttribute('aria-label', 'Wyśrodkuj na aktywnym punkcie');
  centerBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
  centerBtn.addEventListener('click', () => map.panTo([activePoint.lat, activePoint.lng]));

  box.append(num, info, centerBtn);
  slot.appendChild(box);

  if (startPoints.length > 1) {
    const chips = document.createElement('div');
    chips.className = 'point-chips';
    startPoints.forEach(p => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'point-chip' + (p.id === activePoint.id ? ' active' : '');
      chip.textContent = p.note ? `${pn(p)} · ${p.note}` : `Punkt ${pn(p)}`;
      chip.addEventListener('click', () => {
        selectStartPoint(p, false);
        map.panTo([p.lat, p.lng]);
      });
      chips.appendChild(chip);
    });
    slot.appendChild(chips);
  }
}

function createStartPoint(latlng, note = '', { skipLookup = false } = {}) {
  if (!L.latLngBounds(POZNAN_VIEW_BOUNDS).contains(latlng)) {
    setStatus('Wybierz punkt w granicach mapy Poznania.', 'error');
    return null;
  }
  const point = {
    id: ++pointCounter,
    lat: latlng.lat,
    lng: latlng.lng,
    note,
    marker: null
  };
  point.marker = L.marker(latlng, { icon: pointIcon(startPoints.length + 1, true), keyboard: true }).addTo(map);
  point.marker.bindTooltip(`Punkt ${startPoints.length + 1}`, { direction: 'top', offset: [0, -16] });
  point.marker.on('click', event => {
    if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
    selectStartPoint(point, false);
  });
  startPoints.push(point);
  selectStartPoint(point, false);
  showMapToast('');
  setStatus(`Dodano Punkt ${pn(point)}. Wybierz profil oraz czas i kliknij „Oblicz zasięg”.`, 'info');
  if (!note && !skipLookup) lookupPointAddress(point);
  return point;
}

function selectStartPoint(point, analyzeImmediately = false) {
  activePoint = point;
  cancelActiveRun();
  refreshMarkers();
  renderActivePointCard();
  refreshAnalysisList();
  setStatus(`Aktywny punkt: ${pointLabel(point)}. Nowe analizy zostaną przypisane do niego.`, 'info');
  if (analyzeImmediately) run();
}

function deleteStartPoint(point) {
  analyses.filter(a => a.pointId === point.id).forEach(a => map.removeLayer(a.group));
  for (let i = analyses.length - 1; i >= 0; i--) if (analyses[i].pointId === point.id) analyses.splice(i, 1);
  map.removeLayer(point.marker);
  const idx = startPoints.findIndex(p => p.id === point.id);
  if (idx >= 0) startPoints.splice(idx, 1);
  if (activePoint?.id === point.id) {
    activePoint = startPoints[startPoints.length - 1] || null;
    cancelActiveRun();
    setStatus(activePoint ? `Wybrano ${pointLabel(activePoint)}.` : 'Wybierz punkt na mapie.', 'info');
  }
  if (!startPoints.length) showMapToast('Kliknij na mapie, aby ustawić punkt startowy');
  refreshMarkers();
  renderActivePointCard();
  refreshAnalysisList();
}

// ---------- Lista analiz i kafelki statystyk ----------
function restackAnalysisLayers() {
  analyses.forEach(a => { if (map.hasLayer(a.group)) map.removeLayer(a.group); });
  analyses.forEach(a => { if (a.visible) a.group.addTo(map); });
}

function recolorAnalysis(analysis, color, dotWrap) {
  analysis.color = color;
  analysis.group.eachLayer(layer => {
    if (typeof layer.setStyle === 'function') layer.setStyle({ color, fillColor: color });
  });
  if (dotWrap) dotWrap.style.background = color;
}

function kpiHtml(a) {
  const m = a.meta || {};
  const area = m.obszar_ha == null ? 'brak' : `${fmt(m.obszar_ha, 1)} ha`;
  const roads = m.dlugosc_drog_km == null ? '—' : `${fmt(m.dlugosc_drog_km, 1)} km`;
  const maxD = m.maks_droga_m == null ? '—' : (m.maks_droga_m >= 1000 ? `${fmt(m.maks_droga_m / 1000, 2)} km` : `${fmt(m.maks_droga_m)} m`);
  const snap = m.do_drogi_m == null ? '—' : `${fmt(m.do_drogi_m)} m`;
  return `
    <div class="kpi"><div class="kpi-label">Obszar zasięgu</div><div class="kpi-val">${esc(area)}</div></div>
    <div class="kpi"><div class="kpi-label">Sieć dróg</div><div class="kpi-val">${esc(roads)}</div></div>
    <div class="kpi"><div class="kpi-label">Maks. dystans</div><div class="kpi-val">${esc(maxD)}</div><div class="kpi-sub">${esc(m.uzytkownik || '')}${m.predkosc_kmh ? ' · ' + esc(fmt(m.predkosc_kmh, 1)) + ' km/h' : ''}</div></div>
    <div class="kpi"><div class="kpi-label">Dojście do drogi</div><div class="kpi-val">${esc(snap)}</div><div class="kpi-sub">${m.czas_min ? esc(m.czas_min) + ' min' : ''}</div></div>`;
}

function renderStats() {
  const a = analyses.find(x => x.id === selectedAnalysisId);
  const quickCard = document.getElementById('quickResultCard');
  const detailCard = document.getElementById('detailCard');
  if (!a) {
    quickCard.hidden = true;
    detailCard.hidden = true;
    return;
  }
  const point = startPoints.find(p => p.id === a.pointId);
  const html = kpiHtml(a);
  document.getElementById('quickResultTitle').textContent = a.name;
  document.getElementById('quickResultPoint').textContent = point ? `Punkt ${pn(point)}` : '';
  document.getElementById('quickKpis').innerHTML = html;
  quickCard.hidden = false;

  document.getElementById('detailTitle').textContent = (point ? `Punkt ${pn(point)} · ` : '') + a.name;
  document.getElementById('detailKpis').innerHTML = html;
  detailCard.hidden = false;
}

function refreshAnalysisList() {
  resultsBadgeEl.textContent = String(analyses.length);
  if (!analyses.some(a => a.id === selectedAnalysisId)) {
    const latest = analyses.reduce((m, a) => (!m || a.id > m.id ? a : m), null);
    selectedAnalysisId = latest ? latest.id : null;
  }
  renderStats();

  const host = document.getElementById('layersList');
  host.innerHTML = '';
  if (!startPoints.length) {
    host.innerHTML = '<div class="point-empty"><span>Brak punktów startowych. Kliknij na mapie lub użyj wyszukiwarki, aby dodać pierwszy punkt.</span></div>';
    return;
  }

  startPoints.forEach(point => {
    const isActive = activePoint?.id === point.id;
    const groupBox = document.createElement('section');
    groupBox.className = 'point-group' + (isActive ? ' active-group' : '');

    const head = document.createElement('div');
    head.className = 'point-group-head';

    const num = document.createElement('span');
    num.className = 'pt-pill-num';
    num.style.width = '22px'; num.style.height = '22px'; num.style.fontSize = '11px';
    if (!isActive) num.style.background = '#5a6d7a';
    num.textContent = String(pn(point));

    const title = document.createElement('span');
    title.className = 'point-group-title';
    title.textContent = point.note || `Punkt ${pn(point)}`;

    const chooseBtn = document.createElement('button');
    chooseBtn.type = 'button';
    chooseBtn.className = 'mini-btn';
    chooseBtn.textContent = isActive ? 'Aktywny' : 'Wybierz';
    if (isActive) { chooseBtn.style.background = 'var(--accent)'; chooseBtn.style.color = '#fff'; chooseBtn.style.borderColor = 'var(--accent)'; }
    chooseBtn.addEventListener('click', () => {
      selectStartPoint(point, false);
      map.panTo([point.lat, point.lng]);
    });

    const delPtBtn = document.createElement('button');
    delPtBtn.type = 'button';
    delPtBtn.className = 'mini-btn danger';
    delPtBtn.title = `Usuń Punkt ${pn(point)} i jego analizy`;
    delPtBtn.textContent = '×';
    delPtBtn.addEventListener('click', () => deleteStartPoint(point));

    head.append(num, title, chooseBtn, delPtBtn);
    groupBox.appendChild(head);

    const list = document.createElement('div');
    list.className = 'point-group-list';

    const pointAnalyses = analyses
      .map((analysis, globalIndex) => ({ analysis, globalIndex }))
      .filter(item => item.analysis.pointId === point.id);

    if (!pointAnalyses.length) {
      const empty = document.createElement('div');
      empty.className = 'point-group-empty';
      empty.textContent = 'Brak analiz dla tego punktu — przejdź do zakładki Analiza, aby obliczyć zasięg.';
      list.appendChild(empty);
    }

    pointAnalyses.slice().reverse().forEach(({ analysis: a, globalIndex: index }) => {
      const row = document.createElement('div');
      row.className = 'analysis-row' + (a.id === selectedAnalysisId ? ' selected' : '');
      const selectThis = () => { selectedAnalysisId = a.id; refreshAnalysisList(); };
      row.addEventListener('click', ev => { if (!ev.target.closest('input, button, label')) selectThis(); });

      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = a.visible;
      check.setAttribute('aria-label', `Pokaż warstwę ${a.name}`);
      check.addEventListener('change', () => {
        a.visible = check.checked;
        if (a.visible) a.group.addTo(map); else map.removeLayer(a.group);
        restackAnalysisLayers();
      });

      const dotWrap = document.createElement('label');
      dotWrap.className = 'color-dot-wrap';
      dotWrap.style.background = a.color;
      dotWrap.title = 'Zmień kolor warstwy';
      const colorPicker = document.createElement('input');
      colorPicker.type = 'color';
      colorPicker.value = a.color;
      colorPicker.setAttribute('aria-label', `Zmień kolor analizy ${a.name}`);
      colorPicker.addEventListener('input', () => recolorAnalysis(a, colorPicker.value, dotWrap));
      dotWrap.appendChild(colorPicker);

      const main = document.createElement('div');
      main.className = 'analysis-main';
      main.tabIndex = 0;
      main.setAttribute('role', 'button');
      main.setAttribute('aria-pressed', String(a.id === selectedAnalysisId));
      main.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); selectThis(); } });
      const nameEl = document.createElement('div');
      nameEl.className = 'analysis-name';
      nameEl.textContent = a.name.replace(/^Punkt \d+ · /, '');
      const subEl = document.createElement('div');
      subEl.className = 'analysis-sub';
      const m = a.meta || {};
      const parts = [];
      if (m.obszar_ha != null) parts.push(`${fmt(m.obszar_ha, 1)} ha`);
      if (m.dlugosc_drog_km != null) parts.push(`${fmt(m.dlugosc_drog_km, 1)} km dróg`);
      subEl.textContent = parts.join(' · ') || 'Kliknij po szczegóły';
      main.append(nameEl, subEl);

      const controls = document.createElement('div');
      controls.className = 'row-controls';
      const samePointIndexes = pointAnalyses.map(item => item.globalIndex);
      const pos = samePointIndexes.indexOf(index);

      const up = document.createElement('button');
      up.type = 'button'; up.textContent = '↑'; up.title = 'Przenieś wyżej';
      up.disabled = pos === samePointIndexes.length - 1;
      up.addEventListener('click', () => {
        if (up.disabled) return;
        const other = samePointIndexes[pos + 1];
        [analyses[index], analyses[other]] = [analyses[other], analyses[index]];
        restackAnalysisLayers(); refreshAnalysisList();
      });

      const down = document.createElement('button');
      down.type = 'button'; down.textContent = '↓'; down.title = 'Przenieś niżej';
      down.disabled = pos === 0;
      down.addEventListener('click', () => {
        if (down.disabled) return;
        const other = samePointIndexes[pos - 1];
        [analyses[index], analyses[other]] = [analyses[other], analyses[index]];
        restackAnalysisLayers(); refreshAnalysisList();
      });

      const del = document.createElement('button');
      del.type = 'button'; del.className = 'del'; del.textContent = '×'; del.title = 'Usuń analizę';
      del.addEventListener('click', () => {
        map.removeLayer(a.group);
        analyses.splice(index, 1);
        restackAnalysisLayers(); refreshAnalysisList();
      });

      controls.append(up, down, del);
      row.append(check, dotWrap, main, controls);
      list.appendChild(row);
    });

    groupBox.appendChild(list);
    host.appendChild(groupBox);
  });
}
