// FlatTrack — panel principal (tarjetas + mapa).
const ESTADOS = FTReview.ESTADOS;
const FIELDS = [
  ['available', 'Disponible'],
  ['deposit', 'Fianza'],
  ['fees', 'Gastos gestión'],
  ['utilities', 'Suministros'],
  ['advertiser', 'Anunciante'],
  ['address', 'Dirección'],
];
const PLATFORM = FTReview.PLATFORM;
const eur = (n) => (n == null || n === '' ? '' : Number(n).toLocaleString('es-ES', { maximumFractionDigits: 0 }) + ' €');
const $ = (s, el = document) => el.querySelector(s);
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

let pisos = [];
let markers = {};
let pendingRender = false;
let firstFit = true;

// ---------- Mapa ----------
const map = L.map('map', { zoomControl: true }).setView([40.4168, -3.7038], 13);
FTTiles.addTo(map, { control: true });
const layer = L.layerGroup().addTo(map);

$('#legend').innerHTML = Object.entries(ESTADOS).map(([k, v]) => `<span><i style="background:var(--${k})"></i>${v}</span>`).join('') +
  '<span style="color:#8a5a00">- - borde discontinuo = ubicación aproximada</span>';

// ---------- Filtros ----------
const F = { text: $('#fText'), type: $('#fType'), source: $('#fSource'), estado: $('#fEstado'), hide: $('#fHide'), max: $('#fMax'), sort: $('#fSort') };
$('#fEstado').innerHTML += Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
Object.values(F).forEach((el) => el.addEventListener('input', () => render()));

document.querySelectorAll('.view button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.view button').forEach((x) => x.classList.toggle('on', x === b));
  $('#layout').className = 'layout ' + b.dataset.view;
  setTimeout(() => map.invalidateSize(), 50);
}));

function filtered() {
  const t = F.text.value.trim().toLowerCase();
  const max = parseFloat(F.max.value);
  let list = pisos.filter((p) =>
    (!F.type.value || p.type === F.type.value) &&
    (!F.source.value || p.source === F.source.value) &&
    (!F.estado.value || p.estado === F.estado.value) &&
    (!F.hide.checked || F.estado.value === 'descartado' || p.estado !== 'descartado') &&
    (!max || !p.price || p.price <= max) &&
    (!t || [p.title, p.zona, p.address, p.comentarios, p.description, p.utilities, p.fees, p.advertiser].join(' ').toLowerCase().includes(t)));
  const s = F.sort.value;
  const ppm2 = (p) => (p.price && p.m2 ? p.price / p.m2 : Infinity);
  const order = Object.keys(ESTADOS);
  const cmp = {
    order: (a, b) => (a.order ?? 0) - (b.order ?? 0),
    price: (a, b) => (a.price ?? 1e12) - (b.price ?? 1e12),
    '-price': (a, b) => (b.price ?? -1) - (a.price ?? -1),
    ppm2: (a, b) => ppm2(a) - ppm2(b),
    '-m2': (a, b) => (b.m2 ?? -1) - (a.m2 ?? -1),
    estado: (a, b) => order.indexOf(a.estado) - order.indexOf(b.estado),
  }[s];
  return list.sort(cmp);
}

// ---------- Render ----------
function depositText(p) {
  const d = p.deposit || '';
  const m = d.match(/(\d+)\s*(mes|mensualidad)/i);
  return m && p.price && !/€/.test(d) ? `${d} (${eur(m[1] * p.price)})` : d;
}

