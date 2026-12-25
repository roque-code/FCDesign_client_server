from django.db import migrations

from apps.learning.objetos_seed import seed_objetos_lab


def open_language(apps, schema_editor):
    Challenge = apps.get_model("learning", "Challenge")
    for old, new in (
        ("Saldo en Python", "Saldo de la cuenta"),
        ("Depósito en Python", "Depósito en la cuenta"),
    ):
        Challenge.objects.filter(
            title=old,
            unit__path__subject="objetos",
            unit__path__owner=None,
        ).update(title=new)
    seed_objetos_lab(apps)


def lock_python(apps, schema_editor):
    Challenge = apps.get_model("learning", "Challenge")
    for challenge in Challenge.objects.filter(
        unit__path__subject="objetos",
        unit__path__owner=None,
        unit__path__is_bank=True,
    ):
        restrictions = dict(challenge.restrictions or {})
        tools = restrictions.get("tools") or []
        if "codigo" not in tools:
            continue
        restrictions["language"] = "python"
        challenge.restrictions = restrictions
        challenge.save(update_fields=["restrictions"])
    for old, new in (
        ("Saldo de la cuenta", "Saldo en Python"),
        ("Depósito en la cuenta", "Depósito en Python"),
    ):
        Challenge.objects.filter(
            title=old,
            unit__path__subject="objetos",
            unit__path__owner=None,
        ).update(title=new)


class Migration(migrations.Migration):
    dependencies = [
        ("learning", "0024_seed_objetos_lab"),
    ]

    operations = [
        migrations.RunPython(open_language, lock_python),
    ]
