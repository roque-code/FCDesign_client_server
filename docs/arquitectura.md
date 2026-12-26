# Arquitectura

Estado: el editor, el laboratorio, el correo de confirmación, el idioma español o inglés, la traducción a otros lenguajes, la aplicación de escritorio, los niveles de suscripción, el bloqueo de pegar, las altas que define el administrador, las materias, los mensajes, los exámenes, el editor entidad-relación, el diagrama de clases, el enunciado con formato, el semáforo de conexión de los alumnos, los programas guardados de Lenguajes, la calificación de ejercicios, el cierre de sesiones desde el administrador, el registro de salidas en exámenes, retos y editores, los intentos por reto en cada ruta, las etapas opcionales, el autoguardado del intento, el ajuste de tiempo en el avance y Validar en Lenguajes están en el código de desarrollo. Fecha de referencia: 2026-12-24. En el compose de desarrollo `DEBUG` sigue en verdadero. El servidor público carga `config.settings.production` y se abre en `https://fcdesign.aulivana.com`.

Este documento describe el sistema que corre hoy. La gramática está en [gramatica.md](gramatica.md), el árbol en [ast.md](ast.md), las tablas en [modelo-de-datos.md](modelo-de-datos.md) y el aislamiento del intérprete en [ejecucion.md](ejecucion.md).

## 1. Producto

**Aulivana-FCDdesign** enseña programación estructurada. El canónico del lenguaje es el español. La cuenta puede ver la interfaz y las palabras reservadas en inglés. Quien entra escribe pseudocódigo, recibe diagnósticos con línea y columna, lo ejecuta en una consola, lo recorre paso a paso, ve el diagrama generado desde el árbol de sintaxis y puede pedir el mismo algoritmo en Python, JavaScript, TypeScript, Java, C, C++ o C#. Esa traducción no se ejecuta.

Al entrar, el alumno y el docente eligen una materia. **Fundamentos** abre tres pantallas, todas con la misma sesión:

| Pantalla | Dónde vive | Qué hace |
| --- | --- | --- |
| Banco de trabajo | `frontend/src/workbench` | Proyectos, algoritmos, editor, depurador, consola, diagrama, comunidades y el repaso de un alumno |
| Laboratorio | `frontend/src/learning` | Ruta Fundamentos, práctica de concurso, banco de retos, rutas de un docente, práctica libre, tablero y avance |
| Armar diagrama | `frontend/src/compose` | Figuras que se arrastran y se convierten en pseudocódigo. El resultado se abre en el editor |

Fuera de Fundamentos hay cuatro pantallas más:

| Pantalla | Dónde vive | Qué hace |
| --- | --- | --- |
| Materias | `frontend/src/subjects` | Primera pantalla después de entrar. Elige la materia y tiene Exámenes, Unirme, Mensajes y, para el docente, Comunidades |
| Bases de datos | `frontend/src/erd` | Diagrama entidad-relación en notación de Chen. Se guarda en el navegador |
| Programación orientada a objetos | `frontend/src/uml` y `server/apps/diagrams` | Diagrama de clases con atributos, métodos y relaciones UML. Se guarda en la cuenta. Se descarga, se abre y se traduce a Python, JavaScript, TypeScript, Java, C++ y C#. El docente abre los diagramas de su alumno |
| Mensajes | `frontend/src/chat` y `server/apps/chat` | Conversación por materia y grupo, con el docente, con un alumno o con todo el grupo |
| Exámenes | `frontend/src/exams` y `server/apps/exams` | El docente arma, asigna y califica un examen por materia y grupo. El alumno lo resuelve y ve su nota |

El núcleo cubre secuencia, `Si`, `Segun`, `Mientras`, `Repetir`, `Para`, arreglos, funciones, procedimientos, recursión y la biblioteca estándar. Quedan fuera la orientación a objetos, los archivos del pseudocódigo y la concurrencia. Las actividades y las entregas del aula no tienen tablas. Las comunidades sí: un docente agrupa cuentas que ya existen.

## 2. Contenedores de desarrollo

`compose.yaml` levanta siete servicios. El origen de la aplicación es `http://127.0.0.1:18080`. El buzón es `http://127.0.0.1:8025`.

```mermaid
flowchart TB
    nav[Navegador]
    ngx[Nginx]
    vite[Vite]
    web[Gunicorn y Django]
    mail[Mailpit]
    db[(PostgreSQL)]
    redis[(Redis)]
    run[runner]

    nav -->|":18080"| ngx
    nav -->|":8025, solo el buzón"| mail
    ngx --> vite
    ngx -->|/api, sin buffer en SSE| web
    web --> db
    web -->|SMTP 1025| mail
    web --> redis
    redis --> run
    run --> redis
```

| Servicio | Red | Sale a internet | Qué guarda |
| --- | --- | --- | --- |
| `nginx` | `web` | el puerto `18080` | nada |
| `frontend` | `web` | no | el árbol del cliente, montado |
| `web` | `web` | no | el árbol del repositorio, montado |
| `mail` | `web` | el puerto `8025` | los mensajes en memoria del proceso, con tope de 500 |
| `db` | `web` | el puerto `5434` | el volumen `traza-db` |
| `redis` | `web` e `isolated` | no | el volumen `traza-redis` |
| `runner` | `isolated`, interna | no | nada en disco. `/tmp` es memoria |

`runner` no tiene credenciales de PostgreSQL, no monta Django y no alcanza el buzón. Redis está en las dos redes y es el único puente. La credencial del runner solo lee y escribe claves `traza:*`.

En la máquina, sin este compose, no hay runner ni Mailpit. Django ejecuta el intérprete en el mismo proceso y el correo se imprime en la consola. El alta entra al momento.

## 3. Principios

1. El lenguaje es el paquete `language_core`. No importa Django, Redis ni el framework web.
2. El pseudocódigo se ejecuta recorriendo un AST. No se usa `eval` ni `exec`. Traducir a otro lenguaje emite un programa y no lo corre.
3. El texto del estudiante se conserva. Las palabras clave se reconocen sin importar mayúsculas ni acentos, y también en su grafía inglesa. El canónico interno sigue en español. Los identificadores sí distinguen acentos. Cambiar el idioma de la cuenta no reescribe un fuente ya guardado.
4. El perfil estricto es el predeterminado.
5. La asignación se escribe `<-` o `=`. La igualdad se escribe `==`. Ninguno de los dos signos de asignación va dentro de una expresión.
6. Cada error lleva código estable, severidad, posición, fragmento y, cuando se puede, una sugerencia.
7. En los contenedores y en la configuración de producción el proceso web no interpreta código de usuarios. Lo hace `runner`. La excepción es calificar: los casos de un reto del laboratorio y el reto con casos de un examen corren con el intérprete dentro de Django, con los límites lógicos.
8. El laboratorio y el editor comparten el mismo AST, el mismo intérprete y el mismo sobre de eventos. Blockly no ejecuta.

## 4. Tecnologías

| Pieza | Elección | Motivo |
| --- | --- | --- |
| Lenguaje | Python 3.12 o superior | Tipado estático usable en el núcleo y en Django |
| Web | Django 5.2 | El usuario propio existe desde la primera migración |
| API | Django REST Framework | Recursos, sesión y errores uniformes |
| Esquema | drf-spectacular | OpenAPI en `GET /api/schema/` |
| Base | PostgreSQL 16 | Integridad, índices parciales y JSON |
| Bus | Redis 7 | Órdenes, eventos, caché y límite de peticiones. Sin Celery. [ADR 0007](adr/0007-ejecucion-sin-celery.md) |
| Correo de desarrollo | Mailpit 1.27 | SMTP interno y buzón visible. No entrega a internet |
| Auth | Sesión de Django y CSRF | Sin JWT. [ADR 0008](adr/0008-usuario-por-correo-y-sesion.md) |
| Niveles | Filas en PostgreSQL | Precio, topes y menús. [ADR 0009](adr/0009-niveles-de-suscripcion.md) |
| Cliente | React, TypeScript y Vite | [ADR 0003](adr/0003-frontend-react-typescript.md) |
| Editor | CodeMirror 6 | [ADR 0004](adr/0004-editor-codemirror-6.md) |
| Diagrama del editor | React Flow | Solo dibuja. Las posiciones salen de `frontend/src/diagram/layout.ts` |
| Bloques | Blockly | Serializa JSON. El adaptador construye el AST existente |
| Borde | Nginx 1.27 | Un origen. `proxy_buffering off` en `/api` |
| Proceso web | Gunicorn | Sirve Django. Reenvía el SSE |

Ajustes: `server/config/settings/base.py`, `development.py`, `test.py` y `production.py`. Los secretos entran por el entorno. `.env.example` no tiene valores de un servidor.

Calidad: Black, Ruff y mypy en el núcleo y en el servidor. pytest y pytest-django contra PostgreSQL. En el cliente, TypeScript, ESLint y Vitest.

## 5. Directorios

```text
fcdesign/
├── compose.yaml
├── deploy/
│   ├── web.Dockerfile
│   ├── web-entrypoint.sh      migra y arranca Gunicorn
│   ├── runner.Dockerfile
│   ├── frontend.Dockerfile
│   ├── nginx/desarrollo.conf
│   └── redis/                 redis.conf y users.acl
├── runner/                    protocolo y worker. No importa Django
├── language_core/             lexer, parser, semántica, intérprete, depurador,
│                              dialect.py, flowchart.py, stdlib.py, translate.py,
│                              block_adapter.py, block_import.py y pseudocode.py
├── local_host/                intérprete en la máquina para la aplicación de escritorio
├── desktop/                   ventana Tauri, proxy de la API y empaquetado
├── server/
│   └── apps/
│       ├── accounts/          usuario, perfil, sesión, confirmación y restablecimiento
│       ├── projects/          proyectos, carpetas, algoritmos, versiones y enlaces
│       ├── executions/        ejecuciones del editor y SSE
│       ├── flowcharts/        API del grafo
│       ├── editor/            preferencias
│       ├── language/          perfiles y palabras clave
│       ├── classroom/         comunidades, cada una de una materia
│       ├── chat/              mensajes por materia y grupo, y su duración
│       ├── exams/             exámenes, preguntas, intentos, calificación, avisos,
│       │                      importación y exportación
│       ├── learning/          ruta, banco, autoría, intentos, práctica y avance
│       └── audit/
└── frontend/src/
    ├── auth/                  alta, entrada, recuperación y enlace de confirmación
    ├── subjects/              pantalla de materias y botón Materias
    ├── chat/                  pantalla de mensajes
    ├── exams/                 pantalla de exámenes, del docente y del alumno
    ├── erd/                   editor entidad-relación de Bases de datos
    ├── uml/                   editor de diagrama de clases de Programación orientada a objetos
    ├── foreign/               editor de Lenguajes y sus sugerencias
    ├── workbench/             banco de trabajo y comunidades
    ├── learning/              laboratorio
    ├── compose/               armar diagrama
    ├── diagram/               figuras, posiciones, SVG, PNG y PDF
    ├── editor/                CodeMirror
    ├── dialect.ts             grafías de las palabras reservadas
    ├── i18n.tsx               textos de la interfaz en español y en inglés
    └── shell/                 nombre, perfil, puntos y puesto
```

## 6. Módulos

| Módulo | Ubicación | Responsabilidad |
| --- | --- | --- |
| Núcleo | `language_core` | Léxico, sintaxis, semántica, interpretación, depuración, diagrama, traducción a otros lenguajes, grafías en inglés y paso entre bloques y texto |
| Anfitrión local | `local_host` | Validar, traducir, ejecutar y depurar en la máquina de la aplicación de escritorio. No abre PostgreSQL |
| Escritorio | `desktop/` | Ventana Tauri. Arranca el anfitrión local y, en un paquete publicado, proxifica `/api` |
| accounts | `server/apps/accounts` | Correo como identificador, confirmación, sesión y recuperación |
| projects | `server/apps/projects` | Proyectos, carpetas, algoritmos, versiones, papelera y enlaces |
| diagrams | `server/apps/diagrams` | Diagramas de clases de Programación orientada a objetos |
| executions | `server/apps/executions` | Una ejecución por algoritmo, eventos persistidos de consola y canal SSE |
| flowcharts | `language_core/flowchart.py` y `server/apps/flowcharts` | Grafo sin coordenadas, y la API que lo entrega |
| editor | `server/apps/editor` y `frontend/src/editor` | Preferencias en el servidor. El editor es del cliente |
| language | `server/apps/language` | Perfiles persistidos y la lista de palabras que consume el cliente |
| classroom | `server/apps/classroom` | Comunidades, cada una de una materia. Sin actividades ni entregas |
| chat | `server/apps/chat` y `frontend/src/chat` | Conversaciones, mensajes, lectura y duración de los mensajes |
| exams | `server/apps/exams` y `frontend/src/exams` | Exámenes, preguntas, alumnos elegidos, intentos, respuestas, calificación automática y manual, avisos, CSV de notas, importación y exportación |
| learning | `server/apps/learning` y `frontend/src/learning` | Rutas, retos, intentos, práctica libre, banco y avance |
| audit | `server/apps/audit` | Alta, confirmación, sesión, enlaces, borrado y ejecución |
| runner | `runner/` | Proceso que consume Redis y llama al núcleo |