function render() {
  const active = document.activeElement;
  if (active && active.closest && active.closest('.card') && /INPUT|TEXTAREA|DD|SELECT/.test(active.tagName)) { pendingRender = true; return; }
  pendingRender = false;

  // stats + opciones de plataforma
  const sources = [...new Set(pisos.map((p) => p.source))].sort();
  const curSrc = F.source.value;
  F.source.innerHTML = '<option value="">Todas las plataformas</option>' + sources.map((s) => `<option value="${s}">${PLATFORM(s)}</option>`).join('');
  F.source.value = curSrc;

  const list = filtered();
  const activos = pisos.filter((p) => p.estado !== 'descartado');
  const prices = activos.map((p) => p.price).filter(Boolean);
  const avg = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : 0;
  $('#stats').innerHTML = `<span><b>${pisos.length}</b> pisos</span><span><b>${list.length}</b> mostrados</span>` +
    (prices.length ? `<span>Precio medio <b>${eur(avg)}</b></span><span>Rango <b>${eur(Math.min(...prices))} – ${eur(Math.max(...prices))}</b></span>` : '') +
    `<span><b>${pisos.filter((p) => p.mensaje).length}</b> contactados</span><span><b>${pisos.filter((p) => p.visita).length}</b> visitas</span>`;

  // tarjetas
  const cards = $('#cards');
  cards.innerHTML = '';
  if (!list.length) cards.innerHTML = '<div class="empty">No hay pisos que mostrar. Pulsa «＋ Añadir pisos» y pega enlaces de anuncios.</div>';
  const tpl = $('#tplCard');
  for (const p of list) cards.appendChild(cardFor(p, tpl));

  // mapa
  layer.clearLayers();
  markers = {};
  const pts = [];
  for (const p of list) {
    if (p.lat == null || p.lng == null) continue;
    const approx = /aprox/i.test(p.geoSource || '');
    const icon = L.divIcon({
      className: '', iconSize: [0, 0],
      html: `<div class="pin ${approx ? 'approx' : ''}" style="--c:var(--${p.estado})">${p.price ? eur(p.price) : '?'}</div>`,
    });
    const m = L.marker([p.lat, p.lng], { icon, riseOnHover: true, title: p.title }).addTo(layer);
    m.bindPopup(`<div class="pop">${p.image ? `<img src="${esc(p.image)}">` : ''}<b>${eur(p.price)}</b>${p.type !== 'compra' ? '/mes' : ''}<br>${esc(p.title)}<br><span style="color:#0f766e">${esc(p.zona)}</span><br>` +
      `${[p.m2 && p.m2 + ' m²', p.rooms != null && (p.rooms === 0 ? 'estudio' : p.rooms + ' hab.')].filter(Boolean).join(' · ')}<br>` +
      `<a href="${esc(p.url)}" target="_blank">Abrir anuncio ↗</a> · <a href="#" data-goto="${esc(p.id)}">Ver tarjeta</a>${approx ? '<br><i style="color:#8a5a00">Ubicación aproximada</i>' : ''}</div>`);
    m.on('mouseover', () => highlight(p.id, false));
    m.on('mouseout', () => highlight(null));
    m.on('click', () => highlight(p.id, true));
    markers[p.id] = m;
    pts.push([p.lat, p.lng]);
  }
  if (firstFit && pts.length) { map.fitBounds(pts, { padding: [40, 40], maxZoom: 15 }); firstFit = false; }
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function cardFor(p, tpl) {
  const el = tpl.content.firstElementChild.cloneNode(true);
  el.dataset.id = p.id;
  el.style.borderTopColor = `var(--${p.estado})`;
  el.classList.add('st-' + p.estado);
  if (/aprox/i.test(p.geoSource || '') || p.lat == null) el.classList.add('approx');
  const img = $('img', el);
  img.referrerPolicy = 'no-referrer';
  img.src = p.image || '';
  img.onerror = () => img.removeAttribute('src');
  $('.badge.src', el).textContent = PLATFORM(p.source);
  const tb = $('.badge.type', el);
  tb.textContent = { compra: 'Compra', 'habitación': 'Habitación' }[p.type] || 'Alquiler';
  tb.classList.add(p.type === 'habitación' ? 'room' : p.type);
  if (p.lat == null) $('.badge.geo', el).textContent = 'sin ubicación';

  const ppm2 = p.price && p.m2 ? ` <small>${(p.price / p.m2).toLocaleString('es-ES', { maximumFractionDigits: p.type === 'compra' ? 0 : 1 })} €/m²</small>` : '';
  $('.price', el).innerHTML = p.price ? `${eur(p.price)}${p.type !== 'compra' ? '<small>/mes</small>' : ''}${ppm2}` : '<small>Precio desconocido</small>';
  const sel = $('.estado', el);
  sel.innerHTML = Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  sel.value = p.estado;
  sel.style.color = `var(--${p.estado})`;
  sel.onchange = () => apply(FT.update(p.id, { estado: sel.value }));

  const a = $('.title a', el);
  a.href = p.url;
  a.textContent = p.title || p.url;
  $('.zona', el).textContent = p.zona || '';
  $('.specs', el).textContent = [p.m2 && `${p.m2} m²`, p.rooms != null && (p.rooms === 0 ? 'Estudio' : `${p.rooms} hab.`), p.baths && `${p.baths} baño${p.baths > 1 ? 's' : ''}`].filter(Boolean).join(' · ');

  const av = $('.avisos', el);
  if (p.error) av.insertAdjacentHTML('beforeend', `<div class="err">⚠ ${esc(p.error)}</div>`);
  if (p.listingStatus === 'retirado') av.insertAdjacentHTML('beforeend', '<div class="err">⚠ El anuncio parece retirado</div>');
  (p.avisos || []).forEach((w) => av.insertAdjacentHTML('beforeend', `<div>⚠ ${esc(w)}</div>`));
  (p.cambios || []).slice(-2).forEach((c) => av.insertAdjacentHTML('beforeend', `<div>↺ ${esc(c.campo)}: ${esc(c.antes)} → ${esc(c.despues)} (${new Date(c.fecha).toLocaleDateString('es-ES')})</div>`));

  const dl = $('.fields', el);
  for (const [k, label] of FIELDS) {
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd');
    dd.contentEditable = 'plaintext-only';
    dd.textContent = k === 'deposit' ? depositText(p) : (p[k] || '');
    dd.title = 'Haz clic para editar';
    if ((p.manual || []).includes(k)) dd.classList.add('manual');
    dd.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); dd.blur(); } });
    dd.addEventListener('blur', () => {
      const v = dd.textContent.trim();
      const orig = k === 'deposit' ? depositText(p) : (p[k] || '');
      if (v !== orig) apply(FT.update(p.id, { [k]: v }, { manualKeys: [k] }));
      else if (pendingRender) setTimeout(render, 0);
    });
    dl.append(dt, dd);
  }

  // Campos del usuario
  const chk = $('.mensaje-chk', el), md = $('.mensaje-date', el);
  chk.checked = !!p.mensaje;
  md.value = /^\d{4}-\d{2}-\d{2}$/.test(p.mensaje) ? p.mensaje : '';
  md.disabled = !chk.checked;
  chk.onchange = () => apply(FT.update(p.id, { mensaje: chk.checked ? new Date().toISOString().slice(0, 10) : '', estado: chk.checked && p.estado === 'pendiente' ? 'contactado' : p.estado }));
  md.onchange = () => apply(FT.update(p.id, { mensaje: md.value || new Date().toISOString().slice(0, 10) }));
  const vis = $('.visita', el);
  vis.value = p.visita || '';
  vis.onchange = () => apply(FT.update(p.id, { visita: vis.value, estado: vis.value && ['pendiente', 'contactado'].includes(p.estado) ? 'visita' : p.estado }));
  const com = $('.comentarios', el);
  com.value = p.comentarios || '';
  com.onblur = () => { if (com.value !== (p.comentarios || '')) apply(FT.update(p.id, { comentarios: com.value })); else if (pendingRender) render(); };

  const desc = $('.desc', el);
  if (p.description) $('.desc-text', el).textContent = p.description; else desc.remove();

  $('.meta', el).textContent = `Leído ${new Date(p.extractedAt).toLocaleDateString('es-ES')}`;
  $('.b-map', el).onclick = () => focusMarker(p.id);
  $('.b-refresh', el).onclick = () => runExtraction([p.url], 'refresh');
  $('.b-del', el).onclick = () => { if (confirm(`¿Eliminar «${p.title || p.url}» de la lista?`)) apply(FT.remove(p.id)); };
  el.addEventListener('mouseenter', () => highlightMarker(p.id, true));
  el.addEventListener('mouseleave', () => highlightMarker(p.id, false));
  return el;
}

