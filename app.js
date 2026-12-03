/* SeeDrops — lluvia multimodelo. Sin dependencias. */
{
'use strict';

/* ---------- configuración ---------- */
const APP = 'SeeDrops';
const OM_MODELS = [
  {id:'gfs_seamless',         name:'GFS',    color:'#5ab0ff'},
  {id:'icon_seamless',        name:'ICON',   color:'#ff7a59'},
  {id:'ecmwf_ifs025',         name:'ECMWF',  color:'#7bd88f'},
  {id:'gem_seamless',         name:'GEM',    color:'#c792ea'},
  {id:'meteofrance_seamless', name:'ARPEGE', color:'#ffd166'},
  {id:'ukmo_seamless',        name:'UKMO',   color:'#ef6f9a'},
  {id:'jma_seamless',         name:'JMA',    color:'#2ad4b4'},
];
const WG_COLORS = ['#5ab0ff','#ff7a59','#7bd88f','#c792ea','#ffd166','#ef6f9a','#2ad4b4','#9aa7ff'];
const LOC_COLORS = ['#5cc8ff','#ff9a52','#b99bff','#7be495'];
const MAX_LOCS = 4;
const DOW = ['dom','lun','mar','mié','jue','vie','sáb'];
const MON = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const DEFAULT_LOCS = [
  {name:'Río Cuarto', sub:'Argentina', lat:-33.1332, lon:-64.3514, spot:'179452'},
  {name:'Embalse Río Tercero', sub:'Argentina', lat:-32.1991, lon:-64.4884, spot:'181974'},
];
const defaultLocs = () => DEFAULT_LOCS.map(l => ({...l}));
const HALO = '#0f1c36';

/* ---------- estado ---------- */
const S = {
  locs: [], off: new Set(), view:'hour', cum:false, range:null, // range = [i0,i1] índices de día
  om:true, wg:true, // ambas fuentes; WG solo suma si el lugar tiene spot
  proxy:'', fdays:10, showAvg:true,
};
const DATA = new Map(); // key -> {times, models:[{id,name,color,precip,wind}], now, fetched}
let dayList = [];       // [{key,date(ms)}] union de días de todos los lugares
let pickStart = null;
let loading = false;

const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (v, d=1) => v == null || isNaN(v) ? '–' : (Math.round(v*10**d)/10**d).toLocaleString('es-AR',{maximumFractionDigits:d});
const store = {get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch{return d}}, set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
// preferencias: claves nuevas "sd:", con lectura de las viejas "garua:" para no perder lo guardado
const pref = {get(k,d){ const v = store.get('sd:'+k, undefined); return v !== undefined ? v : store.get('garua:'+k, d); }, set(k,v){ store.set('sd:'+k, v); }};
const normTxt = s => String(s||'').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').trim();
function distKm(a, b){
  if (![a?.lat,a?.lon,b?.lat,b?.lon].every(isFinite)) return Infinity;
  const R=6371, to=x=>x*Math.PI/180;
  const dLat=to(b.lat-a.lat), dLon=to(b.lon-a.lon);
  const x = Math.sin(dLat/2)**2 + Math.cos(to(a.lat))*Math.cos(to(b.lat))*Math.sin(dLon/2)**2;
  return 2*R*Math.asin(Math.min(1, Math.sqrt(x)));
}

/* tiempos "naive" locales: los guardo como ms UTC y leo con getUTC* */
const parseLocal = s => { const [d,t='00:00'] = s.split('T'); const [y,m,dd] = d.split('-').map(Number); const [h,mi] = t.split(':').map(Number); return Date.UTC(y,m-1,dd,h,mi); };
const dayKey = ms => new Date(ms).toISOString().slice(0,10);
const dLabel = ms => { const d = new Date(ms); return `${DOW[d.getUTCDay()]} ${d.getUTCDate()}`; };
const hLabel = ms => { const d = new Date(ms); return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2,'0')}h`; };
const locKey = l => {
  const geo = (isFinite(l.lat) && isFinite(l.lon)) ? `${(+l.lat).toFixed(3)},${(+l.lon).toFixed(3)}` : 'nogeo';
  const spot = l.spot && /^\d+$/.test(String(l.spot)) ? l.spot : '-';
  return `mix:${geo}:${spot}:${S.fdays}`;
};
const locColor = i => S.locs.length > 1 ? LOC_COLORS[i] : 'var(--rain)';

function toast(msg){ const t=$('toast'); t.textContent=msg; t.classList.add('on'); clearTimeout(toast.t); toast.t=setTimeout(()=>t.classList.remove('on'),2600); }

/* ---------- clima: códigos WMO, íconos y cielo ---------- */
const WMO = {0:'Despejado',1:'Mayormente despejado',2:'Parcialmente nublado',3:'Nublado',45:'Niebla',48:'Niebla con escarcha',
  51:'Llovizna débil',53:'Llovizna',55:'Llovizna intensa',56:'Llovizna helada',57:'Llovizna helada',
  61:'Lluvia débil',63:'Lluvia',65:'Lluvia fuerte',66:'Lluvia helada',67:'Lluvia helada fuerte',
  71:'Nevada débil',73:'Nevada',75:'Nevada fuerte',77:'Granos de nieve',80:'Chaparrones débiles',81:'Chaparrones',82:'Chaparrones fuertes',
  85:'Chaparrones de nieve',86:'Chaparrones de nieve',95:'Tormenta',96:'Tormenta con granizo',99:'Tormenta con granizo'};
function wxKind(c){
  if (c == null) return 'cloudy';
  if (c <= 1) return 'clear'; if (c === 2) return 'partly'; if (c === 3) return 'cloudy';
  if (c === 45 || c === 48) return 'fog'; if (c >= 51 && c <= 57) return 'drizzle';
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return 'rain';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  if (c >= 95) return 'storm'; return 'cloudy';
}
const CLOUD = (dx=0, dy=0, fill='#e9f0fb') => `<path transform="translate(${dx} ${dy})" d="M6.5 17.5h11a4 4 0 0 0 .4-7.98 5.5 5.5 0 0 0-10.6-1.4A4.5 4.5 0 0 0 6.5 17.5z" fill="${fill}"/>`;
const SUN = (cx=12, cy=12, r=4.6) => { let s = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#ffc83d"/>`;
  for (let k=0;k<8;k++){ const a = k*Math.PI/4, r1 = r+2, r2 = r+4.2; s += `<line x1="${(cx+Math.cos(a)*r1).toFixed(2)}" y1="${(cy+Math.sin(a)*r1).toFixed(2)}" x2="${(cx+Math.cos(a)*r2).toFixed(2)}" y2="${(cy+Math.sin(a)*r2).toFixed(2)}" stroke="#ffc83d" stroke-width="1.8" stroke-linecap="round"/>`; }
  return s; };
