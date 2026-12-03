#!/usr/bin/env python3
"""Sirve SeeDrops en local e incluye el proxy de Windguru en /wg-proxy.

Uso:  python serve.py
      python serve.py 8000

Abrí http://localhost:8000 — en Ajustes, fuente Windguru; el proxy
queda en /wg-proxy por defecto (no hace falta Cloudflare para probar).
"""
from __future__ import annotations

import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ALLOWED_Q = {"forecast", "forecast_spot", "search_spots"}
WG_API = "https://www.windguru.cz/int/iapi.php"


class SeeDropsHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        # Evita que el SW / el navegador cacheen de más en desarrollo.
        if self.path.startswith("/wg-proxy"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_OPTIONS(self):
        if self.path.startswith("/wg-proxy"):
            self.send_response(204)
            self._cors()
            self.end_headers()
            return
        self.send_error(404)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.rstrip("/") == "/wg-proxy":
            return self._wg_proxy(parsed.query)
        return super().do_GET()

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")

    def _wg_proxy(self, query: str):
        qs = urllib.parse.parse_qs(query, keep_blank_values=False)
        q = (qs.get("q") or [None])[0]
        if q not in ALLOWED_Q:
            # Sin ?q=… no es un error de la app: es normal si alguien abre /wg-proxy en el navegador.
            self.send_response(200 if not q else 400)
            self._cors()
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            msg = (
                "<!doctype html><meta charset=utf-8><title>Proxy Windguru</title>"
                "<body style='font:16px system-ui;max-width:36rem;margin:2rem;line-height:1.45'>"
                "<h1>Proxy de Windguru OK</h1>"
                "<p>Esto no es la app. Abrí <a href='/'>http://localhost:8000/</a>, "
                "en Ajustes elegí fuente <b>Windguru</b> y buscá el spot por nombre.</p>"
                "<p>El proxy solo responde a pedidos con "
                "<code>?q=forecast_spot</code>, <code>forecast</code> o <code>search_spots</code>.</p>"
                "</body>"
            )
            self.wfile.write(msg.encode())
            return

        out = {k: v[0] for k, v in qs.items() if k in ("q", "id_spot", "id_model", "rundef", "initstr", "cache_key", "search") and v}
        url = WG_API + "?" + urllib.parse.urlencode(out)
        req = urllib.request.Request(
            url,
            headers={
                "Referer": "https://www.windguru.cz/",
                "User-Agent": "Mozilla/5.0 (seedrops-pwa)",
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=25) as r:
                body = r.read()
                status = r.status
                ctype = r.headers.get("Content-Type", "application/json; charset=utf-8")
        except urllib.error.HTTPError as e:
            body = e.read() or str(e.reason).encode()
            status = e.code
            ctype = e.headers.get("Content-Type", "application/json; charset=utf-8") if e.headers else "application/json; charset=utf-8"
        except Exception as e:
            self.send_response(502)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(e)}).encode())
            return

        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", ctype)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    server = ThreadingHTTPServer(("0.0.0.0", port), SeeDropsHandler)
    print(f"SeeDrops en http://localhost:{port}")
    print(f"Proxy Windguru: http://localhost:{port}/wg-proxy")
    print("Ctrl+C para cortar.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nListo.")


if __name__ == "__main__":
    main()
