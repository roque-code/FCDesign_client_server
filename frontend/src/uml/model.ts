export type NodeKind = "class" | "abstract" | "interface" | "enum" | "note"

export type Visibility = "public" | "private" | "protected" | "package"

export type LinkKind =
  | "association"
  | "directed"
  | "aggregation"
  | "composition"
  | "generalization"
  | "realization"
  | "dependency"
  | "note"

export type UmlParam = {
  id: string
  name: string
  type: string
  defaultValue: string
}

export type UmlAttribute = {
  id: string
  visibility: Visibility
  name: string
  type: string
  multiplicity: string
  defaultValue: string
  static: boolean
  readonly: boolean
  derived: boolean
}

export type UmlMethod = {
  id: string
  visibility: Visibility
  name: string
  returnType: string
  params: UmlParam[]
  static: boolean
  abstract: boolean
  ctor: boolean
}

export type UmlNode = {
  id: string
  kind: NodeKind
  name: string
  stereotype: string
  x: number
  y: number
  attributes: UmlAttribute[]
  methods: UmlMethod[]
  literals: string[]
  note: string
}

export type UmlEdge = {
  id: string
  kind: LinkKind
  source: string
  target: string
  sourceMultiplicity: string
  targetMultiplicity: string
  sourceRole: string
  targetRole: string
  name: string
}

export type Selection = { type: "node" | "edge"; id: string }

export type ConnectReason = "same" | "exists" | "kind" | "generalization" | "realization" | "note"

export type ConnectResult =
  | { ok: true; nodes: UmlNode[]; edges: UmlEdge[]; select: Selection }
  | { ok: false; reason: ConnectReason }

export const VISIBILITIES: readonly Visibility[] = ["public", "private", "protected", "package"]

export const DATA_TYPES = ["Entero", "Real", "Cadena", "Logico", "Caracter", "Vacio"] as const

const VIS_MARK: Record<Visibility, string> = {
  public: "+",
  private: "-",
  protected: "#",
  package: "~",
}

const KINDS = new Set<NodeKind>(["class", "abstract", "interface", "enum", "note"])
const LINKS = new Set<LinkKind>([
  "association",
  "directed",
  "aggregation",
  "composition",
  "generalization",
  "realization",
  "dependency",
  "note",
])
const VIS = new Set<Visibility>(VISIBILITIES)

