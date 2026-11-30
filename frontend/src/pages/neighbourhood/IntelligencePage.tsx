import { MapPinned } from 'lucide-react';
import CityNeighbourhoodDirectory from '../../components/CityNeighbourhoodDirectory';
import ResourcePage from '../../components/shared/ResourcePage';

export default function IntelligencePage() {
  return <ResourcePage category="Neighbourhoods" title="Neighbourhood Intelligence"
    description="Explore Edmonton neighbourhood boundaries and local activity." icon={MapPinned} accent="">
    <CityNeighbourhoodDirectory />
  </ResourcePage>;
}
