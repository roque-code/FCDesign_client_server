import { parseProject } from "./store"
import type { UmlEdge, UmlNode } from "./model"

export type ClassDiagram = {
  nodes: UmlNode[]
  edges: UmlEdge[]
}

export function emptyClassDiagram(): ClassDiagram {
  return { nodes: [], edges: [] }
}

export function parseClassSource(source: string): ClassDiagram {
  if (!source.trim()) return emptyClassDiagram()
  try {
    const data = JSON.parse(source) as { nodes?: unknown; edges?: unknown }
    const project = parseProject({
      id: "lab",
      name: "lab",
      nodes: Array.isArray(data.nodes) ? data.nodes : [],
      edges: Array.isArray(data.edges) ? data.edges : [],
    })
    return project ? { nodes: project.nodes, edges: project.edges } : emptyClassDiagram()
  } catch {
    return emptyClassDiagram()
  }
}

export function dumpClassSource(diagram: ClassDiagram): string {
  return JSON.stringify({ nodes: diagram.nodes, edges: diagram.edges })
}

export function looksLikeClassDiagram(source: string): boolean {
  const diagram = parseClassSource(source)
  return diagram.nodes.some((node) => node.kind !== "note")
}
