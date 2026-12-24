import { describe, expect, it } from "vitest"

import { vehicleExample } from "./example"
import { nodeBox } from "./geometry"
import {
  attributeLine,
  connectPair,
  createNode,
  methodLine,
  type LinkKind,
  type UmlNode,
} from "./model"
import { parseStore } from "./store"

function figure(id: string, kind: UmlNode["kind"], x = 0, y = 0): UmlNode {
  return { ...createNode(kind, x, y, id), id }
}

function join(first: UmlNode, second: UmlNode, kind: LinkKind) {
  return connectPair([first, second], [], first.id, second.id, kind)
}

describe("diagrama de clases", () => {
  it("escribe atributos y métodos con visibilidad, tipo y parámetros", () => {
    const persona = createNode("class", 0, 0, "Persona")
    persona.attributes[0] = {
      ...persona.attributes[0],
      visibility: "private",
      name: "edad",
      type: "Entero",
      defaultValue: "0",
    }
    persona.methods[0] = {
      ...persona.methods[0],
      visibility: "public",
      name: "saludar",
      returnType: "Cadena",
      params: [{ id: "p1", name: "trato", type: "Cadena", defaultValue: "" }],
    }
    expect(attributeLine(persona.attributes[0])).toBe("- edad: Entero = 0")
    expect(methodLine(persona.methods[0])).toBe("+ saludar(trato: Cadena): Cadena")
  })

  it("une herencia, realización y composición con las figuras correctas", () => {
    const hija = figure("auto", "class")
    const padre = figure("vehiculo", "abstract", 200, 0)
    const cara = figure("conduc", "interface", 0, 200)
    const motor = figure("motor", "class", 200, 200)
    const nota = figure("nota", "note", 400, 0)

    const herencia = join(hija, padre, "generalization")
    expect(herencia.ok).toBe(true)
    if (herencia.ok) expect(herencia.edges[0]).toMatchObject({ kind: "generalization", source: "auto", target: "vehiculo" })

    const malaHerencia = join(hija, cara, "generalization")
    expect(malaHerencia).toEqual({ ok: false, reason: "generalization" })

    const realiza = join(hija, cara, "realization")
    expect(realiza.ok).toBe(true)

    const malaRealiza = join(hija, padre, "realization")
    expect(malaRealiza).toEqual({ ok: false, reason: "realization" })

    const todo = join(hija, motor, "composition")
    expect(todo.ok).toBe(true)
    if (todo.ok) {
      expect(todo.edges[0].sourceMultiplicity).toBe("1")
      expect(todo.edges[0].targetMultiplicity).toBe("1..*")
    }

    expect(join(nota, padre, "composition")).toEqual({ ok: false, reason: "kind" })
    expect(join(nota, padre, "note").ok).toBe(true)
    expect(join(hija, padre, "note")).toEqual({ ok: false, reason: "note" })
  })

  it("crece la caja con los miembros y lee el almacén", () => {
    const corta = createNode("class", 10, 20, "A")
    const larga = createNode("class", 10, 20, "A")
    larga.attributes.push({
      ...larga.attributes[0],
      id: "extra",
      name: "descripcionMuyLarga",
      type: "Cadena",
    })
    expect(nodeBox(larga).h).toBeGreaterThan(nodeBox(corta).h)
    expect(nodeBox(larga).w).toBeGreaterThan(nodeBox(corta).w)

    const sample = vehicleExample()
    const parsed = parseStore({
      activeId: "p1",
      projects: [{ id: "p1", name: "Aula", nodes: sample.nodes, edges: sample.edges }],
    })
    expect(parsed?.projects[0].nodes.map((node) => node.name)).toContain("Vehiculo")
    expect(parsed?.projects[0].edges.some((edge) => edge.kind === "composition")).toBe(true)
  })
})