El parser y el intérprete no son aplicaciones Django. [ADR 0002](adr/0002-nucleo-independiente-de-django.md).

## 7. Cliente

`App` pide la cookie CSRF y después `GET /api/v1/auth/me/`. Sin sesión muestra `AuthScreen`. Al entrar lee `GET /api/v1/preferences/` para aplicar el tema y el idioma. El administrador va a su pantalla. Una cuenta sin navegador, fuera de la aplicación de escritorio, ve solo su cuenta. El alumno y el docente llegan a `SubjectHome`.

`SubjectHome` muestra «Elige una materia» y cuatro tarjetas, en `frontend/src/subjects/catalog.ts`. **Fundamentos** (pseudocódigo, diagrama de flujo y Nassi-Shneiderman), **Bases de datos** (diagrama entidad-relación con notación de Chen) y **Programación orientada a objetos** (diagrama de clases) se abren con **Entrar**. **Ingeniería de software** dice «Todavía no se abre.» Una tarjeta solo se abre si el nivel tiene `subject_{materia}` en verdadero; si no, dice «Tu nivel no incluye esta materia.» Ingeniería de software nace apagada en las semillas, así que hoy muestra ese texto. Arriba están el logotipo, la identidad con solo los días que faltan para pagar (un guion si no hay fecha), **Exámenes**, **Unirme**, **Mensajes** y, para un docente con la función `communities`, **Comunidades**. Exámenes aparece si el nivel tiene `exams_{materia}` en alguna materia, y Mensajes si tiene `chat_{materia}`. Exámenes lleva el número de avisos sin leer: «Exámenes · 2». Exámenes, Mensajes y Comunidades se abren desde ahí con «Volver a las materias». Dentro de una materia, el botón **Materias** regresa a esta pantalla. Está en el banco de trabajo, el laboratorio, Armar diagrama, Lenguajes, Comunidades y Bases de datos. Cerrar la sesión también vuelve a las materias en el siguiente ingreso.

Fundamentos abre el banco de trabajo, el laboratorio o armar diagrama. Las tres pantallas comparten la cuenta. Volver al editor conserva el algoritmo que estaba abierto. El banco de trabajo conserva **Unirme** y **Comunidades**. Programación orientada a objetos también muestra **Unirme**, **Lenguajes**, **Laboratorio** si el nivel lo incluye y, para el docente, **Comunidades**. El laboratorio de esa materia tiene Ruta, Banco, Rutas y Avance, sin Práctica libre. El banco y las rutas son solo de esa materia. Al entrar, el alumno ve dos rutas de sistema: **De básico a avanzado**, con 56 retos de casos de uso a archivos, y **Práctica de concurso**, con 21 problemas de código calificados con tres casos. Esos retos dejan el lenguaje abierto. En un reto de construir, el docente elige diagrama, código o ambos. El diagrama puede ser de casos de uso o de clases. Si pide código, puede fijar el lenguaje o dejarlo abierto: entonces el alumno elige Python, JavaScript, TypeScript, Java, C, C++ o C#. Los casos comparan la salida de ese código.

**Lenguajes** aparece, entre Actualizar y Laboratorio, solo si el nivel incluye la función `languages`. La semilla la deja apagada y el administrador la enciende. La ventana no usa el pseudocódigo. Cada lenguaje trae sus palabras en inglés. **Validar** revisa el código sin ejecutarlo y no gasta ejecuciones del día: `POST /api/v1/languages/check/`, con tope de 30 peticiones por minuto; al pasarlo responde «Demasiadas solicitudes. Espera un momento.» En el navegador, Ejecutar corre en el servidor. `POST /api/v1/languages/` exige esa función. En el compose de desarrollo, Django llama a `local_host.browser_host` en `127.0.0.1:8766`, que Gunicorn arranca y que no se publica. En el servidor público, `TRAZA_LANGUAGE_HOST=0`: Gunicorn no arranca ese proceso y Django llama a `http://languages:8766`. Ese contenedor está en una red interna, sin salida, con disco de solo lectura. Node, Java y .NET se instalan al construir la imagen. C, C++ y Python usan gcc y el Python de la imagen. Si no responde, la API dice «Lenguajes no está disponible.» En la aplicación de escritorio corre en la máquina. Si el compilador ya está, se usa; si no, se descarga el que publica `/runtimes/manifest.json` y se escribe en disco. Si no hay espacio, responde que no se pudo instalar. C y C++ usan el compilador de la máquina; si no está, el manifiesto publica Zig. Una lectura detiene el programa hasta que se envía el dato. Desde esa ventana se puede pasar el código a un reto de construir abierto. Pegar en ese editor sigue el bloqueo del docente y la función `paste` del nivel.

El código de Lenguajes se guarda en la cuenta como programa: `languages.LanguageProgram`, de `languages.0001`, con dueño, nombre (120 caracteres), lenguaje y fuente. El nombre no se repite entre los programas del mismo dueño y lenguaje: «Ya tienes un programa con ese nombre en este lenguaje.» Un programa admite hasta 256 KB y una cuenta hasta 300: «Llegaste al máximo de programas guardados.» A la izquierda, **Mis programas** lista los guardados, con la etiqueta del lenguaje y una × que borra después de confirmar. **Ocultar programas** pliega esa columna. Debajo están **Nombre del programa**, **Guardar como nuevo** y **Nuevo programa**. Con un programa abierto, la barra dice «Abierto: {nombre}» y el estado: Guardando, Cambios sin guardar o Guardado. Los cambios se guardan solos a los 3 segundos, o con **Guardar cambios**. Abrir otro programa con cambios sin guardar pregunta antes. **Guardar archivo** y **Abrir archivo** siguen moviendo un archivo del equipo. A la derecha, **Algoritmos** muestra en solo lectura un algoritmo de pseudocódigo de un proyecto, para traducirlo a mano; el docente elige ahí también un grupo y un alumno. En Programación orientada a objetos, **Lenguajes** abre la misma ventana y, a la derecha, **Diagrama de clases** elige un diagrama propio; el docente elige **Mis proyectos** o un grupo y un alumno, y ve el diagrama en solo lectura. Los separadores cambian el ancho de las columnas y, en la vista compacta, **Programas**, **Código** y **Algoritmo** cambian de panel.

Un docente con la función `communities` ve **Programas de alumnos**: elige el **Grupo** y el **Alumno**, y abre un programa en solo lectura: «{nombre} de {alumno}. Solo lectura; puedes ejecutarlo.» **Volver a mi código** regresa a lo suyo. `GET /api/v1/classroom/students/{id}/programs/` solo responde si el alumno está en una comunidad del docente.

El editor de Lenguajes es `frontend/src/foreign/ForeignEditor.tsx`, sobre CodeMirror. Mientras se escribe sugiere funciones, métodos, clases, propiedades, constantes y espacios de nombres del lenguaje elegido, cada uno con su firma y una línea de ayuda. Después de un punto ofrece los miembros del tipo que reconoce. No sugiere dentro de una cadena ni de un comentario. Una llamada se inserta con los paréntesis y el hueco del argumento marcado. Tab acepta la sugerencia; si no hay, salta al hueco siguiente; si tampoco, indenta. Mayús+Tab vuelve atrás. Después de una línea que termina en `{`, `(` o `[`, o en `:` en Python, la siguiente entra un nivel; al cerrar, sale. El catálogo está en `frontend/src/foreign/catalog.ts` y vive en el navegador: sugerir no llama al servidor.

El pie de todas las pantallas dice «© {año} R&J Integra Soluciones Tecnológicas. Todos los derechos reservados.»

Con la sesión abierta, `frontend/src/shell/ReloadGuard.tsx` intercepta F5, Ctrl+R y Cmd+R, con o sin Mayús, y pregunta «¿Recargar la página?»: recargar regresa al inicio y pierde lo que no está guardado, como el código que se escribe, el diagrama que se arma o el reto en curso. **Seguir aquí** queda elegido; **Recargar** recarga. Escape o un clic fuera cierran el aviso. El botón de recargar del navegador y cerrar la pestaña no se pueden interceptar así: en el navegador muestran el aviso propio del navegador. En la aplicación de escritorio solo queda el de las teclas.

En una pantalla de hasta 980 píxeles de ancho, el banco de trabajo, Armar diagrama, el lienzo de bloques del laboratorio y Comunidades pasan a la vista compacta. Antes el corte era de 720, 820 o 900 píxeles según la pantalla. Hay ajustes extra hasta 540 píxeles y para un teléfono en horizontal, de hasta 520 píxeles de alto. En Comunidades, la vista compacta muestra primero la lista; **Nueva comunidad** abre el formulario, elegir una comunidad abre su detalle y **Volver a las comunidades** regresa.

Una cuenta nueva nace con `browser_allowed` en verdadero en su suscripción, aunque el nivel lo tenga en falso. El administrador puede apagarlo para esa cuenta.

Ejecutar, depurar, la práctica, comprobar un reto y arrancar un lenguaje cobran una ejecución del día. Si el tope se acabó, la respuesta es 403 `plan_limit`: «Ya usaste las ejecuciones de hoy.» La barra del editor lo avisa antes, y la identidad muestra las que quedan, o ∞ si el nivel no tiene tope. En la aplicación de escritorio la ejecución sigue en la máquina, pero el cupo se descuenta en el servidor. Un ciclo del pseudocódigo se corta a 100 000 instrucciones o a 5 segundos, y **Detener** lo corta antes. En Lenguajes, **Detener** cierra el programa. Ese programa también se corta si pasa su tiempo, y no puede haber más de 6 a la vez. Una sesión de lenguaje abandonada se cierra a los 3 minutos.

El cliente no ejecuta el pseudocódigo del editor. Validar, ejecutar y depurar pasan por el servidor, para que el resaltado no contradiga al intérprete. La lista de palabras sale de `GET /api/v1/language/keywords/`, generada por `grammar.py`. `frontend/src/dialect.ts` muestra la grafía del idioma de la cuenta. Los textos de pantalla viven en `frontend/src/i18n.tsx`.

Al escribir, el editor ofrece la instrucción. Enter o Tab aceptan la fila elegida e insertan la estructura, con la palabra reservada ya escrita y el hueco marcado: nombre, expresión, condición o cuerpo. Tab salta al hueco siguiente y Mayús+Tab al anterior. Si el punto y coma es opcional, la plantilla no lo pone. La grafía del otro idioma también abre la misma plantilla, a partir de la segunda letra. Las funciones de la biblioteca y el resto de palabras se ofrecen al lado, sin plantilla. En solo lectura, el repaso de un alumno, no hay lista. El código está en `frontend/src/editor/snippets.ts`.

Armar diagrama es distinto: el modelo de figuras vive en el navegador (`frontend/src/compose/model.ts`) y el texto se calcula ahí. Al abrirlo en el editor, el fuente pasa a ser un algoritmo y a partir de ese momento manda el núcleo.

**Actualizar**, en el banco de trabajo y en el laboratorio, vuelve a pedir los datos de la cuenta. En el editor suelta el borrador que aún no se guardó y cierra el canal de la ejecución en curso. La misma cuenta no puede estar abierta en otro equipo: el segundo ingreso responde `session_open`.

## 7.1 Aplicación de escritorio

`desktop/` es una ventana Tauri 2, versión `0.2.0`, identificador `app.traza.desktop`. Al abrir arranca `local_host` en `127.0.0.1`, en un puerto libre, con un token que solo conoce esa ventana. El anfitrión anuncia origen y token por la salida estándar. La ventana los recibe en `window.__TRAZA_LOCAL__`.

