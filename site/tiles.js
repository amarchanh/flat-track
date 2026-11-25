// FlatTrack — capas de mapa base que funcionan sin API key (también desde páginas de extensión, sin Referer).
// CARTO exige clave y tile.openstreetmap.org bloquea peticiones sin Referer, por eso no se usan.
const FTTiles = (() => {
  const LAYERS = {
    'Calles': ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Tiles &copy; Esri' }],
    'Claro': ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Tiles &copy; Esri' }],
    'OpenStreetMap': ['https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', { maxZoom: 19, subdomains: 'abc', attribution: '&copy; OpenStreetMap, OSM France' }],
    'Satélite': ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Tiles &copy; Esri' }],
  };
  const KEY = 'flattrack.baselayer';
  const saved = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };

  // Añade la capa base al mapa. Con { control: true } muestra el selector de capas y recuerda la elección.
  function addTo(map, { control = false } = {}) {
    const layers = Object.fromEntries(Object.entries(LAYERS).map(([name, [url, opts]]) => [name, L.tileLayer(url, opts)]));
    const first = layers[saved()] ? saved() : 'Calles';
    layers[first].addTo(map);
    if (control) {
      L.control.layers(layers, null, { position: 'topright' }).addTo(map);
      map.on('baselayerchange', (e) => { try { localStorage.setItem(KEY, e.name); } catch (err) {} });
    }
    return layers;
  }
  return { addTo, LAYERS };
})();
