import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import type { ClassroomStudent } from "../api"
import { LocaleProvider } from "../i18n"
import { DiagramPeek } from "./DiagramPeek"

const students: ClassroomStudent[] = [
  { id: 138, display_name: "UML UI", email: "uml.ui@ejemplo.test", communities: ["Grupo UML"] },
]

describe("vista de diagramas en Lenguajes", () => {
  it("deja al alumno elegir un diagrama de clases", () => {
    const html = renderToStaticMarkup(
      <LocaleProvider locale="es">
        <DiagramPeek students={[]} seeStudents={false} />
      </LocaleProvider>,
    )
    expect(html).toContain("Diagrama de clases")
    expect(html).toContain("Elige un diagrama de clases para verlo aquí, en solo lectura.")
    expect(html).not.toContain(">Grupo<")
    expect(html).not.toContain(">Algoritmo<")
  })

  it("deja al docente elegir el grupo y el alumno", () => {
    const html = renderToStaticMarkup(
      <LocaleProvider locale="es">
        <DiagramPeek students={students} seeStudents />
      </LocaleProvider>,
    )
    expect(html).toContain(">Grupo<")
    expect(html).toContain("Mis proyectos")
    expect(html).toContain("Grupo UML")
    expect(html).toContain("Diagrama de clases")
  })
})
