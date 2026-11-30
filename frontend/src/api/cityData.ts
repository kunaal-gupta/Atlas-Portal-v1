import type { MultiPolygon, Polygon } from 'geojson';
import { getJson } from './http';

export type CitySource = 'assessment' | 'building' | 'development';
export type CityRow = Record<string, string | number | boolean | null>;
export type CityResult = {
  source_url: string;
  year?: string | null;
  totals?: CityRow;
  neighbourhoods?: CityRow[];
  months?: CityRow[];
  records?: CityRow[];
};

export function getCityData(source: CitySource, operation: 'summary' | 'lookup' | 'recent', filters: Record<string, string> = {}, signal?: AbortSignal) {
  const query = new URLSearchParams(filters);
  return getJson<CityResult>(`/api/city-data/${source}/${operation}/?${query}`, signal);
}

export function getAddressSuggestions(query: string, after: string, signal: AbortSignal) {
  const params = new URLSearchParams({ q: query });
  if (after) params.set('after', after);
  return getJson<{ addresses: string[]; next_after: string | null; available: boolean }>(
    `/api/property-intelligence/address-suggestions/?${params}`, signal,
  );
}

export const getAddressContext = (address: string, signal?: AbortSignal) =>
  getJson<Record<'parcels' | 'property' | 'suites' | 'zoning' | 'overlays', CityResult | null>>(
    `/api/property-intelligence/address-context/?${new URLSearchParams({ address })}`, signal,
  );

export const citySourceLabels: Record<CitySource, string> = {
  assessment: 'Property assessment',
  building: 'Building permits',
  development: 'Development permits',
};

export type AssessmentPoint = {
  account_number?: string | null;
  lat: number;
  lng: number;
  value: number | string | null;
  neighbourhood: string | null;
  address?: string;
  ward?: string | null;
  assessment_class?: string | null;
  assessment_class_2?: string | null;
  assessment_class_3?: string | null;
  tax_class?: string | null;
  garage?: string | null;
  suite?: string | null;
};

export type AssessmentMapResult = {
  points: AssessmentPoint[];
  coverage?: [string, string] | null;
  limited: boolean;
  limit: number;
  year: string | null;
  source_url: string;
};

export function getAssessmentFilterOptions(signal: AbortSignal) {
  return getJson<{ tax_classes: string[]; assessment_classes: string[] }>('/api/city-data/assessment/filters/', signal);
}

export function getAssessmentMap(bounds: string, filters: Record<string, string>, signal?: AbortSignal) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));
  if (bounds) query.set('bounds', bounds);
  return getJson<AssessmentMapResult>(`/api/city-data/assessment/map/?${query}`, signal);
}

export type CityNeighbourhood = {
  number: string;
  name: string;
  display_name: string;
  description: string;
  start_date: string;
  end_date: string;
  ward: string;
  district: string;
  boundary: Polygon | MultiPolygon | null;
};

type NeighbourhoodResult = { results: CityNeighbourhood[]; source_url: string };
let pendingNeighbourhoods: Promise<NeighbourhoodResult> | undefined;

export function getNeighbourhoods() {
  pendingNeighbourhoods ??= getJson<NeighbourhoodResult>('/api/city-data/neighbourhoods/')
    .finally(() => { pendingNeighbourhoods = undefined; });
  return pendingNeighbourhoods;
}

export function neighbourhoodName(record: CityNeighbourhood) {
  return record.display_name || record.name;
}

export function neighbourhoodKey(record: CityNeighbourhood) {
  return `${record.number}:${record.start_date}:${record.name}`;
}

type AssessmentHistoryResult = {
  available: boolean;
  staged?: boolean;
  source_url: string;
  imported_at: string | null;
  years: { assessment_year: number; assessed_value: number; count?: number }[];
};

export function getAssessmentHistory(scope: 'account' | 'neighbourhood', value: string, signal?: AbortSignal) {
  return getJson<AssessmentHistoryResult>(
    `/api/city-data/assessment-history/?${new URLSearchParams({ [scope]: value })}`, signal,
  );
}
