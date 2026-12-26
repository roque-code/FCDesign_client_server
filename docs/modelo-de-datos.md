# Modelo de datos

Estado: migrado. Fecha de referencia: 2026-12-24. `learning.0025` deja sin lenguaje fijo los retos de código de las rutas de sistema de Programación orientada a objetos. `learning.0024` siembra esas rutas. `learning.0022` agrega `PathEntry.max_attempts`, los intentos máximos de un reto en una ruta. `languages.0001` agrega `LanguageProgram`, los programas guardados de Lenguajes. `classroom.0006` agrega `ExerciseFeedback`, la calificación y el comentario del docente sobre un algoritmo o un programa. `classroom.0007` agrega `focus_watch` y `focus_limit` a la comunidad y `focus_watch` a la membresía. `exams.0002` y `learning.0021` agregan `focus` al intento del examen y al del reto. `classroom.0008` agrega `ExerciseFocus`, el registro de salidas de un algoritmo o un programa. `classroom.0009` agrega `Community.hidden`. `learning.0020` agrega `ChallengeFigure`, las imágenes del enunciado de un reto. `accounts.0009` pasa a minúsculas los correos ya guardados y no agrega columnas. `exams.0001` agrega los exámenes: examen, alumnos elegidos, preguntas, intentos, respuestas y avisos. `billing.0004` y `billing.0005` no agregan columnas: llenan en `Plan.features` las materias, Exámenes y Mensajes por materia, y `nassi`. `classroom.0005` pone cada comunidad en una materia. `chat.0001` a `chat.0003` agregan las conversaciones, los mensajes, la marca de lectura y la duración de los mensajes. Los diagramas entidad-relación de Bases de datos no tienen tabla: se guardan en el navegador. `classroom.0004` guarda el código con el que un alumno entra a una comunidad. `billing.0003` agrega `max_executions_per_day` al nivel y la tabla `DailyExecution`. `accounts.0008` impide dos correos que solo cambien en las mayúsculas. `learning.0017` agrega `weights` al reto y a la colocación en la ruta. `accounts.0007` agrega `SignupPolicy`, una fila con las altas de alumno y de docente. La traducción del algoritmo y la ventana de escritorio no agregan tablas. La migración `billing.0001` agrega `Plan` y `Subscription`, siembra gratis y premium para alumno y para docente, y asigna el gratis a las cuentas que ya existían. La migración `classroom.0002` añade `translation_enabled` a la comunidad y a la membresía. `classroom.0003` añade `paste_enabled` con la misma forma. `accounts.0005` guarda la foto del perfil. La migración `learning.0016` siembra el banco y la ruta Práctica de concurso, cincuenta retos. El diccionario para consultar, con tipo y longitud de cada campo, está en [diccionario-de-datos.md](diccionario-de-datos.md). El mapa de procesos está en [arquitectura.md](arquitectura.md). Las comunidades de docentes están en `classroom`. Las actividades y las entregas del aula no. El laboratorio tiene tablas propias en `learning`, con el catálogo de conceptos, la ruta Fundamentos de treinta y cuatro retos, el banco y las rutas que arma un docente. `accounts.User.email_confirmed` llegó en la migración `0004_user_email_confirmed`.

Motor: PostgreSQL. Claves públicas: UUID versión 4. Claves internas de alto volumen: entero de 64 bits. Las marcas de tiempo son `timestamptz`.

El borrado de proyectos, carpetas y algoritmos es lógico con `deleted_at`. Las filas hijas se conservan para poder restaurar. Los índices de unicidad de nombres son parciales: `WHERE deleted_at IS NULL`.

## 1. Vista general

