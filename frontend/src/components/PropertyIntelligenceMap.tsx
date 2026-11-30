import L from 'leaflet';
import Supercluster from 'supercluster';
import { useEffect, useRef, useState } from 'react';
import type { Feature, Point } from 'geojson';
import { getMunicipalLayer, type LayerData, type MunicipalLayer } from '../api/propertyIntelligence';
import 'leaflet/dist/leaflet.css';

const city = L.latLngBounds([53.25, -113.85], [53.77, -113.15]);
const keysWithClusters = new Set(['building', 'development']);

type LayerState = { data?: LayerData; error?: boolean };

function viewport(map: L.Map) {
  const bounds = map.getBounds();
  const south = Math.max(bounds.getSouth(), city.getSouth()).toFixed(3);
  const west = Math.max(bounds.getWest(), city.getWest()).toFixed(3);
  const north = Math.min(bounds.getNorth(), city.getNorth()).toFixed(3);
  const east = Math.min(bounds.getEast(), city.getEast()).toFixed(3);
  return Number(south) < Number(north) && Number(west) < Number(east) ? [south, west, north, east].join(',') : '';
}

function tooltip(properties: LayerData['features'][number]['properties'], fallback: string) {
  const element = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = properties.address || properties.label || fallback;
  const description = document.createElement('div');
  description.textContent = [properties.neighbourhood, properties.category, properties.status, properties.record_date].filter(Boolean).join(' · ');
  element.append(title, description);
  return element;
}

