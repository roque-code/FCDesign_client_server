"""El laboratorio separa Fundamentos y Programación orientada a objetos."""

import json

import pytest
from rest_framework.test import APIClient

from apps.learning.bank_data import BANK_NAME
from apps.learning.classdiagram import diagrams_match as class_match
from apps.learning.classdiagram import parse_diagram as parse_class
from apps.learning.models import Challenge, LearningPath
from apps.learning.usecase import diagrams_match, parse_diagram
from apps.tests.helpers import register

pytestmark = pytest.mark.django_db

SOLUTION = {
    "nodes": [
        {"id": "a1", "kind": "actor", "name": "Cliente", "x": 20, "y": 40},
        {"id": "u1", "kind": "usecase", "name": "Pedir cita", "x": 180, "y": 40},
    ],
    "edges": [{"id": "e1", "kind": "association", "source": "a1", "target": "u1"}],
}

CLASS_SOLUTION = {
    "nodes": [
        {
            "id": "c1",
            "kind": "class",
            "name": "Cita",
            "stereotype": "",
            "x": 40,
            "y": 40,
            "attributes": [
                {
                    "id": "a1",
                    "visibility": "private",
                    "name": "fecha",
                    "type": "Cadena",
                    "multiplicity": "",
                    "defaultValue": "",
                    "static": False,
                    "readonly": False,
                    "derived": False,
                }
            ],
            "methods": [
                {
                    "id": "m1",
                    "visibility": "public",
                    "name": "pedir",
                    "returnType": "Vacio",
                    "params": [],
                    "static": False,
                    "abstract": False,
                    "ctor": False,
                }
            ],
            "literals": [],
            "note": "",
        }
    ],
    "edges": [],
}


def _teacher(email: str) -> APIClient:
    client = APIClient()
    register(client, email=email, display_name="Profe Lab", role="teacher")
    return client


def test_el_banco_de_fundamentos_no_trae_retos_de_objetos():
    teacher = _teacher("banco-materias@ejemplo.test")
    fundamentos = teacher.get("/api/v1/learning/bank/")
    objetos = teacher.get("/api/v1/learning/bank/?subject=objetos")
    assert fundamentos.status_code == 200, fundamentos.content
    assert objetos.status_code == 200, objetos.content
    fund_titles = {
        item["title"] for unit in fundamentos.json()["units"] for item in unit["challenges"]
    }
    obj_titles = {item["title"] for unit in objetos.json()["units"] for item in unit["challenges"]}
    assert "Nombre, tipo y valor" in fund_titles
    assert "Nombre, tipo y valor" not in obj_titles
    assert objetos.json()["contest"] is None
    assert LearningPath.objects.filter(name=BANK_NAME, subject="objetos", is_bank=True).exists()


def test_el_docente_crea_un_reto_de_casos_de_uso_solo_en_objetos():
    teacher = _teacher("reto-objetos@ejemplo.test")
    created = teacher.post(
        "/api/v1/learning/authored/challenges/?subject=objetos",
        {
            "title": "Cita del consultorio",
            "prompt": "Dibuja el caso de uso para pedir una cita.",
            "activity_type": "build",
            "concept": "usecase",
            "difficulty": 1,
            "points": 10,
            "question": "¿Quién pide la cita?",
            "accepted": ["El cliente"],
            "tools": ["diagrama"],
            "source": json.dumps(SOLUTION),
            "hints": ["El actor se dibuja fuera del sistema."],
            "cases": [],
        },
        format="json",
    )
    assert created.status_code == 201, created.content
    body = created.json()
    assert body["tools"] == ["diagrama"]
    assert "Pedir cita" in body["source"]

    objetos = teacher.get("/api/v1/learning/bank/?subject=objetos").json()
    fundamentos = teacher.get("/api/v1/learning/bank/?subject=fundamentos").json()
    obj_titles = {item["title"] for unit in objetos["units"] for item in unit["challenges"]}
    fund_titles = {item["title"] for unit in fundamentos["units"] for item in unit["challenges"]}
    assert "Cita del consultorio" in obj_titles
    assert "Cita del consultorio" not in fund_titles

    path = teacher.post(
        "/api/v1/learning/authored/?subject=objetos",
        {"name": "Ruta de casos de uso", "description": "", "subject": "objetos"},
        format="json",
    )
    assert path.status_code == 201, path.content
    listed = teacher.get("/api/v1/learning/authored/?subject=fundamentos").json()["results"]
    assert all(item["name"] != "Ruta de casos de uso" for item in listed)
    owned = teacher.get("/api/v1/learning/authored/?subject=objetos").json()["results"]
    assert any(item["name"] == "Ruta de casos de uso" for item in owned)


