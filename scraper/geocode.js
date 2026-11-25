// Geocodificación con Nominatim (OpenStreetMap). Máximo 1 petición por segundo, con User-Agent identificable.
const UA = `FlatTrack/2.0 (${process.env.GITHUB_REPOSITORY ? 'https://github.com/' + process.env.GITHUB_REPOSITORY : 'uso personal'})`;
let last = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function geocode(params) {
  const wait = 1100 - (Date.now() - last);
  if (wait > 0) await sleep(wait);
  last = Date.now();
  const p = new URLSearchParams({ format: 'json', limit: '1', countrycodes: 'es', 'accept-language': 'es', ...params });
  try {
    const res = await fetch('https://nominatim.openstreetmap.org/search?' + p, { headers: { 'User-Agent': UA } });
    if (!res.ok) return null;
    const j = await res.json();
    return j && j[0] ? { lat: +j[0].lat, lng: +j[0].lon, geoName: j[0].display_name } : null;
  } catch (e) { return null; }
}

// Rellena lat/lng si faltan: calle → dirección + zona → solo zona (aproximado).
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

module.exports = { geocode, geocodeOne };