Validar, traducir, el diagrama, ejecutar, depurar y las pasadas del laboratorio van a ese proceso. Usan el mismo `language_core` que el runner. No pasan por Redis ni por Gunicorn.

La cuenta, los proyectos y el resto de `/api/v1/` siguen en Django. En un paquete publicado, `__TRAZA_DESKTOP_PROXY__` es verdadero y el comando `server_fetch` reenvía solo rutas que empiezan por `/api/` a `POST /local/v1/proxy`. El origen de esa API es `TRAZA_API_ORIGIN`. Si no está definida, o está vacía o solo tiene espacios, el lanzador usa `https://fcdesign.aulivana.com`. Contra un origen HTTPS el proxy verifica el certificado y, en las peticiones que cambian estado, pone `Origin` y `Referer` de esa API, porque Django rechaza una escritura por HTTPS sin ellos. Si la API responde con un error, la ventana recibe ese estado y su cuerpo, y la pantalla muestra el mensaje del servidor. En depuración el proxy queda apagado y Vite, en el puerto `5174`, habla con la API como el navegador.

Descargar un archivo en la aplicación abre el diálogo de guardar del sistema. En Windows y en Linux un enlace de descarga sobre un blob no deja el archivo. El comando es `save_download`, en `desktop/src-tauri/src/save.rs`, y admite hasta 25 MB. Cancelar el diálogo no guarda nada. Si no se puede escribir, la pantalla dice que no se pudo guardar el archivo. En el navegador la descarga sigue siendo la del propio navegador.

El esquema `Aulivana-FCDdesign:` abre la ventana y entrega el enlace de confirmación o de restablecimiento. `TRAZA_UPDATE_URL`, si existe, apunta a un manifiesto con `version` y `url`. Un paquete más nuevo se descarga aparte. No se borra el directorio de datos de la persona.

El empaquetado está en `.github/workflows/desktop.yml` y se lanza a mano. Cubre Windows x64 y ARM, Mac M e Intel, y Linux x64 y ARM. `desktop/scripts/sign.sh` firma cuando hay certificado. En macOS esa firma evita que el sistema marque el paquete como dañado. `desktop/scripts/freeze_host.py` borra el binario anterior antes de copiar el nuevo: macOS cierra un binario firmado que se sobrescribe en el mismo archivo.

## 7.2 Traducción

`translate_source` compila con el perfil del algoritmo. Sin errores, emite una traducción por lenguaje: Python (`.py`), JavaScript (`.js`), TypeScript (`.ts`), Java (`.java`), C (`.c`), C++ (`.cpp`) y C# (`.cs`). Los comentarios del fuente se colocan junto a la sentencia que acompañan. Los identificadores que chocan con una palabra del destino se renombran.

`Segun` usa `match` en Python y `switch` en el resto cuando el tipo lo permite. Un real no entra en el `switch` de Java, C, C++ ni C#. Una cadena no entra en el de C ni C++. Un lógico no entra en el de Java. Esos casos salen como una cadena de `Si`. Cada caso lleva un corte para no continuar en el siguiente.

`Mientras` es `while`. `Repetir` es `do`/`while` con la condición negada, salvo en Python, que usa `while True` y `break`. `Para` incluye los dos extremos. El paso constante elige la comparación. Si el paso no se conoce al traducir, la prueba mira su signo. En Python el extremo de `range` se ajusta para que el último valor entre.

La prueba `language_core/tests/test_translate.py` compara la salida de Python, y la de C cuando el compilador está, con la del intérprete.

## 8. Cuenta y correo

`accounts.User.email` es el `USERNAME_FIELD`. `email_confirmed` nace en falso cuando `TRAZA_EMAIL_CONFIRMATION=1`, que es lo que define el compose. El alta crea la cuenta, siembra los ejemplos 1 a 13 y envía el enlace. No llama a `login`.

```mermaid
sequenceDiagram
    participant U as Navegador
    participant W as Django
    participant M as Mailpit

    U->>W: POST /api/v1/auth/register/
    W->>W: Crea la cuenta con email_confirmed en falso
    W->>M: SMTP, enlace con uid y token
    W-->>U: pending_confirmation y la dirección del buzón
    U->>M: Abre el mensaje en el puerto 8025
    U->>W: GET /api/v1/auth/confirm-email/open/?confirmar&token
    W->>W: Marca el correo en la base compartida
    W-->>U: Redirige a /?correo=confirmado, sin abrir sesión
    U->>W: POST /api/v1/auth/login/ con correo y contraseña
```

El enlace del correo es `GET /api/v1/auth/confirm-email/open/` en `TRAZA_PUBLIC_ORIGIN`, con `confirmar` y `token`. Solo confirma: deja `email_confirmed` en verdadero, no abre una sesión y redirige a `/?correo=confirmado`, que dice «El correo quedó confirmado. Entra con tu correo y tu contraseña.» Antes el enlace abría la sesión. Si lo abría otro navegador, como el del correo en el celular o el revisor de enlaces del servidor de correo, esa sesión ocupaba la única de la cuenta y el alumno no podía entrar en 30 minutos. El token deja de servir cuando el correo pasa a confirmado. Entrar antes de eso responde `email_unconfirmed`. La aplicación también acepta `POST /api/v1/auth/confirm-email/` al abrir `/?confirmar=`; tampoco abre sesión. Reenviar usa `POST /api/v1/auth/confirm-email/resend/` y, si la cuenta sigue pendiente, manda otro mensaje. Repetir el alta con un correo que ya existe responde «Ese correo ya está registrado.», esté o no confirmado, y no cambia la contraseña. `accounts.0008` impide dos correos que solo se distingan por mayúsculas. `accounts.0009` pasó a minúsculas, y sin espacios, los correos ya guardados; si la versión en minúsculas ya existía, deja ese correo como estaba. Una cuenta nueva se guarda así desde `create_user`. Entrar, recuperar la contraseña y la búsqueda de la cuenta por correo no distinguen mayúsculas, así que una cuenta vieja con mayúsculas sigue entrando.

Las cuentas creadas antes de esta columna, y las de la máquina sin la variable, quedan confirmadas. El restablecimiento de contraseña usa el mismo SMTP. En las pruebas el buzón es el de memoria y la confirmación está apagada, así el alta de la suite sigue entrando al momento.

`compose.servidor.yaml` no levanta Mailpit ni Vite. Nginx termina TLS en `https://fcdesign.aulivana.com`, redirige el puerto 80 y sirve la página ya construida. Django arranca con `config.settings.production`: cookies `Secure`, HSTS de una hora y orígenes `https://`. El correo sale por Gmail. Las claves salen del `.env` de la carpeta. Los lenguajes del navegador corren en el servicio `languages`, no en el proceso de Gunicorn. El procedimiento de esa instancia está en [instalacion-aws.md](instalacion-aws.md).

`accounts.SignupPolicy` es una sola fila. El administrador elige si el alta muestra alumno, docente o los dos. `GET /api/v1/auth/signup/` es público. `PATCH` es solo del administrador. Si un tipo está apagado, el formulario no lo ofrece y `POST /api/v1/auth/register/` lo rechaza. Los dos nacen encendidos.

`config.settings.production` exige `EMAIL_HOST` además de `TRAZA_RUNNER=redis` y `REDIS_URL`. Mailpit no es ese servidor: solo guarda el correo de esta máquina.

`PATCH /api/v1/auth/me/` cambia el nombre visible, la foto y la contraseña. La foto es JPG o PNG, de 32 bytes a 120 KB, y se guarda en `accounts.Profile`. El tipo de cuenta no se cambia ahí. Para cambiar la contraseña hace falta la actual; la sesión sigue abierta.

## 8.1 Niveles

El alta asigna el plan `gratis` del tipo elegido. `TRAZA_SIGNUP_PLAN` puede nombrar otro código; las pruebas lo ponen en `premium` para conservar el comportamiento anterior de la suite. El valor real, en `config.settings.base`, es `gratis`.

La semilla deja cuatro filas. El navegador nace apagado en las cuatro. Gratis de alumno: 2 proyectos, 5 códigos, editor, validar, ejecutar, laboratorio, ruta y práctica. Gratis de docente: 3 proyectos, 10 códigos, y además ver diagrama y el avance. Premium de cada tipo enciende el resto de menús de ese tipo, sin tope de proyectos ni de códigos, a 0 centavos y 30 días, para que el administrador fije el precio. Cada nivel nace con 3 ejecuciones al día. El administrador puede subir ese número, con mínimo 3, o dejar el campo vacío para quitar el tope. `billing.0003` guarda el contador del día en `DailyExecution`. Un nivel nuevo se agrega en `POST /api/v1/billing/plans/` y nace con las funciones apagadas y con 3 ejecuciones.

`GET /api/v1/auth/me/` ya devolvía la cuenta. Ahora incluye `plan`, `access` y `usage`. No hay otra petición para saber qué está permitido. Al volver el foco a la ventana se repite esa misma lectura, como ya se hacía para la traducción.

Si el navegador efectivo es falso, una petición que no trae `X-Aulivana-FCDdesign-Client: desktop` puede iniciar sesión y leer o cambiar la cuenta, y recibe 403 en el resto de `/api/v1/`. El valor efectivo es el del nivel, salvo que la suscripción de esa cuenta tenga `browser_allowed` en verdadero o falso. La aplicación de escritorio marca esa cabecera. En un paquete publicado la pone el proxy de `local_host`; en depuración la pone el cliente porque ya está dentro de la ventana. El motor local guarda el `access` de esa respuesta y no vuelve a preguntar al servidor al validar, traducir, ejecutar o depurar.

Traducir y pegar siguen pudiendo apagarse por comunidad. El nivel es el techo: si el plan los tiene apagados, la comunidad no los enciende.

Las funciones se agrupan por materia. `billing.0004` agregó `subject_fundamentos`, `subject_bases`, `subject_objetos`, `subject_software` y `nassi`: a los niveles que ya existían les puso Fundamentos y Bases de datos encendidas, las otras dos apagadas, y `nassi` con el mismo valor que tenía `compose`. `billing.0005` repartió Exámenes y Mensajes en `exams_{materia}` y `chat_{materia}`, una clave por materia, con el valor del interruptor único anterior, y quitó ese interruptor. Las semillas nuevas: los dos gratis entran a Fundamentos, a Bases de datos y a Programación orientada a objetos, tienen Exámenes y Mensajes en las cuatro materias y `nassi` apagado. Los dos premium encienden todo salvo `languages` y `subject_software`. `billing.0008` enciende `subject_objetos` en los niveles que ya existían. **Armar Nassi-Shneiderman** pregunta `nassi`, ya no `compose`.

La API pregunta lo mismo. `ensure_subject` responde 403 `plan_forbidden` «Tu nivel no incluye esta materia.» al crear una comunidad en esa materia, al cambiarla a esa materia, al abrir los mensajes de esa materia y al crear un examen. `ensure_menu` responde 403 `plan_forbidden` «Tu nivel no incluye esta función.» si falta `exams_{materia}` o `chat_{materia}`. El middleware deja pasar `/api/v1/exams` si el nivel tiene Exámenes en alguna materia, y `/api/v1/chat/` si tiene Mensajes en alguna; el servicio revisa después la materia concreta. Las listas de exámenes, de avisos y de exámenes del alumno solo traen las materias con Exámenes. Las listas de materias de Comunidades, Mensajes y Exámenes muestran solo las que el nivel permite, más la que ya tenía la comunidad.

El administrador entra por el navegador a `/api/v1/billing/`. Su pantalla tiene tres pestañas: **Niveles**, **Cuentas** y **Acceso**. Acceso reúne las altas abiertas y la duración de los mensajes. En Niveles, cada nivel muestra cuántas funciones tiene encendidas. Al abrirlo define precio, moneda, días, navegador, topes y funciones. Las funciones se eligen por materia, con una pestaña para Fundamentos, Bases de datos, Programación orientada a objetos, Ingeniería de software y En todas las materias. Cada pestaña muestra cuántas están encendidas, el interruptor «Puede entrar a esta materia» y los grupos Menús, Editor y diagramas, Laboratorio y Aula, cada uno con **Todas** y **Ninguna**. En Cuentas asigna un nivel a una cuenta. Puede bloquear una cuenta que no sea de administrador: se cierra su sesión y el ingreso responde «Esta cuenta está bloqueada.» `GET /api/v1/billing/sessions/` lista las sesiones que siguen vivas, también las que ya no tienen la pantalla abierta. Cada fila trae `present` y `frees_at`, que es el último uso más 30 minutos; la respuesta cuenta en `count` las que están en pantalla y en `held` las que solo retienen la sesión. La columna Estado dice «En pantalla» o «Sin pantalla · se libera a las {hora}». **Cerrar sesión** pide confirmación y llama a `DELETE /api/v1/billing/sessions/{user_id}/`: la cuenta puede volver a entrar desde otro equipo al momento y la auditoría anota `auth.session_closed`. El administrador no cierra la suya así: «Para cerrar tu propia sesión usa Salir.» No usa el editor ni el laboratorio. No es `is_staff`: `/admin/` de Django sigue siendo otra puerta.

