"""Refresh Edmonton real estate headlines and retain a rolling 30-day archive."""

import json
import logging
import re
from datetime import timedelta
from hashlib import sha256
from html.parser import HTMLParser
from email.utils import parsedate_to_datetime
from xml.etree import ElementTree
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import Request, urlopen

from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import EdmontonHeadline
from .permissions import HasPortalAccess

logger = logging.getLogger(__name__)


class NewsResponseError(Exception):
    """A provider response that could not be used."""


MARKET_TERMS = re.compile(
    r"\b(real estate|housing|rentals?|condos?|condominiums?|mortgages?|"
    r"residential development|home (?:sales|prices|buyers|building)|"
    r"homes|realtors?|property (?:sales|prices|market))\b",
    re.IGNORECASE,
)
CACHE_KEY = "atlas:edmonton-market-news:v3"
RETENTION = timedelta(days=30)
MAX_RESPONSE_BYTES = 4 * 1024 * 1024


def read_feed(host, path, headers):
    if host == "news.google.com":
        # Use the environment's HTTPS proxy settings for the public feed.
        with urlopen(Request(f"https://{host}{path}", headers=headers), timeout=4) as response:
            body = response.read(MAX_RESPONSE_BYTES + 1)
        if len(body) > MAX_RESPONSE_BYTES:
            raise NewsResponseError("Response exceeded the size limit")
        return body

    connection = HTTPSConnection(host, timeout=4)
    try:
        connection.request("GET", path, headers=headers)
        response = connection.getresponse()
        if response.status != 200:
            raise NewsResponseError(f"HTTP {response.status}")
        body = response.read(MAX_RESPONSE_BYTES + 1)
        if len(body) > MAX_RESPONSE_BYTES:
            raise NewsResponseError("Response exceeded the size limit")
    finally:
        connection.close()
    return body


def fetch_headlines(api_key):
    query = urlencode({
        "title": "Edmonton",
        "language.code": "en",
        "per_page": 10,
    })
    body = read_feed("api.apitube.io", f"/v1/news/everything?{query}", {
        "Accept": "application/json",
        "X-API-Key": api_key,
    })
    payload = json.loads(body)
    if not isinstance(payload, dict) or not isinstance(payload.get("results"), list):
        raise NewsResponseError("Unexpected response format")

    headlines = []
    seen = set()
    for row in payload["results"]:
        if not isinstance(row, dict):
            continue
        title, description = row.get("title"), row.get("description")
        if not isinstance(title, str) or not MARKET_TERMS.search(f"{title} {description or ''}"):
            continue
        href = row.get("href") or row.get("url")
        if not isinstance(href, str):
            continue
        try:
            url = urlsplit(href)
        except ValueError:
            continue
        if url.scheme not in ("http", "https") or not url.hostname or url.username is not None:
            continue
        identity = (url.netloc.lower(), url.path.rstrip("/") or url.query)
        if identity in seen:
            continue
        seen.add(identity)

        source = row.get("source")
        source = source if isinstance(source, dict) else {}
        publisher = source.get("name") or source.get("domain")
        published_at = row.get("published_at")
        headlines.append({
            "title": title.strip(),
            "url": href,
            "publisher": publisher if isinstance(publisher, str) else url.hostname,
            "published_at": published_at if isinstance(published_at, str) else None,
        })
        if len(headlines) >= 10:
            break
    return headlines


class FeedTreeBuilder(ElementTree.TreeBuilder):
    def doctype(self, name, pubid, system):
        raise NewsResponseError("Unexpected XML document type")


def rss_image(item):
    media = "{http://search.yahoo.com/mrss/}"
    for node in item.iter():
        if node.tag in (media + "thumbnail", media + "content"):
            if node.get("medium") not in (None, "image"):
                continue
        elif node.tag != "enclosure" or not node.get("type", "").startswith("image/"):
            continue
        href = node.get("url", "").strip()
        try:
            url = urlsplit(href)
        except ValueError:
            continue
        if len(href) <= 2048 and url.scheme == "https" and url.hostname and url.username is None:
            return href
    return ""


GOOGLE_NEWS = "https://news.google.com/"
GOOGLE_STORY_PATH = re.compile(r"^/(?:rss/articles|articles|read)/([A-Za-z0-9_-]+)/?$")


def google_story_id(href):
    try:
        url = urlsplit(urljoin(GOOGLE_NEWS, href))
    except ValueError:
        return None
    match = GOOGLE_STORY_PATH.fullmatch(url.path)
    return match[1] if url.scheme == "https" and url.netloc == "news.google.com" and match else None


def google_thumbnail_url(src):
    try:
        href = urljoin(GOOGLE_NEWS, src)
        url = urlsplit(href)
    except ValueError:
        return ""
    if len(href) > 2048 or url.scheme != "https" or not url.hostname or url.username is not None:
        return ""
    if (
        url.hostname.endswith(".googleusercontent.com")
        or (url.hostname == "news.google.com" and url.path.startswith("/api/attachments/"))
        or (url.hostname in ("gstatic.com", "www.gstatic.com") and url.path.startswith("/news/"))
        or (url.hostname in ("encrypted-tbn0.gstatic.com", "encrypted-tbn1.gstatic.com")
            and url.path == "/images")
    ):
        return href
    return ""


