"""Un docente arma una ruta, crea sus retos y la asigna."""

from __future__ import annotations

import uuid

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, Prefetch, Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.accounts.models import Profile
from apps.accounts.services import clean_label
from apps.classroom.models import Community, Membership
from apps.learning.bank_data import BANK_NAME
from apps.learning.catalog import concept_keys_for
from apps.learning.classdiagram import (
    clean_diagram as clean_class,
)
from apps.learning.classdiagram import (
    diagram_issues as class_issues,
)
from apps.learning.classdiagram import (
    dump_diagram as dump_class,
)
from apps.learning.contest_data import CONTEST_BANK_NAME
from apps.learning.figures import attach_figures
from apps.learning.models import (
    Challenge,
    ChallengeAttempt,
    ChallengeTestCase,
    Concept,
    Hint,
    HintUsage,
    LearningPath,
    LearningUnit,
    PathAssignment,
    PathEntry,
)
from apps.learning.objetos_contest import CONTEST_BANK_NAME as OBJETOS_CONTEST_BANK_NAME
from apps.learning.rubric import (
    filled_weights,
    masked_weights,
    parse_stages,
    parse_weights,
    resolved_stages,
    resolved_weights,
)
from apps.learning.subjects import FUNDAMENTOS, clean_lab_subject, is_usecase_subject
from apps.learning.usecase import clean_diagram, diagram_issues, dump_diagram
from config.errors import DomainError
from language_core.block_adapter import adapt_workspace
from language_core.block_import import workspace_from_source

NOT_FOUND = "not_found"
_PROMPT_LIMIT = 200_000
_OUTPUT_LIMIT = 100_000
_MISSING_PATH = "No se encontró la ruta."
_MISSING_CHALLENGE = "Ese reto no está en el catálogo."


def _require_teacher(user) -> None:
    if user.profile.role != Profile.TEACHER:
        raise DomainError("Solo un docente puede armar rutas.", status_code=403)


def _owned(teacher, path_id) -> LearningPath:
    _require_teacher(teacher)
    try:
        path = LearningPath.objects.get(pk=path_id, owner=teacher, is_bank=False)
    except (LearningPath.DoesNotExist, ValueError, TypeError, ValidationError) as exc:
        raise DomainError(_MISSING_PATH, code=NOT_FOUND, status_code=404) from exc
    return path


def _catalog(subject: str = FUNDAMENTOS):
    return Challenge.objects.filter(
        is_published=True,
        unit__path__is_published=True,
        unit__path__owner__isnull=True,
        unit__path__subject=subject,
    ).select_related("unit__concept")


def _iso(value) -> str | None:
    if value is None:
        return None
    return value.isoformat()


def _challenge_row(
    challenge: Challenge,
    position: int | None = None,
    entry: PathEntry | None = None,
) -> dict[str, object]:
    row: dict[str, object] = {
        "id": str(challenge.id),
        "title": challenge.title,
        "activity_type": challenge.activity_type,
        "concept": challenge.unit.concept.name,
        "points": challenge.points,
        "difficulty": challenge.difficulty,
        "owned": challenge.unit.path.is_bank and challenge.unit.path.owner_id is not None,
    }
    if position is not None:
        row["position"] = position
    stages = resolved_stages(challenge)
    row["weights"] = masked_weights(resolved_weights(challenge, entry), challenge)
    row["challenge_weights"] = masked_weights(resolved_weights(challenge), challenge)
    row["stages"] = stages
    if entry is not None:
        row["entry_id"] = str(entry.id)
        row["opens_at"] = _iso(entry.opens_at)
        row["closes_at"] = _iso(entry.closes_at)
        row["withdrawn"] = entry.withdrawn
        row["max_attempts"] = entry.max_attempts
    return row


def _own_challenges(teacher, subject: str = FUNDAMENTOS):
    return Challenge.objects.filter(
        is_published=True,
        unit__path__is_bank=True,
        unit__path__owner=teacher,
        unit__path__subject=subject,
    ).select_related("unit__concept", "unit__path")


def _placeable(teacher, subject: str = FUNDAMENTOS):
    return Challenge.objects.filter(is_published=True, unit__path__subject=subject).filter(
        Q(unit__path__owner__isnull=True, unit__path__is_published=True)
        | Q(unit__path__is_bank=True, unit__path__owner=teacher)
    )


def catalog_payload(teacher, subject: str = FUNDAMENTOS) -> dict[str, object]:
    _require_teacher(teacher)
    subject = clean_lab_subject(subject)
    own = [
        _challenge_row(challenge)
        for challenge in _own_challenges(teacher, subject).order_by("title")
    ]
    system = [
        _challenge_row(challenge)
        for challenge in _catalog(subject)
        .select_related("unit__path")
        .order_by("unit__position", "position")
    ]
    keys = concept_keys_for(subject)
    concepts = [
        {"key": concept.key, "name": concept.name}
        for concept in Concept.objects.filter(key__in=keys).order_by("name")
    ]
    return {"results": own + system, "concepts": concepts}


