import AgentWorkspace from './AgentWorkspace';
import NewsUpdates from './news/NewsUpdates';

export default function HomeDashboard() {
  return (
    <div data-stage="dashboard" className="home-enter mt-3 grid items-start gap-3 md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
      <AgentWorkspace />
      <NewsUpdates />
    </div>
  );
}
