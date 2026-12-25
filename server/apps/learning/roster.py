"""Avance que un docente lee de las cuentas que ya puede ver en sus comunidades."""

from __future__ import annotations

from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db.models import Count, Max
from django.utils import timezone

from apps.accounts.models import Profile
from apps.accounts.services import standing_of
from apps.classroom.focus import focus_start
from apps.classroom.models import Membership
from apps.classroom.services import focus_rules
from apps.learning.models import (
    Challenge,
    ChallengeAttempt,
    ConceptMastery,
    LearningPath,
    PathEntry,
    Reflection,
)
from apps.learning.progress import (
    _focus_of,
    _language_for_solution,
    _next,
    _path_grade,
    _path_scope,
    _public_challenge,
    _seconds_left,
    _sequence,
    _solution,
    can_see_path,
    path_payload,
    visible_paths,
)
from config.errors import DomainError

NOT_FOUND = "not_found"


def _require_teacher(user) -> None:
    if user.profile.role != Profile.TEACHER:
        raise DomainError("Solo un docente puede ver el avance.", status_code=403)


def _member_ids(teacher) -> list[int]:
    return list(
        Membership.objects.filter(community__owner=teacher, community__hidden=False)
        .values_list("user_id", flat=True)
        .distinct()
    )


def _communities_of(teacher) -> dict[int, list[str]]:
    grouped: dict[int, list[str]] = {}
    rows = (
        Membership.objects.filter(community__owner=teacher, community__hidden=False)
        .order_by("community__name")
        .values_list("user_id", "community__name")
    )
    for user_id, name in rows:
        names = grouped.setdefault(user_id, [])
        if name not in names:
            names.append(name)
    return grouped


def _progress_rows(user_ids: list[int]) -> dict[int, dict[str, object]]:
    if not user_ids:
        return {}
    rows = (
        ChallengeAttempt.objects.filter(
            user_id__in=user_ids,
            status=ChallengeAttempt.COMPLETED,
            challenge__is_published=True,
            challenge__unit__path__is_published=True,
        )
        .values("user_id")
        .annotate(total=Count("challenge_id", distinct=True), last=Max("finished_at"))
    )
    return {
        row["user_id"]: {
            "completed": int(row["total"]),
            "last_activity": None if row["last"] is None else row["last"].isoformat(),
        }
        for row in rows
    }


def _person(
    user, communities: list[str], progress: dict[str, object], total: int
) -> dict[str, object]:
    standing = standing_of(user)
    return {
        "id": user.pk,
        "display_name": user.profile.display_name,
        "email": user.email,
        "role": user.profile.role,
        "points": standing["points"],
        "rank": standing["rank"],
        "completed": progress.get("completed", 0),
        "total": total,
        "last_activity": progress.get("last_activity"),
        "communities": communities,
        "routes": [{"id": str(path.id), "name": path.name} for path in visible_paths(user)],
    }


def _can_reopen_focus(attempt: ChallengeAttempt) -> bool:
    if attempt.status != ChallengeAttempt.ABANDONED:
        return False
    focus = attempt.focus
    if not isinstance(focus, dict) or focus.get("auto_submitted") is not True:
        return False
    limit = attempt.challenge.time_limit_seconds
    used = attempt.elapsed_seconds or 0
    if isinstance(limit, int) and limit > 0 and used >= limit:
        return False
    return True


def _focus_reopen_row(attempt: ChallengeAttempt) -> dict[str, object]:
    return {
        "challenge_id": str(attempt.challenge_id),
        "challenge_title": attempt.challenge.title,
        "attempt_id": str(attempt.id),
    }


def _can_adjust_time(attempt: ChallengeAttempt) -> bool:
    if attempt.status != ChallengeAttempt.OPEN:
        return False
    limit = attempt.challenge.time_limit_seconds
    return isinstance(limit, int) and limit > 0


def _time_adjust_row(attempt: ChallengeAttempt) -> dict[str, object]:
    return {
        "challenge_id": str(attempt.challenge_id),
        "challenge_title": attempt.challenge.title,
        "attempt_id": str(attempt.id),
        "seconds_left": _seconds_left(attempt),
    }