def bank_payload(teacher, subject: str = FUNDAMENTOS) -> dict[str, object]:
    """El banco compartido, con el enunciado y la solución, solo para el docente."""
    _require_teacher(teacher)
    subject = clean_lab_subject(subject)
    path = (
        LearningPath.objects.filter(
            name=BANK_NAME, is_bank=True, owner__isnull=True, subject=subject
        )
        .prefetch_related(
            Prefetch(
                "units",
                queryset=LearningUnit.objects.select_related("concept")
                .order_by("position")
                .prefetch_related(
                    Prefetch(
                        "challenges",
                        queryset=Challenge.objects.filter(is_published=True)
                        .select_related("unit__path", "unit__concept")
                        .order_by("position")
                        .prefetch_related(
                            Prefetch("hints", queryset=Hint.objects.order_by("level", "position")),
                            Prefetch(
                                "test_cases",
                                queryset=ChallengeTestCase.objects.order_by("position"),
                            ),
                        ),
                    )
                ),
            )
        )
        .first()
    )
    units: list[dict[str, object]] = []
    grouped: dict[str, dict[str, object]] = {}
    if path is not None:
        for unit in path.units.all():
            cards = [_bank_challenge(challenge) for challenge in unit.challenges.all()]
            if not cards:
                continue
            row = {"title": unit.title, "concept": unit.concept.name, "challenges": cards}
            units.append(row)
            grouped[unit.concept.name] = row
    own = (
        _own_challenges(teacher, subject)
        .select_related("unit__path", "unit__concept")
        .order_by("unit__position", "position")
        .prefetch_related(
            Prefetch("hints", queryset=Hint.objects.order_by("level", "position")),
            Prefetch("test_cases", queryset=ChallengeTestCase.objects.order_by("position")),
        )
    )
    for challenge in own:
        card = _bank_challenge(challenge)
        name = challenge.unit.concept.name
        row = grouped.get(name)
        if row is None:
            row = {"title": challenge.unit.title, "concept": name, "challenges": []}
            units.append(row)
            grouped[name] = row
        challenges = row["challenges"]
        assert isinstance(challenges, list)
        challenges.append(card)
    if path is None:
        payload = {"name": BANK_NAME, "description": "", "units": units}
    else:
        payload = {"name": path.name, "description": path.description, "units": units}
    contest_name = CONTEST_BANK_NAME if subject == FUNDAMENTOS else OBJETOS_CONTEST_BANK_NAME
    payload["contest"] = _shared_bank(contest_name, subject)
    payload["subject"] = subject
    return payload


def _shared_bank(name: str, subject: str = FUNDAMENTOS) -> dict[str, object] | None:
    path = (
        LearningPath.objects.filter(name=name, is_bank=True, owner__isnull=True, subject=subject)
        .prefetch_related(
            Prefetch(
                "units",
                queryset=LearningUnit.objects.select_related("concept")
                .order_by("position")
                .prefetch_related(
                    Prefetch(
                        "challenges",
                        queryset=Challenge.objects.filter(is_published=True)
                        .select_related("unit__path", "unit__concept")
                        .order_by("position")
                        .prefetch_related(
                            Prefetch("hints", queryset=Hint.objects.order_by("level", "position")),
                            Prefetch(
                                "test_cases",
                                queryset=ChallengeTestCase.objects.order_by("position"),
                            ),
                        ),
                    )
                ),
            )
        )
        .first()
    )
    if path is None:
        return None
    units = []
    for unit in path.units.all():
        cards = [_bank_challenge(challenge) for challenge in unit.challenges.all()]
        if cards:
            units.append({"title": unit.title, "concept": unit.concept.name, "challenges": cards})
    return {"name": path.name, "description": path.description, "units": units}


def _bank_challenge(challenge: Challenge) -> dict[str, object]:
    restrictions = challenge.restrictions if isinstance(challenge.restrictions, dict) else {}
    raw_items = restrictions.get("items")
    rows = (
        [item for item in raw_items if isinstance(item, dict)]
        if isinstance(raw_items, list)
        else []
    )
    if challenge.activity_type == Challenge.ORDER:
        by_id = {str(item.get("id")): str(item.get("text", "")) for item in rows}
        solution = restrictions.get("solution")
        ordered = solution if isinstance(solution, list) else []
        shown = [{"text": by_id.get(str(item_id), ""), "category": ""} for item_id in ordered]
    else:
        shown = [
            {"text": str(item.get("text", "")), "category": str(item.get("category", ""))}
            for item in rows
        ]
    cases = list(challenge.test_cases.all())
    case = cases[0] if cases else None
    source = restrictions.get("source")
    hints = [hint.body for hint in challenge.hints.all()]
    categories = restrictions.get("categories")
    accepted = restrictions.get("accepted")
    return {
        "id": str(challenge.id),
        "title": challenge.title,
        "prompt": challenge.prompt,
        "activity_type": challenge.activity_type,
        "concept": challenge.unit.concept.name,
        "difficulty": challenge.difficulty,
        "points": challenge.points,
        "position": challenge.position,
        "time_limit_seconds": challenge.time_limit_seconds,
        "categories": categories if isinstance(categories, list) else [],
        "items": shown,
        "question": restrictions.get("question") or "",
        "accepted": accepted if isinstance(accepted, list) else [],
        "inputs": [] if case is None else list(case.inputs),
        "expected_output": "" if case is None else case.expected_output,
        "cases": [
            {
                "name": item.name,
                "inputs": list(item.inputs),
                "expected_output": item.expected_output,
            }
            for item in cases
        ],
        "source": source if isinstance(source, str) else "",
        "hints": hints,
        "allowed_blocks": list(challenge.allowed_blocks),
        "owned": challenge.unit.path.owner_id is not None,
    }


def _detail(path: LearningPath) -> dict[str, object]:
    entries = path.entries.select_related(
        "challenge__unit__concept", "challenge__unit__path"
    ).order_by("position")
    communities = []
    students = []
    assignments = path.assignments.select_related("community", "student__profile").order_by(
        "created_at"
    )
    for item in assignments:
        if (
            item.community_id is not None
            and item.community is not None
            and not item.community.hidden
        ):
            communities.append({"id": str(item.community_id), "name": item.community.name})
        elif item.student_id is not None and item.student is not None:
            students.append(
                {
                    "id": item.student_id,
                    "display_name": item.student.profile.display_name,
                    "email": item.student.email,
                }
            )
    return {
        "id": str(path.id),
        "name": path.name,
        "description": path.description,
        "is_published": path.is_published,
        "challenges": [_challenge_row(entry.challenge, entry.position, entry) for entry in entries],
        "communities": communities,
        "students": students,
    }


