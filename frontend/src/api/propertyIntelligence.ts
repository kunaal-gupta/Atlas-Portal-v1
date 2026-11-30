import type { FeatureCollection, Geometry } from 'geojson';
import { getJson } from './http';

export type MunicipalLayer = {
  key: string; label: string; group: string; colour: string; cadence: string; source_url: string; map_enabled?: boolean;
  imported_at: string | null; rows: number | null; geo_rows: number | null;
};
export type MunicipalRecord = {
  id: number; label: string; address: string; neighbourhood: string; category: string; status: string;
  record_date: string | null; amount: number | string | null;
};
export type LookupChoice = MunicipalRecord & { source: string; center: [number, number] | null };
export type LayerData = FeatureCollection<Geometry, Partial<MunicipalRecord> & { count?: number }> & { limited: boolean };
export type RecordGroup = { available: boolean; source_url: string; records: MunicipalRecord[]; count?: number };
export type PropertyDetails = {
  property: MunicipalRecord; source_url: string; address_matched: boolean;
  sections: Record<string, RecordGroup>; spatial: Record<string, RecordGroup>;
  details: Record<string, { label: string; value: string | number }[]>;
  nearby: (MunicipalRecord & { source: string })[]; official_zoning_url: string;
};
export type PermitAnalytics = {
  year: number;
  neighbourhoods: { neighbourhood: string; count: number }[];
  results: Record<string, {
    available: boolean; source_url: string; undated: number; total: number; previous_total: number;
    construction_value: string | number | null; units_added: number | null;
    months: { month: string; count: number; declared_value: string | number | null }[];
    neighbourhoods: { neighbourhood: string; count: number }[];
  }>;
};

const root = '/api/property-intelligence/';
export const getMunicipalLayers = () => getJson<{ layers: MunicipalLayer[]; monitor_url: string | null }>(root);
export const getMunicipalLayer = (key: string, bounds: string, filters: Record<string, string> = {}, signal?: AbortSignal) => getJson<LayerData>(`${root}layers/${key}/?${new URLSearchParams({ bounds, ...filters })}`, signal);
export const lookupMunicipal = (query: string) => getJson<{ results: LookupChoice[]; available: boolean }>(`${root}lookup/?q=${encodeURIComponent(query)}`);
export const getMunicipalDetails = (key: string, id: number) => getJson<PropertyDetails>(`${root}records/${key}/${id}/`);
export const getPermitAnalytics = (year: number, neighbourhood = "") => getJson<PermitAnalytics>(`${root}analytics/?${new URLSearchParams({ year: String(year), neighbourhood })}`);

export type ExplorerColumn = { id: string; kind: 'text' | 'number' | 'date' | 'boolean' | 'geometry' };
export type ExplorerRow = { record: LookupChoice; values: Record<string, unknown> };
export type ExplorerData = {
  columns: ExplorerColumn[]; results: ExplorerRow[]; page: number; has_next: boolean;
  source_rows: number | null; imported_at: string | null;
};
export const municipalExplorerUrl = (key: string, params: Record<string, string>) =>
  `${root}data/${key}/?${new URLSearchParams(params)}`;
export const getMunicipalExplorer = (key: string, params: Record<string, string>, signal?: AbortSignal) =>
  getJson<ExplorerData>(municipalExplorerUrl(key, params), signal);

export type NeighbourhoodResearch = {
  assessments: { available: boolean; average: number | null; count: number };
  sections: Record<string, { available: boolean; count: number; records: (MunicipalRecord & { period?: string })[] }>;
  requests: { available: boolean; count: number; days: number; categories: { category: string; count: number }[] };
};
export const getNeighbourhoodResearch = (name: string, signal?: AbortSignal) =>
  getJson<NeighbourhoodResearch>(`${root}neighbourhood/?${new URLSearchParams({ name })}`, signal);

export type NeighbourhoodPermit = 'building' | 'development';
export const getNeighbourhoodPermits = (name: string, permit: NeighbourhoodPermit, offset: number, signal?: AbortSignal) =>
  getJson<{ records: MunicipalRecord[]; next_offset: number | null }>(
    `${root}neighbourhood/?${new URLSearchParams({ name, permit, offset: String(offset) })}`, signal,
  );
