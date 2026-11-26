// FlatTrack 2.0 — almacenamiento.
//  · Sin token (o con un token que solo puede leer): los cambios se guardan en ESTE navegador (localStorage)
//    como una capa sobre los datos del repo. Los anuncios nuevos se piden abriendo una issue en GitHub.
//  · Con un token con permiso de escritura: los cambios se guardan en data/*.json del repo y se lanza el workflow.
//    Si había cambios guardados en el navegador, se pueden subir al repo con un clic.
const GH = (() => {
  const KEY = 'flattrack.cfg';
  const detect = () => {
    const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
    const repo = location.pathname.split('/').filter(Boolean)[0];
    return m ? { owner: m[1], repo: repo || `${m[1]}.github.io` } : {};
  };
  let cfg = { branch: 'main', ...detect() };
  try { cfg = { ...cfg, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) {}
  let perms = { contents: false, actions: false };

  const save = (c) => { cfg = { ...cfg, ...c }; try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} };
  const forget = () => { const { owner, repo, branch } = cfg; cfg = { owner, repo, branch }; perms = { contents: false, actions: false }; save({}); };
  const hasRepo = () => !!(cfg.owner && cfg.repo);
  const hasToken = () => !!(cfg.token && hasRepo());
  const canWrite = () => hasToken() && perms.contents;     // guardar en el repo
  const canDispatch = () => hasToken() && perms.actions;   // lanzar el workflow por API

  async function api(path, opts = {}, { auth = true } = {}) {
    const res = await fetch('https://api.github.com' + path, {
      ...opts,
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(auth && cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}), ...(opts.headers || {}) },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err = new Error(`GitHub ${res.status}: ${body.message || res.statusText}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }
  const repoPath = () => `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;

  const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), (c) => c.charCodeAt(0)));
  const b64encode = (str) => { const bytes = new TextEncoder().encode(str); let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };

  // Lectura: API de GitHub (al día; sin token también vale en repos públicos, con límite de 60 peticiones/hora)
  // y, si falla, el JSON publicado en GitHub Pages.
  async function getFile(path, fallback) {
    if (hasRepo()) {
      try {
        const j = await api(`${repoPath()}/contents/${path}?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`, { cache: 'no-store' }, { auth: hasToken() });
        return { data: JSON.parse(b64decode(j.content)), sha: j.sha };
      } catch (e) {
        if (e.status === 404) return { data: fallback, sha: null };
        if (e.status === 401) throw e;
      }
    }
    const res = await fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
    return { data: res.ok ? await res.json() : fallback, sha: null };
  }

  async function putFile(path, data, sha, message) {
    return api(`${repoPath()}/contents/${path}`, {
      method: 'PUT',
      body: JSON.stringify({ message, branch: cfg.branch, sha: sha || undefined, content: b64encode(JSON.stringify(data, null, 1) + '\n') }),
    });
  }

  // Lee, aplica `fn` y escribe en el repo; si otro proceso escribió a la vez (409/422), vuelve a leer y reintenta.
  async function mutate(path, fallback, fn, message) {
    for (let i = 0; i < 5; i++) {
      const { data, sha } = await getFile(path, fallback);
      const next = fn(data);
      if (next === data) return data;
      try { await putFile(path, next, sha, message); return next; } catch (e) {
        if (![409, 422].includes(e.status) || i === 4) throw e;
        await new Promise((r) => setTimeout(r, 600 * (i + 1)));
      }
    }
  }

  const dispatch = (urls, mode = 'review') => api(`${repoPath()}/actions/workflows/extract.yml/dispatches`, {
    method: 'POST', body: JSON.stringify({ ref: cfg.branch, inputs: { urls, mode } }),
  });
  const runs = async () => (await api(`${repoPath()}/actions/workflows/extract.yml/runs?per_page=5&t=${Date.now()}`, {}, { auth: hasToken() })).workflow_runs || [];
  const check = () => api(repoPath());

  // Enlace a una issue ya rellenada: el workflow la procesa (solo las del dueño del repo) y la cierra.
  const issueUrl = (title, body) => `https://github.com/${cfg.owner}/${cfg.repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;

  // Permisos REALES del token, sin crear commits:
  //  - Contents: PUT con un sha inválido → 409/422 si puede escribir, 403 si no.
  //  - Actions: dispatch a una rama inexistente → 422 si puede lanzar workflows, 403 si no.
  async function checkWrite() {
    const res = { contents: false, actions: false };
    if (!hasToken()) return res;
    try {
      await api(`${repoPath()}/contents/data/revision.json`, { method: 'PUT', body: JSON.stringify({ message: 'test', branch: cfg.branch, sha: '0000000000000000000000000000000000000000', content: btoa('[]') }) });
      res.contents = true;
    } catch (e) { res.contents = ![401, 403].includes(e.status); }
    try {
      await api(`${repoPath()}/actions/workflows/extract.yml/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'flattrack-permiso-inexistente' }) });
      res.actions = true;
    } catch (e) { res.actions = ![401, 403].includes(e.status); }
    return res;
  }
  async function verify() { perms = await checkWrite().catch(() => ({ contents: false, actions: false })); return perms; }

  return { get cfg() { return cfg; }, get perms() { return perms; }, save, forget, hasRepo, hasToken, canWrite, canDispatch,
    getFile, mutate, dispatch, runs, check, checkWrite, verify, issueUrl };
})();