def _audience_sizes(path_ids: list) -> dict:
    rows = PathAssignment.objects.filter(path_id__in=path_ids).values_list(
        "path_id", "student_id", "community_id"
    )
    community_ids = {community_id for _, _, community_id in rows if community_id is not None}
    members: dict = {}
    if community_ids:
        for community_id, user_id in Membership.objects.filter(
            community_id__in=community_ids
        ).values_list("community_id", "user_id"):
            members.setdefault(community_id, set()).add(user_id)
    people: dict = {}
    for path_id, student_id, community_id in rows:
        bucket = people.setdefault(path_id, set())
        if student_id is not None:
            bucket.add(student_id)
        if community_id is not None:
            bucket.update(members.get(community_id, ()))
    return {path_id: len(ids) for path_id, ids in people.items()}


def list_paths(teacher, subject: str = FUNDAMENTOS) -> dict[str, object]:
    _require_teacher(teacher)
    subject = clean_lab_subject(subject)
    paths = list(
        teacher.learning_paths.filter(is_bank=False, subject=subject)
        .annotate(
            challenge_count=Count("entries", distinct=True),
            community_count=Count("assignments__community", distinct=True),
        )
        .order_by("name")
    )
    audience = _audience_sizes([path.id for path in paths])
    return {
        "results": [
            {
                "id": str(path.id),
                "name": path.name,
                "description": path.description,
                "is_published": path.is_published,
                "challenge_count": path.challenge_count,
                "community_count": path.community_count,
                "student_count": audience.get(path.id, 0),
            }
            for path in paths
        ]
    }


def _description(value: object) -> str:
    if value is None:
        return ""
    return clean_label(value, field="La descripción", limit=2000, required=False)


@transaction.atomic
def create_path(teacher, data: dict) -> dict[str, object]:
    _require_teacher(teacher)
    subject = clean_lab_subject(data.get("subject"))
    name = clean_label(data.get("name"), field="El nombre", limit=120, required=True)
    description = _description(data.get("description", ""))
    last = (
        LearningPath.objects.select_for_update()
        .filter(subject=subject)
        .order_by("-position")
        .values_list("position", flat=True)
        .first()
    )
    path = LearningPath(
        name=name,
        description=description,
        position=(last or 0) + 1,
        is_published=False,
        owner=teacher,
        subject=subject,
    )
    try:
        path.save()
    except IntegrityError as exc:
        raise DomainError("Ya existe una ruta con ese nombre.") from exc
    return _detail(path)


def path_detail(teacher, path_id) -> dict[str, object]:
    return _detail(_owned(teacher, path_id))


def update_path(teacher, path_id, data: dict) -> dict[str, object]:
    path = _owned(teacher, path_id)
    if "name" in data:
        path.name = clean_label(data.get("name"), field="El nombre", limit=120, required=True)
    if "description" in data:
        path.description = _description(data.get("description"))
    if "is_published" in data:
        published = data.get("is_published")
        if not isinstance(published, bool):
            raise DomainError("Indica si la ruta está publicada.")
        path.is_published = published
    try:
        path.save()
    except IntegrityError as exc:
        raise DomainError("Ya existe una ruta con ese nombre.") from exc
    return _detail(path)


def delete_path(teacher, path_id) -> None:
    _owned(teacher, path_id).delete()


def _uuid_list(values: object, *, message: str) -> list[uuid.UUID]:
    if not isinstance(values, list):
        raise DomainError(message)
    found: list[uuid.UUID] = []
    for item in values:
        if not isinstance(item, str):
            raise DomainError(message)
        try:
            found.append(uuid.UUID(item))
        except ValueError as exc:
            raise DomainError(message) from exc
    if len(found) != len(set(found)):
        raise DomainError("Hay un elemento repetido.")
    if len(found) > 60:
        raise DomainError("La ruta tiene demasiados retos.")
    return found


def _challenge_id_list(values: object) -> list[uuid.UUID]:
    if not isinstance(values, list):
        raise DomainError(_MISSING_CHALLENGE)
    found: list[uuid.UUID] = []
    for item in values:
        if not isinstance(item, str):
            raise DomainError(_MISSING_CHALLENGE)
        try:
            found.append(uuid.UUID(item))
        except ValueError as exc:
            raise DomainError(_MISSING_CHALLENGE) from exc
    if len(found) > 60:
        raise DomainError("La ruta tiene demasiados retos.")
    return found


def _optional_entry_ids(values: object, count: int) -> list[uuid.UUID | None] | None:
    if values is None:
        return None
    if not isinstance(values, list) or len(values) != count:
        raise DomainError(_MISSING_CHALLENGE)
    found: list[uuid.UUID | None] = []
    for item in values:
        if item is None or item == "":
            found.append(None)
            continue
        if not isinstance(item, str):
            raise DomainError(_MISSING_CHALLENGE)
        try:
            found.append(uuid.UUID(item))
        except ValueError as exc:
            raise DomainError(_MISSING_CHALLENGE) from exc
    if len([item for item in found if item is not None]) != len(
        {item for item in found if item is not None}
    ):
        raise DomainError("Hay un elemento repetido.")
    return found


