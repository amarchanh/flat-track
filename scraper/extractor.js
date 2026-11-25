// FlatTrack — extractor de anuncios.
// Función autocontenida: se inyecta con chrome.scripting.executeScript({func: ftExtract}).
// No puede usar variables externas. Capas: datos estructurados (JSON-LD, JSON embebido),
// reglas por plataforma y, por último, heurísticas sobre el texto visible.
function ftExtract() {
  const clean = (s) => String(s ?? '').replace(/ /g, ' ').replace(/[ \t\r]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  const one = (s) => clean(s).replace(/\n+/g, ' ');
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const txt = (s) => one($(s)?.innerText || $(s)?.textContent || '');
  const meta = (n) => $(`meta[property="${n}"],meta[name="${n}"],meta[itemprop="${n}"]`)?.content || '';
  const host = location.hostname.replace(/^www\./, '');
  const on = (...hs) => hs.some((h) => host === h || host.endsWith('.' + h) || host.startsWith(h + '.'));
  const num = (s) => {
    if (s == null || s === '') return null;
    if (typeof s === 'number') return isFinite(s) ? s : null;
    const m = String(s).replace(/(\d)[\s .](?=\d{3}\b)/g, '$1.').match(/\d[\d.,]*/);
    if (!m) return null;
    let v = m[0].replace(/[.,]$/, '');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)) v = v.replace(/,/g, '');
    else if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
    else v = v.replace(/,/g, '');
    const n = parseFloat(v);
    return isNaN(n) ? null : n;
  };
  const int = (s) => { const n = num(s); return n == null ? null : Math.round(n); };
  const firstNum = (...xs) => { for (const x of xs) { const n = typeof x === 'number' ? x : num(x); if (n != null) return n; } return null; };

  // ---------- Texto ----------
  const visible = (document.body.innerText || '').split('\n').map(one).filter(Boolean);
  const deep = [];
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|SVG|SELECT|OPTION|IFRAME|TEMPLATE)$/;
  (function walk(el) {
    for (const ch of el.children) {
      if (SKIP.test(ch.tagName)) continue;
      const blocky = [...ch.children].some((c) => /^(P|LI|DIV|SECTION|ARTICLE|UL|OL|DL|TABLE|H\d|DD|DT)$/.test(c.tagName));
      if (!blocky) {
        const t = one(ch.textContent);
        if (t && t.length < 400) deep.push(t);
        else if (t) t.split(/(?<=[.!?])\s+/).forEach((x) => x && deep.push(x));
      } else walk(ch);
    }
  })(document.body);
  const hidden = [...new Set(deep)];

  // Línea que cumple la regex; si es solo una etiqueta corta, devuelve "Etiqueta: siguiente línea".
  const find = (regexes, { src = visible, max = 200, exclude } = {}) => {
    for (const re of [].concat(regexes)) {
      for (let i = 0; i < src.length; i++) {
        const l = src[i];
        if (l.length > max || !re.test(l) || (exclude && exclude.test(l))) continue;
        const isLabel = l.length < 45 && !/\d/.test(l) && src[i + 1] && src[i + 1].length < 120;
        return isLabel ? `${l.replace(/:$/, '')}: ${src[i + 1]}` : l;
      }
    }
    return '';
  };
  // Valor de la línea siguiente a una etiqueta exacta ("Dormitorios" -> "2").
  const after = (re, src = visible) => { const i = src.findIndex((l) => re.test(l)); return i >= 0 ? src[i + 1] || '' : ''; };
  const before = (re, src = visible) => { const i = src.findIndex((l) => re.test(l)); return i > 0 ? src[i - 1] : ''; };

  // ---------- JSON-LD ----------
  const ld = [];
  const flatLd = (o) => {
    if (Array.isArray(o)) return o.forEach(flatLd);
    if (!o || typeof o !== 'object') return;
    ld.push(o);
    ['@graph', 'mainEntity', 'itemOffered', 'offers', 'about', 'containsPlace', 'object'].forEach((k) => o[k] && flatLd(o[k]));
  };
  $$('script[type="application/ld+json"]').forEach((s) => { try { flatLd(JSON.parse(s.textContent)); } catch (e) {} });
  const typeOf = (o) => [].concat(o['@type'] || []).join(',');
  const NOT_MAIN = /Organization|WebSite|WebPage|BreadcrumbList|RealEstateAgent|LocalBusiness|SearchAction|ImageObject|VideoObject|Person|Corporation/i;
  const ldMain = ld.filter((o) => !NOT_MAIN.test(typeOf(o)) || /Product|Accommodation|Apartment|Residence|House|Room|Listing/i.test(typeOf(o)));
  const ldGet = (fn, list = ldMain) => { for (const o of list) { try { const v = fn(o); if (v != null && v !== '') return v; } catch (e) {} } return null; };
  const ldGeo = ldGet((o) => o.geo && o.geo.latitude != null && o.geo) || ldGet((o) => o.latitude != null && o.longitude != null && o);
  const ldAddr = ldGet((o) => o.address && typeof o.address === 'object' && o.address);
  const ldPrice = ldGet((o) => o.price ?? o.priceSpecification?.price ?? (o.offers && (o.offers.price ?? o.offers.lowPrice)));
  const ldAgent = ld.find((o) => /RealEstateAgent/i.test(typeOf(o)))?.name || '';

  // ---------- JSON embebido (Next.js, estados iniciales, JSON.parse("...")) ----------
  const blobs = [];
  for (const s of $$('script')) {
    const t = s.textContent;
    if (!t || t.length > 6e6 || s.type === 'application/ld+json') continue;
    const tt = t.trim();
    if (/json/i.test(s.type) || /^[[{]/.test(tt)) { try { blobs.push(JSON.parse(tt)); continue; } catch (e) {} }
    const re = /JSON\.parse\((["'])((?:\\.|(?!\1).)*)\1\)/gs;
    let m;
    while ((m = re.exec(t))) {
      try {
        const lit = m[1] === '"' ? m[2] : m[2].replace(/\\'/g, "'").replace(/"/g, '\\"');
        blobs.push(JSON.parse(JSON.parse('"' + lit + '"')));
      } catch (e) {}
    }
  }
  const listingId = (location.pathname.match(/\d{5,}/g) || []).sort((a, b) => b.length - a.length)[0] || '';
  const LATK = /^(lat|latitude|latitud|.*latitud(e)?)$/i, LNGK = /^(lng|lon|long|longitude|longitud|.*longitud(e)?)$/i;
  const findInBlobs = (pred, { maxNodes = 300000 } = {}) => {
    const res = [];
    let n = 0;
    const visit = (o, inMain, depth) => {
      if (!o || typeof o !== 'object' || n++ > maxNodes || depth > 40) return;
      if (!inMain && listingId) inMain = Object.entries(o).some(([k, v]) => /^(id|propertyId|adId|ad_id|listingId|code|reference)$/i.test(k) && String(v).includes(listingId));
      if (!Array.isArray(o)) { const r = pred(o); if (r) res.push({ r, inMain, depth }); }
      for (const v of Array.isArray(o) ? o : Object.values(o)) visit(v, inMain, depth + 1);
    };
    blobs.forEach((b) => visit(b, false, 0));
    res.sort((a, b) => (b.inMain - a.inMain) || (a.depth - b.depth));
    return res[0]?.r ?? null;
  };
  const coordsOf = (o) => {
    let la = null, ln = null;
    for (const [k, v] of Object.entries(o)) {
      if (la == null && LATK.test(k) && v !== '' && !isNaN(+v)) la = +v;
      if (ln == null && LNGK.test(k) && v !== '' && !isNaN(+v)) ln = +v;
    }
    return la != null && ln != null && Math.abs(la) <= 90 && Math.abs(ln) <= 180 && la !== 0 && ln !== 0 ? { lat: la, lng: ln } : null;
  };
  const ok = (c) => c && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180 && c.lat && c.lng;

  // Coordenadas en atributos (data-params="latitude=..&longitude=..", data-lat, mapas estáticos)
  const attrCoords = () => {
    for (const el of $$('[data-lat],[data-latitude]')) {
      const c = { lat: +(el.dataset.lat ?? el.dataset.latitude), lng: +(el.dataset.lng ?? el.dataset.lon ?? el.dataset.longitude) };
      if (ok(c)) return c;
    }
    for (const el of $$('[data-params],[data-map],[data-location],img[src*="center="],img[src*="markers="],iframe[src*="maps"],a[href*="maps"]')) {
      for (const a of el.attributes) {
        const v = decodeURIComponent(a.value);
        let m = v.match(/lat(?:itude)?=(-?\d+\.\d+)[^\d-]+(?:lng|lon|longitude)=(-?\d+\.\d+)/i) ||
          v.match(/(?:center|markers|q|ll|query)=(?:[^&]*?\|)?(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})/i);
        if (m && ok({ lat: +m[1], lng: +m[2] })) return { lat: +m[1], lng: +m[2] };
      }
    }
    return null;
  };
  // Último recurso: pares lat/lng en el HTML (cualquier orden de claves).
  const htmlCoords = () => {
    const h = document.documentElement.innerHTML;
    const k1 = `["']?\\w*(?:lat|latitude|latitud)["']?\\s*[:=]\\s*["']?(-?\\d{1,2}\\.\\d{3,})["']?`;
    const k2 = `["']?\\w*(?:lng|lon|longitude|longitud)["']?\\s*[:=]\\s*["']?(-?\\d{1,3}\\.\\d{3,})["']?`;
    let m = h.match(new RegExp(k1 + '[^\\d-]{1,80}?' + k2, 'i'));
    if (m && ok({ lat: +m[1], lng: +m[2] })) return { lat: +m[1], lng: +m[2] };
    m = h.match(new RegExp(k2 + '[^\\d-]{1,80}?' + k1, 'i'));
    if (m && ok({ lat: +m[2], lng: +m[1] })) return { lat: +m[2], lng: +m[1] };
    return null;
  };

  // ---------- Resultado ----------
  const r = {
    source: host, url: location.href,
    title: one(txt('h1') || meta('og:title') || document.title),
    type: '', price: null, zona: '', address: '', city: '',
    lat: null, lng: null, geoSource: '',
    m2: null, rooms: null, baths: null,
    image: meta('og:image') || meta('twitter:image') || '',
    available: '', deposit: '', fees: '', utilities: '', advertiser: '',
    description: '', extractedAt: new Date().toISOString(), ok: true,
  };
  const setGeo = (c, src = 'anuncio') => { if (r.lat == null && c && ok(c)) { r.lat = +c.lat; r.lng = +c.lng; r.geoSource = src; } };
  if (ldGeo) setGeo({ lat: +ldGeo.latitude, lng: +ldGeo.longitude });
  if (ldAddr) {
    r.address = one(ldAddr.streetAddress || '');
    r.zona = one([ldAddr.addressLocality, ldAddr.addressRegion].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · '));
    r.city = one(ldAddr.addressLocality || '');
  }
  if (ldPrice) r.price = num(ldPrice);
  const ldName = ldGet((o) => /Product|Accommodation|Apartment|Residence|House|Room|Listing|Offer/i.test(typeOf(o)) && o.name);
  const ldDesc = ldGet((o) => o.description && o.description.length > 60 && o.description);
  const ldImg = ldGet((o) => o.image && (typeof o.image === 'string' ? o.image : o.image.url || o.image[0]?.url || o.image[0]));
  if (!r.image && typeof ldImg === 'string') r.image = ldImg;
  const ldRooms = ldGet((o) => o.numberOfBedrooms ?? o.numberOfRooms);
  const ldBaths = ldGet((o) => o.numberOfBathroomsTotal ?? o.numberOfFullBathrooms);
  const ldArea = ldGet((o) => o.floorSize && (o.floorSize.value ?? o.floorSize));

  const STREET = /^(C\/|Calle|Avda\.?|Avenida|Paseo|P\.º|Plaza|Pza\.?|Glorieta|Camino|Ronda|Travesía|Carretera|Costanilla|Cuesta|Callejón)\b/i;
  const titleZona = () => {
    for (const t of [r.title, meta('og:title'), document.title]) {
      const ms = [...String(t || '').matchAll(/\ben ([A-ZÁÉÍÓÚÑ][^|,–—]{1,40}?)(?:,\s*([A-ZÁÉÍÓÚÑ][^|,–—]{1,40}?))?(?=\s+por\b|\s+en\b|\s+de \d|,|\s*[|–—-]|$)/g)]
        .filter((m) => !STREET.test(m[1]) && !/^(alquiler|venta)\b/i.test(m[1]));
      if (ms.length) { const m = ms[ms.length - 1]; return [m[1], m[2]].filter(Boolean).map(one).join(' · '); }
    }
    return '';
  };

  // ================= Reglas por plataforma =================
  if (on('idealista.com', 'idealista.pt', 'idealista.it')) {
    r.title = txt('.main-info__title-main') || r.title;
    r.price = num(txt('.info-data-price')) ?? r.price;
    const loc = $$('#headerMap li').map((li) => one(li.innerText));
    if (loc.length) {
      const barrio = loc.find((l) => /^barrio/i.test(l));
      const distrito = loc.find((l) => /^distrito/i.test(l));
      r.address = loc[0] && !/^(barrio|distrito|urb\.)/i.test(loc[0]) ? loc[0] : '';
      r.zona = [barrio, distrito].filter(Boolean).map((s) => s.replace(/^(barrio|distrito)\s+/i, '')).join(' · ') ||
        loc.filter((l) => l !== r.address && !/capital,/i.test(l)).slice(0, 2).join(' · ');
      r.city = (loc[loc.length - 1] || '').replace(/ capital,.*$/i, '').split(',')[0];
    } else r.zona = txt('.main-info__title-minor');
    const feats = $$('.details-property_features li, .details-property-feature-one li, .details-property-feature-two li').map((e) => one(e.innerText));
    const f = (re) => feats.find((x) => re.test(x)) || '';
    r.m2 = num(f(/m²/));
    r.rooms = /sin habitaci/i.test(f(/habitaci/)) ? 0 : int(f(/habitaci|dormitor/));
    r.baths = int(f(/baño/));
    const priceBox = $$('.price-features__container li, .price-features__container p, .flex-feature').map((e) => one(e.innerText));
    r.deposit = priceBox.find((x) => /fianza|dep[óo]sito|garant/i.test(x)) || '';
    r.description = clean($('.comment')?.innerText || '').replace(/\s*Leer comentario completo\s*$/i, '');
    const pn = $('.professional-name');
    r.advertiser = pn ? [...new Set(pn.innerText.split('\n').map(one).filter(Boolean))].join(' · ') : txt('.advertiser-name');
    r.feats = feats.slice(0, 14);
    r.listingStatus = /ya no está disponible|anuncio desactivado|ha sido retirado|este anuncio ya no está publicado/i.test(document.body.innerText) ? 'retirado' : '';
  } else if (on('spotahome.com')) {
    const m = (document.title || '').match(/en alquiler en ([^(|]+?)(?:,\s*Madrid)?\s*(?:\(|\||$)/i);
    if (m) r.zona = one(m[1]);
    r.rooms = int(before(/^Dormitorios?$/)) ?? (/estudio/i.test(r.title) ? 0 : null);
    r.baths = int(before(/^Baños?$/));
    r.m2 = num(before(/^m2$/)) ?? num(find(/^Superficie:/));
    const iMes = visible.indexOf('AL MES'), iEnt = visible.indexOf('AL ENTRAR', iMes);
    if (iMes >= 0 && iEnt > iMes) {
      const blk = visible.slice(iMes + 1, iEnt), pairs = [];
      for (let i = 0; i < blk.length; i++) {
        if (/€|^(no )?incluid|^estimaci/i.test(blk[i]) || !blk[i + 1]) continue;
        pairs.push(`${blk[i]}: ${blk[i + 1]}`); i++;
      }
      r.utilities = pairs.filter((p) => !/^Alquiler mensual/i.test(p)).join(' · ');
      const aft = visible.slice(iEnt + 1, iEnt + 10);
      const di = aft.indexOf('Depósito');
      if (di >= 0) r.deposit = 'Depósito: ' + (aft.slice(di + 1, di + 4).find((x) => /€/.test(x)) || aft[di + 1]);
    }
    const fz = find(/^Fianza:/);
    if (fz) r.deposit = fz + (r.deposit ? ` (${r.deposit.replace(/^Depósito:\s*/, '')})` : '');
    const tot = num(after(/^Total a pagar por la reserva$/));
    r.fees = tot && r.price ? `Pago reserva ${tot} € = 1er mes + comisión Spotahome ≈ ${Math.round(tot - r.price)} € (según fechas)` : 'Comisión Spotahome (según fechas)';
    r.available = find(/^Disponible desde$/);
    r.advertiser = /Propietario privado|Privado ·/.test(document.body.innerText) ? 'Particular · Spotahome' : 'Profesional · Spotahome';
    r.description = one(find(/^(Spotahome ha comprobado|Este .{0,40} se encuentra)/, { max: 3000 }));
  } else if (on('atemporalmadrid.es')) {
    const zoneFromUrl = (location.pathname.split('/')[2] || '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const barrio = (r.title.match(/ en ([A-ZÁÉÍÓÚ][\wáéíóúñ ]+)$/) || [])[1] || '';
    r.zona = [barrio, zoneFromUrl].filter(Boolean).join(' · ') || r.zona;
    const sizeLine = find(/m²\s*Tamaño/);
    r.m2 = num(sizeLine);
    r.rooms = int((sizeLine.match(/(\d+)\s*Habitaci/) || [])[1]);
    r.baths = int((sizeLine.match(/(\d+)\s*Baño/) || [])[1]);
    r.available = find(/^Disponible a partir/i);
    r.deposit = find([/^Dep[óo]sito:/i, /^Fianza/i], { src: hidden });
    r.utilities = hidden.filter((l) => /^Consumos:|suministros incluidos|gastos comunitarios incluidos/i.test(l) && l.length < 200).slice(0, 3).join(' · ');
    r.fees = hidden.some((l) => /^Honorarios de agencia/i.test(l)) ? 'Honorarios de agencia + ITP (importe según fechas, ver pre-reserva)' : '';
    r.advertiser = 'Profesional · Atemporal Madrid';
    r.description = clean($$('main p').map((p) => p.innerText).filter((x) => x.length > 60).slice(0, 8).join('\n'));
  } else if (on('fotocasa.es')) {
    const e = findInBlobs((o) => o.realEstateAdDetailEntityV2 || null);
    if (e) {
      const a = e.address || {};
      setGeo(a.coordinates, a.isExact === false ? 'anuncio (aprox.)' : 'anuncio');
      r.price = num(e.price?.amount) ?? r.price;
      r.type = e.transactionTypeId === 1 ? 'compra' : '';
      r.zona = [a.neighborhood, a.district, a.municipality].filter(Boolean).filter((v, i, x) => x.indexOf(v) === i).slice(0, 2).join(' · ');
      r.city = a.locality || '';
      r.address = a.street?.name ? `${a.street.type || ''} ${a.street.name}${a.street.number ? ', ' + a.street.number : ''}`.trim() : '';
      const p = e.publisher || e.agency || {};
      r.advertiser = `${p.type === 'professional' ? 'Profesional' : 'Particular'}${p.name || p.alias ? ' · ' + (p.name || p.alias) : ''}`;
      r.description = clean(e.description || '');
      if (e.isTemporaryRental) r.available = (r.available ? r.available + ' · ' : '') + 'Alquiler temporal';
      const img = e.multimedias?.find((x) => x.type === 'image')?.url;
      if (img) r.image = img;
    }
  } else if (on('habitaclia.com')) {
    r.zona = titleZona() || r.zona;
    const i = visible.findIndex((l) => /^Anunciante (profesional|particular)$/i.test(l));
    if (i >= 0) r.advertiser = `${/particular/i.test(visible[i]) ? 'Particular' : 'Profesional'}${visible[i + 1] && visible[i + 1].length < 60 ? ' · ' + visible[i + 1] : ''}`;
    r.description = clean($('#js-detail-description, .detail-description, [class*="description"] p')?.innerText || '');
  } else if (on('milanuncios.com')) {
    const ad = findInBlobs((o) => o.ad && o.ad.id && o.ad);
    if (ad) {
      setGeo({ lat: ad.location?.geolocation?.latitude, lng: ad.location?.geolocation?.longitude });
      r.price = num(ad.price?.cashPrice?.value) ?? r.price;
      const at = (t) => (ad.attributes || []).concat(ad.tags || []).find((x) => new RegExp(t, 'i').test(x.type || x.fieldFormatted || ''));
      r.rooms = int(at('bedrooms|dormitorios')?.value ?? at('dormitorios')?.text);
      r.baths = int(at('bathrooms|baños')?.value ?? at('baños')?.text);
      r.m2 = num(at('surface|metros')?.value ?? at('metros')?.text);
      r.description = clean(ad.description || '');
      r.advertiser = `${ad.sellerType?.isPrivate ? 'Particular' : 'Profesional'}${ad.author?.name ? ' · ' + ad.author.name : ''}`;
      r.zona = [ad.location?.city?.name, ad.location?.province?.name].filter(Boolean).filter((v, i, x) => x.indexOf(v) === i).join(' · ');
      r.city = ad.location?.city?.name || '';
      if (/venta|comprar/i.test(ad.category?.name || '')) r.type = 'compra';
      if (/habitaci/i.test(ad.category?.name || '')) r.type = 'habitación';
      r.title = one(ad.title && ad.title.length > 15 ? ad.title : `${ad.category?.name || ''} · ${ad.title || ''}`);
    }
  } else if (on('pisos.com')) {
    const desc = $('.description__content, .description, #descriptionBody');
    if (desc) r.description = clean(desc.innerText);
    const og = meta('og:title').match(/ en (.+?) por /);
    if (og) r.zona = og[1].replace(/^Calle .*? en /, '');
  } else if (on('housinganywhere.com')) {
    r.price = num((meta('og:title').match(/€\s?([\d.,]+)/) || [])[1]) ?? num(find(/^Desde \d/)) ?? r.price;
    r.utilities = find(/incluye facturas|facturas incluidas|bills included|excluye facturas/i);
    r.advertiser = 'Profesional · HousingAnywhere';
  } else if (on('theblueground.com')) {
    const spec = find(/\d+\s*Bedroom.*Bath/i);
    r.rooms = int((spec.match(/(\d+)\s*Bedroom/i) || [])[1]) ?? (/studio/i.test(spec) ? 0 : null);
    r.baths = int((spec.match(/(\d+)\s*Bath/i) || [])[1]);
    r.m2 = num((spec.match(/(\d+)\s*m²/) || [])[1]);
    r.zona = visible[visible.indexOf(r.title) - 1] && /,/.test(visible[visible.indexOf(r.title) - 1]) ? visible[visible.indexOf(r.title) - 1] : r.zona;
    r.available = find(/^Available from/i);
    r.advertiser = 'Profesional · Blueground';
    const c = findInBlobs((o) => o.level2Slug && coordsOf(o));
    if (c) setGeo(c);
  } else if (on('airbnb.es', 'airbnb.com')) {
    r.advertiser = 'Airbnb';
    r.fees = 'Tarifa de servicio de Airbnb (según fechas)';
  }

  // ================= Capa genérica =================
  // Coordenadas: JSON embebido > atributos > HTML
  if (r.lat == null) setGeo(findInBlobs(coordsOf));
  if (r.lat == null) setGeo(attrCoords());
  if (r.lat == null) setGeo(htmlCoords());

  if (!r.title || r.title.length < 4) r.title = one(ldName || meta('og:title') || document.title);
  if (!r.description) r.description = clean(ldDesc || meta('og:description') || meta('description'));
  if (!r.description || r.description.length < 80) {
    const ps = $$('main p, article p, section p, [class*="escription"] p, [class*="escription"]').map((p) => clean(p.innerText)).filter((x) => x.length > 80);
    if (ps.length) r.description = ps.sort((a, b) => b.length - a.length)[0];
  }

  // Tipo de operación
  const ctx = `${r.title} ${document.title} ${meta('og:title')} ${location.pathname}`.toLowerCase();
  if (!r.type) {
    if (/(^|[\s/-])(habitaci[oó]n (privada|doble|individual|compartida|en (piso|casa|apartamento))|alquiler-habitaci|alquiler-de-habitaci|\/habitacion\/|private room|shared room|room in)/.test(ctx) || /^habitaci[oó]n\b/.test(r.title.toLowerCase())) r.type = 'habitación';
    else if (/\b(venta|comprar|en venta|for sale|vendo)\b|\/venta|\/comprar|\/sale\//.test(ctx) && !/alquiler|alquilar|rent/.test(ctx)) r.type = 'compra';
    else r.type = 'alquiler';
  }

  // Precio
  if (!r.price) {
    const cand = visible.filter((l) => l.length < 45 && /(\d[\d.,\s]*\s*€|€\s*\d)/.test(l) && !/€\s*\/\s*m|m²|m2|hipoteca|ahorra|desde \d.*\(/i.test(l));
    const vals = cand.map((l) => num(l.replace(/^[^\d]*/, ''))).filter((n) => n && n >= 100);
    r.price = r.type === 'compra' ? vals.find((n) => n >= 10000) ?? vals[0] ?? null : vals[0] ?? null;
  }
  if (!r.price) r.price = num((meta('og:title') + ' ' + document.title).match(/(\d[\d.,]*)\s*€|€\s*(\d[\d.,]*)/)?.slice(1).find(Boolean));

  // Superficie, habitaciones, baños
  const specSrc = visible.filter((l) => l.length < 80);
  const grab = (re) => { for (const l of specSrc) { const m = l.match(re); if (m) return m[1]; } return null; };
  if (r.m2 == null) r.m2 = num(ldArea) ?? num(grab(/(\d+(?:[.,]\d+)?)\s*m(?:²|2)(?!\s*\/)(?![a-z])/i)) ?? num(after(/^(Metros cuadrados|Superficie( construida)?):?$/i));
  if (r.rooms == null) {
    r.rooms = int(ldRooms) ?? int(grab(/(\d+)\s*(?:habs?\.?|habitaci(?:ón|ones)|dormitorios?|bedrooms?|beds?)(?![a-záéíóúñ])/i)) ??
      int(after(/^(Dormitorios|Habitaciones):?$/i)) ?? int((find(/^(Habitaciones|Dormitorios):\s*\d/i).match(/\d+/) || [])[0]);
    if (r.rooms == null && /\bestudio\b|\bstudio\b/i.test(r.title)) r.rooms = 0;
  }
  if (r.baths == null) r.baths = int(ldBaths) ?? int(grab(/(\d+)\s*(?:baños?|aseos?|baths?|bathrooms?)(?![a-záéíóúñ])/i)) ?? int(after(/^Baños:?$/i));

  // Zona y dirección
  if (!r.zona) r.zona = titleZona();
  if (!r.address) {
    const m = `${r.title} | ${meta('og:title')}`.match(/\b((?:C\/|Calle|Avda\.?|Avenida|Paseo|P\.º|Plaza|Pza\.?|Glorieta|Camino|Ronda|Travesía|Carretera|Costanilla|Cuesta|Callejón)\s[^,|–—]+?(?:,\s*\d+)?)(?=,|\s+en\b|\s+de \d|\s*[|–—]|$)/i);
    if (m) r.address = one(m[1]);
  }

  // Condiciones (texto visible y oculto + descripción)
  const sentences = (r.description || '').split(/\n+|(?<=[.!?])\s+/).map(one).filter((x) => x && x.length < 260);
  const pool = [...new Set([...visible, ...hidden].flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¡¿*-])/)).map(one).filter((l) => l && l.length < 220))];
  const NOISE = /garant[ií]a spotahome|protección del inquilino.*reembols|cookies|política/i;
  if (!r.deposit) r.deposit = find([/\bfianza\b/i, /\bdep[óo]sito\b/i, /security deposit|\bdeposit\b/i], { src: pool, exclude: NOISE }) || sentences.find((s) => /fianza|dep[óo]sito/i.test(s)) || '';
  if (!r.available) r.available = find([/disponible (desde|a partir)/i, /^available (from)?/i, /fecha de entrada|entrada inmediata|disponibilidad inmediata|libre desde/i], { src: pool, max: 140 }) ||
    sentences.find((s) => /disponib|entrada inmediata|a partir de/i.test(s) && !/disponible (para|en) (visitas|consultas)/i.test(s)) || '';
  if (!r.fees) r.fees = find([/honorarios|gastos de (gesti[óo]n|agencia)|comisi[óo]n de (agencia|gesti[óo]n)|sin comisi[óo]n|tasa de (reserva|gesti[óo]n)|tarifa de servicio|service fee/i], { src: pool, exclude: NOISE }) ||
    sentences.filter((s) => /honorarios|comisi[óo]n|gastos de (gesti[óo]n|agencia)|no atiendo agencias|sin agencia|no se atender[aá]n agencias/i.test(s)).slice(0, 2).join(' · ');
  if (!r.utilities) r.utilities = [...new Set([
    ...pool.filter((l) => /suministros (incluid|no incluid)|^consumos|gastos incluidos|facturas incluidas|incluye facturas|bills included|gastos de comunidad incluidos/i.test(l)).slice(0, 2),
    ...sentences.filter((s) => /gastos?[^.]{0,25}incluid|suministros|consumos|recibos|(luz|agua|wi-?fi|internet)[^.]{0,40}incluid|incluid[^.]{0,40}(luz|agua|wi-?fi|internet)|servicios dados de alta/i.test(s) && !/luz natural/i.test(s)).slice(0, 2),
  ])].slice(0, 3).join(' · ');

  // Anunciante
  if (!r.advertiser) {
    const i = visible.findIndex((l) => /^(anunciante )?(particular|profesional)$/i.test(l));
    if (i >= 0) {
      const kind = /particular/i.test(visible[i]) ? 'Particular' : 'Profesional';
      const nxt = visible[i + 1] && visible[i + 1].length < 60 && !/contact|llamar|ver tel|mensaje/i.test(visible[i + 1]) ? visible[i + 1] : '';
      r.advertiser = kind + (nxt ? ' · ' + nxt : '');
    } else if (ldAgent && !new RegExp(host.split('.')[0], 'i').test(ldAgent.replace(/\s/g, ''))) r.advertiser = 'Profesional · ' + ldAgent;
    else if (/\b(no (atiendo|se atender[aá]n) agencias|particular)\b/i.test(r.description)) r.advertiser = 'Particular';
  }
  if (!r.fees && /^Particular/.test(r.advertiser)) r.fees = 'Particular (sin agencia)';

  // Normalización final
  for (const k of ['title', 'zona', 'address', 'available', 'deposit', 'fees', 'utilities', 'advertiser']) r[k] = one(r[k]).slice(0, 400);
  r.description = clean(r.description).slice(0, 6000);
  if (r.image && r.image.startsWith('//')) r.image = 'https:' + r.image;
  if (/captcha|acceso bloqueado|access denied|attention required|just a moment|pardon our interruption/i.test(document.title)) r.ok = false;
  if (!r.price && !r.title) r.ok = false;
  return r;
}