```bash
cd server && python3 manage.py create_admin --email admin@ejemplo.test --password 'una-clave-larga'
```

La contraseña pasa por el hasher. Un `INSERT` con la clave en claro no serviría para entrar.

Una función de menú que todavía no existe se declara en `apps/billing/catalog.py`, con su grupo (`subjects`, `menus`, `editor`, `lab` o `classroom`) y su materia, o `shared` si vale en todas. La pantalla de niveles muestra el interruptor en esa pestaña y ese grupo. Cada plan guarda el valor en `features`. El menú y la API preguntan la misma clave.

## 9. Compilación e interpretación

```mermaid
flowchart LR
    src[Código fuente]
    lex[Léxico]
    par[Sintaxis]
    ast[AST]
    sem[Semántica]
    interp[Intérprete]
    out[Salida, diagnósticos y eventos]

    src --> lex --> par --> ast --> sem --> interp --> out
```

Validar termina en la semántica. Ejecutar empieza si no hay diagnósticos de severidad `error`. Las advertencias no bloquean.

```mermaid
sequenceDiagram
    participant U as Navegador
    participant A as Django
    participant R as Redis
    participant K as runner
    participant C as language_core

    U->>A: Ejecutar o depurar
    A->>A: Sesión, tamaño y límite de peticiones
    A->>R: Orden
    R->>K: La orden
    K->>C: Léxico, sintaxis, semántica, recorrido
    C-->>K: Eventos
    K->>R: Publica
    R->>A: El canal
    A-->>U: SSE
    U->>A: Leer, paso, pausa o detener
    A->>R: Orden de control
```

En la máquina, Django llama a `language_core` y emite el SSE. No hay Redis en ese camino. En la ventana de escritorio llama `local_host`, también sin Redis. El laboratorio usa el mismo sobre y, en contenedores, el mismo bus. Una pasada del laboratorio no escribe `executions.Execution`: el intento vive en `learning`.

## 10. Fronteras

```mermaid
flowchart TB
    subgraph cliente [Navegador]
        ui[Tres pantallas]
    end
    subgraph borde [Red web]
        dj[Django]
        db[(PostgreSQL)]
        mail[Mailpit]
    end
    subgraph bus [Redis]
        redis[(claves traza)]
    end
    subgraph aislado [Red isolated]
        core[language_core en runner]
    end

    ui -->|cookie y CSRF| dj
    ui -->|buzón, otro puerto| mail
    dj --> db
    dj -->|SMTP| mail
    dj --> redis
    redis --> core
    core --> redis
```

El runner no abre SMTP ni PostgreSQL. El detalle del contenedor está en [ejecucion.md](ejecucion.md).

## 11. Laboratorio

El camino del editor es texto → AST. El del laboratorio es bloques → AST → texto, validación, diagrama y ejecución. El adaptador está en `language_core/block_adapter.py`. La impresora, en `pseudocode.py`. Abrir un `.txt` en la práctica libre usa `block_import.py` y el parser del editor.

La ruta de sistema Fundamentos publica treinta y cuatro retos: clasificar, ordenar, construir y predecir, con `Si`, `Mientras`, `Segun`, `Para`, `Repetir`, arreglos y funciones. La ruta Práctica de concurso publica cincuenta problemas de creación de código, con varios casos de entrada y salida para calificarlos. Un docente ve el avance de las cuentas de sus comunidades, arma rutas propias, toma retos del banco y los asigna a una comunidad o a un alumno. También puede cargar retos desde un CSV y descargar los de un tipo. En el catálogo el archivo se llama `retos-clasificar.csv` (o `ordenar`, `construir`, `predecir`) e incluye el banco del sistema y los retos propios. En el concurso, `retos-construir-concurso.csv` trae los cincuenta problemas de creación. Un alumno no descarga ese archivo. La carga admite hasta 250 retos y 1 MB, entra solo al banco del docente y, si una fila falla, no se guarda ninguna. El formato está en [ejemplos-de-retos.md](ejemplos-de-retos.md). La práctica libre se guarda en `learning.Practice` y no aparece entre los algoritmos del banco de trabajo.

Un reto de construir con casos no se cierra hasta que la salida coincide con todos. Si falta uno, la respuesta es que todavía no coinciden todos los casos, y la pantalla muestra la salida esperada junto a la del alumno. El docente puede apagar **Validar con casos de entrada y salida**. Sin casos, **Probar** solo comprueba que el programa esté bien escrito y que no falte un bloque pedido, y no descuenta una ejecución. Después se guarda el lenguaje, sin comparar una salida, y se pasa a explicar. Al terminar, el alumno ve su respuesta: el pseudocódigo y, si armó con bloques o con el diagrama, esa misma forma. El docente ve esa respuesta en el avance aunque el intento siga abierto. Un caso admite hasta 120 entradas; las entradas vacías están permitidas. La salida esperada de un caso admite hasta 100 000 caracteres.

El enunciado de un reto admite Markdown, hasta 200 000 caracteres. En el formulario del docente, **Negrita**, **Cursiva**, **Título**, **Lista**, **Código**, **Imagen** y **Subir texto** escriben la marca en el cuadro. Pegar desde una página o un documento convierte el HTML en Markdown. **Subir texto** agrega un `.md`, `.markdown` o `.txt` al final. Debajo, «Así lo verá el alumno» muestra el resultado. `frontend/src/learning/promptMarkdown.ts` lo dibuja con un subconjunto propio: títulos de uno a tres `#`, párrafos, saltos de línea, listas con viñeta o numeradas, negrita, cursiva, código en línea y en bloque, enlaces e imágenes. No interpreta HTML: lo escapa. Un enlace o una imagen solo se dibuja si la dirección es `https://` o una imagen guardada del reto. El enunciado se ve igual en el reto, en el banco y en el trabajo de un reto que abre el docente. En el reto, si trae una imagen, un título o más de 700 caracteres, la caja del enunciado se abre con 380 píxeles de alto en lugar de 168.

**Imagen** sube un JPG, PNG, GIF o WEBP de hasta 1.2 MB a `POST /api/v1/learning/figures/`, como `data:` en base64, e inserta `![Imagen](/api/v1/learning/figures/{id}/)`. Solo un docente sube. `apps/learning/figures.py` revisa el tipo, la firma de los primeros bytes y el tamaño, y la guarda en `learning.ChallengeFigure`, de `learning.0020`, dentro de PostgreSQL. Al guardar el reto, las imágenes que nombra el enunciado quedan ligadas a ese reto. `GET /api/v1/learning/figures/{id}/` la entrega a su dueño o, si el reto está publicado, a cualquier cuenta con sesión, con `nosniff` y caché privada de un día. Una imagen subida que el reto nunca nombra queda sin reto.

En Armar diagrama, el panel de la figura queda arriba de la caja de figuras. Ahí se escriben los valores de `Escribir` (hasta 12), los destinos de `Leer`, el tiempo de `Esperar` y, en `Dimension`, el nombre y el tamaño. Al elegir una figura de la lista, o mientras se arrastra, el hueco entre figuras pasa de 22 a 56 píxeles para poder soltarla. Al soltar, se vuelven a juntar. **Armar Nassi-Shneiderman** abre el mismo algoritmo en otro dibujo: `Si` parte el bloque en dos columnas, los ciclos encierran el cuerpo y `Según` abre una columna por caso. El borrador de cada estilo se guarda aparte en el navegador. En el reto, el alumno cambia el alto del enunciado, de los casos y de la ayuda, y el ancho del editor. La campana, solo del alumno, consulta las rutas al entrar, cada 60 segundos y al volver a la ventana. Todas las campanas abiertas comparten una sola consulta, y al volver a la ventana solo se repite si el dato tiene más de 10 segundos. Un reto que no estaba y no está terminado sale como nuevo. Uno que estaba retirado, programado o cerrado y pasa a disponible sale como habilitado. **Marcar como vistos** los quita. Esa lista vive en el navegador.

Al agregar un reto a una ruta, el docente filtra por tipo: Clasificar, Ordenar, Construir o Predecir. La lista que queda se parte en Tus retos y Del catálogo. Todos muestra los dos grupos sin ese corte. La pantalla de rutas reparte datos, retos y asignación en paneles. En la asignación se marca toda una comunidad o se eligen alumnos uno a uno con casillas.

En el formulario del reto, **Se pide** marca qué etapas entran: comprensión, diseño, corrección, lenguaje, explicación y autonomía. Al quitar una, sus puntos pasan a Autonomía para que la suma siga en 100. El reto tiene que pedir al menos una etapa. Una etapa que no se pide no suma a la calificación y el alumno la omite. En la ruta, esas etapas quedan bloqueadas y solo se editan las ponderaciones de esa colocación. **Ponderación de la calificación** reparte la nota de 100. Esas cifras valen en esa ruta y no cambian el reto original. Si el reto no es de construir, lenguaje queda en 0. Si no se definen, un construir con casos usa 15, 20, 20, 20, 15 y 10. El resto usa 20, 25, 30, 0, 15 y 10. La migración es `learning.0017`. El intento guarda la nota al avanzar, aunque no esté cerrado; el alumno ve «Calificación hasta aquí» y el docente la ve en el avance. Si el alumno sigue en el mismo intento, esa nota se vuelve a calcular y reemplaza la anterior.

En cada colocación, **Intentos máximos** guarda `PathEntry.max_attempts`, de `learning.0022`: vacío es ilimitado; con valor, de 1 a 100. Cuenta todos los intentos del alumno en ese reto y esa ruta. Al agotarlos responde «Ya usaste todos los intentos de este reto.» y, si ya hubo uno, abre el anterior. La tarjeta de la ruta muestra «{usados} de {máximo} intentos». Intentos, historial, desbloqueo, puntos y el CSV de avance se acotan a la ruta: el mismo reto en dos rutas se califica por separado.

Si el plazo del reto ya cerró pero el alumno trabajó (nota, intento en curso o cerrado), el botón pasa a **Ver resultado**: cierra el intento abierto si hace falta y muestra el borrador o la solución guardados.

Un reto de construir con casos pide, después del pseudocódigo, el código de un lenguaje: Python, JavaScript, TypeScript, Java, C, C++ o C#. Se comprueban los mismos casos. Si falta uno, el reto no se cierra. El código de un lenguaje no tiene que repetir en la salida el dato que leyó. Ese cuadro es el mismo editor de Lenguajes, con colores, sugerencias e indentación. Pegar ahí sigue el mismo bloqueo del editor. En construir, **Validar** y **Ejecutar** acompañan a **Probar**; **Probar** en modo código o diagrama califica el texto directo y ya no convierte a bloques. El editor del reto usa el tema, el punto y coma y la base de índices de la cuenta. En la etapa Lenguaje, a la derecha quedan el enunciado y el pseudocódigo, con números de línea y resaltado, y se pueden ocultar.

Mientras el alumno escribe, el intento se autoguarda: `POST /api/v1/learning/attempts/{id}/build/` guarda el pseudocódigo, los bloques o el diagrama, y `POST .../language/` con `draft: true` guarda el código del lenguaje, sin calificar. La pantalla dice «Pseudocódigo autoguardado. Todavía no se comprobó con Probar.» o «Código autoguardado. Todavía no se comprobó con Probar.» Un intento nuevo recupera el borrador del abandono o de un intento previo si aún quedan cupos. El docente ve ese borrador en el avance.

Los puntos del reto se suman una vez, al terminarlo, en `Profile.points`. El puesto es cuántos perfiles tienen más puntos, más uno. La identidad de la barra muestra los puntos, el puesto, los días que faltan y las ejecuciones que quedan hoy. Si el nivel no tiene tope, ese último número es ∞.

El modelo y las fases están en [laboratorio-fase-0.md](laboratorio-fase-0.md). Cómo se llena un reto está en [ejemplos-de-retos.md](ejemplos-de-retos.md).