@transaction.atomic
def set_challenges(
    teacher, path_id, challenge_ids: object, entry_ids: object = None
) -> dict[str, object]:
    path = LearningPath.objects.select_for_update().get(pk=_owned(teacher, path_id).pk)
    ids = _challenge_id_list(challenge_ids)
    chosen = _optional_entry_ids(entry_ids, len(ids))
    allowed = set(_placeable(teacher, path.subject).filter(pk__in=ids).values_list("pk", flat=True))
    if set(ids) != allowed:
        raise DomainError(_MISSING_CHALLENGE)
    existing = {entry.pk: entry for entry in path.entries.all()}
    pools: dict[uuid.UUID, list[PathEntry]] = {}
    for entry in path.entries.order_by("position"):
        pools.setdefault(entry.challenge_id, []).append(entry)
    planned: list[tuple[int, PathEntry | None, uuid.UUID]] = []
    for index, challenge_id in enumerate(ids, start=1):
        entry: PathEntry | None = None
        if chosen is None:
            bucket = pools.get(challenge_id, [])
            if bucket:
                entry = bucket.pop(0)
        else:
            key = chosen[index - 1]
            if key is not None:
                entry = existing.get(key)
                if entry is None or entry.challenge_id != challenge_id:
                    raise DomainError(_MISSING_CHALLENGE, code=NOT_FOUND, status_code=404)
                bucket = pools.get(challenge_id, [])
                if entry in bucket:
                    bucket.remove(entry)
        planned.append((index, entry, challenge_id))
    kept_ids = [entry.pk for _index, entry, _challenge_id in planned if entry is not None]
    for offset, (_index, entry, _challenge_id) in enumerate(planned, start=1):
        if entry is None:
            continue
        entry.position = 1000 + offset
        entry.save(update_fields=["position"])
    path.entries.exclude(pk__in=kept_ids).delete()
    for index, entry, challenge_id in planned:
        if entry is None:
            PathEntry.objects.create(path=path, challenge_id=challenge_id, position=index)
            continue
        entry.position = index
        entry.save(update_fields=["position"])
    return _detail(path)


def _moment(value: object, field: str):
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise DomainError(f"{field} no es válida.")
    parsed = parse_datetime(value)
    if parsed is None:
        raise DomainError(f"{field} no es válida.")
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
    return parsed


def _max_attempts(value: object) -> int | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise DomainError("Los intentos no son válidos.")
    if value < 1 or value > 100:
        raise DomainError("Los intentos van de 1 a 100.")
    return value


@transaction.atomic
def update_entry(teacher, path_id, challenge_id, data: dict) -> dict[str, object]:
    path = LearningPath.objects.select_for_update().get(pk=_owned(teacher, path_id).pk)
    entry_key = data.get("entry_id")
    try:
        if isinstance(entry_key, str) and entry_key:
            entry = path.entries.select_related("challenge").get(
                pk=entry_key, challenge_id=challenge_id
            )
        else:
            matches = list(
                path.entries.select_related("challenge").filter(challenge_id=challenge_id)
            )
            if len(matches) != 1:
                raise PathEntry.DoesNotExist
            entry = matches[0]
    except (PathEntry.DoesNotExist, ValueError, TypeError, ValidationError) as exc:
        raise DomainError(_MISSING_CHALLENGE, code=NOT_FOUND, status_code=404) from exc
    if "opens_at" in data:
        entry.opens_at = _moment(data.get("opens_at"), "La fecha de inicio")
    if "closes_at" in data:
        entry.closes_at = _moment(data.get("closes_at"), "La fecha de término")
    if "withdrawn" in data:
        withdrawn = data.get("withdrawn")
        if not isinstance(withdrawn, bool):
            raise DomainError("Indica si el reto está retirado.")
        entry.withdrawn = withdrawn
    if "max_attempts" in data:
        entry.max_attempts = _max_attempts(data.get("max_attempts"))
    if "weights" in data:
        stages = resolved_stages(entry.challenge)
        entry.weights = parse_weights(
            data.get("weights"),
            stages=stages,
            activity=entry.challenge.activity_type,
            allow_language=entry.challenge.activity_type == Challenge.BUILD,
        )
    if (
        entry.opens_at is not None
        and entry.closes_at is not None
        and entry.opens_at >= entry.closes_at
    ):
        raise DomainError("El inicio tiene que ser anterior al término.")
    entry.save()
    return _detail(path)


def _student_ids(values: object) -> list[int]:
    if not isinstance(values, list):
        raise DomainError("La lista de alumnos no es válida.")
    found: list[int] = []
    for item in values:
        if isinstance(item, bool) or not isinstance(item, int):
            raise DomainError("El alumno no es válido.")
        found.append(item)
    if len(found) != len(set(found)):
        raise DomainError("Hay un alumno repetido.")
    return found


@transaction.atomic
def set_assignments(
    teacher, path_id, community_ids: object, student_ids: object
) -> dict[str, object]:
    path = LearningPath.objects.select_for_update().get(pk=_owned(teacher, path_id).pk)
    community_keys = _uuid_list(community_ids, message="No se encontró la comunidad.")
    people = _student_ids(student_ids)
    communities = list(Community.objects.filter(pk__in=community_keys, owner=teacher))
    if len(communities) != len(community_keys):
        raise DomainError("No se encontró la comunidad.", code=NOT_FOUND, status_code=404)
    if any(community.hidden for community in communities):
        raise DomainError("Ese grupo está oculto.")
    students = list(get_user_model().objects.select_related("profile").filter(pk__in=people))
    if len(students) != len(people):
        raise DomainError("No se encontró al alumno.", code=NOT_FOUND, status_code=404)
    member_ids = set(
        Membership.objects.filter(
            community__owner=teacher, community__hidden=False, user_id__in=people
        ).values_list("user_id", flat=True)
    )
    for student in students:
        if student.profile.role != Profile.STUDENT or student.pk not in member_ids:
            raise DomainError(
                "Ese alumno no está en una comunidad tuya.",
                code=NOT_FOUND,
                status_code=404,
            )
    kept_hidden = list(
        path.assignments.filter(community__hidden=True).values_list("community_id", flat=True)
    )
    path.assignments.all().delete()
    PathAssignment.objects.bulk_create(
        [PathAssignment(path=path, community=community) for community in communities]
        + [PathAssignment(path=path, student=student) for student in students]
        + [
            PathAssignment(path=path, community_id=community_id)
            for community_id in kept_hidden
            if community_id is not None
        ]
    )
    if communities or students or kept_hidden:
        path.is_published = True
        path.save(update_fields=["is_published", "updated_at"])
    return _detail(path)