const MOON = (dx=0, dy=0, sc=1) => `<path transform="translate(${dx} ${dy}) scale(${sc})" d="M15.5 3.5a8.5 8.5 0 1 0 5 15.4A7 7 0 0 1 15.5 3.5z" fill="#e3e9f7"/>`;
function wxIcon(code, isDay=true, cls='wx'){
  const k = wxKind(code); let b = '';
  const drops = (n, col='#5cc8ff') => [7.5,11.5,15.5].slice(0,n).map((x,i)=>`<line x1="${x}" y1="${19+(i%2)}" x2="${x-1.2}" y2="${22+(i%2)}" stroke="${col}" stroke-width="1.9" stroke-linecap="round"/>`).join('');
  if (k === 'clear') b = isDay ? SUN() : MOON(1, 1, .9);
  else if (k === 'partly') b = (isDay ? SUN(8.5, 8, 3.6) : MOON(-1.5, -1.5, .62)) + CLOUD(1.5, 2.5);
  else if (k === 'cloudy') b = CLOUD(-2.2, -1.5, '#9fb0c8') + CLOUD(1.2, 1.5);
  else if (k === 'fog') b = CLOUD(0, -3) + [17.5,20.5].map((y,i)=>`<line x1="${4+i*2}" y1="${y}" x2="${20-i*2}" y2="${y}" stroke="#c6d2e3" stroke-width="1.8" stroke-linecap="round"/>`).join('');
  else if (k === 'drizzle') b = CLOUD(0, -3.5) + drops(2, '#8fd8ff');
  else if (k === 'rain') b = CLOUD(0, -3.5, '#d4deec') + drops(3);
  else if (k === 'snow') b = CLOUD(0, -3.5) + [7.5,12,16.5].map((x,i)=>`<circle cx="${x}" cy="${19.5+(i%2)*1.5}" r="1.3" fill="#fff"/>`).join('');
  else if (k === 'storm') b = CLOUD(0, -3.5, '#aab6cc') + `<path d="M12.5 15l-3 4.5h3l-1.5 4 4.5-6h-3l1.5-2.5z" fill="#ffc83d"/>`;
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${b}</svg>`;
}
const SKY = {
  'clear-1':['#2f7be0','#0d3a85'],'clear-0':['#1b2a55','#060c1d'],
  'partly-1':['#3b77c4','#123a73'],'partly-0':['#24335c','#080f22'],
  'cloudy-1':['#5d6e86','#28364b'],'cloudy-0':['#2c3547','#0c111b'],
  'fog-1':['#6e7a89','#323b48'],'fog-0':['#2c323b','#0f1318'],
  'drizzle-1':['#4b6585','#1d2d44'],'drizzle-0':['#223249','#0a111d'],
  'rain-1':['#3f5878','#17253a'],'rain-0':['#1d2b40','#080e18'],
  'snow-1':['#7189a8','#33465f'],'snow-0':['#2d3a4f','#0e1420'],
  'storm-1':['#3a3c5c','#141626'],'storm-0':['#26263d','#09090f'],
};
function setSky(code, isDay){
  const c = SKY[`${wxKind(code)}-${isDay ? 1 : 0}`] || ['#1d3b6e','#0b1a3a'];
  const r = document.documentElement.style;
  r.setProperty('--sky1', c[0]); r.setProperty('--sky0', c[1]);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', c[1]);
}
const CARD = ['N','NE','E','SE','S','SO','O','NO'];
const cardinal = deg => deg == null ? '' : CARD[Math.round(((deg % 360) + 360) % 360 / 45) % 8];

/* ---------- URL compartible ---------- */
function writeHash(){
  const p = new URLSearchParams();
  p.set('l', S.locs.map(l => {
    if (isFinite(l.lat) && isFinite(l.lon)) {
      const base = `${l.name}~${(+l.lat).toFixed(4)}~${(+l.lon).toFixed(4)}`;
      return l.spot ? `${base}~${l.spot}` : base;
    }
    return `${l.name}~${l.spot}`; // solo spot (se completa lat/lon al cargar)
  }).join('|'));
  if (!S.om) p.set('o', '0');
  if (!S.wg) p.set('w', '0');
  if (S.off.size) p.set('x', [...S.off].join(','));
  if (S.view !== 'hour') p.set('v', S.view);
  if (S.cum) p.set('c', '1');
  if (S.range && dayList.length) p.set('d', `${dayList[S.range[0]].key}_${dayList[S.range[1]].key}`);
  if (S.fdays !== 10) p.set('n', S.fdays);
  history.replaceState(null, '', '#' + p.toString());
}
function readHash(){
  const h = location.hash.slice(1); if (!h.includes('=')) return false;
  const p = new URLSearchParams(h);
  // compat: s=wg|om viejo → flags o/w
  if (p.has('o') || p.has('w') || p.get('s')) {
    if (p.get('s') === 'wg') { S.om = p.get('o') !== '0'; S.wg = true; }
    else if (p.get('s') === 'om') { S.om = true; S.wg = p.get('w') !== '0'; }
    else { S.om = p.get('o') !== '0'; S.wg = p.get('w') !== '0'; }
  }
  if (!S.om && !S.wg) { S.om = true; S.wg = true; }
  S.locs = (p.get('l')||'').split('|').filter(Boolean).slice(0,MAX_LOCS).map(s => {
    const a = s.split('~');
    // Name~spot  |  Name~lat~lon  |  Name~lat~lon~spot
    if (a.length === 2 && /^\d+$/.test(a[1])) return {name:a[0], spot:a[1]};
    if (a.length >= 3) return {name:a[0], lat:+a[1], lon:+a[2], spot: a[3] && /^\d+$/.test(a[3]) ? a[3] : undefined};
    return null;
  }).filter(l => l && ((isFinite(l.lat) && isFinite(l.lon)) || /^\d+$/.test(String(l.spot||''))));
  S.off = new Set((p.get('x')||'').split(',').filter(Boolean));
  S.view = p.get('v') === 'day' ? 'day' : 'hour';
  S.cum = p.get('c') === '1';
  S.fdays = [7,10,14,16].includes(+p.get('n')) ? +p.get('n') : 10;
  S.pendingRange = p.get('d');
  return S.locs.length > 0;
}

/* ---------- datos: Open-Meteo ---------- */
async function fetchOM(l){
  const u = new URL('https://api.open-meteo.com/v1/forecast');
  u.search = new URLSearchParams({latitude:l.lat, longitude:l.lon, hourly:'precipitation,wind_speed_10m,wind_gusts_10m',
    models: OM_MODELS.map(m=>m.id).join(','), wind_speed_unit:'kn', timezone:'auto', forecast_days:S.fdays}).toString();
  const r = await fetch(u); if (!r.ok) throw new Error(`Open-Meteo respondió ${r.status}`);
  const j = await r.json(); const H = j.hourly;
  const times = H.time.map(parseLocal);
  const models = OM_MODELS.map(m => ({id:'om:'+m.id, name:m.name+' · OM', color:m.color, src:'om',
    precip: H[`precipitation_${m.id}`] || [], wind: H[`wind_speed_10m_${m.id}`] || [], gust: H[`wind_gusts_10m_${m.id}`] || []}))
    .filter(m => m.precip.some(v => v != null));
  return {times, models, tz:j.timezone_abbreviation || j.timezone};
}
/* condiciones actuales + resumen diario (temperatura, ícono, prob. de lluvia) — modelo "best match" */
async function fetchNow(l){
  const u = new URL('https://api.open-meteo.com/v1/forecast');
  u.search = new URLSearchParams({latitude:l.lat, longitude:l.lon,
    current:'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day',
    daily:'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    wind_speed_unit:'kn', timezone:'auto', forecast_days:S.fdays}).toString();
  const r = await fetch(u); if (!r.ok) throw new Error(`Open-Meteo respondió ${r.status}`);
  const j = await r.json(); if (!j.current) throw new Error('sin datos actuales');
  const D = j.daily || {}, daily = {};
  (D.time || []).forEach((k,i) => { daily[k] = {code:D.weather_code?.[i], tmax:D.temperature_2m_max?.[i], tmin:D.temperature_2m_min?.[i], pp:D.precipitation_probability_max?.[i]}; });
  return {cur:j.current, daily};
}

/* ---------- datos: Windguru vía proxy ---------- */
const DEFAULT_PROXY = '/wg-proxy'; // solo lo sirve python serve.py
function onLocalHost(){
  const h = location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '';
}
function proxyBase(){
  const raw = (S.proxy || '').trim();
  if (/^https?:\/\//i.test(raw)) {
    try { return new URL(raw).href.replace(/\/$/,''); } catch {}
  }
  if (raw.startsWith('/') && onLocalHost()) return raw.replace(/\/$/,'');
  // En GitHub Pages /wg-proxy no existe: no lo pedimos.
  return onLocalHost() && !/^\d+$/.test(raw) ? DEFAULT_PROXY : '';
}
let wgBundleP;
function wgBundle(){
  if (!wgBundleP) {
    const src = document.querySelector('script[src*="app.js"]')?.src || location.href;
    wgBundleP = fetch(new URL('data/windguru.json', src)).then(r => r.ok ? r.json() : null).catch(() => null);
  }
  return wgBundleP;
}
async function wgFromBundle(q){
  const b = await wgBundle();
  if (!b) return null;
  if (q.q === 'search_spots') {
    const n = normTxt(q.search || '');
    const spots = (b.search || []).filter(s => {
      const sn = normTxt(s.spotname);
      return !n || sn.includes(n) || n.includes(sn);
    });
    // El archivo publicado no es el buscador de Windguru: solo confirma estos spots.
    return {spots, partial: true};
  }
  const spot = b.spots?.[String(q.id_spot)];
  if (!spot) return null;
  if (q.q === 'forecast_spot') return spot.info;
  if (q.q === 'forecast') return spot.models?.[String(q.id_model)] || null;
  return null;
}
async function wgGet(q){
  const primary = proxyBase();
  let last = onLocalHost()
    ? 'Sin proxy de Windguru. Corré python serve.py'
    : 'Este spot no está en el pronóstico publicado de Windguru';
  if (primary) {
    const bases = primary === DEFAULT_PROXY ? [DEFAULT_PROXY] : (onLocalHost() ? [primary, DEFAULT_PROXY] : [primary]);
    for (const base of bases) {
      try {
        const r = await fetch(base.replace(/\/?$/, '/') + '?' + new URLSearchParams(q));
        if (!r.ok) {
          last = r.status === 404
            ? (onLocalHost() ? 'proxy 404. Corré python serve.py y abrí http://localhost:8000/' : 'esa URL de proxy no existe')
            : `el proxy respondió ${r.status}`;
          continue;
        }
        const j = await r.json();
        if (base !== primary) { S.proxy = ''; pref.set('proxy',''); const inp=$('proxy'); if (inp) inp.value=''; }
        return j;
      } catch (e) { last = e.message || String(e); }
    }
  }
  const bundled = await wgFromBundle(q);
  if (bundled) return bundled;
  throw new Error(last);
}
function wgSpotName(info, tab){
  const raw = info?.spotname || tab?.spotname || '';
  if (raw) return String(raw).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
  const h = tab?.header || '';
  const m = h.match(/spot-name[^>]*>([\s\S]*?)<\/div>/i);
  if (m) return m[1].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
  return '';
}
function wgModelIds(tabs, spot){
  const mine = (tabs || []).filter(t => String(t.id_spot) === String(spot));
  const pool = mine.length ? mine : (tabs || []);
  // el tab blend (id_model 100) trae la lista completa en id_model_arr
  const blend = pool.find(t => +t.id_model === 100 && t.id_model_arr?.length) || pool.find(t => t.id_model_arr?.length) || pool[0];
  const ids = [];
  for (const m of (blend?.id_model_arr || [])) {
    const id = +m.id_model;
    if (id && id !== 100 && !ids.includes(id)) ids.push(id);
  }
  if (!ids.length) {
    for (const t of pool) {
      const id = +t.id_model;
      if (id && id !== 100 && !ids.includes(id)) ids.push(id);
    }
  }
  return ids.length ? ids : [3, 45]; // GFS 13 km e ICON 13 km
}
async function wgUtcOffsetMs(lat, lon){
  if (!isFinite(lat) || !isFinite(lon)) return -3 * 3600e3; // Argentina por defecto
  try {
    const u = new URL('https://api.open-meteo.com/v1/forecast');
    u.search = new URLSearchParams({latitude:lat, longitude:lon, current:'temperature_2m', timezone:'auto', forecast_days:1});
    const j = await (await fetch(u)).json();
    if (typeof j.utc_offset_seconds === 'number') return j.utc_offset_seconds * 1000;
  } catch {}
  return -3 * 3600e3;
}
async function fetchWG(l){
  if (!l?.spot || !/^\d+$/.test(String(l.spot))) throw new Error('Falta el id de spot de Windguru (el número de la URL).');
  const info = await wgGet({q:'forecast_spot', id_spot:l.spot}).catch(e => { throw new Error(e.message || 'No pude hablar con el proxy'); });
  const tabs = info?.tabs || info?.fcst_tabs || [];
  const tab = tabs.find(t => String(t.id_spot) === String(l.spot)) || tabs[0];
  const ids = wgModelIds(tabs, l.spot);
  const name = wgSpotName(info, tab);
  if (name && (!l.name || /^Spot\s+\d+$/i.test(l.name) || /^\d+$/.test(l.name))) l.name = name;
  const lat = +((tab?.lat ?? info?.lat)), lon = +((tab?.lon ?? info?.lon));
  if (isFinite(lat)) l.lat = lat; if (isFinite(lon)) l.lon = lon;
  const opt = tab?.options || {};
  const limits = [+(opt.limit1)||11, +(opt.limit2)||16, +(opt.limit3)||22];
  const off = await wgUtcOffsetMs(lat, lon);
  const runs = await Promise.all(ids.slice(0,8).map(id =>
    wgGet({q:'forecast', id_spot:l.spot, id_model:id}).then(j=>({id,j})).catch(()=>null)));
  const per = []; let t0 = Infinity, t1 = -Infinity;
  for (const run of runs.filter(Boolean)) {
    const f = run.j.fcst || run.j; if (!f?.hours) continue;
    const base = (f.initstamp || run.j.wgmodel?.initstamp || 0) * 1000 + off;
    const pts = new Map();
    const hrs = f.hours, ap1 = f.APCP1, ap = f.APCP;
    for (let i=0;i<hrs.length;i++){
      const t = base + hrs[i]*3600e3, step = i ? hrs[i]-hrs[i-1] : 1;
      const w = f.WINDSPD?.[i] ?? null, g = f.GUST?.[i] ?? null;
      let p = ap1?.[i] ?? null;
      if (p == null && ap?.[i] != null) p = ap[i] / Math.max(step,1);
      for (let k=0;k<Math.max(step,1);k++){ const tt = t - k*3600e3; if (!pts.has(tt)) pts.set(tt,{p,w,g}); }
      t0 = Math.min(t0, t - (Math.max(step,1)-1)*3600e3); t1 = Math.max(t1, t);
    }
    const nameM = (f.model_name || run.j.wgmodel?.model_name || `WG ${run.id}`).replace(/<[^>]*>/g,'').trim();
    per.push({id:'wg:'+run.id, name:nameM+' · WG', color:WG_COLORS[per.length % WG_COLORS.length], src:'wg', pts});
  }
  if (!per.length) throw new Error('Windguru no devolvió datos para ese spot.');
  const times = []; for (let t=t0;t<=t1;t+=3600e3) times.push(t);
  const models = per.map(m => ({id:m.id, name:m.name, color:m.color, src:m.src,
    precip: times.map(t => m.pts.get(t)?.p ?? null), wind: times.map(t => m.pts.get(t)?.w ?? null), gust: times.map(t => m.pts.get(t)?.g ?? null)}));
  return {times, models, tz:'local', limits, lat:l.lat, lon:l.lon};
}

function mergeForecasts(parts){
  const ok = parts.filter(Boolean);
  if (!ok.length) throw new Error('Sin datos de ninguna fuente');
  const tset = new Set(); for (const p of ok) for (const t of p.times) tset.add(t);
  const times = [...tset].sort((a,b)=>a-b);
  const models = [];
  for (const p of ok) {
    for (const m of p.models) {
      const map = new Map(p.times.map((t,i) => [t, {p:m.precip[i], w:m.wind[i], g:m.gust?.[i]}]));
      models.push({id:m.id, name:m.name, color:m.color, src:m.src,
        precip: times.map(t => map.has(t) ? map.get(t).p : null),
        wind: times.map(t => map.has(t) ? map.get(t).w : null),
        gust: times.map(t => map.has(t) ? map.get(t).g : null)});
    }
  }
  return {times, models, tz: ok.find(p=>p.tz && p.tz!=='local')?.tz || ok[0].tz, limits: ok.find(p=>p.limits)?.limits};
}

const CTRY_ALIAS = {
  argentina:'ar', spain:'es', espana:'es', mexico:'mx', colombia:'co', chile:'cl',
  brasil:'br', brazil:'br', uruguay:'uy', paraguay:'py', peru:'pe', bolivia:'bo',
  france:'fr', francia:'fr', italy:'it', italia:'it', portugal:'pt',
  germany:'de', alemania:'de', 'united states':'us', 'estados unidos':'us', usa:'us',
  'united kingdom':'gb', 'reino unido':'gb',
};
function sameCountry(a, b){
  if (!a || !b) return false;
  const x = CTRY_ALIAS[normTxt(a)] || normTxt(a);
  const y = CTRY_ALIAS[normTxt(b)] || normTxt(b);
  return x === y;
}
function bestWgSpot(spots, name, country){
  const n = normTxt(name), ctry = normTxt(country);
  let best = null, bestScore = 0;
  for (const s of spots || []) {
    if (!s?.spotname || !s.id_spot) continue;
    const sn = normTxt(s.spotname);
    if (ctry && s.country && !sameCountry(country, s.country)) continue;
    let score = 0;
    if (sn === n) score = 100;
    else if (n.length >= 3 && sn.startsWith(n)) score = 70;
    else continue;
    if (ctry && sameCountry(country, s.country)) score += 20;
    score -= Math.min(sn.length, 80) / 1000;
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return bestScore >= 55 ? best : null;
}
async function findWgSpot(name, country){
  try {
    const j = await wgGet({q:'search_spots', search:name});
    const hit = bestWgSpot(j.spots, name, country);
    return hit ? String(hit.id_spot) : null;
  } catch { return null; }
}

async function fetchLoc(l){
  const wantOm = isFinite(l.lat) && isFinite(l.lon);
  const wantWg = l.spot && /^\d+$/.test(String(l.spot));
  if (!wantOm && !wantWg) throw new Error('Faltan coordenadas o un spot de Windguru');
  const notes = [];
  const tasks = [];
  const here = {lat:l.lat, lon:l.lon};
  const nowP = wantOm ? fetchNow({...l, lat:here.lat, lon:here.lon}).catch(() => null) : null;
  if (wantOm) tasks.push(fetchOM({...l, lat:here.lat, lon:here.lon}).then(d => ({ok:d})).catch(e => ({err:'Open-Meteo: '+e.message})));
  if (wantWg) tasks.push(fetchWG(l).then(d => {
    if ([here.lat, here.lon, d.lat, d.lon].every(isFinite) && distKm(here, d) > 80) {
      l.spot = undefined;
      l.lat = here.lat; l.lon = here.lon;
      return {err:'Windguru: el spot queda lejos de esta ciudad'};
    }
    if ((!isFinite(here.lat) || !isFinite(here.lon)) && isFinite(d.lat) && isFinite(d.lon)) {
      l.lat = d.lat; l.lon = d.lon;
    }
    return {ok:d};
  }).catch(e => ({err:'Windguru: '+e.message})));

  const results = await Promise.all(tasks);
  const parts = [];
  for (const r of results) {
    if (r.ok) parts.push(r.ok);
    else if (r.err) notes.push(r.err);
  }
  if (!parts.length) throw new Error(notes[0] || 'Sin datos');
  const merged = mergeForecasts(parts);
  merged.notes = notes;
  if (!wantWg) merged.notes.push('Windguru: este lugar no tiene spot');
  merged.now = nowP ? await nowP : (isFinite(l.lat) && isFinite(l.lon) ? await fetchNow(l).catch(() => null) : null);
  return merged;
}

async function load(force=false){
  loading = true; $('refreshBtn').classList.add('busy');
  if (!S.locs.some(l => DATA.has(locKey(l)))) setState(spinner());
  const errs = [];
  await Promise.all(S.locs.map(async l => {
    // si hay coords pero no spot y WG está activo, intento vincular uno
    if (!l.spot && isFinite(l.lat) && isFinite(l.lon) && l.name) {
      const spot = await findWgSpot(l.name, l.sub || l.country);
      if (spot) l.spot = spot;
    }
    const k = locKey(l);
    const cached = store.get('sd:d:'+k);
    const fresh = d => d && d.models?.length && Date.now() - d.fetched < 30*60e3;
    // la caché tiene que traer cada fuente que está prendida; si falta una, se vuelve a pedir
    const covers = d => fresh(d)
      && (!S.om || !isFinite(l.lat) || !isFinite(l.lon) || d.models.some(m => m.src==='om'))
      && (!S.wg || !l.spot || d.models.some(m => m.src==='wg'));
    if (!force && covers(DATA.get(k))) return;
    if (!force && covers(cached)) { DATA.set(k, cached); return; }
    try {
      const d = await fetchLoc(l);
      // fetchLoc puede ajustar lat/lon/spot (Windguru): guardo con la clave final, y también con la inicial
      d.fetched = Date.now(); const k2 = locKey(l);
      for (const kk of new Set([k, k2])) { DATA.set(kk, d); store.set('sd:d:'+kk, d); }
      if (d.notes?.length && S.wg && l.spot) errs.push(`${l.name}: ${d.notes[0]}`);
    } catch(e){
      if (cached) { DATA.set(k, cached); errs.push(`${l.name}: sin conexión, muestro datos guardados`); }
      else errs.push(`${l.name}: ${e.message}`);
    }
  }));
  loading = false; $('refreshBtn').classList.remove('busy');
  if (errs.length) toast(errs[0]);
  else if (force) toast('Pronóstico actualizado');
  buildDays(); render();
}
const spinner = () => '<svg width="30" height="30" viewBox="0 0 24 24" style="animation:sp 1s linear infinite"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="40 20" stroke-linecap="round"/></svg>';

/* ---------- derivados ---------- */
function buildDays(){
  const set = new Map();
  for (const l of S.locs) { const d = DATA.get(locKey(l)); if (!d) continue;
    for (const t of d.times) { const k = dayKey(t); if (!set.has(k)) set.set(k, Date.UTC(...k.split('-').map((v,i)=>i===1?v-1:+v))); } }
  dayList = [...set].sort((a,b)=>a[1]-b[1]).map(([key,date])=>({key,date}));
  if (S.pendingRange) { const [a,b] = S.pendingRange.split('_'); const i0 = dayList.findIndex(d=>d.key===a), i1 = dayList.findIndex(d=>d.key===b);
    if (i0>=0 && i1>=0) S.range = [Math.min(i0,i1), Math.max(i0,i1)]; S.pendingRange = null; }
  if (S.range && (S.range[1] >= dayList.length)) S.range = null;
}
const activeRange = () => S.range || [0, Math.max(0, dayList.length-1)];

function mean(arr){ let s=0,n=0; for (const v of arr) if (v!=null && !isNaN(v)) { s+=v; n++; } return n ? s/n : null; }
function sourceOk(m){
  if (m.src === 'wg') return !!S.wg;
  if (m.src === 'om') return !!S.om;
  return true;
}
function rating(w, lim=[11,16,22]){ return w==null ? 0 : w >= lim[2] ? 3 : w >= lim[1] ? 2 : w >= lim[0] ? 1 : 0; }

/* Serie por lugar recortada al rango: {xs, models:[{..., vals}], avg, stars} */
function locSeries(l){
  const d = DATA.get(locKey(l)); if (!d || !dayList.length) return null;
  const lim = d.limits || [11,16,22];
  const [i0,i1] = activeRange(); const from = dayList[i0].date, to = dayList[i1].date + 86400e3;
  const idx = []; d.times.forEach((t,i)=>{ if (t>=from && t<to) idx.push(i); });
  const models = d.models.filter(sourceOk).map(m => ({...m, on: !S.off.has(m.id)}));
  if (S.view === 'hour') {
    const xs = idx.map(i => d.times[i]);
    for (const m of models) { m.vals = idx.map(i => m.precip[i]); m.w = idx.map(i => m.wind[i]); }
    const on = models.filter(m=>m.on);
    const avg = xs.map((_,k) => mean(on.map(m=>m.vals[k])));
    const wind = xs.map((_,k) => mean(on.map(m=>m.w[k])));
    if (S.cum) { for (const m of models) m.vals = cumul(m.vals); }
    return {xs, models, avg: S.cum ? cumul(avg) : avg, rawAvg: avg, stars: wind.map(w => rating(w, lim)), wind};
  }
  // por día
  const days = dayList.slice(i0, i1+1);
  const xs = days.map(x=>x.date);
  for (const m of models) {
    m.vals = days.map(dd => { let s=0,n=0; d.times.forEach((t,i)=>{ if (t>=dd.date && t<dd.date+86400e3 && m.precip[i]!=null){ s+=m.precip[i]; n++; } }); return n ? s : null; });
    if (S.cum) m.vals = cumul(m.vals);
  }
  const on = models.filter(m=>m.on);
  const avg = xs.map((_,k)=>mean(on.map(m=>m.vals[k])));
  const stars = days.map(dd => { let best=0; d.times.forEach((t,i)=>{ if (t>=dd.date && t<dd.date+86400e3) best=Math.max(best, rating(mean(on.map(m=>m.wind[i])), lim)); }); return best; });
  return {xs, models, avg, stars};
}
function cumul(a){ let s=0; return a.map(v => v==null ? (s||null) : (s+=v)); }

/* lluvia promedio y mejores estrellas por día (una pasada) */
function dayAgg(l){
  const d = DATA.get(locKey(l)); if (!d) return null;
  const on = d.models.filter(m => sourceOk(m) && !S.off.has(m.id));
  const pos = new Map(dayList.map((x,i)=>[x.key,i]));
  const mm = dayList.map(()=>null), st = dayList.map(()=>0);
  d.times.forEach((t,i)=>{ const k = pos.get(dayKey(t)); if (k == null) return;
    const v = mean(on.map(m=>m.precip[i])); if (v != null) mm[k] = (mm[k]||0) + v;
    const r = rating(mean(on.map(m=>m.wind[i])), d.limits); if (r > st[k]) st[k] = r; });
  return {mm, st};
}

/* ---------- curvas monótonas (sin sobrepicos bajo cero) ---------- */
function monoPath(P){
  const n = P.length; if (!n) return ''; if (n===1) return `M${P[0][0]},${P[0][1]}h0.1`;
  const d=[], m=[];
  for (let i=0;i<n-1;i++) d[i] = (P[i+1][1]-P[i][1]) / (P[i+1][0]-P[i][0] || 1);
  m[0]=d[0]; m[n-1]=d[n-2];
  for (let i=1;i<n-1;i++) m[i] = d[i-1]*d[i] <= 0 ? 0 : (d[i-1]+d[i])/2;
  for (let i=0;i<n-1;i++){ if (d[i]===0){ m[i]=0; m[i+1]=0; continue; }
    const a=m[i]/d[i], b=m[i+1]/d[i], s=a*a+b*b; if (s>9){ const t=3/Math.sqrt(s); m[i]=t*a*d[i]; m[i+1]=t*b*d[i]; } }
  let p = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
  for (let i=0;i<n-1;i++){ const dx=(P[i+1][0]-P[i][0])/3;
    p += `C${(P[i][0]+dx).toFixed(1)},${(P[i][1]+m[i]*dx).toFixed(1)} ${(P[i+1][0]-dx).toFixed(1)},${(P[i+1][1]-m[i+1]*dx).toFixed(1)} ${P[i+1][0].toFixed(1)},${P[i+1][1].toFixed(1)}`; }
  return p;
}
function segments(xs, vals, X, Y){ const out=[]; let cur=[]; vals.forEach((v,i)=>{ if (v==null){ if(cur.length) out.push(cur); cur=[]; } else cur.push([X(i), Y(v)]); }); if (cur.length) out.push(cur); return out; }

/* ---------- gráfico + zoom (eje X) ---------- */
let lastDraw = null;
let autoZoom = true; // en celular arranca mostrando las próximas ~72 h
let zoom = null; // {a, b} índices (pueden ser fraccionarios) sobre la serie completa
function resetZoom(){ zoom = null; }
/* "ahora" en hora local del lugar (mismo formato naive que los tiempos de la serie) */
function nowLocal(l){ const c = DATA.get(locKey(l))?.now?.cur?.time; return c ? parseLocal(c) : Date.now() - new Date().getTimezoneOffset()*60e3; }
function windowOf(n){
  if (n <= 1) return [0, Math.max(0, n - 1)];
  if (!zoom) return [0, n - 1];
  const min = S.view === 'day' ? 1.2 : 4;
  let a = Math.max(0, Math.min(zoom.a, n - 1));
  let b = Math.max(0, Math.min(zoom.b, n - 1));
  if (b < a) [a, b] = [b, a];
  if (b - a < min) { const mid = (a + b) / 2; a = Math.max(0, mid - min / 2); b = Math.min(n - 1, a + min); a = Math.max(0, b - min); }
  if (a <= 0.02 && b >= n - 1.02) return [0, n - 1];
  return [a, b];
}
function setZoom(a, b){
  const n = lastDraw?.nFull || 0;
  if (n < 2) { zoom = null; drawChart(); return; }
  a = Math.max(0, Math.min(a, n - 1));
  b = Math.max(0, Math.min(b, n - 1));
  if (a > b) [a, b] = [b, a];
  const min = S.view === 'day' ? 1.2 : 4;
  if (b - a < min) { const mid = (a + b) / 2; a = mid - min / 2; b = mid + min / 2; }
  if (a <= 0.02 && b >= n - 1.02) zoom = null;
  else zoom = {a: Math.max(0, a), b: Math.min(n - 1, b)};
  drawChart();
}
function zoomBy(factor, focal){
  const n = lastDraw?.nFull; if (!n) return;
  const [a, b] = windowOf(n);
  const span = Math.max(b - a, 0.001);
  const min = S.view === 'day' ? 1.2 : 4;
  let nspan = Math.max(min, Math.min(n - 1, span * factor));
  if (nspan >= n - 1.05) { zoom = null; drawChart(); return; }
  const f = focal == null ? (a + b) / 2 : focal;
  let na = f - (f - a) * (nspan / span);
  let nb = na + nspan;
  if (na < 0) { nb -= na; na = 0; }
  if (nb > n - 1) { na -= nb - (n - 1); nb = n - 1; }
  setZoom(na, nb);
}
function drawChart(){
  const svg = $('chart'); const W = svg.clientWidth, H = svg.clientHeight; if (!W || !H) return;
  const all = S.locs.map((l,li) => ({l, li, s: locSeries(l)})).filter(o=>o.s && o.s.xs.length);
  if (!all.length) { svg.innerHTML=''; if ($('brush')) $('brush').innerHTML=''; lastDraw=null; syncZoomUi(); return; }
  const multi = S.locs.length > 1, narrow = W < 520, daily = S.view==='day';
  const starRows = all.length, starH = 16;
  const M = {l: narrow?30:42, r:10, t:24, b: 24 + starRows*starH + 8};
  const xs = all.reduce((a,o)=> o.s.xs.length > a.length ? o.s.xs : a, []);
  const n = xs.length;
  if (autoZoom && !zoom && !daily && narrow && n > 96) { const k0 = Math.max(0, xs.findIndex(t => t >= nowLocal(all[0].l))); zoom = {a:k0, b:Math.min(n-1, k0+72)}; }
  autoZoom = false;
  const [aWin, bWin] = windowOf(n);
  const zoomed = bWin - aWin < n - 1.05;
  let ymax = 0;
  const seen = (i, v) => { if (v!=null && i >= aWin - 1 && i <= bWin + 1 && v > ymax) ymax = v; };
  for (const o of all){ for (const m of o.s.models) if (m.on) m.vals.forEach((v,i)=>seen(i,v)); o.s.avg.forEach((v,i)=>seen(i,v)); }
  ymax = niceMax(Math.max(ymax*1.12, daily||S.cum ? 5 : 1));
  const iw = W-M.l-M.r, ih = H-M.t-M.b;
  const span = Math.max(bWin - aWin, 0.001);
  const X = i => M.l + (i - aWin) / span * iw;
  const Y = v => M.t + ih - (v/ymax)*ih;
  const band = iw / span;
  const inView = i => i >= aWin - 0.6 && i <= bWin + 0.6;
  const g = [];
  if (!daily) {
    let prev = null;
    xs.forEach((t,i)=>{ const k = dayKey(t); if (k!==prev){ const d0 = i;
      let d1 = i; while (d1+1<n && dayKey(xs[d1+1])===k) d1++;
      if (d1 < aWin - 1 || d0 > bWin + 1) { prev = k; return; }
      const x0 = Math.max(M.l, X(d0) - (d0?band/2:0)), x1 = Math.min(W-M.r, X(d1)+band/2);
      const di = dayList.findIndex(d=>d.key===k);
      if (di%2===0) g.push(`<rect x="${x0}" y="${M.t}" width="${Math.max(0,x1-x0)}" height="${ih}" fill="#fff" opacity=".04"/>`);
      if (x1-x0 > 34) g.push(`<text x="${(x0+x1)/2}" y="${M.t-9}" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--mute)">${dLabel(t)}</text>`);
      prev = k; } });
  }
  const ticks = 4;
  for (let k=0;k<=ticks;k++){ const v = ymax*k/ticks, y = Y(v);
    g.push(`<line x1="${M.l}" x2="${W-M.r}" y1="${y}" y2="${y}" stroke="rgba(255,255,255,${k?.08:.18})" stroke-width="1"${k?' stroke-dasharray="2 4"':''}/>`);
    g.push(`<text x="${M.l-6}" y="${y+4}" text-anchor="end" font-size="10.5" fill="var(--faint)">${fmt(v, Number.isInteger(v)?0:1)}</text>`); }
  const ax = M.t+ih;
  if (daily) xs.forEach((t,i)=>{ if (!inView(i)) return; g.push(`<text x="${X(i)}" y="${ax+16}" text-anchor="middle" font-size="11.5" fill="var(--mute)">${dLabel(t)}</text>`); });
  else { const every = band > 42 ? 1 : band*3 > 28 ? 3 : band*6 > 28 ? 6 : band*12 > 32 ? 12 : 24;
    if (every < 24) xs.forEach((t,i)=>{ if (!inView(i)) return; const h = new Date(t).getUTCHours(); if (h % every === 0 && !(narrow && h===0)) g.push(`<text x="${X(i)}" y="${ax+15}" text-anchor="middle" font-size="10.5" fill="var(--faint)">${String(h).padStart(2,'0')}</text>`); }); }
  const defs = all.map(o => { const c = multi ? LOC_COLORS[o.li] : '#5cc8ff';
    return `<linearGradient id="ga${o.li}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".42"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient>`; }).join('')
    + `<clipPath id="plotclip"><rect x="${M.l}" y="${M.t}" width="${iw}" height="${ih}"/></clipPath>`;
  const curves = [];
  if (daily) all.forEach((o,k)=>{ const bw = Math.min(46, band*0.55/all.length), off = (k-(all.length-1)/2)*bw;
    o.s.avg.forEach((v,i)=>{ if (v==null || !inView(i)) return; const c = multi ? LOC_COLORS[o.li] : '#5cc8ff';
      curves.push(`<rect x="${X(i)+off-bw/2+1}" y="${Y(v)}" width="${Math.max(2,bw-2)}" height="${Math.max(0,ax-Y(v))}" rx="6" fill="${c}" opacity=".24"/>`); }); });
  for (const o of all) for (const m of o.s.models) { if (!m.on) continue;
    const c = multi ? LOC_COLORS[o.li] : m.color;
    for (const seg of segments(o.s.xs, m.vals, X, Y)) curves.push(`<path d="${monoPath(seg)}" fill="none" stroke="${c}" stroke-width="${multi?1.2:1.5}" stroke-opacity="${multi?.38:.8}" stroke-linejoin="round"/>`);
    if (daily) m.vals.forEach((v,i)=>{ if (v!=null && inView(i)) curves.push(`<circle cx="${X(i)}" cy="${Y(v)}" r="2.6" fill="${c}" opacity="${multi?.5:.9}"/>`); });
  }
  if (S.showAvg) for (const o of all) { const c = multi ? LOC_COLORS[o.li] : 'var(--avg)';
    for (const seg of segments(o.s.xs, o.s.avg, X, Y)) { const p = monoPath(seg);
      if (!daily) curves.push(`<path d="${p}L${seg[seg.length-1][0]},${ax}L${seg[0][0]},${ax}Z" fill="url(#ga${o.li})"/>`);
      curves.push(`<path d="${p}" fill="none" stroke="${HALO}" stroke-width="6" stroke-opacity=".55" stroke-linejoin="round"/>`);
      curves.push(`<path d="${p}" fill="none" stroke="${c}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`); }
    if (daily) o.s.avg.forEach((v,i)=>{ if (v!=null && inView(i)) curves.push(`<circle cx="${X(i)}" cy="${Y(v)}" r="4.5" fill="${c}" stroke="${HALO}" stroke-width="2"/>`); });
  }
  all.forEach((o,k)=>{ const y0 = ax + 24 + k*starH; let lastX = -99;
    if (multi) g.push(`<circle cx="${M.l-10}" cy="${y0+starH/2-1}" r="4" fill="${LOC_COLORS[o.li]}"/>`);
    o.s.stars.forEach((r,i)=>{ if (!r || !inView(i)) return; const x = X(i);
      if (!daily) g.push(`<rect x="${x-band/2}" y="${y0}" width="${band+.5}" height="${starH-4}" fill="var(--gold)" opacity="${.10+r*.12}"/>`);
      const need = 11*(daily?r:1);
      if (x - lastX >= need) { const txt = daily ? '★'.repeat(r) : '★';
        g.push(`<text x="${x}" y="${y0+starH-5}" text-anchor="middle" font-size="${daily?13:r>=2?13:10}" fill="var(--gold)">${txt}</text>`); lastX = x; } }); });
  g.push(`<g clip-path="url(#plotclip)">${curves.join('')}</g>`);
  g.push(`<line id="xh" x1="0" x2="0" y1="${M.t}" y2="${ax}" stroke="rgba(255,255,255,.6)" stroke-width="1" visibility="hidden"/>`);
  g.push(`<circle id="hdot" r="5" fill="var(--avg)" stroke="${HALO}" stroke-width="2.5" visibility="hidden"/>`);
  svg.innerHTML = `<defs>${defs}</defs>` + g.join('');
  lastDraw = {all, X, Y, band, n, nFull:n, a:aWin, b:bWin, M, W, H, daily, multi, xs, ax, ymax, zoomed};
  drawBrush();
  syncZoomUi();
}
function drawBrush(){
  const el = $('brush'); if (!el || !lastDraw) return;
  const {xs, all, nFull, a, b, M} = lastDraw;
  const W = el.clientWidth || lastDraw.W, H = 34;
  const avg = all[0].s.avg;
  const iw = Math.max(1, W - M.l - M.r);
  const X = i => M.l + (i / Math.max(nFull - 1, 1)) * iw;
  let ymax = 0; avg.forEach(v => { if (v > ymax) ymax = v; }); ymax = ymax || 1;
  const Y = v => 5 + (H - 10) * (1 - (v || 0) / ymax);
  let d = '';
  avg.forEach((v,i)=>{ if (v==null) return; d += (d ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1); });
  const x0 = X(a), x1 = X(b);
  el.setAttribute('viewBox', `0 0 ${W} ${H}`);
  el.innerHTML = `<rect x="${M.l}" y="0" width="${iw}" height="${H}" fill="rgba(255,255,255,.05)" rx="10"/>`
    + (d ? `<path d="${d}" fill="none" stroke="#5cc8ff" stroke-width="1.5" opacity=".85"/>` : '')
    + `<rect x="${Math.min(x0,x1)}" y="2" width="${Math.max(8, Math.abs(x1-x0))}" height="${H-4}" rx="8" fill="#5cc8ff" opacity=".16" stroke="#5cc8ff" stroke-width="1.2"/>`;
}
function syncZoomUi(){
  const on = !!lastDraw?.zoomed;
  const b = $('zoomReset'); if (b) b.disabled = !on;
}
function niceMax(v){ const p = 10**Math.floor(Math.log10(Math.max(v, 1e-6))), f = v/p; return (f<=1?1:f<=2?2:f<=2.5?2.5:f<=5?5:10)*p; }
function indexAt(x){
  if (!lastDraw) return 0;
  const {a, b, M, W, nFull} = lastDraw;
  const t = (x - M.l) / Math.max(1, W - M.l - M.r);
  return Math.max(0, Math.min(nFull - 1, a + Math.max(0, Math.min(1, t)) * (b - a)));
}

