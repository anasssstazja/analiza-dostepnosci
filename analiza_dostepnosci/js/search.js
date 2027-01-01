// ---------- Wyszukiwanie adresów i działek (GUGiK: UUG i ULDK) ----------
const poznanBounds = L.latLngBounds(POZNAN_VIEW_BOUNDS);
const searchLayer = L.layerGroup().addTo(map);
const searchForm = document.getElementById('searchForm');
const searchMode = document.getElementById('searchMode');
const searchInput = document.getElementById('searchInput');
const searchMsg = document.getElementById('searchMsg');
const searchResults = document.getElementById('searchResults');

function showSearchMsg(text, isError) { searchMsg.textContent = text; searchMsg.className = isError ? 'error' : ''; }

function pl92ToLatLng(a, b, order) {
  const [x, y] = order === 'EN' ? [a, b] : [b, a];
  const [lng, lat] = proj4('EPSG:2180', 'EPSG:4326', [x, y]);
  return poznanBounds.contains([lat, lng]) ? [lat, lng] : null;
}
function detectOrder(a, b) { return ['EN', 'NE'].find(o => pl92ToLatLng(a, b, o)) || null; }

async function getText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Usługa GUGiK odpowiedziała kodem ' + res.status);
  return res.text();
}

function addressVariants(text) {
  const core = text.replace(/pozna[ńn]/ig, ' ').replace(/^\s*[,\s]*(ul\.?|ulica)\s+/i, '')
    .replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/(\d+)\s+([A-Za-z])$/, '$1$2');
  return [`Poznań, ${core}`, `${core}, Poznań`, `Poznań ${core}`, `Poznań, ul. ${core}`];
}
function uugPosition(r) {
  let nums = null;
  for (const v of Object.values(r)) {
    const m = typeof v === 'string' && /POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)/i.exec(v);
    if (m) { nums = [+m[1], +m[2]]; break; }
  }
  if (!nums && r.x != null && r.y != null) nums = [+r.x, +r.y];
  if (!nums) return null;
  const order = detectOrder(nums[0], nums[1]);
  if (order) return pl92ToLatLng(nums[0], nums[1], order);
  return poznanBounds.contains([nums[1], nums[0]]) ? [nums[1], nums[0]] : null;
}
async function geocodeAddress(text) {
  let rawSeen = 0;
  for (const q of addressVariants(text)) {
    const data = JSON.parse(await getText('https://services.gugik.gov.pl/uug/?request=GetAddress&address=' + encodeURIComponent(q)));
    const items = Object.values(data.results || {});
    rawSeen += items.length;
    const out = [];
    for (const r of items) {
      const pos = uugPosition(r);
      if (!pos) continue;
      const label = [[r.street, r.number].filter(Boolean).join(' '), r.city].filter(Boolean).join(', ') || text;
      out.push({ label, pos });
    }
    if (out.length) return out;
  }
  if (rawSeen) throw new Error('Usługa zwróciła wyniki, ale żaden nie leży w Poznaniu albo nie ma czytelnych współrzędnych.');
  return [];
}

async function reverseAddress(lat, lng) {
  const url = 'https://services.gugik.gov.pl/uug/?request=GetAddressReverse&location='
    + encodeURIComponent(`POINT(${lng} ${lat})`) + '&srid=4326';
  const data = JSON.parse(await getText(url));
  let best = null, bestD = 150;
  for (const r of Object.values(data.results || {})) {
    const pos = uugPosition(r);
    if (!pos) continue;
    const d = hav([lat, lng], pos);
    if (d < bestD) { bestD = d; best = r; }
  }
  return best ? `${best.street || best.city || ''} ${best.number || ''}`.trim() : '';
}
async function lookupPointAddress(point) {
  try {
    if (typeof proj4 === 'undefined') return;
    const label = await reverseAddress(point.lat, point.lng);
    if (label && startPoints.includes(point) && !point.note) {
      point.note = label;
      renderActivePointCard();
      refreshAnalysisList();
    }
  } catch (err) {}
}

async function uldk(params) {
  const text = await getText('https://uldk.gugik.gov.pl/?' + params + '&result=geom_wkt,id,parcel,region');
  const lines = text.trim().split(/\r?\n/);
  if (lines[0].trim() !== '0') return [];
  return lines.slice(1).filter(Boolean).map(l => {
    const [geom, id = '', parcel = '', region = ''] = l.split('|');
    return { geom, id, label: `${region} ${parcel}`.trim() || id, hasAttrs: Boolean(id || parcel || region) };
  }).filter(p => /^3064/.test(p.id) || !p.id);
}
async function parcelAt(lat, lng) {
  const local = localParcelAt(lat, lng);
  if (local && local.hasAttrs) return local;
  const [e, n] = proj4('EPSG:4326', 'EPSG:2180', [lng, lat]);
  for (const xy of [`${n},${e}`, `${e},${n}`]) {
    try {
      const r = await uldk('request=GetParcelByXY&xy=' + xy);
      if (r.length) return local ? { ...r[0], geometry: local.geometry } : r[0];
    } catch (err) {}
  }
  return local || null;
}

