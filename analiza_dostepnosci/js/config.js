// ---------- Ustawienia aplikacji i stan globalny ----------
const USERS = {
  child:   { kmh: 3.5, name: 'Dziecko', mode: 'foot', stepsFactor: 1.3 },
  adult:   { kmh: 5,   name: 'Dorosły', mode: 'foot', stepsFactor: 1.2 },
  senior:  { kmh: 3,   name: 'Senior', mode: 'foot', stepsFactor: 2.5 },
  blind:   { kmh: 2.5, name: 'Osoba niewidoma', mode: 'foot', stepsFactor: 2.5 },
  cyclist: { kmh: 15,  name: 'Rowerzysta', mode: 'bicycle', stepsFactor: 1 }
};

const START_VIEW = [52.4064, 16.9252];
const START_ZOOM = 12;
const POZNAN_VIEW_BOUNDS = [[52.25, 16.68], [52.62, 17.18]];
const BDOT_BOUNDS = [[52.292, 16.732], [52.509, 17.072]];
const POZNAN_OSM_AREA_ID = 3600165941; // relacja administracyjna Poznania 165941 + 3600000000

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];

// Definicje układów współrzędnych dla Polski (PL-1992 i PL-2000 strefa 6)
if (typeof proj4 !== 'undefined') {
  proj4.defs('EPSG:2180', '+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 +units=m +no_defs');
  proj4.defs('EPSG:2177', '+proj=tmerc +lat_0=0 +lon_0=18 +k=0.999923 +x_0=6500000 +y_0=0 +ellps=GRS80 +units=m +no_defs');
}

// Wspólny stan aplikacji
const analyses = [];
let selectedAnalysisId = null;
const startPoints = [];
let activePoint = null;
let runId = 0;
let analysisCounter = 0;
let pointCounter = 0;
let activeRunAbort = null;
const roadCaches = [];
let roadCacheDbPromise = null;
let bdotHasError = false;
let egibHasError = false;