def _route_time_adjust(path, user_ids: list[int]) -> dict[int, dict[str, object]]:
    """Último intento abierto con límite de tiempo, por alumno en esta ruta."""
    if not user_ids:
        return {}
    offered = {item.id for item in _sequence(path)}
    withdrawn = set(
        PathEntry.objects.filter(
            path=path, withdrawn=True, challenge__is_published=True
        ).values_list("challenge_id", flat=True)
    )
    relevant = offered | withdrawn
    if not relevant:
        return {}
    rows = (
        ChallengeAttempt.objects.filter(
            user_id__in=user_ids,
            challenge_id__in=relevant,
            status=ChallengeAttempt.OPEN,
        )
        .filter(_path_scope(path))
        .select_related("challenge")
        .order_by("-started_at")
    )
    found: dict[int, dict[str, object]] = {}
    for attempt in rows:
        if attempt.user_id in found:
            continue
        if _can_adjust_time(attempt):
            found[attempt.user_id] = _time_adjust_row(attempt)
    return found


def _member_time_left(member, path, challenge_ids: list[str]) -> dict[str, int]:
    if not challenge_ids:
        return {}
    rows = (
        ChallengeAttempt.objects.filter(
            user=member,
            challenge_id__in=challenge_ids,
            status=ChallengeAttempt.OPEN,
        )
        .filter(_path_scope(path))
        .select_related("challenge")
        .order_by("-started_at")
    )
    seen: set[str] = set()
    left: dict[str, int] = {}
    for attempt in rows:
        key = str(attempt.challenge_id)
        if key in seen:
            continue
        seen.add(key)
        if not _can_adjust_time(attempt):
            continue
        value = _seconds_left(attempt)
        if isinstance(value, int):
            left[key] = value
    return left


