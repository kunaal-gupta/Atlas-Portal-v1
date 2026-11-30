from django.core.management.base import BaseCommand, CommandError

from ...city_data import CityDataError
from ...municipal_import import import_dataset
from ...municipal_sources import DATASETS


class Command(BaseCommand):
    help = "Import all due Edmonton public datasets into their dedicated tables."

    def add_arguments(self, parser):
        parser.add_argument("--dataset", action="append", choices=DATASETS, help="Import only this dataset (repeatable).")
        parser.add_argument("--force", action="store_true", help="Refresh selected datasets before their next scheduled run.")

    def handle(self, *args, **options):
        failed = []
        for key in dict.fromkeys(options["dataset"] or DATASETS):
            try:
                result = import_dataset(key, force=options["force"])
                if result is not None:
                    self.stdout.write(f"{key}: {result[0]:,} rows copied, {result[1]:,} mappable")
            except Exception as error:
                failed.append(key)
                self.stderr.write(f"{key}: {error if isinstance(error, CityDataError) else type(error).__name__}")
        if failed:
            raise CommandError(f"Could not refresh: {', '.join(failed)}. Previous copies remain available.")
