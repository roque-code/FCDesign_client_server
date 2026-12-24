import type { LinkKind, NodeKind } from "./model"

export function Glyph({ kind }: { kind: NodeKind }) {
  return (
    <svg className="uml-glyph" width="52" height="36" viewBox="0 0 52 36" aria-hidden="true">
      {kind === "note" ? (
        <path d="M8 4h28l8 8v20H8z" fill="none" stroke="currentColor" strokeWidth="1.6" />
      ) : (
        <>
          <rect x="6" y="4" width="40" height="28" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <line x1="6" y1="14" x2="46" y2="14" stroke="currentColor" strokeWidth="1.4" />
          {kind !== "enum" ? <line x1="6" y1="23" x2="46" y2="23" stroke="currentColor" strokeWidth="1.4" /> : null}
        </>
      )}
      {kind === "note" ? <path d="M36 4v8h8" fill="none" stroke="currentColor" strokeWidth="1.4" /> : null}
    </svg>
  )
}

export function LineIcon({ tool }: { tool: "move" | LinkKind }) {
  if (tool === "move") {
    return (
      <svg className="uml-icon" width="46" height="28" viewBox="0 0 46 28" aria-hidden="true">
        <path d="M23 4v20M13 14h20M23 4l-3 3M23 4l3 3M23 24l-3-3M23 24l3-3M13 14l3-3M13 14l3 3M33 14l-3-3M33 14l-3 3" />
      </svg>
    )
  }
  const dashed = tool === "realization" || tool === "dependency" || tool === "note"
  return (
    <svg className="uml-icon" width="52" height="28" viewBox="0 0 52 28" aria-hidden="true">
      {tool === "aggregation" || tool === "composition" ? (
        <polygon
          className={tool === "composition" ? "uml-icon-fill" : undefined}
          points="6,14 14,8 22,14 14,20"
        />
      ) : null}
      <line
        x1={tool === "aggregation" || tool === "composition" ? 22 : 4}
        y1="14"
        x2={tool === "generalization" || tool === "realization" ? 36 : 42}
        y2="14"
        strokeDasharray={dashed ? "4 3" : undefined}
      />
      {tool === "directed" || tool === "dependency" ? <polygon className="uml-icon-fill" points="46,14 38,10 38,18" /> : null}
      {tool === "generalization" || tool === "realization" ? <polygon points="46,14 36,8 36,20" /> : null}
    </svg>
  )
}
