"""Las rutas de sistema de objetos quedan publicadas para el alumno."""

import pytest
from rest_framework.test import APIClient

from apps.learning.bank_data import BANK_NAME
from apps.learning.models import Challenge, PathEntry
from apps.learning.objetos_bank import ROUTE_NAME, build_objetos_bank
from apps.learning.objetos_contest import (
    CONTEST_BANK_NAME,
    CONTEST_ROUTE_NAME,
    build_objetos_contest,
)
from apps.tests.helpers import register

pytestmark = pytest.mark.django_db


def test_el_banco_de_objetos_va_de_basico_a_avanzado():
    bank = build_objetos_bank()
    challenges = [item for unit in bank["units"] for item in unit["challenges"]]
    assert len(challenges) == 56
    assert {item["activity_type"] for item in challenges} == {"classify", "order", "build"}
    assert {item["difficulty"] for item in challenges} == {1, 2, 3, 4, 5}
    assert [unit["concept"] for unit in bank["units"]] == [
        "usecase",
        "oo_class",
        "oo_encapsulate",
        "oo_inherit",
        "oo_poly",
        "oo_except",
        "oo_files",
    ]
    for item in challenges:
        kinds = {hint["level"] for hint in item["hints"]}
        assert 5 in kinds
        assert any("Esta es la solución explicada" in hint["body"] for hint in item["hints"])
        if item["activity_type"] == "build":
            tools = item["restrictions"]["tools"]
            assert tools
            if "diagrama" in tools:
                assert item["restrictions"]["source"]
                assert item["restrictions"]["diagram"] in {"usecase", "class"}
            if "codigo" in tools:
                assert "language" not in item["restrictions"]
                assert item["cases"]


def test_el_concurso_de_objetos_trae_programas_con_casos():
    bank = build_objetos_contest()
    challenges = [item for unit in bank["units"] for item in unit["challenges"]]
    assert len(challenges) == 21
    assert {item["activity_type"] for item in challenges} == {"build"}
    for item in challenges:
        assert item["restrictions"]["tools"] == ["codigo"]
        assert "language" not in item["restrictions"]
        assert len(item["cases"]) == 3
        assert [case["kind"] for case in item["cases"]] == ["normal", "normal", "boundary"]
        assert item["cases"][0]["expected_output"].endswith("\n")


def test_el_alumno_de_objetos_ve_las_dos_rutas_de_sistema():
    stored = Challenge.objects.filter(
        unit__path__name=BANK_NAME, unit__path__subject="objetos", is_published=True
    )
    assert stored.count() == 56
    for challenge in stored:
        tools = challenge.restrictions.get("tools") or []
        if "codigo" in tools:
            assert not challenge.restrictions.get("language")
    route_ids = list(
        PathEntry.objects.filter(path__name=ROUTE_NAME, path__subject="objetos")
        .order_by("position")
        .values_list("challenge_id", flat=True)
    )
    ordered = list(stored.order_by("unit__position", "position").values_list("id", flat=True))
    assert route_ids == ordered

    contest = Challenge.objects.filter(
        unit__path__name=CONTEST_BANK_NAME, unit__path__subject="objetos", is_published=True
    )
    assert contest.count() == 21
    for challenge in contest:
        assert not challenge.restrictions.get("language")
    contest_ids = list(
        PathEntry.objects.filter(path__name=CONTEST_ROUTE_NAME, path__subject="objetos")
        .order_by("position")
        .values_list("challenge_id", flat=True)
    )
    assert contest_ids == list(
        contest.order_by("unit__position", "position").values_list("id", flat=True)
    )

    student = APIClient()
    register(student, email="objetos-rutas@ejemplo.test", display_name="Alumno Objetos")
    listed = student.get("/api/v1/learning/paths/?subject=objetos").json()["results"]
    names = [item["name"] for item in listed]
    assert names[:2] == [ROUTE_NAME, CONTEST_ROUTE_NAME] or set(names) >= {
        ROUTE_NAME,
        CONTEST_ROUTE_NAME,
    }
    basic = next(item for item in listed if item["name"] == ROUTE_NAME)
    practice = next(item for item in listed if item["name"] == CONTEST_ROUTE_NAME)
    assert len(basic["challenges"]) == 56
    assert len(practice["challenges"]) == 21
    assert basic["challenges"][0]["state"] == "available"
    assert basic["challenges"][1]["state"] == "locked"
    fundamentos = student.get("/api/v1/learning/paths/?subject=fundamentos").json()["results"]
    assert all(item["name"] != ROUTE_NAME or item["id"] != basic["id"] for item in fundamentos)
