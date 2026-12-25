"""Intentos, pistas y predicción. No escribe proyectos ni ejecuciones del editor."""

from __future__ import annotations

import math
import random
import re
import time
from typing import Any

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

from apps.accounts.models import Profile
from apps.accounts.services import standing_of
from apps.billing.services import consume_execution
from apps.classroom.focus import (
    apply_event,
    close_focus,
    focus_event,
    focus_report,
    focus_start,
    watching,
)
from apps.classroom.models import Membership
from apps.classroom.services import focus_rules
from apps.language.services import diagnostic_payload, profile_for_user
from apps.learning.classdiagram import (
    diagram_issues as class_issues,
)
from apps.learning.classdiagram import (
    diagrams_match as class_match,
)
from apps.learning.classdiagram import (
    dump_diagram as dump_class,
)
from apps.learning.classdiagram import (
    parse_diagram as parse_class,
)
from apps.learning.models import (
    Challenge,
    ChallengeAttempt,
    ConceptMastery,
    HintUsage,
    LearningPath,
    PathAssignment,
    PathEntry,
    Prediction,
    Reflection,
    WorkspaceSnapshot,
)
from apps.learning.rubric import (
    DEFAULT_WEIGHTS,
    LANGUAGE_WEIGHTS,
    masked_weights,
    resolved_stages,
    resolved_weights,
    stage_required,
)
from apps.learning.services import load_workspace
from apps.learning.subjects import FUNDAMENTOS, clean_lab_subject, is_usecase_subject
from apps.learning.usecase import diagram_issues, diagrams_match, dump_diagram, parse_diagram
from config.errors import DomainError
from language_core.ast_nodes import dump
from language_core.block_adapter import adapt_workspace
from language_core.block_import import workspace_from_source
from language_core.debugger import drive
from language_core.interpreter import Interpreter, compile_source
from language_core.runtime import Cancellation, Limits

_WEIGHTS = DEFAULT_WEIGHTS
_LANGUAGE_WEIGHTS = LANGUAGE_WEIGHTS
_SOLUTION_MARK = "Esta es la solución explicada"


def _path_scope(path: LearningPath) -> Q:
    """Intentos de esta ruta. Los viejos sin ruta solo cuentan en la ruta del reto."""
    return Q(path=path) | Q(path__isnull=True, challenge__unit__path=path)


def path_payload(
    user, path: LearningPath | None = None, subject: str = FUNDAMENTOS
) -> dict[str, object]:
    chosen = path or _path(subject)
    if path is not None and not can_see_path(user, chosen):
        raise DomainError("No se encontró la ruta.", code="not_found", status_code=404)
    placements = _placements(chosen, user)
    challenges = [challenge for challenge, _entry in placements]
    scoped = ChallengeAttempt.objects.filter(user=user, challenge__in=challenges).filter(
        _path_scope(chosen)
    )
    completed = set(
        scoped.filter(status=ChallengeAttempt.COMPLETED).values_list("challenge_id", flat=True)
    )
    closed_counts = {
        row["challenge_id"]: row["total"]
        for row in scoped.filter(
            status__in=[ChallengeAttempt.COMPLETED, ChallengeAttempt.ABANDONED],
        )
        .values("challenge_id")
        .annotate(total=Count("id"))
    }
    in_progress = set(
        scoped.filter(status=ChallengeAttempt.OPEN).values_list("challenge_id", flat=True)
    )
    scores = _challenge_scores(scoped)
    now = timezone.now()
    rows: list[dict[str, object]] = []
    previous_linked_done = True
    for index, (challenge, entry) in enumerate(placements, start=1):
        opens_at = entry.opens_at if entry is not None else None
        closes_at = entry.closes_at if entry is not None else None
        scheduled = opens_at is not None or closes_at is not None
        if challenge.id in completed:
            state = "completed"
        elif scheduled and opens_at is not None and now < opens_at:
            state = "scheduled"
        elif scheduled and closes_at is not None and now >= closes_at:
            state = "closed"
        elif scheduled or previous_linked_done:
            state = "available"
        else:
            state = "locked"
        if not scheduled:
            previous_linked_done = challenge.id in completed
        rows.append(
            {
                "id": str(challenge.id),
                "entry_id": None if entry is None else str(entry.id),
                "title": challenge.title,
                "activity_type": challenge.activity_type,
                "difficulty": challenge.difficulty,
                "points": challenge.points,
                "concept": challenge.unit.concept.name,
                "position": index,
                "state": state,
                "opens_at": _iso(opens_at),
                "closes_at": _iso(closes_at),
                "withdrawn": False if entry is None else entry.withdrawn,
                "time_limit_seconds": challenge.time_limit_seconds,
                "attempt_count": closed_counts.get(challenge.id, 0),
                "max_attempts": None if entry is None else entry.max_attempts,
                "in_progress": challenge.id in in_progress,
                "score": scores.get(challenge.id),
            }
        )
    return {
        "id": str(chosen.id),
        "name": chosen.name,
        "description": chosen.description,
        "grade": _path_grade(rows),
        "challenges": rows,
    }


def paths_payload(user, subject: str | None = None) -> dict[str, object]:
    return {"results": [path_payload(user, path) for path in visible_paths(user, subject)]}


def can_see_path(user, path: LearningPath) -> bool:
    if path.owner_id == user.pk:
        return True
    if not path.is_published:
        return False
    if path.owner_id is None:
        return True
    if PathAssignment.objects.filter(path=path, student=user).exists():
        return True
    return PathAssignment.objects.filter(
        path=path,
        community__hidden=False,
        community__memberships__user=user,
    ).exists()


def visible_paths(user, subject: str | None = None) -> list[LearningPath]:
    communities = Membership.objects.filter(user=user, community__hidden=False).values(
        "community_id"
    )
    query = Q(owner__isnull=True, is_published=True) | Q(owner=user)
    query |= Q(is_published=True, assignments__student=user)
    query |= Q(
        is_published=True,
        assignments__community_id__in=communities,
        assignments__community__hidden=False,
    )
    paths = LearningPath.objects.filter(query).exclude(is_bank=True)
    if subject is not None:
        paths = paths.filter(subject=clean_lab_subject(subject))
    return list(paths.distinct().order_by("position", "name"))


def _challenge_scores(attempts) -> dict[object, int]:
    """Nota visible en el avance: en curso si hay, si no la mejor cerrada o abandonada."""
    open_scores: dict[object, int] = {}
    completed_scores: dict[object, int] = {}
    abandoned_scores: dict[object, int] = {}
    for attempt in attempts.only("challenge_id", "status", "score", "started_at").order_by(
        "-started_at"
    ):
        if attempt.score is None:
            continue
        key = attempt.challenge_id
        if attempt.status == ChallengeAttempt.OPEN:
            open_scores.setdefault(key, attempt.score)
        elif attempt.status == ChallengeAttempt.COMPLETED:
            previous = completed_scores.get(key)
            completed_scores[key] = (
                attempt.score if previous is None else max(previous, attempt.score)
            )
        elif attempt.status == ChallengeAttempt.ABANDONED:
            previous = abandoned_scores.get(key)
            abandoned_scores[key] = (
                attempt.score if previous is None else max(previous, attempt.score)
            )
    scores: dict[object, int] = {}
    for key in set(open_scores) | set(completed_scores) | set(abandoned_scores):
        if key in open_scores:
            scores[key] = open_scores[key]
        elif key in completed_scores:
            scores[key] = completed_scores[key]
        else:
            scores[key] = abandoned_scores[key]
    return scores


