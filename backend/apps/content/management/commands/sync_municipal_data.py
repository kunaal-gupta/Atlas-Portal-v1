from django.core.management.base import BaseCommand, CommandError
from django.db.models import OuterRef, Subquery

from ...city_data import CityDataError
from ...models import MunicipalImportRun, MunicipalSnapshot
from ...municipal_import import import_dataset
from ...municipal_sources import DATASETS


class Command(BaseCommand):
    help = "Import all due Edmonton public datasets into their dedicated tables."

    def add_arguments(self, parser):
        parser.add_argument("--dataset", action="append", choices=DATASETS, help="Import only this dataset (repeatable).")
        parser.add_argument("--force", action="store_true", help="Refresh selected datasets before their next scheduled run.")

        parser.add_argument("--retry-failed", action="store_true", help="Retry datasets whose most recent import failed.")

    def show_progress(self, key, copied, expected):
        self.stdout.write(f"{key}: {copied:,} / {expected:,} rows staged")
        self.stdout.flush()

    def handle(self, *args, **options):
        failed = []
        keys = dict.fromkeys(options["dataset"] or DATASETS)
        if options["retry_failed"]:
            attempts = MunicipalImportRun.objects.filter(dataset=OuterRef("dataset"), kind="Import").order_by("-started_at")
            failed_keys = MunicipalSnapshot.objects.filter(dataset__in=keys).annotate(
                latest_status=Subquery(attempts.values("status")[:1]),
            ).filter(latest_status="Failed").values_list("dataset", flat=True)
            keys = list(failed_keys)
        for key in keys:
            try:
                result = import_dataset(key, force=options["force"] or options["retry_failed"], progress=self.show_progress)
                if result is not None:
                    self.stdout.write(f"{key}: {result[0]:,} rows copied, {result[1]:,} mappable")
            except Exception as error:
                failed.append(key)
                self.stderr.write(f"{key}: {error if isinstance(error, CityDataError) else type(error).__name__}")
        if failed:
            raise CommandError(f"Could not refresh: {', '.join(failed)}. Previous copies remain available.")