def _block(value: object, field: str, limit: int, *, required: bool) -> str:
    if value is None or value == "":
        if required:
            raise DomainError(f"Falta {field}.")
        return ""
    if not isinstance(value, str):
        raise DomainError(f"{field} no es válido.")
    text = value.strip()
    if required and not text:
        raise DomainError(f"Falta {field}.")
    if any(ord(char) < 32 and char not in "\n\t" for char in text):
        raise DomainError(f"{field} contiene caracteres de control.")
    if len(text) > limit:
        raise DomainError(f"{field} es demasiado largo.")
    return text


def _whole(
    value: object, field: str, low: int, high: int, *, default: int | None = None
) -> int | None:
    if value is None or value == "":
        if default is None:
            return None
        return default
    if isinstance(value, bool) or not isinstance(value, int):
        raise DomainError(f"{field} no es válido.")
    if value < low or value > high:
        raise DomainError(f"{field} no es válido.")
    return value


def _phrases(value: object, field: str, *, minimum: int) -> list[str]:
    if not isinstance(value, list):
        raise DomainError(f"{field} no es válido.")
    rows: list[str] = []
    for item in value:
        text = _block(item, field, 240, required=True)
        rows.append(text)
    if len(rows) < minimum:
        raise DomainError(f"{field} necesita al menos {minimum}.")
    if len(rows) > 12:
        raise DomainError(f"{field} tiene demasiados elementos.")
    return rows


def _bank(teacher, subject: str = FUNDAMENTOS) -> LearningPath:
    subject = clean_lab_subject(subject)
    found = LearningPath.objects.filter(owner=teacher, is_bank=True, subject=subject).first()
    if found is not None:
        return found
    last = (
        LearningPath.objects.select_for_update()
        .filter(subject=subject)
        .order_by("-position")
        .values_list("position", flat=True)
        .first()
    )
    try:
        return LearningPath.objects.create(
            name=f"banco interno {teacher.pk}",
            description="",
            position=(last or 0) + 1,
            is_published=True,
            is_bank=True,
            owner=teacher,
            subject=subject,
        )
    except IntegrityError:
        again = LearningPath.objects.filter(owner=teacher, is_bank=True, subject=subject).first()
        if again is None:
            raise
        return again


def _concept(value: object) -> Concept:
    if not isinstance(value, str) or not value:
        raise DomainError("Elige un concepto.")
    try:
        return Concept.objects.get(pk=value)
    except Concept.DoesNotExist as exc:
        raise DomainError("Elige un concepto.") from exc


def _unit_for(teacher, concept: Concept, subject: str = FUNDAMENTOS) -> LearningUnit:
    path = _bank(teacher, subject)
    found = path.units.filter(concept=concept).first()
    if found is not None:
        return found
    last = path.units.order_by("-position").values_list("position", flat=True).first()
    return LearningUnit.objects.create(
        path=path,
        title=concept.name,
        concept=concept,
        position=(last or 0) + 1,
    )


def _activity(value: object) -> str:
    if value not in Challenge.ACTIVITY_TYPES:
        raise DomainError("Elige el tipo de reto.")
    return value


def _output(value: object) -> str:
    text = _block(value, "La salida esperada", _OUTPUT_LIMIT, required=True)
    if not text.endswith("\n"):
        text += "\n"
    return text


def _inputs(value: object) -> list[str]:
    if value is None or value == "":
        return []
    if not isinstance(value, list):
        raise DomainError("Las entradas no son válidas.")
    # required=False: una cadena vacía es una lectura en blanco (|| en el CSV).
    rows = [_block(item, "Las entradas", 240, required=False) for item in value]
    if len(rows) > 120:
        raise DomainError("Las entradas tienen demasiados elementos.")
    return rows


def _body(data: dict) -> tuple[str, dict[str, object], list[ChallengeTestCase]]:
    activity = _activity(data.get("activity_type"))
    restrictions: dict[str, object]
    cases: list[ChallengeTestCase] = []
    if activity == Challenge.CLASSIFY:
        categories = _phrases(data.get("categories"), "Las categorías", minimum=2)
        raw_items = data.get("items")
        if not isinstance(raw_items, list):
            raise DomainError("Agrega las frases del reto.")
        items: list[dict[str, str]] = []
        for index, item in enumerate(raw_items, start=1):
            if not isinstance(item, dict):
                raise DomainError("Agrega las frases del reto.")
            text = _block(item.get("text"), "La frase", 240, required=True)
            category = item.get("category")
            if category not in categories:
                raise DomainError("Cada frase tiene que ir en una categoría.")
            items.append({"id": f"e{index}", "text": text, "category": str(category)})
        if len(items) < 2:
            raise DomainError("Las frases necesitan al menos 2.")
        if len(items) > 12:
            raise DomainError("Las frases tienen demasiados elementos.")
        restrictions = {"categories": categories, "items": items}
    elif activity == Challenge.ORDER:
        texts = _phrases(data.get("items"), "Las instrucciones", minimum=2)
        items = [{"id": f"e{index}", "text": text} for index, text in enumerate(texts, start=1)]
        restrictions = {"items": items, "solution": [item["id"] for item in items]}
    elif activity == Challenge.BUILD:
        question = _block(data.get("question"), "La pregunta", 240, required=True)
        accepted = _phrases(data.get("accepted"), "Las respuestas", minimum=1)
        subject = clean_lab_subject(data.get("subject"))
        if is_usecase_subject(subject):
            tools = _oop_build_tools(data)
            restrictions = {
                "question": question,
                "accepted": accepted,
                "tools": tools,
                "source": "",
            }
            if "diagrama" in tools:
                diagram_kind = _diagram_choice(data.get("diagram"))
                if diagram_kind == "class":
                    diagram = _class_solution(data.get("source"))
                    source = dump_class(diagram)
                else:
                    diagram = _usecase_solution(data.get("source"))
                    source = dump_diagram(diagram)
                restrictions["diagram"] = diagram_kind
                restrictions["source"] = source
            if "codigo" in tools:
                language = _oop_language(data.get("language"))
                if language:
                    restrictions["language"] = language
                cases.extend(_cases(data))
                if not cases:
                    raise DomainError("Agrega al menos un caso con su salida esperada.")
        else:
            restrictions = {"question": question, "accepted": accepted, "tools": _tools(data)}
            cases.extend(_cases(data))
    else:
        question = _block(data.get("question"), "La pregunta", 240, required=True)
        accepted = _phrases(data.get("accepted"), "Las respuestas", minimum=1)
        source = _block(data.get("source"), "El pseudocódigo", 8000, required=True)
        imported = workspace_from_source(source)
        errors = [item for item in imported.diagnostics if item.severity == "error"]
        if errors:
            raise DomainError(errors[0].message)
        restrictions = {
            "question": question,
            "accepted": accepted,
            "source": source,
            "starter": imported.workspace,
        }
    stages = parse_stages(data.get("stages"), activity=activity)
    if activity == Challenge.BUILD and "codigo" in restrictions.get("tools", []):
        if is_usecase_subject(clean_lab_subject(data.get("subject"))):
            stages = {**stages, "lenguaje": False}
    restrictions["stages"] = stages
    return activity, restrictions, cases


