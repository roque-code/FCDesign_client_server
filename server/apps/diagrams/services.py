"""Diagramas de clases de Programación orientada a objetos."""

from __future__ import annotations

import json
import unicodedata

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.billing.services import ensure_subject
from apps.classroom.services import person_payload, require_teacher, teacher_has_student
from apps.diagrams.models import ClassDiagram
from config.errors import DomainError

NOT_FOUND = "not_found"
MAX_NODES = 200
MAX_EDGES = 400
MAX_DIAGRAM_BYTES = 512 * 1024
EMPTY_DIAGRAM = {"nodes": [], "edges": []}


def clean_name(value: object) -> str:
    if not isinstance(value, str):
        raise DomainError("El nombre no es válido.")
    name = value.strip()
    if not name:
        raise DomainError("El nombre no puede estar vacío.")
    if len(name) > 80:
        raise DomainError("El nombre admite hasta 80 caracteres.")
    if any(unicodedata.category(ch) == "Cc" for ch in name):
        raise DomainError("El nombre contiene caracteres de control.")
    return name


def clean_diagram(value: object) -> dict[str, object]:
    if value is None:
        return {"nodes": [], "edges": []}
    if not isinstance(value, dict):
        raise DomainError("El diagrama no es válido.")
    nodes = value.get("nodes", [])
    edges = value.get("edges", [])
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise DomainError("El diagrama no es válido.")
    if len(nodes) > MAX_NODES or len(edges) > MAX_EDGES:
        raise DomainError("El diagrama es demasiado grande.")
    payload = {"nodes": nodes, "edges": edges}
    raw = json.dumps(payload, ensure_ascii=False)
    if len(raw.encode("utf-8")) > MAX_DIAGRAM_BYTES:
        raise DomainError("El diagrama es demasiado grande.")
    return payload


def diagram_payload(item: ClassDiagram) -> dict[str, object]:
    diagram = item.diagram if isinstance(item.diagram, dict) else {}
    nodes = diagram.get("nodes") if isinstance(diagram.get("nodes"), list) else []
    edges = diagram.get("edges") if isinstance(diagram.get("edges"), list) else []
    return {
        "id": str(item.id),
        "name": item.name,
        "nodes": nodes,
        "edges": edges,
        "updated_at": item.updated_at.isoformat(),
    }


def _owned(user: User):
    ensure_subject(user, "objetos")
    return ClassDiagram.objects.filter(owner=user)


def list_diagrams(user: User) -> list[dict[str, object]]:
    return [diagram_payload(item) for item in _owned(user).order_by("name")]


def create_diagram(user: User, data: dict) -> ClassDiagram:
    ensure_subject(user, "objetos")
    if ClassDiagram.objects.filter(owner=user).count() >= settings.MAX_PROJECTS_PER_USER:
        raise DomainError("Llegaste al máximo de proyectos.")
    item = ClassDiagram(
        owner=user,
        name=clean_name(data.get("name")),
        diagram=clean_diagram(data.get("diagram", data if "nodes" in data or "edges" in data else None)),
    )
    try:
        with transaction.atomic():
            item.save()
    except IntegrityError as exc:
        raise DomainError("Ya tienes un proyecto con ese nombre.") from exc
    return item


def get_diagram(user: User, diagram_id) -> ClassDiagram:
    try:
        return _owned(user).get(pk=diagram_id)
    except (ClassDiagram.DoesNotExist, ValueError) as exc:
        raise DomainError("No se encontró el proyecto.", code=NOT_FOUND, status_code=404) from exc


def update_diagram(item: ClassDiagram, data: dict) -> ClassDiagram:
    if "name" in data:
        item.name = clean_name(data.get("name"))
    if "diagram" in data or "nodes" in data or "edges" in data:
        current = item.diagram if isinstance(item.diagram, dict) else dict(EMPTY_DIAGRAM)
        incoming = data.get("diagram") if "diagram" in data else data
        if not isinstance(incoming, dict):
            raise DomainError("El diagrama no es válido.")
        merged = {
            "nodes": incoming.get("nodes", current.get("nodes", [])),
            "edges": incoming.get("edges", current.get("edges", [])),
        }
        item.diagram = clean_diagram(merged)
    try:
        with transaction.atomic():
            item.save()
    except IntegrityError as exc:
        raise DomainError("Ya tienes un proyecto con ese nombre.") from exc
    return item


def delete_diagram(item: ClassDiagram) -> None:
    item.deleted_at = timezone.now()
    item.save(update_fields=["deleted_at", "updated_at"])


def student_diagrams(teacher: User, user_id: int) -> dict[str, object]:
    require_teacher(teacher)
    ensure_subject(teacher, "objetos")
    if not teacher_has_student(teacher, user_id):
        raise DomainError("No se encontró al alumno.", code=NOT_FOUND, status_code=404)
    student = User.objects.select_related("profile").get(pk=user_id)
    diagrams = [
        diagram_payload(item)
        for item in ClassDiagram.objects.filter(owner=student).order_by("name")
    ]
    return {"student": person_payload(student), "diagrams": diagrams}
