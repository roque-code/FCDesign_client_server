"""Problemas de concurso de Programación orientada a objetos.

Cada reto pide código y se califica con tres casos. El alumno elige
el lenguaje. Los enunciados son propios. El estilo es el de la práctica
inicial de un concurso: se lee, se calcula y la salida se compara.
"""

from __future__ import annotations

import subprocess
import sys
from typing import Any

from apps.learning.bank_data import _POINTS

CONTEST_BANK_NAME = "Banco de concurso"
CONTEST_BANK_DESCRIPTION = (
    "Problemas de Programación orientada a objetos al estilo de un concurso. "
    "Cada programa se califica con tres casos. El alumno elige el lenguaje."
)
CONTEST_ROUTE_NAME = "Práctica de concurso"
CONTEST_ROUTE_DESCRIPTION = (
    "Problemas de objetos para practicar un concurso: clases, encapsulamiento, "
    "herencia, polimorfismo, excepciones y archivos. Cada uno se califica "
    "comparando la salida con tres casos."
)
_SOLUTION = "Esta es la solución explicada"
_SECOND = "Resuelve a mano el caso de ejemplo y después escribe el programa."
_LIMIT = {1: 600, 2: 900, 3: 1200, 4: 1500, 5: 1800}
_CASE_NAMES = ("ejemplo", "normal", "borde")
_CASE_KINDS = ("normal", "normal", "boundary")
_STAGES = {
    "comprender": True,
    "razonar": True,
    "construir": True,
    "lenguaje": False,
    "explicar": True,
}


def build_objetos_contest() -> dict[str, Any]:
    """Arma las unidades. Falla si una solución no corre."""
    units = []
    total = 0
    for index, (concept, title, specs) in enumerate(_UNITS, start=1):
        challenges = [_materialize(spec, position) for position, spec in enumerate(specs, start=1)]
        total += len(challenges)
        units.append(
            {
                "title": title,
                "concept": concept,
                "position": 100 + index,
                "challenges": challenges,
            }
        )
    titles = [item["title"] for unit in units for item in unit["challenges"]]
    if total != 21 or len(titles) != len(set(titles)):
        raise ValueError(f"La práctica de concurso de objetos tiene {total} retos.")
    return {
        "name": CONTEST_BANK_NAME,
        "description": CONTEST_BANK_DESCRIPTION,
        "units": units,
    }


def _materialize(spec: dict[str, Any], position: int) -> dict[str, Any]:
    difficulty = spec["difficulty"]
    if len(spec["samples"]) != 3:
        raise ValueError(f"{spec['title']}: hacen falta 3 casos.")
    cases = []
    for index, inputs in enumerate(spec["samples"]):
        output = _run_python(spec["source"], list(inputs), spec["title"])
        cases.append(
            {
                "name": _CASE_NAMES[index],
                "inputs": list(inputs),
                "expected_output": output,
                "kind": _CASE_KINDS[index],
                "position": index + 1,
            }
        )
    challenge: dict[str, Any] = {
        "title": spec["title"],
        "prompt": spec["prompt"] + " El programa lee de la entrada y escribe la salida.",
        "activity_type": "build",
        "difficulty": difficulty,
        "points": _POINTS[difficulty],
        "position": position,
        "allowed_blocks": [],
        "time_limit_seconds": _LIMIT[difficulty],
        "restrictions": {
            "question": spec["question"],
            "accepted": list(spec["accepted"]),
            "tools": ["codigo"],
            "source": "",
            "stages": dict(_STAGES),
        },
        "cases": cases,
        "hints": [
            {"level": 1, "position": 1, "body": spec["hint"]},
            {"level": 2, "position": 1, "body": _SECOND},
            {"level": 5, "position": 1, "body": _marked(spec["solve"])},
        ],
    }
    if len(challenge["title"]) > 120 or len(challenge["prompt"]) > 4000:
        raise ValueError(f"{spec['title']}: texto demasiado largo.")
    for hint in challenge["hints"]:
        if len(hint["body"]) > 500:
            raise ValueError(f"{spec['title']}: pista demasiado larga.")
    return challenge