_TOOL_BLOCKS = frozenset(
    {
        "traza_definir",
        "traza_asignar",
        "traza_variable",
        "traza_leer",
        "traza_escribir",
        "traza_borrar_pantalla",
        "traza_esperar",
        "traza_unir",
        "traza_entero",
        "traza_real",
        "traza_cadena",
        "traza_caracter",
        "traza_logico",
        "traza_aritmetica",
        "traza_relacional",
        "traza_logica",
        "traza_no",
        "traza_si",
        "traza_si_sino",
        "traza_segun",
        "traza_mientras",
        "traza_para",
        "traza_repetir",
        "traza_dimension",
        "traza_indice",
        "traza_asignar_indice",
        "traza_leer_indice",
        "traza_funcion",
        "traza_procedimiento",
        "traza_llamada",
        "traza_llamar",
    }
)


_TOOL_ORDER = ("codigo", "diagrama", "bloques")


_OOP_TOOLS = ("diagrama", "codigo")
_OOP_LANGUAGES = frozenset({"python", "javascript", "typescript", "java", "c", "cpp", "csharp"})


def _oop_build_tools(data: dict) -> list[str]:
    raw = data.get("tools")
    if raw is None:
        return ["diagrama"]
    if not isinstance(raw, list):
        raise DomainError("Las herramientas no son válidas.")
    if any(not isinstance(item, str) or item not in _OOP_TOOLS for item in raw):
        raise DomainError("Hay una herramienta que no existe.")
    chosen = [name for name in _OOP_TOOLS if name in raw]
    if not chosen:
        raise DomainError("Elige el diagrama, el código o ambos.")
    return chosen


def _oop_language(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, str) and value.strip() == "":
        return ""
    if not isinstance(value, str) or value not in _OOP_LANGUAGES:
        raise DomainError("Elige el lenguaje del código.")
    return value


def _tools(data: dict) -> list[str]:
    raw = data.get("tools")
    if raw is None:
        return ["bloques"]
    if not isinstance(raw, list):
        raise DomainError("Las herramientas no son válidas.")
    if any(not isinstance(item, str) or item not in _TOOL_ORDER for item in raw):
        raise DomainError("Hay una herramienta que no existe.")
    chosen = [name for name in _TOOL_ORDER if name in raw]
    if not chosen:
        raise DomainError("Elige al menos una herramienta.")
    return chosen


def _cases(data: dict) -> list[ChallengeTestCase]:
    raw = data.get("cases")
    if raw is None:
        return [
            ChallengeTestCase(
                name="esperado",
                inputs=_inputs(data.get("inputs")),
                expected_output=_output(data.get("expected_output")),
                kind=ChallengeTestCase.NORMAL,
                position=1,
            )
        ]
    if not isinstance(raw, list):
        raise DomainError("Agrega al menos un caso con su salida esperada.")
    if not raw:
        return []
    if len(raw) > 6:
        raise DomainError("Puedes agregar hasta 6 casos.")
    cases: list[ChallengeTestCase] = []
    for index, item in enumerate(raw, start=1):
        if not isinstance(item, dict):
            raise DomainError("Agrega al menos un caso con su salida esperada.")
        cases.append(
            ChallengeTestCase(
                name=f"Caso {index}",
                inputs=_inputs(item.get("inputs")),
                expected_output=_output(item.get("expected_output")),
                kind=ChallengeTestCase.NORMAL,
                position=index,
            )
        )
    return cases


def _allowed_blocks(data: dict, activity: str) -> list[str]:
    if activity != Challenge.BUILD:
        return []
    raw = data.get("allowed_blocks")
    if raw is None or raw == "":
        return []
    if not isinstance(raw, list):
        raise DomainError("Los bloques no son válidos.")
    chosen: list[str] = []
    for item in raw:
        if not isinstance(item, str) or item not in _TOOL_BLOCKS:
            raise DomainError("Hay un bloque que no existe.")
        if item not in chosen:
            chosen.append(item)
    return chosen


