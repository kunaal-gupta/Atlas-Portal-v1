import type { FeatureCollection, Geometry } from 'geojson';
import { getJson } from './http';

export type MunicipalLayer = {
  key: string; label: string; group: string; colour: string; cadence: string; source_url: string;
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
  results: Record<string, {
    available: boolean; source_url: string; undated: number;
    months: { month: string; count: number; declared_value: string | number | null }[];
    neighbourhoods: { neighbourhood: string; count: number }[];
  }>;
};

const root = '/api/property-intelligence/';
export const getMunicipalLayers = () => getJson<{ layers: MunicipalLayer[]; monitor_url: string | null }>(root);
export const getMunicipalLayer = (key: string, bounds: string) => getJson<LayerData>(`${root}layers/${key}/?bounds=${encodeURIComponent(bounds)}`);
export const lookupMunicipal = (query: string) => getJson<{ results: LookupChoice[]; available: boolean }>(`${root}lookup/?q=${encodeURIComponent(query)}`);
export const getMunicipalDetails = (key: string, id: number) => getJson<PropertyDetails>(`${root}records/${key}/${id}/`);
export const getPermitAnalytics = (year: number) => getJson<PermitAnalytics>(`${root}analytics/?year=${year}`);
