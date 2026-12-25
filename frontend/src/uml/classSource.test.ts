import { describe, expect, it } from "vitest"

import { dumpClassSource, looksLikeClassDiagram, parseClassSource } from "./classSource"
import { createNode } from "./model"

describe("diagrama de clases del laboratorio", () => {
  it("lee y escribe el mismo diagrama", () => {
    const node = createNode("class", 20, 30, "Cita")
    const source = dumpClassSource({ nodes: [node], edges: [] })
    const parsed = parseClassSource(source)
    expect(parsed.nodes[0]?.name).toBe("Cita")
    expect(looksLikeClassDiagram(source)).toBe(true)
  })

  it("no toma un diagrama de casos de uso como diagrama de clases", () => {
    const source = JSON.stringify({
      nodes: [{ id: "a", kind: "actor", name: "Cliente", x: 0, y: 0 }],
      edges: [],
    })
    expect(looksLikeClassDiagram(source)).toBe(false)
  })
})