def _hint_bodies(data: dict) -> list[str]:
    raw = data.get("hints")
    if raw is None:
        single = _block(data.get("hint", ""), "La pista", 500, required=False)
        return [single] if single else []
    if not isinstance(raw, list):
        raise DomainError("Las pistas no son válidas.")
    bodies = [_block(item, "La pista", 500, required=False) for item in raw]
    bodies = [body for body in bodies if body]
    if len(bodies) > 5:
        raise DomainError("Puedes agregar hasta 5 pistas.")
    return bodies


def _apply_content(challenge: Challenge, data: dict) -> None:
    payload = {**data, "subject": challenge.unit.path.subject}
    activity, restrictions, cases = _body(payload)
    challenge.activity_type = activity
    challenge.restrictions = restrictions
    challenge.allowed_blocks = _allowed_blocks(data, activity)
    challenge.test_cases.all().delete()
    for case in cases:
        case.challenge = challenge
    if cases:
        ChallengeTestCase.objects.bulk_create(cases)
    _sync_hints(challenge, _hint_bodies(data))
    challenge.save(update_fields=["activity_type", "restrictions", "allowed_blocks", "updated_at"])


def _sync_hints(challenge: Challenge, bodies: list[str]) -> None:
    existing = {(hint.level, hint.position): hint for hint in challenge.hints.all()}
    used = set(
        HintUsage.objects.filter(hint__challenge=challenge).values_list("hint_id", flat=True)
    )
    kept: set = set()
    for index, body in enumerate(bodies, start=1):
        hint = existing.get((index, 1))
        if hint is None:
            hint = Hint.objects.create(challenge=challenge, level=index, body=body, position=1)
        elif hint.body != body:
            hint.body = body
            hint.save(update_fields=["body"])
        kept.add(hint.id)
    for hint in existing.values():
        if hint.id in kept:
            continue
        if hint.id in used:
            raise DomainError("Un alumno ya pidió una pista que estás quitando.")
        hint.delete()


def _draft(challenge: Challenge) -> dict[str, object]:
    restrictions = challenge.restrictions if isinstance(challenge.restrictions, dict) else {}
    raw_items = restrictions.get("items")
    rows = (
        [item for item in raw_items if isinstance(item, dict)]
        if isinstance(raw_items, list)
        else []
    )
    if challenge.activity_type == Challenge.ORDER:
        by_id = {str(item.get("id")): str(item.get("text", "")) for item in rows}
        solution = restrictions.get("solution")
        ordered = solution if isinstance(solution, list) else []
        rows = [{"text": by_id.get(str(item_id), ""), "category": ""} for item_id in ordered]
    stored_cases = list(challenge.test_cases.order_by("position"))
    case = stored_cases[0] if stored_cases else None
    source = restrictions.get("source")
    if not isinstance(source, str):
        starter = restrictions.get("starter")
        source = adapt_workspace(starter).source if isinstance(starter, dict) else ""
    hints = list(challenge.hints.order_by("level", "position").values_list("body", flat=True))
    categories = restrictions.get("categories")
    accepted = restrictions.get("accepted")
    tools = restrictions.get("tools")
    return {
        "id": str(challenge.id),
        "title": challenge.title,
        "prompt": challenge.prompt,
        "activity_type": challenge.activity_type,
        "concept": challenge.unit.concept_id,
        "difficulty": challenge.difficulty,
        "points": challenge.points,
        "time_limit_seconds": challenge.time_limit_seconds,
        "owned": True,
        "categories": categories if isinstance(categories, list) else [],
        "items": [
            {
                "text": item.get("text", ""),
                "category": item.get("category", ""),
            }
            for item in rows
        ],
        "question": restrictions.get("question") or "",
        "accepted": accepted if isinstance(accepted, list) else [],
        "inputs": [] if case is None else list(case.inputs),
        "expected_output": "" if case is None else case.expected_output,
        "cases": [
            {
                "name": item.name,
                "inputs": list(item.inputs),
                "expected_output": item.expected_output,
            }
            for item in stored_cases
        ],
        "tools": tools if isinstance(tools, list) else [],
        "diagram": (
            restrictions.get("diagram") if isinstance(restrictions.get("diagram"), str) else ""
        ),
        "language": (
            restrictions.get("language") if isinstance(restrictions.get("language"), str) else ""
        ),
        "source": source,
        "hint": hints[0] if hints else "",
        "hints": hints,
        "allowed_blocks": list(challenge.allowed_blocks),
        "weights": resolved_weights(challenge),
        "stages": resolved_stages(challenge),
    }


def _editable_challenge(teacher, challenge_id) -> Challenge:
    """Reto del banco del docente o del banco compartido."""
    _require_teacher(teacher)
    try:
        challenge = Challenge.objects.select_related("unit__path", "unit__concept").get(
            pk=challenge_id,
            is_published=True,
        )
    except (Challenge.DoesNotExist, ValueError, TypeError, ValidationError) as exc:
        raise DomainError("No se encontró el reto.", code=NOT_FOUND, status_code=404) from exc
    path = challenge.unit.path
    mine = path.is_bank and path.owner_id == teacher.id
    shared = path.is_bank and path.owner_id is None and path.name == BANK_NAME
    if not mine and not shared:
        raise DomainError("No se encontró el reto.", code=NOT_FOUND, status_code=404)
    return challenge


def _shift_language_weight(raw: object) -> object:
    if not isinstance(raw, dict):
        return raw
    language = raw.get("lenguaje")
    if isinstance(language, bool) or not isinstance(language, int) or language <= 0:
        return {**raw, "lenguaje": 0}
    moved = dict(raw)
    correction = moved.get("correccion")
    moved["correccion"] = (correction if isinstance(correction, int) else 0) + language
    moved["lenguaje"] = 0
    return moved


def _diagram_choice(value: object) -> str:
    if value in (None, "", "usecase", "casos", "casos de uso"):
        return "usecase"
    if value in ("class", "clases", "diagrama de clases"):
        return "class"
    raise DomainError("Elige el diagrama de casos de uso o el de clases.")


