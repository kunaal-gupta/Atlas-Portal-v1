import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getEdmontonNews, getNews, type EdmontonHeadline } from '../../api/news';
import type { NewsItem } from '../../types';

const tabs = ['Real Estate', 'Brokerage', 'Training'] as const;
const stockPhotos = Array.from({ length: 20 }, (_, index) =>
  `/images/news-stock/photo-${String(index + 1).padStart(2, '0')}.webp`);
const trainingPattern = /\b(training|workshops?|learning|clinics?|webinars?)\b/i;
const edmontonSearch = 'https://news.google.com/search?q=Edmonton+real+estate&hl=en-CA&gl=CA&ceid=CA:en';
const dateFormat = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'America/Edmonton' });

type Feed<T> = { items: T[]; status: 'loading' | 'ready' | 'error' };

function StoryThumbnail({ src, fallback }: { src?: string; fallback: string }) {
  const [failed, setFailed] = useState(false);
  const sourcePhoto = failed ? undefined : src;
  return (
    <span className="news-story-image">
      <img src={sourcePhoto || fallback} alt="" loading="lazy" decoding="async" width={480} height={270}
        referrerPolicy="no-referrer" onError={sourcePhoto ? () => setFailed(true) : undefined} />
      {!sourcePhoto && <span className="news-story-photo-label">Stock photo</span>}
    </span>
  );
}

export default function NewsUpdates({ expanded = false }: { expanded?: boolean }) {
  const [tab, setTab] = useState<(typeof tabs)[number]>('Real Estate');
  const [position, setPosition] = useState(0);
  const track = useRef<HTMLUListElement>(null);
  const [market, setMarket] = useState<Feed<EdmontonHeadline> & { stale?: boolean }>({ items: [], status: 'loading' });
  const [internal, setInternal] = useState<Feed<NewsItem>>({ items: [], status: 'loading' });

  useEffect(() => {
    let active = true;
    getEdmontonNews().then(({ results, stale }) => {
      if (active) setMarket({ items: results, stale, status: 'ready' });
    }).catch(() => { if (active) setMarket({ items: [], status: 'error' }); });
    getNews().then(items => {
      if (active) setInternal({ items, status: 'ready' });
    }).catch(() => { if (active) setInternal({ items: [], status: 'error' }); });
    return () => { active = false; };
  }, []);

  const external = tab === 'Real Estate';
  const status = external ? market.status : internal.status;
  const items = external ? market.items.map(article => ({
    title: article.title, url: article.url, publisher: article.publisher, publishedAt: article.published_at, imageUrl: article.image_url, summary: article.summary,
  })) : internal.items
    .filter(item => trainingPattern.test(`${item.title} ${item.keywords || ''}`) === (tab === 'Training'))
    .map(item => ({ title: item.title, url: item.url || '/resources/news-and-events/', publisher: 'Atlas', publishedAt: item.published_at, imageUrl: undefined, summary: item.summary }));
  const featuredIndex = Math.max(0, items.slice(0, 3).findIndex(story => story.imageUrl));
  const photoOffset = tabs.indexOf(tab) * 7;
  const stories = items.slice(0, external ? 100 : 10).map((story, index) => ({
    ...story,
    fallback: stockPhotos[(photoOffset + index) % stockPhotos.length],
  }));
  const visibleStories = !expanded && featuredIndex > 0
    ? [stories[featuredIndex], ...stories.slice(0, featuredIndex), ...stories.slice(featuredIndex + 1)]
    : stories;
  const hasCarousel = !expanded && visibleStories.length > 1;
  const move = (step: number) => {
    const carousel = track.current;
    if (!carousel || !hasCarousel) return;
    const next = (position + step + visibleStories.length) % visibleStories.length;
    carousel.scrollTo({ left: next * carousel.clientWidth });
  };

  return (
    <section id="news" aria-labelledby="news-heading" className={`home-panel news-section min-w-0${expanded ? ' mt-5' : ''}`}>
      <div className="news-heading-row">
        <h2 id="news-heading" className="home-section-title">News &amp; updates</h2>
        {!expanded && <a href="/resources/news-and-events/#news" aria-label={external ? 'View all Edmonton real estate news' : 'View all Atlas updates'} className="news-more">
          View all <ArrowUpRight aria-hidden="true" size={14} />
        </a>}
      </div>
      <div className="news-toolbar">
        <div role="group" aria-label="News category" className="news-categories">
          {tabs.map(name => (
            <button key={name} type="button" aria-pressed={tab === name} onClick={() => {
              if (name !== tab) {
                setPosition(0);
                setTab(name);
              }
            }}>
              {name}
            </button>
          ))}
        </div>
        {hasCarousel && <div className="news-carousel-controls" role="group" aria-label="Browse stories">
          <button type="button" aria-label="Previous story" onClick={() => move(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
          <span aria-live="polite">{position + 1} / {visibleStories.length}</span>
          <button type="button" aria-label="Next story" onClick={() => move(1)}><ChevronRight size={16} aria-hidden="true" /></button>
        </div>}
      </div>
      {status === 'loading' && <p role="status" className="py-2 text-sm text-slate-500">Loading news…</p>}
      {status === 'error' && <p role="status" className="py-2 text-sm text-slate-500">{external ? 'Edmonton headlines are unavailable.' : 'Atlas updates are unavailable.'}</p>}
      {status === 'ready' && !items.length && <p className="py-2 text-sm text-slate-500">No recent articles in this category.</p>}
      {external && market.stale && <p className="text-xs text-slate-500">Showing previously fetched headlines.</p>}
      {visibleStories.length > 0 && <ul key={tab} ref={track}
        className={expanded ? 'news-story-grid' : 'news-story-grid news-story-grid-home'}
        onScroll={hasCarousel ? event => {
          const { scrollLeft, clientWidth } = event.currentTarget;
          if (clientWidth) setPosition(Math.min(visibleStories.length - 1, Math.round(scrollLeft / clientWidth)));
        } : undefined}>
        {visibleStories.map(({ title, url, publishedAt, publisher, imageUrl, summary, fallback }, index) => {
          const date = publishedAt ? new Date(publishedAt) : null;
          return (
            <li key={`${url}-${index}`} className={!expanded ? 'news-story-lead' : undefined}>
              <a href={url} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined}
                className="news-story">
                <StoryThumbnail key={imageUrl} src={imageUrl} fallback={fallback} />
                <span className="news-story-content">
                  <span className="news-story-meta">
                    <span className="min-w-0 truncate">{publisher}</span>
                    {date && Number.isFinite(date.getTime()) && <time className="shrink-0" dateTime={date.toISOString()}>{dateFormat.format(date)}</time>}
                  </span>
                  <span className="news-story-headline">
                    <span className="news-story-title">{title}</span>
                    <ArrowUpRight aria-hidden="true" size={16} className="news-story-arrow" />
                  </span>
                  {summary && <span className="news-story-summary">{summary}</span>}
                </span>
              </a>
            </li>
          );
        })}
      </ul>}
      {expanded && external && (
        <a href={edmontonSearch} target="_blank" rel="noreferrer" className="news-more">
          View all Edmonton real estate news
          <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
        </a>
      )}
    </section>
  );
}
