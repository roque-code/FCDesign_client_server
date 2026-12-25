"""Diagrama de clases: lectura, validación y comparación."""

from __future__ import annotations

import json
from typing import Any

from config.errors import DomainError

NODE_KINDS = frozenset({"class", "abstract", "interface", "enum", "note"})
EDGE_KINDS = frozenset(
    {
        "association",
        "directed",
        "aggregation",
        "composition",
        "generalization",
        "realization",
        "dependency",
        "note",
    }
)
VISIBILITIES = frozenset({"public", "private", "protected", "package"})
_UNDIRECTED = frozenset({"association", "aggregation", "composition"})
_MAX_NODES = 80
_MAX_EDGES = 160
_MAX_MEMBERS = 24
_MAX_PARAMS = 12


def parse_diagram(source: object) -> dict[str, Any]:
    if not isinstance(source, str) or not source.strip():
        raise DomainError("Falta el diagrama de clases.")
    try:
        data = json.loads(source)
    except json.JSONDecodeError as exc:
        raise DomainError("El diagrama de clases no es válido.") from exc
    return clean_diagram(data)


def clean_diagram(data: object) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise DomainError("El diagrama de clases no es válido.")
    raw_nodes = data.get("nodes")
    raw_edges = data.get("edges")
    if not isinstance(raw_nodes, list) or not isinstance(raw_edges, list):
        raise DomainError("El diagrama de clases no es válido.")
    if len(raw_nodes) > _MAX_NODES or len(raw_edges) > _MAX_EDGES:
        raise DomainError("El diagrama de clases es demasiado grande.")
    nodes: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw_nodes:
        if not isinstance(item, dict):
            raise DomainError("El diagrama de clases no es válido.")
        node_id = item.get("id")
        kind = item.get("kind")
        if not isinstance(node_id, str) or not node_id or node_id in seen:
            raise DomainError("El diagrama de clases no es válido.")
        if kind not in NODE_KINDS:
            raise DomainError("Hay una figura que no es de clases.")
        seen.add(node_id)
        nodes.append(
            {
                "id": node_id,
                "kind": kind,
                "name": _text(item.get("name"), 80),
                "stereotype": _text(item.get("stereotype"), 40),
                "x": _number(item.get("x")),
                "y": _number(item.get("y")),
                "attributes": _attributes(item.get("attributes")),
                "methods": _methods(item.get("methods")),
                "literals": _literals(item.get("literals")),
                "note": _text(item.get("note"), 240),
            }
        )
    edges: list[dict[str, Any]] = []
    edge_ids: set[str] = set()
    for item in raw_edges:
        if not isinstance(item, dict):
            raise DomainError("El diagrama de clases no es válido.")
        edge_id = item.get("id")
        kind = item.get("kind")
        source = item.get("source")
        target = item.get("target")
        if not isinstance(edge_id, str) or not edge_id or edge_id in edge_ids:
            raise DomainError("El diagrama de clases no es válido.")
        if kind not in EDGE_KINDS:
            raise DomainError("Hay una relación que no es de clases.")
        if source not in seen or target not in seen or source == target:
            raise DomainError("Hay una relación suelta en el diagrama.")
        edge_ids.add(edge_id)
        edges.append(
            {
                "id": edge_id,
                "kind": kind,
                "source": source,
                "target": target,
                "sourceMultiplicity": _text(item.get("sourceMultiplicity"), 12),
                "targetMultiplicity": _text(item.get("targetMultiplicity"), 12),
                "sourceRole": _text(item.get("sourceRole"), 40),
                "targetRole": _text(item.get("targetRole"), 40),
                "name": _text(item.get("name"), 40),
            }
        )
    return {"nodes": nodes, "edges": edges}


def diagram_issues(diagram: dict[str, Any]) -> list[str]:
    nodes = diagram["nodes"]
    edges = diagram["edges"]
    by_id = {node["id"]: node for node in nodes}
    issues: list[str] = []
    named = [node for node in nodes if node["kind"] != "note" and node["name"]]
    if not named:
        issues.append("El diagrama necesita al menos una clase, interfaz o enumeración con nombre.")
    for edge in edges:
        source = by_id[edge["source"]]
        target = by_id[edge["target"]]
        kind = edge["kind"]
        if kind == "note":
            if (source["kind"] == "note") == (target["kind"] == "note"):
                issues.append("La nota se une a una figura del diagrama.")
            continue
        if source["kind"] == "note" or target["kind"] == "note":
            issues.append("Esa relación une clases, interfaces o enumeraciones.")
            continue
        if kind == "generalization" and not _can_generalize(source, target):
            issues.append(
                "La generalización une una clase con su clase padre, o una interfaz con otra."
            )
        elif kind == "realization" and not _can_realize(source, target):
            issues.append("La realización va de una clase o enumeración a una interfaz.")
    return issues


def diagrams_match(student: dict[str, Any], expected: dict[str, Any]) -> bool:
    return _signature(student) == _signature(expected)


