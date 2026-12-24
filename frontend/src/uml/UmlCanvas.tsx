import { useId, type PointerEvent as ReactPointerEvent } from "react"

import {
  boundaryPoint,
  edgeEnds,
  headerHeight,
  labelNear,
  nodeBox,
  PAD_X,
  ROW_H,
  textWidth,
  type Point,
  type View,
} from "./geometry"
import { memberLines, showsMultiplicity, stereotypeOf, type UmlEdge, type UmlNode } from "./model"

function shorten(from: Point, to: Point, amount: number): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  return { x: to.x - (dx / len) * amount, y: to.y - (dy / len) * amount }
}

function along(from: Point, to: Point, amount: number): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  return { x: from.x + (dx / len) * amount, y: from.y + (dy / len) * amount }
}

function arrowPoints(tip: Point, from: Point, size = 12): string {
  const dx = tip.x - from.x
  const dy = tip.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const base = { x: tip.x - ux * size, y: tip.y - uy * size }
  const left = { x: base.x - uy * 5.5, y: base.y + ux * 5.5 }
  const right = { x: base.x + uy * 5.5, y: base.y - ux * 5.5 }
  return `${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}`
}

function diamondPoints(tip: Point, from: Point): string {
  const dx = tip.x - from.x
  const dy = tip.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const mid = { x: tip.x + ux * 10, y: tip.y + uy * 10 }
  const back = { x: tip.x + ux * 20, y: tip.y + uy * 20 }
  const left = { x: mid.x - uy * 7, y: mid.y + ux * 7 }
  const right = { x: mid.x + uy * 7, y: mid.y - ux * 7 }
  return `${tip.x},${tip.y} ${left.x},${left.y} ${back.x},${back.y} ${right.x},${right.y}`
}

function Tag({ at, text }: { at: Point; text: string }) {
  const width = textWidth(text, 12) + 10
  return (
    <g className="uml-tag" pointerEvents="none">
      <rect x={at.x - width / 2} y={at.y - 9} width={width} height={16} rx={3} />
      <text x={at.x} y={at.y} textAnchor="middle" dominantBaseline="middle" fontSize={12} fontWeight={650}>
        {text}
      </text>
    </g>
  )
}

function MemberText({
  x,
  y,
  text,
  italic,
  underline,
}: {
  x: number
  y: number
  text: string
  italic?: boolean
  underline?: boolean
}) {
  const width = textWidth(text, 12)
  return (
    <g>
      <text x={x} y={y} fontSize={12} fontStyle={italic ? "italic" : undefined} dominantBaseline="middle">
        {text}
      </text>
      {underline ? <line className="uml-static" x1={x} x2={x + width} y1={y + 7} y2={y + 7} /> : null}
    </g>
  )
}

function ClassFigure({ node }: { node: UmlNode }) {
  const box = nodeBox(node)
  if (node.kind === "note") {
    const fold = 16
    return (
      <g className="uml-shape note">
        <path d={`M0.5 0.5 H${box.w - fold} L${box.w - 0.5} ${fold} V${box.h - 0.5} H0.5 Z`} />
        <path d={`M${box.w - fold} 0.5 V${fold} H${box.w - 0.5}`} />
        <foreignObject x={8} y={10} width={box.w - 16} height={box.h - 18}>
          <div className="uml-note-text">{node.note || node.name}</div>
        </foreignObject>
      </g>
    )
  }
  const stereo = stereotypeOf(node)
  const head = headerHeight(node)
  const members = memberLines(node)
  const attrRows = Math.max(1, members.attributes.length)
  const methodTop = head + attrRows * ROW_H + 10
  const showMethods = !(node.kind === "enum" && members.methods.length === 0)
  return (
    <g className={`uml-shape ${node.kind}`}>
      <rect x={0.5} y={0.5} width={box.w - 1} height={box.h - 1} rx={3} />
      <line x1={0.5} y1={head} x2={box.w - 0.5} y2={head} />
      {showMethods ? <line x1={0.5} y1={methodTop} x2={box.w - 0.5} y2={methodTop} /> : null}
      {stereo ? (
        <text className="uml-stereo" x={box.w / 2} y={14} textAnchor="middle" fontSize={11}>
          {`«${stereo}»`}
        </text>
      ) : null}
      <text
        className="uml-title"
        x={box.w / 2}
        y={stereo ? 32 : 18}
        textAnchor="middle"
        fontSize={14}
        fontWeight={700}
        fontStyle={node.kind === "abstract" || node.kind === "interface" ? "italic" : undefined}
      >
        {node.name || "?"}
      </text>
      {members.attributes.map((line, index) => {
        const attr = node.kind === "enum" ? null : node.attributes[index]
        return (
          <MemberText
            key={`a-${index}`}
            x={PAD_X}
            y={head + 12 + index * ROW_H}
            text={line}
            underline={attr?.static === true}
          />
        )
      })}
      {showMethods
        ? members.methods.map((line, index) => {
            const method = node.methods[index]
            return (
              <MemberText
                key={`m-${index}`}
                x={PAD_X}
                y={methodTop + 12 + index * ROW_H}
                text={line}
                italic={method?.abstract === true || node.kind === "interface"}
                underline={method?.static === true}
              />
            )
          })
        : null}
    </g>
  )
}

