import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"

import { useT, type MessageKey } from "../i18n"
import {
  LINKS,
  FIGURES,
  canLink,
  createNode,
  dumpDiagram,
  nodeBox,
  parseDiagram,
  type UseCaseDiagram,
  type UseCaseKind,
  type UseCaseLink,
  type UseCaseNode,
} from "./model"
import "./usecase.css"

type Tool = "move" | UseCaseLink

const FIGURE_LABEL: Record<UseCaseKind, MessageKey> = {
  actor: "usecaseActor",
  usecase: "usecaseCase",
  system: "usecaseSystem",
  note: "umlNote",
}

const LINK_LABEL: Record<UseCaseLink, MessageKey> = {
  association: "umlAssociation",
  include: "usecaseInclude",
  extend: "usecaseExtend",
  generalization: "umlGeneralization",
}

export function UseCaseStudio({
  source,
  onSource,
  readOnly = false,
}: {
  source: string
  onSource?: (next: string) => void
  readOnly?: boolean
}) {
  const t = useT()
  const [diagram, setDiagram] = useState<UseCaseDiagram>(() => parseDiagram(source))
  const [tool, setTool] = useState<Tool>("move")
  const [selected, setSelected] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const canvasRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null)

  useEffect(() => {
    setDiagram(parseDiagram(source))
  }, [source])

  function commit(next: UseCaseDiagram) {
    setDiagram(next)
    onSource?.(dumpDiagram(next))
  }

  function world(event: { clientX: number; clientY: number }) {
    const svg = canvasRef.current
    if (!svg) return { x: 0, y: 0 }
    const rect = svg.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function addFigure(kind: UseCaseKind) {
    if (readOnly) return
    const node = createNode(kind, 48 + diagram.nodes.length * 24, 48 + diagram.nodes.length * 18)
    commit({ ...diagram, nodes: [...diagram.nodes, node] })
    setSelected(node.id)
    setTool("move")
  }

  function onCanvasPointer(event: ReactPointerEvent<SVGSVGElement>) {
    if (readOnly || event.button !== 0) return
    const hit = (event.target as Element).closest("[data-node]")
    const id = hit?.getAttribute("data-node")
    if (tool !== "move") {
      if (!id) {
        setPending(null)
        return
      }
      if (!pending) {
        setPending(id)
        return
      }
      const sourceNode = diagram.nodes.find((node) => node.id === pending)
      const targetNode = diagram.nodes.find((node) => node.id === id)
      if (sourceNode && targetNode && canLink(tool, sourceNode, targetNode)) {
        const exists = diagram.edges.some(
          (edge) => edge.kind === tool && edge.source === pending && edge.target === id,
        )
        if (!exists) {
          commit({
            ...diagram,
            edges: [
              ...diagram.edges,
              { id: crypto.randomUUID(), kind: tool, source: pending, target: id },
            ],
          })
        }
      }
      setPending(null)
      return
    }
    if (!id) {
      setSelected(null)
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
          item.id === current.id ? { ...item, x: at.x - current.dx, y: at.y - current.dy } : item,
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
        onSource?.(dumpDiagram(live))
        return live
      })
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
    window.addEventListener("pointercancel", stop)
  }

  const chosen = diagram.nodes.find((node) => node.id === selected) ?? null

  return (
    <div className={`usecase-studio${readOnly ? " is-readonly" : ""}`}>
      {readOnly ? null : (
        <div className="usecase-tools">
          <button type="button" aria-current={tool === "move" ? "page" : undefined} onClick={() => setTool("move")}>
            {t("umlMove")}
          </button>
          {FIGURES.map((kind) => (
            <button key={kind} type="button" onClick={() => addFigure(kind)}>
              {t(FIGURE_LABEL[kind])}
            </button>
          ))}
          {LINKS.map((kind) => (
            <button
              key={kind}
              type="button"
              aria-current={tool === kind ? "page" : undefined}
              onClick={() => {
                setTool(kind)
                setPending(null)
              }}
            >
              {t(LINK_LABEL[kind])}
            </button>
          ))}
        </div>
      )}
      <svg
        ref={canvasRef}
        className="usecase-canvas"
        role="img"
        aria-label={t("usecaseCanvas")}
        onPointerDown={onCanvasPointer}
      >
        {diagram.edges.map((edge) => {
          const from = diagram.nodes.find((node) => node.id === edge.source)
          const to = diagram.nodes.find((node) => node.id === edge.target)
          if (!from || !to) return null
          const a = center(from)
          const b = center(to)
          return (
            <g key={edge.id}>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                className={`usecase-edge usecase-${edge.kind}`}
                markerEnd={edge.kind === "association" ? undefined : "url(#usecase-arrow)"}
              />
              {edge.kind === "include" || edge.kind === "extend" ? (
                <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 6} className="usecase-edge-label">
                  {edge.kind === "include" ? "«include»" : "«extend»"}
                </text>
              ) : null}
            </g>
          )
        })}
        <defs>
          <marker id="usecase-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" />
          </marker>
        </defs>
        {diagram.nodes.map((node) => (
          <Figure key={node.id} node={node} selected={node.id === selected || node.id === pending} />
        ))}
      </svg>
      {readOnly || !chosen ? null : (
        <label className="usecase-name">
          {t("umlName")}
          <input
            value={chosen.name}
            maxLength={80}
            onChange={(event) =>
              commit({
                ...diagram,
                nodes: diagram.nodes.map((node) =>
                  node.id === chosen.id ? { ...node, name: event.target.value } : node,
                ),
              })
            }
          />
        </label>
      )}
      {readOnly || !selected ? null : (
        <button
          type="button"
          className="danger"
          onClick={() => {
            commit({
              nodes: diagram.nodes.filter((node) => node.id !== selected),
              edges: diagram.edges.filter((edge) => edge.source !== selected && edge.target !== selected),
            })
            setSelected(null)
          }}
        >
          {t("umlDelete")}
        </button>
      )}
    </div>
  )
}

function Figure({ node, selected }: { node: UseCaseNode; selected: boolean }) {
  const box = nodeBox(node)
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  return (
    <g data-node={node.id} className={selected ? "is-selected" : undefined}>
      {node.kind === "actor" ? (
        <>
          <circle cx={cx} cy={box.y + 16} r="10" />
          <line x1={cx} y1={box.y + 26} x2={cx} y2={box.y + 58} />
          <line x1={cx - 16} y1={box.y + 38} x2={cx + 16} y2={box.y + 38} />
          <line x1={cx} y1={box.y + 58} x2={cx - 14} y2={box.y + 82} />
          <line x1={cx} y1={box.y + 58} x2={cx + 14} y2={box.y + 82} />
          <text x={cx} y={box.y + 94} textAnchor="middle">
            {node.name}
          </text>
        </>
      ) : null}
      {node.kind === "usecase" ? (
        <>
          <ellipse cx={cx} cy={cy} rx={box.w / 2} ry={box.h / 2} />
          <text x={cx} y={cy + 4} textAnchor="middle">
            {node.name}
          </text>
        </>
      ) : null}
      {node.kind === "system" ? (
        <>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} />
          <text x={cx} y={box.y + 18} textAnchor="middle">
            {node.name}
          </text>
        </>
      ) : null}
      {node.kind === "note" ? (
        <>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} className="usecase-note" />
          <text x={cx} y={cy + 4} textAnchor="middle">
            {node.name}
          </text>
        </>
      ) : null}
    </g>
  )
}

function center(node: UseCaseNode) {
  const box = nodeBox(node)
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 }
}
