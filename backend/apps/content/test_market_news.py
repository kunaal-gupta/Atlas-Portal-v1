import json
from datetime import timedelta
from email.utils import format_datetime
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from .models import EdmontonHeadline, PortalAccess


class EdmontonNewsTests(TestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.client = APIClient()
        self.url = reverse("edmonton-news")
        self.user = get_user_model().objects.create_user(username="news-agent")
        PortalAccess.objects.create(user=self.user, role=PortalAccess.Role.READ_ONLY)

    @override_settings(APITUBE_API_KEY="")
    @patch("apps.content.market_news.fetch_google_headlines", side_effect=OSError)
    def test_feed_requires_portal_access_and_reports_upstream_failure(self, google):
        self.assertIn(self.client.get(self.url).status_code, (401, 403))
        self.client.force_authenticate(self.user)
        with self.assertLogs("apps.content.market_news", level="WARNING"):
            self.assertEqual(self.client.get(self.url).status_code, 503)
        google.assert_called_once()

    @override_settings(APITUBE_API_KEY="test-key")
    @patch("apps.content.market_news.fetch_google_headlines", return_value=[])
    @patch("apps.content.market_news.HTTPSConnection")
    def test_filters_and_caches_headlines_then_serves_stale_on_failure(self, connection_class, google):
        self.client.force_authenticate(self.user)
        connection = connection_class.return_value
        upstream = connection.getresponse.return_value
        upstream.status = 200
        article = {
            "title": "Edmonton home sales rise",
            "href": "https://publisher.example/homes?campaign=first",
            "source": {"domain": "publisher.example"},
            "published_at": (timezone.now() - timedelta(days=1)).isoformat(),
        }
        upstream.read.return_value = json.dumps({"results": [
            article,
            {**article, "href": "https://publisher.example/homes?campaign=duplicate"},
            {**article, "title": "Edmonton Oilers win", "href": "https://publisher.example/sport"},
            {**article, "href": "javascript:alert(1)"},
        ]}).encode()

        body = self.client.get(self.url).json()
        self.assertFalse(body["stale"])
        self.assertEqual(body["results"], [{
            "title": article["title"],
            "url": article["href"],
            "publisher": "publisher.example",
            "published_at": article["published_at"],
        }])
        method, target = connection.request.call_args.args
        self.assertEqual(method, "GET")
        self.assertEqual(parse_qs(urlsplit(target).query), {
            "title": ["Edmonton"], "language.code": ["en"], "per_page": ["10"],
        })
        self.assertEqual(connection.request.call_args.kwargs["headers"]["X-API-Key"], "test-key")
        self.assertEqual(self.client.get(self.url).json(), body)
        connection.request.assert_called_once()

        cache.clear()
        google.side_effect = OSError
        upstream.status = 429
        with self.assertLogs("apps.content.market_news", level="WARNING") as logs:
            self.assertEqual(self.client.get(self.url).json(), {**body, "stale": True})
        self.assertTrue(any("HTTP 429" in line for line in logs.output))
        self.assertNotIn("test-key", logs.output[0])

    @override_settings(APITUBE_API_KEY="test-key")
    @patch("apps.content.market_news.read_feed")
    def test_google_archive_keeps_recent_images_and_rejects_expired_records(self, read_feed):
        self.client.force_authenticate(self.user)
        recent = (timezone.now() - timedelta(days=2)).replace(microsecond=0)
        expired = recent - timedelta(days=30)
        image = "https://lh3.googleusercontent.com/example"
        articles = "".join(f"""<item>
          <title>Edmonton home sales {suffix} - Local Paper</title>
          <link>https://news.google.com/rss/articles/{suffix}</link>
          <pubDate>{format_datetime(date)}</pubDate>
          <source>Local Paper</source>
          <media:thumbnail url="{image}" />
        </item>""" for suffix, date in [("rise", recent), ("older", expired)])
        read_feed.return_value = f'<rss xmlns:media="http://search.yahoo.com/mrss/"><channel>{articles}</channel></rss>'.encode()
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"], [{
            "title": "Edmonton home sales rise",
            "url": "https://news.google.com/rss/articles/rise",
            "publisher": "Local Paper",
            "published_at": recent.isoformat(),
            "image_url": image,
        }])
        self.assertEqual(read_feed.call_args.args[0], "news.google.com")
        self.assertEqual(EdmontonHeadline.objects.count(), 1)
        cache.clear()
        self.assertEqual(self.client.get(self.url).json(), response.json())
        self.assertEqual(EdmontonHeadline.objects.count(), 1)

    @override_settings(APITUBE_API_KEY="")
    @patch("apps.content.market_news.read_feed")
    def test_fills_missing_thumbnail_from_the_matching_google_story(self, read_feed):
        self.client.force_authenticate(self.user)
        published = format_datetime(timezone.now() - timedelta(days=1))
        articles = "".join(f"""<item>
          <title>{story}</title>
          <link>https://news.google.com/rss/articles/{story}?oc=5</link>
          <pubDate>{published}</pubDate>
        </item>""" for story in ["Matched", "Unmatched"])
        read_feed.side_effect = [
            f"<rss><channel>{articles}</channel></rss>".encode(),
            b"""<article>
              <img src="https://t2.gstatic.com/faviconV2?client=NEWS">
              <a href="./read/Other">An unrelated story</a>
              <img src="https://lh3.googleusercontent.com/other-story">
            </article>
            <article>
              <figure><img src="./api/attachments/matched-thumbnail=w240-h160"></figure>
              <a href="./read/Matched?hl=en-CA">Matched</a>
            </article>""",
        ]
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        results = {item["title"]: item for item in response.json()["results"]}
        thumbnail = "https://news.google.com/api/attachments/matched-thumbnail=w240-h160"
        self.assertEqual(results["Matched"]["image_url"], thumbnail)
        self.assertNotIn("image_url", results["Unmatched"])
        self.assertEqual(EdmontonHeadline.objects.get(title="Matched").image_url, thumbnail)
        self.assertTrue(read_feed.call_args.args[1].startswith("/search?"))

    @override_settings(APITUBE_API_KEY="")
    @patch("apps.content.market_news.read_feed")
    def test_matches_an_adjacent_figure_without_borrowing_another_storys_photo(self, read_feed):
        self.client.force_authenticate(self.user)
        published = format_datetime(timezone.now() - timedelta(days=1))
        items = "".join(f"""<item>
          <title>{story}</title>
          <link>https://news.google.com/rss/articles/{story}</link>
          <pubDate>{published}</pubDate>
        </item>""" for story in ["WithPhoto", "WithoutPhoto", "Ambiguous"])
        read_feed.side_effect = [
            f"<rss><channel>{items}</channel></rss>".encode(),
            b"""<div>
              <div>
                <article><a href="./read/WithPhoto">With photo</a></article>
                <figure><picture><source srcset="https://lh3.googleusercontent.com/story-photo 480w">
                  <img src="data:image/gif;base64,placeholder"></picture></figure>
              </div>
              <div><article><a href="./read/WithoutPhoto">Without photo</a></article></div>
              <div>
                <article><a href="./read/Ambiguous">Ambiguous</a></article>
                <article><a href="./read/Another">Another</a></article>
                <figure><img src="https://lh3.googleusercontent.com/unassigned"></figure>
              </div>
            </div>""",
        ]
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        images = {item["title"]: item.get("image_url") for item in response.json()["results"]}
        self.assertEqual(images, {
            "WithPhoto": "https://lh3.googleusercontent.com/story-photo",
            "WithoutPhoto": None,
            "Ambiguous": None,
        })

    @override_settings(APITUBE_API_KEY="")
    @patch("apps.content.market_news.read_feed")
    def test_saves_article_summary_but_omits_google_related_story_lists(self, read_feed):
        self.client.force_authenticate(self.user)
        published = format_datetime(timezone.now() - timedelta(days=1))
        summary = "A new report finds steady demand for homes and a rise in active listings."
        read_feed.side_effect = [
            f"""<rss><channel>
            <item><title>Market report</title>
              <link>https://news.google.com/rss/articles/Report</link><pubDate>{published}</pubDate>
              <description><![CDATA[<p>{summary}</p><ol><li><a href="/related">Related headline</a></li></ol>]]></description>
            </item>
            <item><title>Another story</title>
              <link>https://news.google.com/rss/articles/Another</link><pubDate>{published}</pubDate>
              <description><![CDATA[<a href="/another">Another story</a><font>Local Paper</font>]]></description>
            </item>
            </channel></rss>""".encode(),
            b"<html></html>",
        ]
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        stories = {story["title"]: story for story in response.json()["results"]}
        self.assertEqual(stories["Market report"]["summary"], summary)
        self.assertNotIn("summary", stories["Another story"])
        self.assertEqual(EdmontonHeadline.objects.get(title="Market report").summary, summary)
