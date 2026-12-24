import { describe, expect, it } from "vitest"

import { vehicleExample } from "./example"
import { parseDiagramFile, serializeDiagram } from "./store"
import { UML_LANGUAGES, translateDiagram } from "./translate"

describe("diagrama de clases: archivo y traducción", () => {
  it("guarda y vuelve a leer el diagrama", () => {
    const sample = vehicleExample()
    const text = serializeDiagram({ id: "p1", name: "Aula", nodes: sample.nodes, edges: sample.edges })
    const parsed = parseDiagramFile(JSON.parse(text))
    expect(parsed?.name).toBe("Aula")
    expect(parsed?.nodes.map((node) => node.name)).toContain("Vehiculo")
    expect(parsed?.edges.some((edge) => edge.kind === "composition")).toBe(true)
    expect(parseDiagramFile({ kind: "otro" })).toBeNull()
  })

  it("traduce el ejemplo a los lenguajes orientados a objetos de la plataforma", () => {
    const sample = vehicleExample()
    const translations = translateDiagram(sample.nodes, sample.edges)
    expect(translations.map((item) => item.language)).toEqual([...UML_LANGUAGES])
    expect(translations.some((item) => item.language === "c")).toBe(false)

    const python = translations.find((item) => item.language === "python")?.code ?? ""
    expect(python).toContain("class Vehiculo(ABC)")
    expect(python).toContain("class Automovil(Vehiculo, Conducible)")
    expect(python).toContain("def __init__(self, marca: str)")
    expect(python).not.toContain("def Automovil(")
    expect(python).toContain("class Color(Enum)")
    expect(python).toContain("self._motor")
    expect(python).toContain("self._vehiculos: list[Automovil]")
    expect(python).toContain("# La clase abstracta no se instancia.")

    const java = translations.find((item) => item.language === "java")?.code ?? ""
    expect(java).toContain("abstract class Vehiculo")
    expect(java).toContain("class Automovil extends Vehiculo implements Conducible")
    expect(java).toContain("interface Conducible")
    expect(java).toContain("enum Color")

    const typescript = translations.find((item) => item.language === "typescript")?.code ?? ""
    expect(typescript).toContain("abstract class Vehiculo")
    expect(typescript).toContain("class Automovil extends Vehiculo implements Conducible")
    expect(typescript).toContain("interface Conducible")

    const cpp = translations.find((item) => item.language === "cpp")?.code ?? ""
    expect(cpp).toContain("class Automovil : public Vehiculo, public Conducible")
    expect(cpp).toContain("enum class Color")

    const csharp = translations.find((item) => item.language === "csharp")?.code ?? ""
    expect(csharp).toContain("class Automovil : Vehiculo, Conducible")
  })
})