def _path_grade(challenges: list) -> int:
    """Promedio 0–100 de las notas de la ruta (sin nota cuenta como 0)."""
    if not challenges:
        return 0
    total = len(challenges)
    earned = 0
    for item in challenges:
        if not isinstance(item, dict):
            continue
        score = item.get("score")
        if isinstance(score, int):
            earned += max(0, min(score, 100))
    return (earned + total // 2) // total


def challenge_payload(user, challenge_id) -> dict[str, object]:
    challenge = _published(challenge_id)
    _ensure_unlocked(user, challenge)
    attempt = (
        ChallengeAttempt.objects.filter(user=user, challenge=challenge)
        .order_by("-started_at")
        .first()
    )
    return {
        "challenge": _public_challenge(challenge),
        "attempt": _state(attempt) if attempt else None,
    }


def _sync_focus(attempt: ChallengeAttempt) -> ChallengeAttempt:
    """Alinea la vigilancia del intento abierto con la regla actual del alumno."""
    if attempt.status != ChallengeAttempt.OPEN:
        return attempt
    rules = focus_rules(attempt.user)
    if watching(attempt.focus):
        if rules["watched"]:
            return attempt
        attempt.focus = {}
        attempt.save(update_fields=["focus"])
        return attempt
    if rules["watched"]:
        attempt.focus = focus_start(rules)
        attempt.save(update_fields=["focus"])
    return attempt


def start_attempt(user, challenge_id, path_id: object = None) -> dict[str, object]:
    challenge = _published(challenge_id)
    path = _bound_path(user, challenge, path_id)
    _ensure_unlocked(user, challenge, path)
    with transaction.atomic():
        get_user_model().objects.select_for_update().get(pk=user.pk)
        current = _existing_attempt(user, challenge, path)
        previous: ChallengeAttempt | None = None
        deadline_passed = _deadline_passed(user, challenge, path)
        if current is not None and current.status == ChallengeAttempt.OPEN:
            if _late(current) or deadline_passed:
                note = (
                    "El plazo del reto terminó."
                    if deadline_passed and not _late(current)
                    else "Se agotó el tiempo."
                )
                _abandon(current, note)
                previous = current
                current = None
        if current is not None:
            # Completado (o abierto dentro de plazo): se puede ver aunque el plazo ya cerró.
            if current.status == ChallengeAttempt.OPEN:
                current = _sync_focus(current)
                _restore_missing_build_from_prior(current)
            return _bundle(current)
        if previous is None:
            previous = _latest_abandoned(user, challenge, path)
        if deadline_passed:
            if previous is not None:
                return _bundle(previous)
            raise DomainError(
                "El plazo de este reto ya terminó.",
                code="locked",
                status_code=403,
            )
        _ensure_open(user, challenge, path)
        try:
            _ensure_attempts_left(user, challenge, path)
        except DomainError:
            # Sin intentos nuevos: reabre el abandonado para ver el borrador/solución.
            if previous is not None:
                return _bundle(previous)
            raise
        current = ChallengeAttempt.objects.create(
            user=user,
            challenge=challenge,
            path=path,
            focus=focus_start(focus_rules(user)),
        )
        if previous is not None:
            _carry_attempt_work(previous, current)
        _restore_missing_build_from_prior(current)
    return _bundle(current)


def save_stage(user, attempt_id, stage: object, answer: object) -> dict[str, object]:
    attempt = _open_attempt(user, attempt_id)
    if stage not in ("comprender", "razonar"):
        raise DomainError("La etapa no es válida.")
    expected = _next(attempt)
    if stage != expected and not (stage == "razonar" and expected == "razonar"):
        if stage == "comprender" and _has(attempt, "comprender"):
            return _bundle(attempt)
        raise DomainError("Esa etapa todavía no está abierta.", code="conflict", status_code=409)
    if stage == "comprender":
        if not isinstance(answer, dict) or answer.get("ack") is not True:
            raise DomainError("Confirma que comprendiste el enunciado.")
        _remember(attempt, "comprender", answer)
        _record_progress(attempt)
        return _bundle(attempt)
    correct = _grade_answer(attempt.challenge, answer)
    _remember(attempt, "razonar", answer if isinstance(answer, dict) else {"text": answer})
    if attempt.challenge.activity_type == "predict" and isinstance(answer, dict):
        text = answer.get("text")
        if isinstance(text, str):
            _store_prediction(attempt, text, correct)
    _record_progress(attempt)
    return _bundle(attempt, correct=correct)


def reveal_hint(user, attempt_id) -> dict[str, object]:
    attempt = _open_attempt(user, attempt_id)
    used = set(attempt.hint_usages.values_list("hint_id", flat=True))
    hints = list(attempt.challenge.hints.order_by("level", "position"))
    nxt = next((hint for hint in hints if hint.id not in used), None)
    if nxt is None:
        raise DomainError("Ya no quedan pistas.", code="conflict", status_code=409)
    HintUsage.objects.create(attempt=attempt, hint=nxt)
    _record_progress(attempt)
    return _bundle(attempt)


def check_attempt(user, attempt_id, data: dict[str, Any]) -> dict[str, object]:
    attempt = _open_attempt(user, attempt_id)
    if attempt.challenge.activity_type != Challenge.BUILD:
        raise DomainError("Este reto no se comprueba con el lienzo.")
    if _next(attempt) not in ("construir", "comprobar"):
        raise DomainError(
            "Termina el análisis antes de comprobar.", code="conflict", status_code=409
        )
    tool = _chosen_tool(data)
    source = data.get("source")
    # Código/diagrama: califica el texto directo. No exige pasarlo a Blockly
    # (algoritmos grandes con arreglos superan el tope de bloques del lienzo).
    if tool in ("codigo", "diagrama") and isinstance(source, str) and source.strip():
        _require_build_tool(attempt.challenge, tool)
        if tool == "diagrama" and _diagram_kind(attempt.challenge) == "usecase":
            return _check_usecase_attempt(attempt, source)
        if tool == "diagrama" and _diagram_kind(attempt.challenge) == "class":
            return _check_class_attempt(attempt, source)
        if tool == "codigo" and _oop_code(attempt.challenge):
            return _check_oop_code_attempt(user, attempt, source, data)
        return _check_source_attempt(user, attempt, source, tool)
    workspace = load_workspace(data)
    concept = attempt.challenge.unit.concept.name
    foreign = _foreign_blocks(workspace, list(attempt.challenge.allowed_blocks))
    if foreign:
        _remember(attempt, "comprobar", {"passed": False})
        _record_progress(attempt)
        return _bundle(
            attempt,
            passed=False,
            diagnostics=[
                {
                    "severity": "error",
                    "code": "L0102",
                    "message": f"{concept}: Este reto no usa ese bloque.",
                    "line": 1,
                    "column": 1,
                    "suggestion": "Usa solo los bloques de la caja.",
                }
            ],
        )
    adapted = adapt_workspace(workspace)
    _save_tree(attempt, workspace, adapted)
    errors = [item for item in adapted.diagnostics if item.severity == "error"]
    if adapted.program is None or errors:
        _remember(attempt, "comprobar", {"passed": False})
        _record_progress(attempt)
        return _bundle(attempt, passed=False, diagnostics=_named(concept, adapted.diagnostics))
    missing = _missing_blocks(workspace, _required(attempt.challenge))
    if not attempt.challenge.test_cases.exists():
        passed = not missing
        graded = {"passed": passed, "outputs": []}
        if tool is not None:
            graded["tool"] = tool
        _remember(attempt, "comprobar", graded)
        diagnostics = _named(concept, adapted.diagnostics)
        if missing:
            diagnostics.append(
                {
                    "severity": "error",
                    "code": "L0102",
                    "message": f"{concept}: Falta un bloque que el reto pide.",
                    "line": 1,
                    "column": 1,
                    "suggestion": None,
                }
            )
        _record_progress(attempt)
        return _bundle(attempt, passed=passed, cases=[], diagnostics=diagnostics)
    consume_execution(user)
    profile, _config = profile_for_user(user)
    cases = _grade_cases(adapted.program, adapted.source, attempt.challenge, profile)
    passed = _every_case_passed(cases) and not missing
    outputs = [str(item["output"]) for item in cases]
    graded: dict[str, object] = {"passed": passed, "outputs": outputs}
    if tool is not None:
        graded["tool"] = tool
    _remember(attempt, "comprobar", graded)
    diagnostics = _named(concept, adapted.diagnostics)
    if missing:
        diagnostics.append(
            {
                "severity": "error",
                "code": "L0102",
                "message": f"{concept}: Falta un bloque que el reto pide.",
                "line": 1,
                "column": 1,
                "suggestion": None,
            }
        )
    _record_progress(attempt)
    return _bundle(attempt, passed=passed, cases=cases, diagnostics=diagnostics)


def _check_source_attempt(
    user, attempt: ChallengeAttempt, source: str, tool: str
) -> dict[str, object]:
    """Comprueba pseudocódigo o diagrama sin exigir un lienzo de Blockly."""
    if len(source.encode("utf-8")) > 256 * 1024:
        raise DomainError("El código es demasiado grande.")
    concept = attempt.challenge.unit.concept.name
    profile, _config = profile_for_user(user)
    compiled = compile_source(source, profile)
    imported = workspace_from_source(source, profile=profile)
    if imported.workspace is not None:
        adapted = adapt_workspace(imported.workspace)
        # Conserva el texto del alumno (incl. Definir) y no el regenerado del lienzo.
        _save_tree(attempt, imported.workspace, adapted, pseudocode=source)
        missing = _missing_blocks(imported.workspace, _required(attempt.challenge))
    else:
        prior = _pick_build_snap(attempt)
        kept = (
            prior.blockly_json
            if prior is not None and isinstance(prior.blockly_json, dict) and prior.blockly_json
            else {}
        )
        WorkspaceSnapshot.objects.create(
            attempt=attempt,
            schema_version=1,
            blockly_json=kept,
            ast_dump="" if compiled.program is None else dump(compiled.program),
            pseudocode=source,
            bindings=(
                list(prior.bindings)
                if prior is not None and isinstance(prior.bindings, list) and kept
                else []
            ),
        )
        missing = _missing_blocks(kept, _required(attempt.challenge)) if kept else []
    errors = [item for item in compiled.diagnostics if item.severity == "error"]
    if compiled.program is None or errors:
        _remember(attempt, "comprobar", {"passed": False, "tool": tool})
        _record_progress(attempt)
        return _bundle(attempt, passed=False, diagnostics=_named(concept, compiled.diagnostics))
    if not attempt.challenge.test_cases.exists():
        passed = not missing
        graded: dict[str, object] = {"passed": passed, "outputs": [], "tool": tool}
        _remember(attempt, "comprobar", graded)
        diagnostics = _named(concept, compiled.diagnostics)
        if missing:
            diagnostics.append(
                {
                    "severity": "error",
                    "code": "L0102",
                    "message": f"{concept}: Falta un bloque que el reto pide.",
                    "line": 1,
                    "column": 1,
                    "suggestion": None,
                }
            )
        _record_progress(attempt)
        return _bundle(attempt, passed=passed, cases=[], diagnostics=diagnostics)
    consume_execution(user)
    cases = _grade_cases(compiled.program, source, attempt.challenge, profile)
    passed = _every_case_passed(cases) and not missing
    outputs = [str(item["output"]) for item in cases]
    graded = {"passed": passed, "outputs": outputs, "tool": tool}
    _remember(attempt, "comprobar", graded)
    diagnostics = _named(concept, compiled.diagnostics)
    if missing:
        diagnostics.append(
            {
                "severity": "error",
                "code": "L0102",
                "message": f"{concept}: Falta un bloque que el reto pide.",
                "line": 1,
                "column": 1,
                "suggestion": None,
            }
        )
    _record_progress(attempt)
    return _bundle(attempt, passed=passed, cases=cases, diagnostics=diagnostics)


_LANGUAGES = frozenset({"python", "javascript", "typescript", "java", "c", "cpp", "csharp"})


def save_language_draft(user, attempt_id, data: dict[str, Any]) -> dict[str, object]:
    """Guarda el código de un lenguaje sin calificar ni gastar ejecuciones."""
    attempt = _open_attempt(user, attempt_id)
    if attempt.challenge.activity_type != Challenge.BUILD:
        raise DomainError("Este reto no se guarda así.")
    if _next(attempt) not in ("construir", "comprobar", "lenguaje", "explicar"):
        raise DomainError(
            "Todavía no puedes guardar el programa.", code="conflict", status_code=409
        )
    language = data.get("language")
    source = data.get("source")
    if not isinstance(language, str) or language not in _LANGUAGES:
        raise DomainError("Ese lenguaje no está en la lista.")
    if not isinstance(source, str):
        raise DomainError("Falta el código del lenguaje.")
    if len(source.encode("utf-8")) > 256 * 1024:
        raise DomainError("El código es demasiado grande.")
    _remember(attempt, "lenguaje_borrador", {"language": language, "source": source})
    return _bundle(attempt)


def submit_language(user, attempt_id, data: dict[str, Any]) -> dict[str, object]:
    """Comprueba el código de un lenguaje con los casos del reto de construir."""
    if data.get("draft") is True:
        return save_language_draft(user, attempt_id, data)
    attempt = _open_attempt(user, attempt_id)
    if attempt.challenge.activity_type != Challenge.BUILD:
        raise DomainError("Este reto no se comprueba con un lenguaje.")
    language = data.get("language")
    source = data.get("source")
    if not isinstance(language, str) or language not in _LANGUAGES:
        raise DomainError("Ese lenguaje no está en la lista.")
    if not isinstance(source, str) or source.strip() == "":
        raise DomainError("Falta el código del lenguaje.")
    if len(source) > 256 * 1024:
        raise DomainError("El código es demasiado grande.")
    _remember(attempt, "lenguaje_borrador", {"language": language, "source": source})
    cases = list(attempt.challenge.test_cases.order_by("position"))
    if not cases:
        _remember(
            attempt,
            "lenguaje",
            {"language": language, "source": source, "outputs": [], "passed": True, "percent": 100},
        )
        _record_progress(attempt)
        return _bundle(attempt, passed=True, cases=[], percent=100)
    supplied = data.get("outputs", None)
    if supplied is None:
        consume_execution(user)
        outputs = _execute_language(language, source, cases)
    elif (
        not isinstance(supplied, list)
        or len(supplied) != len(cases)
        or any(not isinstance(item, str) for item in supplied)
    ):
        raise DomainError("El cuerpo no es válido.")
    else:
        outputs = [str(item) for item in supplied]
    rows: list[dict[str, object]] = []
    matched = 0
    for index, case in enumerate(cases):
        output = outputs[index]
        ok = _accepts_language_output(output, case.expected_output, case.inputs)
        if ok:
            matched += 1
        rows.append(
            {
                "name": case.name,
                "kind": case.kind,
                "passed": ok,
                "output": output,
                "expected": case.expected_output,
            }
        )
    passed = len(cases) > 0 and matched == len(cases)
    percent = 0 if not cases else (100 * matched) // len(cases)
    _remember(
        attempt,
        "lenguaje",
        {
            "language": language,
            "source": source,
            "outputs": outputs,
            "passed": passed,
            "percent": percent,
        },
    )
    _record_progress(attempt)
    return _bundle(attempt, passed=passed, cases=rows, percent=percent)


def run_prediction(user, attempt_id) -> dict[str, object]:
    attempt = _open_attempt(user, attempt_id)
    if attempt.challenge.activity_type != Challenge.PREDICT:
        raise DomainError("Este reto no se ejecuta así.")
    if stage_required(attempt.challenge, "razonar") and not _razonar_correct(attempt):
        raise DomainError("Anticipa el valor antes de ejecutar.", code="conflict", status_code=409)
    restrictions = _restrictions(attempt.challenge)
    starter = restrictions.get("starter")
    if not isinstance(starter, dict):
        raise DomainError("El reto no tiene programa.")
    adapted = adapt_workspace(starter)
    if adapted.program is None:
        raise DomainError("No se pudo preparar el programa.")
    profile, _config = profile_for_user(user)
    result = _execute(adapted.program, adapted.source, [], profile)
    _remember(attempt, "comprobar", {"passed": True, "output": result.output})
    _save_tree(attempt, starter, adapted)
    _record_progress(attempt)
    return _bundle(attempt, output=result.output, source=adapted.source)


def expire_attempt(user, attempt_id) -> dict[str, object]:
    attempt = _owned_attempt(user, attempt_id)
    if attempt.status == ChallengeAttempt.OPEN and _late(attempt):
        _abandon(attempt)
    return _bundle(attempt)


def focus_attempt(user, attempt_id, data: dict[str, Any]) -> dict[str, object]:
    """Registra una salida o un regreso. Al llegar al límite del grupo el reto se cierra."""
    event, reason = focus_event(data)
    with transaction.atomic():
        found = _owned_attempt(user, attempt_id)
        ChallengeAttempt.objects.select_for_update().get(pk=found.pk)
        attempt = _sync_focus(_owned_attempt(user, attempt_id))
        if attempt.status != ChallengeAttempt.OPEN or not watching(attempt.focus):
            return _bundle(attempt)
        if _late(attempt):
            _abandon(attempt)
            return _bundle(attempt)
        now = timezone.now()
        attempt.focus, reached = apply_event(attempt.focus, event, reason, now)
        if reached:
            attempt.focus = close_focus(attempt.focus, now)
            _abandon(attempt, _FOCUS_NOTE)
        else:
            attempt.save(update_fields=["focus"])
    return _bundle(attempt)


@transaction.atomic
def close_attempt(user, attempt_id, reflection: object) -> dict[str, object]:
    attempt = _open_attempt(user, attempt_id)
    if _next(attempt) != "explicar":
        raise DomainError("Todavía no está resuelto.", code="conflict", status_code=409)
    if (
        attempt.challenge.activity_type == Challenge.BUILD
        and stage_required(attempt.challenge, "construir")
        and not _build_matches_every_case(attempt)
    ):
        raise DomainError(
            "Todavía no coinciden todos los casos.",
            code="conflict",
            status_code=409,
        )
    if (
        attempt.challenge.activity_type == Challenge.BUILD
        and stage_required(attempt.challenge, "lenguaje")
        and not _language_matches(attempt)
    ):
        raise DomainError(
            "El código del lenguaje no pasó todos los casos.",
            code="conflict",
            status_code=409,
        )
    wants_explain = stage_required(attempt.challenge, "explicar")
    if wants_explain and (not isinstance(reflection, str) or len(reflection.strip()) < 12):
        raise DomainError("Explica el resultado con un poco más de detalle.")
    text = reflection.strip() if isinstance(reflection, str) else ""
    parts = _score_parts(attempt, text)
    score = sum(parts.values())
    Reflection.objects.create(attempt=attempt, body=text)
    attempt.status = ChallengeAttempt.COMPLETED
    attempt.score = score
    attempt.summary = _summary(parts, score)
    _stamp_elapsed(attempt)
    attempt.save(update_fields=["status", "score", "summary", "finished_at", "elapsed_seconds"])
    _mastery(user, attempt, score)
    _award_points(user, attempt)
    return _bundle(attempt)


def _award_points(user, attempt: ChallengeAttempt) -> None:
    path = attempt.path or attempt.challenge.unit.path
    repeated = (
        ChallengeAttempt.objects.filter(
            user=user,
            challenge=attempt.challenge,
            status=ChallengeAttempt.COMPLETED,
        )
        .filter(_path_scope(path))
        .exclude(pk=attempt.pk)
        .exists()
    )
    if repeated:
        return
    profile = Profile.objects.select_for_update().get(user=user)
    profile.points += attempt.challenge.points
    profile.save(update_fields=["points", "updated_at"])


def _existing_attempt(user, challenge: Challenge, path: LearningPath) -> ChallengeAttempt | None:
    rows = (
        ChallengeAttempt.objects.filter(user=user, challenge=challenge)
        .filter(_path_scope(path))
        .annotate(progress=Count("snapshots"))
    )
    completed = (
        rows.filter(status=ChallengeAttempt.COMPLETED)
        .order_by("-finished_at", "-started_at")
        .first()
    )
    if completed is not None:
        return completed
    return rows.filter(status=ChallengeAttempt.OPEN).order_by("-progress", "-started_at").first()


def _latest_abandoned(user, challenge: Challenge, path: LearningPath) -> ChallengeAttempt | None:
    return (
        ChallengeAttempt.objects.filter(
            user=user,
            challenge=challenge,
            status=ChallengeAttempt.ABANDONED,
        )
        .filter(_path_scope(path))
        .order_by("-finished_at", "-started_at")
        .first()
    )


def _blank_pseudocode(text: str) -> bool:
    compact = " ".join(text.split())
    if not compact:
        return True
    return bool(re.fullmatch(r"Algoritmo\s+\S+\s+FinAlgoritmo", compact, flags=re.IGNORECASE))


def _carry_attempt_work(source: ChallengeAttempt, target: ChallengeAttempt) -> None:
    """Copia etapas y borradores al nuevo intento para no perder el trabajo autoguardado."""
    rows = list(source.snapshots.order_by("created_at", "id"))
    if not rows:
        return
    # Conserva created_at para que el borrador “más reciente” siga siendo el correcto.
    WorkspaceSnapshot.objects.bulk_create(
        [
            WorkspaceSnapshot(
                attempt=target,
                schema_version=snap.schema_version,
                blockly_json=snap.blockly_json,
                ast_dump=snap.ast_dump,
                pseudocode=snap.pseudocode,
                bindings=snap.bindings,
                created_at=snap.created_at,
            )
            for snap in rows
        ]
    )


def _snap_quality(snap: WorkspaceSnapshot) -> int:
    if not isinstance(snap.blockly_json, dict):
        return -1
    text = snap.pseudocode or ""
    has_code = bool(text.strip()) and not _blank_pseudocode(text)
    has_blocks = snap.blockly_json != {}
    if not has_code and not has_blocks:
        return -1
    return (2 if has_code else 0) + (1 if has_blocks else 0)


def _pick_build_snap(attempt: ChallengeAttempt) -> WorkspaceSnapshot | None:
    """Elige la foto más reciente con pseudocódigo real; si no hay, la de bloques.

    Antes priorizaba lienzo+texto (score 3) sobre un autoguardado solo texto (score 2),
    y una foto vieja tapaba el Definir y el código nuevos.
    """
    rows = list(attempt.snapshots.filter(schema_version=1).order_by("-created_at", "-id"))
    for snap in rows:
        text = snap.pseudocode or ""
        if text.strip() and not _blank_pseudocode(text):
            return snap
    for snap in rows:
        if isinstance(snap.blockly_json, dict) and snap.blockly_json:
            return snap
    return None


def _prior_attempts(attempt: ChallengeAttempt):
    rows = ChallengeAttempt.objects.filter(
        user_id=attempt.user_id,
        challenge_id=attempt.challenge_id,
    ).exclude(pk=attempt.pk)
    if attempt.path_id is not None:
        rows = rows.filter(_path_scope(attempt.path))
    return rows.order_by("-started_at", "-finished_at")


def _restore_missing_build_from_prior(attempt: ChallengeAttempt) -> None:
    """Si este intento solo tiene plantilla vacía, recupera el mejor borrador de uno anterior."""
    current = _pick_build_snap(attempt)
    current_score = _snap_quality(current) if current is not None else -1
    if current_score >= 2:
        return
    for prior in _prior_attempts(attempt)[:8]:
        snap = _pick_build_snap(prior)
        if snap is None:
            continue
        score = _snap_quality(snap)
        if score < 0 or score <= current_score:
            continue
        WorkspaceSnapshot.objects.create(
            attempt=attempt,
            schema_version=1,
            blockly_json=snap.blockly_json,
            ast_dump=snap.ast_dump,
            pseudocode=snap.pseudocode,
            bindings=snap.bindings,
        )
        draft = _latest(prior, "borrador")
        if isinstance(draft, dict):
            answer = draft.get("answer")
            if isinstance(answer, dict):
                _remember(attempt, "borrador", answer)
        language = _latest(prior, "lenguaje_borrador")
        if isinstance(language, dict):
            answer = language.get("answer")
            if isinstance(answer, dict):
                _remember(attempt, "lenguaje_borrador", answer)
        return


def _path(subject: str = FUNDAMENTOS) -> LearningPath:
    subject = clean_lab_subject(subject)
    name = "Fundamentos" if subject == FUNDAMENTOS else "Programación orientada a objetos"
    path = LearningPath.objects.filter(name=name, is_published=True, subject=subject).first()
    if path is None:
        raise DomainError("La ruta todavía no está publicada.", code="not_found", status_code=404)
    return path


def _oop_tools(challenge: Challenge) -> list[str]:
    restrictions = _restrictions(challenge)
    raw = restrictions.get("tools")
    if not is_usecase_subject(challenge.unit.path.subject):
        return raw if isinstance(raw, list) else []
    if not isinstance(raw, list) or not raw:
        return ["diagrama"]
    chosen = [name for name in ("diagrama", "codigo") if name in raw]
    return chosen or ["diagrama"]


def _oop_code(challenge: Challenge) -> bool:
    return "codigo" in _oop_tools(challenge)


def _locked_language(challenge: Challenge) -> str:
    if not _oop_code(challenge):
        return ""
    language = _restrictions(challenge).get("language")
    return language if isinstance(language, str) and language in _LANGUAGES else ""


def _chosen_code_language(challenge: Challenge, data: dict[str, Any]) -> str:
    locked = _locked_language(challenge)
    asked = data.get("language")
    if locked:
        if isinstance(asked, str) and asked and asked != locked:
            raise DomainError("Este reto se resuelve en el lenguaje que pidió el docente.")
        return locked
    if not isinstance(asked, str) or asked not in _LANGUAGES:
        raise DomainError("Elige el lenguaje del código.")
    return asked


def _require_build_tool(challenge: Challenge, tool: str) -> None:
    if not is_usecase_subject(challenge.unit.path.subject):
        return
    if tool not in _oop_tools(challenge):
        raise DomainError("Este reto no se resuelve con esa herramienta.")


def _diagram_kind(challenge: Challenge) -> str:
    restrictions = _restrictions(challenge)
    if is_usecase_subject(challenge.unit.path.subject) and "diagrama" not in _oop_tools(challenge):
        return ""
    diagram = restrictions.get("diagram")
    if diagram in ("usecase", "class"):
        return str(diagram)
    if is_usecase_subject(challenge.unit.path.subject):
        return "usecase"
    return ""


def _usecase_challenge(challenge: Challenge) -> bool:
    return _diagram_kind(challenge) == "usecase"


def _check_usecase_attempt(attempt: ChallengeAttempt, source: str) -> dict[str, object]:
    concept = attempt.challenge.unit.concept.name
    try:
        diagram = parse_diagram(source)
    except DomainError as exc:
        _remember_oop_check(attempt, "diagrama", False, outputs=[], percent=0)
        _record_progress(attempt)
        return _bundle(
            attempt,
            passed=False,
            diagnostics=[
                {
                    "severity": "error",
                    "code": "L0102",
                    "message": f"{concept}: {exc.message}",
                    "line": 1,
                    "column": 1,
                    "suggestion": None,
                }
            ],
        )
    issues = diagram_issues(diagram)
    expected_raw = _restrictions(attempt.challenge).get("source")
    passed = not issues
    if passed and isinstance(expected_raw, str) and expected_raw.strip():
        try:
            expected = parse_diagram(expected_raw)
        except DomainError:
            expected = None
        if expected is not None and not diagrams_match(diagram, expected):
            passed = False
            issues.append(
                "El diagrama no coincide con los actores, casos de uso y relaciones pedidos."
            )
    text = dump_diagram(diagram)
    WorkspaceSnapshot.objects.create(
        attempt=attempt,
        schema_version=1,
        blockly_json={},
        ast_dump="",
        pseudocode=text,
        bindings=[],
    )
    _remember_oop_check(attempt, "diagrama", passed, outputs=[], percent=100 if passed else 0)
    diagnostics = [
        {
            "severity": "error",
            "code": "L0102",
            "message": f"{concept}: {issue}",
            "line": 1,
            "column": 1,
            "suggestion": None,
        }
        for issue in issues
    ]
    _record_progress(attempt)
    return _bundle(attempt, passed=passed, cases=[], diagnostics=diagnostics)


def _check_class_attempt(attempt: ChallengeAttempt, source: str) -> dict[str, object]:
    concept = attempt.challenge.unit.concept.name
    try:
        diagram = parse_class(source)
    except DomainError as exc:
        _remember_oop_check(attempt, "diagrama", False, outputs=[], percent=0)
        _record_progress(attempt)
        return _bundle(
            attempt,
            passed=False,
            diagnostics=[
                {
                    "severity": "error",
                    "code": "L0102",
                    "message": f"{concept}: {exc.message}",
                    "line": 1,
                    "column": 1,
                    "suggestion": None,
                }
            ],
        )
    issues = class_issues(diagram)
    expected_raw = _restrictions(attempt.challenge).get("source")
    passed = not issues
    if passed and isinstance(expected_raw, str) and expected_raw.strip():
        try:
            expected = parse_class(expected_raw)
        except DomainError:
            expected = None
        if expected is not None and not class_match(diagram, expected):
            passed = False
            issues.append(
                "El diagrama no coincide con las clases, los miembros y las relaciones pedidos."
            )
    text = dump_class(diagram)
    WorkspaceSnapshot.objects.create(
        attempt=attempt,
        schema_version=1,
        blockly_json={},
        ast_dump="",
        pseudocode=text,
        bindings=[],
    )
    diagnostics = [
        {
            "severity": "error",
            "code": "L0102",
            "message": f"{concept}: {issue}",
            "line": 1,
            "column": 1,
            "suggestion": None,
        }
        for issue in issues
    ]
    _remember_oop_check(attempt, "diagrama", passed, outputs=[], percent=100 if passed else 0)
    _record_progress(attempt)
    return _bundle(attempt, passed=passed, cases=[], diagnostics=diagnostics)


def _remember_oop_check(
    attempt: ChallengeAttempt,
    tool: str,
    tool_passed: bool,
    *,
    outputs: list[str],
    percent: int,
    language: str = "",
) -> bool:
    previous = _latest(attempt, "comprobar")
    prior = previous.get("answer") if isinstance(previous, dict) else None
    diagram_passed = isinstance(prior, dict) and prior.get("diagram_passed") is True
    code_passed = isinstance(prior, dict) and prior.get("code_passed") is True
    kept_outputs = prior.get("outputs") if isinstance(prior, dict) else []
    kept_percent = prior.get("percent") if isinstance(prior, dict) else 0
    kept_language = prior.get("language") if isinstance(prior, dict) else ""
    if tool == "diagrama":
        diagram_passed = tool_passed
    if tool == "codigo":
        code_passed = tool_passed
        kept_outputs = outputs
        kept_percent = percent
        if language:
            kept_language = language
    tools = _oop_tools(attempt.challenge)
    overall = True
    if "diagrama" in tools and not diagram_passed:
        overall = False
    if "codigo" in tools and not code_passed:
        overall = False
    _remember(
        attempt,
        "comprobar",
        {
            "passed": overall,
            "tool": tool,
            "diagram_passed": diagram_passed,
            "code_passed": code_passed,
            "outputs": kept_outputs if isinstance(kept_outputs, list) else [],
            "percent": kept_percent if isinstance(kept_percent, int) else 0,
            "tool_passed": tool_passed,
            "language": kept_language if isinstance(kept_language, str) else "",
        },
    )
    return overall


def _check_oop_code_attempt(
    user, attempt: ChallengeAttempt, source: str, data: dict[str, Any]
) -> dict[str, object]:
    language = _chosen_code_language(attempt.challenge, data)
    if len(source.encode("utf-8")) > 256 * 1024:
        raise DomainError("El código es demasiado grande.")
    cases = list(attempt.challenge.test_cases.order_by("position"))
    if not cases:
        raise DomainError("Este reto no tiene casos para calificar el código.")
    supplied = data.get("outputs", None)
    if supplied is None:
        consume_execution(user)
        outputs = _execute_language(language, source, cases)
    elif (
        not isinstance(supplied, list)
        or len(supplied) != len(cases)
        or any(not isinstance(item, str) for item in supplied)
    ):
        raise DomainError("El cuerpo no es válido.")
    else:
        outputs = [str(item) for item in supplied]
    rows: list[dict[str, object]] = []
    matched = 0
    for index, case in enumerate(cases):
        output = outputs[index]
        ok = _accepts_language_output(output, case.expected_output, case.inputs)
        if ok:
            matched += 1
        rows.append(
            {
                "name": case.name,
                "kind": case.kind,
                "passed": ok,
                "output": output,
                "expected": case.expected_output,
            }
        )
    passed = matched == len(cases)
    percent = (100 * matched) // len(cases)
    WorkspaceSnapshot.objects.create(
        attempt=attempt,
        schema_version=1,
        blockly_json={},
        ast_dump="",
        pseudocode=source,
        bindings=[],
    )
    _remember(attempt, "borrador", {"tool": "codigo"})
    _remember_oop_check(
        attempt, "codigo", passed, outputs=outputs, percent=percent, language=language
    )
    _record_progress(attempt)
    return _bundle(attempt, passed=passed, cases=rows, percent=percent)


def _placements(path: LearningPath, user=None) -> list[tuple[Challenge, PathEntry | None]]:
    if not PathEntry.objects.filter(path=path).exists():
        return [
            (challenge, None)
            for challenge in Challenge.objects.filter(is_published=True, unit__path=path)
            .select_related("unit__concept")
            .order_by("unit__position", "position")
        ]
    entries = list(
        PathEntry.objects.filter(path=path, challenge__is_published=True)
        .select_related("challenge__unit__concept")
        .order_by("position")
    )
    solved: set = set()
    if user is not None:
        withdrawn_ids = [entry.challenge_id for entry in entries if entry.withdrawn]
        if withdrawn_ids:
            solved = set(
                ChallengeAttempt.objects.filter(
                    user=user,
                    status=ChallengeAttempt.COMPLETED,
                    challenge_id__in=withdrawn_ids,
                )
                .filter(_path_scope(path))
                .values_list("challenge_id", flat=True)
            )
    return [
        (entry.challenge, entry)
        for entry in entries
        if not entry.withdrawn or entry.challenge_id in solved
    ]


def _sequence(path: LearningPath, user=None) -> list[Challenge]:
    return [challenge for challenge, _entry in _placements(path, user)]


def _iso(value) -> str | None:
    if value is None:
        return None
    return value.isoformat()


def _on_path(path: LearningPath, challenge: Challenge, user=None) -> bool:
    return any(item.id == challenge.id for item in _sequence(path, user))


def _bound_path(user, challenge: Challenge, path_id: object) -> LearningPath:
    if path_id is None or path_id == "":
        path = challenge.unit.path
    else:
        try:
            path = LearningPath.objects.get(pk=path_id)
        except (LearningPath.DoesNotExist, ValueError, TypeError, ValidationError) as exc:
            raise DomainError("No se encontró la ruta.", code="not_found", status_code=404) from exc
    if not can_see_path(user, path) or not _on_path(path, challenge, user):
        raise DomainError("No se encontró el reto.", code="not_found", status_code=404)
    return path


def _published(challenge_id) -> Challenge:
    try:
        return Challenge.objects.select_related("unit__concept", "unit__path").get(
            pk=challenge_id, is_published=True, unit__path__is_published=True
        )
    except Challenge.DoesNotExist as exc:
        raise DomainError("No se encontró el reto.", code="not_found", status_code=404) from exc


def _span(entry: PathEntry, now) -> str:
    if entry.opens_at is not None and now < entry.opens_at:
        return "future"
    if entry.closes_at is not None and now >= entry.closes_at:
        return "past"
    return "open"


def _path_entry(path: LearningPath, challenge: Challenge) -> PathEntry | None:
    copies = list(PathEntry.objects.filter(path=path, challenge=challenge).order_by("position"))
    if not copies:
        return None
    now = timezone.now()
    open_copies = [entry for entry in copies if _span(entry, now) == "open"]
    return open_copies[-1] if open_copies else copies[-1]


def _ensure_attempts_left(user, challenge: Challenge, path: LearningPath) -> None:
    entry = _path_entry(path, challenge)
    if entry is None or entry.max_attempts is None:
        return
    used = (
        ChallengeAttempt.objects.filter(user=user, challenge=challenge)
        .filter(_path_scope(path))
        .count()
    )
    if used >= entry.max_attempts:
        raise DomainError(
            "Ya usaste todos los intentos de este reto.",
            code="locked",
            status_code=403,
        )


def _deadline_passed(user, challenge: Challenge, path: LearningPath) -> bool:
    """True si todas las colocaciones del reto en la ruta ya cerraron."""
    copies = [
        entry
        for item, entry in _placements(path, user)
        if entry is not None and item.id == challenge.id
    ]
    if not copies:
        return False
    spans = [_span(entry, timezone.now()) for entry in copies]
    return "open" not in spans and "future" not in spans


def _ensure_open(user, challenge: Challenge, path: LearningPath) -> None:
    done = (
        ChallengeAttempt.objects.filter(
            user=user, challenge=challenge, status=ChallengeAttempt.COMPLETED
        )
        .filter(_path_scope(path))
        .exists()
    )
    if done:
        return
    copies = [
        entry
        for item, entry in _placements(path, user)
        if entry is not None and item.id == challenge.id
    ]
    if not copies:
        return
    spans = [_span(entry, timezone.now()) for entry in copies]
    if "open" in spans:
        return
    if "future" in spans:
        raise DomainError(
            "Este reto todavía no está disponible.",
            code="locked",
            status_code=403,
        )
    raise DomainError(
        "El plazo de este reto ya terminó.",
        code="locked",
        status_code=403,
    )


def _ensure_unlocked(user, challenge: Challenge, path: LearningPath | None = None) -> None:
    chosen = path or challenge.unit.path
    if not can_see_path(user, chosen) or not _on_path(chosen, challenge, user):
        raise DomainError("No se encontró el reto.", code="not_found", status_code=404)
    if (
        ChallengeAttempt.objects.filter(
            user=user, challenge=challenge, status=ChallengeAttempt.COMPLETED
        )
        .filter(_path_scope(chosen))
        .exists()
    ):
        return
    placements = _placements(chosen, user)
    index = next(
        (i for i, (item, _entry) in enumerate(placements) if item.id == challenge.id), None
    )
    if index is None:
        raise DomainError("No se encontró el reto.", code="not_found", status_code=404)
    copies = [
        entry
        for item, entry in placements
        if entry is not None
        and item.id == challenge.id
        and (entry.opens_at is not None or entry.closes_at is not None)
    ]
    if copies:
        return
    previous = None
    for item, entry in placements[:index]:
        opens_at = None if entry is None else entry.opens_at
        closes_at = None if entry is None else entry.closes_at
        if opens_at is None and closes_at is None:
            previous = item
    if previous is None:
        return
    done = (
        ChallengeAttempt.objects.filter(
            user=user, challenge=previous, status=ChallengeAttempt.COMPLETED
        )
        .filter(_path_scope(chosen))
        .exists()
    )
    if not done:
        raise DomainError(
            "Termina el reto anterior para abrir este.",
            code="locked",
            status_code=403,
        )


def _owned_attempt(user, attempt_id) -> ChallengeAttempt:
    try:
        return ChallengeAttempt.objects.select_related(
            "challenge__unit__concept", "challenge__unit__path", "path"
        ).get(pk=attempt_id, user=user)
    except ChallengeAttempt.DoesNotExist as exc:
        raise DomainError("No se encontró el intento.", code="not_found", status_code=404) from exc


def _open_attempt(user, attempt_id) -> ChallengeAttempt:
    attempt = _owned_attempt(user, attempt_id)
    if attempt.status == ChallengeAttempt.OPEN and _late(attempt):
        _abandon(attempt)
    if attempt.status != ChallengeAttempt.OPEN:
        if attempt.summary == "Se agotó el tiempo.":
            raise DomainError(
                "Se agotó el tiempo de este intento.", code="conflict", status_code=409
            )
        if isinstance(attempt.focus, dict) and attempt.focus.get("auto_submitted") is True:
            raise DomainError(_FOCUS_NOTE, code="conflict", status_code=409)
        raise DomainError("Este intento ya está cerrado.", code="conflict", status_code=409)
    return attempt


def _limit_seconds(challenge: Challenge) -> int | None:
    value = challenge.time_limit_seconds
    if isinstance(value, int) and value > 0:
        return value
    return None


def _seconds_left(attempt: ChallengeAttempt) -> int | None:
    limit = _limit_seconds(attempt.challenge)
    if limit is None or attempt.status != ChallengeAttempt.OPEN:
        return None
    elapsed = (timezone.now() - attempt.started_at).total_seconds()
    remaining = limit - elapsed
    if remaining <= 0:
        return 0
    return math.ceil(remaining)


def _late(attempt: ChallengeAttempt) -> bool:
    return _seconds_left(attempt) == 0


def _stamp_elapsed(attempt: ChallengeAttempt) -> None:
    finished = timezone.now()
    attempt.finished_at = finished
    attempt.elapsed_seconds = max(0, int((finished - attempt.started_at).total_seconds()))


_FOCUS_NOTE = "Se entregó automáticamente al salir de la plataforma."


def _abandon(attempt: ChallengeAttempt, note: str = "Se agotó el tiempo.") -> None:
    _record_progress(attempt)
    attempt.status = ChallengeAttempt.ABANDONED
    attempt.summary = f"{attempt.summary} {note}" if attempt.summary else note
    _stamp_elapsed(attempt)
    attempt.save(
        update_fields=["status", "score", "summary", "finished_at", "elapsed_seconds", "focus"]
    )


def _restrictions(challenge: Challenge) -> dict[str, Any]:
    data = challenge.restrictions
    return data if isinstance(data, dict) else {}


def _public_challenge(challenge: Challenge) -> dict[str, object]:
    restrictions = _restrictions(challenge)
    activity = challenge.activity_type
    task: dict[str, object]
    if activity == Challenge.CLASSIFY:
        items = restrictions.get("items")
        rows = items if isinstance(items, list) else []
        task = {
            "categories": restrictions.get("categories") or [],
            "items": [
                {"id": item["id"], "text": item["text"]}
                for item in rows
                if isinstance(item, dict) and "category" in item
            ],
        }
    elif activity == Challenge.ORDER:
        items = restrictions.get("items")
        rows = items if isinstance(items, list) else []
        task = {
            "items": [
                {"id": item["id"], "text": item["text"]} for item in rows if isinstance(item, dict)
            ]
        }
    elif activity == Challenge.BUILD:
        tools = restrictions.get("tools")
        task = {
            "question": restrictions.get("question") or "",
            "tools": tools if isinstance(tools, list) and tools else ["bloques"],
            "diagram": _diagram_kind(challenge),
            "language": _locked_language(challenge),
            "cases": [
                {
                    "name": case.name,
                    "inputs": list(case.inputs),
                    "expected_output": case.expected_output,
                }
                for case in challenge.test_cases.order_by("position")
            ],
        }
    else:
        starter = restrictions.get("starter")
        source = ""
        if isinstance(starter, dict):
            source = adapt_workspace(starter).source
        task = {"question": restrictions.get("question") or "", "source": source}
    task["stages"] = resolved_stages(challenge)
    return {
        "id": str(challenge.id),
        "title": challenge.title,
        "prompt": challenge.prompt,
        "activity_type": activity,
        "difficulty": challenge.difficulty,
        "points": challenge.points,
        "concept": challenge.unit.concept.name,
        "allowed_blocks": list(challenge.allowed_blocks),
        "time_limit_seconds": challenge.time_limit_seconds,
        "task": task,
    }


def _bundle(attempt: ChallengeAttempt, **extra: object) -> dict[str, object]:
    challenge = attempt.challenge
    standing = standing_of(attempt.user)
    payload: dict[str, object] = {
        "challenge": _public_challenge(challenge),
        "attempt": _state(attempt),
        "history": _history(attempt.user, challenge, attempt.path or challenge.unit.path),
        "points": standing["points"],
        "rank": standing["rank"],
    }
    payload.update(extra)
    return payload


def _solution_next(attempt: ChallengeAttempt) -> bool:
    used = set(attempt.hint_usages.values_list("hint_id", flat=True))
    remaining = [
        hint
        for hint in attempt.challenge.hints.order_by("level", "position")
        if hint.id not in used
    ]
    return len(remaining) == 1 and _SOLUTION_MARK in remaining[0].body


def _focus_of(attempt: ChallengeAttempt) -> dict[str, object] | None:
    until = timezone.now() if attempt.status == ChallengeAttempt.OPEN else attempt.finished_at
    return focus_report(attempt.focus, until)


def _state(attempt: ChallengeAttempt) -> dict[str, object]:
    hints = [
        {
            "level": usage.hint.level,
            "body": usage.hint.body,
            "solution": _SOLUTION_MARK in usage.hint.body,
        }
        for usage in attempt.hint_usages.select_related("hint").order_by("created_at")
    ]
    prediction = attempt.predictions.order_by("-created_at").first()
    try:
        reflection = attempt.reflection.body
    except Reflection.DoesNotExist:
        reflection = None
    state: dict[str, object] = {
        "id": str(attempt.id),
        "status": attempt.status,
        "score": attempt.score,
        "summary": attempt.summary,
        "next_stage": "cerrado" if attempt.status != ChallengeAttempt.OPEN else _next(attempt),
        "hints": hints,
        "hints_left": attempt.challenge.hints.count() - len(hints),
        "solution_next": _solution_next(attempt),
        "prediction": (
            None
            if prediction is None
            else {"answer": prediction.answer, "is_correct": prediction.is_correct}
        ),
        "reflection": reflection,
        "time_limit_seconds": attempt.challenge.time_limit_seconds,
        "seconds_left": _seconds_left(attempt),
        "elapsed_seconds": attempt.elapsed_seconds,
        "finished_at": None if attempt.finished_at is None else attempt.finished_at.isoformat(),
        "focus": _focus_of(attempt),
    }
    solution = _solution(attempt)
    if solution is not None:
        state["solution"] = solution
    draft = _draft(attempt)
    if draft is not None:
        state["draft"] = draft
    checked = _checked_cases(attempt)
    if checked:
        state["cases"] = checked
    language = _language_public(attempt)
    if language is not None:
        state["language"] = language
    language_draft = _language_draft(attempt)
    if language_draft is not None:
        state["language_draft"] = language_draft
    return state


def _checked_cases(attempt: ChallengeAttempt) -> list[dict[str, object]]:
    """Los casos de la última comprobación, con la salida que produjo el programa."""
    if attempt.challenge.activity_type != Challenge.BUILD:
        return []
    saved = _latest(attempt, "comprobar")
    if not isinstance(saved, dict):
        return []
    answer = saved.get("answer")
    if not isinstance(answer, dict):
        return []
    outputs = answer.get("outputs")
    if not isinstance(outputs, list):
        return []
    rows: list[dict[str, object]] = []
    for index, case in enumerate(attempt.challenge.test_cases.order_by("position")):
        output = outputs[index] if index < len(outputs) and isinstance(outputs[index], str) else ""
        rows.append(
            {
                "name": case.name,
                "kind": case.kind,
                "passed": output == case.expected_output,
                "output": output,
            }
        )
    return rows


def _chosen_tool(data: dict[str, Any]) -> str | None:
    tool = data.get("tool")
    if isinstance(tool, str) and tool in ("codigo", "diagrama", "bloques"):
        return tool
    return None


def _solution(
    attempt: ChallengeAttempt, *, only_completed: bool = True
) -> dict[str, object] | None:
    """La forma en que el alumno construyó la respuesta, para mostrarla junto a la nota."""
    if only_completed and attempt.status not in (
        ChallengeAttempt.COMPLETED,
        ChallengeAttempt.ABANDONED,
    ):
        return None
    return _build_snapshot(attempt)


def _draft(attempt: ChallengeAttempt) -> dict[str, object] | None:
    """Borrador del intento abierto, para recuperar el editor al volver."""
    if attempt.status != ChallengeAttempt.OPEN:
        return None
    return _build_snapshot(attempt)


def _build_passed(attempt: ChallengeAttempt) -> bool:
    saved = _latest(attempt, "comprobar")
    if not isinstance(saved, dict):
        return False
    answer = saved.get("answer")
    return isinstance(answer, dict) and answer.get("passed") is True


def _build_snapshot(attempt: ChallengeAttempt) -> dict[str, object] | None:
    if attempt.challenge.activity_type != Challenge.BUILD:
        return None
    language = _language_for_solution(attempt) or _oop_code_solution(attempt)
    snap = _pick_build_snap(attempt)
    diagram_source, code_source = _oop_sources(attempt)
    if snap is None:
        if language is None and not diagram_source and not code_source:
            return None
        payload: dict[str, object] = {"tool": "codigo", "source": code_source}
        if diagram_source:
            payload = {"tool": "diagrama", "source": diagram_source}
        if language is not None:
            payload["language"] = language
        if diagram_source:
            payload["diagram_source"] = diagram_source
        if code_source:
            payload["code_source"] = code_source
        return payload
    tool = "codigo"
    saved = _latest(attempt, "comprobar")
    if isinstance(saved, dict):
        answer = saved.get("answer")
        if isinstance(answer, dict):
            chosen = _chosen_tool(answer)
            if chosen is not None:
                tool = chosen
    draft = _latest(attempt, "borrador")
    if isinstance(draft, dict):
        answer = draft.get("answer")
        if isinstance(answer, dict):
            chosen = _chosen_tool(answer)
            if chosen is not None:
                tool = chosen
    source = snap.pseudocode or ""
    # Si el último borrador quedó en plantilla vacía pero hay código en la foto, úsalo.
    if _blank_pseudocode(source):
        tool = "bloques" if snap.blockly_json else tool
    payload: dict[str, object] = {
        "tool": tool,
        "source": source if not _blank_pseudocode(source) else "",
    }
    if tool == "bloques" or (not payload["source"] and snap.blockly_json):
        payload["blocks"] = snap.blockly_json
        if tool != "bloques" and not payload["source"]:
            payload["tool"] = "bloques"
    # Sin Probar exitoso: es borrador autoguardado; igual se muestra en la revisión.
    if not _build_passed(attempt):
        payload["draft"] = True
    if language is not None:
        payload["language"] = language
    if diagram_source:
        payload["diagram_source"] = diagram_source
        if tool != "codigo" or not payload["source"]:
            payload["tool"] = "diagrama"
            payload["source"] = diagram_source
    if code_source:
        payload["code_source"] = code_source
        if "diagrama" not in _oop_tools(attempt.challenge):
            payload["tool"] = "codigo"
            payload["source"] = code_source
    return payload


def save_build(user, attempt_id, data: dict[str, Any]) -> dict[str, object]:
    """Guarda el avance sin calificar ni gastar ejecuciones."""
    attempt = _open_attempt(user, attempt_id)
    if attempt.challenge.activity_type != Challenge.BUILD:
        raise DomainError("Este reto no se guarda así.")
    if _next(attempt) not in ("construir", "comprobar", "lenguaje", "explicar"):
        raise DomainError(
            "Todavía no puedes guardar el programa.", code="conflict", status_code=409
        )
    tool = _chosen_tool(data) or "codigo"
    source = data.get("source")
    raw = data.get("workspace")
    workspace = raw if isinstance(raw, dict) else {}
    if tool == "bloques":
        workspace = load_workspace(data)
        adapted = adapt_workspace(workspace)
        text = adapted.source
        tree = "" if adapted.program is None else dump(adapted.program)
        bindings = [
            {"block_id": item.block_id, "line": item.line, "column": item.column}
            for item in adapted.bindings
        ]
    else:
        if not isinstance(source, str):
            raise DomainError("Falta el código.")
        if len(source.encode("utf-8")) > 256 * 1024:
            raise DomainError("El código es demasiado grande.")
        if tool == "codigo" and _oop_code(attempt.challenge):
            asked = data.get("language")
            locked = _locked_language(attempt.challenge)
            language = locked or (asked if isinstance(asked, str) and asked in _LANGUAGES else "")
            WorkspaceSnapshot.objects.create(
                attempt=attempt,
                schema_version=1,
                blockly_json={},
                ast_dump="",
                pseudocode=source,
                bindings=[],
            )
            draft = {"tool": tool}
            if language:
                draft["language"] = language
            _remember(attempt, "borrador", draft)
            return _bundle(attempt)
        if tool == "diagrama" and _diagram_kind(attempt.challenge) in ("usecase", "class"):
            if _diagram_kind(attempt.challenge) == "class":
                diagram = parse_class(source)
                text = dump_class(diagram)
            else:
                diagram = parse_diagram(source)
                text = dump_diagram(diagram)
            workspace = {}
            tree = ""
            bindings = []
            WorkspaceSnapshot.objects.create(
                attempt=attempt,
                schema_version=1,
                blockly_json=workspace,
                ast_dump=tree,
                pseudocode=text,
                bindings=bindings,
            )
            _remember(attempt, "borrador", {"tool": tool})
            return _bundle(attempt)
        text = source
        tree = ""
        bindings = []
        # No pises un lienzo bueno con {} al autoguardar solo el texto.
        if not workspace:
            prior = _pick_build_snap(attempt)
            if prior is not None and isinstance(prior.blockly_json, dict) and prior.blockly_json:
                workspace = prior.blockly_json
                tree = prior.ast_dump or ""
                bindings = list(prior.bindings) if isinstance(prior.bindings, list) else []
        if workspace:
            adapted = adapt_workspace(workspace)
            tree = "" if adapted.program is None else dump(adapted.program)
            bindings = [
                {"block_id": item.block_id, "line": item.line, "column": item.column}
                for item in adapted.bindings
            ]
    WorkspaceSnapshot.objects.create(
        attempt=attempt,
        schema_version=1,
        blockly_json=workspace,
        ast_dump=tree,
        pseudocode=text,
        bindings=bindings,
    )
    _remember(attempt, "borrador", {"tool": tool})
    return _bundle(attempt)


def _history(user, challenge: Challenge, path: LearningPath) -> list[dict[str, object]]:
    rows = (
        ChallengeAttempt.objects.filter(
            user=user,
            challenge=challenge,
            status__in=[ChallengeAttempt.COMPLETED, ChallengeAttempt.ABANDONED],
        )
        .filter(_path_scope(path))
        .order_by("started_at")
    )
    history: list[dict[str, object]] = []
    for number, row in enumerate(rows, start=1):
        history.append(
            {
                "id": str(row.id),
                "number": number,
                "status": row.status,
                "score": row.score,
                "elapsed_seconds": row.elapsed_seconds,
                "finished_at": None if row.finished_at is None else row.finished_at.isoformat(),
                "summary": row.summary,
            }
        )
    return history


def _latest(attempt: ChallengeAttempt, stage: str) -> dict[str, Any] | None:
    found: dict[str, Any] | None = None
    best = -1
    for snap in attempt.snapshots.filter(schema_version=2):
        data = snap.blockly_json
        if not isinstance(data, dict) or data.get("stage") != stage:
            continue
        mark = data.get("mark")
        if isinstance(mark, int) and mark >= best:
            best = mark
            found = data
    return found


def _has(attempt: ChallengeAttempt, stage: str) -> bool:
    return _latest(attempt, stage) is not None


def _remember(attempt: ChallengeAttempt, stage: str, answer: object) -> None:
    WorkspaceSnapshot.objects.create(
        attempt=attempt,
        schema_version=2,
        blockly_json={"stage": stage, "answer": answer, "mark": time.time_ns()},
    )


def _next(attempt: ChallengeAttempt) -> str:
    challenge = attempt.challenge
    activity = challenge.activity_type
    if stage_required(challenge, "comprender") and not _has(attempt, "comprender"):
        return "comprender"
    if stage_required(challenge, "razonar") and not _razonar_correct(attempt):
        return "razonar"
    if activity == Challenge.BUILD:
        if stage_required(challenge, "construir"):
            check = _latest(attempt, "comprobar")
            if check is None:
                return "construir"
            answer = check.get("answer")
            if not isinstance(answer, dict) or answer.get("passed") is not True:
                return "comprobar"
        if stage_required(challenge, "lenguaje") and not _language_matches(attempt):
            return "lenguaje"
    elif activity == Challenge.PREDICT and stage_required(challenge, "construir"):
        check = _latest(attempt, "comprobar")
        if check is None:
            return "comprobar"
    return "explicar"


def _razonar_correct(attempt: ChallengeAttempt) -> bool:
    saved = _latest(attempt, "razonar")
    if saved is None:
        return False
    return _grade_answer(attempt.challenge, saved.get("answer"))


def _prediction_correct(attempt: ChallengeAttempt) -> bool:
    return attempt.predictions.filter(is_correct=True).exists()


def _grade_answer(challenge: Challenge, answer: object) -> bool:
    restrictions = _restrictions(challenge)
    if challenge.activity_type == Challenge.CLASSIFY:
        if not isinstance(answer, dict):
            return False
        choices = answer.get("choices")
        if not isinstance(choices, dict):
            return False
        items = restrictions.get("items")
        if not isinstance(items, list):
            return False
        expected = {
            item["id"]: item["category"]
            for item in items
            if isinstance(item, dict) and "id" in item and "category" in item
        }
        return {str(key): value for key, value in choices.items()} == expected
    if challenge.activity_type == Challenge.ORDER:
        if not isinstance(answer, dict):
            return False
        order = answer.get("order")
        if not isinstance(order, list):
            return False
        return [str(item) for item in order] == list(restrictions.get("solution") or [])
    text = ""
    if isinstance(answer, dict) and isinstance(answer.get("text"), str):
        text = answer["text"]
    elif isinstance(answer, str):
        text = answer
    accepted = restrictions.get("accepted")
    if not isinstance(accepted, list):
        return False
    token = _normalize(text)
    return token in {_normalize(str(item)) for item in accepted}


def _normalize(text: str) -> str:
    return "".join(text.strip().casefold().split())


def _store_prediction(attempt: ChallengeAttempt, text: str, correct: bool) -> None:
    restrictions = _restrictions(attempt.challenge)
    accepted = restrictions.get("accepted")
    expected = str(accepted[0]) if isinstance(accepted, list) and accepted else ""
    Prediction.objects.create(
        attempt=attempt,
        prompt_key="valor",
        expected=expected,
        answer=text.strip(),
        is_correct=correct,
    )


def _required(challenge: Challenge) -> list[str]:
    value = _restrictions(challenge).get("required_blocks")
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, str)]