def _run_python(source: str, inputs: list[str], title: str) -> str:
    stdin = "\n".join(inputs) + ("\n" if inputs else "")
    try:
        ran = subprocess.run(
            [sys.executable, "-c", source],
            input=stdin,
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise ValueError(f"{title}: la solución no terminó.") from exc
    if ran.returncode != 0:
        detail = (ran.stderr or ran.stdout or "error").strip().splitlines()[-1]
        raise ValueError(f"{title}: {detail}")
    if not ran.stdout.endswith("\n"):
        raise ValueError(f"{title}: la salida no cierra con salto de línea.")
    return ran.stdout


def _marked(solve: str) -> str:
    body = f"{_SOLUTION}: {solve}"
    if len(body) > 500:
        return body[:497] + "..."
    return body


def _task(
    title: str,
    difficulty: int,
    prompt: str,
    question: str,
    accepted: list[str],
    samples: list[list[str]],
    source: str,
    hint: str,
    solve: str,
) -> dict[str, Any]:
    return {
        "title": title,
        "difficulty": difficulty,
        "prompt": prompt,
        "question": question,
        "accepted": accepted,
        "samples": samples,
        "source": source,
        "hint": hint,
        "solve": solve,
    }


_UNITS: list[tuple[str, str, list[dict[str, Any]]]] = [
    (
        "usecase",
        "Casos de uso",
        [
            _task(
                "Quién entra al sistema",
                1,
                "Lee el nombre de un actor y un caso de uso, cada uno en su línea. "
                "Escribe una línea con el actor, un espacio, una flecha -> y un espacio, "
                "y el caso de uso.",
                "¿Qué se escribe si el actor es Cliente y el caso es Pedir cita?",
                ["Cliente -> Pedir cita"],
                [["Cliente", "Pedir cita"], ["Socio", "Reservar libro"], ["Cajero", "Cobrar"]],
                "actor = input()\ncaso = input()\nprint(f'{actor} -> {caso}')\n",
                "Junta los dos textos con la flecha.",
                "Se escribe el actor, la flecha y el caso de uso.",
            ),
            _task(
                "Casos de un actor",
                2,
                "Lee el nombre de un actor y después un entero n. Luego lee n casos de uso, "
                "uno por línea. Escribe n líneas: el actor, un espacio, ->, un espacio y el caso.",
                "¿Cuántas líneas se escriben?",
                ["n", "tantas como casos"],
                [
                    ["Socio", "2", "Consultar libro", "Reservar libro"],
                    ["Cliente", "1", "Pedir cita"],
                    ["Admin", "3", "Alta", "Baja", "Cambio"],
                ],
                "actor = input()\nn = int(input())\n"
                "for _ in range(n):\n"
                "    print(f'{actor} -> {input()}')\n",
                "El actor se repite en cada línea.",
                "Cada caso produce una línea con el mismo actor.",
            ),
            _task(
                "Include del caso",
                2,
                "Lee el caso base y el caso incluido. Escribe una línea: "
                "el caso base, un espacio, include, un espacio y el caso incluido.",
                "¿Qué palabra une los dos casos?",
                ["include"],
                [
                    ["Pagar pedido", "Validar tarjeta"],
                    ["Reservar libro", "Revisar cupo"],
                    ["Cobrar", "Abrir caja"],
                ],
                "base = input()\nincluido = input()\nprint(f'{base} include {incluido}')\n",
                "La palabra include va en medio.",
                "Se escribe el caso base, include y el caso incluido.",
            ),
        ],
    ),
    (
        "oo_class",
        "Clases y objetos",
        [
            _task(
                "Ficha de la clase",
                1,
                "Lee el nombre de una clase y el nombre de un atributo. "
                "Escribe una línea: clase, punto y atributo.",
                "¿Qué se escribe si la clase es Cita y el atributo es fecha?",
                ["Cita.fecha"],
                [["Cita", "fecha"], ["Libro", "titulo"], ["Curso", "clave"]],
                "clase = input()\natributo = input()\nprint(f'{clase}.{atributo}')\n",
                "El punto une la clase con el atributo.",
                "Se escribe Clase.atributo.",
            ),
            _task(
                "Objeto con valor",
                2,
                "Lee el nombre de una clase, el nombre de un atributo y un valor. "
                "Crea un objeto de esa clase, guarda el valor y escribe atributo=valor.",
                "¿Qué se escribe si el atributo es fecha y el valor es lunes?",
                ["fecha=lunes"],
                [
                    ["Cita", "fecha", "lunes"],
                    ["Libro", "titulo", "Nudos"],
                    ["Alumno", "nombre", "Ada"],
                ],
                "class Ficha:\n"
                "    def __init__(self):\n"
                "        self.dato = ''\n"
                "input()\n"
                "atributo = input()\n"
                "valor = input()\n"
                "objeto = Ficha()\n"
                "objeto.dato = valor\n"
                "print(f'{atributo}={objeto.dato}')\n",
                "El objeto guarda el valor antes de mostrarlo.",
                "Se escribe atributo=valor.",
            ),
            _task(
                "Contar objetos",
                2,
                "Lee un entero n y después n nombres de objeto. "
                "Crea una lista de objetos y escribe cuántos hay.",
                "¿Qué se escribe si llegan 3 nombres?",
                ["3"],
                [["3", "a", "b", "c"], ["1", "solo"], ["0"]],
                "class Pieza:\n"
                "    def __init__(self, nombre):\n"
                "        self.nombre = nombre\n"
                "n = int(input())\n"
                "piezas = [Pieza(input()) for _ in range(n)]\n"
                "print(len(piezas))\n",
                "Cada nombre crea un objeto.",
                "La salida es n.",
            ),
        ],
    ),
    (
        "oo_encapsulate",
        "Encapsulamiento",
        [
            _task(
                "Saldo oculto",
                2,
                "Lee un entero. Guárdalo en una cuenta con atributo privado y muestra el getter.",
                "¿Desde fuera se lee el atributo o el getter?",
                ["el getter", "getter"],
                [["40"], ["0"], ["7"]],
                "class Cuenta:\n"
                "    def __init__(self, saldo):\n"
                "        self.__saldo = saldo\n"
                "    def get_saldo(self):\n"
                "        return self.__saldo\n"
                "print(Cuenta(int(input())).get_saldo())\n",
                "El getter devuelve el atributo privado.",
                "Se escribe el mismo entero que se leyó.",
            ),
            _task(
                "Depositar y consultar",
                3,
                "Lee el saldo y el depósito, ambos enteros. "
                "Deposita y muestra el saldo final con el getter.",
                "¿Qué operación suma el depósito?",
                ["depositar", "depósito", "deposito"],
                [["10", "5"], ["0", "8"], ["3", "0"]],
                "class Cuenta:\n"
                "    def __init__(self, saldo):\n"
                "        self.__saldo = saldo\n"
                "    def depositar(self, monto):\n"
                "        self.__saldo += monto\n"
                "    def get_saldo(self):\n"
                "        return self.__saldo\n"
                "cuenta = Cuenta(int(input()))\n"
                "cuenta.depositar(int(input()))\n"
                "print(cuenta.get_saldo())\n",
                "Primero se deposita. Después se consulta.",
                "La salida es la suma de los dos enteros.",
            ),
            _task(
                "Clave correcta",
                3,
                "Lee la clave guardada y un intento. "
                "Si coinciden escribe Si. Si no, escribe No. La clave vive en un atributo privado.",
                "¿Qué se escribe si las dos líneas son iguales?",
                ["Si"],
                [["abc", "abc"], ["sol", "luna"], ["", ""]],
                "class Usuario:\n"
                "    def __init__(self, clave):\n"
                "        self.__clave = clave\n"
                "    def validar(self, intento):\n"
                "        return self.__clave == intento\n"
                "usuario = Usuario(input())\n"
                "print('Si' if usuario.validar(input()) else 'No')\n",
                "Compara el intento con el atributo privado.",
                "Si coinciden se escribe Si. Si no, No.",
            ),
        ],
    ),
    (
        "oo_inherit",
        "Herencia",
        [
            _task(
                "Nombre de la hija",
                3,
                "Lee un nombre. Una clase Hija hereda de Padre, que guarda el nombre. "
                "Muestra el nombre desde la hija.",
                "¿Qué clase guarda el nombre?",
                ["Padre"],
                [["Ada"], ["Luis"], ["Sol"]],
                "class Padre:\n"
                "    def __init__(self, nombre):\n"
                "        self.nombre = nombre\n"
                "class Hija(Padre):\n"
                "    pass\n"
                "print(Hija(input()).nombre)\n",
                "La hija usa el constructor de la padre.",
                "Se escribe el nombre leído.",
            ),
            _task(
                "Sueldo y bono",
                4,
                "Lee el sueldo y el bono, ambos enteros. "
                "Gerente hereda el sueldo de Empleado y suma el bono. Muestra el total.",
                "¿Qué clase recibe el bono?",
                ["Gerente"],
                [["100", "20"], ["50", "0"], ["0", "9"]],
                "class Empleado:\n"
                "    def __init__(self, sueldo):\n"
                "        self.sueldo = sueldo\n"
                "class Gerente(Empleado):\n"
                "    def __init__(self, sueldo, bono):\n"
                "        super().__init__(sueldo)\n"
                "        self.bono = bono\n"
                "    def total(self):\n"
                "        return self.sueldo + self.bono\n"
                "print(Gerente(int(input()), int(input())).total())\n",
                "El total es sueldo más bono.",
                "Se escribe la suma.",
            ),
            _task(
                "Tipo de la hija",
                3,
                "Lee Perro o Gato. Crea el objeto de esa hija de Animal y escribe el nombre de la clase.",
                "¿Qué se escribe si se lee Perro?",
                ["Perro"],
                [["Perro"], ["Gato"], ["Perro"]],
                "class Animal:\n"
                "    pass\n"
                "class Perro(Animal):\n"
                "    pass\n"
                "class Gato(Animal):\n"
                "    pass\n"
                "nombre = input()\n"
                "objeto = Perro() if nombre == 'Perro' else Gato()\n"
                "print(type(objeto).__name__)\n",
                "type(objeto).__name__ entrega el nombre de la clase.",
                "Se escribe Perro o Gato.",
            ),
        ],
    ),
    (
        "oo_poly",
        "Polimorfismo",
        [
            _task(
                "Guau o miau",
                3,
                "Lee perro o gato. Cada hija redefine hablar. Muestra Guau o Miau.",
                "¿Qué escribe un gato?",
                ["Miau"],
                [["perro"], ["gato"], ["perro"]],
                "class Animal:\n"
                "    def hablar(self):\n"
                "        return ''\n"
                "class Perro(Animal):\n"
                "    def hablar(self):\n"
                "        return 'Guau'\n"
                "class Gato(Animal):\n"
                "    def hablar(self):\n"
                "        return 'Miau'\n"
                "animal = Perro() if input() == 'perro' else Gato()\n"
                "print(animal.hablar())\n",
                "La misma llamada hablar elige el cuerpo de la hija.",
                "perro escribe Guau. gato escribe Miau.",
            ),
            _task(
                "Área con pi 3",
                4,
                "Lee circulo o cuadrado y después un entero n. "
                "Si es círculo, el área es n*n*3. Si es cuadrado, el área es n*n. "
                "Cada figura redefine area.",
                "¿Cuánto vale el área de un círculo de radio 2?",
                ["12"],
                [["circulo", "2"], ["cuadrado", "4"], ["circulo", "0"]],
                "class Figura:\n"
                "    def area(self):\n"
                "        return 0\n"
                "class Circulo(Figura):\n"
                "    def __init__(self, radio):\n"
                "        self.radio = radio\n"
                "    def area(self):\n"
                "        return self.radio * self.radio * 3\n"
                "class Cuadrado(Figura):\n"
                "    def __init__(self, lado):\n"
                "        self.lado = lado\n"
                "    def area(self):\n"
                "        return self.lado * self.lado\n"
                "tipo = input()\n"
                "n = int(input())\n"
                "figura = Circulo(n) if tipo == 'circulo' else Cuadrado(n)\n"
                "print(figura.area())\n",
                "Llama a area sin preguntar otra vez el tipo.",
                "El círculo usa pi 3. El cuadrado multiplica el lado por sí mismo.",
            ),
            _task(
                "Lista de voces",
                4,
                "Lee un entero n y después n líneas, cada una perro o gato. "
                "Escribe n líneas con Guau o Miau, usando la misma llamada hablar.",
                "¿Cuántas líneas se escriben?",
                ["n"],
                [
                    ["2", "perro", "gato"],
                    ["1", "gato"],
                    ["3", "perro", "perro", "gato"],
                ],
                "class Animal:\n"
                "    def hablar(self):\n"
                "        return ''\n"
                "class Perro(Animal):\n"
                "    def hablar(self):\n"
                "        return 'Guau'\n"
                "class Gato(Animal):\n"
                "    def hablar(self):\n"
                "        return 'Miau'\n"
                "n = int(input())\n"
                "for _ in range(n):\n"
                "    animal = Perro() if input() == 'perro' else Gato()\n"
                "    print(animal.hablar())\n",
                "Guarda cada animal y llama a hablar.",
                "Cada línea escribe Guau o Miau.",
            ),
        ],
    ),
    (
        "oo_except",
        "Excepciones",
        [
            _task(
                "Cociente o error",
                3,
                "Lee dos enteros y muestra la división entera. Si el segundo es cero, muestra Error.",
                "¿Qué se muestra si el divisor es cero?",
                ["Error"],
                [["8", "2"], ["9", "3"], ["5", "0"]],
                "a = int(input())\n"
                "b = int(input())\n"
                "try:\n"
                "    print(a // b)\n"
                "except ZeroDivisionError:\n"
                "    print('Error')\n",
                "Atrapa ZeroDivisionError.",
                "Si el divisor es cero se escribe Error.",
            ),
            _task(
                "Entero seguro",
                3,
                "Lee una línea. Si es un entero, muéstralo. Si no, muestra Dato invalido.",
                "¿Qué se muestra si la línea es hola?",
                ["Dato invalido"],
                [["12"], ["0"], ["hola"]],
                "texto = input()\n"
                "try:\n"
                "    print(int(texto))\n"
                "except ValueError:\n"
                "    print('Dato invalido')\n",
                "La conversión falla cuando el texto no es un número.",
                "Un entero se repite. Otro texto escribe Dato invalido.",
            ),
            _task(
                "Posición de la lista",
                4,
                "Lee tres enteros y después un índice. Muestra el valor de esa posición, "
                "contando desde 0. Si el índice no existe, muestra Fuera.",
                "¿Qué se muestra si el índice es 5?",
                ["Fuera"],
                [["4", "5", "6", "1"], ["9", "8", "7", "0"], ["1", "2", "3", "5"]],
                "datos = [int(input()), int(input()), int(input())]\n"
                "indice = int(input())\n"
                "try:\n"
                "    print(datos[indice])\n"
                "except IndexError:\n"
                "    print('Fuera')\n",
                "Atrapa IndexError.",
                "Un índice válido muestra el valor. Uno inválido muestra Fuera.",
            ),
        ],
    ),
    (
        "oo_files",
        "Flujos y archivos",
        [
            _task(
                "Repetir la línea",
                2,
                "Lee una línea y muéstrala igual.",
                "¿Qué se escribe si se lee hola?",
                ["hola"],
                [["hola"], ["aula"], [""]],
                "print(input())\n",
                "La lectura toma la línea. La escritura la muestra.",
                "La línea leída se vuelve a escribir.",
            ),
            _task(
                "Largo de la línea",
                3,
                "Lee una línea y muestra cuántos caracteres tiene.",
                "¿Cuántos caracteres tiene sol?",
                ["3"],
                [["sol"], ["a b"], [""]],
                "print(len(input()))\n",
                "El conteo incluye los espacios.",
                "La salida es la longitud de la línea.",
            ),
            _task(
                "Varias líneas del flujo",
                4,
                "Lee un entero n y después n líneas. Escríbelas en el mismo orden.",
                "¿En qué orden se escriben?",
                ["el mismo", "el de lectura"],
                [["2", "uno", "dos"], ["1", "solo"], ["3", "a", "b", "c"]],
                "n = int(input())\n" "for _ in range(n):\n" "    print(input())\n",
                "Cada lectura se escribe antes de la siguiente.",
                "Las n líneas se escriben en el orden de lectura.",
            ),
        ],
    ),
]