function highlightMarker(id, on) {
  const m = markers[id];
  const pin = m && m.getElement() && m.getElement().querySelector('.pin');
  if (pin) pin.classList.toggle('hl', on);
  if (m) m.setZIndexOffset(on ? 1000 : 0);
}
function highlight(id, scroll = true) {
  document.querySelectorAll('.card.hl').forEach((c) => c.classList.remove('hl'));
  if (!id) return;
  const c = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  if (c) { c.classList.add('hl'); if (scroll) c.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}
function focusMarker(id) {
  const m = markers[id];
  if (!m) return;
  map.setView(m.getLatLng(), Math.max(map.getZoom(), 15), { animate: true });
  m.openPopup();
}
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-goto]');
  if (g) { e.preventDefault(); highlight(g.dataset.goto); }
});
document.addEventListener('focusout', () => setTimeout(() => { if (pendingRender) render(); }, 0));

// ---------- Acciones ----------
const PERM_HELP = 'Edita el token en github.com/settings/personal-access-tokens → Repository permissions → Contents y Actions: «Read and write».';
function explain(e) {
  if (e && e.status === 403) return `GitHub ha rechazado el cambio: el token no tiene permiso de escritura. ${PERM_HELP}`;
  if (e && e.status === 401) return 'El token no es válido o ha caducado. Vuelve a pegarlo en ⚙.';
  return (e && e.message) || String(e);
}
function showStatus(t, { busy = false, html = false, error = false } = {}) {
  const s = $('#status');
  s.hidden = !t;
  s.classList.toggle('busy', busy);
  s.classList.toggle('err', error || /^✖/.test(t || ''));
  if (html) s.innerHTML = t; else s.textContent = t || '';
}
// Aplica el resultado de una escritura en el repo (lista nueva de pisos) y repinta.
async function apply(promise) {
  try {
    const r = await promise;
    if (Array.isArray(r)) { pisos = r; render(); }
    applyMode();
    return r;
  } catch (e) {
    showStatus('✖ No se ha guardado. ' + explain(e), { error: true });
    pendingRender = false;
    render(); // la tarjeta vuelve a mostrar lo que hay realmente guardado
  }
}