def _block_types(node: object) -> set[str]:
    found: set[str] = set()
    if isinstance(node, dict):
        kind = node.get("type")
        if isinstance(kind, str) and kind.startswith("traza_"):
            found.add(kind)
        for value in node.values():
            found |= _block_types(value)
    elif isinstance(node, list):
        for item in node:
            found |= _block_types(item)
    return found


def _foreign_blocks(workspace: dict[str, Any], allowed: list[str]) -> bool:
    if not allowed:
        return False
    return not _block_types(workspace) <= set(allowed)


def _missing_blocks(workspace: dict[str, Any], required: list[str]) -> bool:
    present = _block_types(workspace)
    return any(block not in present for block in required)


def _named(concept: str, diagnostics) -> list[dict[str, object]]:
    named: list[dict[str, object]] = []
    for item in diagnostics:
        body = diagnostic_payload(item)
        if body["severity"] == "error":
            body["message"] = f"{concept}: {body['message']}"
        named.append(body)
    return named


def _grade_cases(program, source: str, challenge: Challenge, profile) -> list[dict[str, object]]:
    """Corre cada caso definido. Uno que coincide no absuelve a los demás."""
    rows: list[dict[str, object]] = []
    for case in challenge.test_cases.order_by("position"):
        result = _execute(program, source, list(case.inputs), profile)
        output = _case_output(result)
        ok = result.status == "completed" and result.output == case.expected_output
        rows.append({"name": case.name, "kind": case.kind, "passed": ok, "output": output})
    return rows


