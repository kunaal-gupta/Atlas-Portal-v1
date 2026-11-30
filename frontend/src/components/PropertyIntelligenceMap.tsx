import L from 'leaflet';
import { Building2, ChevronDown, ClipboardCheck, HardHat, Layers, MapPin, Maximize, SlidersHorizontal, TrendingUp } from 'lucide-react';
import Supercluster from 'supercluster';
import { useEffect, useRef, useState } from 'react';
import type { Feature, Point } from 'geojson';
import { getMunicipalLayer, type LayerData, type MunicipalLayer } from '../api/propertyIntelligence';
import 'leaflet/dist/leaflet.css';

const city = L.latLngBounds([53.25, -113.85], [53.77, -113.15]);
const keysWithClusters = new Set(['building', 'development']);

const palette: Record<string, string> = {
  boundaries: '#64748b', parcels: '#78716c', building: '#2563eb', development: '#ea580c',
  zoning: '#9333ea', overlays: '#db2777', suites: '#16a34a', historic: '#a16207',
  assessments: '#0891b2', properties: '#0f766e', renewal: '#b77905', requests: '#dc2626',
};
const groupIcons = [MapPin, HardHat, Layers, Building2, TrendingUp];
const modes = [
  { name: 'Development activity', layers: ['building', 'development'], icon: HardHat },
  { name: 'Investment research', layers: ['assessments', 'suites', 'zoning'], icon: TrendingUp },
  { name: 'Infill opportunities', layers: ['zoning', 'development', 'building'], icon: Building2 },
  { name: 'Neighbourhood research', layers: ['boundaries', 'renewal', 'requests'], icon: MapPin },
  { name: 'Property due diligence', layers: ['parcels', 'properties', 'historic', 'building'], icon: ClipboardCheck },
  { name: 'Custom map', layers: null, icon: SlidersHorizontal },
];
const satellite = import.meta.env.VITE_PROPERTY_SATELLITE_TILES as string | undefined;
const satelliteCredit = import.meta.env.VITE_PROPERTY_SATELLITE_ATTRIBUTION as string | undefined;
const osmCredit = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const escapeMarkup = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character] ?? character));
const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();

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