export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  return `uml-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function isClassifier(kind: NodeKind): boolean {
  return kind !== "note"
}

export function isClassLike(kind: NodeKind): boolean {
  return kind === "class" || kind === "abstract"
}

export function visibilityMark(value: Visibility): string {
  return VIS_MARK[value]
}

export function normalizeVisibility(value: unknown): Visibility {
  return typeof value === "string" && VIS.has(value as Visibility) ? (value as Visibility) : "private"
}

export function normalizeKind(value: unknown): NodeKind | null {
  return typeof value === "string" && KINDS.has(value as NodeKind) ? (value as NodeKind) : null
}

export function normalizeLink(value: unknown): LinkKind | null {
  return typeof value === "string" && LINKS.has(value as LinkKind) ? (value as LinkKind) : null
}

export function emptyAttribute(name = "atributo"): UmlAttribute {
  return {
    id: newId(),
    visibility: "private",
    name,
    type: "Entero",
    multiplicity: "",
    defaultValue: "",
    static: false,
    readonly: false,
    derived: false,
  }
}

export function emptyParam(name = "dato"): UmlParam {
  return { id: newId(), name, type: "Entero", defaultValue: "" }
}

export function emptyMethod(name = "operacion"): UmlMethod {
  return {
    id: newId(),
    visibility: "public",
    name,
    returnType: "Vacio",
    params: [],
    static: false,
    abstract: false,
    ctor: false,
  }
}

export function attributeLine(attr: UmlAttribute): string {
  const derived = attr.derived ? "/" : ""
  const name = attr.name.trim() || "?"
  const type = attr.type.trim() ? `: ${attr.type.trim()}` : ""
  const mult = attr.multiplicity.trim() ? ` [${attr.multiplicity.trim()}]` : ""
  const value = attr.defaultValue.trim() ? ` = ${attr.defaultValue.trim()}` : ""
  const frozen = attr.readonly ? " {readonly}" : ""
  return `${visibilityMark(attr.visibility)} ${derived}${name}${type}${mult}${value}${frozen}`
}

export function methodLine(method: UmlMethod): string {
  const params = method.params
    .map((param) => {
      const name = param.name.trim() || "?"
      const type = param.type.trim() ? `: ${param.type.trim()}` : ""
      const value = param.defaultValue.trim() ? ` = ${param.defaultValue.trim()}` : ""
      return `${name}${type}${value}`
    })
    .join(", ")
  const name = method.name.trim() || "?"
  if (method.ctor) return `${visibilityMark(method.visibility)} ${name}(${params})`
  const ret = method.returnType.trim() ? `: ${method.returnType.trim()}` : ""
  return `${visibilityMark(method.visibility)} ${name}(${params})${ret}`
}

export function stereotypeOf(node: UmlNode): string {
  if (node.stereotype.trim()) return node.stereotype.trim()
  if (node.kind === "abstract") return "abstract"
  if (node.kind === "interface") return "interface"
  if (node.kind === "enum") return "enumeration"
  return ""
}

export function memberLines(node: UmlNode): { attributes: string[]; methods: string[] } {
  if (node.kind === "note") return { attributes: [], methods: [] }
  if (node.kind === "enum") {
    return { attributes: node.literals.map((item) => item.trim() || "?"), methods: node.methods.map(methodLine) }
  }
  return { attributes: node.attributes.map(attributeLine), methods: node.methods.map(methodLine) }
}

export function createNode(kind: NodeKind, x: number, y: number, name: string): UmlNode {
  const node: UmlNode = {
    id: newId(),
    kind,
    name,
    stereotype: "",
    x: 0,
    y: 0,
    attributes: [],
    methods: [],
    literals: kind === "enum" ? ["VALOR"] : [],
    note: kind === "note" ? name : "",
  }
  if (kind === "class" || kind === "abstract") {
    node.attributes = [emptyAttribute("id")]
    node.methods = [emptyMethod(kind === "abstract" ? "operacion" : "operacion")]
    if (kind === "abstract") node.methods[0] = { ...node.methods[0], abstract: true }
  }
  if (kind === "interface") {
    node.methods = [{ ...emptyMethod("operacion"), abstract: true }]
  }
  return { ...node, x, y }
}

export function placeNode(kind: NodeKind, x: number, y: number, name: string, size: { w: number; h: number }): UmlNode {
  const node = createNode(kind, 0, 0, name)
  return { ...node, x: Math.round((x - size.w / 2) / 8) * 8, y: Math.round((y - size.h / 2) / 8) * 8 }
}

export function removeNode(nodes: UmlNode[], edges: UmlEdge[], id: string): { nodes: UmlNode[]; edges: UmlEdge[] } {
  return {
    nodes: nodes.filter((node) => node.id !== id),
    edges: edges.filter((edge) => edge.source !== id && edge.target !== id),
  }
}

function linked(edges: UmlEdge[], left: string, right: string, kind: LinkKind): boolean {
  return edges.some(
    (edge) =>
      edge.kind === kind &&
      ((edge.source === left && edge.target === right) || (edge.source === right && edge.target === left)),
  )
}

function defaultEnds(kind: LinkKind): Pick<UmlEdge, "sourceMultiplicity" | "targetMultiplicity"> {
  if (kind === "aggregation") return { sourceMultiplicity: "1", targetMultiplicity: "0..*" }
  if (kind === "composition") return { sourceMultiplicity: "1", targetMultiplicity: "1..*" }
  if (kind === "association" || kind === "directed") return { sourceMultiplicity: "1", targetMultiplicity: "1" }
  return { sourceMultiplicity: "", targetMultiplicity: "" }
}

function canGeneralize(source: UmlNode, target: UmlNode): boolean {
  if (source.kind === "interface" && target.kind === "interface") return true
  return isClassLike(source.kind) && isClassLike(target.kind)
}

function canRealize(source: UmlNode, target: UmlNode): boolean {
  return (isClassLike(source.kind) || source.kind === "enum") && target.kind === "interface"
}

export function connectPair(
  nodes: UmlNode[],
  edges: UmlEdge[],
  firstId: string,
  secondId: string,
  kind: LinkKind,
): ConnectResult {
  if (firstId === secondId) return { ok: false, reason: "same" }
  const first = nodes.find((node) => node.id === firstId)
  const second = nodes.find((node) => node.id === secondId)
  if (!first || !second) return { ok: false, reason: "kind" }
  if (linked(edges, firstId, secondId, kind)) return { ok: false, reason: "exists" }

  if (kind === "note") {
    if (first.kind !== "note" && second.kind !== "note") return { ok: false, reason: "note" }
    if (first.kind === "note" && second.kind === "note") return { ok: false, reason: "note" }
    const edge: UmlEdge = {
      id: newId(),
      kind,
      source: first.id,
      target: second.id,
      ...defaultEnds(kind),
      sourceRole: "",
      targetRole: "",
      name: "",
    }
    return { ok: true, nodes, edges: [...edges, edge], select: { type: "edge", id: edge.id } }
  }

  if (!isClassifier(first.kind) || !isClassifier(second.kind)) return { ok: false, reason: "kind" }

  if (kind === "generalization" && !canGeneralize(first, second)) return { ok: false, reason: "generalization" }
  if (kind === "realization" && !canRealize(first, second)) return { ok: false, reason: "realization" }

  const ends = defaultEnds(kind)
  const edge: UmlEdge = {
    id: newId(),
    kind,
    source: first.id,
    target: second.id,
    ...ends,
    sourceRole: "",
    targetRole: "",
    name: "",
  }
  return { ok: true, nodes, edges: [...edges, edge], select: { type: "edge", id: edge.id } }
}

export function showsMultiplicity(kind: LinkKind): boolean {
  return kind === "association" || kind === "directed" || kind === "aggregation" || kind === "composition"
}

export function classNames(nodes: UmlNode[]): string[] {
  return nodes.filter((node) => isClassifier(node.kind) && node.name.trim()).map((node) => node.name.trim())
}
