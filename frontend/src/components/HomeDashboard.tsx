import AgentWorkspace from './AgentWorkspace';
import NewsUpdates from './news/NewsUpdates';

export default function HomeDashboard() {
  return (
    <div className="mt-3 grid items-start gap-3 md:grid-cols-2">
      <AgentWorkspace />
      <NewsUpdates />
    </div>
  );
}
