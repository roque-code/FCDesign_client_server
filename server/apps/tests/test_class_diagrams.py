"""Los diagramas de clases se guardan en la cuenta y el docente abre los de su alumno."""

from rest_framework.test import APIClient

from apps.diagrams.models import ClassDiagram
from apps.tests.helpers import refresh_csrf, register

DIAGRAM = {
    "nodes": [
        {
            "id": "vehiculo",
            "kind": "abstract",
            "name": "Vehiculo",
            "stereotype": "",
            "x": 40,
            "y": 40,
            "attributes": [],
            "methods": [],
            "literals": [],
            "note": "",
        }
    ],
    "edges": [],
}


def _session(email, **extra):
    client = APIClient(enforce_csrf_checks=True)
    refresh_csrf(client)
    created = register(client, email=email, **extra)
    assert created.status_code == 201
    return client, created.json()


def test_el_alumno_guarda_abre_y_borra_un_diagrama(client):
    register(client, email="uml-api@ejemplo.test", display_name="UML", role="student")
    created = client.post(
        "/api/v1/class-diagrams/",
        {"name": "Taller", "diagram": DIAGRAM},
        format="json",
    )
    assert created.status_code == 201
    diagram_id = created.json()["id"]
    assert created.json()["nodes"][0]["name"] == "Vehiculo"

    listed = client.get("/api/v1/class-diagrams/")
    assert listed.status_code == 200
    assert [item["name"] for item in listed.json()["results"]] == ["Taller"]

    renamed = client.patch(
        f"/api/v1/class-diagrams/{diagram_id}/",
        {"name": "Taller 2", "nodes": [], "edges": []},
        format="json",
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Taller 2"
    assert renamed.json()["nodes"] == []

    again = client.post("/api/v1/class-diagrams/", {"name": "Taller 2"}, format="json")
    assert again.status_code == 400

    gone = client.delete(f"/api/v1/class-diagrams/{diagram_id}/")
    assert gone.status_code == 204
    assert client.get("/api/v1/class-diagrams/").json()["results"] == []
    assert ClassDiagram.all_objects.filter(id=diagram_id, deleted_at__isnull=False).exists()


def test_el_docente_abre_el_diagrama_del_alumno_sin_cambiarlo(client):
    register(client, email="profe-uml@ejemplo.test", display_name="Profe", role="teacher")
    student, student_payload = _session(
        "alumno-uml@ejemplo.test", display_name="Ana", role="student"
    )
    outsider, _ = _session("ajeno-uml@ejemplo.test", display_name="Ajeno", role="teacher")
    student_id = student_payload["id"]

    created = student.post(
        "/api/v1/class-diagrams/",
        {"name": "Figuras", "diagram": DIAGRAM},
        format="json",
    )
    assert created.status_code == 201
    diagram_id = created.json()["id"]

    assert student.get("/api/v1/classroom/students/1/class-diagrams/").status_code == 403
    assert outsider.get(f"/api/v1/classroom/students/{student_id}/class-diagrams/").status_code == 404

    community_id = client.post(
        "/api/v1/communities/",
        {"name": "Grupo OO", "subject": "objetos"},
        format="json",
    ).json()["id"]
    added = client.post(
        f"/api/v1/communities/{community_id}/members/",
        {"user_id": student_id},
        format="json",
    )
    assert added.status_code == 201

    work = client.get(f"/api/v1/classroom/students/{student_id}/class-diagrams/")
    assert work.status_code == 200
    assert work.json()["student"]["display_name"] == "Ana"
    assert work.json()["diagrams"][0]["name"] == "Figuras"
    assert work.json()["diagrams"][0]["nodes"][0]["name"] == "Vehiculo"

    blocked = client.patch(
        f"/api/v1/class-diagrams/{diagram_id}/",
        {"name": "Ajeno"},
        format="json",
    )
    assert blocked.status_code == 404
    stored = ClassDiagram.objects.get(id=diagram_id)
    assert stored.name == "Figuras"
    assert stored.diagram["nodes"][0]["name"] == "Vehiculo"


def test_el_diagrama_rechaza_un_cuerpo_invalido(client):
    register(client, email="uml-malo@ejemplo.test", display_name="UML", role="student")
    bad = client.post(
        "/api/v1/class-diagrams/",
        {"name": "Roto", "diagram": {"nodes": "no", "edges": []}},
        format="json",
    )
    assert bad.status_code == 400
    empty = client.post("/api/v1/class-diagrams/", {"name": "  "}, format="json")
    assert empty.status_code == 400
