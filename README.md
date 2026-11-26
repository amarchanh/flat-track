# FlatTrack 2.0

Control de la búsqueda de piso (alquiler, compra y habitaciones) como **web en GitHub Pages**. Pegas la URL de un anuncio, **GitHub Actions** la abre con un navegador sin interfaz, extrae los datos y te los presenta en una ventana de revisión antes de guardarlos. Una tarjeta por piso y un mapa con todos.

No hay servidor: la web es estática, los datos son dos JSON dentro del propio repositorio (`data/`) y la lectura de anuncios es un workflow.

```
Web (GitHub Pages) ──► API de GitHub ──► workflow «Leer anuncios» (Playwright + Chromium)
        ▲                                          │
        └──────── data/revision.json ◄─────────────┘   (pendientes de revisar)
                  data/pisos.json                       (pisos guardados)
```

## Despliegue (una sola vez)

1. **Crea un repositorio público** en GitHub, por ejemplo `flat-track`, vacío (sin README).
2. **Sube esta carpeta** (desde la carpeta `v2`):
   ```bash
   git init -b main
   git add .
   git commit -m "FlatTrack 2.0"
   git remote add origin https://github.com/TU-USUARIO/flat-track.git
   git push -u origin main
   ```
3. En el repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. **Actions → Publicar web → Run workflow** (o haz cualquier push). Al terminar, la web queda en `https://TU-USUARIO.github.io/flat-track/`.
5. **Crea un token fine-grained** en <https://github.com/settings/personal-access-tokens/new>:
   - *Repository access*: **Only select repositories** → `flat-track`.
   - *Permissions*: **Contents: Read and write** y **Actions: Read and write**.
   - Ponle una caducidad (por ejemplo, 90 días).
6. Abre la web, pulsa **⚙**, pega el token y **Probar y guardar**.

**El token es opcional.** Sin él (o si el token solo puede leer) la web funciona igual:

- Los cambios (estado, mensaje, visita, comentarios, datos corregidos, pisos revisados) se guardan **en ese navegador**. La etiqueta de arriba indica cuántos cambios hay solo ahí; exporta un JSON (⋯) si quieres copia.
- «＋ Añadir pisos» y «↻» abren GitHub con una **issue ya escrita** («Leer anuncios» / «Actualizar anuncios»): pulsa **Create** y el workflow lee los anuncios, los deja para revisar y cierra la issue. Solo se procesan las issues que abres tú (el dueño del repo).
- Cuando añadas un token con permiso de escritura, la etiqueta pasa a **«↑ Subir N cambio(s) a GitHub»** y con un clic se guardan en el repositorio.

## Uso

- **＋ Añadir pisos**: pega uno o varios enlaces. Se lanza el workflow (1-2 minutos); la web sigue su progreso y, al terminar, abre la **ventana de revisión** de cada anuncio: corriges lo que haga falta, ajustas la chincheta en el mini mapa y rellenas estado, mensaje enviado, visita y comentarios. **Guardar** o **Descartar**.
- **Tarjetas**: el estado, mensaje, visita y comentarios se editan en la propia tarjeta; cualquier dato extraído se corrige haciendo clic en él (queda marcado ✎ y no se sobrescribe al actualizar).
- **↻ en una tarjeta / ↻ Actualizar todos**: vuelve a leer los anuncios y anota los cambios de precio, fianza o disponibilidad.
- **Actualización automática**: el workflow relee todos los pisos activos los lunes y jueves (bloque `schedule` en `.github/workflows/extract.yml`; bórralo si no lo quieres).
- **⋯**: exportar JSON/CSV, importar JSON, recalcular ubicaciones aproximadas, añadir un piso a mano y ver las ejecuciones en GitHub Actions.

## Si una web bloquea la lectura (idealista)

Idealista y algunas otras webs tienen sistemas antibots que suelen bloquear las IPs de GitHub Actions. En ese caso la ventana de revisión se abre igualmente, marcada con el error, para que completes los datos a mano.

Alternativa: leer esos anuncios **desde tu Mac** (tu conexión doméstica se bloquea mucho menos) y subir el resultado:

```bash
npm ci && npx playwright install chromium
node scraper/extract.js --out results.json "https://www.idealista.com/inmueble/12345678/"
git pull && node scraper/apply.js --mode review results.json
git add data && git commit -m "Anuncios leídos en local" && git push
```

## Privacidad

- El repositorio es **público**: cualquiera puede ver `data/pisos.json`, incluidos estados y comentarios. No escribas datos personales de terceros (teléfonos, nombres completos) en los comentarios.
- El token se guarda solo en el `localStorage` de tu navegador. Todas tus webs de `TU-USUARIO.github.io` comparten ese almacenamiento, así que usa un token **limitado a este repositorio** y con caducidad. «Olvidar token» en ⚙ lo borra.

## Estructura

| Ruta | Qué es |
|---|---|
| `site/` | Web estática (panel, tarjetas, mapa con Leaflet, ventana de revisión) |
| `site/core.js` | Lógica de datos compartida por la web y el scraper |
| `site/store.js` | Lectura/escritura de `data/` con la API de GitHub y geocodificación |
| `scraper/extractor.js` | Extractor de anuncios (reglas por plataforma + genérico) |
| `scraper/extract.js` | Abre los anuncios con Playwright y geocodifica (Nominatim) |
| `scraper/apply.js` | Fusiona los resultados en `data/` |
| `data/pisos.json` · `data/revision.json` | Pisos guardados · pendientes de revisar |
| `.github/workflows/extract.yml` | Workflow «Leer anuncios» (manual, desde la web o programado) |
| `.github/workflows/pages.yml` | Publica `site/` + `data/` en GitHub Pages |

Plataformas: idealista, Fotocasa, Habitaclia, pisos.com, Milanuncios, yaencontre, Enalquiler, Spotahome, Atemporal, HousingAnywhere, Uniplaces, Flatio, Blueground, Ukio, Airbnb, Badi y webs de bancos (Altamira, Solvia, Haya, Servihabitat, Aliseda). Cualquier otra web pasa por el extractor genérico (JSON-LD, datos embebidos y texto).

## Límites conocidos

- Cada alta tarda 1-2 minutos (arranque del workflow e instalación de Chromium).
- Blueground y Airbnb solo muestran el precio con fechas elegidas.
- La API de contenidos de GitHub lee ficheros de hasta 1 MB: de sobra para cientos de pisos.
- Los minutos de GitHub Actions son gratuitos en repositorios públicos.
- Mapa base sin API key: Esri (Calles, Claro, Satélite) y OSM France (OpenStreetMap), con selector de capas arriba a la derecha.