```mermaid
erDiagram
    User ||--|| Profile : tiene
    User ||--o| Subscription : contrata
    Plan ||--o{ Subscription : ofrece
    User ||--o{ Project : posee
    User ||--|| EditorPreference : configura
    Project ||--o{ Folder : contiene
    Folder ||--o{ Folder : anida
    Project ||--o{ Algorithm : contiene
    Folder ||--o{ Algorithm : organiza
    Algorithm ||--o{ AlgorithmVersion : historial
    Algorithm ||--o{ Execution : ejecuta
    Execution ||--o{ ExecutionEvent : registra
    Algorithm ||--o{ ShareLink : comparte
    Project ||--o{ ShareLink : comparte
    User ||--o{ AuditEvent : provoca
    User ||--o{ Community : dirige
    Community ||--o{ Membership : incluye
    User ||--o{ Membership : pertenece
    LanguageProfile ||--o{ Algorithm : configura
    Community ||--o{ Conversation : conversa
    Conversation ||--o{ Message : contiene
    Conversation ||--o{ ReadCursor : marca
    User ||--o{ Message : escribe
    Community ||--o{ Exam : evalua
    User ||--o{ Exam : crea
    Exam ||--o{ ExamQuestion : contiene
    Exam ||--o{ ExamSeat : elige
    Exam ||--o{ ExamAttempt : recibe
    ExamAttempt ||--o{ ExamResponse : guarda
    ExamQuestion ||--o{ ExamResponse : responde
    Exam ||--o{ ExamNotice : avisa
    User ||--o{ LanguageProgram : guarda
    Algorithm ||--o{ ExerciseFeedback : califica
    LanguageProgram ||--o{ ExerciseFeedback : califica
    Algorithm ||--o| ExerciseFocus : vigila
    LanguageProgram ||--o| ExerciseFocus : vigila
```

El laboratorio no cuelga de `Algorithm`. `LearningPath`, `Challenge`, `ChallengeFigure`, `ChallengeAttempt` y `Practice` forman otro grupo, descrito en la sección 6.1. Una ruta de docente puede asignarse a una `Community` o a un alumno mediante `PathAssignment`.

## 2. Usuario y perfil

No se usa el usuario por defecto de Django. Cambiarlo después de la primera migración es costoso.

`accounts.User`, subclase de `AbstractUser`:

- `email`: único, es el `USERNAME_FIELD`;
- `email_confirmed`: verdadero en las cuentas ya existentes y en el alta sin buzón; en los contenedores queda en falso hasta abrir el enlace;
- `session_key`: clave de la única sesión abierta. Vacío si la cuenta no está en uso. La migración es `accounts.0006`;
- `username`: no se usa para entrar; puede quedar nulo;
- contraseña: solo el hasher de Django.

`accounts.Profile`:

- `user`: uno a uno, borrado en cascada;
- `display_name`: cadena corta;
- `institution`: cadena opcional;
- `role`: `student`, `teacher` o `admin`. El alta pública solo acepta `student` o `teacher`. Si no se elige, queda `student`. No se cambia con `PATCH /api/v1/auth/me/`. `admin` solo lo crea `manage.py create_admin`;
- `points`: entero. Sube una vez al terminar un reto. El puesto no es una columna: es cuántos perfiles tienen más puntos, más uno;
- `avatar`, `avatar_type`: foto JPG o PNG, o vacío;
- `created_at`, `updated_at`.

`billing.Plan` es un nivel de alumno o de docente. El precio, la vigencia, el navegador, los topes y las funciones están en la fila. Se pueden crear más niveles. `code` es único dentro del tipo. Uno por tipo tiene `is_default`: es el que recibe el alta.

`billing.Subscription` une a la cuenta con un nivel y, si el nivel tiene vigencia, con `paid_until`. `browser_allowed` nulo sigue al nivel; un valor en la suscripción abre o cierra el navegador solo para esa cuenta. El administrador no tiene suscripción. Si la fecha ya pasó, las funciones que aplican son las del nivel por defecto del mismo tipo; la cuenta sigue mostrando el nivel asignado como vencido.

El proyecto `Ejemplos` que se siembra al registrarse no cuenta para `max_projects` ni para `max_algorithms`.

`editor.EditorPreference`, uno a uno con el usuario:

- `theme`: `light` o `dark`;
- `font_size`: entero entre 12 y 28;
- `keymap`: `default` al inicio;
- `indent_size`: entero;
- `autosave`: booleano, verdadero por defecto;
- `locale`: `es` o `en`. Arranca en `es`. Llegó en `0002_preference_locale_and_language`. Cambia los textos de la interfaz y la grafía con la que el editor muestra las palabras reservadas. No reescribe un fuente ya guardado;
- `require_semicolons` e `index_base`: la elección de la cuenta. Un algoritmo nuevo las copia. Los que ya existen conservan su texto y sus propias opciones.

## 3. Proyectos y algoritmos

`projects.Project`

| Campo | Notas |
| --- | --- |
| id | UUID, clave primaria |
| owner | FK a User, `PROTECT` |
| name | 1..120 caracteres |
| description | texto, vacío permitido |
| visibility | `private` o `unlisted` |
| created_at, updated_at, deleted_at | |
| unique | `(owner, name)` donde `deleted_at` es nulo |

`projects.Folder`

| Campo | Notas |
| --- | --- |
| id | UUID |
| project | FK, `CASCADE` |
| parent | FK a sí misma, nulo si es raíz, `CASCADE` |
| name | 1..120 |
| created_at, deleted_at | |
| unique | `(project, parent, name)` donde no está borrada |

La profundidad se valida en el servicio, con un tope de 8, para evitar un ciclo de carpetas. Además se rechaza elegir como padre a un descendiente.

`projects.Algorithm`

| Campo | Notas |
| --- | --- |
| id | UUID |
| project | FK, `CASCADE` |
| folder | FK nula, `SET NULL` si se bordea la carpeta de forma física; con borrado lógico no se anula |
| owner | FK a User, `PROTECT`, desnormalizada; debe coincidir con el dueño del proyecto |
| name | 1..120 |
| source | texto, tope de aplicación 64 KiB |
| language_profile | FK, `PROTECT` |
| language_options | JSON. Vacío significa «usar el perfil». Hoy guarda `require_semicolons` y `index_base` |
| profile_snapshot | JSON, copia de las banderas usadas en la última ejecución |
| current_version | entero, empieza en 1 al primer guardado explícito; 0 si solo hay autoguardado |
| flowchart | JSON nulo. Caché `{source_hash, graph}`. El resumen es `v4`, el perfil, el punto y coma, la base de índices y el fuente |
| created_at, updated_at, deleted_at | |
| unique | entre filas vivas: `(project, name)` si no hay carpeta, y `(project, folder, name)` si la hay |

El fuente vivo está en `Algorithm.source`. El autoguardado lo actualiza y no crea una versión en cada pulsación.

`projects.AlgorithmVersion`

| Campo | Notas |
| --- | --- |
| id | entero |
| algorithm | FK, `CASCADE` |
| number | entero positivo |
| source | texto |
| message | cadena opcional |
| created_by | FK a User, `PROTECT` |
| created_at | |
| unique | `(algorithm, number)` |

Se crea una versión al guardar de forma explícita, al restaurar una versión anterior y al ejecutar, si el fuente difiere de la última versión. Restaurar copia el fuente de esa versión al algoritmo y abre un número nuevo; no reescribe la historia.

`language.LanguageProfile`

| Campo | Notas |
| --- | --- |
| id | entero |
| key | único: `strict`, `flexible`, y los que se añadan |
| name | nombre visible |
| config | JSON validado por un esquema |
| is_system | verdadero para los perfiles de fábrica; no se borran |

El esquema de `config` repite las banderas de `LanguageProfile` del núcleo: `index_base`, `require_semicolons`, `require_declarations`, `implicit_widening`, `allow_equals_assignment` (se guarda, y ya no decide el signo: `=` asigna en todos los perfiles), `allow_globals`, `beginner_warnings`, `keyword_aliases`, límites de instrucciones, tiempo, profundidad, celdas y tamaño de salida.

## 4. Ejecución

`executions.Execution`

| Campo | Notas |
| --- | --- |
| id | UUID |
| algorithm | FK, `PROTECT` |
| version_number | entero nulo si se ejecutó un autoguardado sin versión |
| user | FK, `PROTECT` |
| status | `queued`, `running`, `waiting_input`, `paused`, `completed`, `error`, `cancelled`, `timeout` |
| limits | JSON con los topes aplicados |
| instruction_count | entero |
| started_at, finished_at | |
| índice | `(user, started_at desc)`, `(algorithm, started_at desc)`, `(status)` |

