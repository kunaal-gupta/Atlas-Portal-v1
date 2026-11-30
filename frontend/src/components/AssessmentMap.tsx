import {
  ChartBar, ChartColumn, ChartLine, ChartNoAxesColumn, ChartNoAxesCombined, ChartPie, ChartScatter,
  LoaderCircle, Map as MapIcon, Table2, type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import Supercluster from 'supercluster';
import {
  getAssessmentFilterOptions, getAssessmentMap, getNeighbourhoods, neighbourhoodKey, neighbourhoodName,
  type AssessmentMapResult, type AssessmentPoint, type CityNeighbourhood,
} from '../api/cityData';
import { emptyFilters, readCityIntelligenceRoute, updateCityIntelligenceRoute, viewNames, type AssessmentView, type CityIntelligenceRoute } from '../lib/cityIntelligenceRoute';
import AssessmentCharts, { money } from './AssessmentCharts';
import AssessmentHistory, { currentAssessment } from './AssessmentHistory';
import MapDataPreview from './shared/MapDataPreview';
import 'leaflet/dist/leaflet.css';

const viewIcons: Record<AssessmentView, LucideIcon> = {
  Map: MapIcon,
  'Bar chart': ChartBar,
  'Column chart': ChartColumn,
  'Pie chart': ChartPie,
  'Timeline chart': ChartLine,
  Histogram: ChartNoAxesColumn,
  'Combo chart': ChartNoAxesCombined,
  'Scatter chart': ChartScatter,
  Table: Table2,
};

const cityBounds = L.latLngBounds([53.25, -113.85], [53.77, -113.15]);
function assessmentBounds(map: L.Map) {
  const visible = map.getBounds();
  const south = Math.max(cityBounds.getSouth(), visible.getSouth()).toFixed(3);
  const west = Math.max(cityBounds.getWest(), visible.getWest()).toFixed(3);
  const north = Math.min(cityBounds.getNorth(), visible.getNorth()).toFixed(3);
  const east = Math.min(cityBounds.getEast(), visible.getEast()).toFixed(3);
  return Number(south) < Number(north) && Number(west) < Number(east) ? [south, west, north, east].join(',') : null;
}

const defaults = {
  aggregation: 'none', colour: '#e67824', colourBy: 'none', resize: 'none', opacity: 85, size: 10,
  shape: 'filled', hover: true, singular: 'Record', plural: 'Records', title: 'address',
  details: ['value', 'neighbourhood', 'ward', 'assessment_class'], simplify: 1,
};
const detailLabels = {
  value: 'Assessed value', neighbourhood: 'Neighbourhood', ward: 'Civic ward',
  assessment_class: 'Assessment class', assessment_class_2: 'Assessment class 2',
  assessment_class_3: 'Assessment class 3', tax_class: 'Tax class', garage: 'Garage', suite: 'Suite',
} as const;
const inputClass = 'min-h-8 w-full rounded-md border border-slate-200 bg-transparent px-2 text-sm dark:border-slate-700';
const toggleClass = 'flex items-center gap-2 text-sm';
const assessmentClasses = new Map([['residential', 'Residential'], ['non-residential', 'Non-residential']]);

function classOptions(values: string[], current: string, defaults = new Map<string, string>()) {
  const options = new Map(defaults);
  for (const value of values) {
    const key = value.toLocaleLowerCase('en-CA');
    if (!options.has(key) && (!defaults.size || (key !== 'all' && key !== 'non residential'))) options.set(key, value);
  }
  if (current && (!defaults.size || current !== 'all') && !options.has(current)) options.set(current, current);
  return [...options];
}

const panelClass = 'border-t border-slate-200 py-3 dark:border-slate-700';
const summaryClass = 'font-semibold text-sm';

function countLabel(count: number, options: typeof defaults) {
  return `${count.toLocaleString('en-CA')} ${count === 1 ? options.singular.trim() || 'Record' : options.plural.trim() || 'Records'}`;
}

function content(title: string, lines: string[]) {
  const popup = document.createElement('div');
  const heading = document.createElement('strong');
  heading.textContent = title;
  popup.append(heading);
  for (const line of lines) {
    const detail = document.createElement('div');
    detail.textContent = line;
    popup.append(detail);
  }
  return popup;
}

function pointContent(point: AssessmentPoint, options: typeof defaults) {
  const title = options.title === 'neighbourhood' ? point.neighbourhood
    : options.title === 'class' ? point.assessment_class : point.address;
  const lines = options.details.flatMap(key => {
    const field = key as keyof typeof detailLabels;
    const value = point[field];
    if (value == null || value === '') return [];
    return [`${detailLabels[field]}: ${field === 'value' ? money.format(Number(value)) : value}`];
  });
  return content(title || point.neighbourhood || 'Property assessment', lines);
}

function markerStyle(point: AssessmentPoint, options: typeof defaults, maximum: number) {
  const ratio = Math.max(0, Math.min(1, (Number(point.value) || 0) / maximum));
  const color = options.colourBy === 'value' ? (ratio < 1 / 3 ? '#087f91' : ratio < 2 / 3 ? '#e67824' : '#a53e71') : options.colour;
  const size = options.resize === 'value' ? options.size * (0.65 + ratio * 1.1) : options.size;
  const icon = document.createElement('span');
  icon.style.cssText = `display:block;width:100%;height:100%;border-radius:50%;border:2px solid ${color};background:${options.shape === 'outline' ? 'transparent' : color};opacity:${options.opacity / 100}`;
  return L.divIcon({ html: icon, iconSize: [size, size], className: '' });
}

type AssessmentSelection = { kind: 'property'; point: AssessmentPoint } | { kind: 'region'; name: string; count: number };

function drawPoints(map: L.Map, result: AssessmentMapResult, options: typeof defaults, select: (selection: AssessmentSelection) => void, hover: (point: AssessmentPoint | null) => void) {
  const layer = L.layerGroup().addTo(map);
  const maximum = Math.max(1, ...result.points.map(point => Number(point.value) || 0));
  const index = new Supercluster<AssessmentPoint>({ radius: 52, maxZoom: 17 }).load(result.points.map(point => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [point.lng, point.lat] }, properties: point,
  })));
  const redraw = () => {
    const bounds = map.getBounds();
    hover(null);
    layer.clearLayers();
    const bbox: [number, number, number, number] = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
    const visible = index.getClusters(bbox, options.aggregation === 'clusters' ? Math.floor(map.getZoom()) : 18);
    for (const item of visible) {
      const [lng, lat] = item.geometry.coordinates;
      if ('cluster' in item.properties) {
        const { point_count: count, point_count_abbreviated: label, cluster_id: id } = item.properties;
        const marker = L.marker([lat, lng], {
          icon: L.divIcon({ className: 'assessment-map-cluster', html: String(label), iconSize: [38, 38] }),
          title: countLabel(count, options),
        }).on('click', () => map.setView([lat, lng], index.getClusterExpansionZoom(id)));
        if (options.hover) marker.bindTooltip(content(countLabel(count, options), []));
        marker.addTo(layer);
      } else {
        const point = item.properties;
        const marker = L.marker([lat, lng], {
          icon: markerStyle(point, options, maximum), title: point.address || 'Property assessment',
        }).on('click', () => select({ kind: 'property', point }));
        if (options.hover) marker.bindTooltip(pointContent(point, options), { direction: 'top' })
          .on('mouseover', () => hover(point)).on('mouseout', () => hover(null));
        marker.addTo(layer);
      }
    }
  };
  redraw();
  map.on('moveend', redraw);
  return () => { map.off('moveend', redraw); layer.remove(); };
}

