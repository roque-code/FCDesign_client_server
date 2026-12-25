from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("classroom", "0008_exercise_focus"),
    ]

    operations = [
        migrations.AddField(
            model_name="community",
            name="hidden",
            field=models.BooleanField(default=False),
        ),
    ]