export default function PropertyIntelligenceMap({ layers, focus, onSelect }: {
  layers: MunicipalLayer[];
  focus: { center: [number, number]; zoom: number } | null;
  onSelect: (key: string, id: number) => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [enabled, setEnabled] = useState<string[]>(['boundaries']);
  const [bounds, setBounds] = useState('');
  const [results, setResults] = useState<Record<string, LayerState>>({});
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!canvas.current) return;
    const map = L.map(canvas.current, { minZoom: 9, maxZoom: 18, scrollWheelZoom: true, maxBounds: city.pad(0.25) });
    map.fitBounds(city);
    L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(map);
    mapRef.current = map;
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setBounds(viewport(map)), 220);
    };
    map.on('moveend resize', update);
    setBounds(viewport(map));
    const resize = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resize.observe(canvas.current);
    return () => { resize.disconnect(); window.clearTimeout(timer); mapRef.current = null; map.remove(); };
  }, []);

  useEffect(() => {
    if (focus) mapRef.current?.setView(focus.center, focus.zoom);
  }, [focus]);

  useEffect(() => {
    let active = true;
    setResults({});
    if (!bounds) return;
    for (const key of enabled) {
      const snapshot = layers.find(layer => layer.key === key);
      if (!snapshot?.geo_rows) continue;
      getMunicipalLayer(key, bounds)
        .then(data => { if (active) setResults(current => ({ ...current, [key]: { data } })); })
        .catch(() => { if (active) setResults(current => ({ ...current, [key]: { error: true } })); });
    }
    return () => { active = false; };
  }, [bounds, enabled, layers, retry]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const cleanup: (() => void)[] = [];
    for (const layer of layers) {
      const result = results[layer.key]?.data;
      if (!result || !enabled.includes(layer.key)) continue;
      const layerGroup = L.layerGroup().addTo(map);
      const bind = (shape: L.Layer, properties: LayerData['features'][number]['properties']) => {
        shape.bindTooltip(tooltip(properties, layer.label), { sticky: true });
        if (properties.id != null && layer.key !== 'requests') {
          shape.on('click', () => onSelect(layer.key, properties.id!));
          if (shape instanceof L.Path) {
            shape.on('mouseover', () => shape.setStyle({ weight: 3, fillOpacity: .45 }));
            shape.on('mouseout', () => shape.setStyle({ weight: 1.2, fillOpacity: .18 }));
          }
        }
      };
      const marker = (coordinates: L.LatLngExpression, properties: LayerData['features'][number]['properties']) => {
        const icon = document.createElement('span');
        icon.style.cssText = `display:block;width:100%;height:100%;background:${layer.colour};border:1px solid white;border-radius:50%;box-shadow:0 1px 3px #0005`;
        const shape = L.marker(coordinates, { title: properties.address || properties.label || layer.label, icon: L.divIcon({ html: icon, className: '', iconSize: [12, 12] }) });
        bind(shape, properties);
        return shape;
      };
      const clusterSource = keysWithClusters.has(layer.key);
      L.geoJSON(result.features.filter(item => !clusterSource || item.geometry.type !== 'Point'), {
        style: { color: layer.colour, weight: 1.2, fillColor: layer.colour, fillOpacity: .18 },
        pointToLayer: (item, coords) => marker(coords, item.properties),
        onEachFeature: (item, shape) => { if (!(shape instanceof L.Marker)) bind(shape, item.properties); },
      }).addTo(layerGroup);
      if (clusterSource) {
        const points = result.features.filter((item): item is Feature<Point, LayerData['features'][number]['properties']> => item.geometry.type === 'Point');
        const index = new Supercluster<LayerData['features'][number]['properties']>({ radius: 45, maxZoom: 16 }).load(points);
        const dots = L.layerGroup().addTo(layerGroup);
        const redraw = () => {
          dots.clearLayers();
          const visible = map.getBounds();
          const features = index.getClusters([visible.getWest(), visible.getSouth(), visible.getEast(), visible.getNorth()], Math.floor(map.getZoom()));
          for (const item of features) {
            const [lng, lat] = item.geometry.coordinates;
            if ('cluster' in item.properties) {
              const { cluster_id: id, point_count: count } = item.properties;
              const icon = document.createElement('span');
              icon.className = 'grid h-full w-full place-items-center rounded-full border-2 border-white font-bold text-white shadow';
              icon.style.backgroundColor = layer.colour;
              icon.textContent = String(count);
              L.marker([lat, lng], { title: `${count} loaded ${layer.label.toLowerCase()}`, icon: L.divIcon({ html: icon, className: '', iconSize: [34, 34] }) })
                .on('click', () => map.setView([lat, lng], index.getClusterExpansionZoom(id))).addTo(dots);
            } else {
              marker([lat, lng], item.properties).addTo(dots);
            }
          }
        };
        redraw();
        map.on('moveend', redraw);
        cleanup.push(() => { map.off('moveend', redraw); });
      }
      cleanup.push(() => { layerGroup.remove(); });
    }
    return () => cleanup.forEach(remove => remove());
  }, [enabled, layers, onSelect, results]);

  const groups = [...new Set(layers.map(layer => layer.group))];
  const errors = enabled.filter(key => results[key]?.error);
  const limited = layers.filter(layer => enabled.includes(layer.key) && results[layer.key]?.data?.limited);
  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside aria-label="Map layers" className="home-panel max-h-72 space-y-3 overflow-auto lg:max-h-[690px]">
        <div className="flex items-center justify-between gap-1"><h2 className="font-semibold">Map layers</h2><span className="text-xs">{enabled.length} selected</span></div>
        {groups.map(group => <fieldset key={group} className="space-y-1 border-t border-slate-200 pt-2 dark:border-slate-700">
          <legend className="px-1 text-xs font-bold text-slate-600 dark:text-slate-300">{group}</legend>
          {layers.filter(layer => layer.group === group).map(layer => (
            <label key={layer.key} className="flex items-start gap-2 py-0.5 text-sm">
              <input type="checkbox" className="mt-1" checked={enabled.includes(layer.key)}
                onChange={event => setEnabled(current => event.target.checked ? [...current, layer.key] : current.filter(key => key !== layer.key))} />
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: layer.colour }} aria-hidden="true" />
              <span>{layer.label}<span className="block text-xs text-slate-500 dark:text-slate-400">
                {!layer.imported_at ? 'Awaiting first sync' : !layer.geo_rows ? 'No mapped geometry' :
                  enabled.includes(layer.key) ? results[layer.key]?.error ? 'Layer unavailable' : results[layer.key]?.data ? `${results[layer.key].data!.features.length} shown` : 'Loading…' : ''}
              </span></span>
            </label>
          ))}
        </fieldset>)}
        <button type="button" onClick={() => setEnabled([])} className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-slate-700">Clear layers</button>
      </aside>
      <section aria-label="Interactive Edmonton property map" className="home-panel min-w-0">
        <div ref={canvas} className="relative z-0 h-[420px] rounded-lg border border-slate-200 sm:h-[600px] dark:border-slate-700" />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <p>Hover or select a feature for details. Permit clusters count loaded records.</p>
          <button type="button" onClick={() => mapRef.current?.fitBounds(city)} className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300">Reset map</button>
        </div>
        {!!limited.length && <p className="mt-1 text-xs text-slate-500">Zoom in to see more results for {limited.map(layer => layer.label).join(', ')}.</p>}
        {!!errors.length && <button type="button" onClick={() => setRetry(value => value + 1)} className="mt-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300">Retry unavailable layers</button>}
        {enabled.includes('requests') && <p className="mt-1 text-xs text-slate-500">311 reports are grouped by neighbourhood and category for the past 90 days.</p>}
      </section>
    </div>
  );
}
