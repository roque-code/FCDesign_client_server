"""Materias que tienen laboratorio: Fundamentos y Programación orientada a objetos."""

from __future__ import annotations

from apps.billing.services import ensure_subject
from config.errors import DomainError

FUNDAMENTOS = "fundamentos"
OBJETOS = "objetos"
LAB_SUBJECTS = (FUNDAMENTOS, OBJETOS)

OBJETOS_BANK_DESCRIPTION = (
    "Retos de Programación orientada a objetos, de casos de uso a archivos. "
    "El docente también puede agregar los suyos."
)


def clean_lab_subject(value: object, *, default: str = FUNDAMENTOS) -> str:
    if value in (None, ""):
        return default
    if not isinstance(value, str) or value not in LAB_SUBJECTS:
        raise DomainError("Esa materia no tiene laboratorio.")
    return value


def request_lab_subject(request, *, default: str = FUNDAMENTOS) -> str:
    raw = None
    if hasattr(request, "query_params"):
        raw = request.query_params.get("subject")
    if raw in (None, "") and hasattr(request, "data") and isinstance(request.data, dict):
        raw = request.data.get("subject")
    subject = clean_lab_subject(raw, default=default)
    user = getattr(request, "user", None)
    if user is not None and getattr(user, "is_authenticated", False):
        ensure_subject(user, subject)
    return subject


def is_usecase_subject(subject: str) -> bool:
    return subject == OBJETOS