`executions.ExecutionEvent`

Una fila por salida, entrada aceptada, error y fin. No se persiste cada `line_executed`: eso saturaría la base durante un ciclo. Esos eventos van por SSE. En la máquina los emite el proceso de Django. En los contenedores, Redis es el bus y Gunicorn los reenvía. En la ventana de escritorio los emite `local_host` y no se insertan aquí. Sí se guarda el historial de consola del editor web, que el estudiante espera encontrar después. El dato que un `Leer` acepta queda en ese historial como salida.

| Campo | Notas |
| --- | --- |
| id | entero |
| execution | FK, `CASCADE` |
| sequence | entero |
| kind | `output`, `input`, `error`, `status` |
| text | texto acotado |
| line, column | nulos si no aplican |
| code | código de diagnóstico, nulo en la salida normal |
| unique | `(execution, sequence)` |

El error de ejecución no necesita otra tabla. Un evento `kind=error` guarda código, mensaje, línea, columna y sugerencia en columnas propias: `code`, `text`, `line`, `column`, `suggestion`.

## 5. Compartir y auditoría

`projects.ShareLink`

| Campo | Notas |
| --- | --- |
| id | UUID |
| algorithm | FK nula, `CASCADE` |
| project | FK nula, `CASCADE` |
| token_hash | hash del token; el valor en claro se muestra una vez |
| created_by | FK, `PROTECT` |
| expires_at | nulo si no caduca |
| revoked_at | |
| created_at | |
| check | exactamente uno de `algorithm` o `project` es no nulo |

`audit.AuditEvent`

| Campo | Notas |
| --- | --- |
| id | entero |
| actor | FK nula si el actor ya no existe, `SET NULL` |
| action | cadena corta: `auth.login`, `algorithm.delete`, `share.create`, `execution.start` |
| object_type | cadena |
| object_id | UUID en texto |
| metadata | JSON sin secretos ni fuente completo |
| ip_address | |
| created_at | |
| índice | `(actor, created_at desc)`, `(object_type, object_id)` |

## 6. Perfil y comunidades

`accounts.Profile.role` es `student`, `teacher` o `admin`. Si no se elige al crear la cuenta, queda `student`. `PATCH /api/v1/auth/me/` cambia el nombre, la foto y la contraseña, y rechaza un cambio de tipo. `admin` solo lo crea `manage.py create_admin`.

`accounts.SignupPolicy` es una fila, la `accounts.0007`. `student` y `teacher` nacen en verdadero. El administrador los apaga desde su pantalla. Un tipo apagado no aparece en Crear cuenta y el alta lo rechaza.

Una comunidad pertenece a un docente. Solo él la crea, la lista y la borra. `Community.subject` dice de qué materia es: `fundamentos`, `bases`, `objetos` o `software`. `classroom.0005` dejó en `fundamentos` las que ya existían. El nombre es único entre las suyas de la misma materia (`uniq_community_owner_subject_name`). Hay un tope de 30 comunidades y de 200 personas por comunidad.

`classroom.Membership` une la comunidad con un usuario que ya tiene cuenta. No se registran personas desde la comunidad. El docente busca por nombre o correo, entre alumnos y otros docentes, y agrega el resultado a una comunidad suya. No puede agregarse a sí mismo. La lista de alumnos y la de docentes salen del perfil actual de cada miembro.

`Community.translation_enabled` y `Community.paste_enabled` nacen en verdadero. En la membresía los dos nacen nulos y, mientras lo están, heredan el valor de la comunidad. Un valor verdadero o falso en la membresía es el ajuste de ese alumno. El código traducido no se guarda.

`Community.focus_watch` nace en falso y `Community.focus_limit` en nulo; si tiene valor, va de 1 a 10 (`community_focus_limit`). `Membership.focus_watch` nace nulo y hereda el de la comunidad, con la misma regla que traducir y pegar.

