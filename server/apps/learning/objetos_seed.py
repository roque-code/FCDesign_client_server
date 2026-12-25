"""Siembra el banco, el concurso y las rutas públicas de objetos."""

from __future__ import annotations

from apps.learning.bank_data import BANK_NAME
from apps.learning.objetos_bank import (
    BANK_DESCRIPTION,
    ROUTE_DESCRIPTION,
    ROUTE_NAME,
    build_objetos_bank,
)
from apps.learning.objetos_contest import (
    CONTEST_BANK_DESCRIPTION,
    CONTEST_BANK_NAME,
    CONTEST_ROUTE_DESCRIPTION,
    CONTEST_ROUTE_NAME,
    build_objetos_contest,
)
from apps.learning.subjects import OBJETOS


def seed_objetos_lab(apps) -> None:
    bank = _store_bank(apps, build_objetos_bank(), BANK_DESCRIPTION)
    _store_route(apps, ROUTE_NAME, ROUTE_DESCRIPTION, bank)
    contest = _store_bank(apps, build_objetos_contest(), CONTEST_BANK_DESCRIPTION)
    _store_route(apps, CONTEST_ROUTE_NAME, CONTEST_ROUTE_DESCRIPTION, contest)


def unseed_objetos_lab(apps) -> None:
    LearningPath = apps.get_model("learning", "LearningPath")
    LearningUnit = apps.get_model("learning", "LearningUnit")
    ChallengeAttempt = apps.get_model("learning", "ChallengeAttempt")
    for name in (ROUTE_NAME, CONTEST_ROUTE_NAME):
        route = LearningPath.objects.filter(name=name, subject=OBJETOS, owner=None).first()
        if route is not None:
            route.delete()
    contest = LearningPath.objects.filter(
        name=CONTEST_BANK_NAME, subject=OBJETOS, is_bank=True, owner=None
    ).first()
    if contest is not None:
        ChallengeAttempt.objects.filter(challenge__unit__path=contest).delete()
        LearningUnit.objects.filter(path=contest).update(prerequisite=None)
        contest.delete()
    bank = LearningPath.objects.filter(
        name=BANK_NAME, subject=OBJETOS, is_bank=True, owner=None
    ).first()
    if bank is None:
        return
    ChallengeAttempt.objects.filter(challenge__unit__path=bank).delete()
    LearningUnit.objects.filter(path=bank).update(prerequisite=None)
    bank.units.all().delete()
    bank.description = (
        "Retos de Programación orientada a objetos. El docente agrega los suyos "
        "y los coloca en una ruta."
    )
    bank.save(update_fields=["description"])


def _store_bank(apps, data: dict, description: str):
    LearningPath = apps.get_model("learning", "LearningPath")
    LearningUnit = apps.get_model("learning", "LearningUnit")
    Challenge = apps.get_model("learning", "Challenge")
    ChallengeTestCase = apps.get_model("learning", "ChallengeTestCase")
    Hint = apps.get_model("learning", "Hint")
    Concept = apps.get_model("learning", "Concept")
    path = LearningPath.objects.filter(
        name=data["name"], subject=OBJETOS, is_bank=True, owner=None
    ).first()
    if path is None:
        path = LearningPath.objects.create(
            name=data["name"],
            description=data["description"] or description,
            position=_next_position(LearningPath),
            is_published=True,
            is_bank=True,
            owner=None,
            subject=OBJETOS,
        )
    else:
        path.description = data["description"] or description
        path.is_published = True
        path.is_bank = True
        path.save(update_fields=["description", "is_published", "is_bank"])
    previous = None
    kept_units: set[str] = set()
    for unit_data in data["units"]:
        concept = Concept.objects.get(key=unit_data["concept"])
        unit, _created = LearningUnit.objects.update_or_create(
            path=path,
            title=unit_data["title"],
            defaults={
                "concept": concept,
                "position": unit_data["position"],
                "prerequisite": previous,
            },
        )
        previous = unit
        kept_units.add(unit.title)
        kept: set[str] = set()
        for challenge_data in unit_data["challenges"]:
            kept.add(challenge_data["title"])
            challenge, _created = Challenge.objects.update_or_create(
                unit=unit,
                title=challenge_data["title"],
                defaults={
                    "prompt": challenge_data["prompt"],
                    "activity_type": challenge_data["activity_type"],
                    "difficulty": challenge_data["difficulty"],
                    "points": challenge_data["points"],
                    "allowed_blocks": challenge_data["allowed_blocks"],
                    "restrictions": challenge_data["restrictions"],
                    "position": challenge_data["position"],
                    "is_published": True,
                    "time_limit_seconds": challenge_data["time_limit_seconds"],
                },
            )
            challenge.test_cases.all().delete()
            challenge.hints.all().delete()
            for case in challenge_data["cases"]:
                ChallengeTestCase.objects.create(
                    challenge=challenge,
                    name=case["name"],
                    inputs=case["inputs"],
                    expected_output=case["expected_output"],
                    kind=case["kind"],
                    position=case["position"],
                )
            for hint in challenge_data["hints"]:
                Hint.objects.create(
                    challenge=challenge,
                    level=hint["level"],
                    body=hint["body"],
                    position=hint["position"],
                )
        Challenge.objects.filter(unit=unit).exclude(title__in=kept).delete()
    LearningUnit.objects.filter(path=path).exclude(title__in=kept_units).delete()
    return path


def _store_route(apps, name: str, description: str, bank) -> None:
    LearningPath = apps.get_model("learning", "LearningPath")
    PathEntry = apps.get_model("learning", "PathEntry")
    Challenge = apps.get_model("learning", "Challenge")
    challenges = list(
        Challenge.objects.filter(unit__path=bank, is_published=True).order_by(
            "unit__position", "position"
        )
    )
    path = LearningPath.objects.filter(name=name, subject=OBJETOS, owner=None).first()
    if path is None:
        path = LearningPath.objects.create(
            name=name,
            description=description,
            position=_next_position(LearningPath),
            is_published=True,
            is_bank=False,
            owner=None,
            subject=OBJETOS,
        )
    else:
        path.description = description
        path.is_published = True
        path.is_bank = False
        path.save(update_fields=["description", "is_published", "is_bank"])
    PathEntry.objects.filter(path=path).delete()
    PathEntry.objects.bulk_create(
        [
            PathEntry(
                path=path,
                challenge=challenge,
                position=index,
                opens_at=None,
                closes_at=None,
                withdrawn=False,
            )
            for index, challenge in enumerate(challenges, start=1)
        ]
    )


def _next_position(LearningPath) -> int:
    last = (
        LearningPath.objects.filter(subject=OBJETOS)
        .order_by("-position")
        .values_list("position", flat=True)
        .first()
        or 0
    )
    return last + 1
