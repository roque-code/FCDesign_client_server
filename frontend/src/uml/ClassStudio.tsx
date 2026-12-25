import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"

import { useT, type MessageKey } from "../i18n"
import { clientToWorld, snap, viewFrom, type Camera, type Point } from "./geometry"
import {
  DATA_TYPES,
  VISIBILITIES,
  connectPair,
  createNode,
  emptyAttribute,
  emptyMethod,
  removeNode,
  showsMultiplicity,
  type LinkKind,
  type NodeKind,
  type UmlAttribute,
  type UmlEdge,
  type UmlMethod,
  type UmlNode,
  type Visibility,
} from "./model"
import { dumpClassSource, parseClassSource, type ClassDiagram } from "./classSource"
import { UmlCanvas } from "./UmlCanvas"
import "./uml.css"
import "./classStudio.css"

type Tool = "move" | LinkKind

const FIGURES: NodeKind[] = ["class", "abstract", "interface", "enum", "note"]
const LINKS: Tool[] = [
  "move",
  "association",
  "directed",
  "aggregation",
  "composition",
  "generalization",
  "realization",
  "dependency",
  "note",
]
const MULTIPLICITIES = ["", "1", "0..1", "0..*", "1..*", "*"] as const

const FIGURE_LABEL: Record<NodeKind, MessageKey> = {
  class: "umlClass",
  abstract: "umlAbstract",
  interface: "umlInterface",
  enum: "umlEnum",
  note: "umlNote",
}

const LINK_LABEL: Record<Tool, MessageKey> = {
  move: "umlMove",
  association: "umlAssociation",
  directed: "umlDirected",
  aggregation: "umlAggregation",
  composition: "umlComposition",
  generalization: "umlGeneralization",
  realization: "umlRealization",
  dependency: "umlDependency",
  note: "umlNoteLink",
}

const VIS_LABEL: Record<Visibility, MessageKey> = {
  public: "umlPublic",
  private: "umlPrivate",
  protected: "umlProtected",
  package: "umlPackage",
}

function defaultName(kind: NodeKind): string {
  if (kind === "class") return "Clase"
  if (kind === "abstract") return "Abstracta"
  if (kind === "interface") return "Interfaz"
  if (kind === "enum") return "Enumeracion"
  return "Nota"
}