def test_el_diagrama_de_casos_de_uso_se_compara_por_nombres_y_relaciones():
    expected = parse_diagram(json.dumps(SOLUTION))
    same = parse_diagram(
        json.dumps(
            {
                "nodes": [
                    {"id": "x", "kind": "usecase", "name": "pedir cita", "x": 0, "y": 0},
                    {"id": "y", "kind": "actor", "name": "Cliente", "x": 10, "y": 10},
                ],
                "edges": [{"id": "z", "kind": "association", "source": "y", "target": "x"}],
            }
        )
    )
    other = parse_diagram(
        json.dumps(
            {
                "nodes": [
                    {"id": "a1", "kind": "actor", "name": "Cliente", "x": 20, "y": 40},
                    {"id": "u1", "kind": "usecase", "name": "Cancelar cita", "x": 180, "y": 40},
                ],
                "edges": [{"id": "e1", "kind": "association", "source": "a1", "target": "u1"}],
            }
        )
    )
    assert diagrams_match(same, expected)
    assert not diagrams_match(other, expected)
    assert Challenge.objects.filter(unit__path__subject="fundamentos").exists()


def test_el_alumno_comprueba_el_diagrama_de_casos_de_uso():
    teacher = _teacher("casos-profe@ejemplo.test")
    student = APIClient()
    created_student = register(
        student, email="casos-alumno@ejemplo.test", display_name="Alumno Casos"
    )
    created = teacher.post(
        "/api/v1/learning/authored/challenges/?subject=objetos",
        {
            "title": "Cita del consultorio",
            "prompt": "Dibuja el caso de uso para pedir una cita.",
            "activity_type": "build",
            "concept": "usecase",
            "difficulty": 1,
            "points": 10,
            "question": "¿Quién pide la cita?",
            "accepted": ["El cliente"],
            "tools": ["diagrama"],
            "source": json.dumps(SOLUTION),
            "hints": ["El actor se dibuja fuera del sistema."],
            "cases": [],
        },
        format="json",
    )
    assert created.status_code == 201, created.content
    challenge_id = created.json()["id"]
    path = teacher.post(
        "/api/v1/learning/authored/?subject=objetos",
        {"name": "Ruta de casos de uso", "description": "", "subject": "objetos"},
        format="json",
    )
    assert path.status_code == 201, path.content
    path_id = path.json()["id"]
    placed = teacher.put(
        f"/api/v1/learning/authored/{path_id}/challenges/",
        {"challenge_ids": [challenge_id]},
        format="json",
    )
    assert placed.status_code == 200, placed.content
    group = teacher.post(
        "/api/v1/communities/",
        {"name": "Grupo casos", "subject": "objetos"},
        format="json",
    )
    assert group.status_code == 201, group.content
    assert (
        teacher.post(
            f"/api/v1/communities/{group.json()['id']}/members/",
            {"user_id": created_student.json()["id"]},
            format="json",
        ).status_code
        == 201
    )
    assigned = teacher.put(
        f"/api/v1/learning/authored/{path_id}/assignments/",
        {"student_ids": [created_student.json()["id"]], "community_ids": []},
        format="json",
    )
    assert assigned.status_code == 200, assigned.content
    listed = student.get("/api/v1/learning/paths/?subject=objetos").json()["results"]
    assert any(item["id"] == path_id for item in listed)
    fundamentos = student.get("/api/v1/learning/paths/?subject=fundamentos").json()["results"]
    assert all(item["id"] != path_id for item in fundamentos)
    opened = student.post(
        f"/api/v1/learning/challenges/{challenge_id}/attempts/",
        {"path_id": path_id},
        format="json",
    )
    assert opened.status_code == 200, opened.content
    assert opened.json()["challenge"]["task"]["diagram"] == "usecase"
    attempt_id = opened.json()["attempt"]["id"]
    stages = opened.json()["challenge"]["task"]["stages"]
    if stages.get("comprender"):
        assert (
            student.post(
                f"/api/v1/learning/attempts/{attempt_id}/stage/",
                {"stage": "comprender", "answer": {"ack": True}},
                format="json",
            ).status_code
            == 200
        )
    if stages.get("razonar"):
        assert (
            student.post(
                f"/api/v1/learning/attempts/{attempt_id}/stage/",
                {"stage": "razonar", "answer": {"text": "El cliente"}},
                format="json",
            ).status_code
            == 200
        )
    checked = student.post(
        f"/api/v1/learning/attempts/{attempt_id}/check/",
        {"tool": "diagrama", "source": json.dumps(SOLUTION)},
        format="json",
    )
    assert checked.status_code == 200, checked.content
    assert checked.json()["passed"] is True


