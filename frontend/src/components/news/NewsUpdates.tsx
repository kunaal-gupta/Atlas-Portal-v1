import { ArrowUpRight } from 'lucide-react';
import { useEffect, useState } from 'react';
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
    title: article.title, url: article.url, publisher: article.publisher, publishedAt: article.published_at, imageUrl: article.image_url,
  })) : internal.items
    .filter(item => trainingPattern.test(`${item.title} ${item.keywords || ''}`) === (tab === 'Training'))
    .map(item => ({ title: item.title, url: item.url || '/resources/news-and-events/', publisher: 'Atlas', publishedAt: item.published_at, imageUrl: undefined }));
  const featuredIndex = Math.max(0, items.slice(0, 3).findIndex(story => story.imageUrl));
  const featuredStory = items[featuredIndex];
  const photoOffset = tabs.indexOf(tab) * 7;
  const visibleStories = expanded
    ? items.slice(0, external ? 100 : 10)
    : featuredStory ? [featuredStory] : [];

  return (
    <section id="news" aria-labelledby="news-heading" className={`home-panel news-section min-w-0${expanded ? ' mt-5' : ''}`}>
      <h2 id="news-heading" className="home-section-title">News &amp; updates</h2>
      <div role="group" aria-label="News category" className="news-categories">
        {tabs.map(name => (
          <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      {status === 'loading' && <p role="status" className="py-2 text-sm text-slate-500">Loading news…</p>}
      {status === 'error' && <p role="status" className="py-2 text-sm text-slate-500">{external ? 'Edmonton headlines are unavailable.' : 'Atlas updates are unavailable.'}</p>}
      {status === 'ready' && !items.length && <p className="py-2 text-sm text-slate-500">No recent articles in this category.</p>}
      {external && market.stale && <p className="text-xs text-slate-500">Showing previously fetched headlines.</p>}
      {visibleStories.length > 0 && <ul className={expanded ? 'news-story-grid' : 'news-story-grid news-story-grid-home'}>
        {visibleStories.map(({ title, url, publishedAt, publisher, imageUrl }, index) => {
          const date = publishedAt ? new Date(publishedAt) : null;
          const photoIndex = (photoOffset + (expanded ? index : featuredIndex)) % stockPhotos.length;
          return (
            <li key={`${url}-${index}`} className={!expanded && index === 0 ? 'news-story-lead' : undefined}>
              <a href={url} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined}
                className="news-story">
                <StoryThumbnail key={imageUrl} src={imageUrl} fallback={stockPhotos[photoIndex]} />
                <span className="news-story-content">
                  <span className="news-story-meta">
                    <span className="min-w-0 truncate">{publisher}</span>
                    {date && Number.isFinite(date.getTime()) && <time className="shrink-0" dateTime={date.toISOString()}>{dateFormat.format(date)}</time>}
                  </span>
                  <span className="news-story-headline">
                    <span className="news-story-title">{title}</span>
                    <ArrowUpRight aria-hidden="true" size={16} className="news-story-arrow" />
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>}
      {(!expanded || external) && (
        <a href={expanded && external ? edmontonSearch : '/resources/news-and-events/#news'}
          target={expanded && external ? '_blank' : undefined} rel={expanded && external ? 'noreferrer' : undefined}
          className="news-more">
          {external ? 'View all Edmonton real estate news' : 'View all Atlas updates'}
          <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
        </a>
      )}
    </section>
  );
}