/* tooltip */
function onMove(ev, touch=false){
  if (!lastDraw || drag || pinch) return; const svg = $('chart'), r = svg.getBoundingClientRect();
  const pt = ev.touches ? ev.touches[0] : ev; const x = pt.clientX - r.left;
  const {X, Y, nFull, daily, multi, all, xs, M} = lastDraw;
  if (x < M.l - (touch?20:0) || x > r.width - M.r + (touch?20:0)) { onLeave(); return; }
  const i = Math.round(Math.max(0, Math.min(nFull - 1, indexAt(x))));
  const xh = svg.querySelector('#xh'); if (xh){ xh.setAttribute('x1',X(i)); xh.setAttribute('x2',X(i)); xh.setAttribute('visibility','visible'); }
  const dot = svg.querySelector('#hdot');
  const yv = all[0]?.s.avg[i];
  if (dot){ if (yv==null) dot.setAttribute('visibility','hidden'); else { dot.setAttribute('cx',X(i)); dot.setAttribute('cy',Y(yv)); dot.setAttribute('visibility','visible'); } }
  const unit = daily ? 'mm' : S.cum ? 'mm' : 'mm/h';
  let h = `<div class="h"><b>${daily ? dLabel(xs[i]) : hLabel(xs[i])}</b></div>`;
  for (const o of all) { const t = o.s.xs[i]; if (t==null) continue;
    if (multi) h += `<div class="r" style="margin-top:6px"><span><i class="sw" style="background:${LOC_COLORS[o.li]};height:9px;width:9px;border-radius:50%"></i><b>${esc(o.l.name)}</b></span><span class="stars">${'★'.repeat(o.s.stars[i]||0)}</span></div>`;
    h += `<div class="r"><span><i class="sw" style="background:${multi?LOC_COLORS[o.li]:'var(--avg)'};height:4px"></i>Promedio</span><b>${fmt(o.s.avg[i])} ${unit}</b></div>`;
    const ms = o.s.models.filter(m=>m.on).map(m=>({m,v:m.vals[i]})).sort((a,b)=>(b.v??-1)-(a.v??-1));
    if (!multi) for (const {m,v} of ms) if (v!=null) h += `<div class="r"><span><i class="sw" style="background:${m.color}"></i>${esc(m.name)}</span><span>${fmt(v)}</span></div>`;
    if (!multi && o.s.stars[i]) h += `<div class="r"><span>Viento${daily?' (máx.)':''}</span><span class="stars">${'★'.repeat(o.s.stars[i])}</span></div>`;
  }
  const tip = $('tip'); tip.innerHTML = h; tip.style.display='block';
  const tw = tip.offsetWidth, th = tip.offsetHeight, fw = $('fig').clientWidth;
  let left = X(i) + 14; if (left + tw > fw - 4) left = X(i) - tw - 14; tip.style.left = Math.max(4, Math.min(fw - tw - 4, left))+'px';
  if (touch) { tip.style.top = '2px'; return; } // con el dedo, arriba para que no lo tape
  const py = yv==null ? M.t : Y(yv);
  tip.style.top = Math.max(2, Math.min(lastDraw.H - th - 4, py < lastDraw.H * 0.45 ? py + 18 : py - th - 12)) + 'px';
}
function onLeave(){ $('tip').style.display='none'; const svg=$('chart'); const xh = svg.querySelector('#xh'); if (xh) xh.setAttribute('visibility','hidden'); const dot = svg.querySelector('#hdot'); if (dot) dot.setAttribute('visibility','hidden'); }