def test_el_docente_elige_diagrama_de_clases_en_el_reto():
    teacher = _teacher("clases-profe@ejemplo.test")
    created = teacher.post(
        "/api/v1/learning/authored/challenges/?subject=objetos",
        {
            "title": "Clase de la cita",
            "prompt": "Dibuja la clase Cita.",
            "activity_type": "build",
            "concept": "oo_class",
            "difficulty": 1,
            "points": 10,
            "question": "¿Qué clase guarda la cita?",
            "accepted": ["Cita"],
            "tools": ["diagrama"],
            "diagram": "class",
            "source": json.dumps(CLASS_SOLUTION),
            "hints": [],
            "cases": [],
        },
        format="json",
    )
    assert created.status_code == 201, created.content
    body = created.json()
    assert body["diagram"] == "class"
    assert "Cita" in body["source"]
    expected = parse_class(json.dumps(CLASS_SOLUTION))
    same = parse_class(
        json.dumps(
            {
                "nodes": [
                    {
                        **CLASS_SOLUTION["nodes"][0],
                        "id": "otra",
                        "name": "cita",
                        "attributes": [
                            {
                                **CLASS_SOLUTION["nodes"][0]["attributes"][0],
                                "id": "x",
                                "name": "Fecha",
                            }
                        ],
                        "methods": [
                            {**CLASS_SOLUTION["nodes"][0]["methods"][0], "id": "y", "name": "Pedir"}
                        ],
                    }
                ],
                "edges": [],
            }
        )
    )
    other = parse_class(
        json.dumps(
            {
                "nodes": [{**CLASS_SOLUTION["nodes"][0], "name": "Paciente"}],
                "edges": [],
            }
        )
    )
    assert class_match(same, expected)
    assert not class_match(other, expected)

    student = APIClient()
    created_student = register(
        student, email="clases-alumno@ejemplo.test", display_name="Alumno Clases"
    )
    path = teacher.post(
        "/api/v1/learning/authored/?subject=objetos",
        {"name": "Ruta de clases", "description": "", "subject": "objetos"},
        format="json",
    )
    assert path.status_code == 201, path.content
    path_id = path.json()["id"]
    placed = teacher.put(
        f"/api/v1/learning/authored/{path_id}/challenges/",
        {"challenge_ids": [body["id"]]},
        format="json",
    )
    assert placed.status_code == 200, placed.content
    group = teacher.post(
        "/api/v1/communities/",
        {"name": "Grupo clases", "subject": "objetos"},
        format="json",
    )
    assert group.status_code == 201, group.content
    assert (
        teacher.post(
            f"/api/v1/communities/{group.json()['id']}/members/",
            {"user_id": created_student.json()["id"]},
            format="json",
        ).status_code
        == 201
    )
    assigned = teacher.put(
        f"/api/v1/learning/authored/{path_id}/assignments/",
        {"student_ids": [created_student.json()["id"]], "community_ids": []},
        format="json",
    )
    assert assigned.status_code == 200, assigned.content
    opened = student.post(
        f"/api/v1/learning/challenges/{body['id']}/attempts/",
        {"path_id": path_id},
        format="json",
    )
    assert opened.status_code == 200, opened.content
    assert opened.json()["challenge"]["task"]["diagram"] == "class"
    attempt_id = opened.json()["attempt"]["id"]
    stages = opened.json()["challenge"]["task"]["stages"]
    if stages.get("comprender"):
        assert (
            student.post(
                f"/api/v1/learning/attempts/{attempt_id}/stage/",
                {"stage": "comprender", "answer": {"ack": True}},
                format="json",
            ).status_code
            == 200
        )
    if stages.get("razonar"):
        assert (
            student.post(
                f"/api/v1/learning/attempts/{attempt_id}/stage/",
                {"stage": "razonar", "answer": {"text": "Cita"}},
                format="json",
            ).status_code
            == 200
        )
    checked = student.post(
        f"/api/v1/learning/attempts/{attempt_id}/check/",
        {"tool": "diagrama", "source": json.dumps(CLASS_SOLUTION)},
        format="json",
    )
    assert checked.status_code == 200, checked.content
    assert checked.json()["passed"] is True
