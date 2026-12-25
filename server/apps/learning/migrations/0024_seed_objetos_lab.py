from django.db import migrations

from apps.learning.objetos_seed import seed_objetos_lab, unseed_objetos_lab


def seed(apps, schema_editor):
    seed_objetos_lab(apps)


def unseed(apps, schema_editor):
    unseed_objetos_lab(apps)


class Migration(migrations.Migration):
    dependencies = [
        ("learning", "0023_path_subject"),
    ]

    operations = [
        migrations.RunPython(seed, unseed),
    ]