## 12. Comunidades

Una comunidad pertenece a un docente. Solo él la crea, la lista, la oculta y la borra. **Ocultar** deja `hidden` en verdadero: la comunidad sale de la asignación de rutas, del avance, de los exámenes, de los mensajes, de Unirme, de las listas de alumnos y de la selección de trabajos en los editores y en Lenguajes. En **Comunidades** queda en **Ocultas**, y **Mostrar** la vuelve a dejar visible. Mientras está oculta no se asignan retos a ese grupo ni a un alumno que solo esté en grupos ocultos. **Comunidades** abre su propia pantalla: desde el banco de trabajo, con Volver al editor; desde las materias, con Volver a las materias. A la izquierda se escribe el nombre, se elige la **Materia** y se crea. A la derecha están la materia, el código, los interruptores, la búsqueda por nombre o correo, el filtro de alumnos y las páginas de 15. La lista muestra la materia de cada una. `classroom.0005` agrega `subject`: `fundamentos`, `bases`, `objetos` o `software`. Las comunidades que ya existían quedaron en `fundamentos`, y una creación sin materia también. El docente la cambia con `PATCH /api/v1/communities/{id}/` y el campo `subject`; la auditoría lo anota como `community.subject`. La lista de materias solo ofrece las que el nivel del docente permite. Crear o mover una comunidad a otra materia responde «Tu nivel no incluye esta materia.» si el nivel no la tiene. El nombre es único entre las suyas de la misma materia, así que Programación 1 puede existir en Fundamentos y en Bases de datos. Hay un tope de 30 comunidades y de 200 personas. No puede agregarse a sí mismo. No se crean cuentas desde la comunidad.

