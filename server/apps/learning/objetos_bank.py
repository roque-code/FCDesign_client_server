"""Banco compartido de Programación orientada a objetos, de básico a avanzado.

El docente los ve en el catálogo. La ruta De básico a avanzado los publica
para cualquier alumno que entre a la materia.
"""

from __future__ import annotations

from typing import Any

from apps.learning.bank_data import _POINTS, BANK_NAME
from apps.learning.classdiagram import clean_diagram as clean_class
from apps.learning.classdiagram import diagram_issues as class_issues
from apps.learning.classdiagram import dump_diagram as dump_class
from apps.learning.usecase import clean_diagram, diagram_issues, dump_diagram

BANK_DESCRIPTION = (
    "Retos de Programación orientada a objetos, de casos de uso a archivos. "
    "El docente también puede agregar los suyos."
)
ROUTE_NAME = "De básico a avanzado"
ROUTE_DESCRIPTION = (
    "Los retos del banco de objetos, de casos de uso a flujos y archivos, "
    "ordenados de básico a avanzado."
)
_SOLUTION = "Esta es la solución explicada"
_SECOND = {
    "classify": "Compara cada frase con el nombre de la categoría.",
    "order": "Lo que se usa tiene que existir antes. Empieza por el primer paso.",
    "build": "Los nombres del diagrama o la salida del programa tienen que coincidir.",
}
_STAGES_OPEN = {
    "comprender": True,
    "razonar": True,
    "construir": False,
    "lenguaje": False,
    "explicar": True,
}
_STAGES_BUILD = {
    "comprender": True,
    "razonar": True,
    "construir": True,
    "lenguaje": False,
    "explicar": True,
}


def build_objetos_bank() -> dict[str, Any]:
    """Arma las 7 unidades. Falla si un diagrama de solución no es válido."""
    units = []
    for position, (concept, title, specs) in enumerate(_UNITS, start=1):
        challenges = [
            _materialize(spec, index, len(specs)) for index, spec in enumerate(specs, start=1)
        ]
        units.append(
            {
                "title": title,
                "concept": concept,
                "position": position,
                "challenges": challenges,
            }
        )
    titles = [item["title"] for unit in units for item in unit["challenges"]]
    if len(titles) != 56:
        raise ValueError(f"El banco de objetos tiene {len(titles)} retos, no 56.")
    if len(titles) != len(set(titles)):
        raise ValueError("Hay títulos repetidos en el banco de objetos.")
    return {"name": BANK_NAME, "description": BANK_DESCRIPTION, "units": units}


def usecase(
    actors: list[str],
    cases: list[str],
    links: list[tuple[str, str, str]],
    system: str = "",
) -> str:
    nodes: list[dict[str, Any]] = []
    ids: dict[str, str] = {}
    for index, name in enumerate(actors, start=1):
        node_id = f"a{index}"
        ids[name] = node_id
        nodes.append({"id": node_id, "kind": "actor", "name": name, "x": 20, "y": 40 * index})
    for index, name in enumerate(cases, start=1):
        node_id = f"u{index}"
        ids[name] = node_id
        nodes.append({"id": node_id, "kind": "usecase", "name": name, "x": 220, "y": 40 * index})
    if system:
        nodes.append({"id": "s1", "kind": "system", "name": system, "x": 200, "y": 10})
    edges = []
    for index, (kind, source, target) in enumerate(links, start=1):
        edges.append(
            {"id": f"e{index}", "kind": kind, "source": ids[source], "target": ids[target]}
        )
    diagram = clean_diagram({"nodes": nodes, "edges": edges})
    issues = diagram_issues(diagram)
    if issues:
        raise ValueError(issues[0])
    return dump_diagram(diagram)


def klass(
    name: str,
    attrs: list[tuple[str, str, str]] | None = None,
    methods: list[tuple[str, str, str, list[tuple[str, str]]]] | None = None,
    *,
    kind: str = "class",
    literals: list[str] | None = None,
    x: int = 40,
    y: int = 40,
) -> dict[str, Any]:
    return {
        "id": name,
        "kind": kind,
        "name": name,
        "stereotype": "",
        "x": x,
        "y": y,
        "attributes": [
            {
                "id": f"{name}-a{index}",
                "visibility": visibility,
                "name": attr,
                "type": typ,
                "multiplicity": "",
                "defaultValue": "",
                "static": False,
                "readonly": False,
                "derived": False,
            }
            for index, (visibility, attr, typ) in enumerate(attrs or [], start=1)
        ],
        "methods": [
            {
                "id": f"{name}-m{index}",
                "visibility": visibility,
                "name": method,
                "returnType": "" if method == name else returns,
                "params": [
                    {
                        "id": f"{name}-m{index}-p{p}",
                        "name": pname,
                        "type": ptype,
                        "defaultValue": "",
                    }
                    for p, (pname, ptype) in enumerate(params, start=1)
                ],
                "static": False,
                "abstract": kind == "abstract" and method != name,
                "ctor": method == name,
            }
            for index, (visibility, method, returns, params) in enumerate(methods or [], start=1)
        ],
        "literals": list(literals or []),
        "note": "",
    }


