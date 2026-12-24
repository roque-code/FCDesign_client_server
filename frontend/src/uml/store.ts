import {
  newId,
  normalizeKind,
  normalizeLink,
  normalizeVisibility,
  type UmlAttribute,
  type UmlEdge,
  type UmlMethod,
  type UmlNode,
  type UmlParam,
} from "./model"

const KEY = "traza.uml.projects.v1"
const OWNER_KEY = "traza.uml.projects.owner"

function scopedKey(accountId: number): string {
  return `${KEY}.${accountId}`
}

function readKey(key: string): UmlStore | null {
  const raw = localStorage.getItem(key)
  if (!raw) return null
  return parseStore(JSON.parse(raw))
}

export type UmlProject = {
  id: string
  name: string
  nodes: UmlNode[]
  edges: UmlEdge[]
}

export type UmlStore = {
  activeId: string
  projects: UmlProject[]
}

export function createEmpty(name: string): UmlProject {
  return { id: newId(), name, nodes: [], edges: [] }
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  return value.slice(0, max)
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function parseParam(value: unknown): UmlParam | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (typeof record.id !== "string") return null
  const name = text(record.name, 40)
  const type = text(record.type, 40)
  const defaultValue = text(record.defaultValue, 40)
  if (name == null || type == null || defaultValue == null) return null
  return { id: record.id, name, type, defaultValue }
}

function parseAttribute(value: unknown): UmlAttribute | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (typeof record.id !== "string") return null
  const name = text(record.name, 40)
  const type = text(record.type, 40)
  const multiplicity = text(record.multiplicity, 12)
  const defaultValue = text(record.defaultValue, 40)
  if (name == null || type == null || multiplicity == null || defaultValue == null) return null
  return {
    id: record.id,
    visibility: normalizeVisibility(record.visibility),
    name,
    type,
    multiplicity,
    defaultValue,
    static: record.static === true,
    readonly: record.readonly === true,
    derived: record.derived === true,
  }
}

function parseMethod(value: unknown): UmlMethod | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (typeof record.id !== "string" || !Array.isArray(record.params)) return null
  const name = text(record.name, 40)
  const returnType = text(record.returnType, 40)
  if (name == null || returnType == null) return null
  const params: UmlParam[] = []
  for (const item of record.params) {
    const param = parseParam(item)
    if (param) params.push(param)
    if (params.length >= 12) break
  }
  return {
    id: record.id,
    visibility: normalizeVisibility(record.visibility),
    name,
    returnType,
    params,
    static: record.static === true,
    abstract: record.abstract === true,
    ctor: record.ctor === true,
  }
}

function parseNode(value: unknown): UmlNode | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  const kind = normalizeKind(record.kind)
  if (typeof record.id !== "string" || !kind) return null
  const x = finite(record.x)
  const y = finite(record.y)
  const name = text(record.name, 80)
  const stereotype = text(record.stereotype, 40)
  const note = text(record.note, 240)
  if (x == null || y == null || name == null || stereotype == null || note == null) return null
  const attributes: UmlAttribute[] = []
  if (Array.isArray(record.attributes)) {
    for (const item of record.attributes) {
      const attr = parseAttribute(item)
      if (attr) attributes.push(attr)
      if (attributes.length >= 24) break
    }
  }
  const methods: UmlMethod[] = []
  if (Array.isArray(record.methods)) {
    for (const item of record.methods) {
      const method = parseMethod(item)
      if (method) methods.push(method)
      if (methods.length >= 24) break
    }
  }
  const literals: string[] = []
  if (Array.isArray(record.literals)) {
    for (const item of record.literals) {
      const literal = text(item, 40)
      if (literal != null) literals.push(literal)
      if (literals.length >= 24) break
    }
  }
  return { id: record.id, kind, name, stereotype, x, y, attributes, methods, literals, note }
}