let drag = null, pinch = null;
function showSel(x0, x1){
  const s = $('sel'); if (!s || !lastDraw) return;
  const L = Math.min(x0, x1), R = Math.max(x0, x1);
  s.style.display = 'block';
  s.style.left = L + 'px'; s.style.width = Math.max(1, R - L) + 'px';
  s.style.top = lastDraw.M.t + 'px'; s.style.height = (lastDraw.ax - lastDraw.M.t) + 'px';
}
function hideSel(){ const s=$('sel'); if (s) s.style.display='none'; }
function onPtrDown(e){
  if (!lastDraw || e.button > 0) return;
  if (e.pointerType === 'touch') { onMove(e, true); return; } // dedo: recorrer el gráfico
  const r = $('chart').getBoundingClientRect();
  const x = e.clientX - r.left;
  if (x < lastDraw.M.l || x > r.width - lastDraw.M.r) return;
  drag = {x0: x, x, pan: e.shiftKey || e.altKey, a: lastDraw.a, b: lastDraw.b, id: e.pointerId};
  $('chart').setPointerCapture?.(e.pointerId);
  onLeave();
}
function onPtrMove(e){
  if (e.pointerType === 'touch') { if (!pinch) onMove(e, true); return; }
  if (!drag || e.pointerId !== drag.id) { if (!drag) onMove(e); return; }
  const r = $('chart').getBoundingClientRect();
  const x = Math.max(lastDraw.M.l, Math.min(r.width - lastDraw.M.r, e.clientX - r.left));
  drag.x = x;
  if (drag.pan && lastDraw.zoomed) {
    const dx = indexAt(x) - indexAt(drag.x0);
    const span = drag.b - drag.a;
    let na = drag.a - dx, nb = na + span;
    const n = lastDraw.nFull - 1;
    if (na < 0) { nb -= na; na = 0; }
    if (nb > n) { na -= nb - n; nb = n; }
    zoom = {a: Math.max(0, na), b: Math.min(n, nb)};
    drawChart();
    drag.x0 = x; drag.a = zoom.a; drag.b = zoom.b;
  } else showSel(drag.x0, x);
}
function onPtrUp(e){
  if (e.type === 'pointercancel' && e.pointerType === 'touch') { onLeave(); return; } // el navegador tomó el scroll
  if (!drag || e.pointerId !== drag.id) return;
  const moved = Math.abs(drag.x - drag.x0);
  const x0 = drag.x0, x1 = drag.x, pan = drag.pan;
  drag = null; hideSel();
  if (!pan && moved > 8) setZoom(indexAt(x0), indexAt(x1));
}
function onWheel(e){
  if (!lastDraw) return;
  e.preventDefault();
  const r = $('chart').getBoundingClientRect();
  zoomBy(e.deltaY > 0 ? 1.28 : 0.78, indexAt(e.clientX - r.left));
}
function onPinchStart(e){
  if (e.touches.length !== 2 || !lastDraw) return;
  e.preventDefault(); onLeave();
  const r = $('chart').getBoundingClientRect();
  const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  const mid = ((e.touches[0].clientX + e.touches[1].clientX) / 2) - r.left;
  pinch = {d, mid: indexAt(mid), a: lastDraw.a, b: lastDraw.b};
}
function onPinchMove(e){
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault();
  const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  const span = pinch.b - pinch.a;
  const nspan = span * (pinch.d / Math.max(d, 1));
  const f = pinch.mid;
  setZoom(f - (f - pinch.a) * (nspan / span), f + (pinch.b - f) * (nspan / span));
  pinch.a = zoom ? zoom.a : 0; pinch.b = zoom ? zoom.b : (lastDraw.nFull - 1); pinch.d = d;
}
function brushIndex(x){
  if (!lastDraw) return 0;
  const W = $('brush').clientWidth || lastDraw.W;
  const iw = Math.max(1, W - lastDraw.M.l - lastDraw.M.r);
  const t = (x - lastDraw.M.l) / iw;
  return Math.max(0, Math.min(lastDraw.nFull - 1, t * (lastDraw.nFull - 1)));
}
let bdrag = null;
function onBrushDown(e){
  if (!lastDraw) return;
  const x = e.clientX - $('brush').getBoundingClientRect().left;
  const i = brushIndex(x);
  const inside = zoom && i >= lastDraw.a && i <= lastDraw.b;
  bdrag = {x, i, inside, a: lastDraw.a, b: lastDraw.b, id: e.pointerId};
  $('brush').setPointerCapture?.(e.pointerId);
}
function onBrushMove(e){
  if (!bdrag || e.pointerId !== bdrag.id || !lastDraw) return;
  const x = e.clientX - $('brush').getBoundingClientRect().left;
  const i = brushIndex(x);
  if (bdrag.inside) {
    const di = i - bdrag.i;
    const span = bdrag.b - bdrag.a;
    let na = bdrag.a + di, nb = na + span, n = lastDraw.nFull - 1;
    if (na < 0) { nb -= na; na = 0; }
    if (nb > n) { na -= nb - n; nb = n; }
    zoom = {a: Math.max(0, na), b: Math.min(n, nb)}; drawChart();
  }
}
function onBrushUp(e){
  if (!bdrag || e.pointerId !== bdrag.id) return;
  const x = e.clientX - $('brush').getBoundingClientRect().left;
  const i = brushIndex(x);
  const was = bdrag; bdrag = null;
  if (!was.inside && Math.abs(i - was.i) > 0.8) setZoom(was.i, i);
  else if (!was.inside) {
    const span = lastDraw.zoomed ? (lastDraw.b - lastDraw.a) : Math.min(lastDraw.nFull - 1, S.view==='day' ? 4 : 36);
    setZoom(i - span / 2, i + span / 2);
  }
}