def classes(
    nodes: list[dict[str, Any]],
    edges: list[tuple[str, str, str]] | None = None,
) -> str:
    placed = []
    for index, node in enumerate(nodes):
        item = dict(node)
        item["id"] = f"c{index + 1}"
        item["x"] = 40 + (index % 3) * 220
        item["y"] = 40 + (index // 3) * 180
        placed.append(item)
    ids = {node["name"]: node["id"] for node in placed}
    links = []
    for index, (kind, source, target) in enumerate(edges or [], start=1):
        links.append(
            {
                "id": f"e{index}",
                "kind": kind,
                "source": ids[source],
                "target": ids[target],
                "sourceMultiplicity": "",
                "targetMultiplicity": "",
                "sourceRole": "",
                "targetRole": "",
            }
        )
    diagram = clean_class({"nodes": placed, "edges": links})
    issues = class_issues(diagram)
    if issues:
        raise ValueError(issues[0])
    return dump_class(diagram)


def _materialize(spec: dict[str, Any], index: int, total: int) -> dict[str, Any]:
    kind = spec["kind"]
    difficulty = spec.get("difficulty") or (1 + ((index - 1) * 5 // total))
    challenge: dict[str, Any] = {
        "title": spec["title"],
        "prompt": spec["prompt"],
        "activity_type": kind,
        "difficulty": difficulty,
        "points": _POINTS[difficulty],
        "position": index,
        "allowed_blocks": [],
        "time_limit_seconds": None,
        "cases": [],
    }
    if kind == "classify":
        categories = list(spec["categories"])
        items = [
            {"id": f"e{number}", "text": text, "category": category}
            for number, (text, category) in enumerate(spec["items"], start=1)
        ]
        if any(item["category"] not in categories for item in items):
            raise ValueError(f"{spec['title']}: categoría desconocida.")
        challenge["restrictions"] = {
            "categories": categories,
            "items": items,
            "stages": dict(_STAGES_OPEN),
        }
        solve = spec["solve"]
    elif kind == "order":
        steps = list(spec["steps"])
        if len(steps) != len(set(steps)):
            raise ValueError(f"{spec['title']}: instrucciones repetidas.")
        shown = steps[1:] + steps[:1]
        items = [{"id": f"e{number}", "text": text} for number, text in enumerate(shown, start=1)]
        by_text = {item["text"]: item["id"] for item in items}
        challenge["restrictions"] = {
            "items": items,
            "solution": [by_text[text] for text in steps],
            "stages": dict(_STAGES_OPEN),
        }
        solve = spec["solve"]
    else:
        tools = list(spec.get("tools") or ["diagrama"])
        restrictions: dict[str, Any] = {
            "question": spec["question"],
            "accepted": list(spec["accepted"]),
            "tools": tools,
            "source": "",
            "stages": dict(_STAGES_BUILD),
        }
        if "diagrama" in tools:
            restrictions["diagram"] = spec["diagram"]
            restrictions["source"] = spec["source"]
        if "codigo" in tools:
            language = spec.get("language") or ""
            if language:
                restrictions["language"] = language
            challenge["cases"] = [
                {
                    "name": case.get("name") or f"caso{number}",
                    "inputs": list(case["inputs"]),
                    "expected_output": case["output"],
                    "kind": case.get("kind") or "normal",
                    "position": number,
                }
                for number, case in enumerate(spec["cases"], start=1)
            ]
            if not challenge["cases"]:
                raise ValueError(f"{spec['title']}: faltan casos.")
        challenge["restrictions"] = restrictions
        solve = spec["solve"]
    challenge["hints"] = _hints(kind, spec["hint"], solve)
    _check_lengths(challenge)
    return challenge


def _hints(kind: str, hint: str, solve: str) -> list[dict[str, Any]]:
    body = f"{_SOLUTION}: {solve}"
    if len(body) > 500:
        body = body[:497] + "..."
    return [
        {"level": 1, "position": 1, "body": hint},
        {"level": 2, "position": 1, "body": _SECOND[kind]},
        {"level": 5, "position": 1, "body": body},
    ]


def _check_lengths(challenge: dict[str, Any]) -> None:
    if len(challenge["title"]) > 120 or len(challenge["prompt"]) > 4000:
        raise ValueError(f"{challenge['title']}: texto demasiado largo.")
    for hint in challenge["hints"]:
        if len(hint["body"]) > 500:
            raise ValueError(f"{challenge['title']}: pista demasiado larga.")


def _c(
    title: str,
    prompt: str,
    categories: list[str],
    items: list[tuple[str, str]],
    hint: str,
    solve: str,
    difficulty: int,
) -> dict[str, Any]:
    return {
        "kind": "classify",
        "title": title,
        "prompt": prompt,
        "categories": categories,
        "items": items,
        "hint": hint,
        "solve": solve,
        "difficulty": difficulty,
    }


def _o(
    title: str,
    prompt: str,
    steps: list[str],
    hint: str,
    solve: str,
    difficulty: int,
) -> dict[str, Any]:
    return {
        "kind": "order",
        "title": title,
        "prompt": prompt,
        "steps": steps,
        "hint": hint,
        "solve": solve,
        "difficulty": difficulty,
    }


def _b(
    title: str,
    prompt: str,
    question: str,
    accepted: list[str],
    hint: str,
    solve: str,
    difficulty: int,
    *,
    diagram: str = "",
    source: str = "",
    tools: list[str] | None = None,
    cases: list[dict[str, Any]] | None = None,
    language: str = "",
) -> dict[str, Any]:
    return {
        "kind": "build",
        "title": title,
        "prompt": prompt,
        "question": question,
        "accepted": accepted,
        "hint": hint,
        "solve": solve,
        "difficulty": difficulty,
        "diagram": diagram,
        "source": source,
        "tools": tools or ["diagrama"],
        "cases": cases or [],
        "language": language,
    }


_UNITS: list[tuple[str, str, list[dict[str, Any]]]] = [
    (
        "usecase",
        "Casos de uso",
        [
            _c(
                "Actor o caso de uso",
                "Clasifica cada frase: actor o caso de uso.",
                ["actor", "caso de uso"],
                [
                    ("Cliente", "actor"),
                    ("Pedir cita", "caso de uso"),
                    ("Recepcionista", "actor"),
                    ("Cancelar cita", "caso de uso"),
                ],
                "El actor está fuera del sistema. El caso de uso es una meta.",
                "Cliente y Recepcionista son actores. Pedir cita y Cancelar cita son casos de uso.",
                1,
            ),
            _c(
                "Dentro o fuera del sistema",
                "Clasifica cada elemento: fuera del sistema o dentro del sistema.",
                ["fuera", "dentro"],
                [
                    ("Paciente", "fuera"),
                    ("Consultar expediente", "dentro"),
                    ("Médico", "fuera"),
                    ("Registrar diagnóstico", "dentro"),
                ],
                "Las personas quedan fuera. Las metas del sistema quedan dentro.",
                "Paciente y Médico están fuera. Consultar expediente y Registrar diagnóstico están dentro.",
                1,
            ),
            _o(
                "Leer un caso de uso",
                "Ordena los pasos para leer un diagrama de casos de uso.",
                [
                    "Identificar a los actores",
                    "Nombrar cada caso de uso",
                    "Unir cada actor con sus casos",
                    "Revisar include y extend",
                ],
                "Primero quién usa el sistema, después qué puede hacer.",
                "Actores, casos, asociaciones y al final include o extend.",
                1,
            ),
            _o(
                "Dibujar el primer caso",
                "Ordena los pasos para dibujar un caso de uso sencillo.",
                [
                    "Colocar el actor",
                    "Colocar el caso de uso",
                    "Trazar la asociación",
                    "Poner el nombre del sistema",
                ],
                "El actor se dibuja antes que la línea.",
                "Actor, caso de uso, asociación y nombre del sistema.",
                1,
            ),
            _b(
                "Cita del consultorio",
                "Dibuja el caso de uso: el Cliente pide una cita. El sistema se llama Consultorio.",
                "¿Quién pide la cita?",
                ["El cliente", "Cliente"],
                "El actor queda fuera y el óvalo nombra la meta.",
                "Cliente asociado con Pedir cita.",
                1,
                diagram="usecase",
                source=usecase(
                    ["Cliente"],
                    ["Pedir cita"],
                    [("association", "Cliente", "Pedir cita")],
                    "Consultorio",
                ),
            ),
            _b(
                "Biblioteca en línea",
                "Dibuja el caso de uso: el Socio consulta un libro y reserva un libro. "
                "El sistema se llama Biblioteca.",
                "¿Quién reserva el libro?",
                ["El socio", "Socio"],
                "Un actor puede unirse a más de un caso de uso.",
                "Socio asociado con Consultar libro y Reservar libro.",
                2,
                diagram="usecase",
                source=usecase(
                    ["Socio"],
                    ["Consultar libro", "Reservar libro"],
                    [
                        ("association", "Socio", "Consultar libro"),
                        ("association", "Socio", "Reservar libro"),
                    ],
                    "Biblioteca",
                ),
            ),
            _b(
                "Pago con validación",
                "Dibuja el caso de uso: el Cliente paga el pedido. Pagar pedido incluye "
                "Validar tarjeta. El sistema se llama Tienda.",
                "¿Qué caso se incluye al pagar?",
                ["Validar tarjeta"],
                "Include va del caso base al caso incluido.",
                "Cliente con Pagar pedido, y Pagar pedido incluye Validar tarjeta.",
                2,
                diagram="usecase",
                source=usecase(
                    ["Cliente"],
                    ["Pagar pedido", "Validar tarjeta"],
                    [
                        ("association", "Cliente", "Pagar pedido"),
                        ("include", "Pagar pedido", "Validar tarjeta"),
                    ],
                    "Tienda",
                ),
            ),
            _b(
                "Cajero y administrador",
                "Dibuja el caso de uso: el Cajero cobra y el Administrador cierra la caja. "
                "Cerrar caja extiende Cobrar cuando hay diferencia. El sistema se llama Caja.",
                "¿Quién cierra la caja?",
                ["El administrador", "Administrador"],
                "Extend va del caso extra al caso base.",
                "Cajero con Cobrar, Administrador con Cerrar caja, y Cerrar caja extiende Cobrar.",
                2,
                diagram="usecase",
                source=usecase(
                    ["Cajero", "Administrador"],
                    ["Cobrar", "Cerrar caja"],
                    [
                        ("association", "Cajero", "Cobrar"),
                        ("association", "Administrador", "Cerrar caja"),
                        ("extend", "Cerrar caja", "Cobrar"),
                    ],
                    "Caja",
                ),
            ),
        ],
    ),
    (
        "oo_class",
        "Clases y objetos",
        [
            _c(
                "Clase u objeto",
                "Clasifica cada frase: clase u objeto.",
                ["clase", "objeto"],
                [
                    ("Cita", "clase"),
                    ("la cita del martes", "objeto"),
                    ("Libro", "clase"),
                    ("el libro de Ada", "objeto"),
                ],
                "La clase es el molde. El objeto es un ejemplar con valores.",
                "Cita y Libro son clases. La cita del martes y el libro de Ada son objetos.",
                1,
            ),
            _c(
                "Atributo o método",
                "Clasifica cada miembro: atributo o método.",
                ["atributo", "método"],
                [
                    ("fecha", "atributo"),
                    ("pedir", "método"),
                    ("titulo", "atributo"),
                    ("prestar", "método"),
                ],
                "El atributo guarda un dato. El método hace una acción.",
                "fecha y titulo son atributos. pedir y prestar son métodos.",
                1,
            ),
            _o(
                "De la clase al objeto",
                "Ordena los pasos para usar una clase.",
                [
                    "Definir la clase",
                    "Declarar atributos y métodos",
                    "Crear un objeto",
                    "Llamar a un método",
                ],
                "El objeto nace después de la clase.",
                "Clase, miembros, objeto y llamada.",
                2,
            ),
            _o(
                "Leer un diagrama de clases",
                "Ordena los pasos para leer un diagrama de clases.",
                [
                    "Leer el nombre de la clase",
                    "Leer los atributos",
                    "Leer los métodos",
                    "Leer las relaciones",
                ],
                "El nombre va arriba. Las relaciones se leen al final.",
                "Nombre, atributos, métodos y relaciones.",
                2,
            ),
            _b(
                "Clase de la cita",
                "Dibuja la clase Cita con el atributo privado fecha de tipo Cadena "
                "y el método público pedir que no devuelve nada.",
                "¿Qué clase guarda la cita?",
                ["Cita"],
                "El atributo lleva visibilidad y tipo. El método también.",
                "Cita con fecha privada y pedir público.",
                2,
                diagram="class",
                source=classes(
                    [
                        klass(
                            "Cita",
                            [("private", "fecha", "Cadena")],
                            [("public", "pedir", "Vacio", [])],
                        )
                    ]
                ),
            ),
            _b(
                "Clase Libro",
                "Dibuja la clase Libro con titulo y autor, ambos privados de tipo Cadena, "
                "y el método público prestar que no devuelve nada.",
                "¿Qué método presta el libro?",
                ["prestar"],
                "Los dos atributos van en el segundo compartimento.",
                "Libro con titulo, autor y prestar.",
                2,
                diagram="class",
                source=classes(
                    [
                        klass(
                            "Libro",
                            [("private", "titulo", "Cadena"), ("private", "autor", "Cadena")],
                            [("public", "prestar", "Vacio", [])],
                        )
                    ]
                ),
            ),
            _b(
                "Pedido y renglón",
                "Dibuja Pedido y Renglon. Pedido se compone de Renglon. "
                "Renglon tiene el atributo privado cantidad de tipo Entero.",
                "¿Qué relación une el pedido con el renglón?",
                ["composición", "composicion"],
                "La composición va del todo a la parte.",
                "Pedido compuesto de Renglon, con cantidad entera.",
                3,
                diagram="class",
                source=classes(
                    [
                        klass("Pedido"),
                        klass("Renglon", [("private", "cantidad", "Entero")]),
                    ],
                    [("composition", "Pedido", "Renglon")],
                ),
            ),
            _b(
                "Alumno y curso",
                "Dibuja Alumno y Curso. Un alumno se asocia con un curso. "
                "Alumno tiene el atributo privado nombre de tipo Cadena. "
                "Curso tiene el atributo privado clave de tipo Cadena.",
                "¿Qué clase guarda la clave?",
                ["Curso"],
                "La asociación no tiene rombo.",
                "Alumno asociado con Curso.",
                2,
                diagram="class",
                source=classes(
                    [
                        klass("Alumno", [("private", "nombre", "Cadena")]),
                        klass("Curso", [("private", "clave", "Cadena")]),
                    ],
                    [("association", "Alumno", "Curso")],
                ),
            ),
        ],
    ),
    (
        "oo_encapsulate",
        "Encapsulamiento",
        [
            _c(
                "Público o privado",
                "Clasifica cada miembro: público o privado.",
                ["público", "privado"],
                [
                    ("+ saldo", "público"),
                    ("- saldo", "privado"),
                    ("+ depositar", "público"),
                    ("- clave", "privado"),
                ],
                "El más es público. El menos es privado.",
                "+ saldo y + depositar son públicos. - saldo y - clave son privados.",
                2,
            ),
            _c(
                "Quién puede verlo",
                "Clasifica cada visibilidad: la ve cualquiera, solo la clase, "
                "la clase y sus hijas, o el paquete.",
                ["cualquiera", "solo la clase", "la clase y sus hijas", "el paquete"],
                [
                    ("público", "cualquiera"),
                    ("privado", "solo la clase"),
                    ("protegido", "la clase y sus hijas"),
                    ("package", "el paquete"),
                ],
                "Protegido abre la puerta a las clases hijas. Package queda en el paquete.",
                "Público lo ve cualquiera. Privado solo la clase. Protegido la clase y sus hijas. "
                "Package lo ve el paquete.",
                3,
            ),
            _o(
                "Encapsular un saldo",
                "Ordena los pasos para encapsular el saldo de una cuenta.",
                [
                    "Declarar saldo privado",
                    "Escribir getSaldo público",
                    "Escribir depositar público",
                    "Impedir que otra clase asigne saldo",
                ],
                "El dato se esconde antes de abrir los métodos.",
                "Atributo privado, getter, setter o depósito, y nadie asigna el dato desde fuera.",
                2,
            ),
            _o(
                "Usar un getter",
                "Ordena los pasos para leer un atributo encapsulado.",
                [
                    "Crear el objeto",
                    "Llamar al getter",
                    "Recibir el valor",
                    "Mostrar el valor",
                ],
                "Desde fuera no se lee el atributo: se llama al método.",
                "Objeto, getter, valor y salida.",
                2,
            ),
            _b(
                "Cuenta encapsulada",
                "Dibuja la clase Cuenta con saldo privado de tipo Real, "
                "getSaldo público que devuelve Real y depositar público que recibe monto Real "
                "y no devuelve nada.",
                "¿Qué atributo queda privado?",
                ["saldo"],
                "El getter y el depósito quedan públicos.",
                "Cuenta con saldo privado, getSaldo y depositar.",
                3,
                diagram="class",
                source=classes(
                    [
                        klass(
                            "Cuenta",
                            [("private", "saldo", "Real")],
                            [
                                ("public", "getSaldo", "Real", []),
                                ("public", "depositar", "Vacio", [("monto", "Real")]),
                            ],
                        )
                    ]
                ),
            ),
            _b(
                "Usuario con clave",
                "Dibuja la clase Usuario con nombre público de tipo Cadena, "
                "clave privada de tipo Cadena y validar público que recibe intento Cadena "
                "y devuelve Logico.",
                "¿Qué atributo no debe verse desde fuera?",
                ["clave"],
                "El nombre puede ser público. La clave no.",
                "Usuario con nombre, clave privada y validar.",
                3,
                diagram="class",
                source=classes(
                    [
                        klass(
                            "Usuario",
                            [("public", "nombre", "Cadena"), ("private", "clave", "Cadena")],
                            [("public", "validar", "Logico", [("intento", "Cadena")])],
                        )
                    ]
                ),
            ),
            _b(
                "Saldo de la cuenta",
                "Escribe un programa. Lee un entero, crea una cuenta con ese saldo "
                "y muestra el saldo. Usa un atributo privado y un getter.",
                "¿Qué método entrega el saldo?",
                ["getSaldo", "get_saldo"],
                "El constructor guarda el valor. El getter lo devuelve.",
                "La clase guarda el saldo y get_saldo lo entrega.",
                3,
                tools=["codigo"],
                cases=[
                    {"inputs": ["40"], "output": "40\n"},
                    {"inputs": ["0"], "output": "0\n"},
                    {"inputs": ["7"], "output": "7\n", "kind": "boundary"},
                ],
            ),
            _b(
                "Depósito en la cuenta",
                "Escribe un programa. Lee el saldo y el depósito, ambos enteros, "
                "y muestra el saldo final. El saldo vive en un atributo privado.",
                "¿Qué operación aumenta el saldo?",
                ["depositar", "depósito", "deposito"],
                "Suma el depósito al saldo y después muestra el getter.",
                "El saldo final es la suma de los dos enteros.",
                3,
                tools=["codigo"],
                cases=[
                    {"inputs": ["10", "5"], "output": "15\n"},
                    {"inputs": ["0", "8"], "output": "8\n"},
                    {"inputs": ["3", "0"], "output": "3\n", "kind": "boundary"},
                ],
            ),
        ],
    ),
    (
        "oo_inherit",
        "Herencia",
        [
            _c(
                "Padre o hija",
                "Clasifica cada clase: padre o hija.",
                ["padre", "hija"],
                [
                    ("Animal", "padre"),
                    ("Perro", "hija"),
                    ("Figura", "padre"),
                    ("Circulo", "hija"),
                ],
                "La hija hereda de la padre. La flecha de generalización apunta a la padre.",
                "Animal y Figura son padres. Perro y Circulo son hijas.",
                3,
            ),
            _c(
                "Qué se hereda",
                "Clasifica cada frase: se hereda o es propio de la hija.",
                ["se hereda", "propio"],
                [
                    ("nombre de Animal en Perro", "se hereda"),
                    ("ladrar de Perro", "propio"),
                    ("area de Figura", "se hereda"),
                    ("radio de Circulo", "propio"),
                ],
                "Lo común vive en la padre. Lo particular vive en la hija.",
                "nombre y area se heredan. ladrar y radio son propios.",
                3,
            ),
            _o(
                "Declarar una herencia",
                "Ordena los pasos para declarar una herencia.",
                [
                    "Definir la clase padre",
                    "Definir la clase hija",
                    "Indicar que la hija hereda de la padre",
                    "Agregar lo propio de la hija",
                ],
                "La padre existe antes que la hija.",
                "Padre, hija, herencia y miembros propios.",
                3,
            ),
            _o(
                "Leer una generalización",
                "Ordena los pasos para leer una generalización.",
                [
                    "Encontrar la clase hija",
                    "Seguir la flecha",
                    "Leer la clase padre",
                    "Ver qué miembros hereda",
                ],
                "La punta vacía llega a la padre.",
                "Hija, flecha, padre y miembros heredados.",
                3,
            ),
            _b(
                "Perro hereda de Animal",
                "Dibuja Animal con el atributo protegido nombre de tipo Cadena. "
                "Dibuja Perro con el método público ladrar que no devuelve nada. "
                "Perro hereda de Animal.",
                "¿Qué clase es la padre?",
                ["Animal"],
                "La generalización va de Perro a Animal.",
                "Perro hereda de Animal. Animal guarda nombre. Perro agrega ladrar.",
                3,
                diagram="class",
                source=classes(
                    [
                        klass("Animal", [("protected", "nombre", "Cadena")]),
                        klass("Perro", methods=[("public", "ladrar", "Vacio", [])]),
                    ],
                    [("generalization", "Perro", "Animal")],
                ),
            ),
            _b(
                "Círculo y figura",
                "Dibuja Figura con el método público area que devuelve Real. "
                "Dibuja Circulo con el atributo privado radio de tipo Real. "
                "Circulo hereda de Figura.",
                "¿Qué clase guarda el radio?",
                ["Circulo", "Círculo"],
                "area vive en la padre. radio vive en la hija.",
                "Circulo hereda de Figura.",
                4,
                diagram="class",
                source=classes(
                    [
                        klass("Figura", methods=[("public", "area", "Real", [])]),
                        klass("Circulo", [("private", "radio", "Real")]),
                    ],
                    [("generalization", "Circulo", "Figura")],
                ),
            ),
            _b(
                "Empleado y gerente",
                "Dibuja Empleado con sueldo protegido de tipo Real. "
                "Dibuja Gerente con el atributo privado bono de tipo Real. "
                "Gerente hereda de Empleado.",
                "¿Qué clase recibe el bono?",
                ["Gerente"],
                "El sueldo se hereda. El bono es de la hija.",
                "Gerente hereda de Empleado.",
                4,
                diagram="class",
                source=classes(
                    [
                        klass("Empleado", [("protected", "sueldo", "Real")]),
                        klass("Gerente", [("private", "bono", "Real")]),
                    ],
                    [("generalization", "Gerente", "Empleado")],
                ),
            ),
            _b(
                "Nombre heredado",
                "Escribe un programa. Lee un nombre y muéstralo. "
                "Una clase Hija hereda de una clase Padre que guarda el nombre.",
                "¿Qué clase guarda el nombre?",
                ["Padre", "la padre"],
                "La hija usa el constructor de la padre.",
                "Padre guarda el nombre y Hija lo hereda.",
                3,
                tools=["codigo"],
                cases=[
                    {"inputs": ["Ada"], "output": "Ada\n"},
                    {"inputs": ["Luis"], "output": "Luis\n"},
                    {"inputs": ["Sol"], "output": "Sol\n"},
                ],
            ),
        ],
    ),
    (
        "oo_poly",
        "Polimorfismo",
        [
            _c(
                "Misma llamada, distinto cuerpo",
                "Clasifica cada frase: polimorfismo o no.",
                ["polimorfismo", "no"],
                [
                    ("Perro y Gato responden hablar cada uno a su modo", "polimorfismo"),
                    ("Dos variables enteras se suman", "no"),
                    ("Circulo y Cuadro responden area", "polimorfismo"),
                    ("Un método se llama una sola vez", "no"),
                ],
                "Hay polimorfismo cuando la misma llamada elige el cuerpo según el objeto.",
                "hablar y area son polimorfismo. La suma y una sola llamada no lo son.",
                3,
            ),
            _c(
                "Abstracta o concreta",
                "Clasifica cada figura: abstracta, concreta o interfaz.",
                ["abstracta", "concreta", "interfaz"],
                [
                    ("Figura con area abstracto", "abstracta"),
                    ("Circulo con area escrito", "concreta"),
                    ("Dibujable solo con firmas", "interfaz"),
                    ("Cuadro con area escrito", "concreta"),
                ],
                "La abstracta deja un método sin cuerpo. La interfaz solo declara firmas.",
                "Figura es abstracta. Circulo y Cuadro son concretas. Dibujable es interfaz.",
                4,
            ),
            _o(
                "Preparar un método polimórfico",
                "Ordena los pasos para un método polimórfico.",
                [
                    "Declarar el método en la padre",
                    "Redefinirlo en cada hija",
                    "Guardar hijas en una referencia de la padre",
                    "Llamar al método por esa referencia",
                ],
                "La llamada se escribe una vez. El cuerpo lo elige el objeto.",
                "Padre, redefinición, referencia y llamada.",
                4,
            ),
            _o(
                "Realizar una interfaz",
                "Ordena los pasos para realizar una interfaz.",
                [
                    "Declarar la interfaz",
                    "Declarar la clase",
                    "Trazar la realización",
                    "Escribir los métodos de la interfaz",
                ],
                "La realización va de la clase a la interfaz.",
                "Interfaz, clase, realización y métodos.",
                4,
            ),
            _b(
                "Figuras con área",
                "Dibuja la clase abstracta Figura con el método público y abstracto area "
                "que devuelve Real. Dibuja Circulo y Cuadro, cada uno con area. "
                "Las dos heredan de Figura.",
                "¿Qué clase es abstracta?",
                ["Figura"],
                "area se declara en Figura y se redefine en cada hija.",
                "Circulo y Cuadro heredan de Figura.",
                4,
                diagram="class",
                source=classes(
                    [
                        klass(
                            "Figura",
                            methods=[("public", "area", "Real", [])],
                            kind="abstract",
                        ),
                        klass("Circulo", methods=[("public", "area", "Real", [])]),
                        klass("Cuadro", methods=[("public", "area", "Real", [])]),
                    ],
                    [
                        ("generalization", "Circulo", "Figura"),
                        ("generalization", "Cuadro", "Figura"),
                    ],
                ),
            ),
            _b(
                "Clase que realiza interfaz",
                "Dibuja la interfaz Imprimible con el método público imprimir que no devuelve nada. "
                "Dibuja la clase Reporte que realiza Imprimible y escribe imprimir.",
                "¿Qué figura es la interfaz?",
                ["Imprimible"],
                "La realización va de Reporte a Imprimible.",
                "Reporte realiza Imprimible.",
                4,
                diagram="class",
                source=classes(
                    [
                        klass(
                            "Imprimible",
                            methods=[("public", "imprimir", "Vacio", [])],
                            kind="interface",
                        ),
                        klass("Reporte", methods=[("public", "imprimir", "Vacio", [])]),
                    ],
                    [("realization", "Reporte", "Imprimible")],
                ),
            ),
            _b(
                "Hablar según el animal",
                "Escribe un programa. Lee perro o gato y muestra Guau o Miau. "
                "Cada hija redefine hablar.",
                "¿Qué escribe un perro?",
                ["Guau"],
                "La misma llamada hablar elige el cuerpo de la hija.",
                "perro escribe Guau. gato escribe Miau.",
                4,
                tools=["codigo"],
                cases=[
                    {"inputs": ["perro"], "output": "Guau\n"},
                    {"inputs": ["gato"], "output": "Miau\n"},
                    {"inputs": ["perro"], "output": "Guau\n"},
                ],
            ),
            _b(
                "Área del círculo",
                "Escribe un programa. Lee el radio entero de un círculo y muestra "
                "el área como entero, usando 3 como pi. Una clase Circulo redefine area.",
                "¿Qué valor usa el programa como pi?",
                ["3"],
                "area es radio por radio por 3.",
                "El área es radio * radio * 3.",
                4,
                tools=["codigo"],
                cases=[
                    {"inputs": ["2"], "output": "12\n"},
                    {"inputs": ["1"], "output": "3\n"},
                    {"inputs": ["0"], "output": "0\n", "kind": "boundary"},
                ],
            ),
        ],
    ),
    (
        "oo_except",
        "Excepciones",
        [
            _c(
                "Error o manejo",
                "Clasifica cada frase: error o manejo.",
                ["error", "manejo"],
                [
                    ("Dividir entre cero", "error"),
                    ("Atrapar la excepción", "manejo"),
                    ("Índice fuera de rango", "error"),
                    ("Mostrar un aviso y seguir", "manejo"),
                ],
                "El error interrumpe. El manejo decide qué hacer después.",
                "Dividir entre cero e índice fuera de rango son errores. "
                "Atrapar y avisar son manejo.",
                4,
            ),
            _c(
                "try o except",
                "Clasifica cada frase: try o except.",
                ["try", "except"],
                [
                    ("El bloque que puede fallar", "try"),
                    ("El bloque que atiende el fallo", "except"),
                    ("Leer un número", "try"),
                    ("Avisar que el dato no es válido", "except"),
                ],
                "try intenta. except responde si algo falló.",
                "El intento y la lectura van en try. El aviso va en except.",
                4,
            ),
            _o(
                "Atender una excepción",
                "Ordena los pasos para atender una excepción.",
                [
                    "Escribir el intento en try",
                    "Detectar el fallo",
                    "Entrar a except",
                    "Mostrar el aviso",
                ],
                "except solo corre si try falló.",
                "try, fallo, except y aviso.",
                4,
            ),
            _o(
                "Validar antes de usar",
                "Ordena los pasos para no usar un dato inválido.",
                [
                    "Leer el dato",
                    "Intentar convertirlo",
                    "Si falla, avisar",
                    "Si sirve, continuar",
                ],
                "La conversión va dentro del try.",
                "Leer, convertir, avisar o continuar.",
                4,
            ),
            _b(
                "División segura",
                "Escribe un programa. Lee dos enteros y muestra la división entera. "
                "Si el segundo es cero, muestra Error.",
                "¿Qué se muestra si el divisor es cero?",
                ["Error"],
                "Atrapa la división entre cero.",
                "Si el divisor es cero se escribe Error. Si no, el cociente entero.",
                4,
                tools=["codigo"],
                cases=[
                    {"inputs": ["8", "2"], "output": "4\n"},
                    {"inputs": ["9", "3"], "output": "3\n"},
                    {"inputs": ["5", "0"], "output": "Error\n", "kind": "boundary"},
                ],
            ),
            _b(
                "Entero o aviso",
                "Escribe un programa. Lee una línea. Si es un entero, muéstralo. "
                "Si no, muestra Dato invalido.",
                "¿Qué se muestra si la línea no es un entero?",
                ["Dato invalido"],
                "La conversión falla cuando el texto no es un número.",
                "Un entero se repite. Cualquier otro texto escribe Dato invalido.",
                4,
                tools=["codigo"],
                cases=[
                    {"inputs": ["12"], "output": "12\n"},
                    {"inputs": ["0"], "output": "0\n"},
                    {"inputs": ["hola"], "output": "Dato invalido\n", "kind": "boundary"},
                ],
            ),
            _b(
                "Índice de la lista",
                "Escribe un programa. Lee tres enteros y después un índice. "
                "Muestra el valor de esa posición, contando desde 0. "
                "Si el índice no existe, muestra Fuera.",
                "¿Qué se muestra si el índice no existe?",
                ["Fuera"],
                "Atrapa el índice fuera de rango.",
                "Un índice válido muestra el valor. Uno inválido muestra Fuera.",
                5,
                tools=["codigo"],
                cases=[
                    {"inputs": ["4", "5", "6", "1"], "output": "5\n"},
                    {"inputs": ["9", "8", "7", "0"], "output": "9\n"},
                    {"inputs": ["1", "2", "3", "5"], "output": "Fuera\n", "kind": "boundary"},
                ],
            ),
            _b(
                "Edad positiva",
                "Escribe un programa. Lee un entero. Si es negativo, muestra Negativa. "
                "Si no, muestra la edad. Lanza y atrapa una excepción cuando el valor es negativo.",
                "¿Qué se muestra si la edad es negativa?",
                ["Negativa"],
                "Lanza una excepción para rechazar el valor. El manejo escribe el aviso.",
                "Una edad negativa escribe Negativa. Las demás se muestran.",
                4,
                tools=["codigo"],
                cases=[
                    {"inputs": ["18"], "output": "18\n"},
                    {"inputs": ["0"], "output": "0\n"},
                    {"inputs": ["-2"], "output": "Negativa\n", "kind": "boundary"},
                ],
            ),
        ],
    ),
    (
        "oo_files",
        "Flujos y archivos",
        [
            _c(
                "Leer o escribir",
                "Clasifica cada frase: leer o escribir.",
                ["leer", "escribir"],
                [
                    ("Abrir para consultar", "leer"),
                    ("Guardar una línea nueva", "escribir"),
                    ("Recorrer el archivo", "leer"),
                    ("Reemplazar el contenido", "escribir"),
                ],
                "Leer no cambia el archivo. Escribir sí.",
                "Consultar y recorrer leen. Guardar y reemplazar escriben.",
                4,
            ),
            _c(
                "Flujo de entrada o de salida",
                "Clasifica cada flujo: entrada o salida.",
                ["entrada", "salida"],
                [
                    ("Teclado", "entrada"),
                    ("Pantalla", "salida"),
                    ("Archivo que se lee", "entrada"),
                    ("Archivo que se escribe", "salida"),
                ],
                "La entrada trae datos. La salida los entrega.",
                "Teclado y archivo leído son entrada. Pantalla y archivo escrito son salida.",
                4,
            ),
            _o(
                "Leer un archivo",
                "Ordena los pasos para leer un archivo.",
                [
                    "Abrir el archivo",
                    "Leer el contenido",
                    "Usar el contenido",
                    "Cerrar el archivo",
                ],
                "El cierre va al final, aunque ya se haya leído.",
                "Abrir, leer, usar y cerrar.",
                4,
            ),
            _o(
                "Guardar un texto",
                "Ordena los pasos para guardar un texto.",
                [
                    "Abrir el archivo para escribir",
                    "Escribir el texto",
                    "Cerrar el archivo",
                    "Confirmar que quedó guardado",
                ],
                "Sin cerrar, el texto puede no quedar escrito.",
                "Abrir, escribir, cerrar y confirmar.",
                5,
            ),
            _b(
                "Eco de una línea",
                "Escribe un programa. Lee una línea y muéstrala igual. "
                "Trata la lectura como un flujo de entrada y la escritura como un flujo de salida.",
                "¿Qué flujo entrega la línea al programa?",
                ["entrada", "el de entrada"],
                "La lectura toma la línea. La escritura la muestra.",
                "La línea leída se vuelve a escribir.",
                4,
                tools=["codigo"],
                cases=[
                    {"inputs": ["hola"], "output": "hola\n"},
                    {"inputs": ["aula"], "output": "aula\n"},
                    {"inputs": [""], "output": "\n", "kind": "boundary"},
                ],
            ),
            _b(
                "Contar caracteres",
                "Escribe un programa. Lee una línea y muestra cuántos caracteres tiene.",
                "¿Qué se cuenta?",
                ["caracteres", "los caracteres"],
                "El conteo incluye los espacios.",
                "La salida es la longitud de la línea.",
                4,
                tools=["codigo"],
                cases=[
                    {"inputs": ["sol"], "output": "3\n"},
                    {"inputs": ["a b"], "output": "3\n"},
                    {"inputs": [""], "output": "0\n", "kind": "boundary"},
                ],
            ),
            _b(
                "Primera y última",
                "Escribe un programa. Lee una línea no vacía y muestra "
                "el primer carácter y el último, separados por un espacio.",
                "¿Qué se muestra si la línea es Aula?",
                ["A a"],
                "El primer índice es 0. El último es la longitud menos 1.",
                "Aula escribe A a.",
                5,
                tools=["codigo"],
                cases=[
                    {"inputs": ["Aula"], "output": "A a\n"},
                    {"inputs": ["sol"], "output": "s l\n"},
                    {"inputs": ["Z"], "output": "Z Z\n", "kind": "boundary"},
                ],
            ),
            _b(
                "Diario de objetos",
                "Dibuja la clase Diario con el atributo privado texto de tipo Cadena "
                "y el método público guardar que no devuelve nada. "
                "Después escribe un programa que lea una línea y la muestre.",
                "¿Qué clase guarda el texto?",
                ["Diario"],
                "El diagrama y el programa se comprueban por separado.",
                "Diario guarda texto. El programa repite la línea leída.",
                5,
                diagram="class",
                source=classes(
                    [
                        klass(
                            "Diario",
                            [("private", "texto", "Cadena")],
                            [("public", "guardar", "Vacio", [])],
                        )
                    ]
                ),
                tools=["diagrama", "codigo"],
                cases=[
                    {"inputs": ["nota"], "output": "nota\n"},
                    {"inputs": ["fin"], "output": "fin\n"},
                ],
            ),
        ],
    ),
]
