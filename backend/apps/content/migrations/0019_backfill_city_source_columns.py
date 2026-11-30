from collections import defaultdict
from importlib import import_module

from django.db import migrations

from apps.content.municipal_source_fields import source_values


def backfill_source_columns(apps, schema_editor):
    columns = defaultdict(list)
    schema = import_module("apps.content.migrations.0017_city_source_columns")
    for operation in schema.Migration.operations:
        if isinstance(operation, migrations.AddField):
            columns[operation.model_name].append(operation.name)

    for model_name, names in columns.items():
        model = apps.get_model("content", model_name)
        records = model.objects.using(schema_editor.connection.alias)
        fields = [model._meta.get_field(name) for name in names]
        last_pk = 0
        while True:
            batch = list(records.filter(pk__gt=last_pk).order_by("pk").only("pk", "raw")[:250])
            if not batch:
                break
            for record in batch:
                for name, value in source_values(record.raw, fields).items():
                    setattr(record, name, value)
            records.bulk_update(batch, names)
            last_pk = batch[-1].pk


schema = import_module("apps.content.migrations.0017_city_source_columns")


class Migration(migrations.Migration):
    atomic = False
    dependencies = [("content", "0018_city_table_names")]
    operations = [
        migrations.RunPython(schema.recreate_missing_city_tables, migrations.RunPython.noop),
        migrations.RunPython(backfill_source_columns, migrations.RunPython.noop),
    ]