function drawHeat(map: L.Map, points: AssessmentPoint[], options: typeof defaults) {
  const canvas = document.createElement('canvas');
  canvas.className = 'pointer-events-none absolute inset-0 z-[410]';
  canvas.setAttribute('aria-hidden', 'true');
  map.getContainer().append(canvas);
  const draw = () => {
    const { x, y } = map.getSize();
    canvas.width = x;
    canvas.height = y;
    const context = canvas.getContext('2d');
    if (!context) return;
    const radius = Math.max(12, options.size * 2);
    for (const point of points) {
      const { x: left, y: top } = map.latLngToContainerPoint([point.lat, point.lng]);
      if (left < -radius || left > x + radius || top < -radius || top > y + radius) continue;
      const gradient = context.createRadialGradient(left, top, 0, left, top, radius);
      const alpha = Math.round(options.opacity * 0.8).toString(16).padStart(2, '0');
      gradient.addColorStop(0, options.colour + alpha);
      gradient.addColorStop(1, options.colour + '00');
      context.fillStyle = gradient;
      context.fillRect(left - radius, top - radius, radius * 2, radius * 2);
    }
  };
  draw();
  map.on('move zoom resize', draw);
  return () => { map.off('move zoom resize', draw); canvas.remove(); };
}

function drawNeighbourhoods(map: L.Map, regions: CityNeighbourhood[], choose: (region: CityNeighbourhood) => void) {
  const features = regions.flatMap((region, index) => region.boundary
    ? [{ type: 'Feature' as const, geometry: region.boundary, properties: { index } }] : []);
  return L.geoJSON(features, {
    style: { color: '#155e75', weight: 1, fillColor: '#0891b2', fillOpacity: .13 },
    onEachFeature: (feature, path) => {
      const region = regions[feature.properties.index];
      const name = neighbourhoodName(region);
      path.bindTooltip(() => content(name, []), { sticky: true });
      path.on('click', () => choose(region));
      path.on('add', () => {
        const element = (path as L.Path).getElement();
        element?.setAttribute('role', 'button');
        element?.setAttribute('tabindex', '0');
        element?.setAttribute('aria-label', name);
        element?.addEventListener('keydown', event => {
          if (event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            choose(region);
          }
        });
      });
    },
  }).addTo(map);
}

