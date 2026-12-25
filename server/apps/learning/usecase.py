"""Diagrama de casos de uso: lectura, validación y comparación."""

from __future__ import annotations

import json
from typing import Any

from config.errors import DomainError

NODE_KINDS = frozenset({"actor", "usecase", "system", "note"})
EDGE_KINDS = frozenset({"association", "include", "extend", "generalization"})
_MAX_NODES = 80
_MAX_EDGES = 160


def parse_diagram(source: object) -> dict[str, Any]:
    if not isinstance(source, str) or not source.strip():
        raise DomainError("Falta el diagrama de casos de uso.")
    try:
        data = json.loads(source)
    except json.JSONDecodeError as exc:
        raise DomainError("El diagrama de casos de uso no es válido.") from exc
    return clean_diagram(data)


def clean_diagram(data: object) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise DomainError("El diagrama de casos de uso no es válido.")
    raw_nodes = data.get("nodes")
    raw_edges = data.get("edges")
    if not isinstance(raw_nodes, list) or not isinstance(raw_edges, list):
        raise DomainError("El diagrama de casos de uso no es válido.")
    if len(raw_nodes) > _MAX_NODES or len(raw_edges) > _MAX_EDGES:
        raise DomainError("El diagrama de casos de uso es demasiado grande.")
    nodes: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw_nodes:
        if not isinstance(item, dict):
            raise DomainError("El diagrama de casos de uso no es válido.")
        node_id = item.get("id")
        kind = item.get("kind")
        name = item.get("name")
        if not isinstance(node_id, str) or not node_id or node_id in seen:
            raise DomainError("El diagrama de casos de uso no es válido.")
        if kind not in NODE_KINDS:
            raise DomainError("Hay una figura que no es de casos de uso.")
        if not isinstance(name, str):
            name = ""
        seen.add(node_id)
        nodes.append(
            {
                "id": node_id,
                "kind": kind,
                "name": name.strip()[:80],
                "x": _number(item.get("x")),
                "y": _number(item.get("y")),
            }
        )
    edges: list[dict[str, Any]] = []
    edge_ids: set[str] = set()
    for item in raw_edges:
        if not isinstance(item, dict):
            raise DomainError("El diagrama de casos de uso no es válido.")
        edge_id = item.get("id")
        kind = item.get("kind")
        source = item.get("source")
        target = item.get("target")
        if not isinstance(edge_id, str) or not edge_id or edge_id in edge_ids:
            raise DomainError("El diagrama de casos de uso no es válido.")
        if kind not in EDGE_KINDS:
            raise DomainError("Hay una relación que no es de casos de uso.")
        if source not in seen or target not in seen or source == target:
            raise DomainError("Hay una relación suelta en el diagrama.")
        edge_ids.add(edge_id)
        edges.append({"id": edge_id, "kind": kind, "source": source, "target": target})
    return {"nodes": nodes, "edges": edges}


def diagram_issues(diagram: dict[str, Any]) -> list[str]:
    nodes = diagram["nodes"]
    edges = diagram["edges"]
    by_id = {node["id"]: node for node in nodes}
    issues: list[str] = []
    actors = [node for node in nodes if node["kind"] == "actor" and node["name"]]
    cases = [node for node in nodes if node["kind"] == "usecase" and node["name"]]
    if not actors:
        issues.append("El diagrama necesita al menos un actor con nombre.")
    if not cases:
        issues.append("El diagrama necesita al menos un caso de uso con nombre.")
    for edge in edges:
        source = by_id[edge["source"]]
        target = by_id[edge["target"]]
        kind = edge["kind"]
        if kind == "association" and {source["kind"], target["kind"]} != {"actor", "usecase"}:
            issues.append("La asociación une un actor con un caso de uso.")
        elif kind in ("include", "extend") and (
            source["kind"] != "usecase" or target["kind"] != "usecase"
        ):
            issues.append("Include y extend unen dos casos de uso.")
        elif kind == "generalization" and source["kind"] != target["kind"]:
            issues.append("La generalización une dos figuras del mismo tipo.")
        elif kind == "generalization" and source["kind"] not in ("actor", "usecase"):
            issues.append("La generalización une actores o casos de uso.")
    return issues


def diagrams_match(student: dict[str, Any], expected: dict[str, Any]) -> bool:
    return _signature(student) == _signature(expected)


def dump_diagram(diagram: dict[str, Any]) -> str:
    return json.dumps(diagram, ensure_ascii=False, separators=(",", ":"))


def _signature(
    diagram: dict[str, Any],
) -> tuple[frozenset[tuple[str, str]], frozenset[tuple[str, str, str]]]:
    names = {
        node["id"]: (node["kind"], _fold(node["name"]))
        for node in diagram["nodes"]
        if node["kind"] != "note"
    }
    figures = frozenset(names.values())
    links: set[tuple[str, str, str]] = set()
    for edge in diagram["edges"]:
        source = names.get(edge["source"])
        target = names.get(edge["target"])
        if source is None or target is None:
            continue
        left = f"{source[0]}:{source[1]}"
        right = f"{target[0]}:{target[1]}"
        if edge["kind"] == "association":
            pair = tuple(sorted((left, right)))
            links.add((edge["kind"], pair[0], pair[1]))
        else:
            links.add((edge["kind"], left, right))
    return figures, frozenset(links)


def _fold(value: str) -> str:
    return " ".join(value.casefold().split())


def _number(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    return float(value)
