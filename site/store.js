// FlatTrack 2.0 — almacenamiento en el propio repositorio de GitHub (API REST).
// Con token: lee y escribe data/*.json directamente en el repo y lanza el workflow de lectura.
// Sin token: modo solo lectura con los JSON publicados en GitHub Pages.
const GH = (() => {
  const KEY = 'flattrack.cfg';
  const detect = () => {
    const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
    const repo = location.pathname.split('/').filter(Boolean)[0];
    return m ? { owner: m[1], repo: repo || `${m[1]}.github.io` } : {};
  };
  let cfg = { branch: 'main', ...detect() };
  try { cfg = { ...cfg, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) {}

  const save = (c) => { cfg = { ...cfg, ...c }; try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} };
  const forget = () => { cfg = { branch: 'main', ...detect(), owner: cfg.owner, repo: cfg.repo }; try { localStorage.setItem(KEY, JSON.stringify({ owner: cfg.owner, repo: cfg.repo, branch: cfg.branch })); } catch (e) {} };
  const canWrite = () => !!(cfg.token && cfg.owner && cfg.repo);

  async function api(path, opts = {}) {
    const res = await fetch('https://api.github.com' + path, {
      ...opts,
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}), ...(opts.headers || {}) },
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

  async function getFile(path, fallback) {
    if (!canWrite()) {
      const res = await fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
      return { data: res.ok ? await res.json() : fallback, sha: null };
    }
    try {
      const j = await api(`${repoPath()}/contents/${path}?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`, { cache: 'no-store' });
      return { data: JSON.parse(b64decode(j.content)), sha: j.sha };
    } catch (e) {
      if (e.status === 404) return { data: fallback, sha: null };
      throw e;
    }
  }

  async function putFile(path, data, sha, message) {
    return api(`${repoPath()}/contents/${path}`, {
      method: 'PUT',
      body: JSON.stringify({ message, branch: cfg.branch, sha: sha || undefined, content: b64encode(JSON.stringify(data, null, 1) + '\n') }),
    });
  }

  // Lee, aplica `fn` y escribe; si otro proceso escribió a la vez (409/422), vuelve a leer y reintenta.
  async function mutate(path, fallback, fn, message) {
    if (!canWrite()) throw new Error('Modo solo lectura: configura tu token de GitHub (⚙).');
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
  const runs = async () => (await api(`${repoPath()}/actions/workflows/extract.yml/runs?per_page=5&t=${Date.now()}`)).workflow_runs || [];
  const check = () => api(repoPath());

  return { get cfg() { return cfg; }, save, forget, canWrite, getFile, mutate, dispatch, runs, check };
})();

// ---------- Fachada de datos usada por la web ----------
const FT = (() => {
  const C = FTCore;
  const P = 'data/pisos.json', Q = 'data/revision.json';
  const load = async () => (await GH.getFile(P, [])).data || [];
  const loadQueue = async () => (await GH.getFile(Q, [])).data || [];
  const update = (id, patch, { manualKeys = [] } = {}) => GH.mutate(P, [], (list) => list.map((p) => (p.id === id
    ? { ...p, ...patch, manual: [...new Set([...(p.manual || []), ...manualKeys])] } : p)), 'FlatTrack: editar piso');
  const remove = (id) => GH.mutate(P, [], (list) => list.filter((p) => p.id !== id), 'FlatTrack: eliminar piso');
  const replaceAll = (list) => GH.mutate(P, [], () => list, 'FlatTrack: importar pisos');
  const saveReviewed = async (item, manualKeys) => {
    if (!manualKeys.includes('lat') && (manualKeys.includes('address') || manualKeys.includes('zona')) && !/^anuncio/.test(item.geoSource || '')) item.lat = item.lng = null;
    if (item.lat == null) await Geo.geocodeOne(item);
    const rid = item._rid;
    const clean = { ...item }; delete clean._rid; delete clean._existing; delete clean._queuedAt;
    const pisos = await GH.mutate(P, [], (list) => C.upsertInto(list, clean, { manualKeys, fromReview: true }), `FlatTrack: guardar ${clean.title || clean.url}`.slice(0, 120));
    const queue = rid ? await GH.mutate(Q, [], (q) => C.dequeueFrom(q, rid), 'FlatTrack: revisión completada') : null;
    return { pisos, queue };
  };
  const discard = (rid) => GH.mutate(Q, [], (q) => C.dequeueFrom(q, rid), 'FlatTrack: anuncio descartado');
  const enqueueManual = (item) => GH.mutate(Q, [], (q) => C.enqueueInto(q, item, []), 'FlatTrack: alta manual');
  return { ...C, load, loadQueue, update, remove, replaceAll, saveReviewed, discard, enqueueManual };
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