def _case_output(result) -> str:
    text = result.output
    if result.status != "error":
        return text
    errors = [item for item in result.diagnostics if item.severity == "error"]
    if not errors:
        return text
    message = errors[-1].message
    if not message or message in text:
        return text
    return f"{text}{message}\n"


def _every_case_passed(cases: list[dict[str, object]]) -> bool:
    return len(cases) > 0 and all(item.get("passed") is True for item in cases)


def _same_output(left: str, right: str) -> bool:
    """Compara salidas; el salto final de línea no debe tumbar un caso correcto."""
    if left == right:
        return True
    return left.rstrip("\n") == right.rstrip("\n")


def _accepts_language_output(output: str, expected: str, inputs: object) -> bool:
    """El intérprete repite cada Leer. Un lenguaje real no tiene que repetirlo."""
    if _same_output(output, expected):
        return True
    if not isinstance(inputs, list) or not inputs:
        return False
    pending = [f"{item}\n" for item in inputs if isinstance(item, str)]
    kept: list[str] = []
    for line in expected.splitlines(keepends=True):
        if pending and line == pending[0]:
            pending.pop(0)
            continue
        kept.append(line)
    return _same_output(output, "".join(kept))


def _language_matches(attempt: ChallengeAttempt) -> bool:
    cases = list(attempt.challenge.test_cases.order_by("position"))
    saved = _latest(attempt, "lenguaje")
    if not cases:
        if not isinstance(saved, dict):
            return False
        answer = saved.get("answer")
        source = answer.get("source") if isinstance(answer, dict) else None
        return isinstance(source, str) and source.strip() != ""
    if not isinstance(saved, dict):
        return False
    answer = saved.get("answer")
    if not isinstance(answer, dict):
        return False
    outputs = answer.get("outputs")
    if not isinstance(outputs, list) or len(outputs) != len(cases):
        return False
    return all(
        isinstance(outputs[index], str)
        and _accepts_language_output(outputs[index], case.expected_output, case.inputs)
        for index, case in enumerate(cases)
    )


