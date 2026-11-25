// FlatTrack — lógica de datos compartida por la web y el scraper (funciones puras, sin E/S).
(function (root) {
  const EXTRACTED = ['title', 'type', 'price', 'zona', 'address', 'city', 'lat', 'lng', 'geoSource', 'geoName', 'm2', 'rooms', 'baths',
    'image', 'available', 'deposit', 'fees', 'utilities', 'advertiser', 'description', 'feats', 'listingStatus', 'source'];
  const USER = ['estado', 'mensaje', 'visita', 'comentarios', 'avisos'];
  const NUMERIC = ['price', 'lat', 'lng', 'm2', 'rooms', 'baths'];
  const TYPES = ['alquiler', 'compra', 'habitación'];

  const keyOf = (url) => {
    try {
      const u = new URL(url);
      return (u.hostname.replace(/^www\./, '') + u.pathname).replace(/\/+$/, '').toLowerCase();
    } catch (e) { return String(url); }
  };

  const normalize = (p) => {
    const clean = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : s);
    const out = {
      id: p.id || keyOf(p.url),
      url: p.url,
      manual: p.manual || [],
      avisos: p.avisos || [],
      estado: p.estado || 'pendiente',
      mensaje: p.mensaje || '',
      visita: p.visita || '',
      comentarios: p.comentarios || '',
      addedAt: p.addedAt || new Date().toISOString(),
      extractedAt: p.extractedAt || p.addedAt || new Date().toISOString(),
      error: p.error || '',
      order: p.order ?? Date.now(),
      cambios: p.cambios || [],
    };
    for (const k of EXTRACTED) {
      const v = p[k];
      if (k === 'description') out[k] = typeof v === 'string' ? v.trim() : '';
      else if (k === 'feats') out[k] = Array.isArray(v) ? v : [];
      else if (NUMERIC.includes(k)) out[k] = v === '' || v == null || isNaN(+v) ? null : +v;
      else out[k] = clean(v ?? '');
    }
    if (!TYPES.includes(out.type)) out.type = 'alquiler';
    if (!out.source) out.source = keyOf(p.url).split('/')[0];
    return out;
  };

  // Inserta o actualiza un piso en la lista (devuelve una lista nueva).
  //  fromReview: lo validado por el usuario manda y manualKeys quedan protegidos.
  //  refresh (por defecto): no pisa campos manuales ni datos buenos con huecos; anota cambios de precio/fianza/disponibilidad.
  function upsertInto(pisos, data, { manualKeys = [], fromReview = false, onlyIfNew = false } = {}) {
    const list = pisos.slice();
    const id = keyOf(data.url);
    const i = list.findIndex((p) => p.id === id);
    const now = new Date().toISOString();
    if (i < 0) {
      if (data.error) return list; // un anuncio que no se pudo leer nunca crea un piso nuevo
      const n = normalize({ ...data, id, addedAt: now, order: Date.now() });
      n.manual = [...new Set(manualKeys)];
      list.push(n);
      return list;
    }
    const cur = list[i];
    if (data.error) { list[i] = { ...cur, error: data.error }; return list; }
    const next = { ...cur };
    for (const k of EXTRACTED) {
      const v = data[k];
      if (v === undefined) continue;
      if (!fromReview) {
        if ((cur.manual || []).includes(k)) continue;
        if (v === null || v === '') continue;
        if ((k === 'lat' || k === 'lng' || k === 'geoSource') && !/^anuncio/.test(data.geoSource || '') && cur.lat != null) continue;
        if (['price', 'available', 'deposit'].includes(k) && cur[k] != null && cur[k] !== '' && String(cur[k]) !== String(v)) {
          next.cambios = [...(cur.cambios || []), { campo: k, antes: cur[k], despues: v, fecha: now }].slice(-20);
        }
      }
      next[k] = v;
    }
    if (fromReview) for (const k of USER) if (data[k] !== undefined) next[k] = data[k];
    next.manual = [...new Set([...(cur.manual || []), ...manualKeys])];
    next.url = cur.url || data.url;
    next.extractedAt = now;
    next.error = '';
    list[i] = normalize(next);
    return list;
  }

  // Cola de revisión: anuncios leídos pendientes de confirmar.
  function enqueueInto(queue, item, pisos = []) {
    const q = queue.slice();
    const rid = keyOf(item.url);
    const ex = pisos.find((p) => p.id === rid);
    const entry = { ...item, _rid: rid, _queuedAt: new Date().toISOString(),
      _existing: ex ? { estado: ex.estado, mensaje: ex.mensaje, visita: ex.visita, comentarios: ex.comentarios } : null };
    const j = q.findIndex((x) => x._rid === rid);
    if (j >= 0) q[j] = entry; else q.push(entry);
    return q;
  }
  const dequeueFrom = (queue, rid) => queue.filter((x) => x._rid !== rid);

  const FTCore = { EXTRACTED, USER, TYPES, keyOf, normalize, upsertInto, enqueueInto, dequeueFrom };
  if (typeof module !== 'undefined' && module.exports) module.exports = FTCore;
  else root.FTCore = FTCore;
})(typeof self !== 'undefined' ? self : this);