function wktToGeoJson(wkt) {
  if (!wkt) return null;
  const body = wkt.replace(/^SRID=\d+;/i, '').trim();
  const isMulti = /^MULTIPOLYGON/i.test(body);
  const parseRingText = txt => txt.split(',').map(p => p.trim().split(/\s+/).map(Number)).filter(p => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const rawPolys = isMulti
    ? body.replace(/^MULTIPOLYGON\s*(?:Z\s*)?\(\s*/i, '').replace(/\s*\)$/, '').split(/\)\s*\)\s*,\s*\(\s*\(/).map(chunk =>
        [...chunk.matchAll(/([^()]+)/g)].map(m => m[1].trim()).filter(s => /\d/.test(s)).map(parseRingText).filter(r => r.length >= 3)
      ).filter(p => p.length)
    : [[...body.matchAll(/\(([^()]+)\)/g)].map(m => parseRingText(m[1])).filter(r => r.length >= 3)].filter(p => p.length);
  if (!rawPolys.length || !rawPolys[0].length || !rawPolys[0][0].length) return null;
  const sample = rawPolys[0][0][0];
  const order = detectOrder(sample[0], sample[1]);
  if (!order) return null;
  const convRing = ring => ring.map(([a, b]) => {
    const ll = pl92ToLatLng(a, b, order);
    return ll ? [ll[1], ll[0]] : null;
  }).filter(Boolean);
  const polys = rawPolys.map(rings => rings.map(convRing).filter(r => r.length >= 3)).filter(p => p.length);
  if (!polys.length) return null;
  return isMulti ? { type: 'MultiPolygon', coordinates: polys } : { type: 'Polygon', coordinates: polys[0] };
}

function showParcel(parcel, title) {
  searchLayer.clearLayers();
  if (!parcel) return null;
  const geom = parcel.geometry || wktToGeoJson(parcel.geom);
  if (!geom) return null;
  const poly = L.geoJSON(geom, { style: { color: '#d9541e', weight: 2.5, fillColor: '#d9541e', fillOpacity: 0.14 } }).addTo(searchLayer);
  poly.bindTooltip(`${title ? title + ' · ' : ''}działka ${parcel.label}`, { sticky: true });
  return poly;
}

function addResultButton(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = label; b.addEventListener('click', onClick);
  searchResults.appendChild(b);
}
async function pickAddress(f) {
  searchResults.innerHTML = '';
  showSearchMsg('Szukanie działki dla: ' + f.label + '…');
  const parcel = await parcelAt(f.pos[0], f.pos[1]);
  const poly = showParcel(parcel, f.label);
  if (poly) map.fitBounds(poly.getBounds().pad(1.5), { maxZoom: 18 });
  else map.setView(f.pos, 17);
  createStartPoint(L.latLng(f.pos), f.label.replace(/,\s*Poznań$/i, ''));
  switchTab('analiza');
  showSearchMsg(parcel && poly ? `${f.label} · działka ${parcel.label}` : `${f.label} · dodano punkt startowy`);
}
function pickParcel(p) {
  searchResults.innerHTML = '';
  const poly = showParcel(p, '');
  if (!poly) return showSearchMsg('Znaleziono działkę, ale nie udało się narysować jej obrysu.', true);
  map.fitBounds(poly.getBounds().pad(1.5), { maxZoom: 18 });
  createStartPoint(poly.getBounds().getCenter(), 'działka ' + p.label);
  switchTab('analiza');
  showSearchMsg(`Działka ${p.label} · dodano punkt w środku`);
}

searchMode.addEventListener('change', () => {
  searchInput.placeholder = searchMode.value === 'address'
    ? 'Szukaj w Poznaniu, np. Święty Marcin 80'
    : 'np. Wilda 12/3 lub pełny identyfikator';
});
searchForm.addEventListener('submit', async e => {
  e.preventDefault();
  const text = searchInput.value.trim();
  if (!text) return;
  if (typeof proj4 === 'undefined') return showSearchMsg('Nie wczytano biblioteki proj4 (sprawdź internet).', true);
  searchResults.innerHTML = '';
  showSearchMsg('Szukanie…');
  try {
    if (searchMode.value === 'address') {
      const found = await geocodeAddress(text);
      if (!found.length) return showSearchMsg('Nie znaleziono adresu w Poznaniu. Wpisz ulicę z numerem, np. Święty Marcin 80.', true);
      if (found.length === 1) return await pickAddress(found[0]);
      showSearchMsg('Wybierz właściwy adres:');
      found.slice(0, 8).forEach(f => addResultButton(f.label, () => pickAddress(f)));
    } else {
      const byId = /^\d{6}_\d\.\d{4}\./.test(text);
      let parcels = localParcelSearch(text) || [];
      if (!parcels.length) parcels = await uldk('request=' + (byId ? 'GetParcelById' : 'GetParcelByIdOrNr') + '&id=' + encodeURIComponent(text));
      if (!parcels.length) return showSearchMsg('Nie znaleziono działki w Poznaniu. Wpisz obręb i numer (np. Wilda 12/3).', true);
      if (parcels.length === 1) return pickParcel(parcels[0]);
      showSearchMsg('Wybierz właściwą działkę:');
      parcels.slice(0, 8).forEach(p => addResultButton(p.label + ' (' + p.id + ')', () => pickParcel(p)));
    }
  } catch (err) {
    showSearchMsg(err instanceof TypeError
      ? 'Brak połączenia z usługami GUGiK (sprawdź internet).'
      : err.message, true);
  }
});
