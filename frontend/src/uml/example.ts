import { emptyAttribute, emptyMethod, emptyParam, type UmlEdge, type UmlNode } from "./model"

function attr(
  id: string,
  name: string,
  type: string,
  visibility: UmlNode["attributes"][number]["visibility"] = "private",
): UmlNode["attributes"][number] {
  return { ...emptyAttribute(name), id, name, type, visibility }
}

function method(
  id: string,
  name: string,
  returnType: string,
  extra: Partial<UmlNode["methods"][number]> = {},
): UmlNode["methods"][number] {
  return { ...emptyMethod(name), id, name, returnType, ...extra }
}

function node(
  id: string,
  kind: UmlNode["kind"],
  name: string,
  x: number,
  y: number,
  extra: Partial<UmlNode> = {},
): UmlNode {
  return {
    id,
    kind,
    name,
    stereotype: "",
    x,
    y,
    attributes: [],
    methods: [],
    literals: [],
    note: "",
    ...extra,
  }
}

function link(
  id: string,
  kind: UmlEdge["kind"],
  source: string,
  target: string,
  extra: Partial<UmlEdge> = {},
): UmlEdge {
  return {
    id,
    kind,
    source,
    target,
    sourceMultiplicity: "",
    targetMultiplicity: "",
    sourceRole: "",
    targetRole: "",
    name: "",
    ...extra,
  }
}

/** Classroom example: vehicles, composition, inheritance, interface, and enumeration. */
export function vehicleExample(): { nodes: UmlNode[]; edges: UmlEdge[] } {
  const nodes: UmlNode[] = [
    node("vehiculo", "abstract", "Vehiculo", 360, 40, {
      attributes: [attr("marca", "marca", "Cadena"), attr("color", "color", "Color")],
      methods: [
        method("arrancar", "arrancar", "Vacio"),
        method("detener", "detener", "Vacio"),
        method("tipo", "tipo", "Cadena", { abstract: true }),
      ],
    }),
    node("auto", "class", "Automovil", 80, 280, {
      attributes: [attr("puertas", "puertas", "Entero"), attr("motor", "motor", "Motor")],
      methods: [
        method("auto-ctor", "Automovil", "", {
          ctor: true,
          params: [{ ...emptyParam("marca"), id: "p-marca", name: "marca", type: "Cadena" }],
        }),
        method("tipo-auto", "tipo", "Cadena"),
        method("conducir", "conducir", "Vacio"),
      ],
    }),
    node("moto", "class", "Motocicleta", 640, 280, {
      attributes: [attr("cilindraje", "cilindraje", "Entero")],
      methods: [method("tipo-moto", "tipo", "Cadena")],
    }),
    node("motor", "class", "Motor", 80, 520, {
      attributes: [attr("hp", "caballos", "Entero", "private"), attr("encendido", "encendido", "Logico")],
      methods: [method("encender", "encender", "Vacio")],
    }),
    node("persona", "class", "Persona", 640, 520, {
      attributes: [attr("nombre", "nombre", "Cadena"), attr("licencia", "licencia", "Cadena")],
      methods: [method("asignar", "asignar", "Vacio", { params: [{ ...emptyParam("auto"), id: "p-auto", name: "auto", type: "Automovil" }] })],
    }),
    node("conduc", "interface", "Conducible", 360, 300, {
      methods: [method("conducir-i", "conducir", "Vacio", { abstract: true })],
    }),
    node("color", "enum", "Color", 680, 40, {
      literals: ["ROJO", "AZUL", "NEGRO"],
    }),
    node("nota", "note", "La clase abstracta no se instancia.", 80, 40, {
      note: "La clase abstracta no se instancia. Automovil y Motocicleta heredan de Vehiculo.",
    }),
  ]
  const edges: UmlEdge[] = [
    link("g-auto", "generalization", "auto", "vehiculo"),
    link("g-moto", "generalization", "moto", "vehiculo"),
    link("r-auto", "realization", "auto", "conduc"),
    link("c-motor", "composition", "auto", "motor", {
      sourceMultiplicity: "1",
      targetMultiplicity: "1",
      sourceRole: "automovil",
      targetRole: "motor",
    }),
    link("a-persona", "association", "persona", "auto", {
      sourceMultiplicity: "1",
      targetMultiplicity: "0..*",
      sourceRole: "dueño",
      targetRole: "vehiculos",
      name: "posee",
    }),
    link("d-color", "dependency", "vehiculo", "color"),
    link("n-nota", "note", "nota", "vehiculo"),
  ]
  return { nodes, edges }
}