// ---------- Capa local (cambios guardados en este navegador) ----------
const Local = (() => {
  const KEY = 'flattrack.local';
  const empty = () => ({ edits: {}, added: [], deleted: [], done: [], queueAdded: [] });
  let st = empty();
  try { st = { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) {}
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { throw new Error('El navegador no permite guardar datos (¿modo privado o almacenamiento lleno?).'); } };
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  // Lista efectiva = datos del repo + cambios locales.
  function applyPisos(remote) {
    const out = remote.filter((p) => !st.deleted.includes(p.id)).map((p) => (st.edits[p.id] ? { ...p, ...st.edits[p.id] } : p));
    for (const a of st.added) if (!out.some((p) => p.id === a.id) && !st.deleted.includes(a.id)) out.push(a);
    return out;
  }
  // Guarda como capa local la diferencia entre lo que hay en el repo y la lista nueva.
  function setPisos(remote, next) {
    const byId = new Map(remote.map((p) => [p.id, p]));
    const edits = {}, added = [];
    for (const n of next) {
      const r = byId.get(n.id);
      if (!r) { added.push(n); continue; }
      const d = {};
      for (const k of new Set([...Object.keys(r), ...Object.keys(n)])) if (!same(r[k], n[k])) d[k] = n[k];
      if (Object.keys(d).length) edits[n.id] = d;
    }
    const nextIds = new Set(next.map((p) => p.id));
    st.edits = edits; st.added = added;
    st.deleted = [...new Set([...st.deleted.filter((id) => !nextIds.has(id)), ...remote.filter((p) => !nextIds.has(p.id)).map((p) => p.id)])];
    persist();
  }
  // Un anuncio revisado se marca por «_rid@_queuedAt»: si se vuelve a leer más tarde, reaparece para revisarlo.
  const qkey = (x) => `${x._rid}@${x._queuedAt || ''}`;
  const applyQueue = (remoteQ) => [...remoteQ.filter((x) => !st.done.includes(qkey(x))), ...st.queueAdded.filter((x) => !remoteQ.some((r) => r._rid === x._rid))];
  function setQueue(remoteQ, nextQ) {
    const keep = new Set(nextQ.map(qkey));
    st.done = [...new Set([...st.done, ...applyQueue(remoteQ).filter((x) => !keep.has(qkey(x))).map(qkey)])].slice(-500);
    st.queueAdded = nextQ.filter((x) => !remoteQ.some((r) => r._rid === x._rid));
    persist();
  }
  const pending = () => Object.keys(st.edits).length + st.added.length + st.deleted.length;
  const clearPisos = () => { st.edits = {}; st.added = []; st.deleted = []; persist(); };
  const clearQueue = () => { st.queueAdded = []; st.done = []; persist(); };
  return { applyPisos, setPisos, applyQueue, setQueue, pending, clearPisos, clearQueue, get state() { return st; } };
})();

