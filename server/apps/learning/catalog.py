"""Catálogo de conceptos. La migración de datos lo carga; los retos llegan en una fase posterior."""

CONCEPTS: tuple[tuple[str, str], ...] = (
    ("variable", "Variables"),
    ("assignment", "Asignación"),
    ("io", "Entrada y salida"),
    ("operator", "Operadores"),
    ("if", "Decisiones"),
    ("while", "Ciclo mientras"),
    ("switch", "Opción múltiple"),
    ("for", "Ciclo para"),
    ("repeat", "Ciclo repetir"),
    ("array", "Arreglos"),
    ("function", "Funciones"),
)

OBJETOS_CONCEPTS: tuple[tuple[str, str], ...] = (
    ("usecase", "Casos de uso"),
    ("oo_class", "Clases y objetos"),
    ("oo_encapsulate", "Encapsulamiento"),
    ("oo_inherit", "Herencia"),
    ("oo_poly", "Polimorfismo"),
    ("oo_except", "Excepciones"),
    ("oo_files", "Flujos y archivos"),
)

FUNDAMENTOS_KEYS = frozenset(key for key, _name in CONCEPTS)
OBJETOS_KEYS = frozenset(key for key, _name in OBJETOS_CONCEPTS)


def concepts_for(subject: str) -> tuple[tuple[str, str], ...]:
    if subject == "objetos":
        return OBJETOS_CONCEPTS
    return CONCEPTS


def concept_keys_for(subject: str) -> frozenset[str]:
    if subject == "objetos":
        return OBJETOS_KEYS
    return FUNDAMENTOS_KEYS
