import type { FeatureCollection, Geometry } from 'geojson';
import { getJson } from './http';

export type MunicipalRecord = {
  id: number; label: string; address: string; neighbourhood: string; category: string; status: string;
  record_date: string | null; amount: number | string | null;
};
export type LookupChoice = MunicipalRecord & { source: string; center: [number, number] | null };
export type LayerData = FeatureCollection<Geometry, Partial<MunicipalRecord> & { count?: number }> & { limited: boolean; staged?: boolean };
const root = '/api/property-intelligence/';
export const getMunicipalLayer = (key: string, bounds: string, filters: Record<string, string> = {}, signal?: AbortSignal) => getJson<LayerData>(`${root}layers/${key}/?${new URLSearchParams({ bounds, ...filters })}`, signal);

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
  sections: Record<string, { available: boolean; count: number; records: (MunicipalRecord & { period?: string; overlay_code?: string | null; overlay_name?: string | null })[] }>;
  requests: { available: boolean; staged?: boolean; count: number; days: number; categories: { category: string; count: number }[] };
};
export const getNeighbourhoodResearch = (name: string, signal?: AbortSignal) =>
  getJson<NeighbourhoodResearch>(`${root}neighbourhood/?${new URLSearchParams({ name })}`, signal);

export type NeighbourhoodPermit = 'building' | 'development';
export const getNeighbourhoodPermits = (name: string, permit: NeighbourhoodPermit, offset: number, signal?: AbortSignal) =>
  getJson<{ records: MunicipalRecord[]; next_offset: number | null }>(
    `${root}neighbourhood/?${new URLSearchParams({ name, permit, offset: String(offset) })}`, signal,
  );
