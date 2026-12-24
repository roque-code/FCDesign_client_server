"""Abre Programación orientada a objetos en los niveles que ya existían."""

from django.db import migrations


def open_objetos(apps, schema_editor):
    Plan = apps.get_model("billing", "Plan")
    for plan in Plan.objects.all():
        features = dict(plan.features or {})
        features["subject_objetos"] = True
        plan.features = features
        plan.save(update_fields=["features"])


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0007_promooffer"),
    ]

    operations = [
        migrations.RunPython(open_objetos, migrations.RunPython.noop),
    ]
