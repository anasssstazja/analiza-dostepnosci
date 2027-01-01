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

function pdfFromPages(pages) {
  const enc = new TextEncoder(), parts = [], offsets = [];
  let len = 0;
  const push = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n${body}\nendobj\n`); };
  const totalObjs = 2 + pages.length * 3;
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  push('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((pg, i) => {
    const pId = 3 + i * 3, imId = 4 + i * 3, csId = 5 + i * 3;
    obj(pId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pg.wPt} ${pg.hPt}] /Resources << /XObject << /Im0 ${imId} 0 R >> >> /Contents ${csId} 0 R >>`);
    offsets[imId] = len;
    push(`${imId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.wPx} /Height ${pg.hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>\nstream\n`);
    push(pg.jpeg); push('\nendstream\nendobj\n');
    const content = `q ${pg.wPt} 0 0 ${pg.hPt} 0 0 cm /Im0 Do Q`;
    obj(csId, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  const xref = len;
  let x = `xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= totalObjs; n++) x += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(len); let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

function pdfFromJpeg(jpeg, wPx, hPx, wPt, hPt) {
  return pdfFromPages([{ jpeg, wPx, hPx, wPt, hPt }]);
}

function pdfTitleFor(shown) {
  if (!shown.length) return 'Analiza dostępności';
  const hasBike = shown.some(a => a.mode === 'bicycle');
  const hasFoot = shown.some(a => a.mode !== 'bicycle');
  if (hasBike && hasFoot) return 'Analiza dostępności pieszej i rowerowej';
  return hasBike ? 'Analiza dostępności rowerowej' : 'Analiza dostępności pieszej';
}

function visibleAnalysesBounds(shown) {
  const b = L.latLngBounds([]);
  shown.forEach(a => {
    a.group.eachLayer(l => {
      try {
        if (typeof l.getBounds === 'function') b.extend(l.getBounds());
        else if (typeof l.getLatLng === 'function') b.extend(l.getLatLng());
      } catch (err) {}
    });
  });
  startPoints.forEach(p => {
    if (!shown.length || shown.some(a => a.pointId === p.id)) b.extend([p.lat, p.lng]);
  });
  return b;
}

function zoomForArchScale(scaleDenom, lat, srcWidthCssPx, mapBoxWidthMm) {
  const realWidthM = mapBoxWidthMm * (scaleDenom / 1000);
  const mPerCssPx = realWidthM / srcWidthCssPx;
  const cosLat = Math.cos(lat * Math.PI / 180);
  const z = Math.log2((156543.03392 * cosLat) / mPerCssPx);
  return Math.max(11, Math.min(19, z));
}

// ---------- Podziałka liniowa (biało-czarna) i interaktywne kadrowanie PDF ----------
const PDF_PW = 1754, PDF_PH = 1240, PDF_M = 50;
const PDF_BX = PDF_M, PDF_BY = 148, PDF_BW = 1110, PDF_BH = 1004;
const PDF_BOX_ASPECT = PDF_BW / PDF_BH;
const PDF_BW_MM = PDF_BW / (PDF_PW / 297); // fizyczna szerokość ramki mapy na wydruku A4 w mm (~188 mm)

function drawGraphicScaleBar(mx, x, y, mPerCssPx, S) {
  // Dobór ładnej długości całkowitej podzielnej na 4 równe biało-czarne odcinki
  const targetCssPx = 175;
  const targetM = targetCssPx * mPerCssPx;
  const choices = [20, 40, 80, 100, 200, 400, 500, 800, 1000, 2000, 4000, 5000];
  let totalM = choices[choices.length - 1];
  for (const c of choices) { if (c >= targetM * 0.72) { totalM = c; break; } }

  const barCssPx = totalM / mPerCssPx;
  const barW = barCssPx * S;
  const barH = 7.5 * S;
  const padX = 14 * S, padTop = 22 * S, padBot = 10 * S;
  const endLabel = totalM >= 2000 ? `${fmt(totalM / 1000, totalM % 1000 ? 1 : 0)} km` : `${fmt(totalM)} m`;
  const midLabel = totalM >= 2000 ? `${fmt(totalM / 2000, (totalM / 2) % 1000 ? 1 : 0)}` : `${fmt(totalM / 2)}`;
  const qtrLabel = totalM >= 2000 ? '' : `${fmt(totalM / 4)}`;

  mx.font = `600 ${11 * S}px system-ui, "Segoe UI", Arial, sans-serif`;
  const rightOverhang = Math.max(16 * S, mx.measureText(endLabel).width / 2 + 4 * S);
  const boxW = barW + padX + rightOverhang;
  const boxH = padTop + barH + padBot;
  const bx = x, by = y - boxH;

  mx.fillStyle = 'rgba(255, 255, 255, 0.93)';
  mx.fillRect(bx, by, boxW, boxH);
  mx.strokeStyle = 'rgba(19, 32, 42, 0.2)';
  mx.lineWidth = 1 * S;
  mx.strokeRect(bx, by, boxW, boxH);

  const sx = bx + padX;
  const sy = by + padTop;
  const segW = barW / 4;

  // 4 naprzemienne segmenty: czarny, biały, czarny, biały
  for (let i = 0; i < 4; i++) {
    mx.fillStyle = i % 2 === 0 ? '#13202a' : '#ffffff';
    mx.fillRect(sx + i * segW, sy, segW, barH);
  }
  mx.strokeStyle = '#13202a';
  mx.lineWidth = 1.2 * S;
  mx.strokeRect(sx, sy, barW, barH);
  for (let i = 1; i < 4; i++) {
    mx.beginPath();
    mx.moveTo(sx + i * segW, sy);
    mx.lineTo(sx + i * segW, sy + barH);
    mx.stroke();
  }

  // Opisy nad podziałką (0, 1/4, 1/2, całość)
  mx.fillStyle = '#13202a';
  mx.textBaseline = 'alphabetic';
  const labelY = sy - 5 * S;
  mx.textAlign = 'center';
  mx.fillText('0', sx, labelY);
  if (qtrLabel && segW >= 34 * S) mx.fillText(qtrLabel, sx + segW, labelY);
  mx.fillText(midLabel, sx + 2 * segW, labelY);
  mx.fillText(endLabel, sx + barW, labelY);
}

// Stan interaktywnego okna kadrowania wydruku
const printFrameOverlay = document.getElementById('printFrameOverlay');
const printFrameBox = document.getElementById('printFrameBox');
const printFrameBadge = document.getElementById('printFrameBadge');
const printScaleSelect = document.getElementById('printScaleSelect');
const printStyleSelect = document.getElementById('printStyleSelect');
const pdfScaleEl = document.getElementById('pdfScale');
const pdfMapStyleEl = document.getElementById('pdfMapStyle');
const pdfBtnLabelEl = document.getElementById('pdfBtnLabel');
let printMode = null; // { scale, prevCenter, prevZoom, prevZoomSnap, rect: { offX, offY, srcW, srcH } }

function syncPrintMonoPreview() {
  const mapEl = document.getElementById('map');
  const isMono = Boolean(printMode) && pdfMapStyleEl.value === 'mono';
  mapEl.classList.toggle('print-mono', isMono);
}

function computePrintFrameRect(forOverlay) {
  const mrect = document.getElementById('map').getBoundingClientRect();
  const topClear = forOverlay ? 74 : 0;
  const padSide = forOverlay ? 24 : 0;
  const availW = Math.max(200, mrect.width - padSide * 2);
  const availH = Math.max(200, mrect.height - topClear - padSide);
  let srcW, srcH;
  if (availW / availH > PDF_BOX_ASPECT) {
    srcH = availH;
    srcW = srcH * PDF_BOX_ASPECT;
  } else {
    srcW = availW;
    srcH = srcW / PDF_BOX_ASPECT;
  }
  const offX = (mrect.width - srcW) / 2;
  const offY = topClear + (availH - srcH) / 2;
  return { offX, offY, srcW, srcH, mrect };
}

function applyPrintScale(scaleDenom, recenterOnAnalyses = false) {
  if (!printMode) return;
  printMode.scale = scaleDenom;
  printScaleSelect.value = String(scaleDenom);
  pdfScaleEl.value = String(scaleDenom);
  const rect = computePrintFrameRect(true);
  printMode.rect = rect;
  printFrameBox.style.left = Math.round(rect.offX) + 'px';
  printFrameBox.style.top = Math.round(rect.offY) + 'px';
  printFrameBox.style.width = Math.round(rect.srcW) + 'px';
  printFrameBox.style.height = Math.round(rect.srcH) + 'px';
  printFrameBadge.textContent = `A4 · Skala 1:${fmt(scaleDenom)}`;

  const shown = analyses.filter(a => a.visible);
  const bounds = visibleAnalysesBounds(shown);
  const frameCenterBefore = map.containerPointToLatLng([rect.offX + rect.srcW / 2, rect.offY + rect.srcH / 2]);
  const targetCenter = (recenterOnAnalyses && bounds.isValid()) ? bounds.getCenter() : frameCenterBefore;
  const targetZoom = zoomForArchScale(scaleDenom, targetCenter.lat, rect.srcW, PDF_BW_MM);

  map.options.zoomSnap = 0;
  map.setView(targetCenter, targetZoom, { animate: false });
  // Przesuń mapę tak, by punkt docelowy trafił dokładnie na środek wyciętej ramki A4
  const dy = (rect.offY + rect.srcH / 2) - rect.mrect.height / 2;
  if (Math.abs(dy) > 1) map.panBy([0, -dy], { animate: false });
}

function openPrintFrame(scaleDenom) {
  const shown = analyses.filter(a => a.visible);
  if (!shown.length && !startPoints.length) {
    pdfScaleEl.value = 'auto';
    updatePdfBtnLabel();
    return showMapToast('Dodaj najpierw punkt lub analizę', 'error', 2600);
  }
  if (!printMode) {
    printMode = {
      scale: scaleDenom,
      prevCenter: map.getCenter(),
      prevZoom: map.getZoom(),
      prevZoomSnap: map.options.zoomSnap,
      rect: null
    };
    map.scrollWheelZoom.disable();
    map.doubleClickZoom.disable();
    map.touchZoom.disable();
    map.boxZoom.disable();
    const zc = document.querySelector('.leaflet-control-zoom');
    if (zc) zc.style.display = 'none';
    printFrameOverlay.hidden = false;
    printStyleSelect.value = pdfMapStyleEl.value;
    syncPrintMonoPreview();
    showMapToast('');
  }
  applyPrintScale(scaleDenom, true);
}

function closePrintFrame(restoreView = true) {
  if (!printMode) return;
  const { prevCenter, prevZoom, prevZoomSnap } = printMode;
  printMode = null;
  printFrameOverlay.hidden = true;
  syncPrintMonoPreview();
  map.options.zoomSnap = prevZoomSnap;
  map.scrollWheelZoom.enable();
  map.doubleClickZoom.enable();
  map.touchZoom.enable();
  map.boxZoom.enable();
  const zc = document.querySelector('.leaflet-control-zoom');
  if (zc) zc.style.display = '';
  if (restoreView) map.setView(prevCenter, prevZoom, { animate: false });
}

function updatePdfBtnLabel() {
  pdfBtnLabelEl.textContent = pdfScaleEl.value === 'auto'
    ? 'Zapisz jako PDF'
    : `Ustaw kadr 1:${fmt(Number(pdfScaleEl.value))} i zapisz PDF`;
}
pdfScaleEl.addEventListener('change', () => {
  updatePdfBtnLabel();
  if (pdfScaleEl.value === 'auto') {
    closePrintFrame(true);
  } else {
    openPrintFrame(Number(pdfScaleEl.value));
  }
});
printScaleSelect.addEventListener('change', () => applyPrintScale(Number(printScaleSelect.value), false));
pdfMapStyleEl.addEventListener('change', () => {
  printStyleSelect.value = pdfMapStyleEl.value;
  syncPrintMonoPreview();
});
printStyleSelect.addEventListener('change', () => {
  pdfMapStyleEl.value = printStyleSelect.value;
  syncPrintMonoPreview();
});
document.getElementById('printCenterBtn').addEventListener('click', () => {
  if (printMode) applyPrintScale(printMode.scale, true);
});
document.getElementById('printCancelBtn').addEventListener('click', () => {
  closePrintFrame(true);
  pdfScaleEl.value = 'auto';
  updatePdfBtnLabel();
});
document.getElementById('printConfirmBtn').addEventListener('click', () => {
  if (!printMode) return;
  const { rect, scale } = printMode;
  generatePdfDocument(rect, scale).then(() => {
    closePrintFrame(true);
    pdfScaleEl.value = 'auto';
    updatePdfBtnLabel();
  });
});
window.addEventListener('resize', () => {
  if (printMode) applyPrintScale(printMode.scale, false);
});

async function exportPdf() {
  const shown = analyses.filter(a => a.visible);
  if (!shown.length && !startPoints.length) return showMapToast('Dodaj najpierw punkt lub analizę', 'error', 2600);

  if (pdfScaleEl.value !== 'auto') {
    openPrintFrame(Number(pdfScaleEl.value));
    return;
  }

  // Tryb automatyczny: dopasuj całe widoczne analizy, wygeneruj PDF z biało-czarną podziałką i wróć do widoku
  const rect = computePrintFrameRect(false);
  const prevCenter = map.getCenter();
  const prevZoom = map.getZoom();
  const prevZoomSnap = map.options.zoomSnap;
  let movedMap = false;

  try {
    const bounds = visibleAnalysesBounds(shown);
    if (bounds.isValid()) {
      const padX = Math.round(rect.offX + 28);
      const padY = Math.round(rect.offY + 28);
      map.options.zoomSnap = 0;
      map.fitBounds(bounds, {
        animate: false,
        maxZoom: 18,
        paddingTopLeft: [padX, padY],
        paddingBottomRight: [padX, padY]
      });
      movedMap = true;
      await new Promise(r => setTimeout(r, 200));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    await generatePdfDocument(rect, null);
  } finally {
    if (movedMap) {
      map.options.zoomSnap = prevZoomSnap;
      map.setView(prevCenter, prevZoom, { animate: false });
    }
  }
}

async function generatePdfDocument(rect, fixedScale) {
  const shown = analyses.filter(a => a.visible);
  showMapToast('Przygotowanie PDF…', 'busy');
  await new Promise(r => setTimeout(r, 30));

  const FONT = 'system-ui, "Segoe UI", Arial, sans-serif';
  const mapEl = document.getElementById('map');
  const mrect = mapEl.getBoundingClientRect();
  const { offX, offY, srcW, srcH } = rect;

  try {
    // 1) Zrzut mapy dokładnie z obszaru ramki
    const monoBase = pdfMapStyleEl && pdfMapStyleEl.value === 'mono';
    const S = 2;
    const mw = Math.round(srcW * S), mh = Math.round(srcH * S);
    const mc = document.createElement('canvas'); mc.width = mw; mc.height = mh;
    const mx = mc.getContext('2d');
    mx.fillStyle = monoBase ? '#eceff1' : '#d7e4d6';
    mx.fillRect(0, 0, mw, mh);

    const layers = [...mapEl.querySelectorAll('canvas')].map((c, i) => {
      const pane = c.closest('.leaflet-pane');
      return { c, i, z: pane ? (parseInt(getComputedStyle(pane).zIndex, 10) || 0) : 0 };
    }).sort((p, q) => p.z - q.z || p.i - q.i);
    for (const { c, z } of layers) {
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // Podkład (BDOT + EGiB: z < 400) może być monochromatyczny, a analizy (z >= 400) zawsze kolorowe
      mx.filter = (monoBase && z < 400) ? 'grayscale(100%) contrast(1.06) brightness(1.03)' : 'none';
      try {
        mx.drawImage(c, (r.left - mrect.left - offX) * S, (r.top - mrect.top - offY) * S, r.width * S, r.height * S);
      } catch (err) {}
    }
    mx.filter = 'none';

    for (const p of startPoints) {
      const pt = map.latLngToContainerPoint([p.lat, p.lng]);
      const x = (pt.x - offX) * S, y = (pt.y - offY) * S, active = p === activePoint;
      if (x < -20 || y < -20 || x > mw + 20 || y > mh + 20) continue;
      mx.beginPath(); mx.arc(x, y, 13 * S, 0, Math.PI * 2);
      mx.fillStyle = active ? '#0d6e6e' : '#4e616e'; mx.fill();
      mx.lineWidth = 3 * S; mx.strokeStyle = '#fff'; mx.stroke();
      mx.fillStyle = '#fff'; mx.font = `700 ${13 * S}px ${FONT}`;
      mx.textAlign = 'center'; mx.textBaseline = 'middle'; mx.fillText(String(pn(p)), x, y + S);
    }

    // Biało-czarna podziałka liniowa na rysunku
    const yScale = offY + srcH - 20;
    const m100 = map.distance(
      map.containerPointToLatLng([offX + 20, yScale]),
      map.containerPointToLatLng([offX + 120, yScale])
    );
    if (m100 > 0) drawGraphicScaleBar(mx, 12 * S, mh - 12 * S, m100 / 100, S);

    // Strzałka północy
    mx.textAlign = 'center'; mx.textBaseline = 'alphabetic';
    mx.font = `700 ${16 * S}px ${FONT}`;
    mx.fillStyle = 'rgba(255,255,255,.92)'; mx.fillRect((srcW - 44) * S, 10 * S, 34 * S, 40 * S);
    mx.fillStyle = '#13202a'; mx.fillText('N', (srcW - 27) * S, 28 * S);
    mx.beginPath(); mx.moveTo((srcW - 27) * S, 32 * S); mx.lineTo((srcW - 34) * S, 46 * S); mx.lineTo((srcW - 20) * S, 46 * S); mx.closePath(); mx.fill();

    // 2) Strona A4 poziomo (150 dpi)
    const page = document.createElement('canvas'); page.width = PDF_PW; page.height = PDF_PH;
    const g = page.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, PDF_PW, PDF_PH);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = '#13202a'; g.font = `700 42px ${FONT}`; g.fillText(pdfTitleFor(shown), PDF_M, 82);
    g.fillStyle = '#637481'; g.font = `23px ${FONT}`;
    const dateStr = new Date().toLocaleDateString('pl-PL') + ', ' + new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
    const subtitle = fixedScale ? `Poznań · Skala 1:${fmt(fixedScale)} · ${dateStr}` : `Poznań · ${dateStr}`;
    g.fillText(subtitle, PDF_M, 118);

    g.drawImage(mc, PDF_BX, PDF_BY, PDF_BW, PDF_BH);
    g.strokeStyle = '#c5d1d8'; g.lineWidth = 2; g.strokeRect(PDF_BX, PDF_BY, PDF_BW, PDF_BH);

    // 3) Zestawienie analiz pogrupowane według punktów
    const cx = PDF_BX + PDF_BW + 36, cw = PDF_PW - PDF_M - cx;
    g.fillStyle = '#13202a'; g.font = `700 30px ${FONT}`; g.fillText('Zestawienie analiz', cx, PDF_BY + 30);
    let y = PDF_BY + 62;
    const maxY = PDF_BY + PDF_BH - 40;
    let totalRendered = 0;

    if (!shown.length) {
      g.fillStyle = '#637481'; g.font = `22px ${FONT}`; g.fillText('Brak widocznych analiz.', cx, y + 18);
    } else {
      for (const point of startPoints) {
        const ptAnalyses = shown.filter(a => a.pointId === point.id).reverse();
        if (!ptAnalyses.length) continue;
        if (y > maxY - 90) break;

        g.font = `700 22px ${FONT}`;
        const labelLines = [];
        let curLine = '';
        for (const word of String(pointLabel(point)).split(' ')) {
          const test = curLine ? curLine + ' ' + word : word;
          if (g.measureText(test).width > cw - 56 && curLine) { labelLines.push(curLine); curLine = word; }
          else curLine = test;
        }
        if (curLine) labelLines.push(curLine);
        const barH = Math.max(40, labelLines.length * 26 + 14);
        g.fillStyle = '#eef3f5';
        g.fillRect(cx, y, cw, barH);
        g.fillStyle = '#0d6e6e';
        g.beginPath(); g.arc(cx + 20, y + barH / 2, 13, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff'; g.font = `700 17px ${FONT}`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(pn(point)), cx + 20, y + barH / 2 + 1);
        g.textAlign = 'left'; g.textBaseline = 'alphabetic';
        g.fillStyle = '#13202a'; g.font = `700 22px ${FONT}`;
        labelLines.forEach((ln, idx) => g.fillText(ln, cx + 44, y + 27 + idx * 26));
        y += barH + 22;

        for (const a of ptAnalyses) {
          if (y > maxY - 78) break;
          const m = a.meta || {};
          g.fillStyle = a.color;
          g.fillRect(cx + 6, y - 16, 20, 20);
          g.fillStyle = '#13202a'; g.font = `700 21px ${FONT}`;
          const speedTxt = m.predkosc_kmh ? ` (${fmt(m.predkosc_kmh, 1)} km/h)` : '';
          y = wrapText(g, a.name + speedTxt, cx + 36, y, cw - 36, 26);
          g.fillStyle = '#5a6b76'; g.font = `19px ${FONT}`;
          y = wrapText(g, `Obszar: ${m.obszar_ha == null ? 'brak' : fmt(m.obszar_ha, 1) + ' ha'}  ·  Drogi: ${fmt(m.dlugosc_drog_km || 0, 1)} km`, cx + 36, y, cw - 36, 24);
          y = wrapText(g, `Maks. dystans: ${fmt(m.maks_droga_m || 0)} m  ·  Do drogi: ${fmt(m.do_drogi_m || 0)} m`, cx + 36, y, cw - 36, 24);
          y += 14;
          totalRendered++;
        }
        y += 10;
      }
      if (totalRendered < shown.length) {
        g.fillStyle = '#637481'; g.font = `19px ${FONT}`;
        g.fillText(`… oraz ${shown.length - totalRendered} kolejnych analiz (pełne dane w GeoJSON)`, cx, Math.min(y + 8, maxY + 12));
      }
    }

    g.fillStyle = '#637481'; g.font = `18px ${FONT}`;
    wrapText(g, 'Podkład: BDOT10k © GUGiK. Działki i budynki: EGiB (GUGiK). Sieć tras: © uczestnicy OpenStreetMap (Overpass API). Wynik jest modelem orientacyjnym i nie uwzględnia wszystkich barier, przejść ani sygnalizacji.', PDF_M, PDF_PH - 52, PDF_PW - 2 * PDF_M, 24);

    // 4) Zapis PDF
    const blob = await new Promise(res => page.toBlob(res, 'image/jpeg', 0.92));
    const pdf = pdfFromJpeg(new Uint8Array(await blob.arrayBuffer()), PDF_PW, PDF_PH, 842, 595);
    const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url; link.download = `analiza_${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showMapToast(fixedScale ? `Zapisano PDF (1:${fmt(fixedScale)})` : 'Zapisano PDF', 'info', 2800);
  } catch (err) {
    console.error('PDF:', err);
    showMapToast('Błąd zapisu PDF: ' + err.message, 'error', 3600);
  }
}

