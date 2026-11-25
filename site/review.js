// FlatTrack — formulario de revisión de un anuncio recién leído (panel y popup).
const FTReview = (() => {
  const ESTADOS = { pendiente: 'Pendiente', contactado: 'Contactado', visita: 'Visita', favorito: 'Favorito', descartado: 'Descartado', alquilado: 'Cerrado ✔' };
  const PLATFORM = (s) => ({ 'idealista.com': 'idealista', 'spotahome.com': 'Spotahome', 'atemporalmadrid.es': 'Atemporal', 'fotocasa.es': 'Fotocasa', 'habitaclia.com': 'Habitaclia', 'pisos.com': 'pisos.com', 'milanuncios.com': 'Milanuncios', 'yaencontre.com': 'yaencontre', 'enalquiler.com': 'Enalquiler', 'housinganywhere.com': 'HousingAnywhere', 'uniplaces.com': 'Uniplaces', 'flatio.es': 'Flatio', 'flatio.com': 'Flatio', 'theblueground.com': 'Blueground', 'ukio.com': 'Ukio', 'airbnb.es': 'Airbnb', 'airbnb.com': 'Airbnb', 'badi.com': 'Badi', 'altamirainmuebles.com': 'Altamira', 'solvia.es': 'Solvia', 'haya.es': 'Haya', 'servihabitat.com': 'Servihabitat', 'alisedainmobiliaria.com': 'Aliseda' }[s] || s);

  // [clave, etiqueta, tipo, ancho(1-6)]
  const FIELDS = [
    ['title', 'Título', 'text', 6],
    ['type', 'Tipo', 'type', 2], ['price', 'Precio (€)', 'number', 2], ['m2', 'm²', 'number', 2],
    ['zona', 'Zona', 'text', 3], ['address', 'Dirección', 'text', 3],
    ['rooms', 'Habitaciones', 'number', 2], ['baths', 'Baños', 'number', 2], ['advertiser', 'Anunciante', 'text', 2],
    ['available', 'Disponible', 'text', 3], ['deposit', 'Fianza', 'text', 3],
    ['fees', 'Gastos gestión', 'text', 3], ['utilities', 'Suministros', 'text', 3],
  ];
  const USERF = [
    ['estado', 'Estado', 'estado', 2], ['mensaje', 'Mensaje enviado', 'date', 2], ['visita', 'Visita', 'datetime-local', 2],
    ['comentarios', 'Comentarios', 'textarea', 6],
  ];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function input([k, label, type, w], v) {
    let ctl;
    if (type === 'type') ctl = `<select data-k="${k}">${['alquiler', 'compra', 'habitación'].map((t) => `<option value="${t}" ${v === t ? 'selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select>`;
    else if (type === 'estado') ctl = `<select data-k="${k}">${Object.entries(ESTADOS).map(([e, l]) => `<option value="${e}" ${v === e ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    else if (type === 'textarea') ctl = `<textarea data-k="${k}" rows="2" placeholder="Notas tuyas sobre el piso…">${esc(v)}</textarea>`;
    else ctl = `<input data-k="${k}" type="${type}" value="${esc(v ?? '')}" ${type === 'number' ? 'step="any"' : ''} placeholder="${type === 'text' ? 'Sin datos' : ''}">`;
    return `<label class="rv-f" style="grid-column:span ${w}"><span>${label}</span>${ctl}</label>`;
  }

  /**
   * Pinta el formulario en `root`.
   * opts: { pos: '1 de 3', withMap: bool, onSave(item, manualKeys), onDiscard() }
   */
  function render(root, item, opts = {}) {
    const ex = item._existing || {};
    const vals = { estado: ex.estado || 'pendiente', mensaje: ex.mensaje || '', visita: ex.visita || '', comentarios: ex.comentarios || '', ...item };
    if (!vals.type) vals.type = 'alquiler';
    root.innerHTML = `
      <div class="rv">
        <div class="rv-head">
          ${item.image ? `<img class="rv-img" src="${esc(item.image)}" alt="">` : '<div class="rv-img rv-noimg">🏠</div>'}
          <div class="rv-hinfo">
            <div class="rv-top"><span class="rv-src">${esc(PLATFORM(item.source))}</span>${opts.pos ? `<span class="rv-pos">${esc(opts.pos)}</span>` : ''}</div>
            <div class="rv-t">Revisa los datos antes de guardar</div>
            <a href="${esc(item.url)}" target="_blank" rel="noopener" class="rv-url">${esc(item.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 70))} ↗</a>
            ${item.error ? `<div class="rv-err">⚠ ${esc(item.error)}${/a mano/i.test(item.error) ? '' : ' Puedes rellenar los datos a mano.'}</div>` : ''}
            ${item._existing ? '<div class="rv-note">Este anuncio ya está en tu lista: al guardar se actualizarán sus datos.</div>' : ''}
          </div>
        </div>
        <div class="rv-grid">${FIELDS.map((f) => input(f, vals[f[0]])).join('')}</div>
        ${opts.withMap ? `<div class="rv-mapbox"><div class="rv-map"></div><div class="rv-geo"></div></div>` : ''}
        <div class="rv-grid rv-user">${USERF.map((f) => input(f, vals[f[0]])).join('')}</div>
        ${item.description ? `<details class="rv-desc"><summary>Descripción del anuncio</summary><div>${esc(item.description)}</div></details>` : ''}
        <div class="rv-actions">
          <button class="rv-discard" type="button">Descartar</button>
          <span class="rv-hint">Ctrl/⌘ + Enter para guardar</span>
          <button class="rv-save primary" type="button">Guardar</button>
        </div>
      </div>`;

    const img = root.querySelector('img.rv-img');
    if (img) img.onerror = () => img.replaceWith(Object.assign(document.createElement('div'), { className: 'rv-img rv-noimg', textContent: '🏠' }));

    // Mini mapa con chincheta arrastrable para corregir la ubicación
    let geo = { lat: item.lat, lng: item.lng, geoSource: item.geoSource, moved: false };
    if (opts.withMap && window.L) {
      const el = root.querySelector('.rv-map');
      const info = root.querySelector('.rv-geo');
      const has = geo.lat != null;
      const m = L.map(el, { zoomControl: false, attributionControl: false }).setView(has ? [geo.lat, geo.lng] : [40.4168, -3.7038], has ? 15 : 12);
      FTTiles.addTo(m);
      let mk = has ? L.marker([geo.lat, geo.lng], { draggable: true }).addTo(m) : null;
      const label = () => {
        info.innerHTML = geo.lat == null ? '📍 Sin ubicación: haz clic en el mapa para colocar el piso.'
          : geo.moved ? '📍 Ubicación ajustada a mano.'
          : /aprox/i.test(geo.geoSource || '') ? '📍 Ubicación <b>aproximada</b> (solo zona). Arrastra la chincheta si sabes dónde está.'
          : `📍 Ubicación: ${esc(geo.geoSource || 'anuncio')}. Arrastra la chincheta para corregirla.`;
      };
      const set = (ll) => { geo = { lat: +ll.lat.toFixed(7), lng: +ll.lng.toFixed(7), geoSource: 'manual', moved: true }; label(); };
      if (mk) mk.on('dragend', () => set(mk.getLatLng()));
      m.on('click', (e) => { if (!mk) { mk = L.marker(e.latlng, { draggable: true }).addTo(m); mk.on('dragend', () => set(mk.getLatLng())); } else mk.setLatLng(e.latlng); set(e.latlng); });
      setTimeout(() => m.invalidateSize(), 60);
      label();
    }

    const collect = () => {
      const out = { ...item };
      const manualKeys = [];
      root.querySelectorAll('[data-k]').forEach((el) => {
        const k = el.dataset.k;
        let v = el.value;
        if (el.type === 'number') v = v === '' ? null : +v;
        else v = typeof v === 'string' ? v.trim() : v;
        out[k] = v;
        const orig = k === 'type' ? (item.type || 'alquiler') : item[k] ?? (el.type === 'number' ? null : '');
        if (FTCore.EXTRACTED.includes(k) && String(orig ?? '') !== String(v ?? '')) manualKeys.push(k);
      });
      if (geo.moved) { Object.assign(out, { lat: geo.lat, lng: geo.lng, geoSource: 'manual' }); manualKeys.push('lat', 'lng', 'geoSource'); }
      if (out.mensaje && out.estado === 'pendiente') out.estado = 'contactado';
      if (out.visita && ['pendiente', 'contactado'].includes(out.estado)) out.estado = 'visita';
      delete out._existing; delete out.ok;
      out.error = '';
      return { out, manualKeys };
    };
    const save = () => { const { out, manualKeys } = collect(); opts.onSave && opts.onSave(out, manualKeys); };
    root.querySelector('.rv-save').onclick = save;
    root.querySelector('.rv-discard').onclick = () => opts.onDiscard && opts.onDiscard();
    root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } });
    const first = root.querySelector(item.title ? '[data-k="price"]' : '[data-k="title"]');
    if (first) setTimeout(() => first.focus(), 80);
  }

  return { render, ESTADOS, PLATFORM };
})();