function drawRegions(map: L.Map, points: AssessmentPoint[], regions: CityNeighbourhood[], options: typeof defaults, select: (selection: AssessmentSelection) => void) {
  const counts = new Map<string, number>();
  for (const point of points) {
    if (!point.neighbourhood) continue;
    const key = point.neighbourhood.toUpperCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const maximum = Math.max(1, ...counts.values());
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', dateStyle: 'short' }).format();
  const features = regions.flatMap(region => {
    if (!region.boundary || (region.end_date && region.end_date.slice(0, 10) < today)) return [];
    return [{
      type: 'Feature' as const, geometry: region.boundary,
      properties: {
        name: neighbourhoodName(region),
        count: counts.get(region.name.toUpperCase()) ?? counts.get(neighbourhoodName(region).toUpperCase()) ?? 0,
      },
    }];
  });
  const layerOptions: L.GeoJSONOptions & Pick<L.PolylineOptions, 'smoothFactor'> = {
    smoothFactor: options.simplify,
    style: feature => ({
      color: '#f8fbfc', weight: 1,
      fillColor: options.colour,
      fillOpacity: feature?.properties.count ? (0.2 + 0.8 * feature.properties.count / maximum) * options.opacity / 100 : 0.04,
    }),
    onEachFeature: (feature, path) => {
      const label = countLabel(feature.properties.count, options);
      path.on('click', () => select({ kind: 'region', name: feature.properties.name, count: feature.properties.count }));
      if (options.hover) path.bindTooltip(content(feature.properties.name, [label]), { sticky: true });
    },
  };
  const layer = L.geoJSON(features, layerOptions).addTo(map);
  return () => { layer.remove(); };
}

function AssessmentSelectionPreview({ selection, clear, year }: { selection: AssessmentSelection; clear: () => void; year?: string | null }) {
  const point = selection.kind === 'property' ? selection.point : null;
  const title = selection.kind === 'region' ? selection.name : selection.point.address || 'Property assessment';
  return <section aria-label="Selected assessment" className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-700">
    <div className="flex items-start justify-between gap-2">
      <h4 className="break-words font-semibold">{title}</h4>
      <button type="button" className="text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300" onClick={clear}>Clear</button>
    </div>
    {selection.kind === 'region' && <p className="text-sm text-slate-600 dark:text-slate-300">{selection.count.toLocaleString('en-CA')} assessment records loaded in this neighbourhood.</p>}
    {point && <dl className="divide-y divide-slate-100 text-sm dark:divide-slate-700">
      {Object.entries(detailLabels).map(([field, label]) => {
        const value = point[field as keyof typeof detailLabels];
        if (value == null || value === '') return null;
        return <div key={field} className="flex items-baseline justify-between gap-3 py-1.5">
          <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
          <dd className="break-words text-right font-medium">{field === 'value' ? money.format(Number(value)) : value}</dd>
        </div>;
      })}
    </dl>}
    {point?.account_number && <AssessmentHistory scope="account" value={point.account_number} current={currentAssessment(year, point.value)} showAvailable />}
  </section>;
}

function NeighbourhoodPropertyList({ name, points, choose }: {
  name: string; points: AssessmentPoint[]; choose: (point: AssessmentPoint) => void;
}) {
  return <section aria-label={`Properties in ${name}`}>
    <h4 className="mb-1 text-sm font-semibold">Properties in {name}</h4>
    {points.length ? <ul className="divide-y divide-slate-100 dark:divide-slate-700">
      {points.map((point, index) => <li key={`${point.account_number ?? point.address ?? 'assessment'}:${index}`}>
        <button type="button" onClick={() => choose(point)}
          className="flex w-full items-baseline justify-between gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-slate-100 focus-visible:bg-slate-100 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800">
          <span className="min-w-0 break-words font-medium">
            {point.address || 'Address unavailable'}
            {point.suite && <span className="block font-normal text-slate-500 dark:text-slate-400">Suite {point.suite}</span>}
          </span>
          {point.value != null && <span className="shrink-0 tabular-nums text-slate-600 dark:text-slate-300">{money.format(Number(point.value))}</span>}
        </button>
      </li>)}
    </ul> : <p className="text-sm text-slate-500 dark:text-slate-400">No properties match the current filters in this map area.</p>}
  </section>;
}

export type PropertyPin = { lat: number; lng: number; address?: string };

function drawPropertyPin(map: L.Map, pin: PropertyPin) {
  const icon = L.divIcon({
    className: '',
    html: '<span style="display:block;position:absolute;left:2px;top:2px;width:26px;height:26px;transform:rotate(-45deg);border-radius:50% 50% 50% 0;background:#dc2626;border:2px solid white;box-shadow:0 2px 5px #0f172a66"><span style="display:block;margin:7px;width:8px;height:8px;border-radius:50%;background:white"></span></span>',
    iconSize: [30, 35],
    iconAnchor: [15, 33],
  });
  const marker = L.marker([pin.lat, pin.lng], { icon, title: pin.address || 'Selected property', interactive: false, keyboard: false }).addTo(map);
  marker.getElement()?.setAttribute('data-selected-property-pin', '');
  return () => { marker.remove(); };
}

export default function AssessmentMap({ preview, searchPin, onSelect, renderProperty, initialRoute }: {
  initialRoute: CityIntelligenceRoute; preview: ReactNode; searchPin?: PropertyPin; onSelect: () => void; renderProperty: (point: AssessmentPoint, year?: string | null) => ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const searchReturnView = useRef<{ center: L.LatLng; zoom: number } | null>(null);
  const [selection, setSelection] = useState<AssessmentSelection | null>(null);
  const [hovered, setHovered] = useState<AssessmentPoint | null>(null);
  const select = useCallback((selected: AssessmentSelection) => {
    setSelection(selected);
    if (selected.kind === 'property') {
      setView('Map');
      updateCityIntelligenceRoute({ view: 'Map', address: selected.point.address ?? '' });
    } else {
      updateCityIntelligenceRoute({ address: '' });
    }
    onSelect();
  }, [onSelect]);
  const hasPreview = Boolean(preview);
  useEffect(() => {
    if (hasPreview) {
      setSelection(null);
      setHovered(null);
    }
  }, [hasPreview]);
  const [view, setView] = useState<AssessmentView>(initialRoute.neighbourhood ? 'Map' : initialRoute.view);
  const restoredNeighbourhood = useRef(false);
  const pinnedProperty = searchPin ?? (selection?.kind === 'property' ? selection.point : null);
  const [filters, setFilters] = useState(initialRoute.filters);
  const [filterOptions, setFilterOptions] = useState({ assessment_classes: [] as string[], tax_classes: [] as string[] });

  useEffect(() => {
    const request = new AbortController();
    getAssessmentFilterOptions(request.signal)
      .then(options => { if (!request.signal.aborted) setFilterOptions(options); })
      .catch(() => {});
    return () => request.abort();
  }, []);
  const [query, setQuery] = useState<{ bounds: string | null; filters: typeof emptyFilters }>({ bounds: null, filters: initialRoute.filters });
  const [neighbourhood, setNeighbourhood] = useState<CityNeighbourhood | null>(null);
  const [options, setOptions] = useState({ ...defaults, aggregation: initialRoute.aggregation });
  const [result, setResult] = useState<AssessmentMapResult | null>(null);
  const [regions, setRegions] = useState<CityNeighbourhood[] | null>();
  const [boundaryAttempt, setBoundaryAttempt] = useState(0);
  const boundaryLayer = useRef<L.GeoJSON | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const setOption = <K extends keyof typeof defaults,>(key: K, value: (typeof defaults)[K]) => {
    setOptions(current => ({ ...current, [key]: value }));
    if (key === 'aggregation' && typeof value === 'string') updateCityIntelligenceRoute({ aggregation: value });
  };

  const clearProperty = () => {
    setSelection(null);
    setHovered(null);
    updateCityIntelligenceRoute({ address: '' });
  };

  useEffect(() => {
    if (!container.current) return;
    const map = L.map(container.current, { minZoom: 10, maxZoom: 18, scrollWheelZoom: true, maxBounds: cityBounds.pad(0.25) });
    map.fitBounds(cityBounds);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);
    mapRef.current = map;
    return () => { mapRef.current = null; map.remove(); };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (searchPin) {
      searchReturnView.current ??= { center: map.getCenter(), zoom: map.getZoom() };
      if (readCityIntelligenceRoute(window.location).view === 'Map') setView('Map');
      map.setView([searchPin.lat, searchPin.lng], Math.max(15, map.getZoom()), { animate: false });
    } else if (searchReturnView.current) {
      const { center, zoom } = searchReturnView.current;
      searchReturnView.current = null;
      map.setView(center, zoom, { animate: false });
    }
  }, [searchPin]);

  const applyNeighbourhood = useCallback((region: CityNeighbourhood | null) => {
    const map = mapRef.current;
    if (map && region?.boundary) {
      const bounds = L.geoJSON(region.boundary).getBounds();
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 15, animate: false });
    } else if (map && !region) {
      map.fitBounds(cityBounds, { animate: false });
    }
    setSelection(null);
    setHovered(null);
    setNeighbourhood(region);
    setResult(null);
    setError(false);
    setQuery(current => ({ ...current, bounds: region && map ? assessmentBounds(map) : null }));
  }, []);

  const chooseNeighbourhood = useCallback((region: CityNeighbourhood | null) => {
    searchReturnView.current = null;
    onSelect();
    setView('Map');
    applyNeighbourhood(region);
    updateCityIntelligenceRoute({ view: 'Map', neighbourhood: region?.name || '', address: '' });
  }, [applyNeighbourhood, onSelect]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || regions === undefined || !initialRoute.neighbourhood || restoredNeighbourhood.current) return;
    restoredNeighbourhood.current = true;
    const name = initialRoute.neighbourhood.toLocaleUpperCase('en-CA');
    const region = regions?.find(record => record.name.toLocaleUpperCase('en-CA') === name
      || neighbourhoodName(record).toLocaleUpperCase('en-CA') === name);
    if (region) {
      applyNeighbourhood(region);
      if (searchPin) {
        searchReturnView.current = { center: map.getCenter(), zoom: map.getZoom() };
        map.setView([searchPin.lat, searchPin.lng], Math.max(15, map.getZoom()), { animate: false });
      }
    }
    setView(initialRoute.view);
  }, [applyNeighbourhood, initialRoute, regions, searchPin]);

  useEffect(() => {
    let active = true;
    getNeighbourhoods().then(({ results }) => {
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', dateStyle: 'short' }).format();
      if (active) setRegions(results.filter(region => region.boundary
        && (!region.start_date || region.start_date.slice(0, 10) <= date)
        && (!region.end_date || region.end_date.slice(0, 10) >= date)));
    }).catch(() => { if (active) setRegions(null); });
    return () => { active = false; };
  }, [boundaryAttempt]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !regions || view !== 'Map') return;
    const layer = drawNeighbourhoods(map, regions, chooseNeighbourhood);
    boundaryLayer.current = layer;
    return () => { boundaryLayer.current = null; layer.remove(); };
  }, [regions, view, chooseNeighbourhood]);

  useEffect(() => {
    const layer = boundaryLayer.current;
    if (!layer || !regions) return;
    layer.eachLayer(path => {
      if (!(path instanceof L.Polygon)) return;
      const index = path.feature?.properties.index;
      const active = regions[index] === neighbourhood;
      path.setStyle({ weight: active ? 3 : 1, fillOpacity: active ? .25 : .13 });
      path.getElement()?.setAttribute('aria-pressed', String(active));
    });
  }, [neighbourhood, regions, view]);

  useEffect(() => {
    const map = mapRef.current;
    const element = container.current;
    if (!map || !element || view !== 'Map' || searchPin) return;
    let timer: number | undefined;
    const update = () => {
      const bounds = assessmentBounds(map);
      if (neighbourhood) setQuery(current => current.bounds === bounds ? current : { ...current, bounds });
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 220);
    };
    const resize = new ResizeObserver(() => {
      if (!element.clientWidth || !element.clientHeight) return;
      map.invalidateSize({ pan: false });
      schedule();
    });
    map.invalidateSize({ pan: false });
    update();
    map.on('moveend zoomend', schedule);
    resize.observe(element);
    return () => {
      map.off('moveend zoomend', schedule);
      resize.disconnect();
      window.clearTimeout(timer);
    };
  }, [view, neighbourhood, searchPin]);

  useEffect(() => {
    if (!neighbourhood || query.bounds === null) return;
    const request = new AbortController();
    setLoading(true);
    setError(false);
    getAssessmentMap(query.bounds, { ...query.filters, neighbourhood: neighbourhood.name || neighbourhoodName(neighbourhood) }, request.signal)
      .then(data => { if (!request.signal.aborted) setResult(data); })
      .catch(() => { if (!request.signal.aborted) setError(true); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [query, neighbourhood]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || view !== 'Map') return;
    if (pinnedProperty) return drawPropertyPin(map, pinnedProperty);
    if (!result) return;
    if (options.aggregation === 'region') return neighbourhood ? drawRegions(map, result.points, [neighbourhood], options, select) : undefined;
    return options.aggregation === 'heat' ? drawHeat(map, result.points, options) : drawPoints(map, result, options, select, setHovered);
  }, [pinnedProperty, result, options, view, neighbourhood, select]);

  const hoveredPoint = view === 'Map' && options.hover && (options.aggregation === 'none' || options.aggregation === 'clusters') ? hovered : null;
  const point = selection?.kind === 'property' ? selection.point : selection ? null : hoveredPoint;
  const property = point ? renderProperty(point, result?.year) : null;
  const showPropertyList = neighbourhood && result && !selection && !preview;
  const mapLoadingLabel = regions === undefined ? 'Loading neighbourhood boundaries…'
    : neighbourhood && loading ? (result ? 'Updating properties…' : `Loading properties in ${neighbourhoodName(neighbourhood)}…`) : null;

  const load = (nextFilters = filters) => {
    if (!neighbourhood) return;
    const map = mapRef.current;
    const bounds = map && view === 'Map' ? assessmentBounds(map) : query.bounds;
    setQuery({ bounds: bounds ?? query.bounds ?? '', filters: nextFilters });
    updateCityIntelligenceRoute({ filters: nextFilters });
  };

  return (
    <section aria-labelledby="assessment-map-heading" className="home-panel min-w-0">
      <h2 id="assessment-map-heading" className="home-section-title">Property assessment data</h2>
      <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">City of Edmonton assessments. Values are for assessment interpretation.</p>
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside aria-label="Assessment visualization settings" className="space-y-1 rounded-lg border border-slate-200 px-3 dark:border-slate-700">
          <details open className="py-3"><summary className={summaryClass}>Data selection</summary>
            <form className="mt-2 space-y-2 text-xs" onSubmit={event => { event.preventDefault(); load(); }}>
              <label className="block">Geo column<input readOnly value="Point Location" className={inputClass} /></label>
              <label className="block">Assessment class<select value={filters.class} onChange={event => setFilters(current => ({ ...current, class: event.target.value }))} className={inputClass}>
                <option value="all">All assessment classes</option>
                {classOptions(filterOptions.assessment_classes, filters.class, assessmentClasses).map(([value, label]) =>
                  <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label className="block">Tax class<select value={filters.tax_class} onChange={event => setFilters(current => ({ ...current, tax_class: event.target.value }))} className={inputClass}>
                <option value="">All tax classes</option>
                {classOptions(filterOptions.tax_classes, filters.tax_class).map(([value, label]) =>
                  <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label className="block">Neighbourhood
                <select value={neighbourhood ? neighbourhoodKey(neighbourhood) : ''} className={inputClass}
                  disabled={!regions?.length} onChange={event => {
                    chooseNeighbourhood(regions?.find(region => neighbourhoodKey(region) === event.target.value) ?? null);
                  }}>
                  <option value="">Select on the map or choose here</option>
                  {regions?.map(region => <option key={neighbourhoodKey(region)} value={neighbourhoodKey(region)}>{neighbourhoodName(region)}</option>)}
                </select>
              </label>
              <label className="block">Civic ward
                <input value={filters.ward} maxLength={80} onChange={event => setFilters(current => ({ ...current, ward: event.target.value }))} className={inputClass} />
              </label>
              <div className="grid grid-cols-2 gap-2">{(['min_value', 'max_value'] as const).map(key => <label key={key}>{key === 'min_value' ? 'Min. value' : 'Max. value'}
                <input type="number" min="0" max="999999999999" value={filters[key]} onChange={event => setFilters(current => ({ ...current, [key]: event.target.value }))} className={inputClass} />
              </label>)}</div>
              <button disabled={!neighbourhood} className="rounded-md bg-indigo-700 px-3 py-2 font-semibold text-white disabled:opacity-50">Apply filters</button>
              <label className="block">Resize points by value<select value={options.resize} onChange={event => setOption('resize', event.target.value)} className={inputClass}><option value="none">None</option><option value="value">Assessed value</option></select></label>
              <label className="block">Style by value<select value={options.colourBy} onChange={event => setOption('colourBy', event.target.value)} className={inputClass}><option value="none">None</option><option value="value">Assessed value</option></select></label>
            </form>
          </details>
          <details className={panelClass}><summary className={summaryClass}>Point aggregation</summary>
            <fieldset className="mt-2 space-y-1">{[['none', 'None'], ['clusters', 'Clusters'], ['heat', 'Heat map'], ['region', 'Region map']].map(([value, label]) => (
              <label key={value} className={toggleClass}><input type="radio" name="assessment-aggregation" value={value} checked={options.aggregation === value} onChange={() => setOption('aggregation', value)} />{label}</label>
            ))}</fieldset>
          </details>
          <details className={panelClass}><summary className={summaryClass}>Color</summary>
            <div className="mt-2 space-y-2 text-xs">
              <label className="flex items-center justify-between gap-1">Point color<input type="color" value={options.colour} onChange={event => setOption('colour', event.target.value)} /></label>
              <label className="block">Point style<select value={options.shape} onChange={event => setOption('shape', event.target.value)} className={inputClass}><option value="filled">Filled</option><option value="outline">Outline</option></select></label>
              <label className="block">Point opacity <span className="float-right">{options.opacity}%</span><input className="w-full" type="range" min="15" max="100" value={options.opacity} onChange={event => setOption('opacity', Number(event.target.value))} /></label>
            </div>
          </details>
          <details className={panelClass}><summary className={summaryClass}>Point size</summary>
            <label className="mt-2 block text-xs">Size <span className="float-right">{options.size}px</span><input className="w-full" type="range" min="5" max="24" value={options.size} onChange={event => setOption('size', Number(event.target.value))} /></label>
          </details>
          <details className={panelClass}><summary className={summaryClass}>Flyout unit label</summary>
            <div className="mt-2 space-y-2 text-xs">{(['singular', 'plural'] as const).map(key => <label key={key} className="block capitalize">{key}
              <input maxLength={24} value={options[key]} onChange={event => setOption(key, event.target.value)} className={inputClass} />
            </label>)}</div>
          </details>
          <details className={panelClass}><summary className={summaryClass}>Flyout details</summary>
            <div className="mt-2 space-y-2 text-xs">
              <label className="block">Flyout title<select value={options.title} onChange={event => setOption('title', event.target.value)} className={inputClass}><option value="address">Property address</option><option value="neighbourhood">Neighbourhood</option><option value="class">Assessment class</option></select></label>
              <label className={toggleClass}><input type="checkbox" checked={options.hover} onChange={event => setOption('hover', event.target.checked)} />Show on hover</label>
              <fieldset><legend className="font-semibold">Additional flyout values</legend>{Object.entries(detailLabels).map(([key, label]) => <label key={key} className={toggleClass}>
                <input type="checkbox" checked={options.details.includes(key)} onChange={event => setOption('details', event.target.checked ? [...options.details, key] : options.details.filter(field => field !== key))} />{label}
              </label>)}</fieldset>
            </div>
          </details>
          <details className={panelClass}><summary className={summaryClass}>Advanced options</summary>
            <label className="mt-2 block text-xs">Region simplification level <span className="float-right">{options.simplify}</span><input className="w-full" type="range" min="0" max="5" step="0.5" value={options.simplify} onChange={event => setOption('simplify', Number(event.target.value))} /></label>
          </details>
          <button type="button" className="pb-3 text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300" onClick={() => {
            searchReturnView.current = null;
            onSelect();
            applyNeighbourhood(null);
            setFilters(emptyFilters);
            setQuery({ bounds: null, filters: emptyFilters });
            setOptions(defaults);
            setView('Map');
            updateCityIntelligenceRoute({ view: 'Map', neighbourhood: '', address: '', filters: emptyFilters, aggregation: 'none' });
          }}>Reset settings</button>
        </aside>

        <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div role="group" aria-label="Visualization" className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 p-1 dark:border-slate-700">
                  {viewNames.map(name => {
                    const Icon = viewIcons[name];
                    return <button key={name} type="button" title={name} aria-label={name} aria-pressed={view === name}
                      onClick={() => { setView(name); updateCityIntelligenceRoute({ view: name }); }}
                      className="inline-grid h-11 w-11 place-items-center rounded-lg text-slate-600 transition-colors hover:bg-indigo-50 hover:text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 aria-pressed:bg-indigo-100 aria-pressed:text-indigo-800 dark:text-slate-300 dark:hover:bg-indigo-950 dark:hover:text-indigo-200 dark:aria-pressed:bg-indigo-950 dark:aria-pressed:text-indigo-200">
                      <Icon aria-hidden="true" className="h-5 w-5" />
                    </button>;
                  })}
                </div>
                <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">{view}</span>
              </div>
            </div>
            <div hidden={view !== 'Map'}>
              <div className="relative isolate">
                <div ref={container} role="region" aria-label="Interactive map of Edmonton assessments" className="relative z-0 h-[360px] overflow-hidden rounded-lg border border-slate-200 sm:h-[460px] dark:border-slate-700" />
                {view === 'Map' && mapLoadingLabel && <div role="status"
                  className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                  <span className="mx-3 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                    <LoaderCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-indigo-600 motion-safe:animate-spin dark:text-indigo-300" />
                    {mapLoadingLabel}
                  </span>
                </div>}
              </div>
              {options.aggregation === 'region' && regions && <p className="mt-1 text-xs text-slate-500">
                Region shading shows the number of loaded records.
              </p>}
              {options.aggregation === 'heat' && <p className="mt-1 text-xs text-slate-500">Stronger shading marks areas with more loaded records.</p>}
              {['none', 'clusters'].includes(options.aggregation) && options.colourBy === 'value' && <p className="mt-1 text-xs text-slate-500">Value colors from low to high: teal, orange, plum.</p>}
            </div>
            {view !== 'Map' && result && <div className="min-h-48 rounded-lg border border-slate-200 p-3 dark:border-slate-700"><AssessmentCharts view={view} result={result} /></div>}
            <div className="mt-2 flex flex-wrap items-start justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              {(view !== 'Map' || !mapLoadingLabel) && (!result || loading || error) && <p role="status">{!neighbourhood ? (regions === null ? 'Neighbourhood boundaries are unavailable.' : regions === undefined ? 'Loading neighbourhood boundaries…' : 'Select a neighbourhood to load its assessment records.')
                : error ? 'City assessments could not be updated. Adjust the map or try again.' : mapLoadingLabel ?? 'Move the map to load assessment records.'}</p>}
              {result?.limited && <p>Refine filters or zoom in to see assessments omitted from this view.</p>}
              {regions === null && <button type="button" className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
                onClick={() => { setRegions(undefined); setBoundaryAttempt(value => value + 1); }}>Retry boundaries</button>}
              {neighbourhood && <button type="button" className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
                onClick={() => chooseNeighbourhood(null)}>Clear neighbourhood</button>}
              {error && <button type="button" className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
                onClick={() => setQuery(current => ({ ...current }))}>Retry</button>}
              {result && <a href={result.source_url} target="_blank" rel="noreferrer" className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300">City of Edmonton dataset</a>}
            </div>
          </div>
          <MapDataPreview title="Assessment preview" fitParent>
            {property ? <section aria-label="Map property details" className="space-y-2">
              {selection && <button type="button" className="text-sm font-semibold text-indigo-700 dark:text-indigo-300"
                onClick={clearProperty}>{neighbourhood && result ? 'Back to properties' : 'Clear selection'}</button>}
              {property}
            </section> : selection ? <AssessmentSelectionPreview selection={selection} year={result?.year} clear={clearProperty} />
              : preview ?? (!showPropertyList && !mapLoadingLabel && view === 'Map' && options.aggregation !== 'heat' && <p className="text-sm text-slate-500 dark:text-slate-400">{neighbourhood ? 'Hover over a property for a preview or click to keep its details open.' : 'Select a neighbourhood or search for an address.'}</p>)}
            {showPropertyList && <NeighbourhoodPropertyList name={neighbourhoodName(neighbourhood)} points={result.points}
              choose={point => select({ kind: 'property', point })} />}
          </MapDataPreview>
        </div>
      </div>
    </section>
  );
}
