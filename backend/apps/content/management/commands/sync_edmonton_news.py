from http.client import HTTPException
from xml.etree.ElementTree import ParseError

from django.core.cache import cache
from django.core.management.base import BaseCommand, CommandError

from ...market_news import CACHE_KEY, NewsResponseError, fetch_google_headlines, store_headlines


class Command(BaseCommand):
    help = "Import the last 30 days of Edmonton real estate headlines from Google News RSS."

    def handle(self, *args, **options):
        try:
            headlines = fetch_google_headlines()
        except (NewsResponseError, OSError, HTTPException, ParseError, ValueError) as error:
            raise CommandError(f"Google News refresh failed: {error}") from error
        count = store_headlines(headlines)
        cache.set(CACHE_KEY, True, timeout=21600 if headlines else 900)
        self.stdout.write(self.style.SUCCESS(f"Processed {count} recent Google News headlines."))