Al crearla, `classroom.0004` guarda `join_code`: 6 caracteres de `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, sin I, O, 0 ni 1. El docente lo copia o pulsa **Nuevo código**; el anterior deja de servir. En el banco de trabajo, alumno y docente ven **Unirme**. Escriben ese código, sin que importen mayúsculas ni espacios, y `POST /api/v1/communities/join/` los agrega. Ese camino no pide la función `communities` del nivel. El dueño no entra al suyo. Quien ya está recibe que ya está. Una comunidad llena responde el tope de 200. Una cuenta de administrador no se une. La lista separa Alumnos y Docentes.

Cada alumno de la comunidad lleva un semáforo junto al nombre. `presence_of`, en `apps/accounts/guard.py`, lee la sesión de la cuenta: **Conectado** si la usó en los últimos 5 minutos; **Conectado sin actividad** si la sesión sigue viva y la pestaña respondió en los últimos 45 segundos, pero nadie la tocó en 5 minutos; **Sin conexión** si no hay sesión, si venció o si la pestaña dejó de responder. Los docentes de la lista no llevan semáforo. El detalle de la comunidad se vuelve a pedir cada 20 segundos mientras la pestaña está a la vista. Con la sesión abierta, la aplicación consulta `GET /api/v1/auth/me/` cada 10 segundos. Si la pestaña está oculta o nadie la tocó en 5 minutos, cualquier petición lleva `X-Traza-Presence: 1`: el servidor marca que la pestaña sigue abierta y no la cuenta como uso. Así una pestaña olvidada no retiene la sesión y, a los 30 minutos, otra máquina puede entrar.

La traducción de código nace habilitada en `classroom.Community.translation_enabled`. Pegar texto nace habilitado en `paste_enabled`. Las dos siguen la misma regla: el docente las apaga para la comunidad o para un alumno; el valor del alumno, si no es nulo, manda; cambiar el de la comunidad pone en nulo los ajustes de sus alumnos. Un docente siempre puede, si su nivel incluye la función. Un alumno que no está en ninguna comunidad también. Si está en varias y en una está apagada, no puede. Traducir responde 403 con `translation_disabled`. Pegar no llama al servidor: el editor del pseudocódigo, el de Lenguajes y el cuadro de código del reto dejan escribir y rechazan el pegado. El cierre automático de `(`, `[`, `{` y de las comillas cuenta como escritura, no como pegado. El nivel es el techo. Si el plan tiene la función apagada, la comunidad no la enciende.

**Vigilar salidas en exámenes y retos** nace apagado en `classroom.Community.focus_watch`, de `classroom.0007`. **Entrega automática** guarda `focus_limit`: Nunca, que es nulo, o «A la salida N», de 1 a 10. Cada alumno tiene su interruptor **Vigilar salidas** en `Membership.focus_watch`, con la misma regla que traducir y pegar: el valor del alumno, si no es nulo, manda, y cambiar el de la comunidad pone en nulo los de sus alumnos. Solo se vigila a un alumno. En un examen manda la comunidad del examen. En un reto, o en un ejercicio del editor, basta una comunidad donde se le vigile, y el límite es el menor de esas comunidades. Las reglas se toman al empezar el intento. `apps/classroom/focus.py` guarda en un JSON del intento cuántas veces salió, cuánto tiempo estuvo fuera, cuántas veces dejó la pantalla completa, cuántas intentó pegar, hasta 200 eventos y si se entregó solo.

El cliente, en `frontend/src/focus/`, pide pantalla completa al empezar y avisa: «Esta actividad registra cuando sales de la plataforma: cambiar de pestaña o de aplicación, salir de pantalla completa o intentar pegar.» Una pestaña oculta o una ventana sin foco cuenta como salida si dura más de 400 milisegundos. Solo las salidas cuentan para el límite; dejar la pantalla completa y pegar se anotan, nada más. Mientras el reto pide un dato o está ejecutando, la vigilancia se suspende: ese cambio de foco no cuenta como salida. La pantalla muestra «Salidas: N de L. A la salida L se entrega automáticamente.» y **Volver a pantalla completa**. Al llegar al límite, un examen se entrega con las respuestas que tenía y se califica; la auditoría anota `exam.focus_submit`. Un reto se cierra como abandonado con la nota «Se entregó automáticamente al salir de la plataforma.» El alumno ve «Se entregó automáticamente porque saliste de la plataforma {n} veces.» El docente ve el resumen en las calificaciones del examen, en la columna Salidas, y en el avance del laboratorio: «Salió 3 veces, 1 min 20 s fuera · dejó la pantalla completa 2 veces · intentó pegar 2 veces · se entregó automáticamente por las salidas».

En el banco de trabajo y en Lenguajes, un alumno vigilado también deja registro al abrir un algoritmo o un programa guardado. `classroom.ExerciseFocus`, de `classroom.0008`, guarda un registro por algoritmo o por programa. Ahí nunca se entrega nada: la barra del editor dice «Se registran tus salidas · Salidas: N», con **Pantalla completa**, y el docente lo ve junto a la calificación del ejercicio.

En el banco de trabajo, **Repaso** abre los proyectos de un alumno de sus comunidades. Primero se elige el **Grupo**, con Mis proyectos para volver a los propios, y después el **Alumno**, que dice «Primero elige el grupo» mientras no haya grupo. Los grupos y los alumnos van en orden alfabético; dos alumnos del grupo con el mismo nombre se distinguen por el correo. Cambiar a un grupo donde no está el alumno abierto regresa a los proyectos propios. El editor queda en solo lectura. Validar, ejecutar, depurar, traducir y el diagrama usan ese fuente y no crean una versión ni lo guardan. En una ruta, el mismo reto se puede colocar dos veces. `learning.0018` quita la unicidad de reto por ruta. La copia nueva nace sin horario. La anterior conserva el suyo y sus intentos. Quien ya lo terminó sigue viéndolo terminado y no suma los puntos otra vez. Quien lo tenía cerrado puede abrir un intento nuevo. En el laboratorio, el avance pide primero una comunidad y avisa que se verá solo a sus alumnos. Después abre el tablero de las rutas de esa comunidad: cada barra suma los retos terminados. Desde una ruta se descarga `progreso-{nombre}.csv`, con nombre, correo, esa comunidad, nota y una columna por reto. El archivo trae solo a los alumnos de la comunidad elegida. La puntuación de un intento va de 0 a 100 y ya aparece mientras el intento sigue abierto, también en retos incompletos y con el borrador autoguardado. La nota es el promedio entero de esas puntuaciones, redondeado al más cercano, y un reto sin puntuación cuenta como cero. Abrir un reto muestra la respuesta, el pseudocódigo, los casos, la predicción y la explicación. En la ficha del alumno, **Alumno anterior** y **Siguiente alumno** recorren la lista de esa ruta. Si el intento abierto tiene límite de tiempo, junto al alumno aparecen «Quedan …», **−5 min** y **+5 min**, que llaman a `POST /api/v1/learning/roster/{user}/challenges/{id}/time/` con minutos de −1440 a 1440. Si el intento se cerró por salir de la plataforma, **Reactivar** lo reabre con el tiempo restante, sin sumar minutos: `POST .../reopen/`.

En el Repaso, con un algoritmo del alumno abierto, y en Programas de alumnos de Lenguajes, el docente ve **Calificación y comentario**: **Calificación (0 a 100)**, con hasta dos decimales, y **Comentario para el alumno**, de hasta 2000 caracteres. **Guardar calificación** usa `PUT /api/v1/classroom/feedback/{algorithm|program}/{id}/`. Dejar los dos campos vacíos quita la calificación. `classroom.ExerciseFeedback`, de `classroom.0006`, guarda una fila por docente y algoritmo, o por docente y programa. **Descargar calificaciones (CSV)** entrega `calificaciones-{grupo}.csv`, con el nombre del grupo en minúsculas, sin acentos y con guiones, y con BOM: Nombre, Correo, Comunidades, Tipo, Proyecto o lenguaje, Ejercicio, Calificación, Comentario, Fecha de la calificación, Salidas y Tiempo fuera. Trae a los alumnos del grupo elegido o, sin grupo, a todos los del docente. Una celda que empieza con `=`, `+`, `-`, `@`, un tabulador o un retorno sale con un apóstrofo delante para que la hoja no la tome como fórmula.

El alumno ve «Calificación del docente» debajo del algoritmo, en la lista de Algoritmos, y en Mis programas. **Calificaciones**, en la barra del banco de trabajo, abre «Calificaciones de tus ejercicios», con las pestañas Todos, Pseudocódigo y Lenguajes, el filtro de **Lenguaje**, el total y el promedio, y páginas de 10. Sin calificaciones dice «Tu docente todavía no califica tus ejercicios.» La lista sale de `GET /api/v1/feedback/`, con `kind`, `language`, `page` y `page_size` de hasta 50.

## 12.1 Mensajes

**Mensajes** se abre desde la pantalla de materias. Solo un alumno o un docente lo usa; otra cuenta recibe 403 «Solo un alumno o un docente puede usar los mensajes.» El nivel lo enciende por materia, con `chat_{materia}`, y además tiene que incluir la materia. La lista de materias solo trae las que tienen Mensajes. Si ninguna, la lista queda apagada y dice «Tu nivel no incluye esta materia.» Una cuenta sin navegador sigue sin poder abrirlo desde el navegador.

A la izquierda se elige la **Materia** y el **Grupo**. El grupo es una comunidad de esa materia. El docente ve las suyas y las de otro docente donde lo agregaron. El alumno ve aquellas donde está y cuyo dueño es docente. Debajo está **Todo el grupo** y la búsqueda: el docente busca alumnos y el alumno busca docentes. La lista de personas muestra solo a quienes tienen mensajes sin leer, salvo que se busque. Si hay algo sin leer, el grupo lleva un número entre paréntesis: los mensajes del grupo sin leer más las personas con mensajes pendientes.

Hay dos tipos de conversación. La de todo el grupo la leen y la escriben el dueño y todos los miembros. La personal une a un docente con un alumno de ese grupo; dos alumnos no conversan en privado, ni dos docentes. A la derecha está el hilo, con el destino, la materia y el grupo, y la duración. Un mensaje admite hasta 2000 caracteres. Enter lo envía y Mayús+Enter deja un salto de línea. La lista de grupos se vuelve a pedir cada 5 segundos y el hilo abierto cada 4.

`chat.Conversation` guarda `kind` (`personal` o `group`), `subject`, `community`, y `teacher` y `student` en la personal. Hay una sola conversación personal por materia, grupo, docente y alumno, y una sola de grupo por materia y grupo. `chat.Message` guarda remitente, texto y fecha. `chat.ReadCursor` guarda hasta cuándo leyó cada persona; abrir o leer el hilo lo mueve. Las migraciones son `chat.0001` a `chat.0003`.

`chat.MessageLifetime` es una sola fila con `hours`, de 1 a 8760, y nace en 24. Solo el administrador la cambia, desde **Duración de los mensajes** en su pantalla. Un mensaje más viejo que esas horas se borra cada vez que alguien abre la lista, abre o lee un hilo o envía, y al guardar una duración nueva. `python manage.py purge_chat_messages` hace el mismo borrado desde la consola y responde cuántos mensajes borró.

## 12.2 Bases de datos

**Bases de datos** abre `ErStudio`, un editor de diagramas entidad-relación en notación de Chen. No usa el pseudocódigo ni el núcleo.

El lienzo ocupa el centro. A la derecha están las **Líneas** (Mover, Muchos a muchos, Muchos a uno, Uno a uno, Participación parcial y Participación total) y las **Figuras** (Entidad, Entidad débil, Relación, Relación identificadora, Atributo, Atributo multivaluado, Atributo derivado e ISA). Una figura se arrastra al lienzo o se coloca con un clic. Para unir dos, se elige el tipo de línea y se hace clic en las dos. Dos entidades se unen con un rombo. La cardinalidad se escribe mínimo y máximo. Un mínimo de 1 dibuja la línea doble, de participación total. La flecha marca el lado uno. Muchos a muchos no lleva flechas. Si dos figuras no se ligan así en esa notación, la pantalla lo dice.

Debajo de esa columna se edita la figura elegida: **Nombre**, **Marca del atributo** (Sin marca, Clave primaria o Discriminante), **Disjunta** en un ISA y **Generalización total**. En una línea: **Mínimo**, **Máximo**, **Flecha del lado uno** y **Rol**. **Eliminar** quita la figura y **Borrar línea**, la línea. Arriba están el nombre del **Proyecto**, la lista de proyectos, **Nuevo proyecto**, **Ejemplo** (carga el diagrama de accidentes: PERSONA, VEHICULO, ACCIDENTE y MULTA; si el proyecto ya tiene figuras, pregunta antes de reemplazarlo) y **Eliminar proyecto**. El lienzo se acerca, se aleja y se ajusta.

Los proyectos se guardan en el `localStorage` del navegador, con la clave `traza.erd.projects.v1`, separados de los proyectos de código. No pasan por la API ni por PostgreSQL: otro navegador u otro equipo no los ve.

## 12.2.1 Programación orientada a objetos

**Programación orientada a objetos** abre `UmlStudio`, un editor de diagramas de clases. No usa el pseudocódigo ni el núcleo. **Laboratorio** abre la misma pantalla que Fundamentos, sin Práctica libre. `LearningPath.subject` vale `fundamentos` u `objetos`. `learning.0023` agrega esa columna, deja el nombre y la posición únicos por materia y siembra el banco de objetos con los conceptos de casos de uso, clases, encapsulamiento, herencia, polimorfismo, excepciones y archivos. `learning.0024` llena ese banco con 56 retos, publica la ruta **De básico a avanzado**, y siembra el banco y la ruta **Práctica de concurso** con 21 problemas de código. `learning.0025` deja esos retos de código sin lenguaje fijo: el alumno elige cualquiera de los siete.

El lienzo ocupa el centro. A la derecha están las **Relaciones** (Mover, Asociación, Asociación dirigida, Agregación, Composición, Generalización, Realización, Dependencia y Nota) y las **Figuras** (Clase, Clase abstracta, Interfaz, Enumeración y Nota). Una figura se arrastra al lienzo o se coloca con un clic. Para unir dos, se elige el tipo de relación y se hace clic en las dos. La generalización va de la clase hija a la clase padre, o de una interfaz a otra. La realización va de una clase o enumeración a una interfaz. La composición y la agregación van del todo a la parte. Si dos figuras no se ligan así, la pantalla lo dice.

Debajo de esa columna se edita la figura elegida: **Nombre**, **Estereotipo**, **Atributos** (visibilidad, nombre, tipo, multiplicidad, valor inicial, estático, solo lectura y derivado) y **Métodos** (visibilidad, nombre, tipo de retorno, parámetros, constructor, estático y abstracto). El tipo se elige en una lista: `Entero`, `Real`, `Cadena`, `Logico`, `Caracter`, `Vacio` y los nombres de las clases, interfaces y enumeraciones del diagrama. Una enumeración edita sus literales. Una nota edita su texto. En una asociación: multiplicidad y rol de cada extremo, y el nombre. **Eliminar** quita la figura y **Borrar línea**, la línea.

La pantalla sigue al banco de trabajo de Fundamentos. A la izquierda, **Proyectos** lista los diagramas, con descarga y borrado. Debajo están **Nuevo proyecto**, **Crear proyecto** y **Abrir**. El docente con `communities` elige **Grupo** y **Alumno** y abre sus diagramas en solo lectura. En el centro, la barra tiene **Traducir**, **Ejemplo** (carga un diagrama de vehículos: Vehiculo, Automovil, Motocicleta, Motor, Persona, Conducible y Color; si el proyecto ya tiene figuras, pregunta antes de reemplazarlo), **Abrir**, **Descargar** y el nombre del proyecto. A la derecha, **Diagrama de clases** reúne **Abrir**, **Descargar**, **Crear proyecto**, **SVG**, **PNG**, **PDF** e **Imprimir**, y debajo las relaciones y las figuras. Traducir abre el mismo cuadro que Fundamentos, con pestañas para Python, JavaScript, TypeScript, Java, C++ y C#. El código se genera en el navegador. Los separadores cambian el ancho de proyectos y de figuras; cada columna se oculta y se vuelve a mostrar. El lienzo se acerca, se aleja y se ajusta. Arriba, alumno y docente ven **Unirme** y **Lenguajes**. El docente con `communities` ve también **Comunidades**; al volver, regresa al diagrama.

Los diagramas se guardan en `diagrams.ClassDiagram`, de `diagrams.0001`: dueño, nombre de hasta 80 caracteres y el JSON de nodos y aristas. El nombre no se repite entre los del mismo dueño. Una cuenta admite hasta 50. `GET` y `POST /api/v1/class-diagrams/` listan y crean. El parche guarda nombre, nodos y aristas. El docente lee los de su alumno en `GET /api/v1/classroom/students/{id}/class-diagrams/` y no los modifica. Si la cuenta aún no tiene diagramas, el estudio sube los que hubiera en `localStorage` de esa cuenta (`traza.uml.projects.v1.{id}`). El JSON descargado lleva `kind: "traza.uml"`.

## 12.3 Exámenes

**Exámenes** se abre desde la pantalla de materias, con «Volver a las materias». Solo un docente crea: otra cuenta recibe 403 «Solo un docente puede crear exámenes.» Solo un alumno resuelve: «Solo un alumno puede resolver exámenes.» Cada examen es de una materia y de un grupo, y el nivel tiene que incluir esa materia y `exams_{materia}`. La pantalla es `frontend/src/exams/ExamDesk.tsx`. Las preguntas se editan y se contestan con `frontend/src/exams/questions.tsx`.

El docente ve sus exámenes en tarjetas: título, materia y grupo, Borrador o Asignado, cuántas preguntas y cuántos alumnos, las fechas, **Editar** y **Calificaciones**. Debajo está **Importar**. **Nuevo examen** abre el editor con 50 minutos, un intento, la nota más alta, opciones mezcladas, navegación libre, 60 % para aprobar, la calificación al entregar, todo el grupo y una pregunta de opción única. Un docente tiene hasta 100 exámenes.

El editor pide **Materia** y **Grupo**. **Grupo** lista todas las comunidades del docente, con la materia de cada una, y la opción vacía «Elige un grupo»; al elegir un grupo se sincroniza la materia. Sin comunidades dice «No hay un grupo de esta materia. Créalo en Comunidades.» Un grupo ajeno responde «Ese grupo no es tuyo.» o «Ese grupo no es de esta materia.» Siguen **Título** (140 caracteres), **Instrucciones** (4000) y **¿A quién?**: Todo el grupo o Solo algunos alumnos, hasta 200, que tienen que estar en el grupo. **Abre** y **Cierra** son opcionales; el cierre va después de la apertura. **Duración (minutos)** va de 1 a 480, o vacía para no tener límite; corre desde que el alumno empieza y, si también hay cierre, manda lo que ocurra antes. **Intentos** va de 1 a 20. **Si hay varios intentos** elige la nota oficial: la más alta, el promedio, el primer intento o el último. **Navegación** es Libre o En orden, una a una. **Mostrar la calificación** es Al entregar o Cuando cierre el examen; sin fecha de cierre se muestra al entregar. **Nota para aprobar (%)** va de 0 a 100, o vacía. Quedan **Mezclar preguntas**, **Mezclar opciones** y **Una pregunta por página**.

Un examen tiene hasta 60 preguntas. Cada una lleva tipo, enunciado (4000), puntos (de 0.01 a 100) y retroalimentación (1000), y se sube, se baja o se quita. Los tipos están en `apps/exams/payloads.py` y se califican en `apps/exams/grading.py`:

| Tipo | En pantalla | Qué guarda | Cómo se califica |
| --- | --- | --- | --- |
| `choice` | Opción única | Hasta 10 opciones, una correcta | Todo o nada |
| `multi` | Varias respuestas | Hasta 10 opciones, al menos una correcta | Aciertos entre correctas, menos errores entre incorrectas. No baja de 0 |
| `true_false` | Verdadero o falso | La respuesta | Todo o nada |
| `short` | Respuesta corta | Hasta 12 respuestas aceptadas, cada una con su porcentaje, y si distingue mayúsculas | La de mayor porcentaje. Sin esa marca no importan mayúsculas, acentos ni espacios repetidos |
| `numerical` | Numérica | Hasta 8 valores, con tolerancia y porcentaje | El mayor porcentaje dentro de la tolerancia. Acepta coma decimal |
| `essay` | Abierta | La rúbrica | La califica el docente |
| `matching` | Relacionar | Hasta 10 parejas | La parte de parejas bien unidas |
| `order` | Ordenar | De 2 a 10 elementos, en el orden correcto | La parte de posiciones correctas. Al alumno le salen revueltos |
| `cloze` | Completar huecos | Texto con `{{1}}`, hasta 12 huecos y 8 respuestas por hueco | La parte de huecos acertados, sin mayúsculas ni acentos |
| `case` | Reto con casos | Enunciado, código inicial y hasta 8 casos con nombre, entradas (hasta 20), salida esperada, peso y si es oculto | Corre el pseudocódigo con cada caso. Cada caso que coincide suma su peso |

El reto con casos llama a `execute_source` de `language_core` dentro de Django, con los límites por omisión: 100 000 instrucciones o 5 segundos por caso. No descuenta una ejecución del día. La salida se compara sin los saltos y espacios del final. La consola repite cada dato leído, así que la salida esperada de un caso que lee 3 y 4 y escribe 7 es `3`, `4` y `7`, una por línea. Al alumno no se le muestran las entradas de un caso oculto, solo cuántos hay; al revisar ve su nombre y si pasó.

**Guardar** guarda el borrador. **Asignar y avisar** pide confirmación, exige al menos una pregunta y, si es para algunos alumnos, al menos uno. Deja el examen asignado y crea un aviso para cada alumno. Después el botón se llama **Avisar a quien falte** y solo avisa a quien no tenía aviso, por ejemplo un alumno nuevo del grupo. Cuando alguien ya empezó, el editor dice «Ya hay respuestas. Solo puedes cambiar las fechas, la nota mínima y cuándo se muestra la calificación.», el botón pasa a **Guardar fechas** y **Eliminar** responde «Ya hay respuestas. Ya no se puede eliminar el examen.»

El alumno ve los exámenes asignados de las materias con Exámenes: los de todo el grupo donde está, los que lo eligieron a él y los que ya empezó. Cada tarjeta dice Programado, Disponible o Cerrado, la duración o Sin límite, las fechas y «Intentos 1 de 1». Tiene **Comenzar**, **Continuar** si hay un intento abierto, y **Ver resultado** cuando hay uno entregado. Arriba están los **Avisos**: «Tienes un examen: {título}. Materia {materia}, grupo {grupo}.» y «Tu examen {título} quedó en {porcentaje}%.» Si la nota se muestra al cierre, el segundo aviso dice que ya fue calificado y que verá la nota cuando cierre. **Marcar como leídos** pone la fecha de lectura y el número del botón Exámenes baja a cero.

**Comenzar** crea el intento. Su límite es el menor entre el inicio más la duración y el cierre. El intento guarda el orden que verá el alumno: las preguntas revueltas si el examen las mezcla, las opciones si mezcla opciones, y siempre los elementos por ordenar y la columna derecha de Relacionar. La pantalla muestra «Tiempo: mm:ss». Con navegación en orden, o una por página, se ve una pregunta con **Anterior** y **Siguiente**; en orden, Siguiente espera una respuesta. **Guardar respuestas** guarda sin calificar. **Entregar** pide confirmación y califica. Al llegar a 00:00 la pantalla entrega sola, y el servidor califica un intento vencido la siguiente vez que alguien lo lee o lo guarda. Si queda una abierta, el intento queda «En revisión» y la nota mostrada solo suma lo ya calificado. Si la calificación es visible, la pantalla muestra porcentaje, puntos, Aprobado o No aprobado, el puntaje de cada pregunta, la retroalimentación, el comentario del docente y los casos del reto.

**Calificaciones** muestra una fila por alumno: nombre, correo, nota oficial y estado (Sin iniciar, En revisión o Asignado, que es el texto que hoy sale para un intento ya calificado). **Ver respuestas** abre cada intento, con la respuesta, el puntaje y, por pregunta, **Puntaje** y **Comentario** (1000 caracteres). **Guardar calificación** acepta un puntaje entre 0 y los puntos de la pregunta. Si ya no queda nada pendiente, el intento pasa a calificado y el alumno recibe el aviso con su porcentaje. **Descargar calificaciones** entrega `{título}.csv`, con BOM para Excel: Alumno, Correo, Grupo, Materia, Examen, Intento, Inicio, Entrega, Estado, Puntaje, Maximo, Porcentaje, Aprobado, Salidas, Tiempo fuera y, por pregunta, su puntaje y la respuesta en texto. La tabla de Calificaciones tiene la columna Salidas, con el resumen de cada intento vigilado. Quien no empezó sale como «sin iniciar». **Cerrar examen** pone el cierre en ese momento; un intento abierto se califica al volver a leerse.

**Importar** pide materia, grupo, formato, título y el contenido, pegado o desde un archivo `.json`, `.xml`, `.txt`, `.csv` o `.gift`, hasta 500 000 caracteres. Crea un borrador y lo abre en el editor. **Detectar** mira el texto: si empieza con `<` es Moodle XML; con `{` o `[`, JSON; si la primera línea trae `kind` y `prompt`, el CSV propio; si trae `question` y `type`, Microsoft Forms; si hay una llave, GIFT. El CSV propio usa las columnas `kind`, `prompt`, `points`, `text`, `correct` y `extra`: una fila por opción en `choice` y `multi`, respuestas separadas por `|` en `short`, valor en `text` y tolerancia en `correct` en `numerical`, `izquierda=derecha|…` en `matching`, `a|b|c` en `order` y `1=resp/otra|…` en `cloze`. Forms usa `question`, `type`, `points`, `option 1` a `option 7` y `correct`. La lógica está en `apps/exams/exchange.py`.

**Exportar JSON** descarga `{título}.json`, con el título sin espacios ni signos, y `"format": "aulivana-exam"`, versión 1, los ajustes y todas las preguntas, retos incluidos. **Exportar Moodle** descarga `{título}.xml`: omite Ordenar y Completar huecos y convierte el reto en una pregunta abierta. **Exportar GIFT** descarga `{título}.gift.txt`: omite Abierta, Ordenar y Completar huecos y deja el reto como comentario. Si no queda ninguna pregunta, responde «Este formato no conserva los retos. Usa JSON.» La petición es `GET /api/v1/exams/{id}/export/?as=json|moodle|gift`. El parámetro no se llama `format` porque Django REST Framework lo reserva para elegir su renderizador y, con `moodle` o `gift`, respondía 404. `?format=json` se sigue aceptando.

La auditoría anota `exam.create`, `exam.update`, `exam.delete`, `exam.publish`, `exam.close`, `exam.import`, `exam.start`, `exam.save`, `exam.submit`, `exam.grade` y `exam.focus_submit`. Las tablas están en [modelo-de-datos.md](modelo-de-datos.md).

## 13. Perfiles de lenguaje

El perfil viaja como dato. `grammar.py` publica palabras, operadores y opciones. El lexer, la semántica, el intérprete y el editor leen esa tabla.

El perfil estricto, por defecto, usa índices desde 1, punto y coma en las sentencias simples, declaración obligatoria, ensanche solo de Entero hacia Real, sin globales dentro de las subrutinas, y un escalar que se lee solo después de asignarlo. `<-` y `=` asignan en todos los perfiles. `==` compara. La bandera `allow_equals_assignment` se conserva en el perfil guardado y ya no cambia el análisis. `learning.0019` pasó a `==` el `=` suelto de los algoritmos y retos ya guardados, para que esa comparación siguiera comparando. `<-`, `<=`, `>=`, `!=`, `<>` y `==` no se tocaron. El diagrama dibuja la asignación con `<-` y la igualdad con `==`. El texto del editor no se reescribe por abrirlo.

Cada algoritmo guarda `language_options`. Vacío significa usar el perfil. Hoy persisten `require_semicolons` e `index_base` (`1` o `0`). Cambiarlas revalida el fuente y cambia la ejecución, el depurador y el diagrama. **Configuración** las edita para el algoritmo abierto. El laboratorio no ofrece ese menú: trabaja con el perfil estricto.

## 13.1 Idioma de la cuenta

`editor.EditorPreference.locale` vale `es` o `en` y arranca en `es`. **Configuración** lo guarda en la cuenta. El navegador copia el mismo valor en `localStorage` (`traza.locale`) para que la pantalla de entrada, antes de la sesión, use el último idioma.

El idioma cambia cuatro cosas, y deja quietas otras:

| Cambia | No cambia |
| --- | --- |
| Textos de la interfaz, de Blockly y de la ayuda de **Funciones** | Nombres de la biblioteca: `Raíz`, `Longitud`, `ConvertirATexto` |
| Grafía visible de las palabras reservadas | Identificadores, cadenas y comentarios |
| Etiquetas del diagrama al dibujarlas: `Inicio` se lee `Start`, la rama verdadera se lee V o T | El grafo que guarda el servidor, que sigue en español. La rama falsa se lee F |
| El pseudocódigo que arma el compositor y los bloques | Mensajes de diagnóstico y el texto que imprime un lógico: `Verdadero` o `Falso` |

`language_core/dialect.py` es la tabla del lexer. Cada palabra reservada tiene un canónico español y una grafía inglesa. `Algorithm` es `Algoritmo`, `If` es `Si`, `True` es `Verdadero`. El token guarda el lexema escrito y el canónico español. El parser, el AST y el intérprete solo ven el canónico.

El editor no recorre el fuente al cambiar el idioma. Si el texto guardado está en la otra grafía, lo muestra traducido y, al guardar, devuelve las palabras a esa grafía y conserva las letras de las que no se editaron. Si el texto ya está en la grafía del idioma, o el algoritmo es nuevo, se guarda lo que se escribe. Un algoritmo nuevo en inglés empieza con `Algorithm` y `EndAlgorithm`. `Leer` de un lógico acepta las dos grafías porque las dos son palabras reservadas. El detalle de la tabla está en [gramatica.md](gramatica.md).

## 14. API

Prefijo `/api/v1/`. Sesión y CSRF. Paginación de 20, tope 100. Un objeto privado de otra persona responde 404.

```json
{
  "error": {
    "code": "permission_denied",
    "message": "No se encontró el algoritmo.",
    "details": []
  }
}
```

Fuera de ese prefijo: `GET /api/health/` y `GET /api/schema/`.

Cuenta:

```text
POST /api/v1/auth/register/
POST /api/v1/auth/confirm-email/
GET  /api/v1/auth/confirm-email/open/?confirmar&token
POST /api/v1/auth/confirm-email/resend/
POST /api/v1/auth/login/
POST /api/v1/auth/logout/
GET  /api/v1/auth/csrf/
GET  /api/v1/auth/me/
PATCH /api/v1/auth/me/
POST /api/v1/auth/password-reset/
POST /api/v1/auth/password-reset/confirm/
GET  /api/v1/auth/message-lifetime/
PATCH /api/v1/auth/message-lifetime/   solo el administrador
```

Mensajes:

```text
GET  /api/v1/chat/board/?subject=
POST /api/v1/chat/conversations/                  subject, community_id y user_id, o null para el grupo
GET  /api/v1/chat/conversations/{id}/messages/
POST /api/v1/chat/conversations/{id}/messages/    201
```

Exámenes:

```text
GET  /api/v1/exams/?subject=                 los del docente
POST /api/v1/exams/                           201
GET  /api/v1/exams/mine/                      los del alumno
GET  /api/v1/exams/notices/
POST /api/v1/exams/notices/                   marca todos como leídos
POST /api/v1/exams/import/                    201, format, text, subject, community_id y title
GET  /api/v1/exams/{id}/
PATCH /api/v1/exams/{id}/
DELETE /api/v1/exams/{id}/
POST /api/v1/exams/{id}/publish/
POST /api/v1/exams/{id}/close/
GET  /api/v1/exams/{id}/export/?as=json|moodle|gift
GET  /api/v1/exams/{id}/results/
GET  /api/v1/exams/{id}/grades/               CSV
POST /api/v1/exams/{id}/attempts/             201, empieza o devuelve el intento abierto
GET  /api/v1/exams/attempts/{id}/
PATCH /api/v1/exams/attempts/{id}/            guarda sin calificar
POST /api/v1/exams/attempts/{id}/submit/
POST /api/v1/exams/attempts/{id}/grade/       solo el docente, scores con question_id, score y comment
POST /api/v1/exams/attempts/{id}/focus/       event: leave, back, fullscreen o paste
```

Editor:

```text
/api/v1/projects/
/api/v1/algorithms/
/api/v1/algorithms/{id}/validate/
/api/v1/algorithms/{id}/translate/
/api/v1/algorithms/{id}/execute/
/api/v1/algorithms/{id}/debug/
/api/v1/algorithms/{id}/flowchart/
/api/v1/algorithms/{id}/versions/
/api/v1/executions/{id}/
/api/v1/executions/{id}/events/       SSE
/api/v1/executions/{id}/input/
/api/v1/executions/{id}/control/
/api/v1/executions/{id}/inspect/
/api/v1/preferences/
/api/v1/language/keywords/
/api/v1/meta/
/api/v1/shared/{token}/
```

Comunidades: `/api/v1/communities/`, el parche de `translation_enabled`, `subject`, `focus_watch`, `focus_limit` y `hidden` en la comunidad, el de `translation_enabled` y `focus_watch` en el miembro, `/api/v1/people/`, `/api/v1/classroom/students/`, `/api/v1/classroom/students/{id}/projects/`, `/api/v1/classroom/students/{id}/programs/` y `/api/v1/classroom/students/{id}/class-diagrams/`.

Diagramas de clases: `/api/v1/class-diagrams/` y `/api/v1/class-diagrams/{id}/`.

Calificación de ejercicios y salidas:

```text
GET  /api/v1/classroom/feedback/{algorithm|program}/{id}/   solo el docente del alumno
PUT  /api/v1/classroom/feedback/{algorithm|program}/{id}/   grade y comment; los dos vacíos la quitan
GET  /api/v1/classroom/grades/?community=                    CSV
GET  /api/v1/feedback/                                       las del alumno
POST /api/v1/focus/{algorithm|program}/{id}/                 event: open, leave, back, fullscreen o paste
```

Lenguajes:

```text
POST /api/v1/languages/check/                 validar sin ejecutar; 30 por minuto
GET  /api/v1/languages/programs/
POST /api/v1/languages/programs/              201
GET  /api/v1/languages/programs/{id}/
PATCH /api/v1/languages/programs/{id}/
DELETE /api/v1/languages/programs/{id}/       204
```

Laboratorio: `/api/v1/learning/path/`, `paths/`, `catalog/`, `bank/`, `challenges/csv/`, `authored/`, `figures/` y `figures/{id}/` para las imágenes del enunciado, `roster/`, `roster/{id}/progress/` para el CSV de notas, `roster/{user}/challenges/{id}/` para el trabajo de un reto, `roster/{user}/challenges/{id}/time/` para sumar o quitar minutos, `roster/{user}/challenges/{id}/reopen/` para reactivar un intento cerrado por salir, `challenges/`, `attempts/`, `attempts/{id}/build/` para el autoguardado del pseudocódigo, `attempts/{id}/focus/` para las salidas, `practices/`, `preview/`, `import/` y `runs/`, con el SSE en `runs/{id}/events/`.

Administrador: `GET /api/v1/billing/sessions/` y `DELETE /api/v1/billing/sessions/{user_id}/`, además de niveles, cuentas y acceso.

## 15. Seguridad

- La contraseña solo pasa por el hasher de Django.
- CSRF en las peticiones que cambian estado.
- El pseudocódigo se muestra como texto.
- Consultas por el ORM.
- En producción las cookies de sesión son `Secure` y `HttpOnly`, con `SameSite=Lax`. El CSRF lo lee el cliente porque el SPA envía el token.
- Cabeceras: HSTS en producción, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` y una política de contenido limitada al propio origen.
- Límite de peticiones en la ejecución. El ingreso admite 3 intentos; si el correo o la contraseña no coinciden, ese correo queda bloqueado 15 minutos.
- Una cuenta solo tiene una sesión abierta. Otra ventana del navegador, otra máquina o la aplicación recibe `session_open` hasta cerrarla o hasta 30 minutos sin uso. La inactividad responde `session_idle`. Una pestaña oculta o sin tocar en 5 minutos envía `X-Traza-Presence` y no renueva el uso. Una sesión sin hora de uso guardada no bloquea el ingreso.
- El enunciado de un reto se dibuja sin HTML. Solo se enlazan direcciones `https://` y las imágenes del propio reto. Una imagen subida se revisa por tipo, firma y tamaño, y se entrega con `X-Content-Type-Options: nosniff`.
- Tope de 64 KiB del fuente antes de lexicar.
- Un docente lee el algoritmo de un alumno solo si ese alumno está en una comunidad suya. La respuesta ajena sigue siendo 404.
- Traducir responde 403 cuando el docente apagó esa acción para el alumno.
- Un mensaje solo se lee y se escribe dentro de un grupo donde está la cuenta. La conversación personal es siempre entre un docente y un alumno de ese grupo. Quien sale del grupo deja de verla.
- Un examen solo lo lee, lo cambia y lo califica su docente; el de otro responde 404. Un alumno solo abre sus intentos. Mientras el intento está abierto, o la calificación todavía no se muestra, la respuesta no trae las opciones correctas, las respuestas aceptadas, la retroalimentación ni las entradas de un caso oculto.
- El enlace de confirmación no abre sesión. El administrador puede cerrar la sesión de otra cuenta, no la suya.
- Una calificación, el programa de un alumno y su registro de salidas solo los ve el docente de una comunidad donde está ese alumno. El alumno solo ve las suyas. El registro de salidas avisa y anota; no bloquea el equipo ni lee otra aplicación.
- Auditoría de alta, confirmación de correo, recuperación, sesión, visibilidad, enlaces, borrado y ejecución.
- Secretos en el entorno. `.env` fuera de Git.
- El runner descarta capacidades, no gana privilegios y limita memoria, CPU y procesos.

## 16. Diagramas de flujo del editor

El generador recorre el AST. El campo `kind` sigue siendo `terminal`, `process`, `io`, `decision`, `subprocess` o `join`. La figura que se pinta va aparte:

| Figura | Uso | Forma |
| --- | --- | --- |
| `terminal` | inicio y fin | óvalo |
| `process` | asignación y proceso | rectángulo |
| `output` | `Escribir` | paralelogramo |
| `input` | `Leer` | paralelogramo |
| `decision` | `Si` | rombo |
| `loop` | `Mientras`, `Para` y `Repetir` | hexágono. El `kind` sigue siendo `decision` |
| `switch` | `Segun` | triángulo ancho con una barra de casos. El `kind` sigue siendo `decision` |
| `subprocess` | llamada | subproceso |
| `join` | reencuentro | se colapsa antes de colocar las figuras |

La rama falsa sale por la izquierda y la verdadera por la derecha. En pantalla la rama falsa se lee F. La verdadera se lee V en español y T en inglés. Toda llegada entra por el centro del lado superior. Proceso, entrada, salida, inicio, fin y subproceso salen por el centro del lado inferior.

En un `Para` o un `Mientras` el cuerpo queda debajo y a la derecha. En un `Repetir` el cuerpo queda arriba. `Segun` pone el selector en el triángulo y los casos en la barra, con `De Otro Modo` al final. Cada nodo guarda el tramo de origen. La caché del grafo se invalida con un resumen del perfil, del punto y coma, de la base de índices y del fuente. Se descarga en SVG, PNG y PDF, y se imprime.

Armar diagrama usa las mismas figuras, pero el modelo nace en el cliente y el pseudocódigo es la salida, no la entrada.

## 17. Banco de trabajo

La ventana tiene proyectos a la izquierda, el editor y la consola en el centro, y el diagrama a la derecha. Dos separadores cambian el ancho. Proyectos y diagrama se ocultan. Otro separador cambia la altura de la lista de algoritmos, y el depurador con los diagnósticos se pliega con **Ocultar depurador y diagnósticos**. Los anchos, las alturas y lo plegado se guardan en el navegador. El código de los separadores, `frontend/src/panes.ts` y `Splitter`, es el mismo de Lenguajes.

La barra superior lleva **Materias**, **Actualizar**, **Lenguajes** si el nivel lo incluye, **Laboratorio**, **Diagramas**, **Unirme**, **Comunidades** para el docente, **Referencia**, **Calificaciones** para el alumno, **Manuales**, **Configuración** y **Salir**. **Diagramas** despliega Armar diagrama y Armar Nassi-Shneiderman. **Referencia** despliega Funciones y Operadores; cada panel tiene «Volver a Referencia». En la vista compacta se suma el cambio entre Editor y Diagrama.

- **Traducir** abre el código generado. No crea una ejecución. Si el docente lo apagó, el botón queda y explica por qué.
- **Repaso** abre, en solo lectura, los proyectos de un alumno de las comunidades del docente. Se elige primero el grupo y después el alumno.
- **Actualizar** vuelve a cargar proyectos, algoritmos y comunidades desde el servidor.
- `GET /api/v1/projects/` trae `algorithm_count`, los algoritmos vivos de cada proyecto. Si no hay un proyecto pedido ni uno ya abierto, se elige el primero que tiene alguno; en el repaso, lo mismo con los proyectos del alumno. Sin algoritmo abierto, el editor queda en solo lectura y la barra explica qué falta: «Este proyecto no tiene algoritmos. Crea uno en «Nuevo algoritmo» o abre otro proyecto para usar el editor.», o «Crea un proyecto y después un algoritmo para usar el editor.» si no hay proyectos. Si el nivel ya no deja crear más, el texto lo dice. Si la lista de proyectos está oculta, junto al texto aparece **Proyectos**.
- **Pasar a un reto** aparece en la barra del editor, junto a Guardar versión, si el nivel incluye la ruta, fuera del repaso, y necesita un algoritmo abierto. Pide **Ruta** y **Reto**, solo de construir y disponible. Antes de enviar guarda el fuente. El reto tiene que tener un intento abierto, con Comprender y Razonar ya hechos, y aceptar código; si no, la ventana dice qué falta. Después convierte el pseudocódigo en el espacio del reto y lo comprueba con sus casos, como Probar con código, y descuenta una ejecución si corrió casos. Si coinciden todos, el código queda en el reto y el alumno sigue las demás etapas en la ruta. La ruta marca `in_progress` en cada reto con un intento abierto.
- `update_algorithm` guarda solo los campos que cambian. Cambiar el punto y coma o la base de índices desde una copia anterior del algoritmo ya no regresa el fuente a su versión vieja, y validar no muestra el mensaje de ese fuente.
- **Funciones**, en Referencia, lista la biblioteca.
- **Operadores**, en Referencia, abre asignación, aritmética, comparación, lógica y paréntesis, con el orden de ligadura. `<-` y `=` quedan en asignación. `==` queda en comparación. No cambia el fuente.
- **Manuales** abre el PDF del lenguaje y el del alumno dentro de la aplicación. El docente ve además el suyo. **Ver** lo muestra en la ventana. **Descargar PDF** lo guarda. Los archivos salen de `docs/` y el cliente los publica en `/manuals/`.
- **Configuración** reúne idioma, cuerpo, tema, punto y coma y base de índices. El idioma es de la cuenta. El tamaño de letra se guarda en la cuenta y se aplica a todos los editores a la vez, con `--editor-font-size` en `frontend/src/editor/fontSize.ts`. El punto y coma y la base de índices, del algoritmo abierto.
- Cada proyecto y cada algoritmo se renombra, se descarga como `{nombre}.txt` y el algoritmo se puede eliminar.
- El tabulador indenta. La barra bajo el código muestra el guardado y la línea del cursor.
- La consola se desplaza hasta el final cuando llega salida. Un dato de `Leer` aceptado se pinta. Uno rechazado, no.
- **Laboratorio** está en la barra superior; **Armar diagrama**, dentro de Diagramas.
- **Calificaciones**, solo del alumno, abre las calificaciones de sus ejercicios.
- **Materias** vuelve a la pantalla donde se elige la materia.

## 18. Lo que este árbol no hace

- No arranca `config.settings.production`.
- No publica Mailpit como correo de un servidor. Ahí hace falta un SMTP real, `EMAIL_HOST`, `TRAZA_EMAIL_CONFIRMATION` y `TRAZA_PUBLIC_ORIGIN`.
- No tiene actividades ni entregas de aula.
- No ejecuta el pseudocódigo del editor dentro de Gunicorn cuando el compose está levantado. Calificar los casos de un reto del laboratorio y el reto con casos de un examen sí corre en Django.

El paso a un servidor está en [despliegue.md](despliegue.md). El arranque de esta máquina está en [instalacion.md](instalacion.md).

## 19. Riesgos

| Riesgo | Efecto | Mitigación |
| --- | --- | --- |
| El parser se aparta de la EBNF | Acepta programas distintos a la especificación | La EBNF es el contrato. Cada producción tiene pruebas |
| Dos resaltadores | El editor marca bien lo que el intérprete rechaza | Una tabla de palabras en `grammar.py`. Las grafías en inglés están en `language_core/dialect.py` y en `frontend/src/dialect.ts`, con la misma lista |
| El intérprete dentro del proceso web | Un programa ajeno afecta a las demás peticiones | Límites lógicos desde el inicio. En contenedores y en producción el runner es obligatorio. La calificación del laboratorio y del reto con casos de un examen sigue en Django: un examen entregado puede correr hasta 8 casos de 5 segundos por pregunta en la misma petición |
| `Leer` y el depurador como dos motores | Resultados distintos | Un intérprete. El depurador es un conductor |
| Otro árbol para los bloques | El laboratorio y el editor divergen | El adaptador construye los nodos de `ast_nodes.py` |
| La traducción no coincide con el intérprete | El código generado da otro resultado | Sale del mismo AST. Las pruebas comparan la salida de Python y de C con la del intérprete |
| Mailpit tomado por correo real | Los mensajes no salen de la máquina | El compose lo publica solo en `127.0.0.1:8025`. Producción exige otro `EMAIL_HOST` |
| Cambiar el usuario de Django | Migraciones frágiles | Correo como identificador desde la primera migración |

## 20. Lectura siguiente

Las vistas por separado, y el Word con los diagramas dibujados, están en [vistas/indice.md](vistas/indice.md).

| Documento | Para qué |
| --- | --- |
| [vistas/indice.md](vistas/indice.md) | Negocio, función, procesos, lógica, datos, física, integración, seguridad, despliegue, C4, UML y secuencia |
| [instalacion.md](instalacion.md) | Levantar el compose y comprobar el buzón |
| [desarrollo.md](desarrollo.md) | Máquina local y variables |
| [despliegue.md](despliegue.md) | Lo que falta en un servidor |
| [modelo-de-datos.md](modelo-de-datos.md) | Tablas |
| [diccionario-de-datos.md](diccionario-de-datos.md) | Campos, tipos, longitudes y relaciones para consultar |
| [ejecucion.md](ejecucion.md) | Runner, límites y SSE |
| [laboratorio-fase-0.md](laboratorio-fase-0.md) | Diseño y bitácora del laboratorio |
| [pruebas-y-roadmap.md](pruebas-y-roadmap.md) | Fases y cobertura |
| [adr/](adr/) | Decisiones que no se vuelven a discutir en cada cambio |