def _language_draft_answer(attempt: ChallengeAttempt) -> dict[str, object] | None:
    """Código de lenguaje guardado sin calificar (abierto o ya cerrado)."""
    saved = _latest(attempt, "lenguaje_borrador")
    if not isinstance(saved, dict):
        return None
    answer = saved.get("answer")
    if not isinstance(answer, dict):
        return None
    language = answer.get("language")
    source = answer.get("source")
    if not isinstance(language, str) or language not in _LANGUAGES or not isinstance(source, str):
        return None
    return {"language": language, "source": source}


def _language_draft(attempt: ChallengeAttempt) -> dict[str, object] | None:
    """Borrador de lenguaje del intento abierto, para recuperar el editor al volver."""
    if attempt.status != ChallengeAttempt.OPEN:
        return None
    return _language_draft_answer(attempt)


def _looks_like_diagram(text: str) -> bool:
    stripped = text.strip()
    return stripped.startswith("{") and '"nodes"' in stripped


def _oop_sources(attempt: ChallengeAttempt) -> tuple[str, str]:
    if not is_usecase_subject(attempt.challenge.unit.path.subject):
        return "", ""
    diagram = ""
    code = ""
    rows = list(attempt.snapshots.filter(schema_version=1).order_by("-created_at", "-id"))
    for snap in rows:
        text = snap.pseudocode or ""
        if not text.strip():
            continue
        if not diagram and _looks_like_diagram(text):
            diagram = text
        elif not code and not _looks_like_diagram(text):
            code = text
        if diagram and code:
            break
    return diagram, code


