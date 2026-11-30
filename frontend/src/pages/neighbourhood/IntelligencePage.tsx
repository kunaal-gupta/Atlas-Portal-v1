import { MapPinned } from 'lucide-react';
import CityNeighbourhoodDirectory from '../../components/CityNeighbourhoodDirectory';
import PageHeader from '../../components/shared/PageHeader';

export default function IntelligencePage() {
  return <div className="mx-auto max-w-[1600px] px-4 py-3 sm:px-6 lg:px-8">
    <PageHeader category="Neighbourhoods" title="Neighbourhood Intelligence"
    description="Explore Edmonton neighbourhood boundaries and local activity." icon={MapPinned} accent="" />
    <CityNeighbourhoodDirectory />
  </div>;
}
