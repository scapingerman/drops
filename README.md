# SeeDrops · lluvia multimodelo (PWA)

SeeDrops es una app del clima instalable en iPhone y Android. Muestra la lluvia por hora y por día de varios modelos meteorológicos en un mismo gráfico, con la curva promedio, estrellas de viento al estilo Windguru y la opción de comparar hasta 4 lugares.

## Qué hace
- **Condiciones actuales:** temperatura, sensación, viento, humedad, probabilidad de lluvia y un fondo que cambia según el cielo.
- **Pronóstico diario** con ícono, máx/mín, lluvia promedio y estrellas de viento.
- **Curvas por hora (mm/h) o por día (mm/día)**, también **acumuladas**. Cada modelo es una línea fina y el promedio es la línea gruesa.
- **Modelos:** GFS, ICON, ECMWF, GEM, ARPEGE, UKMO y JMA. Se prenden y apagan tocándolos en la leyenda, y el promedio se recalcula con los que quedan activos.
- **Estrellas:** salen del viento medio de los modelos activos (≥11 kn ★, ≥16 kn ★★, ≥22 kn ★★★).
- **Varios lugares:** se buscan por nombre y se superponen. Cada lugar tiene su color.
- **Rango de días:** tocás el primer día y después el último.
- **Compartir:** el link guarda los lugares, los modelos, la vista y los días elegidos.
- **Instalable y offline:** si no hay conexión, muestra los últimos datos descargados.

## Publicarla (GitHub Pages, gratis)
1. Creá un repo y subí esta carpeta tal cual.
2. En el repo, andá a Settings → Pages → Deploy from branch → `main` / root.
3. Pasales a tus compañeros el link `https://<usuario>.github.io/<repo>/`. Desde el celular se instala así: en Android, Chrome ofrece *Instalar app*; en iPhone, Safari → Compartir → *Agregar a inicio*. Hace falta HTTPS, y GitHub Pages lo da.

Para probarla en tu compu (incluye proxy de Windguru):

```bash
python serve.py
```

Abrí http://localhost:8000. Si solo necesitás Open-Meteo, también sirve `python3 -m http.server 8000`, pero Windguru no va a andar sin el proxy.

## Datos
- **Open-Meteo** y **Windguru** se pueden usar juntos (Ajustes → checkboxes). OM no pide clave; WG suma GFS/IFS/ICON/GDPS cuando el lugar tiene spot.
- Windguru exige un proxy (su API pide `Referer` propio):
  - **Local:** `python serve.py` → proxy en `/wg-proxy` (dejá el campo vacío en Ajustes).
  - **Producción:** desplegá `worker/windguru-proxy.js` con wrangler y pegá la URL del worker en Ajustes.

  El conector WG es experimental. Para uso comercial está su API paga.
