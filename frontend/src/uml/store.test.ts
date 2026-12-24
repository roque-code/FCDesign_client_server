import { afterEach, describe, expect, it, vi } from "vitest"

import { readStore, writeStore, type UmlStore } from "./store"

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
  }
}

function sample(name: string): UmlStore {
  return {
    activeId: "p1",
    projects: [{ id: "p1", name, nodes: [], edges: [] }],
  }
}

describe("almacen local del diagrama de clases", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("guarda y lee los proyectos de cada cuenta por separado", () => {
    vi.stubGlobal("localStorage", memoryStorage())
    writeStore(7, sample("Alumno"))
    writeStore(8, sample("Docente"))
    expect(readStore(7)?.projects[0]?.name).toBe("Alumno")
    expect(readStore(8)?.projects[0]?.name).toBe("Docente")
  })

  it("no entrega a otra cuenta los proyectos de la clave anterior", () => {
    const storage = memoryStorage()
    vi.stubGlobal("localStorage", storage)
    storage.setItem(
      "traza.uml.projects.v1",
      JSON.stringify({ version: 1, ...sample("Compartido") }),
    )
    expect(readStore(8)).toBeNull()
    storage.setItem("traza.uml.projects.owner", "7")
    expect(readStore(7)?.projects[0]?.name).toBe("Compartido")
    expect(readStore(8)).toBeNull()
  })
})
