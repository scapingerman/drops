// Proxy mínimo para Windguru (Cloudflare Worker, plan gratis).
// Windguru solo responde a pedidos que vienen desde su propio sitio, así que este worker
// agrega el Referer y devuelve el JSON con CORS abierto para la PWA.
//
// Deploy:  npm i -g wrangler && wrangler login
//          wrangler deploy worker/windguru-proxy.js --name seedrops-wg --compatibility-date 2026-11-01
// Después pegá la URL (https://seedrops-wg.<tu-usuario>.workers.dev) en Ajustes de la app.
//
// Uso personal / de equipo. Respetá los términos de Windguru; para uso comercial está su API paga.

const ALLOWED_Q = new Set(['forecast', 'forecast_spot', 'search_spots']);
const ALLOWED_ORIGINS = ['*']; // poné acá tu dominio de GitHub Pages para cerrarlo, p. ej. 'https://scapin-data.github.io'
const SAFE = {
  q: /[^\w]/g,
  id_spot: /[^\d]/g,
  id_model: /[^\d]/g,
  rundef: /[^\w.,-]/g,
  initstr: /[^\w.-]/g,
  cache_key: /[^\w.,x-]/g,
  search: /[^\p{L}\p{N}\s.'_-]/gu,
};

export default {
  async fetch(request) {
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes('*') ? '*' : (ALLOWED_ORIGINS.find(o => o === request.headers.get('Origin')) || ALLOWED_ORIGINS[0]),
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    const inUrl = new URL(request.url);
    const q = inUrl.searchParams.get('q');
    if (!ALLOWED_Q.has(q)) return new Response('q no permitido', { status: 400, headers: cors });

    const out = new URL('https://www.windguru.cz/int/iapi.php');
    for (const k of Object.keys(SAFE)) {
      const v = inUrl.searchParams.get(k);
      if (v != null) out.searchParams.set(k, v.replace(SAFE[k], '').slice(0, 80));
    }

    const r = await fetch(out, {
      headers: { Referer: 'https://www.windguru.cz/', 'User-Agent': 'Mozilla/5.0 (seedrops-pwa)' },
      cf: { cacheTtl: 900, cacheEverything: true }, // 15 min de caché en el edge
    });
    return new Response(r.body, {
      status: r.status,
      headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=900' },
    });
  },
};