def _saved_code_language(attempt: ChallengeAttempt) -> str:
    locked = _locked_language(attempt.challenge)
    if locked:
        return locked
    for stage in ("comprobar", "borrador"):
        saved = _latest(attempt, stage)
        answer = saved.get("answer") if isinstance(saved, dict) else None
        language = answer.get("language") if isinstance(answer, dict) else None
        if isinstance(language, str) and language in _LANGUAGES:
            return language
    return ""


def _oop_code_solution(attempt: ChallengeAttempt) -> dict[str, object] | None:
    if not _oop_code(attempt.challenge):
        return None
    language = _saved_code_language(attempt)
    _diagram, source = _oop_sources(attempt)
    if not source.strip():
        return None
    saved = _latest(attempt, "comprobar")
    answer = saved.get("answer") if isinstance(saved, dict) else None
    percent = 0
    passed = False
    if isinstance(answer, dict):
        raw = answer.get("percent")
        percent = raw if isinstance(raw, int) else 0
        passed = answer.get("code_passed") is True
    return {
        "language": language,
        "source": source,
        "percent": percent,
        "passed": passed,
        "draft": not passed,
    }


def _language_for_solution(attempt: ChallengeAttempt) -> dict[str, object] | None:
    """Lenguaje calificado o, si no hubo Probar, el último borrador autoguardado."""
    public = _language_public(attempt)
    if public is not None:
        return public
    draft = _language_draft_answer(attempt)
    if draft is None:
        return None
    return {
        "language": draft["language"],
        "source": draft["source"],
        "percent": 0,
        "passed": False,
        "draft": True,
        "cases": [],
    }


