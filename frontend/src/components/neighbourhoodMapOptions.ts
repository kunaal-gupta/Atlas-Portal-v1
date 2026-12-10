import type { LayerData } from '../api/propertyIntelligence';

export const neighbourhoodLayers = {
  building: { label: 'Building permits', colour: '#2563eb', description: 'Construction, renovation, and demolition permit records.' },
  development: { label: 'Development permits', colour: '#ea580c', description: 'Proposed development and changes in land use.' },
  renewal: { label: 'Neighbourhood & alley renewal', colour: '#ac7716', description: 'City street, sidewalk, and alley renewal projects.' },
  historic: { label: 'Historic resources', colour: '#8a43ab', description: 'Sites and buildings listed as historic resources.' },
  requests: { label: '311 requests', colour: '#d33b50', description: 'City service requests grouped by location.' },
};
export type NeighbourhoodLayer = keyof typeof neighbourhoodLayers;

export const boundaryDefaults = { colour: '#168897', colourBy: '', opacity: 34, stroke: 1.5, hover: true, hoverField: 'district' };
export type BoundaryStyle = typeof boundaryDefaults;

export type NeighbourhoodActivitySelection = { layer: NeighbourhoodLayer; record: LayerData['features'][number]['properties'] };
