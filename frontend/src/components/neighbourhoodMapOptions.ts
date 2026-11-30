import type { LayerData } from '../api/propertyIntelligence';

export const neighbourhoodLayers = {
  building: { label: 'Building permits', colour: '#2563eb' },
  development: { label: 'Development permits', colour: '#ea580c' },
  renewal: { label: 'Neighbourhood & alley renewal', colour: '#ac7716' },
  historic: { label: 'Historic resources', colour: '#8a43ab' },
  requests: { label: '311 requests', colour: '#d33b50' },
};
export type NeighbourhoodLayer = keyof typeof neighbourhoodLayers;

export const boundaryDefaults = { colour: '#168897', colourBy: '', opacity: 34, stroke: 1.5, hover: true, hoverField: 'district' };
export type BoundaryStyle = typeof boundaryDefaults;

export type NeighbourhoodActivitySelection = { layer: NeighbourhoodLayer; record: LayerData['features'][number]['properties'] };
