from django.db import migrations


def seed_schedule(apps, schema_editor):
    snapshot = apps.get_model("content", "MunicipalSnapshot")
    snapshot.objects.using(schema_editor.connection.alias).bulk_create([
        snapshot(dataset=key) for key in (
            "boundaries", "parcels", "building", "development", "zoning", "overlays",
            "suites", "historic", "assessments", "properties", "renewal", "requests",
        )
    ], ignore_conflicts=True)


class Migration(migrations.Migration):
    dependencies = [("content", "0014_municipalimportrun")]
    operations = [migrations.RunPython(seed_schedule, migrations.RunPython.noop)]