function EdgeView({
  edge,
  source,
  target,
  selected,
  onPointerDown,
}: {
  edge: UmlEdge
  source: UmlNode
  target: UmlNode
  selected: boolean
  onPointerDown: (event: ReactPointerEvent, id: string) => void
}) {
  const ends = edgeEnds(source, target)
  const diamond = edge.kind === "aggregation" || edge.kind === "composition"
  const triangle = edge.kind === "generalization" || edge.kind === "realization"
  const openArrow = edge.kind === "directed" || edge.kind === "dependency"
  const dashed = edge.kind === "realization" || edge.kind === "dependency" || edge.kind === "note"
  const start = diamond ? along(ends.a, ends.b, 20) : ends.a
  const end = triangle ? shorten(ends.a, ends.b, 14) : openArrow ? shorten(ends.a, ends.b, 12) : ends.b
  const mid = { x: (ends.a.x + ends.b.x) / 2, y: (ends.a.y + ends.b.y) / 2 }
  const sourceCard = showsMultiplicity(edge.kind) && edge.sourceMultiplicity ? labelNear(ends.a, ends.b, 36, 1) : null
  const targetCard = showsMultiplicity(edge.kind) && edge.targetMultiplicity ? labelNear(ends.b, ends.a, 36, 1) : null
  const sourceRole = edge.sourceRole ? labelNear(ends.a, ends.b, 52, -1) : null
  const targetRole = edge.targetRole ? labelNear(ends.b, ends.a, 52, -1) : null
  return (
    <g className={selected ? "uml-link is-selected" : "uml-link"}>
      <line
        x1={start.x}
        y1={start.y}
        x2={end.x}
        y2={end.y}
        strokeDasharray={dashed ? "7 5" : undefined}
      />
      {diamond ? (
        <polygon className={edge.kind === "composition" ? "uml-diamond is-filled" : "uml-diamond"} points={diamondPoints(ends.a, ends.b)} />
      ) : null}
      {triangle ? <polygon className="uml-triangle" points={arrowPoints(ends.b, ends.a, 14)} /> : null}
      {openArrow ? <polygon className="uml-arrow" points={arrowPoints(ends.b, ends.a)} /> : null}
      <line
        className="uml-hit"
        x1={ends.a.x}
        y1={ends.a.y}
        x2={ends.b.x}
        y2={ends.b.y}
        onPointerDown={(event) => onPointerDown(event, edge.id)}
      />
      {sourceCard ? <Tag at={sourceCard} text={edge.sourceMultiplicity} /> : null}
      {targetCard ? <Tag at={targetCard} text={edge.targetMultiplicity} /> : null}
      {sourceRole ? (
        <text className="uml-role" x={sourceRole.x} y={sourceRole.y} textAnchor="middle" dominantBaseline="middle" fontSize={12}>
          {edge.sourceRole}
        </text>
      ) : null}
      {targetRole ? (
        <text className="uml-role" x={targetRole.x} y={targetRole.y} textAnchor="middle" dominantBaseline="middle" fontSize={12}>
          {edge.targetRole}
        </text>
      ) : null}
      {edge.name ? (
        <text className="uml-role" x={mid.x} y={mid.y - 10} textAnchor="middle" fontSize={12}>
          {edge.name}
        </text>
      ) : null}
    </g>
  )
}