class GoogleNewsThumbnails(HTMLParser):
    """Associate an image with the story link in the same Google News article."""

    def __init__(self):
        super().__init__()
        self.images = {}
        self.depth = 0
        self.story_ids = set()
        self.image = ""

    def handle_starttag(self, tag, attrs):
        if tag == "article":
            if not self.depth:
                self.story_ids.clear()
                self.image = ""
            self.depth += 1
        elif self.depth and tag == "a":
            if story := google_story_id(dict(attrs).get("href") or ""):
                self.story_ids.add(story)
        elif self.depth and tag == "img" and not self.image:
            attributes = dict(attrs)
            self.image = google_thumbnail_url(attributes.get("data-src") or attributes.get("src") or "")

    def handle_endtag(self, tag):
        if tag == "article" and self.depth:
            self.depth -= 1
            if not self.depth and len(self.story_ids) == 1 and self.image:
                self.images.setdefault(next(iter(self.story_ids)), self.image)


def add_google_thumbnails(headlines, query):
    missing = [item for item in headlines if "image_url" not in item]
    if not missing:
        return
    try:
        body = read_feed("news.google.com", f"/search?{query}", {
            "Accept": "text/html",
            "Accept-Language": "en-CA,en;q=0.9",
        })
        parser = GoogleNewsThumbnails()
        parser.feed(body.decode("utf-8", errors="replace"))
        parser.close()
    except (NewsResponseError, OSError, HTTPException, ValueError) as error:
        logger.warning("Google News thumbnail lookup failed: %s", error)
        return
    for item in missing:
        if image := parser.images.get(google_story_id(item["url"])):
            item["image_url"] = image


def fetch_google_headlines():
    query = urlencode({"q": "Edmonton real estate when:30d", "hl": "en-CA", "gl": "CA", "ceid": "CA:en"})
    body = read_feed("news.google.com", f"/rss/search?{query}", {"Accept": "application/rss+xml"})
    root = ElementTree.fromstring(body, parser=ElementTree.XMLParser(target=FeedTreeBuilder()))
    channel = root.find("channel")
    if channel is None:
        raise NewsResponseError("Unexpected RSS format")

    headlines = []
    seen = set()
    for item in channel.findall("item"):
        title = item.findtext("title", "").strip()
        publisher = item.findtext("source", "").strip()
        href = item.findtext("link", "").strip()
        try:
            link = urlsplit(href)
        except ValueError:
            continue
        identity = title.casefold()
        if not title or identity in seen or link.scheme != "https" or link.netloc != "news.google.com":
            continue
        seen.add(identity)
        try:
            date = parsedate_to_datetime(item.findtext("pubDate", ""))
        except (ValueError, TypeError, OverflowError):
            date = None
        suffix = f" - {publisher}"
        headlines.append({
            "title": title.removesuffix(suffix) if publisher else title,
            "url": href,
            "publisher": publisher or "Google News",
            "published_at": date.isoformat() if date else None,
        })
        if image := rss_image(item):
            headlines[-1]["image_url"] = image
    add_google_thumbnails(headlines, query)
    return headlines


def refresh_headlines():
    try:
        google = fetch_google_headlines()
        if google:
            return google
    except (NewsResponseError, OSError, HTTPException, ValueError, ElementTree.ParseError) as error:
        logger.warning("Google News Edmonton refresh failed: %s", error)
        google = None
    if settings.APITUBE_API_KEY:
        try:
            return fetch_headlines(settings.APITUBE_API_KEY) or google
        except (NewsResponseError, OSError, HTTPException, ValueError) as error:
            logger.warning("APITube Edmonton news refresh failed: %s", type(error).__name__
                           if not isinstance(error, NewsResponseError) else error)
    return google


def current_headlines():
    rows = EdmontonHeadline.objects.filter(published_at__gte=timezone.now() - RETENTION)
    return [
        {
            "title": row.title, "url": row.url, "publisher": row.publisher,
            "published_at": row.source_timestamp,
            **({"image_url": row.image_url} if row.image_url else {}),
        }
        for row in rows[:100]
    ]


@transaction.atomic
def store_headlines(headlines):
    now = timezone.now()
    cutoff = now - RETENTION
    count = 0
    for item in headlines:
        timestamp = item["published_at"]
        try:
            published_at = parse_datetime(timestamp) if timestamp else None
        except (OverflowError, ValueError):
            continue
        if published_at is None or timezone.is_naive(published_at) or not cutoff <= published_at <= now:
            continue
        if len(item["url"]) > 2048 or len(timestamp) > 64:
            continue
        url = urlsplit(item["url"])
        identity = sha256(f"{url.netloc.lower()}{url.path.rstrip('/') or url.query}".encode()).hexdigest()
        EdmontonHeadline.objects.update_or_create(identity=identity, defaults={
            "title": item["title"], "url": item["url"], "publisher": item["publisher"],
            "published_at": published_at, "source_timestamp": timestamp,
            **({"image_url": item["image_url"]} if item.get("image_url") else {}),
        })
        count += 1
    EdmontonHeadline.objects.filter(published_at__lt=cutoff).delete()
    return count


class EdmontonNewsView(APIView):
    permission_classes = [HasPortalAccess]

    def get(self, request):
        fresh = cache.get(CACHE_KEY)
        if fresh is not None:
            return Response({"results": current_headlines(), "stale": False})

        # Limit upstream work even when multiple requests arrive during an outage.
        if cache.add(CACHE_KEY + ":refresh", True, timeout=300):
            headlines = refresh_headlines()
            if headlines is not None:
                store_headlines(headlines)
                cache.set(CACHE_KEY, True, timeout=21600 if headlines else 900)
                return Response({"results": current_headlines(), "stale": False})

        if stored := current_headlines():
            return Response({"results": stored, "stale": True})
        return Response({"detail": "Edmonton news is temporarily unavailable."}, status=503)
