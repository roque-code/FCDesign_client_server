import { useMemo } from "react"

import { highlightSource, type HighlightSpan } from "../editor/highlight"
import { hashComment, keywordsFor, type ForeignLanguage } from "../foreign/keywords"
import { pullToken, type ScanMode } from "../foreign/scan"

function highlightForeign(source: string, language: ForeignLanguage): HighlightSpan[][] {
  const rules = { reserved: new Set(keywordsFor(language)), hashComment: hashComment(language) }
  let mode: ScanMode = "code"
  return source.split("\n").map((line) => {
    const spans: HighlightSpan[] = []
    let pos = 0
    while (pos < line.length) {
      const next = pullToken(line, pos, mode, rules)
      if (next.pos <= pos) {
        spans.push({ text: line[pos], kind: null })
        pos += 1
        continue
      }
      const text = line.slice(pos, next.pos)
      const kind = next.kind === "keyword" || next.kind === "string" || next.kind === "comment" || next.kind === "number" ? next.kind : null
      const last = spans[spans.length - 1]
      if (last && last.kind === kind) last.text += text
      else spans.push({ text, kind })
      pos = next.pos
      mode = next.mode
    }
    return spans
  })
}

export function HighlightedCode({
  source,
  reserved,
  language,
  activeLine = null,
}: {
  source: string
  reserved?: Set<string>
  language?: ForeignLanguage
  activeLine?: number | null
}) {
  const text = source.endsWith("\n") ? source.slice(0, -1) : source
  const colored = useMemo(() => {
    if (language) return highlightForeign(text, language)
    return highlightSource(text, reserved ?? new Set())
  }, [text, reserved, language])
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
