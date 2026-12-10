import { ChevronLeft, ChevronRight, Megaphone, Pause, Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { announcements, announcementStatus } from '../data/announcements';

const notices = [...announcements.filter(item => item.urgent), ...announcements.filter(item => !item.urgent)];

export default function AnnouncementBar() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (notices.length < 2 || paused || hovered || focused) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const timer = window.setInterval(() => {
      if (!document.hidden && !reducedMotion.matches) {
        setIndex(current => (current + 1) % notices.length);
      }
    }, 7000);
    return () => window.clearInterval(timer);
  }, [paused, hovered, focused]);

  const notice = notices[index];
  if (!notice) return null;

  const status = announcementStatus(notice);
  const change = (step: number) => setIndex(current => (current + step + notices.length) % notices.length);
  return (
    <section aria-label="Brokerage announcements"
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
      className="home-announcement" data-urgent={notice.urgent}>
      <div className="home-announcement-message">
        <span className="home-announcement-icon"><Megaphone size={20} aria-hidden="true" /></span>
        <div aria-live={paused || hovered || focused ? 'polite' : 'off'}>
          <span className="home-announcement-status">{status.label}</span>
          <strong className="home-announcement-title">{notice.title}</strong>
          {notice.deadlineVerified && notice.dueDate && <span className="home-announcement-deadline">{status.deadline}</span>}
        </div>
      </div>
      <div className="home-announcement-actions">
        <a href={notice.actionHref || '/resources/news-and-events/#announcements-list'} className="home-announcement-link">
          {notice.actionHref ? 'Review now' : 'View announcements'}
        </a>
        {notices.length > 1 && (
          <div className="home-announcement-controls">
            <button type="button" aria-label={paused ? 'Resume announcements' : 'Pause announcements'}
              onClick={() => setPaused(value => !value)}>
              {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
            </button>
            <button type="button" aria-label="Previous announcement" onClick={() => change(-1)}>
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <span>{index + 1} / {notices.length}</span>
            <button type="button" aria-label="Next announcement" onClick={() => change(1)}>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