// ---------- Fachada de datos usada por la web ----------
const FT = (() => {
  const C = FTCore;
  const P = 'data/pisos.json', Q = 'data/revision.json';
  let remoteP = null, remoteQ = null;

  const load = async () => { remoteP = (await GH.getFile(P, [])).data || []; return Local.applyPisos(remoteP); };
  const loadQueue = async () => { remoteQ = (await GH.getFile(Q, [])).data || []; return Local.applyQueue(remoteQ); };

  // Toda escritura pasa por aquí: al repo si el token puede escribir; si no, a la capa local.
  async function mutatePisos(fn, message) {
    if (GH.canWrite() && !Local.pending()) return GH.mutate(P, [], fn, message).then((r) => { remoteP = r; return r; });
    if (!remoteP) await load();
    const next = fn(Local.applyPisos(remoteP));
    Local.setPisos(remoteP, next);
    if (GH.canWrite()) return uploadLocal().then(() => Local.applyPisos(remoteP));
    return next;
  }
  async function mutateQueue(fn, message) {
    if (GH.canWrite() && !Local.state.done.length && !Local.state.queueAdded.length) return GH.mutate(Q, [], fn, message).then((r) => { remoteQ = r; return r; });
    if (!remoteQ) await loadQueue();
    const next = fn(Local.applyQueue(remoteQ));
    Local.setQueue(remoteQ, next);
    return next;
  }

  // Sube al repo los cambios guardados en el navegador.
  async function uploadLocal() {
    const n = Local.pending();
    if (n) {
      remoteP = await GH.mutate(P, [], (list) => Local.applyPisos(list), `FlatTrack: subir ${n} cambio(s) hechos en el navegador`);
      Local.clearPisos();
    }
    const s = Local.state;
    if (s.done.length || s.queueAdded.length) {
      remoteQ = await GH.mutate(Q, [], (q) => Local.applyQueue(q), 'FlatTrack: sincronizar revisiones');
      Local.clearQueue();
    }
    return n;
  }

  const update = (id, patch, { manualKeys = [] } = {}) => mutatePisos((list) => list.map((p) => (p.id === id
    ? { ...p, ...patch, manual: [...new Set([...(p.manual || []), ...manualKeys])] } : p)), 'FlatTrack: editar piso');
  const remove = (id) => mutatePisos((list) => list.filter((p) => p.id !== id), 'FlatTrack: eliminar piso');
  const replaceAll = (list) => mutatePisos(() => list, 'FlatTrack: importar pisos');
  const saveReviewed = async (item, manualKeys) => {
    if (!manualKeys.includes('lat') && (manualKeys.includes('address') || manualKeys.includes('zona')) && !/^anuncio/.test(item.geoSource || '')) item.lat = item.lng = null;
    if (item.lat == null) await Geo.geocodeOne(item);
    const rid = item._rid;
    const clean = { ...item }; delete clean._rid; delete clean._existing; delete clean._queuedAt;
    const pisos = await mutatePisos((list) => C.upsertInto(list, clean, { manualKeys, fromReview: true }), `FlatTrack: guardar ${clean.title || clean.url}`.slice(0, 120));
    const queue = rid ? await mutateQueue((q) => C.dequeueFrom(q, rid), 'FlatTrack: revisión completada') : null;
    return { pisos, queue };
  };
  const discard = (rid) => mutateQueue((q) => C.dequeueFrom(q, rid), 'FlatTrack: anuncio descartado');
  const enqueueManual = (item) => mutateQueue((q) => C.enqueueInto(q, item, []), 'FlatTrack: alta manual');
  return { ...C, load, loadQueue, update, remove, replaceAll, saveReviewed, discard, enqueueManual, uploadLocal, mutatePisos, pending: Local.pending };
})();

// ---------- Geocodificación desde el navegador (Nominatim / OpenStreetMap) ----------
const Geo = (() => {
  let last = 0;
  async function geocode(params) {
    const wait = 1100 - (Date.now() - last);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const p = new URLSearchParams({ format: 'json', limit: '1', countrycodes: 'es', 'accept-language': 'es', ...params });
    try {
      const j = await fetch('https://nominatim.openstreetmap.org/search?' + p).then((r) => r.json());
      return j && j[0] ? { lat: +j[0].lat, lng: +j[0].lon, geoName: j[0].display_name } : null;
    } catch (e) { return null; }
  }
  async function geocodeOne(p) {
    if (!p || p.lat != null) return p;
    const zona = (p.zona || '').split(' · ').map((s) => s.trim()).filter(Boolean);
    const city = (p.city || zona[zona.length - 1] || 'Madrid').replace(/ capital$/i, '');
    const street = (p.address || '').replace(/,\s*\d{5}$/, '').replace(/^C\/\s*/i, 'Calle ');
    let g = null, src = '';
    if (street) { g = await geocode({ street, city }); src = 'geocodificado (calle)'; }
    if (!g && street) { g = await geocode({ q: `${street}, ${zona.join(', ')}` }); src = 'geocodificado (dirección)'; }
    if (!g && zona.length) { g = await geocode({ q: zona.join(', ') + (zona.some((z) => /madrid/i.test(z)) ? '' : ', ' + city) }); src = 'aproximado (zona)'; }
    if (g) Object.assign(p, g, { geoSource: src });
    return p;
  }
  return { geocode, geocodeOne };
})();