// Lanza el workflow «Leer anuncios» y sigue su progreso hasta que termina.
let watching = null;
async function runExtraction(urls, mode = 'review') {
  if (!GH.canDispatch()) {
    // Sin token con permiso: se abre una issue ya rellenada; al enviarla, el workflow lee los anuncios y la cierra.
    if (!GH.hasRepo()) return openSettings();
    const title = mode === 'refresh' ? 'Actualizar anuncios' : 'Leer anuncios';
    window.open(GH.issueUrl(title, urls.join('\n')), '_blank', 'noopener');
    showStatus('Se ha abierto GitHub con la petición ya escrita: pulsa «Create» (o «Submit new issue»). GitHub Actions leerá los anuncios en 1-2 minutos y aparecerán aquí para revisarlos.', { busy: true });
    watchRuns(Date.now(), mode, 20000);
    return;
  }
  try {
    const started = Date.now();
    await GH.dispatch(urls.join('\n'), mode);
    const n = urls[0] === '*' ? 'todos los' : urls.length;
    showStatus(`GitHub Actions está leyendo ${n} anuncio(s)${mode === 'refresh' ? ' para actualizarlos' : ''}… suele tardar 1-2 minutos.`, { busy: true });
    watchRuns(started, mode);
  } catch (e) { showStatus('✖ No se pudo lanzar el workflow. ' + explain(e), { error: true }); }
}
function watchRuns(since, mode, every = 8000) {
  clearInterval(watching);
  let tries = 0;
  const maxTries = Math.round(16 * 60000 / every);
  watching = setInterval(async () => {
    tries++;
    try {
      const run = (await GH.runs()).find((r) => new Date(r.created_at).getTime() >= since - 60000);
      if (run) {
        const link = `<a href="${run.html_url}" target="_blank" rel="noopener">ver ejecución ↗</a>`;
        if (run.status !== 'completed') showStatus(`GitHub Actions: ${run.status === 'queued' ? 'en cola' : 'leyendo anuncios'}… (${link})`, { busy: true, html: true });
        else {
          clearInterval(watching);
          if (run.conclusion === 'success') {
            showStatus(mode === 'refresh' ? 'Pisos actualizados.' : 'Anuncios leídos: revísalos antes de guardarlos.');
            await reloadAll();
          } else showStatus(`✖ El workflow terminó con error (${run.conclusion}). ${link}`, { html: true });
        }
      }
    } catch (e) { /* reintenta en la siguiente vuelta */ }
    if (tries > maxTries) { clearInterval(watching); showStatus('No he visto terminar la lectura. Si enviaste la petición, recarga la página en un rato.'); }
  }, every);
}

