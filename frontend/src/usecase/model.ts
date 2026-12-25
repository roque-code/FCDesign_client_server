export type UseCaseKind = "actor" | "usecase" | "system" | "note"
export type UseCaseLink = "association" | "include" | "extend" | "generalization"

export type UseCaseNode = {
  id: string
  kind: UseCaseKind
  name: string
  x: number
  y: number
}

export type UseCaseEdge = {
  id: string
  kind: UseCaseLink
  source: string
  target: string
}

export type UseCaseDiagram = {
  nodes: UseCaseNode[]
  edges: UseCaseEdge[]
}

export const FIGURES: UseCaseKind[] = ["actor", "usecase", "system", "note"]
export const LINKS: UseCaseLink[] = ["association", "include", "extend", "generalization"]

export function emptyDiagram(): UseCaseDiagram {
  return { nodes: [], edges: [] }
}

export function parseDiagram(source: string): UseCaseDiagram {
  if (!source.trim()) return emptyDiagram()
  try {
    const data = JSON.parse(source) as Partial<UseCaseDiagram>
    const nodes = Array.isArray(data.nodes) ? data.nodes.filter(isNode) : []
    const ids = new Set(nodes.map((node) => node.id))
    const edges = Array.isArray(data.edges) ? data.edges.filter((edge) => isEdge(edge, ids)) : []
    return { nodes, edges }
  } catch {
    return emptyDiagram()
  }
}

export function dumpDiagram(diagram: UseCaseDiagram): string {
  return JSON.stringify({ nodes: diagram.nodes, edges: diagram.edges })
}

export function createNode(kind: UseCaseKind, x: number, y: number, name = ""): UseCaseNode {
  return { id: crypto.randomUUID(), kind, name: name || defaultName(kind), x, y }
}

export function canLink(kind: UseCaseLink, source: UseCaseNode, target: UseCaseNode): boolean {
  if (source.id === target.id) return false
  if (kind === "association") {
    return (
      (source.kind === "actor" && target.kind === "usecase") ||
      (source.kind === "usecase" && target.kind === "actor")
    )
  }
  if (kind === "include" || kind === "extend") {
    return source.kind === "usecase" && target.kind === "usecase"
  }
  return (
    (source.kind === "actor" && target.kind === "actor") ||
    (source.kind === "usecase" && target.kind === "usecase")
  )
}

export function nodeBox(node: UseCaseNode): { x: number; y: number; w: number; h: number } {
  if (node.kind === "actor") return { x: node.x, y: node.y, w: 72, h: 96 }
  if (node.kind === "usecase") return { x: node.x, y: node.y, w: 148, h: 72 }
  if (node.kind === "system") return { x: node.x, y: node.y, w: 280, h: 200 }
  return { x: node.x, y: node.y, w: 140, h: 72 }
}

function defaultName(kind: UseCaseKind): string {
  if (kind === "actor") return "Actor"
  if (kind === "usecase") return "Caso de uso"
  if (kind === "system") return "Sistema"
  return "Nota"
}

function isNode(value: unknown): value is UseCaseNode {
  if (!value || typeof value !== "object") return false
  const node = value as UseCaseNode
  return (
    typeof node.id === "string" &&
    FIGURES.includes(node.kind) &&
    typeof node.name === "string" &&
    typeof node.x === "number" &&
    typeof node.y === "number"
  )
}

function isEdge(value: unknown, ids: Set<string>): value is UseCaseEdge {
  if (!value || typeof value !== "object") return false
  const edge = value as UseCaseEdge
  return (
    typeof edge.id === "string" &&
    LINKS.includes(edge.kind) &&
    ids.has(edge.source) &&
    ids.has(edge.target) &&
    edge.source !== edge.target
  )
}