`Community.hidden` nace en falso. `classroom.0009` agrega esa columna. Una comunidad oculta no aparece en las listas de asignación, avance, exámenes, mensajes, alumnos ni en la selección de trabajos de los editores y de Lenguajes. El docente la sigue viendo en Comunidades para volver a mostrarla.

`ExerciseFeedback` es la calificación de un docente sobre un ejercicio de un alumno: apunta a un `Algorithm` o a un `LanguageProgram`, nunca a los dos (`feedback_one_exercise`). Guarda la nota, de 0 a 100 con dos decimales o nula, el comentario y las fechas. Hay una por docente y algoritmo, y una por docente y programa. `ExerciseFocus` guarda el registro de salidas de un alumno en un algoritmo o en un programa, uno por ejercicio, en un JSON. Borrar el alumno, el docente, el algoritmo o el programa borra esas filas.

No hay actividades ni entregas en el aula. Esas tablas siguen sin existir.

## 6.1 Laboratorio

El laboratorio no usa las tablas de proyectos ni de ejecuciones. Vive en `server/apps/learning`, con los modelos repartidos en `models/content.py`, `models/attempts.py`, `models/mastery.py` y `models/practice.py`.

Hay rutas, unidades, retos, casos de prueba, pistas, intentos, fotos del workspace, usos de pista, predicciones, reflexiones, conceptos y dominio. La migración `0002_seed_concepts` carga seis conceptos (`variable`, `assignment`, `io`, `operator`, `if`, `while`). `0003_seed_path` carga la ruta Fundamentos. `0006_control_challenges` suma `Si` y `Mientras`. `0007_switch_for_repeat` suma `Segun`, `Para` y `Repetir`. Cada reto puede llevar `time_limit_seconds`; si es nulo, no hay límite. Al cerrar un intento, terminado o sin tiempo, se guarda `elapsed_seconds`. Un intento apunta a un usuario y no es una fila de `executions.Execution`. `Practice` guarda una práctica libre de ese usuario: nombre único entre las suyas, el JSON del lienzo y el pseudocódigo. Hay un tope de 40. No es un algoritmo del banco de trabajo.

`learning.0020` agrega `ChallengeFigure`: una imagen del enunciado de un reto, con su dueño, los bytes, el tipo (`image/jpeg`, `image/png`, `image/gif` o `image/webp`) y la fecha. El reto es nulo hasta que un enunciado guardado la nombra. El enunciado, en Markdown, guarda solo la dirección `/api/v1/learning/figures/{id}/`. Borrar el reto o el docente borra sus imágenes. El enunciado del reto admite hasta 200 000 caracteres. La salida esperada de un caso admite hasta 100 000. Un caso admite hasta 120 entradas, también vacías. Las etapas pedidas viven en `Challenge.restrictions["stages"]`; no es una columna nueva. Al quitar una etapa, sus puntos de la rúbrica pasan a Autonomía.

`learning.0021` agrega `ChallengeAttempt.focus`, un JSON que nace vacío. Si el alumno está vigilado al empezar, guarda el límite, las salidas, el tiempo fuera, las salidas de pantalla completa, los intentos de pegar, hasta 200 eventos y si se entregó solo.

`learning.0022` agrega `PathEntry.max_attempts`: nulo es ilimitado; con valor, de 1 a 100. Cuenta los intentos del alumno en ese reto y esa ruta. Intentos, historial y notas se acotan a la ruta: el mismo reto en dos rutas se califica por separado.

`learning.0023` agrega `LearningPath.subject`: `fundamentos` u `objetos`. El nombre y la posición son únicos por materia. Las rutas y bancos que ya existían quedan en `fundamentos`. La misma migración siembra el banco de Programación orientada a objetos y sus conceptos. `learning.0024` llena ese banco, publica **De básico a avanzado** y siembra el concurso de objetos. `learning.0025` quita el lenguaje fijo de esos retos de código.

## 6.2 Lenguajes