def _language_public(attempt: ChallengeAttempt) -> dict[str, object] | None:
    saved = _latest(attempt, "lenguaje")
    if not isinstance(saved, dict):
        return None
    answer = saved.get("answer")
    if not isinstance(answer, dict):
        return None
    language = answer.get("language")
    source = answer.get("source")
    percent = answer.get("percent")
    if not isinstance(language, str) or not isinstance(source, str):
        return None
    if not isinstance(percent, int):
        percent = 0
    outputs = answer.get("outputs")
    rows: list[dict[str, object]] = []
    if isinstance(outputs, list):
        for index, case in enumerate(attempt.challenge.test_cases.order_by("position")):
            output = (
                outputs[index] if index < len(outputs) and isinstance(outputs[index], str) else ""
            )
            rows.append(
                {
                    "name": case.name,
                    "kind": case.kind,
                    "passed": _accepts_language_output(output, case.expected_output, case.inputs),
                    "output": output,
                    "expected": case.expected_output,
                }
            )
    if rows:
        matched = sum(1 for row in rows if row["passed"] is True)
        percent = (100 * matched) // len(rows)
        passed = matched == len(rows)
    else:
        passed = answer.get("passed") is True
    return {
        "language": language,
        "source": source,
        "percent": percent,
        "passed": passed,
        "cases": rows,
    }


