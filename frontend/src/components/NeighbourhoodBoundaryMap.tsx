import { LoaderCircle, SlidersHorizontal } from 'lucide-react';
import L from 'leaflet';
import polygonClipping, { type MultiPolygon } from 'polygon-clipping';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { neighbourhoodKey, neighbourhoodName, type CityNeighbourhood } from '../api/cityData';
import { getMunicipalLayer, type LayerData } from '../api/propertyIntelligence';
import 'leaflet/dist/leaflet.css';

import { neighbourhoodLayers, type BoundaryStyle, type NeighbourhoodActivitySelection, type NeighbourhoodLayer } from './neighbourhoodMapOptions';

const city = L.latLngBounds([53.25, -113.85], [53.77, -113.15]);

function viewport(map: L.Map) {
  const visible = map.getBounds();
  const [south, west, north, east] = [
    Math.max(city.getSouth(), visible.getSouth()), Math.max(city.getWest(), visible.getWest()),
    Math.min(city.getNorth(), visible.getNorth()), Math.min(city.getEast(), visible.getEast()),
  ].map(value => Number(value.toFixed(3)));
  return south < north && west < east ? [south, west, north, east].join(',') : '';
}

function tooltip(title: string, details: (string | null | undefined)[]) {
  const element = document.createElement('div');
  const heading = document.createElement('strong');
  heading.textContent = title;
  element.append(heading);
  for (const detail of details.filter(Boolean)) {
    const row = document.createElement('div');
    row.textContent = detail;
    element.append(row);
  }
  return element;
}

const neighbourhoodColour = '#475569';

function boundaryStyle(record: CityNeighbourhood, options: BoundaryStyle, selected: boolean, hasDistrictFill: boolean): L.PathOptions {
  const category = options.colourBy === 'ward' ? record.ward : options.colourBy === 'district' ? record.district : '';
  const tone = [...category].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) | 0, 0);
  return {
    color: selected ? '#123752' : neighbourhoodColour, dashArray: undefined, weight: selected ? Math.max(options.stroke, 3) : options.stroke,
    fillColor: category ? `hsl(${Math.abs(tone) % 360}, 58%, 46%)` : options.colour,
    fillOpacity: hasDistrictFill ? 0 : selected ? Math.max(options.opacity / 100, .62) : options.opacity / 100,
  };
}

const civicWardColour = '#0f766e';
const planningDistrictColour = '#953d78';
const districtColours = [planningDistrictColour, '#a24912', '#2755a5', '#68751b', '#b2374d', '#604a9a', '#237d93', '#79533b'];

function groupedOutlines(records: CityNeighbourhood[], field: 'ward' | 'district') {
  const groups = new Map<string, MultiPolygon>();
  for (const record of records) {
    const name = record[field];
    if (!name || !record.boundary) continue;
    const polygons = record.boundary.type === 'Polygon' ? [record.boundary.coordinates] : record.boundary.coordinates;
    const geometry: MultiPolygon = polygons.map(polygon => polygon.map(ring => ring.map(([lng, lat]) => [lng, lat])));
    const group = groups.get(name) ?? [];
    group.push(...geometry);
    groups.set(name, group);
  }
  return [...groups].map(([name, polygons]) => ({
    name,
    geometry: { type: 'MultiPolygon' as const, coordinates: polygonClipping.union([polygons[0]], ...polygons.slice(1)) },
  }));
}

