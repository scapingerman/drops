# Baja el pronóstico de Windguru de los lugares por defecto.
# GitHub Pages no puede llamar a Windguru (pide un Referer que el navegador no manda),
# así que este JSON se publica con el sitio y la app lo lee directo.
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

SPOTS = [
    ("359390", "Córdoba"),
    ("179452", "Río Cuarto"),
    ("181974", "Embalse Río Tercero"),
]
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "windguru.json"
KEEP = ("hours", "APCP1", "APCP", "WINDSPD", "GUST", "initstamp", "model_name")


def get(q):
    url = "https://www.windguru.cz/int/iapi.php?" + urllib.parse.urlencode(q)
    req = urllib.request.Request(url, headers={
        "Referer": "https://www.windguru.cz/",
        "User-Agent": "seedrops-pwa",
    })
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.load(r)


def spot_name(tab, fallback):
    header = tab.get("header") or ""
    m = re.search(r"spot-name[^>]*>(.*?)</div>", header, re.I | re.S)
    if m:
        name = re.sub(r"<[^>]*>", " ", m.group(1))
        name = re.sub(r"\s+", " ", name).strip()
        if name:
            return name
    return fallback


def main():
    spots = {}
    search = []
    for sid, fallback in SPOTS:
        info = get({"q": "forecast_spot", "id_spot": sid})
        tabs = info.get("tabs") or []
        tab = next((t for t in tabs if str(t.get("id_spot")) == sid), tabs[0])
        ids = []
        for m in tab.get("id_model_arr") or []:
            mid = int(m.get("id_model") or 0)
            if mid and mid != 100 and mid not in ids:
                ids.append(mid)
        ids = ids[:8] or [3, 45]
        opt = tab.get("options") or {}
        models = {}
        for mid in ids:
            try:
                raw = get({"q": "forecast", "id_spot": sid, "id_model": mid})
            except Exception as e:
                print("skip", sid, mid, e)
                continue
            fc = raw.get("fcst") or {}
            if not fc.get("hours"):
                continue
            slim = {k: fc.get(k) for k in KEEP}
            if not slim.get("model_name"):
                slim["model_name"] = (raw.get("wgmodel") or {}).get("model_name") or f"WG {mid}"
            models[str(mid)] = {
                "fcst": slim,
                "wgmodel": {"model_name": slim["model_name"], "initstamp": slim.get("initstamp")},
            }
        spots[sid] = {
            "info": {"tabs": [{
                "id_spot": sid,
                "lat": tab.get("lat"),
                "lon": tab.get("lon"),
                "id_model": 100,
                "id_model_arr": [{"id_model": i} for i in ids],
                "spotname": spot_name(tab, fallback),
                "options": {
                    "limit1": opt.get("limit1"),
                    "limit2": opt.get("limit2"),
                    "limit3": opt.get("limit3"),
                },
            }]},
            "models": models,
        }
        search.append({
            "id_spot": sid,
            "spotname": fallback,
            "country": "Argentina",
            "lat": tab.get("lat"),
            "lon": tab.get("lon"),
        })
        print(sid, fallback, "models", list(models))
    if not spots or any(not s["models"] for s in spots.values()):
        raise SystemExit("Windguru no devolvió modelos")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"spots": spots, "search": search}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("wrote", OUT, OUT.stat().st_size)


if __name__ == "__main__":
    main()
