import AgentWorkspace from './AgentWorkspace';
import NewsUpdates from './news/NewsUpdates';

export default function HomeDashboard() {
  return (
    <div data-stage="dashboard" className="home-enter home-dashboard mt-3">
      <AgentWorkspace />
      <NewsUpdates />
    </div>
  );
}
