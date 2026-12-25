import { describe, expect, it } from "vitest"

import { canLink, dumpDiagram, parseDiagram, type UseCaseNode } from "./model"

function node(kind: UseCaseNode["kind"], id: string): UseCaseNode {
  return { id, kind, name: id, x: 0, y: 0 }
}

describe("diagrama de casos de uso", () => {
  it("lee y escribe el mismo diagrama", () => {
    const source = dumpDiagram({
      nodes: [node("actor", "a"), node("usecase", "u")],
      edges: [{ id: "e", kind: "association", source: "a", target: "u" }],
    })
    const parsed = parseDiagram(source)
    expect(parsed.nodes).toHaveLength(2)
    expect(parsed.edges[0]?.kind).toBe("association")
  })

  it("une actor con caso de uso y dos casos con include", () => {
    expect(canLink("association", node("actor", "a"), node("usecase", "u"))).toBe(true)
    expect(canLink("include", node("usecase", "u"), node("usecase", "v"))).toBe(true)
    expect(canLink("include", node("actor", "a"), node("usecase", "u"))).toBe(false)
    expect(canLink("generalization", node("actor", "a"), node("actor", "b"))).toBe(true)
  })
})