export default function NeighbourhoodBoundaryMap({ records, boundaryRecords, ward, district, loadingRecords, selected, compared, onSelect, onActivitySelect, onOpenFilters, options, enabled, permitYear, permitNeighbourhood, children }: {
  records: CityNeighbourhood[];
  boundaryRecords: CityNeighbourhood[];
  ward: string;
  district: string;
  loadingRecords: boolean;
  selected: string;
  compared?: string[];
  onSelect: (key: string) => void;
  onOpenFilters: () => void;
  onActivitySelect: (selection: NeighbourhoodActivitySelection) => void;
  options: BoundaryStyle;
  enabled: NeighbourhoodLayer[];
  permitNeighbourhood: string;
  permitYear: string;
  children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const fittedWard = useRef('');
  const boundaries = useRef<L.GeoJSON | null>(null);
  const paths = useRef(new Map<string, { path: L.Path; record: CityNeighbourhood }>());
  const [bounds, setBounds] = useState('');
  const [layers, setLayers] = useState<Partial<Record<NeighbourhoodLayer, { data?: LayerData; unavailable?: boolean }>>>({});
  const [activityPhase, setActivityPhase] = useState<'idle' | 'fetching' | 'plotting'>('idle');
  const loading = activityPhase !== 'idle';
  const [retry, setRetry] = useState(0);

  const districts = useMemo(() => {
    if (!ward && !district) return [];
    const matching = boundaryRecords.filter(record => ward ? record.ward === ward : record.district === district);
    return groupedOutlines(matching, 'district')
      .sort((left, right) => left.name.localeCompare(right.name, 'en-CA'))
      .map((outline, index) => ({
        ...outline,
        colour: districtColours[index] ?? `hsl(${(index * 137.508) % 360}, 65%, 35%)`,
      }));
  }, [boundaryRecords, ward, district]);

  useEffect(() => {
    if (!container.current) return;
    const element = container.current;
    const map = L.map(element, { scrollWheelZoom: true, minZoom: 9, maxZoom: 18, maxBounds: city.pad(.25) }).setView([53.53, -113.5], 10);
    map.createPane('geographic-outlines').style.zIndex = '420';
    map.createPane('neighbourhood-activity').style.zIndex = '430';
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    mapRef.current = map;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setBounds(viewport(map)), 200);
    };
    const resize = new ResizeObserver(() => { map.invalidateSize({ pan: false }); schedule(); });
    resize.observe(element);
    map.on('moveend zoomend', schedule);
    schedule();
    return () => {
      window.clearTimeout(timer);
      resize.disconnect();
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!ward && !district) {
      fittedWard.current = '';
      return;
    }
    const wardRecords = ward ? boundaryRecords.filter(record => record.ward === ward) : [];
    const overlays = L.layerGroup().addTo(map);
    const outline = { pane: 'geographic-outlines', interactive: false, fill: false } as const;

    const wardBounds = L.latLngBounds([]);
    for (const { name, geometry, colour } of districts) {
      const shape = L.geoJSON(geometry, { ...outline, style: { stroke: false, fill: true, fillColor: colour, fillOpacity: 0.42 } }).addTo(overlays);
      if (ward && shape.getBounds().isValid()) {
        const label = document.createElement('span');
        label.textContent = name;
        label.style.color = colour;
        L.tooltip({ permanent: true, direction: 'center', className: 'neighbourhood-district-label' })
          .setLatLng(shape.getBounds().getCenter()).setContent(label).addTo(overlays);
      }
    }
    for (const { geometry } of groupedOutlines(wardRecords, 'ward')) {
      const shape = L.geoJSON(geometry, { ...outline, style: { color: civicWardColour, weight: 4 } }).addTo(overlays);
      if (ward) wardBounds.extend(shape.getBounds());
    }
    if (ward !== fittedWard.current && wardBounds.isValid()) map.fitBounds(wardBounds, { padding: [30, 30], maxZoom: 14 });
    fittedWard.current = ward;
    return () => { overlays.remove(); };
  }, [boundaryRecords, ward, district, districts]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const byKey = new Map(records.map(record => [neighbourhoodKey(record), record]));
    const layer = L.geoJSON(records.flatMap(record => record.boundary ? [{
      type: 'Feature' as const, geometry: record.boundary, properties: { key: neighbourhoodKey(record) },
    }] : []), {
      onEachFeature(feature, item) {
        if (!(item instanceof L.Path)) return;
        const key = feature.properties.key;
        const record = byKey.get(key);
        if (!record) return;
        paths.current.set(key, { path: item, record });
        item.on('click', () => onSelect(key));
        item.on('add', () => {
          const target = item.getElement();
          target?.setAttribute('tabindex', '0');
          target?.setAttribute('role', 'button');
          target?.setAttribute('aria-label', neighbourhoodName(record));
          target?.addEventListener('keydown', event => {
            if (event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              onSelect(key);
            }
          });
        });
      },
    }).addTo(map);
    boundaries.current = layer;
    if (layer.getBounds().isValid()) map.fitBounds(layer.getBounds(), { padding: [16, 16], maxZoom: 14 });
    return () => { paths.current.clear(); boundaries.current = null; layer.remove(); };
  }, [records, onSelect]);

  useEffect(() => {
    for (const [key, { path, record }] of paths.current) {
      const active = key === selected;
      const inComparison = compared?.includes(key);
      const hasDistrictFill = districts.some(({ name }) => record.district === name) && (!ward || record.ward === ward);
      const normalStyle = boundaryStyle(record, options, active || !!inComparison, hasDistrictFill);
      if (inComparison && !active) Object.assign(normalStyle, { color: '#b06820', dashArray: '6 4' });
      path.setStyle(normalStyle);
      path.getElement()?.setAttribute('aria-pressed', String(active));
      if (active) path.bringToFront();
      path.off('mouseover mouseout');
      path.unbindTooltip();
      if (options.hover) {
        const info = options.hoverField === 'district' ? record.district : options.hoverField === 'number' ? record.number : record.ward;
        path.bindTooltip(tooltip(neighbourhoodName(record), [info]), { sticky: true });
        path.on('mouseover', () => path.setStyle(boundaryStyle(record, options, true, hasDistrictFill)));
        path.on('mouseout', () => path.setStyle(normalStyle));
      }
    }
  }, [selected, compared, records, options, districts, ward]);

  useEffect(() => {
    const area = L.latLngBounds([]);
    const keys = compared && compared.length > 1 ? [...new Set([...compared, selected])] : [selected];
    for (const key of keys) {
      const path = paths.current.get(key)?.path;
      if (path instanceof L.Polygon) area.extend(path.getBounds());
    }
    if (area.isValid()) {
      mapRef.current?.fitBounds(area, { padding: [22, 22], maxZoom: 15,
        animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches });
    }
  }, [selected, compared, records]);

  useEffect(() => {
    if (!bounds || !enabled.length) { setActivityPhase('idle'); setLayers({}); return; }
    const request = new AbortController();
    setActivityPhase('fetching');
    const period: Record<string, string> = permitYear ? { start: `${permitYear}-01-01`, end: `${permitYear}-12-31` } : {};
    if (permitNeighbourhood) period.neighbourhood = permitNeighbourhood;
    Promise.all(enabled.map(async key => {
      try {
        const data = await getMunicipalLayer(key, bounds, key === 'building' || key === 'development' ? period : {}, request.signal);
        return [key, { data }] as const;
      } catch { return [key, { unavailable: true }] as const; }
    })).then(entries => {
      if (request.signal.aborted) return;
      setLayers(Object.fromEntries(entries));
      setActivityPhase('plotting');
    });
    return () => request.abort();
  }, [bounds, enabled, permitYear, permitNeighbourhood, retry]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const overlays = enabled.flatMap(key => {
      const data = layers[key]?.data;
      if (!data) return [];
      const { label, colour } = neighbourhoodLayers[key];
      return [L.geoJSON(data, {
        pane: 'neighbourhood-activity',
        style: { color: colour, weight: 2, fillOpacity: .35 },
        pointToLayer: (feature, point) => L.circleMarker(point, {
          pane: 'neighbourhood-activity', radius: key === 'requests' ? Math.min(12, 4 + Math.log(feature.properties.count ?? 1)) : 5,
          color: '#fff', weight: 1, fillColor: colour, fillOpacity: .85,
        }),
        onEachFeature: (feature, item) => {
          const record = feature.properties;
          const content = () => tooltip(record.address || record.label || label, [record.neighbourhood, record.category, record.status, record.record_date]);
          item.bindTooltip(content, { sticky: true });
          item.on('click', () => onActivitySelect({ layer: key, record }));
        },
      }).addTo(map)];
    });
    return () => overlays.forEach(layer => layer.remove());
  }, [enabled, layers, onActivitySelect]);

  useEffect(() => {
    if (activityPhase !== 'plotting') return;
    const frame = requestAnimationFrame(() => setActivityPhase('idle'));
    return () => cancelAnimationFrame(frame);
  }, [activityPhase, layers]);

  return <div className="min-w-0">
    <div className="neighbourhood-map-surface">
      <div ref={container} role="region" aria-label="Edmonton neighbourhood boundary map" className="neighbourhood-map-canvas rounded-lg border border-slate-200 dark:border-slate-700" />
      <button type="button" className="absolute right-3 top-3 min-h-10 rounded-md border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 shadow-sm"
        onClick={() => {
          const area = boundaries.current?.getBounds();
          if (area?.isValid()) mapRef.current?.fitBounds(area, { padding: [16, 16], maxZoom: 14 });
        }}>Fit boundaries</button>
      {(loadingRecords || loading) && <div role="status" className="neighbourhood-map-loading">
        <LoaderCircle size={17} className="motion-safe:animate-spin" aria-hidden="true" />
        {loadingRecords ? 'Loading neighbourhoods…' : activityPhase === 'plotting' ? 'Plotting map activity…' : 'Loading map activity…'}
      </div>}
      <button type="button" className="neighbourhood-map-filter" aria-haspopup="dialog"
        aria-label="Map settings" title="Map settings" onClick={onOpenFilters}>
        <SlidersHorizontal size={20} aria-hidden="true" />
      </button>
      {children}
    </div>
    <div role="group" aria-label="Boundary legend" className="neighbourhood-boundary-legend">
      <span><i aria-hidden="true" style={{ borderColor: neighbourhoodColour }} />Neighbourhood boundary</span>
      {ward && <span><i aria-hidden="true" style={{ borderColor: civicWardColour }} />Civic ward</span>}
      {districts.map(({ name, colour }) => (
        <span key={name}><i aria-hidden="true" className="neighbourhood-district-swatch" style={{ backgroundColor: colour }} />{name}</span>
      ))}
    </div>
    <div role="status" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
      {!loading && enabled.map(key => {
        const state = layers[key];
        return state?.unavailable ? <span key={key}>{neighbourhoodLayers[key].label} unavailable</span> : state?.data && <span key={key}>
          {neighbourhoodLayers[key].label} · {state.data.features.length} in view{state.data.limited ? ' · zoom in for more' : ''}{state.data.staged ? ' · partial import' : ''}
        </span>;
      })}
      {!loading && enabled.some(key => layers[key]?.unavailable) && <button type="button" className="font-semibold text-indigo-700 dark:text-indigo-300"
        onClick={() => setRetry(value => value + 1)}>Retry layers</button>}
    </div>
  </div>;
}
