import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { Account } from "../api"
import { LocaleProvider } from "../i18n"
import { LeaveSubjectProvider } from "../subjects/leave"
import { vehicleExample } from "./example"
import { UmlCanvas } from "./UmlCanvas"
import { UmlStudio } from "./UmlStudio"

function account(): Account {
  return {
    id: 7,
    email: "ana@example.com",
    display_name: "Ana Ruiz",
    institution: "",
    role: "student",
    points: 12,
    rank: 4,
    translation_enabled: true,
    paste_enabled: true,
    avatar: null,
    plan: {
      code: "gratis",
      name: "Gratis",
      audience: "student",
      price_cents: 0,
      currency: "MXN",
      period_days: 30,
      status: "active",
      paid_until: null,
      days_remaining: 9,
    },
    access: {
      browser_app: true,
      features: {},
      limits: { max_projects: null, max_algorithms: null, max_executions_per_day: 3 },
    },
    usage: { projects: 1, algorithms: 2, executions_today: 0 },
  }
}

describe("materia de programación orientada a objetos", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("deja el lienzo al centro y las figuras de clases a la derecha, sin el editor de código", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
    const html = renderToStaticMarkup(
      <LocaleProvider locale="es">
        <LeaveSubjectProvider leave={() => undefined}>
          <UmlStudio account={account()} onAccount={() => undefined} onOpenCommunities={() => undefined} onOpenLanguages={() => undefined} onOpenLab={() => undefined} />
        </LeaveSubjectProvider>
      </LocaleProvider>,
    )
    expect(html).toContain("uml-canvas")
    expect(html).toContain("Editor de diagrama de clases")
    expect(html).toContain("Clase abstracta")
    expect(html).toContain("Interfaz")
    expect(html).toContain("Enumeración")
    expect(html).toContain("Generalización")
    expect(html).toContain("Composición")
    expect(html).toContain("Agregación")
    expect(html).toContain("Realización")
    expect(html).toContain("Dependencia")
    expect(html).toContain("Diagrama de clases")
    expect(html).toContain(">Proyectos<")
    expect(html).toContain("Nuevo proyecto")
    expect(html).toContain(">Crear proyecto<")
    expect(html).toContain(">Abrir<")
    expect(html).toContain(">Descargar<")
    expect(html).toContain(">Traducir<")
    expect(html).toContain(">SVG<")
    expect(html).toContain(">PNG<")
    expect(html).toContain(">PDF<")
    expect(html).toContain("Ajustar proyectos")
    expect(html).toContain("Ajustar figuras")
    expect(html).toContain("Suelta aquí las figuras")
    expect(html).toContain(">Materias<")
    expect(html).toContain(">Lenguajes<")
    expect(html).not.toContain(">Laboratorio<")
    const withLab = account()
    withLab.access = { ...withLab.access!, features: { lab: true } }
    const labHtml = renderToStaticMarkup(
      <LocaleProvider locale="es">
        <LeaveSubjectProvider leave={() => undefined}>
          <UmlStudio account={withLab} onAccount={() => undefined} onOpenCommunities={() => undefined} onOpenLanguages={() => undefined} onOpenLab={() => undefined} />
        </LeaveSubjectProvider>
      </LocaleProvider>,
    )
    expect(labHtml).toContain(">Laboratorio<")
    expect(html).toContain(">Unirme<")
    expect(html).not.toContain(">Comunidades<")
    expect(html).not.toContain(">Alumnos<")
    expect(html).not.toContain("Pseudocódigo")
    expect(html).not.toContain("Ejecutar")
    expect(html).not.toContain("Nassi")
  })

  it("muestra Unirme al alumno y al docente, y Comunidades solo al docente con esa función", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
    const teacher = account()
    teacher.role = "teacher"
    teacher.access = { ...teacher.access!, features: { communities: true } }
    const html = renderToStaticMarkup(
      <LocaleProvider locale="es">
        <LeaveSubjectProvider leave={() => undefined}>
          <UmlStudio account={teacher} onAccount={() => undefined} onOpenCommunities={() => undefined} onOpenLanguages={() => undefined} onOpenLab={() => undefined} />
        </LeaveSubjectProvider>
      </LocaleProvider>,
    )
    expect(html).toContain(">Unirme<")
    expect(html).toContain(">Comunidades<")
    expect(html).toContain(">Alumnos<")
    expect(html).toContain(">Crear proyecto<")
    teacher.access = { ...teacher.access!, features: { communities: false } }
    const hidden = renderToStaticMarkup(
      <LocaleProvider locale="es">
        <LeaveSubjectProvider leave={() => undefined}>
          <UmlStudio account={teacher} onAccount={() => undefined} onOpenCommunities={() => undefined} onOpenLanguages={() => undefined} onOpenLab={() => undefined} />
        </LeaveSubjectProvider>
      </LocaleProvider>,
    )
    expect(hidden).toContain(">Unirme<")
    expect(hidden).not.toContain(">Comunidades<")
  })

  it("dibuja el ejemplo con herencia, composición y visibilidad", () => {
    const diagram = vehicleExample()
    const html = renderToStaticMarkup(
      <UmlCanvas
        nodes={diagram.nodes}
        edges={diagram.edges}
        view={{ x: -40, y: -40, w: 1400, h: 900 }}
        selectedId={null}
        pendingId={null}
        cursor={null}
        emptyLabel=""
        canvasLabel="Editor de diagrama de clases"
        deleteLineLabel="Borrar línea"
        onBackgroundPointerDown={() => undefined}
        onNodePointerDown={() => undefined}
        onNodeDoubleClick={() => undefined}
        onEdgePointerDown={() => undefined}
        onDeleteEdge={() => undefined}
      />,
    )
    expect(html).toContain("Vehiculo")
    expect(html).toContain("Automovil")
    expect(html).toContain("Conducible")
    expect(html).toContain("«abstract»")
    expect(html).toContain("«interface»")
    expect(html).toContain("«enumeration»")
    expect(html).toContain("- marca: Cadena")
    expect(html).toContain("+ arrancar(): Vacio")
    expect(html).toContain("0..*")
    expect(html).toContain("uml-diamond")
    expect(html).toContain("uml-triangle")
    const selected = renderToStaticMarkup(
      <UmlCanvas
        nodes={diagram.nodes}
        edges={diagram.edges}
        view={{ x: -40, y: -40, w: 1400, h: 900 }}
        selectedId={diagram.edges[0].id}
        pendingId={null}
        cursor={null}
        emptyLabel=""
        canvasLabel="Editor de diagrama de clases"
        deleteLineLabel="Borrar línea"
        onBackgroundPointerDown={() => undefined}
        onNodePointerDown={() => undefined}
        onNodeDoubleClick={() => undefined}
        onEdgePointerDown={() => undefined}
        onDeleteEdge={() => undefined}
      />,
    )
    expect(selected).toContain("uml-line-delete")
    expect(selected).toContain("Borrar línea")
  })
})