export function ClassStudio({
  source,
  onSource,
  readOnly = false,
}: {
  source: string
  onSource?: (next: string) => void
  readOnly?: boolean
}) {
  const t = useT()
  const [diagram, setDiagram] = useState<ClassDiagram>(() => parseClassSource(source))
  const [tool, setTool] = useState<Tool>("move")
  const [selected, setSelected] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [cursor, setCursor] = useState<Point | null>(null)
  const [camera] = useState<Camera>({ cx: 420, cy: 220, scale: 1 })
  const [viewport, setViewport] = useState({ width: 840, height: 420 })
  const hostRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null)

  useEffect(() => {
    setDiagram(parseClassSource(source))
  }, [source])

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const measure = () => {
      const rect = host.getBoundingClientRect()
      setViewport({ width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const view = viewFrom(camera, viewport.width, viewport.height)
  const chosenNode = diagram.nodes.find((node) => node.id === selected) ?? null
  const chosenEdge = diagram.edges.find((edge) => edge.id === selected) ?? null

  function commit(next: ClassDiagram) {
    setDiagram(next)
    onSource?.(dumpClassSource(next))
  }

  function world(event: { clientX: number; clientY: number }): Point {
    const host = hostRef.current
    if (!host) return { x: 0, y: 0 }
    return clientToWorld(host.getBoundingClientRect(), view, event.clientX, event.clientY)
  }

  function addFigure(kind: NodeKind) {
    if (readOnly) return
    const node = createNode(kind, 48 + diagram.nodes.length * 28, 48 + diagram.nodes.length * 18, defaultName(kind))
    commit({ ...diagram, nodes: [...diagram.nodes, node] })
    setSelected(node.id)
    setTool("move")
    setPending(null)
  }

  function patchNode(id: string, patch: Partial<UmlNode>) {
    commit({
      ...diagram,
      nodes: diagram.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
    })
  }

  function patchEdge(id: string, patch: Partial<UmlEdge>) {
    commit({
      ...diagram,
      edges: diagram.edges.map((edge) => (edge.id === id ? { ...edge, ...patch } : edge)),
    })
  }

  function onBackground(event: ReactPointerEvent) {
    if (readOnly || event.button !== 0) return
    setSelected(null)
    setPending(null)
  }

  function onNode(event: ReactPointerEvent, id: string) {
    if (readOnly || event.button !== 0) return
    event.stopPropagation()
    if (tool !== "move") {
      if (!pending) {
        setPending(id)
        setSelected(id)
        return
      }
      const linked = connectPair(diagram.nodes, diagram.edges, pending, id, tool)
      if (linked.ok) {
        commit({ nodes: linked.nodes, edges: linked.edges })
        setSelected(linked.select.id)
      }
      setPending(null)
      return
    }
    const node = diagram.nodes.find((item) => item.id === id)
    if (!node) return
    setSelected(id)
    const point = world(event)
    drag.current = { id, dx: point.x - node.x, dy: point.y - node.y }
    const pointerId = event.pointerId
    const move = (next: PointerEvent) => {
      const current = drag.current
      if (!current || next.pointerId !== pointerId) return
      const at = world(next)
      setDiagram((live) => ({
        ...live,
        nodes: live.nodes.map((item) =>
          item.id === current.id ? { ...item, x: snap(at.x - current.dx), y: snap(at.y - current.dy) } : item,
        ),
      }))
    }
    const stop = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
      window.removeEventListener("pointercancel", stop)
      drag.current = null
      setDiagram((live) => {
        onSource?.(dumpClassSource(live))
        return live
      })
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
    window.addEventListener("pointercancel", stop)
  }

  return (
    <div className={`class-studio${readOnly ? " is-readonly" : ""}`}>
      {readOnly ? null : (
        <div className="class-studio-tools">
          {LINKS.map((item) => (
            <button
              key={item}
              type="button"
              aria-current={tool === item ? "page" : undefined}
              onClick={() => {
                setTool(item)
                setPending(null)
              }}
            >
              {t(LINK_LABEL[item])}
            </button>
          ))}
          {FIGURES.map((kind) => (
            <button key={kind} type="button" onClick={() => addFigure(kind)}>
              {t(FIGURE_LABEL[kind])}
            </button>
          ))}
        </div>
      )}
      <div
        ref={hostRef}
        className="class-studio-canvas"
        onPointerMove={(event) => {
          if (pending) setCursor(world(event))
        }}
      >
        <UmlCanvas
          nodes={diagram.nodes}
          edges={diagram.edges}
          view={view}
          selectedId={selected}
          pendingId={pending}
          cursor={cursor}
          emptyLabel={t("umlEmpty")}
          canvasLabel={t("classCanvas")}
          deleteLineLabel={t("umlDelete")}
          onBackgroundPointerDown={onBackground}
          onNodePointerDown={onNode}
          onNodeDoubleClick={(id) => setSelected(id)}
          onEdgePointerDown={(event, id) => {
            event.stopPropagation()
            setSelected(id)
            setPending(null)
          }}
          onDeleteEdge={(id) => {
            if (readOnly) return
            commit({ ...diagram, edges: diagram.edges.filter((edge) => edge.id !== id) })
            setSelected(null)
          }}
        />
      </div>
      {readOnly ? null : chosenNode ? (
        <ClassInspector node={chosenNode} onNode={patchNode} onDelete={() => {
          const next = removeNode(diagram.nodes, diagram.edges, chosenNode.id)
          commit(next)
          setSelected(null)
        }} />
      ) : null}
      {readOnly || !chosenEdge ? null : (
        <div className="class-studio-inspector">
          {showsMultiplicity(chosenEdge.kind) ? (
            <div className="uml-pair">
              <label>
                {t("umlMultiplicity")}
                <select
                  value={chosenEdge.sourceMultiplicity}
                  onChange={(event) => patchEdge(chosenEdge.id, { sourceMultiplicity: event.target.value })}
                >
                  {MULTIPLICITIES.map((item) => (
                    <option key={`s-${item || "none"}`} value={item}>
                      {item || "—"}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("umlMultiplicity")}
                <select
                  value={chosenEdge.targetMultiplicity}
                  onChange={(event) => patchEdge(chosenEdge.id, { targetMultiplicity: event.target.value })}
                >
                  {MULTIPLICITIES.map((item) => (
                    <option key={`t-${item || "none"}`} value={item}>
                      {item || "—"}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => {
              commit({ ...diagram, edges: diagram.edges.filter((edge) => edge.id !== chosenEdge.id) })
              setSelected(null)
            }}
          >
            {t("umlDelete")}
          </button>
        </div>
      )}
    </div>
  )
}

function ClassInspector({
  node,
  onNode,
  onDelete,
}: {
  node: UmlNode
  onNode: (id: string, patch: Partial<UmlNode>) => void
  onDelete: () => void
}) {
  const t = useT()

  function patchAttr(index: number, patch: Partial<UmlAttribute>) {
    onNode(node.id, { attributes: node.attributes.map((item, at) => (at === index ? { ...item, ...patch } : item)) })
  }

  function patchMethod(index: number, patch: Partial<UmlMethod>) {
    onNode(node.id, { methods: node.methods.map((item, at) => (at === index ? { ...item, ...patch } : item)) })
  }

  return (
    <div className="class-studio-inspector">
      {node.kind === "note" ? (
        <label>
          {t("umlNoteText")}
          <textarea
            value={node.note}
            maxLength={240}
            onChange={(event) => onNode(node.id, { note: event.target.value, name: event.target.value.slice(0, 80) })}
          />
        </label>
      ) : (
        <label>
          {t("umlName")}
          <input value={node.name} maxLength={80} spellCheck={false} onChange={(event) => onNode(node.id, { name: event.target.value })} />
        </label>
      )}
      {node.kind === "enum"
        ? node.literals.map((literal, index) => (
            <div className="uml-member" key={`${node.id}-lit-${index}`}>
              <input
                value={literal}
                maxLength={40}
                spellCheck={false}
                onChange={(event) =>
                  onNode(node.id, { literals: node.literals.map((item, at) => (at === index ? event.target.value : item)) })
                }
              />
              <button type="button" onClick={() => onNode(node.id, { literals: node.literals.filter((_, at) => at !== index) })}>
                {t("umlRemove")}
              </button>
            </div>
          ))
        : null}
      {node.kind === "enum" ? (
        <button type="button" onClick={() => onNode(node.id, { literals: [...node.literals, "VALOR"] })}>
          {t("umlAddLiteral")}
        </button>
      ) : null}
      {node.kind === "class" || node.kind === "abstract"
        ? node.attributes.map((attr, index) => (
            <div className="uml-member" key={attr.id}>
              <div className="uml-pair">
                <label>
                  {t("umlVisibility")}
                  <select value={attr.visibility} onChange={(event) => patchAttr(index, { visibility: event.target.value as Visibility })}>
                    {VISIBILITIES.map((item) => (
                      <option key={item} value={item}>
                        {t(VIS_LABEL[item])}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("umlName")}
                  <input value={attr.name} maxLength={40} spellCheck={false} onChange={(event) => patchAttr(index, { name: event.target.value })} />
                </label>
              </div>
              <label>
                {t("umlType")}
                <select value={attr.type} onChange={(event) => patchAttr(index, { type: event.target.value })}>
                  {(DATA_TYPES.includes(attr.type as (typeof DATA_TYPES)[number]) ? DATA_TYPES : [attr.type, ...DATA_TYPES]).map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={() => onNode(node.id, { attributes: node.attributes.filter((item) => item.id !== attr.id) })}>
                {t("umlRemove")}
              </button>
            </div>
          ))
        : null}
      {node.kind === "class" || node.kind === "abstract" ? (
        <button type="button" onClick={() => onNode(node.id, { attributes: [...node.attributes, emptyAttribute()] })}>
          {t("umlAddAttribute")}
        </button>
      ) : null}
      {node.kind !== "note" && node.kind !== "enum"
        ? node.methods.map((method, index) => (
            <div className="uml-member" key={method.id}>
              <div className="uml-pair">
                <label>
                  {t("umlVisibility")}
                  <select value={method.visibility} onChange={(event) => patchMethod(index, { visibility: event.target.value as Visibility })}>
                    {VISIBILITIES.map((item) => (
                      <option key={item} value={item}>
                        {t(VIS_LABEL[item])}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("umlName")}
                  <input value={method.name} maxLength={40} spellCheck={false} onChange={(event) => patchMethod(index, { name: event.target.value })} />
                </label>
              </div>
              {method.ctor ? null : (
                <label>
                  {t("umlReturn")}
                  <select value={method.returnType} onChange={(event) => patchMethod(index, { returnType: event.target.value })}>
                    {(DATA_TYPES.includes(method.returnType as (typeof DATA_TYPES)[number])
                      ? DATA_TYPES
                      : [method.returnType, ...DATA_TYPES]
                    ).map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button type="button" onClick={() => onNode(node.id, { methods: node.methods.filter((item) => item.id !== method.id) })}>
                {t("umlRemove")}
              </button>
            </div>
          ))
        : null}
      {node.kind !== "note" && node.kind !== "enum" ? (
        <button type="button" onClick={() => onNode(node.id, { methods: [...node.methods, emptyMethod()] })}>
          {t("umlAddMethod")}
        </button>
      ) : null}
      <button type="button" onClick={onDelete}>
        {t("umlDelete")}
      </button>
    </div>
  )
}