`server/apps/languages` guarda en `LanguageProgram` el código de la ventana Lenguajes: dueño, nombre de hasta 120 caracteres, lenguaje (`python`, `javascript`, `typescript`, `java`, `c`, `cpp` o `csharp`, en `language_program_language`), fuente y fechas. El nombre es único por dueño y lenguaje (`uniq_language_program_name`). El índice por dueño y fecha de cambio ordena Mis programas. El servicio limita el fuente a 256 KB y a 300 programas por cuenta. Borrar la cuenta borra sus programas.

## 6.3 Mensajes

`server/apps/chat` guarda los mensajes. `Conversation` es `personal` o `group`, de una materia y de una comunidad. La personal une a un docente con un alumno; la de grupo no tiene ninguno de los dos y la ven el dueño y todos los miembros. `Message` guarda remitente, texto y fecha. `ReadCursor` guarda hasta cuándo leyó cada persona una conversación; lo que escribió otro después de esa marca cuenta como sin leer. `MessageLifetime` es una fila con las horas que vive un mensaje, de 1 a 8760, y nace en 24. Lo vencido se borra al usar los mensajes y con `python manage.py purge_chat_messages`. Borrar la comunidad o la cuenta borra sus conversaciones y sus mensajes.

## 6.4 Exámenes

`server/apps/exams` guarda los exámenes. `Exam` es de un docente, de una comunidad suya y de la materia de esa comunidad. Guarda título, instrucciones, apertura y cierre opcionales, duración de 1 a 480 minutos o sin límite, de 1 a 20 intentos, cómo se elige la nota oficial (`highest`, `average`, `first` o `last`), si mezcla preguntas y opciones, la navegación (`free` o `sequential`), si va una pregunta por página, la nota para aprobar, cuándo se muestra la calificación (`immediate` o `after_close`), para quién es (`all` o `selected`) y si ya está asignado. `ExamSeat` lista a los alumnos elegidos. `ExamQuestion` guarda posición, tipo, enunciado, puntos, retroalimentación y un `payload` JSON con lo propio de cada uno de los diez tipos, incluidas las respuestas correctas.

`ExamAttempt` es un intento de un alumno: número, estado (`open`, `submitted` o `graded`), inicio, límite, entrega, el orden que vio (`layout`), puntos, máximo, porcentaje, si aprobó y, desde `exams.0002`, el registro de salidas en `focus`. `ExamResponse` guarda la respuesta a cada pregunta, sus puntos, si está pendiente, el comentario del docente y el detalle de la calificación. `ExamNotice` es un aviso para el alumno: `assigned` al asignar, uno por examen y alumno, y `graded` al quedar calificado un intento, uno por intento. `read_at` marca la lectura.

Las restricciones viven en la base: materia conocida, valores de cada campo de elección, duración, intentos, nota mínima, apertura antes del cierre, puntos entre 0 y 100, una posición por pregunta, un número por intento, una respuesta por pregunta y un aviso de cada tipo. Borrar el docente, el grupo o el examen borra lo que cuelga de él.

## 7. Políticas de borrado

| Acción | Efecto |
| --- | --- |
| Papelera de algoritmo o proyecto | `deleted_at` ahora. Deja de listarse. Se puede restaurar |
| Vaciar papelera | borrado físico del algoritmo, sus versiones, eventos de ejecución y enlaces |
| Borrar usuario | se rechaza si posee proyectos vivos. Primero debe vaciarlos. Luego se anonimiza la auditoría (`actor` nulo) |
| Borrar perfil de lenguaje de sistema | prohibido |
| Mensaje más viejo que la duración | borrado físico al usar los mensajes, al guardar la duración o con `purge_chat_messages` |
| Eliminar un examen | borrado físico del examen, sus preguntas, alumnos elegidos y avisos. Se rechaza si ya hay intentos |

## 8. Límites que también son datos

El servicio rechaza, antes de llamar al núcleo:

- fuente de más de 64 KiB;
- nombre vacío o con caracteres de control;
- más de 200 algoritmos vivos por proyecto;
- más de 50 proyectos vivos por usuario.

Esas cifras son de arranque y viven en ajustes, no repartidas por los modelos.