def _minutes_delta(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise DomainError("Los minutos no son válidos.")
    if value == 0:
        raise DomainError("Indica cuántos minutos sumar o quitar.")
    if value < -24 * 60 or value > 24 * 60:
        raise DomainError("Los minutos van de -1440 a 1440.")
    return value


def _route_focus_reopen(path, user_ids: list[int]) -> dict[int, dict[str, object]]:
    """Último intento reactivable por salida automática, por alumno en esta ruta."""
    if not user_ids:
        return {}
    offered = {item.id for item in _sequence(path)}
    withdrawn = set(
        PathEntry.objects.filter(
            path=path, withdrawn=True, challenge__is_published=True
        ).values_list("challenge_id", flat=True)
    )
    relevant = offered | withdrawn
    if not relevant:
        return {}
    rows = (
        ChallengeAttempt.objects.filter(
            user_id__in=user_ids,
            challenge_id__in=relevant,
            status=ChallengeAttempt.ABANDONED,
        )
        .filter(_path_scope(path))
        .select_related("challenge")
        .order_by("-started_at")
    )
    found: dict[int, dict[str, object]] = {}
    for attempt in rows:
        if attempt.user_id in found:
            continue
        if _can_reopen_focus(attempt):
            found[attempt.user_id] = _focus_reopen_row(attempt)
    return found


def _member_focus_reopen(member, path, challenge_ids: list[str]) -> set[str]:
    if not challenge_ids:
        return set()
    rows = (
        ChallengeAttempt.objects.filter(
            user=member,
            challenge_id__in=challenge_ids,
            status=ChallengeAttempt.ABANDONED,
        )
        .filter(_path_scope(path))
        .select_related("challenge")
        .order_by("-started_at")
    )
    seen: set[str] = set()
    reopenable: set[str] = set()
    for attempt in rows:
        key = str(attempt.challenge_id)
        if key in seen:
            continue
        seen.add(key)
        if _can_reopen_focus(attempt):
            reopenable.add(key)
    return reopenable


def _route_activity(path, user_ids: list[int]) -> dict[int, dict[str, object]]:
    offered = {item.id for item in _sequence(path)}
    withdrawn = set(
        PathEntry.objects.filter(
            path=path, withdrawn=True, challenge__is_published=True
        ).values_list("challenge_id", flat=True)
    )
    if not user_ids:
        return {}
    relevant = offered | withdrawn
    done: dict[int, set] = {user_id: set() for user_id in user_ids}
    last: dict[int, object] = {}
    if relevant:
        rows = (
            ChallengeAttempt.objects.filter(
                user_id__in=user_ids,
                challenge_id__in=relevant,
                status=ChallengeAttempt.COMPLETED,
            )
            .filter(_path_scope(path))
            .values_list("user_id", "challenge_id", "finished_at")
        )
        for user_id, challenge_id, finished in rows:
            done[user_id].add(challenge_id)
            current = last.get(user_id)
            if finished is not None and (current is None or finished > current):
                last[user_id] = finished
    result: dict[int, dict[str, object]] = {}
    for user_id in user_ids:
        kept = done[user_id] & withdrawn
        visible = offered | kept
        finished = last.get(user_id)
        result[user_id] = {
            "completed": len(done[user_id] & visible),
            "total": len(visible),
            "last_activity": None if finished is None else finished.isoformat(),
        }
    return result


def roster_payload(teacher, subject: str | None = None) -> dict[str, object]:
    _require_teacher(teacher)
    user_ids = _member_ids(teacher)
    users = [
        user
        for user in get_user_model()
        .objects.filter(pk__in=user_ids)
        .select_related("profile")
        .order_by("profile__display_name", "email")
        if user.profile.role == Profile.STUDENT
    ]
    communities = _communities_of(teacher)
    grouped: dict[str, dict[str, object]] = {}
    for user in users:
        standing = standing_of(user)
        for path in visible_paths(user, subject):
            key = str(path.id)
            bucket = grouped.get(key)
            if bucket is None:
                bucket = {
                    "id": key,
                    "name": path.name,
                    "description": path.description,
                    "position": path.position,
                    "path": path,
                    "students": [],
                }
                grouped[key] = bucket
            students = bucket["students"]
            assert isinstance(students, list)
            students.append(
                {
                    "id": user.pk,
                    "display_name": user.profile.display_name,
                    "email": user.email,
                    "communities": communities.get(user.pk, []),
                    "completed": 0,
                    "total": 0,
                    "points": standing["points"],
                    "rank": standing["rank"],
                    "last_activity": None,
                    "focus_reopen": None,
                    "time_adjust": None,
                }
            )
    routes: list[dict[str, object]] = []
    ordered = sorted(
        grouped.values(), key=lambda item: (item["position"], str(item["name"]).casefold())
    )
    for bucket in ordered:
        path = bucket.pop("path")
        bucket.pop("position")
        students = bucket["students"]
        assert isinstance(students, list)
        user_ids = [int(item["id"]) for item in students]
        activity = _route_activity(path, user_ids)
        reopen = _route_focus_reopen(path, user_ids)
        timed = _route_time_adjust(path, user_ids)
        for student in students:
            assert isinstance(student, dict)
            row = activity.get(student["id"], {})
            student["completed"] = row.get("completed", 0)
            student["total"] = row.get("total", 0)
            student["last_activity"] = row.get("last_activity")
            student["focus_reopen"] = reopen.get(student["id"])
            student["time_adjust"] = timed.get(student["id"])
        routes.append(bucket)
    return {"routes": routes, "communities": _community_choices(teacher)}


def _community_choices(teacher) -> list[dict[str, object]]:
    choices: list[dict[str, object]] = []
    owned = teacher.communities.filter(hidden=False).order_by("name")
    for community in owned:
        students = community.memberships.exclude(user__profile__role=Profile.TEACHER).count()
        choices.append(
            {
                "id": str(community.id),
                "name": community.name,
                "student_count": students,
            }
        )
    return choices


def _scored_path(member, path) -> dict[str, object]:
    payload = path_payload(member, path)
    challenges = payload["challenges"]
    assert isinstance(challenges, list)
    challenge_ids = [
        str(item["id"]) for item in challenges if isinstance(item, dict) and "id" in item
    ]
    reopenable = _member_focus_reopen(member, path, challenge_ids)
    timed = _member_time_left(member, path, challenge_ids)
    for item in challenges:
        if isinstance(item, dict):
            key = str(item.get("id"))
            item["can_reopen_focus"] = key in reopenable
            left = timed.get(key)
            item["seconds_left"] = left
            item["can_adjust_time"] = left is not None
    done = sum(
        1 for item in challenges if isinstance(item, dict) and item.get("state") == "completed"
    )
    return {
        "id": payload["id"],
        "name": payload["name"],
        "description": payload["description"],
        "completed": done,
        "total": len(challenges),
        "grade": payload.get("grade", _path_grade(challenges)),
        "challenges": challenges,
    }


def member_progress(teacher, user_id: int, subject: str | None = None) -> dict[str, object]:
    _require_teacher(teacher)
    if user_id not in set(_member_ids(teacher)):
        raise DomainError("No se encontró a esa persona.", code=NOT_FOUND, status_code=404)
    member = get_user_model().objects.select_related("profile").get(pk=user_id)
    paths: list[dict[str, object]] = []
    for path in visible_paths(member, subject):
        paths.append(_scored_path(member, path))
    mastery = [
        {"concept": row.concept.name, "level": row.level}
        for row in ConceptMastery.objects.filter(user=member)
        .select_related("concept")
        .order_by("concept__name")
    ]
    communities = _communities_of(teacher).get(member.pk, [])
    progress = _progress_rows([member.pk]).get(member.pk, {})
    progress = {
        "completed": sum(int(item["completed"]) for item in paths),
        "last_activity": progress.get("last_activity"),
    }
    return {
        "person": _person(
            member,
            communities,
            progress,
            sum(int(item["total"]) for item in paths),
        ),
        "paths": paths,
        "mastery": mastery,
    }


def member_work(teacher, user_id: int, challenge_id, path_id: object = None) -> dict[str, object]:
    _require_teacher(teacher)
    if user_id not in set(_member_ids(teacher)):
        raise DomainError("No se encontró a esa persona.", code=NOT_FOUND, status_code=404)
    member = get_user_model().objects.select_related("profile").get(pk=user_id)
    try:
        challenge = Challenge.objects.select_related("unit__concept", "unit__path").get(
            pk=challenge_id, is_published=True
        )
    except Challenge.DoesNotExist as exc:
        raise DomainError("No se encontró el reto.", code=NOT_FOUND, status_code=404) from exc
    path = _work_path(member, challenge, path_id)
    rows = ChallengeAttempt.objects.filter(user=member, challenge=challenge)
    if path is not None:
        rows = rows.filter(_path_scope(path))
    attempt = rows.order_by("-started_at").first()
    if attempt is None and path is None and not _on_visible_path(member, challenge):
        raise DomainError("No se encontró el reto.", code=NOT_FOUND, status_code=404)
    if attempt is None and path is not None and not _challenge_on_path(member, path, challenge):
        raise DomainError("No se encontró el reto.", code=NOT_FOUND, status_code=404)
    return {
        "challenge": _public_challenge(challenge),
        "attempt": None if attempt is None else _attempt_work(challenge, attempt),
    }


def reopen_focus_attempt(
    teacher, user_id: int, challenge_id, path_id: object = None
) -> dict[str, object]:
    """Reabre un intento cerrado por salir de pantalla, solo con el tiempo restante."""
    _require_teacher(teacher)
    if user_id not in set(_member_ids(teacher)):
        raise DomainError("No se encontró a esa persona.", code=NOT_FOUND, status_code=404)
    member = get_user_model().objects.select_related("profile").get(pk=user_id)
    try:
        challenge = Challenge.objects.select_related("unit__concept", "unit__path").get(
            pk=challenge_id, is_published=True
        )
    except Challenge.DoesNotExist as exc:
        raise DomainError("No se encontró el reto.", code=NOT_FOUND, status_code=404) from exc
    path = _work_path(member, challenge, path_id)
    rows = ChallengeAttempt.objects.filter(user=member, challenge=challenge)
    if path is not None:
        rows = rows.filter(_path_scope(path))
    attempt = rows.select_related("challenge").order_by("-started_at").first()
    if attempt is None:
        raise DomainError("No hay intento para reactivar.", code=NOT_FOUND, status_code=404)
    if attempt.status == ChallengeAttempt.OPEN:
        raise DomainError("Ese intento ya está abierto.", code="conflict", status_code=409)
    if not _can_reopen_focus(attempt):
        limit = attempt.challenge.time_limit_seconds
        used = attempt.elapsed_seconds or 0
        if (
            attempt.status == ChallengeAttempt.ABANDONED
            and isinstance(attempt.focus, dict)
            and attempt.focus.get("auto_submitted") is True
            and isinstance(limit, int)
            and limit > 0
            and used >= limit
        ):
            raise DomainError(
                "Ya no queda tiempo en ese intento.", code="conflict", status_code=409
            )
        raise DomainError(
            "Solo se puede reactivar un intento cerrado por salir de la plataforma.",
            code="conflict",
            status_code=409,
        )
    used = attempt.elapsed_seconds or 0
    attempt.status = ChallengeAttempt.OPEN
    attempt.finished_at = None
    attempt.started_at = timezone.now() - timedelta(seconds=used)
    attempt.elapsed_seconds = None
    attempt.summary = ""
    attempt.focus = focus_start(focus_rules(member))
    attempt.save(
        update_fields=[
            "status",
            "finished_at",
            "started_at",
            "elapsed_seconds",
            "summary",
            "focus",
        ]
    )
    return {
        "challenge": _public_challenge(challenge),
        "attempt": _attempt_work(challenge, attempt),
        "seconds_left": _seconds_left(attempt),
    }


def adjust_attempt_time(
    teacher,
    user_id: int,
    challenge_id,
    minutes: object,
    path_id: object = None,
) -> dict[str, object]:
    """Suma o resta minutos al restante de un intento abierto con límite."""
    _require_teacher(teacher)
    if user_id not in set(_member_ids(teacher)):
        raise DomainError("No se encontró a esa persona.", code=NOT_FOUND, status_code=404)
    member = get_user_model().objects.select_related("profile").get(pk=user_id)
    try:
        challenge = Challenge.objects.select_related("unit__concept", "unit__path").get(
            pk=challenge_id, is_published=True
        )
    except Challenge.DoesNotExist as exc:
        raise DomainError("No se encontró el reto.", code=NOT_FOUND, status_code=404) from exc
    path = _work_path(member, challenge, path_id)
    rows = ChallengeAttempt.objects.filter(user=member, challenge=challenge)
    if path is not None:
        rows = rows.filter(_path_scope(path))
    attempt = rows.select_related("challenge").order_by("-started_at").first()
    if attempt is None:
        raise DomainError("No hay intento abierto con tiempo.", code=NOT_FOUND, status_code=404)
    if not _can_adjust_time(attempt):
        raise DomainError(
            "Solo se puede ajustar el tiempo de un intento abierto con límite.",
            code="conflict",
            status_code=409,
        )
    delta = _minutes_delta(minutes)
    limit = attempt.challenge.time_limit_seconds
    assert isinstance(limit, int) and limit > 0
    current = _seconds_left(attempt)
    if current is None:
        raise DomainError(
            "Solo se puede ajustar el tiempo de un intento abierto con límite.",
            code="conflict",
            status_code=409,
        )
    desired = max(0, current + delta * 60)
    attempt.started_at = timezone.now() - timedelta(seconds=limit - desired)
    attempt.save(update_fields=["started_at"])
    return {
        "challenge": _public_challenge(challenge),
        "attempt": _attempt_work(challenge, attempt),
        "seconds_left": _seconds_left(attempt),
    }


def _work_path(member, challenge: Challenge, path_id: object) -> LearningPath | None:
    if path_id is None or path_id == "":
        return None
    try:
        path = LearningPath.objects.get(pk=path_id)
    except (LearningPath.DoesNotExist, ValueError, TypeError) as exc:
        raise DomainError("No se encontró la ruta.", code=NOT_FOUND, status_code=404) from exc
    if not can_see_path(member, path) or not _challenge_on_path(member, path, challenge):
        raise DomainError("No se encontró el reto.", code=NOT_FOUND, status_code=404)
    return path


def _challenge_on_path(member, path: LearningPath, challenge: Challenge) -> bool:
    target = str(challenge.id)
    payload = path_payload(member, path)
    challenges = payload["challenges"]
    assert isinstance(challenges, list)
    return any(isinstance(item, dict) and item.get("id") == target for item in challenges)


def _on_visible_path(member, challenge: Challenge) -> bool:
    target = str(challenge.id)
    for path in visible_paths(member):
        payload = path_payload(member, path)
        challenges = payload["challenges"]
        assert isinstance(challenges, list)
        if any(isinstance(item, dict) and item.get("id") == target for item in challenges):
            return True
    return False


def _attempt_work(challenge: Challenge, attempt: ChallengeAttempt) -> dict[str, object]:
    razonar, comprobar = _saved_stages(attempt)
    prediction = attempt.predictions.order_by("-created_at").first()
    try:
        reflection = attempt.reflection.body
    except Reflection.DoesNotExist:
        reflection = None
    answer = _answer_lines(challenge, razonar)
    if prediction is not None and len(answer) == 1 and answer[0]["value"] == prediction.answer:
        answer = []
    code = (
        attempt.snapshots.filter(schema_version=1)
        .exclude(pseudocode="")
        .order_by("-created_at")
        .values_list("pseudocode", flat=True)
        .first()
    )
    payload: dict[str, object] = {
        "status": attempt.status,
        "score": attempt.score,
        "summary": attempt.summary,
        "next_stage": "cerrado" if attempt.status != ChallengeAttempt.OPEN else _next(attempt),
        "elapsed_seconds": attempt.elapsed_seconds,
        "finished_at": None if attempt.finished_at is None else attempt.finished_at.isoformat(),
        "focus": _focus_of(attempt),
        "can_reopen_focus": _can_reopen_focus(attempt),
        "can_adjust_time": _can_adjust_time(attempt),
        "seconds_left": _seconds_left(attempt),
        "reflection": reflection,
        "prediction": (
            None
            if prediction is None
            else {"answer": prediction.answer, "is_correct": prediction.is_correct}
        ),
        "answer": answer,
        "source": code or "",
        "cases": _case_rows(challenge, comprobar),
    }
    solution = _solution(attempt, only_completed=False)
    if solution is not None:
        payload["solution"] = solution
    language = _language_for_solution(attempt)
    if language is not None:
        payload["language"] = language
    return payload


def _saved_stages(attempt: ChallengeAttempt) -> tuple[object, object]:
    razonar = None
    comprobar = None
    rows = attempt.snapshots.filter(schema_version=2).order_by("-created_at")
    for row in rows:
        payload = row.blockly_json
        if not isinstance(payload, dict):
            continue
        stage = payload.get("stage")
        if stage == "razonar" and razonar is None:
            razonar = payload.get("answer")
        elif stage == "comprobar" and comprobar is None:
            comprobar = payload.get("answer")
        if razonar is not None and comprobar is not None:
            break
    return razonar, comprobar


def _answer_lines(challenge: Challenge, answer: object) -> list[dict[str, str]]:
    restrictions = challenge.restrictions if isinstance(challenge.restrictions, dict) else {}
    labels = _item_labels(restrictions.get("items"))
    if challenge.activity_type == Challenge.CLASSIFY and isinstance(answer, dict):
        choices = answer.get("choices")
        if not isinstance(choices, dict):
            return []
        return [
            {"label": labels.get(str(key), str(key)), "value": str(value)}
            for key, value in choices.items()
            if isinstance(value, str)
        ]
    if challenge.activity_type == Challenge.ORDER and isinstance(answer, dict):
        order = answer.get("order")
        if not isinstance(order, list):
            return []
        return [
            {"label": str(index), "value": labels.get(str(item), str(item))}
            for index, item in enumerate(order, start=1)
        ]
    text = ""
    if isinstance(answer, dict) and isinstance(answer.get("text"), str):
        text = answer["text"].strip()
    elif isinstance(answer, str):
        text = answer.strip()
    if text == "":
        return []
    return [{"label": "Respuesta", "value": text}]


def _item_labels(items: object) -> dict[str, str]:
    labels: dict[str, str] = {}
    if not isinstance(items, list):
        return labels
    for item in items:
        if isinstance(item, dict) and "id" in item:
            labels[str(item["id"])] = str(item.get("text") or item["id"])
    return labels


def _case_rows(challenge: Challenge, answer: object) -> list[dict[str, object]]:
    if not isinstance(answer, dict):
        return []
    outputs = answer.get("outputs")
    if not isinstance(outputs, list):
        return []
    rows: list[dict[str, object]] = []
    cases = list(challenge.test_cases.order_by("position"))
    for index, case in enumerate(cases):
        output = outputs[index] if index < len(outputs) and isinstance(outputs[index], str) else ""
        rows.append(
            {
                "name": case.name,
                "passed": output == case.expected_output,
                "output": output,
            }
        )
    return rows
