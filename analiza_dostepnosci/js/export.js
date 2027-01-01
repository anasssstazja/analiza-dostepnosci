// ---------- Zapis/odczyt GeoJSON, eksport PDF oraz start UI ----------
function exportProject() {
  if (!startPoints.length && !analyses.length) return showMapToast('Nie ma jeszcze czego zapisać', 'error', 2600);
  const features = [];
  startPoints.forEach(p => features.push({
    type: 'Feature', geometry: { type: 'Point', coordinates: [r6(p.lng), r6(p.lat)] },
    properties: { rodzaj: 'punkt', punkt_id: p.id, nr: pn(p), adres: p.note || '' }
  }));
  analyses.forEach((a, order) => {
    const point = startPoints.find(p => p.id === a.pointId);
    const base = { analiza_id: a.id, punkt_id: a.pointId, punkt_nr: point ? pn(point) : null, nazwa: a.name,
                   kolor: a.color, widoczna: a.visible, kolejnosc: order, ...a.meta };
    let statsAttached = false;
    const withStats = props => {
      if (statsAttached) return props;
      statsAttached = true;
      return { ...props, statystyki: a.rows };
    };
    if (a.geo.poly) features.push({ type: 'Feature',
      geometry: { type: a.geo.poly.geometry.type, coordinates: roundCoords(a.geo.poly.geometry.coordinates) },
      properties: withStats({ rodzaj: 'zasieg', ...base }) });
    if (a.geo.segs.length) features.push({ type: 'Feature',
      geometry: { type: 'MultiLineString', coordinates: a.geo.segs.map(seg => seg.map(toLngLat)) },
      properties: withStats({ rodzaj: 'drogi', ...base }) });
    if (a.geo.snapLine) features.push({ type: 'Feature',
      geometry: { type: 'LineString', coordinates: a.geo.snapLine.map(toLngLat) },
      properties: withStats({ rodzaj: 'dojscie_do_drogi', ...base }) });
  });
  const fc = { type: 'FeatureCollection', app: 'analiza-dostepnosci', wersja: 1, zapisano: new Date().toISOString(), features };
  const url = URL.createObjectURL(new Blob([JSON.stringify(fc)], { type: 'application/geo+json' }));
  const link = document.createElement('a');
  link.href = url; link.download = `analizy_${new Date().toISOString().slice(0, 10)}.geojson`;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  setStatus(`Zapisano GeoJSON: ${startPoints.length} punktów i ${analyses.length} analiz.`, 'ok');
  showMapToast(`Zapisano GeoJSON (${analyses.length} analiz)`, 'info', 2600);
}

