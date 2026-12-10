import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getEdmontonNews, getNews, type EdmontonHeadline } from '../../api/news';
import DevelopmentWatch from '../DevelopmentWatch';
import type { NewsItem } from '../../types';

const tabs = ['Real Estate', 'Brokerage', 'Training', 'Development Watch'] as const;
const trainingPattern = /\b(training|workshops?|learning|clinics?|webinars?)\b/i;
const edmontonSearch = 'https://news.google.com/search?q=Edmonton+real+estate&hl=en-CA&gl=CA&ceid=CA:en';
const dateFormat = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'America/Edmonton' });

type Feed<T> = { items: T[]; status: 'loading' | 'ready' | 'error' };

function StoryIllustration({ storyKey }: { storyKey: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const seed = Array.from(storyKey).reduce((hash, character) => Math.imul(hash ^ character.charCodeAt(0), 16777619), 2166136261) >>> 0;
    const hue = [22, 44, 155, 177, 208, 278][seed % 6];
    const sky = context.createLinearGradient(0, 0, 480, 270);
    sky.addColorStop(0, `hsl(${hue} 38% 24%)`);
    sky.addColorStop(1, `hsl(${hue} 35% 46%)`);
    context.fillStyle = sky;
    context.fillRect(0, 0, 480, 270);

    context.fillStyle = `hsl(${hue} 51% 81%)`;
    context.beginPath();
    context.arc(110 + (seed % 230), 78, 26 + (seed % 17), 0, Math.PI * 2);
    context.fill();

    for (let column = 0; column < 8; column++) {
      const height = 48 + ((seed >>> (column * 3)) % 119);
      const left = column * 64;
      context.fillStyle = `hsl(${hue} 28% ${18 + (column % 3) * 8}%)`;
      context.fillRect(left, 270 - height, 54, height);
      context.fillStyle = `hsl(${hue} 25% 72%)`;
      for (let top = 282 - height; top < 259; top += 22) {
        context.fillRect(left + 11, top, 7, 9);
        context.fillRect(left + 34, top, 7, 9);
      }
    }
  }, [storyKey]);

  return <span className="news-story-art">
    <canvas ref={canvas} width={480} height={270} aria-hidden="true" />
    <span className="news-story-art-label">Illustration</span>
  </span>;
}

function StoryThumbnail({ src, storyKey }: { src?: string; storyKey: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <span className="news-story-image"><StoryIllustration storyKey={storyKey} /></span>;
  }
  return (
    <span className="news-story-image">
      <img src={src} alt="" loading="lazy" decoding="async" width={480} height={270}
        referrerPolicy="no-referrer" onError={() => setFailed(true)} />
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
  const stories = items.slice(0, expanded ? (external ? 100 : 10) : 3);
  const featuredIndex = expanded ? -1 : stories.findIndex(story => story.imageUrl);
  const visibleStories = featuredIndex > 0
    ? [stories[featuredIndex], ...stories.filter((_, index) => index !== featuredIndex)]
    : stories;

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
      {tab === 'Development Watch' ? <DevelopmentWatch /> : <>
        {status === 'loading' && <p role="status" className="py-2 text-sm text-slate-500">Loading news…</p>}
        {status === 'error' && <p role="status" className="py-2 text-sm text-slate-500">{external ? 'Edmonton headlines are unavailable.' : 'Atlas updates are unavailable.'}</p>}
        {status === 'ready' && !items.length && <p className="py-2 text-sm text-slate-500">No recent articles in this category.</p>}
        {external && market.stale && <p className="text-xs text-slate-500">Showing previously fetched headlines.</p>}
        {visibleStories.length > 0 && <ul className={expanded ? 'news-story-grid' : 'news-story-grid news-story-grid-home'}>
          {visibleStories.map(({ title, url, publishedAt, publisher, imageUrl }, index) => {
            const date = publishedAt ? new Date(publishedAt) : null;
            return (
              <li key={`${url}-${index}`} className={!expanded && index === 0 ? 'news-story-lead' : undefined}>
                <a href={url} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined}
                  className="news-story">
                  <StoryThumbnail key={imageUrl} src={imageUrl} storyKey={`${url}:${title}`} />
                  <span className="news-story-content">
                    <span className="news-story-meta">
                      <span className="min-w-0 truncate">{publisher}</span>
                      {date && Number.isFinite(date.getTime()) && <time className="shrink-0" dateTime={date.toISOString()}>{dateFormat.format(date)}</time>}
                    </span>
                    <span className="news-story-title">{title}</span>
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
      </>}
    </section>
  );
}