def _execute_language(language: str, source: str, cases) -> list[str]:
    import os

    external = os.environ.get("TRAZA_LANGUAGE_HOST", "").strip() == "0"
    run_source = None
    if not external:
        try:
            run_source = _language_runner()
        except ImportError:
            return ["Falta el runtime en esta máquina."] * len(cases)
    outputs: list[str] = []
    for case in cases:
        raw = case.inputs if isinstance(case.inputs, list) else []
        lines = [item for item in raw if isinstance(item, str)]
        stdin = "\n".join(lines) + ("\n" if lines else "")
        try:
            if external:
                from apps.languages.bridge import dispatch

                result = dispatch("run", {"language": language, "source": source, "stdin": stdin})
            else:
                assert run_source is not None
                result = run_source(language, source, stdin, download=True, isolated=True)
        except Exception as exc:
            message = getattr(exc, "message", None)
            outputs.append(
                message if isinstance(message, str) and message else "No se pudo ejecutar."
            )
            continue
        stdout = result.get("stdout") if isinstance(result.get("stdout"), str) else ""
        stderr = result.get("stderr") if isinstance(result.get("stderr"), str) else ""
        message = result.get("message") if isinstance(result.get("message"), str) else ""
        if result.get("status") == "ok":
            outputs.append(stdout)
        elif stdout.strip():
            # Si ya escribió (p. ej. ERROR META) y luego falló al leer, calificar con esa salida.
            outputs.append(stdout)
        else:
            outputs.append(stderr or message or "No se pudo ejecutar.")
    return outputs


def _language_runner():
    import os
    import sys
    from pathlib import Path

    root = Path(__file__).resolve().parents[3]
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    manifest = root / "deploy" / "runtimes" / "manifest.json"
    if manifest.is_file() and not os.environ.get("TRAZA_RUNTIME_MANIFEST", "").strip():
        os.environ["TRAZA_RUNTIME_MANIFEST"] = str(manifest)
    store = Path("/var/lib/traza")
    if not os.environ.get("TRAZA_RUNTIME_DIR", "").strip():
        try:
            store.mkdir(parents=True, exist_ok=True)
        except OSError:
            store = None
        if store is not None:
            os.environ["TRAZA_RUNTIME_DIR"] = str(store)
    from local_host.foreign_run import run_source

    return run_source


def _comprobar_already_passed(attempt: ChallengeAttempt) -> bool:
    """Misma regla que desbloquea Explicar: Comprobar quedó en passed."""
    saved = _latest(attempt, "comprobar")
    if not isinstance(saved, dict):
        return False
    answer = saved.get("answer")
    return isinstance(answer, dict) and answer.get("passed") is True


def _program_from_build_snap(snap: WorkspaceSnapshot, profile):
    """Arma el programa desde el lienzo o, si falta, desde el pseudocódigo guardado."""
    workspace = snap.blockly_json if isinstance(snap.blockly_json, dict) else {}
    if workspace:
        adapted = adapt_workspace(workspace)
        errors = [item for item in adapted.diagnostics if item.severity == "error"]
        if adapted.program is not None and not errors:
            return adapted.program, adapted.source
    text = snap.pseudocode or ""
    if not text.strip() or _blank_pseudocode(text):
        return None, ""
    compiled = compile_source(text, profile)
    errors = [item for item in compiled.diagnostics if item.severity == "error"]
    if compiled.program is None or errors:
        return None, text
    return compiled.program, text


def _build_matches_every_case(attempt: ChallengeAttempt) -> bool:
    """Al cerrar, respeta un Comprobar ya aprobado; si no, revalida con pseudo o lienzo.

    Antes solo miraba la última foto de bloques; un autoguardado con workspace vacío
    dejaba al alumno en Explicar pero bloqueaba Terminar.
    """
    if _comprobar_already_passed(attempt):
        return True
    snap = _pick_build_snap(attempt)
    if snap is None:
        return False
    workspace = snap.blockly_json if isinstance(snap.blockly_json, dict) else {}
    if workspace:
        if _foreign_blocks(workspace, list(attempt.challenge.allowed_blocks)):
            return False
        if _missing_blocks(workspace, _required(attempt.challenge)):
            return False
    profile, _config = profile_for_user(attempt.user)
    program, source = _program_from_build_snap(snap, profile)
    if program is None:
        return False
    if not attempt.challenge.test_cases.exists():
        return True
    return _every_case_passed(_grade_cases(program, source, attempt.challenge, profile))


def _execute(program, source: str, inputs: list[str], profile):
    limits = Limits.from_profile(profile)
    interpreter = Interpreter(
        program,
        source,
        profile,
        limits,
        Cancellation(),
        time.monotonic,
        random.Random(0),
    )
    return drive(interpreter.run(), inputs, (), interpreter.cells)


def _save_tree(
    attempt: ChallengeAttempt,
    workspace: dict[str, Any],
    adapted,
    *,
    pseudocode: str | None = None,
) -> None:
    """Guarda el lienzo. Si viene pseudocode (modo código), no lo reemplaza por el del adaptador."""
    text = adapted.source if pseudocode is None else pseudocode
    WorkspaceSnapshot.objects.create(
        attempt=attempt,
        schema_version=1,
        blockly_json=workspace,
        ast_dump="" if adapted.program is None else dump(adapted.program),
        pseudocode=text,
        bindings=[
            {"block_id": item.block_id, "line": item.line, "column": item.column}
            for item in adapted.bindings
        ],
    )


def _weights(attempt: ChallengeAttempt) -> dict[str, int]:
    entry = None
    if attempt.path_id:
        copies = list(
            PathEntry.objects.filter(
                path_id=attempt.path_id, challenge_id=attempt.challenge_id
            ).order_by("position")
        )
        open_copies = [item for item in copies if _span(item, timezone.now()) == "open"]
        entry = open_copies[-1] if open_copies else (copies[-1] if copies else None)
    return masked_weights(resolved_weights(attempt.challenge, entry), attempt.challenge)


def _language_weighted(attempt: ChallengeAttempt) -> bool:
    return (
        attempt.challenge.activity_type == Challenge.BUILD and attempt.challenge.test_cases.exists()
    )


def _correction_points(attempt: ChallengeAttempt, weight: int) -> int:
    if weight <= 0:
        return 0
    activity = attempt.challenge.activity_type
    if activity == Challenge.BUILD:
        saved = _latest(attempt, "comprobar")
        if not isinstance(saved, dict):
            return 0
        answer = saved.get("answer")
        if not isinstance(answer, dict):
            return 0
        cases = list(attempt.challenge.test_cases.order_by("position"))
        outputs = answer.get("outputs")
        if is_usecase_subject(attempt.challenge.unit.path.subject):
            if (
                "diagrama" in _oop_tools(attempt.challenge)
                and answer.get("diagram_passed") is not True
            ):
                if "codigo" not in _oop_tools(attempt.challenge):
                    return weight if answer.get("passed") is True else 0
                return 0
            if not cases:
                return weight if answer.get("passed") is True else 0
            percent = answer.get("percent")
            if isinstance(percent, int):
                return (weight * max(0, min(percent, 100))) // 100
            return weight if answer.get("passed") is True else 0
        if not cases:
            return weight if answer.get("passed") is True else 0
        if not isinstance(outputs, list):
            return 0
        matched = sum(
            1
            for index, case in enumerate(cases)
            if index < len(outputs)
            and isinstance(outputs[index], str)
            and outputs[index] == case.expected_output
        )
        return (weight * matched) // len(cases)
    if activity == Challenge.PREDICT:
        return weight if _has(attempt, "comprobar") else 0
    return weight if _razonar_correct(attempt) else 0


def _language_points(attempt: ChallengeAttempt, weight: int) -> int:
    if weight <= 0:
        return 0
    saved = _latest(attempt, "lenguaje")
    if not isinstance(saved, dict):
        return 0
    answer = saved.get("answer")
    if not isinstance(answer, dict):
        return 0
    percent = answer.get("percent")
    if not isinstance(percent, int):
        return 0
    return (weight * max(0, min(percent, 100))) // 100


def _score_parts(attempt: ChallengeAttempt, reflection: str) -> dict[str, int]:
    weights = _weights(attempt)
    levels = list(attempt.hint_usages.values_list("hint__level", flat=True))
    base = weights["autonomia"]
    if any(level >= 5 for level in levels):
        autonomy = 0
    else:
        autonomy = {0: base, 1: (base * 6) // 10, 2: (base * 3) // 10}.get(len(levels), 0)
    understood = _has(attempt, "comprender") or not stage_required(attempt.challenge, "comprender")
    designed = _razonar_correct(attempt) or not stage_required(attempt.challenge, "razonar")
    parts = {
        "comprension": weights["comprension"] if understood else 0,
        "diseno": weights["diseno"] if designed else 0,
        "correccion": _correction_points(attempt, weights["correccion"]),
        "explicacion": weights["explicacion"] if len(reflection) >= 12 else 0,
        "autonomia": autonomy if understood else 0,
    }
    language_weight = weights.get("lenguaje", 0)
    if language_weight:
        parts["lenguaje"] = _language_points(attempt, language_weight)
    return parts


def _record_progress(attempt: ChallengeAttempt, reflection: str | None = None) -> None:
    """Guarda la nota alcanzada. Si el alumno retoma, esta nota se vuelve a calcular."""
    text = reflection
    if text is None:
        try:
            text = attempt.reflection.body
        except Reflection.DoesNotExist:
            text = ""
    parts = _score_parts(attempt, text)
    attempt.score = sum(parts.values())
    attempt.summary = _summary(parts, attempt.score)
    attempt.save(update_fields=["score", "summary"])


def _summary(parts: dict[str, int], score: int) -> str:
    bits = [
        f"Comprensión {parts['comprension']}",
        f"diseño {parts['diseno']}",
        f"corrección {parts['correccion']}",
    ]
    if "lenguaje" in parts:
        bits.append(f"lenguaje {parts['lenguaje']}")
    bits.append(f"explicación {parts['explicacion']}")
    bits.append(f"autonomía {parts['autonomia']}")
    return f"Puntuación {score}. " + ", ".join(bits) + "."


def _mastery(user, attempt: ChallengeAttempt, score: int) -> None:
    concept = attempt.challenge.unit.concept
    level = min(5, attempt.challenge.difficulty)
    current = ConceptMastery.objects.filter(user=user, concept=concept).first()
    if current is not None and current.level >= level:
        current.evidence = {"attempt": str(attempt.id), "score": score}
        current.save(update_fields=["evidence", "updated_at"])
        return
    ConceptMastery.objects.update_or_create(
        user=user,
        concept=concept,
        defaults={"level": level, "evidence": {"attempt": str(attempt.id), "score": score}},
    )
