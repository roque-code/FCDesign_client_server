import { useMemo } from "react"

import { highlightSource } from "../editor/highlight"

export function HighlightedCode({
  source,
  reserved,
  activeLine = null,
}: {
  source: string
  reserved: Set<string>
  activeLine?: number | null
}) {
  const text = source.endsWith("\n") ? source.slice(0, -1) : source
  const colored = useMemo(() => highlightSource(text, reserved), [text, reserved])
  return (
    <pre className="lab-code">
      {colored.map((spans, index) => {
        const number = index + 1
        const current = number === activeLine
        return (
          <span
            key={number}
            className={current ? "lab-line lab-line-active" : "lab-line"}
            aria-current={current ? "true" : undefined}
          >
            <span className="lab-gutter">{number}</span>
            {spans.map((span, spanIndex) =>
              span.kind === "keyword" ||
              span.kind === "string" ||
              span.kind === "comment" ||
              span.kind === "number" ? (
                <span key={spanIndex} className={`tok-${span.kind}`}>
                  {span.text}
                </span>
              ) : (
                <span key={spanIndex}>{span.text}</span>
              ),
            )}
          </span>
        )
      })}
    </pre>
  )
}