function parseEdge(value: unknown, nodeIds: Set<string>): UmlEdge | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  const kind = normalizeLink(record.kind)
  if (typeof record.id !== "string" || typeof record.source !== "string" || typeof record.target !== "string" || !kind) {
    return null
  }
  if (!nodeIds.has(record.source) || !nodeIds.has(record.target) || record.source === record.target) return null
  const sourceMultiplicity = text(record.sourceMultiplicity, 12)
  const targetMultiplicity = text(record.targetMultiplicity, 12)
  const sourceRole = text(record.sourceRole, 40)
  const targetRole = text(record.targetRole, 40)
  const name = text(record.name, 40)
  if (sourceMultiplicity == null || targetMultiplicity == null || sourceRole == null || targetRole == null || name == null) {
    return null
  }
  return {
    id: record.id,
    kind,
    source: record.source,
    target: record.target,
    sourceMultiplicity,
    targetMultiplicity,
    sourceRole,
    targetRole,
    name,
  }
}

export function parseProject(value: unknown): UmlProject | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (typeof record.id !== "string" || !Array.isArray(record.nodes) || !Array.isArray(record.edges)) return null
  const name = text(record.name, 80)
  if (name == null) return null
  const nodes: UmlNode[] = []
  const seen = new Set<string>()
  for (const item of record.nodes) {
    const node = parseNode(item)
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    nodes.push(node)
    if (nodes.length >= 200) break
  }
  const edges: UmlEdge[] = []
  const edgeIds = new Set<string>()
  for (const item of record.edges) {
    const edge = parseEdge(item, seen)
    if (!edge || edgeIds.has(edge.id)) continue
    edgeIds.add(edge.id)
    edges.push(edge)
    if (edges.length >= 400) break
  }
  return { id: record.id, name, nodes, edges }
}

export function parseStore(value: unknown): UmlStore | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (!Array.isArray(record.projects)) return null
  const projects: UmlProject[] = []
  const ids = new Set<string>()
  for (const item of record.projects) {
    const project = parseProject(item)
    if (!project || ids.has(project.id)) continue
    ids.add(project.id)
    projects.push(project)
  }
  if (projects.length === 0) return null
  const activeId = projects.some((project) => project.id === record.activeId) ? String(record.activeId) : projects[0].id
  return { activeId, projects }
}

export function readStore(accountId: number): UmlStore | null {
  try {
    if (typeof localStorage === "undefined") return null
    const scoped = readKey(scopedKey(accountId))
    if (scoped) return scoped
    if (localStorage.getItem(OWNER_KEY) !== String(accountId)) return null
    const legacy = readKey(KEY)
    if (!legacy) return null
    writeStore(accountId, legacy)
    return legacy
  } catch {
    return null
  }
}

export function serializeDiagram(project: UmlProject): string {
  return `${JSON.stringify(
    { kind: "traza.uml", version: 1, name: project.name, nodes: project.nodes, edges: project.edges },
    null,
    2,
  )}\n`
}

export function projectFromApi(value: unknown): UmlProject | null {
  return parseProject(value)
}

export function parseDiagramFile(value: unknown): UmlProject | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  if (record.kind === "traza.uml" || (Array.isArray(record.nodes) && Array.isArray(record.edges))) {
    return parseProject({
      id: typeof record.id === "string" ? record.id : newId(),
      name: typeof record.name === "string" && record.name.trim() ? record.name : "Diagrama",
      nodes: record.nodes,
      edges: record.edges,
    })
  }
  const store = parseStore(value)
  if (!store) return null
  return store.projects.find((project) => project.id === store.activeId) ?? store.projects[0] ?? null
}

export function writeStore(accountId: number, store: UmlStore): void {
  try {
    if (typeof localStorage === "undefined") return
    localStorage.setItem(scopedKey(accountId), JSON.stringify({ version: 1, ...store }))
    localStorage.setItem(OWNER_KEY, String(accountId))
  } catch {
    /* El navegador puede rechazar el almacenamiento. El diagrama sigue en memoria. */
  }
}
