from django.db import migrations, models
from django.db.models import Q

from apps.learning.catalog import OBJETOS_CONCEPTS
from apps.learning.subjects import OBJETOS_BANK_DESCRIPTION


def seed_objetos(apps, schema_editor):
    Concept = apps.get_model("learning", "Concept")
    LearningPath = apps.get_model("learning", "LearningPath")
    for key, name in OBJETOS_CONCEPTS:
        Concept.objects.update_or_create(key=key, defaults={"name": name})
    if LearningPath.objects.filter(subject="objetos", is_bank=True, owner=None).exists():
        return
    last = (
        LearningPath.objects.filter(subject="objetos")
        .order_by("-position")
        .values_list("position", flat=True)
        .first()
        or 0
    )
    LearningPath.objects.create(
        name="Banco de retos",
        description=OBJETOS_BANK_DESCRIPTION,
        position=last + 1,
        is_published=True,
        is_bank=True,
        owner=None,
        subject="objetos",
    )


def unseed_objetos(apps, schema_editor):
    Concept = apps.get_model("learning", "Concept")
    LearningPath = apps.get_model("learning", "LearningPath")
    LearningPath.objects.filter(
        subject="objetos", is_bank=True, owner=None, name="Banco de retos"
    ).delete()
    Concept.objects.filter(key__in=[key for key, _name in OBJETOS_CONCEPTS]).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("learning", "0022_path_entry_max_attempts"),
    ]

    operations = [
        migrations.AddField(
            model_name="learningpath",
            name="subject",
            field=models.CharField(default="fundamentos", max_length=16),
        ),
        migrations.RemoveConstraint(
            model_name="learningpath",
            name="uniq_learning_path_name",
        ),
        migrations.RemoveConstraint(
            model_name="learningpath",
            name="uniq_learning_path_position",
        ),
        migrations.AddConstraint(
            model_name="learningpath",
            constraint=models.UniqueConstraint(
                fields=("subject", "name"), name="uniq_learning_path_subject_name"
            ),
        ),
        migrations.AddConstraint(
            model_name="learningpath",
            constraint=models.UniqueConstraint(
                fields=("subject", "position"), name="uniq_learning_path_subject_position"
            ),
        ),
        migrations.AddConstraint(
            model_name="learningpath",
            constraint=models.CheckConstraint(
                condition=Q(subject__in=["fundamentos", "objetos"]),
                name="learning_path_subject",
            ),
        ),
        migrations.RunPython(seed_objetos, unseed_objetos),
    ]
