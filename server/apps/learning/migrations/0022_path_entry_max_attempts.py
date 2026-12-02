from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("learning", "0021_attempt_focus"),
    ]

    operations = [
        migrations.AddField(
            model_name="pathentry",
            name="max_attempts",
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
    ]