def _usecase_solution(value: object) -> dict:
    diagram = clean_diagram(value if isinstance(value, dict) else _load_diagram(value))
    issues = diagram_issues(diagram)
    if issues:
        raise DomainError(issues[0])
    return diagram


def _class_solution(value: object) -> dict:
    if isinstance(value, dict):
        diagram = clean_class(value)
    else:
        if not isinstance(value, str) or not value.strip():
            raise DomainError("Dibuja el diagrama de clases de la solución.")
        from apps.learning.classdiagram import parse_diagram as parse_class

        diagram = parse_class(value)
    issues = class_issues(diagram)
    if issues:
        raise DomainError(issues[0])
    return diagram


def _load_diagram(value: object):
    if not isinstance(value, str) or not value.strip():
        raise DomainError("Dibuja el diagrama de casos de uso de la solución.")
    from apps.learning.usecase import parse_diagram

    return parse_diagram(value)


def _unit_on(path: LearningPath, concept: Concept) -> LearningUnit:
    found = path.units.filter(concept=concept).first()
    if found is not None:
        return found
    last = path.units.order_by("-position").values_list("position", flat=True).first()
    return LearningUnit.objects.create(
        path=path,
        title=concept.name,
        concept=concept,
        position=(last or 0) + 1,
    )


def _fill(
    challenge: Challenge,
    teacher,
    data: dict,
    keep_path: LearningPath | None = None,
) -> None:
    challenge.title = clean_label(data.get("title"), field="El título", limit=120, required=True)
    challenge.prompt = _block(data.get("prompt"), "El enunciado", _PROMPT_LIMIT, required=True)
    concept = _concept(data.get("concept"))
    difficulty = _whole(data.get("difficulty"), "La dificultad", 1, 5, default=1)
    points = _whole(data.get("points"), "Los puntos", 1, 500, default=10)
    limit = _whole(data.get("time_limit_seconds"), "El tiempo", 1, 86400)
    assert difficulty is not None and points is not None
    current = (
        keep_path.subject
        if keep_path is not None
        else (challenge.unit.path.subject if challenge.unit_id else FUNDAMENTOS)
    )
    subject = clean_lab_subject(data.get("subject"), default=current)
    if keep_path is None:
        unit = _unit_for(teacher, concept, subject)
    else:
        if keep_path.subject != subject:
            raise DomainError("Ese reto es de otra materia.")
        unit = _unit_on(keep_path, concept)
    if concept.key not in concept_keys_for(subject):
        raise DomainError("Elige un concepto.")
    if challenge.unit_id != unit.id:
        last = unit.challenges.order_by("-position").values_list("position", flat=True).first()
        challenge.position = (last or 0) + 1
        challenge.unit = unit
    challenge.difficulty = difficulty
    challenge.points = points
    challenge.time_limit_seconds = limit
    challenge.is_published = True
    activity = _activity(data.get("activity_type"))
    data = {**data, "subject": subject}
    stages = parse_stages(data.get("stages"), activity=activity)
    weights = data.get("weights")
    if activity == Challenge.BUILD and is_usecase_subject(subject):
        tools = data.get("tools")
        wants_code = tools is None or (isinstance(tools, list) and "codigo" in tools)
        if tools is None:
            wants_code = False
        if wants_code:
            stages = {**stages, "lenguaje": False}
            weights = _shift_language_weight(weights)
    challenge.weights = parse_weights(
        weights,
        allow_language=activity == Challenge.BUILD,
        stages=stages,
        activity=activity,
    )


@transaction.atomic
def create_challenge(teacher, data: dict) -> dict[str, object]:
    _require_teacher(teacher)
    if not isinstance(data, dict):
        raise DomainError("El reto no es válido.")
    challenge = Challenge(position=1, activity_type=_activity(data.get("activity_type")))
    _fill(challenge, teacher, data)
    try:
        challenge.save()
    except IntegrityError as exc:
        raise DomainError("Ya existe un reto con ese título.") from exc
    attach_figures(challenge, teacher)
    _apply_content(challenge, data)
    return _draft(challenge)


def _sync_path_weights(challenge: Challenge) -> None:
    """Si una etapa dejó de pedirse, las ponderaciones de la ruta no la siguen sumando."""
    for entry in PathEntry.objects.filter(challenge=challenge):
        stored = filled_weights(entry.weights)
        if stored is None:
            continue
        masked = masked_weights(stored, challenge)
        if masked == stored:
            continue
        entry.weights = masked if sum(masked.values()) == 100 else {}
        entry.save(update_fields=["weights"])


@transaction.atomic
def update_challenge(teacher, challenge_id, data: dict) -> dict[str, object]:
    if not isinstance(data, dict):
        raise DomainError("El reto no es válido.")
    challenge = _editable_challenge(teacher, challenge_id)
    shared = challenge.unit.path
    _fill(challenge, teacher, data, keep_path=shared if shared.owner_id is None else None)
    try:
        challenge.save()
    except IntegrityError as exc:
        raise DomainError("Ya existe un reto con ese título.") from exc
    attach_figures(challenge, teacher)
    _apply_content(challenge, data)
    _sync_path_weights(challenge)
    return _draft(challenge)


def read_challenge(teacher, challenge_id) -> dict[str, object]:
    return _draft(_editable_challenge(teacher, challenge_id))


@transaction.atomic
def delete_challenge(teacher, challenge_id) -> None:
    """Quita el reto del banco. Si ya hay intentos, lo oculta y lo saca de las rutas."""
    challenge = _editable_challenge(teacher, challenge_id)
    if ChallengeAttempt.objects.filter(challenge=challenge).exists():
        PathEntry.objects.filter(challenge=challenge).delete()
        challenge.is_published = False
        challenge.save(update_fields=["is_published", "updated_at"])
        return
    challenge.delete()