def dump_diagram(diagram: dict[str, Any]) -> str:
    return json.dumps(diagram, ensure_ascii=False, separators=(",", ":"))


def _signature(
    diagram: dict[str, Any],
) -> tuple[frozenset[tuple[object, ...]], frozenset[tuple[str, str, str, str, str]]]:
    figures: dict[str, tuple[object, ...]] = {}
    for node in diagram["nodes"]:
        if node["kind"] == "note":
            continue
        figures[node["id"]] = (
            node["kind"],
            _fold(node["name"]),
            _fold(node["stereotype"]),
            frozenset(_attribute_key(item) for item in node["attributes"] if item["name"]),
            frozenset(_method_key(item) for item in node["methods"] if item["name"]),
            frozenset(_fold(item) for item in node["literals"] if item.strip()),
        )
    links: set[tuple[str, str, str, str, str]] = set()
    for edge in diagram["edges"]:
        source = figures.get(edge["source"])
        target = figures.get(edge["target"])
        if source is None or target is None:
            continue
        left = f"{source[0]}:{source[1]}"
        right = f"{target[0]}:{target[1]}"
        source_mult = _fold(edge["sourceMultiplicity"])
        target_mult = _fold(edge["targetMultiplicity"])
        if edge["kind"] in _UNDIRECTED and left > right:
            left, right = right, left
            source_mult, target_mult = target_mult, source_mult
        links.add((edge["kind"], left, right, source_mult, target_mult))
    return frozenset(figures.values()), frozenset(links)


def _attribute_key(item: dict[str, Any]) -> tuple[object, ...]:
    return (
        item["visibility"],
        _fold(item["name"]),
        _fold(item["type"]),
        _fold(item["multiplicity"]),
        item["static"],
        item["readonly"],
        item["derived"],
    )


def _method_key(item: dict[str, Any]) -> tuple[object, ...]:
    params = tuple((_fold(param["name"]), _fold(param["type"])) for param in item["params"])
    return (
        item["visibility"],
        _fold(item["name"]),
        "" if item["ctor"] else _fold(item["returnType"]),
        params,
        item["static"],
        item["abstract"],
        item["ctor"],
    )


def _can_generalize(source: dict[str, Any], target: dict[str, Any]) -> bool:
    if source["kind"] == "interface" and target["kind"] == "interface":
        return True
    return source["kind"] in {"class", "abstract"} and target["kind"] in {"class", "abstract"}


def _can_realize(source: dict[str, Any], target: dict[str, Any]) -> bool:
    return source["kind"] in {"class", "abstract", "enum"} and target["kind"] == "interface"


def _attributes(value: object) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    rows: list[dict[str, Any]] = []
    for item in value[:_MAX_MEMBERS]:
        if not isinstance(item, dict):
            continue
        rows.append(
            {
                "id": _text(item.get("id"), 80) or f"a{len(rows) + 1}",
                "visibility": _visibility(item.get("visibility")),
                "name": _text(item.get("name"), 40),
                "type": _text(item.get("type"), 40),
                "multiplicity": _text(item.get("multiplicity"), 12),
                "defaultValue": _text(item.get("defaultValue"), 40),
                "static": item.get("static") is True,
                "readonly": item.get("readonly") is True,
                "derived": item.get("derived") is True,
            }
        )
    return rows


def _methods(value: object) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    rows: list[dict[str, Any]] = []
    for item in value[:_MAX_MEMBERS]:
        if not isinstance(item, dict):
            continue
        rows.append(
            {
                "id": _text(item.get("id"), 80) or f"m{len(rows) + 1}",
                "visibility": _visibility(item.get("visibility")),
                "name": _text(item.get("name"), 40),
                "returnType": _text(item.get("returnType"), 40),
                "params": _params(item.get("params")),
                "static": item.get("static") is True,
                "abstract": item.get("abstract") is True,
                "ctor": item.get("ctor") is True,
            }
        )
    return rows


def _params(value: object) -> list[dict[str, str]]:
    if not isinstance(value, list):
        return []
    rows: list[dict[str, str]] = []
    for item in value[:_MAX_PARAMS]:
        if not isinstance(item, dict):
            continue
        rows.append(
            {
                "id": _text(item.get("id"), 80) or f"p{len(rows) + 1}",
                "name": _text(item.get("name"), 40),
                "type": _text(item.get("type"), 40),
                "defaultValue": _text(item.get("defaultValue"), 40),
            }
        )
    return rows


def _literals(value: object) -> list[str]:
    if not isinstance(value, list):
        return []
    return [_text(item, 40) for item in value[:_MAX_MEMBERS] if isinstance(item, str)]


def _visibility(value: object) -> str:
    return value if isinstance(value, str) and value in VISIBILITIES else "private"


def _text(value: object, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip()[:limit]


def _fold(value: str) -> str:
    return " ".join(value.casefold().split())


def _number(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    return float(value)