export function UmlCanvas({
  nodes,
  edges,
  view,
  selectedId,
  pendingId,
  cursor,
  emptyLabel,
  canvasLabel,
  deleteLineLabel,
  onBackgroundPointerDown,
  onNodePointerDown,
  onNodeDoubleClick,
  onEdgePointerDown,
  onDeleteEdge,
}: {
  nodes: UmlNode[]
  edges: UmlEdge[]
  view: View
  selectedId: string | null
  pendingId: string | null
  cursor: Point | null
  emptyLabel: string
  canvasLabel: string
  deleteLineLabel: string
  onBackgroundPointerDown: (event: ReactPointerEvent) => void
  onNodePointerDown: (event: ReactPointerEvent, id: string) => void
  onNodeDoubleClick: (id: string) => void
  onEdgePointerDown: (event: ReactPointerEvent, id: string) => void
  onDeleteEdge: (id: string) => void
}) {
  const gridId = `uml-grid-${useId().replace(/:/g, "")}`
  const pending = nodes.find((node) => node.id === pendingId) ?? null
  const draft = pending && cursor ? { from: boundaryPoint(pending, cursor), to: cursor } : null
  const ordered = [...nodes].sort((left, right) => Number(left.id === selectedId) - Number(right.id === selectedId))
  return (
    <svg
      className="uml-canvas"
      role="application"
      aria-label={canvasLabel}
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      preserveAspectRatio="none"
    >
      <defs>
        <pattern id={gridId} width={24} height={24} patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="var(--line)" strokeWidth={1} />
        </pattern>
      </defs>
      <rect
        className="uml-board"
        x={view.x}
        y={view.y}
        width={view.w}
        height={view.h}
        fill={`url(#${gridId})`}
        onPointerDown={onBackgroundPointerDown}
      />
      {edges.map((edge) => {
        const source = nodes.find((node) => node.id === edge.source)
        const target = nodes.find((node) => node.id === edge.target)
        if (!source || !target) return null
        return (
          <EdgeView
            key={edge.id}
            edge={edge}
            source={source}
            target={target}
            selected={edge.id === selectedId}
            onPointerDown={onEdgePointerDown}
          />
        )
      })}
      {ordered.map((node) => {
        const box = nodeBox(node)
        const pendingNode = node.id === pendingId
        const selected = node.id === selectedId || pendingNode
        return (
          <g
            key={node.id}
            className={pendingNode ? "uml-node is-pending" : "uml-node"}
            transform={`translate(${box.x} ${box.y})`}
            onPointerDown={(event) => onNodePointerDown(event, node.id)}
            onDoubleClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onNodeDoubleClick(node.id)
            }}
          >
            <title>{node.name}</title>
            {selected ? (
              <rect className="uml-select" x={-6} y={-6} width={box.w + 12} height={box.h + 12} rx={8} />
            ) : null}
            <ClassFigure node={node} />
            <rect className="uml-node-hit" width={box.w} height={box.h} fill="transparent" />
          </g>
        )
      })}
      {edges.flatMap((edge) => {
        if (edge.id !== selectedId) return []
        const source = nodes.find((node) => node.id === edge.source)
        const target = nodes.find((node) => node.id === edge.target)
        if (!source || !target) return []
        const ends = edgeEnds(source, target)
        const mid = { x: (ends.a.x + ends.b.x) / 2, y: (ends.a.y + ends.b.y) / 2 }
        return [
          <g
            key={`${edge.id}-delete`}
            className="uml-line-delete"
            transform={`translate(${mid.x} ${mid.y})`}
            onPointerDown={(event) => {
              event.stopPropagation()
              event.preventDefault()
              onDeleteEdge(edge.id)
            }}
          >
            <title>{deleteLineLabel}</title>
            <circle r={12} />
            <text y={1} textAnchor="middle" dominantBaseline="middle" fontSize={16}>
              ×
            </text>
          </g>,
        ]
      })}
      {draft ? (
        <line className="uml-draft" pointerEvents="none" x1={draft.from.x} y1={draft.from.y} x2={draft.to.x} y2={draft.to.y} />
      ) : null}
      {nodes.length === 0 ? (
        <text
          className="uml-empty"
          x={view.x + view.w / 2}
          y={view.y + view.h / 2}
          textAnchor="middle"
          fontSize={Math.min(22, view.w / 42)}
        >
          {emptyLabel}
        </text>
      ) : null}
    </svg>
  )
}