// ---------- Eksport tabeli porównania statystyk do PDF ----------
function fitLabel(g, text, maxW) {
  const s = String(text);
  if (g.measureText(s).width <= maxW) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.measureText(s.slice(0, mid) + '…').width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, Math.max(1, lo)) + '…';
}

async function exportStatsPdf() {
  if (!analyses.length) return showMapToast('Najpierw wykonaj przynajmniej jedną analizę', 'error', 2800);
  showMapToast('Przygotowanie tabeli statystyk PDF…', 'busy');
  await new Promise(r => setTimeout(r, 30));

  try {
    const PW = 1754, PH = 1240, M = 60, W = PW - 2 * M;
    const FONT = 'system-ui, "Segoe UI", Arial, sans-serif';
    const dateStr = new Date().toLocaleDateString('pl-PL') + ', ' + new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

    // Grupuj wszystkie wykonane analizy według punktów
    const groups = [];
    const flatItems = [];
    for (const point of startPoints) {
      const list = analyses.filter(a => a.pointId === point.id).slice().reverse();
      if (!list.length) continue;
      groups.push({ point, list });
      list.forEach(a => flatItems.push({ point, a }));
    }
    if (!groups.length) return showMapToast('Brak analiz przypisanych do punktów', 'error', 2600);

    const canvases = [];
    let g = null, y = 0;

    function startPage(isFirst) {
      const c = document.createElement('canvas');
      c.width = PW; c.height = PH;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, PW, PH);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      canvases.push(c);
      g = ctx;

      if (isFirst) {
        g.fillStyle = '#13202a'; g.font = `700 40px ${FONT}`;
        g.fillText('Porównanie statystyk dostępności', M, 84);
        g.fillStyle = '#637481'; g.font = `22px ${FONT}`;
        g.fillText(`Poznań · ${groups.length} pkt · ${flatItems.length} analiz · ${dateStr}`, M, 118);
        g.strokeStyle = '#dce4e8'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(M, 136); g.lineTo(PW - M, 136); g.stroke();
        y = 160;
      } else {
        g.fillStyle = '#637481'; g.font = `600 20px ${FONT}`;
        g.fillText(`Porównanie statystyk dostępności · Poznań · ${dateStr}`, M, 74);
        g.strokeStyle = '#dce4e8'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(M, 90); g.lineTo(PW - M, 90); g.stroke();
        y = 114;
      }
    }

    const COLS = [
      { title: 'Profil użytkownika', w: 374, align: 'left' },
      { title: 'Prędkość',           w: 180, align: 'right' },
      { title: 'Czas',               w: 150, align: 'right' },
      { title: 'Maks. dystans',      w: 230, align: 'right' },
      { title: 'Długość dróg',       w: 240, align: 'right' },
      { title: 'Obszar zasięgu',     w: 230, align: 'right' },
      { title: 'Dojście do drogi',   w: 230, align: 'right' }
    ];

    function drawTableHeader() {
      const h = 44;
      g.fillStyle = '#13202a';
      g.fillRect(M, y, W, h);
      g.fillStyle = '#ffffff';
      g.font = `700 18px ${FONT}`;
      g.textBaseline = 'middle';
      let x = M;
      for (const col of COLS) {
        g.textAlign = col.align;
        const tx = col.align === 'left' ? x + 16 : x + col.w - 16;
        g.fillText(col.title, tx, y + h / 2 + 1);
        x += col.w;
      }
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      y += h;
    }

    function ensureSpace(needed, repeatTableHeader = false) {
      if (y + needed <= PH - 88) return;
      startPage(false);
      if (repeatTableHeader) drawTableHeader();
    }

    // 1) Tabela podzielona na punkty
    startPage(true);
    drawTableHeader();

    for (const grp of groups) {
      const { point, list } = grp;
      ensureSpace(44 + 42, true);

      // Pasek nagłówka punktu
      const ph = 42;
      g.fillStyle = '#e6f3f3';
      g.fillRect(M, y, W, ph);
      g.fillStyle = '#0d6e6e';
      g.fillRect(M, y, 5, ph);

      g.beginPath(); g.arc(M + 26, y + ph / 2, 13, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff'; g.font = `700 16px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(pn(point)), M + 26, y + ph / 2 + 1);

      g.textAlign = 'left'; g.fillStyle = '#13202a'; g.font = `700 20px ${FONT}`;
      g.fillText(fitLabel(g, pointLabel(point), W - 310), M + 48, y + ph / 2 + 1);

      g.textAlign = 'right'; g.fillStyle = '#637481'; g.font = `17px ${FONT}`;
      g.fillText(`${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`, M + W - 16, y + ph / 2 + 1);

      g.strokeStyle = '#c5d1d8'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(M, y + ph); g.lineTo(M + W, y + ph); g.stroke();
      g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      y += ph;

      // Wiersze analiz dla punktu
      list.forEach((a, idx) => {
        ensureSpace(42, true);
        const rh = 42;
        const m = a.meta || {};
        g.fillStyle = idx % 2 === 0 ? '#ffffff' : '#f7fafb';
        g.fillRect(M, y, W, rh);

        // Kolorowa próbka + nazwa profilu
        g.fillStyle = a.color;
        g.fillRect(M + 16, y + (rh - 16) / 2, 16, 16);

        g.textBaseline = 'middle';
        g.textAlign = 'left';
        g.fillStyle = '#13202a';
        g.font = `600 18.5px ${FONT}`;
        const profName = (m.uzytkownik || a.name) + (a.visible ? '' : ' (ukryta)');
        g.fillText(fitLabel(g, profName, COLS[0].w - 50), M + 42, y + rh / 2 + 1);

        const vals = [
          m.predkosc_kmh != null ? `${fmt(m.predkosc_kmh, 1)} km/h` : '—',
          m.czas_min != null ? `${m.czas_min} min` : '—',
          m.maks_droga_m != null ? `${fmt(m.maks_droga_m)} m` : '—',
          m.dlugosc_drog_km != null ? `${fmt(m.dlugosc_drog_km, 1)} km` : '—',
          m.obszar_ha != null ? `${fmt(m.obszar_ha, 1)} ha` : 'brak',
          m.do_drogi_m != null ? `${fmt(m.do_drogi_m)} m` : '—'
        ];

        let x = M + COLS[0].w;
        for (let c = 0; c < vals.length; c++) {
          const col = COLS[c + 1];
          g.textAlign = 'right';
          g.fillStyle = (c === 3 || c === 4) ? '#13202a' : '#3c4d59';
          g.font = (c === 3 || c === 4) ? `700 18.5px ${FONT}` : `18.5px ${FONT}`;
          g.fillText(vals[c], x + col.w - 16, y + rh / 2 + 1);
          x += col.w;
        }

        g.strokeStyle = '#e4ebef'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(M, y + rh); g.lineTo(M + W, y + rh); g.stroke();
        g.textAlign = 'left'; g.textBaseline = 'alphabetic';
        y += rh;
      });
    }

    // Obramowanie tabeli (dolna linia zamykająca)
    g.strokeStyle = '#c5d1d8'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(M, y); g.lineTo(M + W, y); g.stroke();

    // 2) Wykresy słupkowe porównujące obszar (ha) i długość dróg (km)
    const rowH = 34;
    const chartH = 74 + flatItems.length * rowH + 18;
    y += 32;
    if (y + chartH > PH - 88) {
      startPage(false);
    }

    const gap = 38;
    const cardW = (W - gap) / 2;
    const maxArea = Math.max(0.1, ...flatItems.map(it => it.a.meta?.obszar_ha || 0));
    const maxRoad = Math.max(0.1, ...flatItems.map(it => it.a.meta?.dlugosc_drog_km || 0));

    function drawBarChart(cx, cy, cw, title, getVal, maxVal, unit, digits) {
      const ch = Math.min(chartH, PH - 88 - cy);
      g.fillStyle = '#fbfcfd';
      g.fillRect(cx, cy, cw, ch);
      g.strokeStyle = '#dce4e8'; g.lineWidth = 1.5;
      g.strokeRect(cx, cy, cw, ch);

      g.fillStyle = '#13202a'; g.font = `700 22px ${FONT}`;
      g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillText(title, cx + 20, cy + 36);

      const labelW = 240, valW = 104, barX = cx + 20 + labelW;
      const barMaxW = cw - 40 - labelW - valW;
      let ry = cy + 62;

      for (const { point, a } of flatItems) {
        if (ry + rowH > cy + ch - 8) break;
        const val = getVal(a);
        const m = a.meta || {};
        const lbl = `P${pn(point)} · ${m.uzytkownik || a.name} · ${m.czas_min || ''}m`;

        g.textBaseline = 'middle';
        g.textAlign = 'left';
        g.fillStyle = '#3c4d59'; g.font = `600 16.5px ${FONT}`;
        g.fillText(fitLabel(g, lbl, labelW - 14), cx + 20, ry + rowH / 2);

        const trackY = ry + (rowH - 16) / 2;
        g.fillStyle = '#eaf0f3';
        g.fillRect(barX, trackY, barMaxW, 16);

        if (val != null && val > 0) {
          const bw = Math.max(4, (val / maxVal) * barMaxW);
          g.fillStyle = a.color;
          g.fillRect(barX, trackY, bw, 16);
        }

        g.textAlign = 'right';
        g.fillStyle = '#13202a'; g.font = `700 16.5px ${FONT}`;
        const vTxt = val == null ? 'brak' : `${fmt(val, digits)} ${unit}`;
        g.fillText(vTxt, cx + cw - 20, ry + rowH / 2);
        ry += rowH;
      }
      g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    }

    drawBarChart(M, y, cardW, 'Obszar zasięgu [ha]', a => a.meta?.obszar_ha ?? null, maxArea, 'ha', 1);
    drawBarChart(M + cardW + gap, y, cardW, 'Długość dróg w zasięgu [km]', a => a.meta?.dlugosc_drog_km ?? null, maxRoad, 'km', 1);

    // Stopki i numeracja stron na wszystkich stronach
    const totalPages = canvases.length;
    canvases.forEach((c, i) => {
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#637481'; ctx.font = `17px ${FONT}`;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillText('Podkład: BDOT10k © GUGiK · EGiB (GUGiK) · Sieć tras: © OpenStreetMap (Overpass API) · Model orientacyjny.', M, PH - 36);
      ctx.textAlign = 'right';
      ctx.fillText(`Strona ${i + 1} / ${totalPages}`, PW - M, PH - 36);
    });

    // Złożenie wielostronicowego PDF
    const pages = [];
    for (const c of canvases) {
      const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), wPx: PW, hPx: PH, wPt: 842, hPt: 595 });
    }
    const pdf = pdfFromPages(pages);
    const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url; link.download = `porownanie_statystyk_${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showMapToast('Zapisano PDF z porównaniem statystyk', 'info', 2800);
  } catch (err) {
    console.error('Stats PDF:', err);
    showMapToast('Błąd zapisu tabeli PDF: ' + err.message, 'error', 3600);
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
document.getElementById('statsPdfBtn').addEventListener('click', exportStatsPdf);

// ---------- Inicjalizacja UI po wczytaniu wszystkich modułów ----------
updateUserHint();
renderActivePointCard();
refreshAnalysisList();
