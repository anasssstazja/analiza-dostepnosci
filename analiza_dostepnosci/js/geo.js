// ---------- Narzędzia matematyczne, przestrzenne i pomocnicze ----------
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function hav(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, h)));
}

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const fmt = (n, d = 0) => n.toLocaleString('pl-PL', { minimumFractionDigits: d, maximumFractionDigits: d });
const yieldFrame = () => new Promise(r => setTimeout(r, 0));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const r6 = n => Math.round(n * 1e6) / 1e6;
const roundCoords = c => typeof c[0] === 'number' ? [r6(c[0]), r6(c[1])] : c.map(roundCoords);
const toLngLat = p => [r6(p[1]), r6(p[0])];
const toLatLng = c => [c[1], c[0]];

// Rzut punktu [lat, lng] na odcinek [a, b]
function projectPointOnSegment(p, a, b) {
  const cosLat = Math.cos(p[0] * Math.PI / 180);
  const dx = (b[1] - a[1]) * cosLat, dy = b[0] - a[0];
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 1e-18) {
    t = ((p[1] - a[1]) * cosLat * dx + (p[0] - a[0]) * dy) / len2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const pt = lerp(a, b, t);
  return { t, pt, dist: hav(p, pt) };
}

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) {
    const a = this.a; a.push([k, v]); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}

class SpatialGrid {
  constructor(cellSize = 0.008) {
    this.cell = cellSize;
    this.buckets = new Map();
    this.items = [];
  }
  add(feature, box) {
    const item = { id: this.items.length, f: feature, b: box };
    this.items.push(item);
    const c = this.cell;
    const x0 = Math.floor(box[1] / c), x1 = Math.floor(box[3] / c);
    const y0 = Math.floor(box[0] / c), y1 = Math.floor(box[2] / c);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const k = x + ',' + y;
        let arr = this.buckets.get(k);
        if (!arr) { arr = []; this.buckets.set(k, arr); }
        arr.push(item);
      }
    }
  }
  query(s, w, n, e, limit = Infinity) {
    const c = this.cell;
    const x0 = Math.floor(w / c), x1 = Math.floor(e / c);
    const y0 = Math.floor(s / c), y1 = Math.floor(n / c);
    const seen = new Set();
    const out = [];
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const arr = this.buckets.get(x + ',' + y);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const it = arr[i];
          if (seen.has(it.id)) continue;
          if (it.b[2] >= s && it.b[0] <= n && it.b[3] >= w && it.b[1] <= e) {
            seen.add(it.id);
            out.push(it);
            if (out.length >= limit) return out;
          }
        }
      }
    }
    return out;
  }
}

function featureBox(g) {
  let a = 90, b = 180, c = -90, d = -180;
  const walk = x => {
    if (typeof x[0] === 'number') { if (x[1] < a) a = x[1]; if (x[1] > c) c = x[1]; if (x[0] < b) b = x[0]; if (x[0] > d) d = x[0]; }
    else for (let i = 0; i < x.length; i++) walk(x[i]);
  };
  walk(g.coordinates);
  return [a, b, c, d];
}

async function buildGridAsync(features, cellSize) {
  const grid = new SpatialGrid(cellSize);
  const CHUNK = 4000;
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    if (f && f.geometry) grid.add(f, featureBox(f.geometry));
    if ((i + 1) % CHUNK === 0) await yieldFrame();
  }
  return grid;
}

const norm = n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
const lastSeg = u => decodeURIComponent(new URL(u, location.href).pathname.split('/').filter(Boolean).pop() || '');

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => { el.remove(); reject(new Error(src)); };
    document.body.appendChild(el);
  });
}

let dirsPromise = null;
function discoverDirs() {
  if (dirsPromise) return dirsPromise;
  dirsPromise = (async () => {
    const seen = new Set(), found = [];
    async function walk(dirUrl, depth) {
      if (seen.has(dirUrl) || seen.size > 400) return;
      seen.add(dirUrl);
      let html;
      try { const r = await fetch(dirUrl); if (!r.ok) return; html = await r.text(); } catch (err) { return; }
      if (!/<a\s/i.test(html)) return;
      const here = new URL(dirUrl).pathname;
      for (const a of new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]')) {
        let u; try { u = new URL(a.getAttribute('href'), dirUrl); } catch (err) { continue; }
        if (u.origin !== location.origin || !u.pathname.endsWith('/') || u.pathname === here || !u.pathname.startsWith(here)) continue;
        const name = lastSeg(u.href);
        if (name.startsWith('.') || name === 'node_modules') continue;
        found.push(u.href);
        if (depth < 3) await walk(u.href, depth + 1);
      }
    }
    for (const up of ['./', '../', '../../', '../../../']) await walk(new URL(up, location.href).href, 0);
    return [...new Set(found)];
  })();
  return dirsPromise;
}