$('#btnAdd').onclick = () => { const b = $('#addBox'); b.hidden = !b.hidden; if (!b.hidden) $('#addUrls').focus(); };
$('#btnAddGo').onclick = () => {
  const urls = $('#addUrls').value.split(/\s+/).filter((u) => /^https?:\/\//.test(u));
  if (!urls.length) return showStatus('Pega al menos un enlace que empiece por http.');
  $('#addUrls').value = '';
  $('#addBox').hidden = true;
  runExtraction(urls, 'review');
};
$('#btnRefreshAll').onclick = () => {
  if (confirm('GitHub Actions volverá a leer todos los anuncios activos (no los descartados ni cerrados). Lo que hayas editado a mano se mantiene. ¿Continuar?')) runExtraction(['*'], 'refresh');
};
$('#btnMore').onclick = (e) => { e.stopPropagation(); $('#moreMenu').hidden = !$('#moreMenu').hidden; };
document.addEventListener('click', () => { $('#moreMenu').hidden = true; });
$('#btnGeocode').onclick = async () => {
  showStatus('Recalculando ubicaciones aproximadas…', { busy: true });
  const list = pisos.map((p) => ({ ...p }));
  let n = 0;
  for (const p of list) {
    if (p.lat != null && /^anuncio|manual/.test(p.geoSource || '')) continue;
    if ((p.manual || []).includes('lat')) continue;
    const before = { lat: p.lat, lng: p.lng, geoSource: p.geoSource };
    p.lat = p.lng = null;
    await Geo.geocodeOne(p);
    if (p.lat == null) Object.assign(p, before); else n++;
  }
  await apply(FT.mutatePisos((cur) => cur.map((c) => { const u = list.find((x) => x.id === c.id); return u ? { ...c, lat: u.lat, lng: u.lng, geoSource: u.geoSource, geoName: u.geoName } : c; }), 'FlatTrack: recalcular ubicaciones'));
  showStatus(`Ubicaciones recalculadas (${n}).`);
};
$('#btnManual').onclick = async () => {
  const url = prompt('Enlace del anuncio (o deja en blanco si no tiene):', '') ;
  if (url === null) return;
  const item = { url: url.trim() || `https://manual.flattrack/${Date.now()}`, source: url.trim() ? new URL(url.trim()).hostname.replace(/^www\./, '') : 'manual', title: '' };
  revQueue = await FT.enqueueManual(item);
  showReview();
};

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 10);
$('#btnExport').onclick = () => download(`flattrack-${stamp()}.json`, JSON.stringify(pisos, null, 2), 'application/json');
$('#btnCsv').onclick = () => {
  const cols = [['url', 'URL'], ['zona', 'Zona'], ['price', 'Precio'], ['mensaje', 'Mensaje enviado'], ['available', 'Disponible'], ['visita', 'Visita'],
    ['deposit', 'Fianza'], ['fees', 'Gastos gestión'], ['utilities', 'Suministros'], ['comentarios', 'Comentarios'], ['estado', 'Estado'], ['title', 'Título'],
    ['address', 'Dirección'], ['m2', 'm²'], ['rooms', 'Habitaciones'], ['type', 'Tipo'], ['source', 'Plataforma'], ['advertiser', 'Anunciante']];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + [cols.map((c) => q(c[1])).join(';'), ...filtered().map((p) => cols.map(([k]) => q(k === 'deposit' ? depositText(p) : p[k])).join(';'))].join('\n');
  download(`flattrack-${stamp()}.csv`, csv, 'text/csv');
};
$('#fileImport').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data)) throw new Error('El archivo no contiene una lista de pisos');
    const merge = confirm('Aceptar = combinar con la lista actual · Cancelar = reemplazar la lista actual');
    const byId = new Map((merge ? pisos : []).map((p) => [p.id, p]));
    data.forEach((p) => byId.set(FT.keyOf(p.url), FT.normalize({ ...byId.get(FT.keyOf(p.url)), ...p })));
    await apply(FT.replaceAll([...byId.values()]));
    showStatus(`Importados ${data.length} pisos.`);
  } catch (err) { showStatus('✖ ' + err.message); }
  e.target.value = '';
};

