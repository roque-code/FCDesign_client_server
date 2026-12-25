"""Ponderación de la nota. Suma 100. Vacío significa la rúbrica por defecto."""

from __future__ import annotations

from typing import Any

from config.errors import DomainError

WEIGHT_KEYS = (
    "comprension",
    "diseno",
    "correccion",
    "lenguaje",
    "explicacion",
    "autonomia",
)

STAGE_KEYS = (
    "comprender",
    "razonar",
    "construir",
    "lenguaje",
    "explicar",
)

STAGE_WEIGHTS = {
    "comprender": ("comprension",),
    "razonar": ("diseno",),
    "construir": ("correccion",),
    "lenguaje": ("lenguaje",),
    "explicar": ("explicacion",),
}

DEFAULT_WEIGHTS = {
    "comprension": 20,
    "diseno": 25,
    "correccion": 30,
    "lenguaje": 0,
    "explicacion": 15,
    "autonomia": 10,
}

LANGUAGE_WEIGHTS = {
    "comprension": 15,
    "diseno": 20,
    "correccion": 20,
    "lenguaje": 20,
    "explicacion": 15,
    "autonomia": 10,
}


def default_weights(*, language: bool) -> dict[str, int]:
    return dict(LANGUAGE_WEIGHTS if language else DEFAULT_WEIGHTS)


def default_stages(activity: str) -> dict[str, bool]:
    stages = {
        "comprender": True,
        "razonar": True,
        "construir": activity in {"build", "predict"},
        "lenguaje": activity == "build",
        "explicar": True,
    }
    return stages


def filled_weights(raw: object) -> dict[str, int] | None:
    if not isinstance(raw, dict) or not raw:
        return None
    values: dict[str, int] = {}
    for key in WEIGHT_KEYS:
        item = raw.get(key)
        if isinstance(item, bool) or not isinstance(item, int) or item < 0 or item > 100:
            return None
        values[key] = item
    if sum(values.values()) != 100:
        return None
    return values


def parse_stages(raw: object, *, activity: str) -> dict[str, bool]:
    stages = default_stages(activity)
    if raw is None or raw == "" or raw == {}:
        return stages
    if not isinstance(raw, dict):
        raise DomainError("Las etapas del reto no son válidas.")
    extra = set(raw) - set(STAGE_KEYS)
    if extra:
        raise DomainError("Hay una etapa que no existe.")
    for key in STAGE_KEYS:
        if key not in raw:
            continue
        value = raw[key]
        if not isinstance(value, bool):
            raise DomainError("Cada etapa se pide o no se pide.")
        stages[key] = value
    if activity != "build":
        stages["lenguaje"] = False
    if activity not in {"build", "predict"}:
        stages["construir"] = False
    if not any(stages.values()):
        raise DomainError("El reto tiene que pedir al menos una etapa.")
    return stages


def parse_weights(
    raw: object,
    *,
    allow_language: bool,
    stages: dict[str, bool] | None = None,
    activity: str | None = None,
) -> dict[str, int]:
    if raw is None or raw == "" or raw == {}:
        return {}
    if not isinstance(raw, dict):
        raise DomainError("Las ponderaciones no son válidas.")
    extra = set(raw) - set(WEIGHT_KEYS)
    if extra:
        raise DomainError("Hay una ponderación que no existe.")
    missing = [key for key in WEIGHT_KEYS if key not in raw]
    if missing:
        raise DomainError("Faltan ponderaciones de la calificación.")
    values: dict[str, int] = {}
    for key in WEIGHT_KEYS:
        item = raw[key]
        if isinstance(item, bool) or not isinstance(item, int) or item < 0 or item > 100:
            raise DomainError("Cada ponderación va de 0 a 100.")
        values[key] = item
    if not allow_language and values["lenguaje"] != 0:
        raise DomainError("Este reto no evalúa un lenguaje.")
    if stages is not None:
        kind = activity or ("build" if allow_language else "classify")
        _require_zero_for_skipped(values, stages, kind)
    if sum(values.values()) != 100:
        raise DomainError("Las ponderaciones tienen que sumar 100.")
    return values


def _require_zero_for_skipped(
    values: dict[str, int], stages: dict[str, bool], activity: str
) -> None:
    for stage, keys in STAGE_WEIGHTS.items():
        if stage == "construir" and activity not in {"build", "predict"}:
            continue
        if stages.get(stage, True):
            continue
        for key in keys:
            if values.get(key, 0) != 0:
                raise DomainError("Una etapa que no se pide no suma a la calificación.")
    if activity in {"classify", "order"} and not stages.get("razonar", True):
        if values.get("correccion", 0) != 0:
            raise DomainError("Una etapa que no se pide no suma a la calificación.")


def challenge_uses_language(challenge: Any) -> bool:
    if getattr(challenge, "activity_type", None) != "build":
        return False
    restrictions = getattr(challenge, "restrictions", None)
    if isinstance(restrictions, dict) and restrictions.get("language"):
        return False
    cases = getattr(challenge, "test_cases", None)
    if cases is None:
        return False
    cache = getattr(challenge, "_prefetched_objects_cache", None)
    if isinstance(cache, dict) and "test_cases" in cache:
        return len(list(cases.all())) > 0
    return cases.exists()


def resolved_stages(challenge: Any) -> dict[str, bool]:
    activity = getattr(challenge, "activity_type", "classify") or "classify"
    restrictions = getattr(challenge, "restrictions", None)
    raw = restrictions.get("stages") if isinstance(restrictions, dict) else None
    try:
        return parse_stages(raw, activity=activity)
    except DomainError:
        return default_stages(activity)


def stage_required(challenge: Any, stage: str) -> bool:
    stages = resolved_stages(challenge)
    if stage in {"construir", "comprobar"}:
        return bool(stages.get("construir", True))
    return bool(stages.get(stage, True))


def masked_weights(weights: dict[str, int], challenge: Any) -> dict[str, int]:
    stages = resolved_stages(challenge)
    activity = getattr(challenge, "activity_type", "classify") or "classify"
    values = dict(weights)
    for stage, keys in STAGE_WEIGHTS.items():
        if stage == "construir" and activity not in {"build", "predict"}:
            continue
        if stages.get(stage, True):
            continue
        for key in keys:
            values[key] = 0
    if activity in {"classify", "order"} and not stages.get("razonar", True):
        values["correccion"] = 0
    return values


def resolved_weights(challenge: Any, entry: Any = None) -> dict[str, int]:
    if entry is not None:
        stored = filled_weights(getattr(entry, "weights", None))
        if stored is not None:
            return stored
    stored = filled_weights(getattr(challenge, "weights", None))
    if stored is not None:
        return stored
    return default_weights(language=challenge_uses_language(challenge))