export default function PropertyIntelligenceMap({ layers, focus, onSelect, activeDataset, compactMap, onReset }: {
  layers: MunicipalLayer[];
  focus: { center: [number, number]; zoom: number } | null;
  onSelect: (key: string, id: number) => void;
  activeDataset?: string;
  compactMap?: boolean;
  onReset: () => void;
}) {
  const viewportPanel = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [enabled, setEnabled] = useState<string[]>(activeDataset ? [activeDataset] : ['boundaries']);
  const [sidebar, setSidebar] = useState(false);
  const [mode, setMode] = useState('Custom map');
  const [basemap, setBasemap] = useState('light');
  const [heat, setHeat] = useState(false);
  const [opacity, setOpacity] = useState(70);
  const [permitFilters, setPermitFilters] = useState({ start: '', end: '', status: '', radius: '' });
  const radiusCenter = permitFilters.radius && focus ? focus.center.join(',') : '';
  const [openGroups, setOpenGroups] = useState<string[]>(['Geography']);
  const viewportRequest = useRef(0);
  const [bounds, setBounds] = useState('');
  const [results, setResults] = useState<Record<string, LayerState>>({});
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [filterRevision, setFilterRevision] = useState(0);

  useEffect(() => {
    if (!canvas.current) return;
    const map = L.map(canvas.current, {
      minZoom: 9, maxZoom: 18, scrollWheelZoom: true, wheelDebounceTime: 25, wheelPxPerZoomLevel: 85,
      maxBounds: city.pad(0.25), preferCanvas: true,
    });
    map.fitBounds(city);
    mapRef.current = map;
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setBounds(viewport(map)), 130);
    };
    map.on('moveend resize', update);
    setBounds(viewport(map));
    const resize = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resize.observe(canvas.current);
    return () => { resize.disconnect(); window.clearTimeout(timer); mapRef.current = null; map.remove(); };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const imagery = basemap === 'satellite' && satellite && satelliteCredit;
    setTileError(false);
    const tiles = L.tileLayer(imagery ? satellite : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: imagery ? escapeMarkup(satelliteCredit) : osmCredit,
      className: basemap === 'dark' ? 'pi-dark-tiles' : '',
      keepBuffer: 3,
    });
    tiles.on('tileerror', () => setTileError(true));
    tiles.on('tileload', () => setTileError(false));
    tiles.addTo(map);
    return () => { tiles.off(); tiles.remove(); };
  }, [basemap]);

  useEffect(() => {
    if (!focus || !mapRef.current) return;
    const map = mapRef.current;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) map.setView(focus.center, focus.zoom);
    else map.flyTo(focus.center, focus.zoom, { duration: .65 });
    const dot = L.marker(focus.center, {
      interactive: false, keyboard: false, zIndexOffset: 1000,
      icon: L.divIcon({ className: 'pi-focus-marker', iconSize: [16, 16] }),
    }).addTo(map);
    return () => { dot.remove(); };
  }, [focus]);

  useEffect(() => {
    if (!radiusCenter || !mapRef.current) return;
    const map = mapRef.current;
    const [lat, lng] = radiusCenter.split(',').map(Number);
    const circle = L.circle([lat, lng], { radius: Number(permitFilters.radius), interactive: false, color: '#168981', fillOpacity: .04 }).addTo(map);
    map.fitBounds(circle.getBounds(), { padding: [26, 26], maxZoom: 16,
      animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches });
    return () => { circle.remove(); };
  }, [radiusCenter, permitFilters.radius]);

  useEffect(() => {
    if (activeDataset) setEnabled([activeDataset]);
  }, [activeDataset]);

  useEffect(() => {
    if (!bounds) return;
    const version = ++viewportRequest.current;
    const request = new AbortController();
    const valid = enabled.filter(key => layers.find(layer => layer.key === key)?.geo_rows);
    setLoading(!!valid.length);
    const filters = { ...permitFilters, radius: radiusCenter ? permitFilters.radius : '', center: radiusCenter };
    Promise.all(valid.map(async key => {
      try { return [key, { data: await getMunicipalLayer(key, bounds, keysWithClusters.has(key) ? filters : {}, request.signal) }] as const; }
      catch { return [key, { error: true }] as const; }
    })).then(items => {
      if (version !== viewportRequest.current) return;
      setResults(Object.fromEntries(items));
      setLoading(false);
    });
    return () => { viewportRequest.current += 1; request.abort(); };
  }, [bounds, enabled, layers, permitFilters, radiusCenter, retry]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const cleanup: (() => void)[] = [];
    for (const layer of layers) {
      const result = results[layer.key]?.data;
      if (!result || !enabled.includes(layer.key)) continue;
      const colour = palette[layer.key] ?? layer.colour;
      const fillOpacity = .28 * opacity / 100;
      const layerGroup = L.layerGroup().addTo(map);
      const zoningColour = (category: string | undefined) => {
        let hash = 0;
        for (const char of category ?? '') hash = (hash * 31 + char.charCodeAt(0)) | 0;
        return `hsl(${Math.abs(hash) % 360} 65% 47%)`;
      };
      const bind = (shape: L.Layer, properties: LayerData['features'][number]['properties']) => {
        shape.bindTooltip(tooltip(properties, layer.label), { sticky: true });
        if (properties.id != null && layer.key !== 'requests') {
          shape.on('click', () => onSelect(layer.key, properties.id!));
          if (shape instanceof L.Path) {
            shape.on('mouseover', () => shape.setStyle({ weight: 3, fillOpacity: Math.min(fillOpacity * 2, 1) }));
            shape.on('mouseout', () => shape.setStyle({ weight: 1.2, fillOpacity }));
          }
        }
      };
      const marker = (coordinates: L.LatLngExpression, properties: LayerData['features'][number]['properties']) => {
        const icon = document.createElement('span');
        icon.style.cssText = `display:block;width:100%;height:100%;background:${colour};opacity:${opacity / 100};border:1px solid white;border-radius:50%;box-shadow:0 1px 3px #0005`;
        const shape = L.marker(coordinates, { title: properties.address || properties.label || layer.label, icon: L.divIcon({ html: icon, className: '', iconSize: [12, 12] }) });
        bind(shape, properties);
        return shape;
      };
      const clusterSource = keysWithClusters.has(layer.key);
      L.geoJSON(result.features.filter(item => !clusterSource || item.geometry.type !== 'Point'), {
        style: item => {
          const shade = layer.key === 'zoning' && basemap === 'zoning' ? zoningColour(item?.properties.category) : colour;
          return { color: shade, weight: 1.2, fillColor: shade, fillOpacity };
        },
        pointToLayer: (item, coords) => marker(coords, item.properties),
        onEachFeature: (item, shape) => { if (!(shape instanceof L.Marker)) bind(shape, item.properties); },
      }).addTo(layerGroup);
      if (clusterSource && heat) {
        for (const item of result.features) {
          if (item.geometry.type !== 'Point') continue;
          const [lng, lat] = item.geometry.coordinates;
          for (const [radius, strength] of [[22, .06], [14, .12], [7, .16]]) {
            L.circleMarker([lat, lng], { radius, stroke: false, fillColor: colour, fillOpacity: strength * opacity / 100, interactive: false }).addTo(layerGroup);
          }
        }
      } else if (clusterSource) {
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
              icon.style.backgroundColor = colour
              icon.style.opacity = String(opacity / 100);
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
  }, [basemap, enabled, heat, layers, onSelect, opacity, results]);

  const groups = [...new Set(layers.map(layer => layer.group))];
  const errors = enabled.filter(key => results[key]?.error);
  const filterCount = Object.values(permitFilters).filter(Boolean).length;
  const limited = layers.filter(layer => enabled.includes(layer.key) && results[layer.key]?.data?.limited);
  function applyMode(index: number) {
    const item = modes[index];
    setMode(item.name);
    if (item.layers) {
      setEnabled(item.layers);
      setOpenGroups([...new Set(layers.filter(layer => item.layers!.includes(layer.key)).map(layer => layer.group))]);
    }
  }
  function reset() {
    setEnabled(compactMap && activeDataset ? [activeDataset] : ['boundaries']);
    setMode('Custom map');
    setBasemap('light');
    setHeat(false);
    setOpacity(70);
    setPermitFilters({ start: '', end: '', status: '', radius: '' });
    setOpenGroups(['Geography']);
    setFilterRevision(value => value + 1);
    onReset();
    mapRef.current?.fitBounds(city);
  }

  return <section ref={viewportPanel} aria-label="Interactive Edmonton property map" className="pi-panel pi-map-panel">
        <div className="pi-tools pi-map-tools">
          <button type="button" className="pi-button" aria-pressed={sidebar} onClick={() => setSidebar(value => !value)}><Layers size={16} />Layers</button>
          {!compactMap && <details className="pi-menu">
            <summary className="pi-button"><SlidersHorizontal size={16} /><span>{mode === 'Custom map' ? 'Presets' : mode}</span><ChevronDown size={14} /></summary>
            <div className="pi-menu-body pi-preset-menu" aria-label="Exploration modes">
              {modes.map(({ name, icon: Icon }, index) => <button type="button" className="pi-button"
                key={name} aria-pressed={mode === name} onClick={event => {
                  applyMode(index);
                  const menu = event.currentTarget.closest('details');
                  if (menu) menu.open = false;
                }}><Icon size={16} />{name}</button>)}
            </div>
          </details>}
          <details className="pi-menu" key={filterRevision}>
            <summary className="pi-button"><SlidersHorizontal size={16} />Permit filters{filterCount > 0 && ` (${filterCount})`}</summary>
            <form className="pi-menu-body space-y-2" onSubmit={event => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              const start = String(values.get('start'));
              const end = String(values.get('end'));
              const endInput = event.currentTarget.elements.namedItem('end') as HTMLInputElement;
              if (start && end && start > end) {
                endInput.setCustomValidity('Choose an end date on or after the start date.');
                endInput.reportValidity();
                return;
              }
              setEnabled(current => current.some(key => keysWithClusters.has(key)) ? current : [...current, 'building', 'development']);
              setPermitFilters({ start, end, status: String(values.get('status')), radius: String(values.get('radius') ?? '') });
              const menu = event.currentTarget.closest('details');
              if (menu) menu.open = false;
            }}>
              <label>From<input className="pi-input" type="date" name="start" onChange={event => (event.currentTarget.form?.elements.namedItem("end") as HTMLInputElement | null)?.setCustomValidity("")} defaultValue={permitFilters.start} /></label>
              <label>To<input className="pi-input" type="date" name="end" onChange={event => event.currentTarget.setCustomValidity("")} defaultValue={permitFilters.end} /></label>
              <label>Permit status<input className="pi-input" name="status" maxLength={100} placeholder="e.g. Approved" defaultValue={permitFilters.status} /></label>
              <label>Radius from selected location<select className="pi-input" name="radius" defaultValue={permitFilters.radius} disabled={!focus}>
                <option value="">Any distance in view</option><option value="500">500 m</option><option value="1000">1 km</option><option value="5000">5 km</option>
              </select></label>
              {!focus && <p className="pi-muted">Select a search result or table record to set a radius.</p>}
              <button className="pi-button">Apply filters</button>
            </form>
          </details>
          <details className="pi-menu pi-map-style">
            <summary className="pi-button"><MapPin size={16} />Map style<ChevronDown size={14} /></summary>
            <div className="pi-menu-body pi-map-style-menu">
          <label htmlFor="atlas-basemap">Basemap</label>
          <select id="atlas-basemap" className="pi-input" value={basemap} onChange={event => {
            const value = event.target.value;
            setBasemap(value);
            if (value === 'zoning') setEnabled(current => current.includes('zoning') ? current : [...current, 'zoning']);
          }}>
            <option value="light">Light map</option><option value="dark">Dark map</option><option value="zoning">Zoning view</option>
            {satellite && satelliteCredit && <option value="satellite">Satellite</option>}
          </select>
          <button type="button" className="pi-button" aria-pressed={heat} onClick={() => {
            if (!heat) setEnabled(current => [...new Set([...current, 'building', 'development'])]);
            setHeat(value => !value);
          }}>Permit heatmap</button>
            </div>
          </details>
          <button type="button" className="pi-button pi-fullscreen-button" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : viewportPanel.current?.requestFullscreen())?.catch(() => {})}><Maximize size={16} /><span>Fullscreen</span></button>
        </div>
        <div className="pi-map-view">
          <div ref={canvas} className="pi-map-canvas" />
      {sidebar && <aside aria-label="Map layers" className="pi-panel pi-layers">
        <div className="flex items-center justify-between gap-2"><h2 className="pi-title">Explore layers</h2><span className="pi-muted">{enabled.length} selected</span></div>
        {groups.map((group, index) => {
          const Icon = groupIcons[index] ?? Layers;
          const groupLayers = layers.filter(layer => layer.group === group);
          const expanded = openGroups.includes(group);
          return <section key={group} className="pi-layer-group">
            <button type="button" aria-expanded={expanded} onClick={() => setOpenGroups(current => expanded ? current.filter(item => item !== group) : [...current, group])}>
              <Icon size={16} /><span>{group === 'Property information' ? 'Property data' : sentence(group)}</span>
              <small>{groupLayers.length}</small><ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
            </button>
            {expanded && <div className="pi-layer-options">{groupLayers.map(layer => (
              <label key={layer.key}><input type="checkbox" checked={enabled.includes(layer.key)}
                onChange={event => { setMode('Custom map'); setEnabled(current => event.target.checked ? [...current, layer.key] : current.filter(key => key !== layer.key)); }} />
                <span className="pi-layer-dot" style={{ background: palette[layer.key] ?? layer.colour }} />
                <span>{sentence(layer.label)}{enabled.includes(layer.key) && <small>
                  {!layer.geo_rows ? 'No mapped records' : results[layer.key]?.error ? 'Layer unavailable' :
                    results[layer.key]?.data ? `${results[layer.key].data!.features.length.toLocaleString()} in view` : 'Loading…'}
                </small>}</span>
              </label>
            ))}</div>}
          </section>;
        })}
        <label className="pi-opacity">Layer opacity <span>{opacity}%</span><input type="range" min={15} max={100} value={opacity} onChange={event => setOpacity(Number(event.target.value))} /></label>
        <button type="button" className="pi-button w-full" onClick={reset}>Reset to default view</button>
      </aside>}
        </div>
        <div className="pi-map-footer" aria-live="polite">
          <span>{loading ? 'Updating map…' : heat ? 'Heatmap of loaded permit records' : 'Select a feature for details'}</span>
          {tileError && <span>Street tiles are temporarily unavailable.</span>}
          {!!limited.length && <span>Zoom in for more {limited.map(layer => sentence(layer.label).toLowerCase()).join(', ')}.</span>}
          {!!errors.length && <button type="button" className="pi-text-button" onClick={() => setRetry(value => value + 1)}>Retry unavailable layers</button>}
        </div>
      </section>;
}