async function importProject(file) {
  let fc;
  try { fc = JSON.parse(await file.text()); } catch (err) { return showMapToast('Niepoprawny plik GeoJSON', 'error', 3000); }
  if (!fc || fc.app !== 'analiza-dostepnosci' || !Array.isArray(fc.features)) {
    return showMapToast('Ten plik nie pochodzi z zapisu tej aplikacji', 'error', 3200);
  }
  const idMap = new Map();
  for (const f of fc.features.filter(f => f.properties && f.properties.rodzaj === 'punkt')) {
    if (!f.geometry || !Array.isArray(f.geometry.coordinates)) continue;
    const [lng, lat] = f.geometry.coordinates;
    const created = createStartPoint(L.latLng(lat, lng), f.properties.adres || '', { skipLookup: true });
    if (created) idMap.set(f.properties.punkt_id, created);
  }
  const byId = new Map();
  for (const f of fc.features) {
    const p = f.properties || {};
    if (p.analiza_id == null) continue;
    if (!byId.has(p.analiza_id)) byId.set(p.analiza_id, {});
    byId.get(p.analiza_id)[p.rodzaj] = f;
  }
  const parts = [...byId.values()].sort((x, y) =>
    ((x.zasieg || x.drogi || x.dojscie_do_drogi).properties.kolejnosc || 0) - ((y.zasieg || y.drogi || y.dojscie_do_drogi).properties.kolejnosc || 0));
  const bounds = L.latLngBounds([]);
  let added = 0;
  for (const part of parts) {
    const main = part.zasieg || part.drogi || part.dojscie_do_drogi;
    const props = main.properties;
    const point = idMap.get(props.punkt_id);
    if (!point) continue;
    const color = props.kolor || '#0d6e6e';
    const group = L.layerGroup();
    if (part.zasieg) L.geoJSON(part.zasieg.geometry, { style: { color, weight: 1.5, opacity: 0.78, fillColor: color, fillOpacity: 0.14 } }).addTo(group);
    const segs = part.drogi ? part.drogi.geometry.coordinates.map(seg => seg.map(toLatLng)) : [];
    if (segs.length) L.polyline(segs, { color, weight: 3, opacity: 0.9, interactive: false }).addTo(group);
    const snapLine = part.dojscie_do_drogi ? part.dojscie_do_drogi.geometry.coordinates.map(toLatLng) : null;
    if (snapLine) L.polyline(snapLine, { color, weight: 2, dashArray: '4 5', opacity: 0.8 }).addTo(group);
    const meta = {};
    ['uzytkownik', 'tryb', 'predkosc_kmh', 'czas_min', 'maks_droga_m', 'dlugosc_drog_km', 'obszar_ha', 'do_drogi_m'].forEach(k => { meta[k] = props[k]; });
    const rows = (part.zasieg?.properties?.statystyki) || (part.drogi?.properties?.statystyki) || (part.dojscie_do_drogi?.properties?.statystyki) || [];
    const mode = props.tryb || (String(props.uzytkownik || '').toLowerCase().includes('rower') ? 'bicycle' : 'foot');
    analysisCounter++;
    const analysis = {
      id: analysisCounter, pointId: point.id, mode, name: props.nazwa || 'Analiza', color, group,
      visible: props.widoczna !== false, rows, meta,
      geo: { poly: part.zasieg ? { type: 'Feature', properties: {}, geometry: part.zasieg.geometry } : null, segs, snapLine }
    };
    analyses.push(analysis);
    if (analysis.visible) group.addTo(map);
    try { group.eachLayer(l => { if (l.getBounds) bounds.extend(l.getBounds()); }); } catch (err) {}
    selectedAnalysisId = analysis.id;
    added++;
  }
  restackAnalysisLayers();
  renderActivePointCard();
  refreshAnalysisList();
  if (bounds.isValid()) map.fitBounds(bounds.pad(0.15), { maxZoom: 17 });
  setStatus(`Wczytano z pliku: ${idMap.size} punktów i ${added} analiz.`, 'ok');
  showMapToast(`Wczytano ${idMap.size} pkt i ${added} analiz`, 'info', 2800);
}

function wrapText(g, text, x, y, maxW, lineH) {
  let line = '';
  for (const word of String(text).split(' ')) {
    const test = line ? line + ' ' + word : word;
    if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y); y += lineH; line = word; } else line = test;
  }
  if (line) { g.fillText(line, x, y); y += lineH; }
  return y;
}