// ---------- Revisión de anuncios recién leídos ----------
let revQueue = [];
let revOpen = null;
function showReview() {
  const bg = $('#modalBg');
  if (!revQueue.length) { bg.hidden = true; revOpen = null; return; }
  const cur = revQueue.find((x) => x._rid === revOpen);
  if (cur) { const pos = $('#modal .rv-pos'); if (pos) pos.textContent = `${revQueue.indexOf(cur) + 1} de ${revQueue.length}`; return; }
  const item = revQueue[0];
  revOpen = item._rid;
  bg.hidden = false;
  FTReview.render($('#modal'), item, {
    pos: `1 de ${revQueue.length}`,
    withMap: true,
    onSave: async (out, manualKeys) => {
      const btn = $('#modal .rv-save'); btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        const r = await FT.saveReviewed(out, manualKeys);
        pisos = r.pisos; revQueue = r.queue || revQueue.filter((x) => x._rid !== item._rid);
        revOpen = null; firstFit = false;
        render(); showReview();
        showStatus(`Guardado${GH.canWrite() ? '' : ' en este navegador'}: ${out.title || out.url}`);
      } catch (e) { btn.disabled = false; btn.textContent = 'Guardar'; showStatus('✖ No se ha guardado. ' + explain(e), { error: true }); }
    },
    onDiscard: async () => {
      try { revQueue = await FT.discard(item._rid); } catch (e) { showStatus('✖ ' + explain(e), { error: true }); return; }
      revOpen = null; showReview(); applyMode();
    },
  });
}

// ---------- Acceso: inicio de sesión y configuración ----------
const lock = (on, intro) => {
  document.body.classList.toggle('locked', on);
  $('#loginBg').hidden = !on;
  if (intro) $('#loginIntro').textContent = intro;
  if (on) setTimeout(() => $('#loginUser').focus(), 50);
};

$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  const msg = $('#loginMsg'), btn = $('#loginGo');
  msg.className = 'cfg-msg'; msg.textContent = 'Comprobando…'; btn.disabled = true;
  try {
    const blob = await Auth.load();
    if (!blob) throw new Error('Aún no hay acceso configurado. Pulsa «Configurar el acceso (primera vez)».');
    const secret = await Auth.open(blob, $('#loginUser').value, $('#loginPass').value);
    GH.save({ token: secret.token, ...(secret.owner ? { owner: secret.owner, repo: secret.repo, branch: secret.branch || 'main' } : {}) });
    const w = await GH.verify();
    if (!w.contents) { GH.forget(); throw new Error(`El token guardado ya no puede escribir (¿caducado o sin permisos?). Vuelve a configurar el acceso con un token nuevo. ${PERM_HELP}`); }
    $('#loginPass').value = ''; msg.textContent = '';
    await afterLogin();
  } catch (err) { msg.className = 'cfg-msg err'; msg.textContent = '✖ ' + (err.status === 401 ? 'El token guardado ha caducado: vuelve a configurar el acceso.' : err.message); }
  btn.disabled = false;
};
$('#loginSetup').onclick = () => openSettings();
$('#btnLogout').onclick = () => { if (confirm('¿Cerrar sesión en este navegador?')) { GH.forget(); clearInterval(watching); lock(true, 'Sesión cerrada. Inicia sesión para continuar.'); } };

function openSettings() {
  const c = GH.cfg;
  $('#cfgOwner').value = c.owner || ''; $('#cfgRepo').value = c.repo || ''; $('#cfgBranch').value = c.branch || 'main';
  $('#cfgToken').value = c.token || ''; $('#cfgUser').value = ''; $('#cfgPass').value = ''; $('#cfgPass2').value = '';
  $('#cfgMsg').textContent = ''; $('#cfgMsg').className = 'cfg-msg';
  $('#settingsBg').hidden = false;
}
$('#btnSettings').onclick = openSettings;
$('#cfgClose').onclick = () => { $('#settingsBg').hidden = true; };
$('#cfgSave').onclick = async () => {
  const msg = $('#cfgMsg'), btn = $('#cfgSave');
  const user = $('#cfgUser').value.trim(), pass = $('#cfgPass').value, token = $('#cfgToken').value.trim();
  const fail = (t) => { msg.className = 'cfg-msg err'; msg.textContent = '✖ ' + t; btn.disabled = false; };
  if (!token) return fail('Pega el token de GitHub.');
  if (!user || !pass) return fail('Elige usuario y contraseña.');
  if (pass !== $('#cfgPass2').value) return fail('Las contraseñas no coinciden.');
  btn.disabled = true; msg.className = 'cfg-msg'; msg.textContent = 'Comprobando el token…';
  GH.save({ owner: $('#cfgOwner').value.trim(), repo: $('#cfgRepo').value.trim(), branch: $('#cfgBranch').value.trim() || 'main', token });
  try {
    await GH.check();
    const w = await GH.verify();
    if (!w.contents || !w.actions) {
      const faltan = [!w.contents && 'Contents', !w.actions && 'Actions'].filter(Boolean).join(' y ');
      GH.forget();
      return fail(`El token no puede escribir en ${faltan}. ${PERM_HELP}`);
    }
    msg.textContent = 'Cifrando y guardando el acceso…';
    const c = GH.cfg;
    await Auth.publish(await Auth.seal(token, user, pass, { owner: c.owner, repo: c.repo, branch: c.branch }));
    const weak = pass.length < 12 || /^(\d+|[a-z]+)\W?$/i.test(pass);
    msg.className = 'cfg-msg ok';
    msg.textContent = `✔ Acceso creado. Ya puedes iniciar sesión con «${user}» en cualquier navegador (la web se republica en ~1 minuto).` +
      (weak ? ' ⚠ La contraseña es débil: como data/auth.json es público, alguien podría adivinarla y obtener el token. Usa una más larga si puedes.' : '');
    btn.disabled = false;
    await afterLogin();
  } catch (e) { if (!GH.canWrite()) GH.forget(); fail(explain(e)); }
};