/* ---------- UI ---------- */
function setState(html){ const s=$('state'); s.innerHTML = html; s.style.display = html ? 'grid' : 'none'; }

function renderLocs(){
  const multi = S.locs.length > 1;
  $('locs').innerHTML = S.locs.map((l,i)=>{ const d = DATA.get(locKey(l)); const t = d?.now?.cur?.temperature_2m;
    return `<div class="row"><i class="dot" style="background:${locColor(i)}"></i><span class="grow"><b>${esc(l.name)}</b><small>${esc([l.sub, t!=null ? Math.round(t)+'°' : null].filter(Boolean).join(' · ') || '—')}</small></span>${l.spot && S.wg ? '<span class="wgmark" title="Tiene spot en Windguru">WG</span>' : ''}${multi?`<button class="x" data-rm="${i}" aria-label="Quitar ${esc(l.name)}">×</button>`:''}</div>`; }).join('');
  $('locsLbl').textContent = multi ? `Comparando ${S.locs.length} lugares` : 'En pantalla';
  $('searchBox').hidden = S.locs.length >= MAX_LOCS;
  $('search').placeholder = S.locs.length ? 'Agregar otro lugar para comparar…' : 'Buscar ciudad o spot Windguru…';
}
function renderHero(){
  const l = S.locs[0]; if (!l) return;
  const d = DATA.get(locKey(l)); const now = d?.now; const c = now?.cur;
  const extra = S.locs.length > 1 ? ` +${S.locs.length-1}` : '';
  $('placeName').textContent = l.name + extra;
  $('miniPlace').textContent = c ? `· ${l.name} ${Math.round(c.temperature_2m)}°` : `· ${l.name}`;
  const f = d?.fetched ? new Date(d.fetched).toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'}) : '';
  $('placeSub').textContent = [l.sub, f ? `act. ${f}` : ''].filter(Boolean).join(' · ') || ' ';
  if (!c) {
    $('now').innerHTML = d ? `${wxIcon(null)}<span class="temp">–</span>` : `<span class="skel" style="width:150px;height:84px"></span>`;
    $('cond').textContent = d ? 'Sin condiciones actuales' : ' '; $('hilo').innerHTML = '&nbsp;'; $('nowmeta').innerHTML = '';
  } else {
    const isDay = c.is_day !== 0;
    $('now').innerHTML = `${wxIcon(c.weather_code, isDay)}<span class="temp">${Math.round(c.temperature_2m)}°</span>`;
    $('cond').textContent = WMO[c.weather_code] || '';
    const today = now.daily[String(c.time||'').slice(0,10)] || Object.values(now.daily)[0];
    $('hilo').innerHTML = today ? `Máx <b>${Math.round(today.tmax)}°</b> · Mín <b>${Math.round(today.tmin)}°</b>` : '&nbsp;';
    const ico = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${p}</svg>`;
    $('nowmeta').innerHTML = [
      `<span class="pill">${ico('<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/>')}Sensación <b>${Math.round(c.apparent_temperature)}°</b></span>`,
      `<span class="pill">${ico('<path d="M3 8h11a3 3 0 1 0-3-3M3 16h15a3 3 0 1 1-3 3M3 12h7"/>')}<b>${Math.round(c.wind_speed_10m)} kn</b> ${cardinal(c.wind_direction_10m)}${c.wind_gusts_10m!=null?` · ráf. ${Math.round(c.wind_gusts_10m)}`:''}</span>`,
      `<span class="pill">${ico('<path d="M12 3C9 8 6 11 6 15a6 6 0 0 0 12 0c0-4-3-7-6-12z"/>')}Humedad <b>${Math.round(c.relative_humidity_2m)}%</b></span>`,
      today?.pp!=null ? `<span class="pill">${ico('<path d="M7 15a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.5 3.5 0 0 1 17 15"/><path d="M9 18l-1 2M13 18l-1 2M17 18l-1 2"/>')}Prob. lluvia <b>${today.pp}%</b></span>` : '',
    ].join('');
    setSky(c.weather_code, isDay);
  }
  // comparación: chips por lugar
  if (S.locs.length > 1) {
    $('compare').innerHTML = S.locs.map((x,i)=>{ const s = locSummary(x); const t = DATA.get(locKey(x))?.now?.cur;
      return `<span class="pill"><i style="width:8px;height:8px;border-radius:50%;background:${LOC_COLORS[i]};display:inline-block"></i><b>${esc(x.name)}</b>${t?` ${Math.round(t.temperature_2m)}°`:''} · ${s?fmt(s.avgTot,0):'–'} mm</span>`; }).join('');
  } else $('compare').innerHTML = '';
}
function renderDays(){
  const [i0,i1] = activeRange();
  const l0 = S.locs[0]; const agg = l0 ? dayAgg(l0) : null; const daily = l0 ? DATA.get(locKey(l0))?.now?.daily : null;
  const maxmm = Math.max(5, ...(agg?.mm || []).map(v => v || 0));
  const curT = l0 ? DATA.get(locKey(l0))?.now?.cur?.time : null;
  const todayKey = curT ? String(curT).slice(0,10) : dayKey(Date.now() - new Date().getTimezoneOffset()*60e3);
  $('days').innerHTML = dayList.map((d,i)=>{ const dt = new Date(d.date);
    const cls = (S.range && i>=i0 && i<=i1) ? (i===i0||i===i1 ? 'day edge' : 'day in') : (pickStart===i ? 'day edge' : 'day');
    const mm = agg?.mm[i], st = agg?.st[i] || 0, w = daily?.[d.key];
    const wet = mm != null && mm >= 0.1;
    const h = wet ? Math.max(8, Math.round(Math.min(1, Math.sqrt(mm / maxmm)) * 100)) : 0;
    return `<button class="${cls}" data-day="${i}" aria-label="${DOW[dt.getUTCDay()]} ${dt.getUTCDate()}: ${wet?fmt(mm)+' mm':'sin lluvia'}">
      <span class="dw">${d.key===todayKey ? 'Hoy' : DOW[dt.getUTCDay()]}</span><span class="dn">${dt.getUTCDate()} ${MON[dt.getUTCMonth()]}</span>
      ${w ? wxIcon(w.code, true) : wxIcon(wet ? 61 : 2, true)}
      ${w ? `<span class="tt"><b>${Math.round(w.tmax)}°</b> ${Math.round(w.tmin)}°</span>` : '<span class="tt">&nbsp;</span>'}
      <span class="bar"><i style="height:${h}%"></i></span>
      <span class="mm${wet?'':' dry'}">${wet ? fmt(mm) : '0'}</span>
      <span class="st">${'★'.repeat(st)}</span></button>`; }).join('');
  const lbl = !dayList.length ? '' : pickStart!=null ? 'Tocá el último día del rango' :
    S.range ? `${dLabel(dayList[i0].date)} → ${dLabel(dayList[i1].date)}` : 'Tocá un día de inicio y uno de fin para recortar';
  $('rangeLbl').textContent = lbl;
  $('rangeTop').textContent = 'mm';
  $('allDays').hidden = !S.range;
}
function renderLegend(){
  const seen = new Map();
  for (const l of S.locs) { const d = DATA.get(locKey(l)); if (d) for (const m of d.models) if (sourceOk(m) && !seen.has(m.id)) seen.set(m.id, m); }
  $('legend').innerHTML = `<button class="chip${S.showAvg?'':' off'}" data-avg aria-pressed="${S.showAvg}"><i class="sw" style="background:var(--avg);height:4px"></i>Promedio</button>` +
    [...seen.values()].map(m=>`<button class="chip${S.off.has(m.id)?' off':''}" data-model="${esc(m.id)}" aria-pressed="${!S.off.has(m.id)}"><i class="sw" style="background:${m.color}"></i>${esc(m.name)}</button>`).join('');
}
function locSummary(l){
  const d = DATA.get(locKey(l)); if (!d || !dayList.length) return null;
  const [i0,i1] = activeRange(); const from = dayList[i0].date, to = dayList[i1].date+86400e3;
  const on = d.models.filter(m => sourceOk(m) && !S.off.has(m.id)); if (!on.length) return null;
  const tot = on.map(m=>{ let s=0,n=0; d.times.forEach((t,i)=>{ if (t>=from&&t<to&&m.precip[i]!=null){ s+=m.precip[i]; n++; } }); return {m, s, n}; }).filter(o=>o.n);
  if (!tot.length) return null;
  let avgTot=0, peak={v:0,t:null}, rainyH=0, starH=0; const days = new Set();
  d.times.forEach((t,i)=>{ if (t<from||t>=to) return; const v = mean(on.map(m=>m.precip[i])); if (v!=null){ avgTot+=v; if (v>peak.v) peak={v,t}; if (v>=0.2){ rainyH++; } }
    if (rating(mean(on.map(m=>m.wind[i])), d.limits)) starH++; });
  dayList.slice(i0,i1+1).forEach(dd=>{ let s=0; d.times.forEach((t,i)=>{ if (t>=dd.date&&t<dd.date+86400e3){ const v=mean(on.map(m=>m.precip[i])); if(v) s+=v; } }); if (s>=1) days.add(dd.key); });
  tot.sort((a,b)=>a.s-b.s);
  return {avgTot, peak, rainyH, starH, days:days.size, lo:tot[0], hi:tot[tot.length-1], n:on.length};
}
function srcLine(){
  const om = new Set(), wg = new Set();
  let note = '';
  for (const l of S.locs) {
    const d = DATA.get(locKey(l)); if (!d) continue;
    for (const m of d.models) {
      if (m.src === 'om') om.add(m.id);
      if (m.src === 'wg') wg.add(m.id);
    }
    if (!note) {
      const n = (d.notes || []).find(x => /proxy|Windguru|worker|spot/i.test(x));
      if (n) note = n.replace(/^Windguru:\s*/, '');
    }
  }
  const on = [];
  if (S.om) on.push(`${om.size} Open-Meteo`);
  if (S.wg && wg.size) on.push(`${wg.size} Windguru`);
  else if (S.wg) on.push(note || 'Windguru sin datos');
  return on.length ? 'Modelos: ' + on.join(' · ') : '';
}
function renderHeadline(){
  if (!dayList.length) return;
  const [i0,i1] = activeRange(); const span = `${dLabel(dayList[i0].date)} y ${dLabel(dayList[i1].date)}`;
  const sums = S.locs.map(l => ({l, s: locSummary(l)})).filter(o=>o.s);
  if (!sums.length) { $('headline').textContent = 'Elegí al menos una fuente'; $('subline').textContent = 'Prendé Open-Meteo o Windguru en Ajustes.'; return; }
  const src = srcLine(sums[0].l);
  if (sums.length === 1) { const {s} = sums[0];
    $('headline').textContent = s.avgTot < 0.5 ? `Sin lluvia significativa entre ${span}` : `~${fmt(s.avgTot,0)} mm entre ${span}`;
    $('subline').textContent = (s.avgTot < 0.5 ? `Los ${s.n} modelos coinciden; el más mojado marca ${fmt(s.hi.s)} mm (${s.hi.m.name}).` :
      `Promedio de ${s.n} modelos: van de ${fmt(s.lo.s)} mm (${s.lo.m.name}) a ${fmt(s.hi.s)} mm (${s.hi.m.name}). Pico de ${fmt(s.peak.v)} mm/h el ${hLabel(s.peak.t)}.`) + (src ? ` ${src}.` : '');
  } else { const w = [...sums].sort((a,b)=>b.s.avgTot-a.s.avgTot);
    $('headline').textContent = `${w[0].l.name} es el más lluvioso: ~${fmt(w[0].s.avgTot,0)} mm entre ${span}`;
    $('subline').textContent = w.slice(1).map(o=>`${o.l.name} ~${fmt(o.s.avgTot,0)} mm`).join(' · ') + (src ? `. ${src}.` : ''); }
}
function renderStats(){
  const I = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${p}</svg>`;
  $('stats').innerHTML = S.locs.map((l,i)=>{ const s = locSummary(l); if (!s) return '';
    const top = Math.max(s.hi.s, 0.1) * 1.08, pct = v => Math.max(0, Math.min(100, v / top * 100));
    return `<section class="card"><div class="card-h"><i style="width:9px;height:9px;border-radius:50%;background:${locColor(i)};display:inline-block"></i>${esc(l.name)}<span class="grow">${s.n} modelos</span></div>
      <div class="tiles">
        <div class="tile big"><div><div class="k">${I('<path d="M12 3C9 8 6 11 6 15a6 6 0 0 0 12 0c0-4-3-7-6-12z"/>')}Lluvia total</div><div class="v">${fmt(s.avgTot)}<small>mm</small></div><div class="s">promedio de modelos</div></div>
          <div class="spread" aria-label="Rango entre modelos ${fmt(s.lo.s)} a ${fmt(s.hi.s)} mm"><div class="track"><div class="rng" style="left:${pct(s.lo.s)}%;width:${Math.max(2,pct(s.hi.s)-pct(s.lo.s))}%"></div><div class="mk" style="left:${pct(s.avgTot)}%"></div></div><div class="slbl"><span>${fmt(s.lo.s)}</span><span>${fmt(s.hi.s)} mm</span></div></div></div>
        <div class="tile"><div class="k">${I('<path d="M4 20 10 8l4 6 6-10"/>')}Pico</div><div class="v">${s.peak.t ? fmt(s.peak.v) : '–'}<small>mm/h</small></div><div class="s">${s.peak.t ? hLabel(s.peak.t) : 'sin lluvia'}</div></div>
        <div class="tile"><div class="k">${I('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18"/>')}Días ≥1 mm</div><div class="v">${s.days}</div><div class="s">en el rango</div></div>
        <div class="tile"><div class="k">${I('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>')}Horas c/ lluvia</div><div class="v">${s.rainyH}<small>h</small></div><div class="s">≥0,2 mm/h</div></div>
        <div class="tile"><div class="k"><span class="stars">★</span>Horas c/ viento</div><div class="v">${s.starH}<small>h</small></div><div class="s">≥ 1 estrella</div></div>
      </div></section>`; }).join('');
}
function cellBg(v){ if (v==null || v<0.1) return ''; const a = Math.min(1, Math.log1p(v)/Math.log1p(40)); return `background:rgba(92,200,255,${(.10+a*.75).toFixed(2)});${a>.55?'color:#06223a;font-weight:600':''}`; }
function renderTables(){
  const [i0,i1] = activeRange(); const days = dayList.slice(i0,i1+1);
  $('tables').innerHTML = S.locs.map((l,li)=>{ const d = DATA.get(locKey(l)); if (!d) return '';
    const rows = d.models.filter(m => sourceOk(m) && !S.off.has(m.id)).map(m=>({name:m.name, color:m.color, vals: days.map(dd=>{ let s=0,n=0; d.times.forEach((t,i)=>{ if(t>=dd.date&&t<dd.date+86400e3&&m.precip[i]!=null){s+=m.precip[i];n++;} }); return n?s:null; })}));
    const avg = days.map((_,k)=>mean(rows.map(r=>r.vals[k])));
    const tr = (r,cls='') => `<tr class="${cls}"><th class="m"><button class="mname" data-info="${esc(r.name)}" aria-label="Qué es ${esc(r.name)}"><i style="background:${r.color}"></i>${esc(r.name.replace(' · OM',''))}<span class="qi" aria-hidden="true">i</span></button></th>${r.vals.map(v=>`<td style="${cellBg(v)}">${v==null?'–':v<0.1?'0':fmt(v)}</td>`).join('')}${(()=>{ const ok = r.vals.filter(v=>v!=null); const t = ok.reduce((a,b)=>a+b,0); return `<td style="${ok.length?cellBg(t/days.length):''}"><b>${ok.length?fmt(t):'–'}</b></td>`; })()}</tr>`;
    return `${S.locs.length>1?`<div class="card-h" style="padding-top:10px"><i style="width:9px;height:9px;border-radius:50%;background:${LOC_COLORS[li]};display:inline-block"></i>${esc(l.name)}</div>`:''}<div class="scroll"><table class="grid"><thead><tr><th class="m">Modelo</th>${days.map(dd=>`<th>${dLabel(dd.date)}</th>`).join('')}<th>Total</th></tr></thead><tbody>${rows.map(r=>tr(r)).join('')}${tr({name:'Promedio',color:'var(--avg)',vals:avg},'avg')}</tbody></table></div>`; }).join('');
}
function visibleModels(l){
  const d = DATA.get(locKey(l)); if (!d) return [];
  return d.models.filter(m => sourceOk(m) && !S.off.has(m.id));
}
function render(){
  renderLocs(); renderHero();
  const any = S.locs.some(l=>DATA.has(locKey(l)));
  const shown = S.locs.some(l => visibleModels(l).length);
  $('vHour').setAttribute('aria-pressed', S.view==='hour'); $('vDay').setAttribute('aria-pressed', S.view==='day');
  $('mInst').setAttribute('aria-pressed', !S.cum); $('mCum').setAttribute('aria-pressed', S.cum);
  $('mInst').textContent = S.view==='day' ? 'mm/día' : 'mm/h';
  if (!any || !shown) {
    if (loading) return;
    const note = S.locs.map(l => DATA.get(locKey(l))?.notes?.[0]).filter(Boolean)[0];
    const msg = !S.locs.length ? 'Agregá un lugar para empezar.'
      : (S.wg && !S.om && !S.locs.some(l => DATA.get(locKey(l))?.models?.some(m => m.src==='wg')))
        ? ('Windguru no trajo modelos para este lugar. ' + (note || 'Hace falta el proxy y que el lugar tenga spot.'))
        : (note || 'No hay modelos activos. Prendé alguno en la leyenda o en Ajustes.');
    setState(esc(msg)); $('chart').innerHTML=''; if ($('brush')) $('brush').innerHTML=''; lastDraw=null; syncZoomUi();
    renderDays(); renderLegend(); $('stats').innerHTML=''; $('tables').innerHTML='';
    if (any) renderHeadline();
    return;
  }
  setState('');
  renderDays(); renderLegend(); renderHeadline(); drawChart(); renderStats(); renderTables();
  const f = Math.max(...S.locs.map(l=>DATA.get(locKey(l))?.fetched||0));
  $('updated').textContent = f ? `Actualizado ${new Date(f).toLocaleString('es-AR',{weekday:'short',hour:'2-digit',minute:'2-digit'})}.` : '';
  writeHash(); pref.set('last', location.hash);
}

/* ---------- búsqueda ---------- */
let sTimer, sSeq = 0;
function parseWgSpot(q){
  const s = q.trim();
  if (/^\d+$/.test(s)) return s;
  const m = s.match(/windguru\.cz\/(?:int\/)?(?:[\w.-]+\/)*(\d{3,})/i);
  return m ? m[1] : null;
}
const pinIco = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="flex:none;opacity:.6"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
const wgMark = on => on
  ? '<span class="wgmark" title="Hay spot en Windguru">WG</span>'
  : '<span class="wgmark off" title="Sin spot en Windguru">WG</span>';
async function doSearch(q){
  const box = $('results'); const seq = ++sSeq;
  const id = parseWgSpot(q);
  if (id) {
    box.innerHTML = `<button class="row" data-wg="${esc(id)}" data-wgn="Spot ${esc(id)}">${pinIco}<span class="grow"><b>Spot Windguru #${esc(id)}</b><small>Agregar por número de spot</small></span>${wgMark(true)}</button>`;
    box.hidden = false; return;
  }
  if (q.length < 2) { box.hidden = true; return; }
  box.hidden = false; box.innerHTML = `<div class="row" style="justify-content:center;color:var(--mute)">${spinner()}</div>`;
  const bits = [];
  let geo = [], wg = [], know = false;
  const [gRes, wRes] = await Promise.allSettled([
    fetch(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({name:q, count:6, language:'es', format:'json'})}`).then(r=>r.json()),
    wgGet({q:'search_spots', search:q}),
  ]);
  if (seq !== sSeq) return; // llegó una búsqueda más nueva
  if (gRes.status === 'fulfilled') geo = gRes.value.results || [];
  if (wRes.status === 'fulfilled') {
    wg = (wRes.value.spots || []).filter(s => s.spotname);
    know = !wRes.value.partial;
  }
  box._res = geo; box._wg = wg; box._hit = [];
  const used = new Set();
  geo.forEach((p,i) => {
    const hit = bestWgSpot(wg, p.name, p.country);
    if (hit) { box._hit[i] = String(hit.id_spot); used.add(String(hit.id_spot)); }
    const mark = hit ? wgMark(true) : (know ? wgMark(false) : '');
    bits.push(`<button class="row" data-geo="${i}">${pinIco}<span class="grow"><b>${esc(p.name)}</b><small>${esc([p.admin1,p.country].filter(Boolean).join(', '))}</small></span>${mark}</button>`);
  });
  wg.filter(s => !used.has(String(s.id_spot))).slice(0, 5).forEach((s,i) => {
    bits.push(`<button class="row" data-wgi="${wg.indexOf(s)}">${pinIco}<span class="grow"><b>${esc(s.spotname)}</b><small>${esc([s.country, s.nickname ? 'de '+s.nickname : null].filter(Boolean).join(' · '))}</small></span>${wgMark(true)}</button>`);
  });
  const missing = geo.some((_,i) => !box._hit[i]);
  if (missing) bits.push(`<div class="row"><span class="grow"><b>Sin spot en la lista</b><small>Abrí ese lugar en Windguru y pegá el link o el número de la URL arriba.</small></span></div>`);
  box.innerHTML = bits.length ? bits.join('') : `<div class="row" style="color:var(--mute)">Sin resultados para “${esc(q)}”</div>`;
}
function addPastedSpot(){
  const id = parseWgSpot($('wgPaste').value);
  if (!id) return toast('Pegá el link de Windguru o solo el número. Está al final de la URL.');
  const geo = $('results')._res || [];
  const hit = $('results')._hit || [];
  const searchingCity = !parseWgSpot(($('search').value || '').trim());
  const p = searchingCity && geo[0] && !hit[0] ? geo[0] : null;
  $('wgPaste').value = '';
  if (p) return addLoc({name:p.name, lat:p.latitude, lon:p.longitude, sub:[p.admin1, p.country].filter(Boolean).join(', '), spot:id});
  return addLoc({name:'Spot '+id, spot:id});
}
function addLoc(l){
  if (S.locs.length >= MAX_LOCS) return toast(`Máximo ${MAX_LOCS} lugares`);
  if (S.locs.some(x => (l.spot && x.spot===l.spot) || (isFinite(l.lat) && isFinite(x.lat) && Math.abs(x.lat-l.lat)<.01 && Math.abs(x.lon-l.lon)<.01))) return toast('Ese lugar ya está');
  S.locs.push(l); $('search').value=''; $('results').hidden = true;
  closeSheet($('placesSheet')); window.scrollTo({top:0, behavior:'smooth'});
  load();
}

/* ---------- hojas (bottom sheets) ---------- */
function openSheet(d){ if (!d.open) { d.showModal(); } }
function closeSheet(d){ if (d.open) d.close(); d.style.transform = ''; }
for (const d of document.querySelectorAll('dialog.sheet')) {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) closeSheet(d); });
  // arrastrar hacia abajo para cerrar
  let y0 = null;
  const h = d.querySelectorAll('.grab,.sheet-h');
  h.forEach(el => {
    el.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; y0 = e.clientY; el.setPointerCapture?.(e.pointerId); d.style.transition = 'none'; });
    el.addEventListener('pointermove', e => { if (y0 == null) return; const dy = Math.max(0, e.clientY - y0); d.style.transform = `translateY(${dy}px)`; });
    const end = e => { if (y0 == null) return; const dy = e.clientY - y0; y0 = null; d.style.transition = 'transform .2s'; if (dy > 90) closeSheet(d); else d.style.transform = ''; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  });
  h.forEach(el => { el.style.touchAction = 'none'; });
}

/* ---------- eventos ---------- */
$('search').addEventListener('input', e => { clearTimeout(sTimer); const q = e.target.value.trim(); sTimer = setTimeout(()=>doSearch(q), 280); });
$('wgPasteBtn').addEventListener('click', addPastedSpot);
$('wgPaste').addEventListener('keydown', e => { if (e.key==='Enter'){ e.preventDefault(); addPastedSpot(); } });
$('search').addEventListener('keydown', e => { if (e.key==='Enter'){ e.preventDefault(); const b = $('results').querySelector('button:not([disabled])'); if (b) b.click(); } });
$('results').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.wg) return addLoc({name:b.dataset.wgn || ('Spot '+b.dataset.wg), spot:b.dataset.wg});
  if (b.dataset.wgi != null) {
    const s = $('results')._wg?.[+b.dataset.wgi];
    if (s) return addLoc({name:s.spotname, spot:String(s.id_spot), sub:s.country||''});
  }
  const p = $('results')._res?.[+b.dataset.geo];
  if (p) {
    b.disabled = true;
    const loc = {name:p.name, lat:p.latitude, lon:p.longitude, sub:[p.admin1, p.country].filter(Boolean).join(', ')};
    const known = $('results')._hit?.[+b.dataset.geo];
    if (known) loc.spot = known;
    else if (!b.querySelector('.wgmark.off')) {
      const spot = await findWgSpot(p.name, p.country);
      if (spot) loc.spot = spot;
    }
    return addLoc(loc);
  }
});
$('locs').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; S.locs.splice(+b.dataset.rm,1); buildDays(); render(); });
$('legend').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
  if ('avg' in b.dataset) S.showAvg = !S.showAvg; else { const id = b.dataset.model; S.off.has(id) ? S.off.delete(id) : S.off.add(id); }
  render(); });
$('days').addEventListener('click', e => { const b = e.target.closest('[data-day]'); if (!b) return; const i = +b.dataset.day;
  if (pickStart == null) { pickStart = i; S.range = [i,i]; } else { S.range = [Math.min(pickStart,i), Math.max(pickStart,i)]; pickStart = null; }
  resetZoom(); render(); });
$('allDays').addEventListener('click', ()=>{ S.range=null; pickStart=null; resetZoom(); render(); });
$('vHour').addEventListener('click', ()=>{ if (S.view!=='hour') resetZoom(); S.view='hour'; render(); });
$('vDay').addEventListener('click', ()=>{ if (S.view!=='day') resetZoom(); S.view='day'; render(); });
$('mInst').addEventListener('click', ()=>{ S.cum=false; render(); });
$('mCum').addEventListener('click', ()=>{ S.cum=true; render(); });
$('refreshBtn').addEventListener('click', ()=> { if (!loading) load(true); });
$('placeBtn').addEventListener('click', ()=> openSheet($('placesSheet')));
$('dockPlaces').addEventListener('click', ()=> openSheet($('placesSheet')));
$('dockSettings').addEventListener('click', ()=> openSheet($('settingsSheet')));
const chart = $('chart');
chart.addEventListener('pointerdown', onPtrDown);
chart.addEventListener('pointermove', onPtrMove);
chart.addEventListener('pointerup', onPtrUp);
chart.addEventListener('pointercancel', onPtrUp);
chart.addEventListener('mouseleave', onLeave);
chart.addEventListener('wheel', onWheel, {passive:false});
chart.addEventListener('dblclick', () => { resetZoom(); drawChart(); });
chart.addEventListener('touchstart', onPinchStart, {passive:false});
chart.addEventListener('touchmove', onPinchMove, {passive:false});
chart.addEventListener('touchend', () => { pinch = null; });
chart.addEventListener('gesturestart', e => e.preventDefault()); // Safari iOS: que el pellizco no haga zoom de la página
$('brush').addEventListener('pointerdown', onBrushDown);
$('brush').addEventListener('pointermove', onBrushMove);
$('brush').addEventListener('pointerup', onBrushUp);
$('zoomIn').addEventListener('click', () => zoomBy(0.62));
$('zoomOut').addEventListener('click', () => zoomBy(1.6));
$('zoomReset').addEventListener('click', () => { resetZoom(); drawChart(); });
document.addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && !e.target.closest('#fig')) onLeave(); });
addEventListener('keydown', e => {
  if (e.target.closest('input,textarea,select,dialog')) return;
  if (e.key === '+' || e.key === '=') zoomBy(0.62);
  else if (e.key === '-' || e.key === '_') zoomBy(1.6);
  else if (e.key === 'Escape' && zoom) { resetZoom(); drawChart(); }
});
$('shareBtn').addEventListener('click', async () => {
  writeHash(); const url = location.href;
  const title = `${APP} · ` + S.locs.map(l=>l.name).join(' vs ');
  try { if (navigator.share && matchMedia('(pointer:coarse)').matches) { await navigator.share({title, text:$('headline').textContent, url}); return; } } catch(e){ if (e.name==='AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Link copiado: incluye lugares, modelos y días'); } catch { prompt('Copiá el link', url); }
});
function syncSrcUI(){
  $('togOm').checked = S.om; $('togWg').checked = S.wg;
  $('srcOm').setAttribute('aria-pressed', S.om); $('srcWg').setAttribute('aria-pressed', S.wg);
  $('proxy').disabled = !S.wg; $('proxy').style.opacity = S.wg ? 1 : .5;
  for (const b of $('fdays').querySelectorAll('button')) b.setAttribute('aria-pressed', +b.dataset.n === S.fdays);
}
function setSrc(key, on){
  S[key] = !!on;
  if (!S.om && !S.wg) { S[key] = true; toast('Dejá al menos una fuente prendida'); }
  pref.set('om', S.om); pref.set('wg', S.wg);
  syncSrcUI();
  const loaded = S.locs.some(l => DATA.get(locKey(l))?.models?.some(m => m.src===key));
  if (S[key] && !loaded) load(true);
  else render();
}
$('togOm').addEventListener('change', e => setSrc('om', e.target.checked));
$('togWg').addEventListener('change', e => setSrc('wg', e.target.checked));
$('srcOm').addEventListener('click', () => setSrc('om', !S.om));
$('srcWg').addEventListener('click', () => setSrc('wg', !S.wg));
$('proxy').addEventListener('change', e => {
  const v = e.target.value.trim();
  if (/^\d+$/.test(v)) {
    toast('Eso parece un id de spot: va en el buscador, no en el proxy');
    e.target.value = S.proxy || '';
    return;
  }
  S.proxy = v; pref.set('proxy', S.proxy); if (S.wg && S.locs.length) load(true);
});
$('fdays').addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (!b || +b.dataset.n === S.fdays) return;
  S.fdays = +b.dataset.n; S.range = null; syncSrcUI(); load(); });
let rz; const ro = new ResizeObserver(()=>{ cancelAnimationFrame(rz); rz = requestAnimationFrame(drawChart); }); ro.observe($('chart'));

/* ---------- burbuja: qué es cada modelo ---------- */
const MODEL_INFO = [
  [/^promedio/i,   'El promedio de los modelos que tenés prendidos: casi nunca es el que más acierta un día puntual, pero a la larga es el más confiable.'],
  [/zephr/i,       'Zephr-HD es el modelo propio de Windguru con celdas de ~3 km: ve tormentas y efectos del relieve muy finos, pero solo mira unos 2–3 días adelante.'],
  [/wrf/i,         'WRF es un modelo regional (~12 km) que Windguru corre por su cuenta: suma detalle local para los próximos ~3 días.'],
  [/ifs|ecmwf/i,   'ECMWF (IFS), el centro europeo: considerado el más preciso del mundo, mira unos 10–15 días adelante con celdas de ~9 a 25 km.'],
  [/gdps|gem/i,    'GEM/GDPS, de Canadá: global de ~15 km y unos 10 días de alcance; aporta otra mirada, con precisión media.'],
  [/gfs/i,         'GFS, de EE. UU. (NOAA): global de ~13 km que llega a 16 días; bueno para ver la tendencia, más flojo con tormentas puntuales.'],
  [/icon/i,        'ICON, del servicio alemán (DWD): global de ~13 km con unos 7 días de alcance; suele andar muy bien con la lluvia.'],
  [/arpege|meteofrance/i, 'ARPEGE, de Météo-France: global con más detalle sobre Europa; mira unos 4 días y por acá es de precisión media.'],
  [/ukmo/i,        'UKMO, del servicio británico (Met Office): global de ~10 km y unos 7 días; de los más precisos junto con el europeo.'],
  [/jma/i,         'JMA, de Japón: global de ~20 km con unos 11 días de alcance; más grueso, sirve sobre todo para contrastar.'],
];
function modelInfo(name){
  const hit = MODEL_INFO.find(([re]) => re.test(name));
  return hit ? hit[1] : 'Un modelo numérico que simula la atmósfera para estimar la lluvia; compararlo con los demás ayuda a ver cuánto consenso hay.';
}
function showBubble(btn){
  const b = $('bubble');
  if (b._for === btn && b.classList.contains('on')) return hideBubble();
  const name = btn.dataset.info.replace(' · OM',' · Open-Meteo').replace(' · WG',' · Windguru');
  b.innerHTML = `<b>${esc(name)}</b>${esc(modelInfo(btn.dataset.info))}`;
  b._for = btn; b._y = scrollY; b.classList.add('on');
  const r = btn.getBoundingClientRect(), bw = b.offsetWidth, bh = b.offsetHeight;
  const left = Math.max(10, Math.min(innerWidth - bw - 10, r.left));
  const below = r.bottom + bh + 14 < innerHeight;
  b.style.left = left + 'px';
  b.style.top = (below ? r.bottom + 10 : r.top - bh - 10) + 'px';
  b.classList.toggle('up', !below);
  b.style.setProperty('--ax', Math.max(14, Math.min(bw - 14, r.left + 22 - left)) + 'px');
}
function hideBubble(){ const b = $('bubble'); b.classList.remove('on'); b._for = null; }
$('tables').addEventListener('click', e => { const btn = e.target.closest('.mname'); if (btn) { e.stopPropagation(); showBubble(btn); } });
document.addEventListener('click', e => { if (!e.target.closest('#bubble')) hideBubble(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideBubble(); });
$('tables').addEventListener('scroll', hideBubble, {capture:true, passive:true});

/* barra superior sólida al scrollear */
let ticking = false;
addEventListener('scroll', () => { if (ticking) return; ticking = true; requestAnimationFrame(() => {
  $('appbar').classList.toggle('solid', scrollY > 60); ticking = false; }); onLeave(); if ($('bubble')._for && Math.abs(scrollY - $('bubble')._y) > 40) hideBubble(); }, {passive:true});

/* offline */
const syncOnline = () => document.body.classList.toggle('is-offline', !navigator.onLine);
addEventListener('online', () => { syncOnline(); load(); }); addEventListener('offline', syncOnline); syncOnline();

/* PWA: instalación */
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let deferred = null;
if (standalone) $('installBox').hidden = true;
else if (isIOS) $('installTxt').innerHTML = 'En Safari tocá <b>Compartir</b> <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:-2px"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg> y después <b>Agregar a inicio</b>.';
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('installBtn').hidden = false;
  $('installTxt').innerHTML = '<button class="btn" id="installBtn2">Instalar SeeDrops</button>';
  $('installBtn2').addEventListener('click', doInstall); });
async function doInstall(){ if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred=null; $('installBtn').hidden = true; }
$('installBtn').addEventListener('click', doInstall);
addEventListener('appinstalled', () => { $('installBtn').hidden = true; $('installBox').hidden = true; toast('SeeDrops instalada'); });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(()=>{});

$('hint').textContent = matchMedia('(pointer:coarse)').matches
  ? 'Deslizá el dedo sobre el gráfico para ver cada hora. Pellizcá para hacer zoom y usá la barra de abajo para moverte.'
  : 'Pasá el mouse para ver cada hora. Rueda para hacer zoom, arrastrá para recortar un tramo y doble clic para volver.';

/* inicio */
try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('g:mix:')) localStorage.removeItem(k); } } catch {} // caché vieja de Garúa
S.proxy = pref.get('proxy','');
if (/^\d+$/.test(S.proxy)) { S.proxy = ''; pref.set('proxy', ''); }
$('proxy').value = S.proxy;
$('proxy').placeholder = onLocalHost() ? 'vacío = /wg-proxy' : 'https://….workers.dev';
const savedOm = pref.get('om', null), savedWg = pref.get('wg', null);
if (typeof savedOm === 'boolean') S.om = savedOm;
if (typeof savedWg === 'boolean') S.wg = savedWg;
if (!readHash()) { const last = pref.get('last',''); if (last) { history.replaceState(null,'',last); readHash(); } }
if (!pref.get('src2', false)) { S.om = true; S.wg = true; pref.set('om', true); pref.set('wg', true); pref.set('src2', true); }
if (!S.locs.length) S.locs = defaultLocs();
S.locs = S.locs.filter(l => l && ((isFinite(l.lat)&&isFinite(l.lon)) || /^\d+$/.test(String(l.spot||''))));
if (!S.locs.length) S.locs = defaultLocs();
for (const l of S.locs) {
  const d = DEFAULT_LOCS.find(x => x.name === l.name || (l.spot && x.spot === String(l.spot)));
  if (d && !l.sub) l.sub = d.sub;
}
syncSrcUI();
renderHero();
load();
}