function pdfFromJpeg(jpeg, wPx, hPx, wPt, hPt) {
  const enc = new TextEncoder(), parts = [], offsets = [];
  let len = 0;
  const push = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n${body}\nendobj\n`); };
  push('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = len;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg); push('\nendstream\nendobj\n');
  const content = `q ${wPt} 0 0 ${hPt} 0 0 cm /Im0 Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = len;
  let x = 'xref\n0 6\n0000000000 65535 f \n';
  for (let n = 1; n <= 5; n++) x += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(len); let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

function pdfTitleFor(shown) {
  if (!shown.length) return 'Analiza dostępności';
  const hasBike = shown.some(a => a.mode === 'bicycle');
  const hasFoot = shown.some(a => a.mode !== 'bicycle');
  if (hasBike && hasFoot) return 'Analiza dostępności pieszej i rowerowej';
  return hasBike ? 'Analiza dostępności rowerowej' : 'Analiza dostępności pieszej';
}

async function exportPdf() {
  const shown = analyses.filter(a => a.visible);
  if (!shown.length && !startPoints.length) return showMapToast('Dodaj najpierw punkt lub analizę', 'error', 2600);
  showMapToast('Przygotowanie PDF…', 'busy');
  await new Promise(r => setTimeout(r, 30));
  try {
    const mapEl = document.getElementById('map'), mrect = mapEl.getBoundingClientRect();
    const S = 2, mw = Math.round(mrect.width * S), mh = Math.round(mrect.height * S);
    const mc = document.createElement('canvas'); mc.width = mw; mc.height = mh;
    const mx = mc.getContext('2d');
    mx.fillStyle = '#d7e4d6'; mx.fillRect(0, 0, mw, mh);
    const layers = [...mapEl.querySelectorAll('canvas')].map((c, i) => {
      const pane = c.closest('.leaflet-pane');
      return { c, i, z: pane ? (parseInt(getComputedStyle(pane).zIndex, 10) || 0) : 0 };
    }).sort((p, q) => p.z - q.z || p.i - q.i);
    for (const { c } of layers) {
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      try { mx.drawImage(c, (r.left - mrect.left) * S, (r.top - mrect.top) * S, r.width * S, r.height * S); } catch (err) {}
    }
    for (const p of startPoints) {
      const pt = map.latLngToContainerPoint([p.lat, p.lng]);
      const x = pt.x * S, y = pt.y * S, active = p === activePoint;
      if (x < 0 || y < 0 || x > mw || y > mh) continue;
      mx.beginPath(); mx.arc(x, y, 13 * S, 0, Math.PI * 2);
      mx.fillStyle = active ? '#0d6e6e' : '#4e616e'; mx.fill();
      mx.lineWidth = 3 * S; mx.strokeStyle = '#fff'; mx.stroke();
      mx.fillStyle = '#fff'; mx.font = `700 ${13 * S}px system-ui, "Segoe UI", Arial, sans-serif`;
      mx.textAlign = 'center'; mx.textBaseline = 'middle'; mx.fillText(String(pn(p)), x, y + S);
    }
    const sz = map.getSize(), yb = sz.y - 28;
    const m100 = map.distance(map.containerPointToLatLng([20, yb]), map.containerPointToLatLng([120, yb]));
    if (m100 > 0) {
      const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter(v => v <= m100).pop() || 10;
      const barPx = 100 * nice / m100;
      mx.fillStyle = 'rgba(255,255,255,.88)'; mx.fillRect(10 * S, (yb - 22) * S, (barPx + 70) * S, 40 * S);
      mx.fillStyle = '#13202a'; mx.fillRect(20 * S, yb * S, barPx * S, 3 * S);
      mx.textAlign = 'left'; mx.textBaseline = 'alphabetic'; mx.font = `${13 * S}px system-ui, "Segoe UI", Arial, sans-serif`;
      mx.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, 20 * S, (yb - 6) * S);
    }
    mx.textAlign = 'center'; mx.font = `700 ${16 * S}px system-ui, "Segoe UI", Arial, sans-serif`;
    mx.fillStyle = 'rgba(255,255,255,.88)'; mx.fillRect((sz.x - 44) * S, 10 * S, 34 * S, 40 * S);
    mx.fillStyle = '#13202a'; mx.fillText('N', (sz.x - 27) * S, 28 * S);
    mx.beginPath(); mx.moveTo((sz.x - 27) * S, 32 * S); mx.lineTo((sz.x - 34) * S, 46 * S); mx.lineTo((sz.x - 20) * S, 46 * S); mx.closePath(); mx.fill();

    const PW = 1754, PH = 1240, M = 50, FONT = 'system-ui, "Segoe UI", Arial, sans-serif';
    const page = document.createElement('canvas'); page.width = PW; page.height = PH;
    const g = page.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, PW, PH);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = '#13202a'; g.font = `700 42px ${FONT}`; g.fillText(pdfTitleFor(shown), M, 84);
    g.fillStyle = '#637481'; g.font = `24px ${FONT}`;
    g.fillText('Poznań · widok mapy z dnia ' + new Date().toLocaleDateString('pl-PL') + ', ' + new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }), M, 120);
    const bx = M, by = 150, bw = 1090, bh = 1000;
    const k = Math.min(bw / mw, bh / mh), dw = mw * k, dh = mh * k;
    g.fillStyle = '#eef1f4'; g.fillRect(bx, by, bw, bh);
    g.drawImage(mc, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
    g.strokeStyle = '#dce4e8'; g.lineWidth = 2; g.strokeRect(bx, by, bw, bh);

    const cx = bx + bw + 40, cw = PW - M - cx;
    g.fillStyle = '#13202a'; g.font = `700 30px ${FONT}`; g.fillText('Zestawienie analiz', cx, by + 30);
    let y = by + 78, shownCount = 0;
    for (const a of [...shown].reverse()) {
      if (y > by + bh - 150) break;
      const point = startPoints.find(p => p.id === a.pointId), m = a.meta || {};
      g.fillStyle = a.color; g.fillRect(cx, y - 20, 26, 26);
      g.fillStyle = '#13202a'; g.font = `700 24px ${FONT}`;
      y = wrapText(g, point ? pointLabel(point) : 'Punkt', cx + 40, y, cw - 40, 30);
      g.font = `22px ${FONT}`; y = wrapText(g, a.name, cx + 40, y, cw - 40, 28);
      g.fillStyle = '#637481'; g.font = `21px ${FONT}`;
      y = wrapText(g, `Maks. droga: ${fmt(m.maks_droga_m || 0)} m  |  Drogi: ${fmt(m.dlugosc_drog_km || 0, 1)} km`, cx + 40, y, cw - 40, 27);
      y = wrapText(g, `Obszar: ${m.obszar_ha == null ? 'brak' : fmt(m.obszar_ha, 1) + ' ha'}  |  Do drogi: ${fmt(m.do_drogi_m || 0)} m`, cx + 40, y, cw - 40, 27);
      y += 22; shownCount++;
    }
    if (shownCount < shown.length) { g.fillStyle = '#637481'; g.font = `21px ${FONT}`; g.fillText(`… oraz ${shown.length - shownCount} kolejnych analiz (pełne dane w GeoJSON)`, cx, y); }
    if (!shown.length) { g.fillStyle = '#637481'; g.font = `22px ${FONT}`; g.fillText('Brak widocznych analiz.', cx, y); }

    g.fillStyle = '#637481'; g.font = `18px ${FONT}`;
    wrapText(g, 'Podkład: BDOT10k © GUGiK. Działki i budynki: EGiB (GUGiK). Sieć tras: © uczestnicy OpenStreetMap (Overpass API). Wynik jest modelem orientacyjnym i nie uwzględnia wszystkich barier, przejść ani sygnalizacji.', M, PH - 55, PW - 2 * M, 24);

    const blob = await new Promise(res => page.toBlob(res, 'image/jpeg', 0.92));
    const pdf = pdfFromJpeg(new Uint8Array(await blob.arrayBuffer()), PW, PH, 842, 595);
    const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url; link.download = `analiza_${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showMapToast('Zapisano PDF z obecnym widokiem', 'info', 2600);
  } catch (err) {
    console.error('PDF:', err);
    showMapToast('Błąd zapisu PDF: ' + err.message, 'error', 3600);
  }
}

document.getElementById('exportBtn').addEventListener('click', exportProject);
document.getElementById('importBtn').addEventListener('click', () => document.getElementById('importFile').click());
document.getElementById('importFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) await importProject(file);
});
document.getElementById('pdfBtn').addEventListener('click', exportPdf);

// ---------- Inicjalizacja UI po wczytaniu wszystkich modułów ----------
updateUserHint();
renderActivePointCard();
refreshAnalysisList();