// Tras iniciar sesión: sube lo que hubiera guardado en este navegador y carga los datos.
async function afterLogin() {
  lock(false);
  applyMode();
  if (FT.pending()) {
    showStatus('Subiendo al repositorio los cambios guardados antes en este navegador…', { busy: true });
    try { const n = await FT.uploadLocal(); showStatus(`✔ ${n} cambio(s) de este navegador subidos al repositorio.`); } catch (e) { showStatus('✖ No se pudieron subir los cambios locales. ' + explain(e), { error: true }); }
  } else showStatus('');
  applyMode();
  await reloadAll();
  try { const run = (await GH.runs()).find((r) => r.status !== 'completed'); if (run) watchRuns(new Date(run.created_at).getTime(), 'review'); } catch (e) {}
}
function applyMode() {
  const local = !GH.canWrite();
  const n = FT.pending();
  const badge = $('#roBadge');
  badge.hidden = !local && !n;
  badge.classList.toggle('sync', GH.canWrite() && n > 0);
  badge.textContent = GH.canWrite() && n ? `↑ Subir ${n} cambio(s) a GitHub` : n ? `Guardado en este navegador · ${n} cambio(s)` : 'Guardado en este navegador';
  badge.title = GH.canWrite() ? 'Sube al repositorio los cambios que hiciste sin token' : 'Sin token con permiso de escritura, los cambios se guardan en este navegador. Exporta un JSON (⋯) para tener copia, o añade un token en ⚙ para subirlos al repositorio.';
  const c = GH.cfg;
  $('#lnkActions').href = c.owner && c.repo ? `https://github.com/${c.owner}/${c.repo}/actions/workflows/extract.yml` : '#';
}

// ---------- Carga y sincronización ----------
async function reloadAll() {
  try {
    const [p, q] = await Promise.all([FT.load(), FT.loadQueue()]);
    pisos = p; revQueue = q;
    if (!revQueue.some((x) => x._rid === revOpen)) revOpen = null;
    render(); showReview();
  } catch (e) { showStatus('✖ No se pudieron cargar los datos: ' + e.message + (e.status === 401 ? ' (revisa el token en ⚙)' : '')); }
}
// Si hay cambios hechos desde otro dispositivo, se recogen al volver a la pestaña.
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('#modalBg').hidden && $('#settingsBg').hidden && $('#loginBg').hidden) reloadAll(); });

$('#roBadge').onclick = async () => {
  if (!GH.canWrite() || !FT.pending()) return;
  showStatus('Subiendo cambios al repositorio…', { busy: true });
  try { const n = await FT.uploadLocal(); await reloadAll(); applyMode(); showStatus(`✔ ${n} cambio(s) subidos al repositorio.`); } catch (e) { showStatus('✖ No se pudieron subir. ' + explain(e), { error: true }); }
};

(async () => {
  // Con sesión iniciada (token descifrado guardado en este navegador) se entra directamente.
  if (GH.hasToken()) {
    const w = await GH.verify();
    if (w.contents) return afterLogin();
    GH.forget();
    return lock(true, 'Tu sesión ha caducado o el token ya no tiene permisos. Inicia sesión de nuevo.');
  }
  lock(true);
})();
