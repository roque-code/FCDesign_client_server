import { useMemo } from "react"

import { type LabSolution } from "../api"
import { Composer } from "../compose/Composer"
import { allKeywordDisplays, spellText } from "../dialect"
import { LANGUAGE_LABELS, type ForeignLanguage } from "../foreign/keywords"
import { useLocale, useT, type MessageKey } from "../i18n"
import { keywordSet } from "../words"
import { BlockWorkspace } from "./BlockWorkspace"
import { UseCaseStudio } from "../usecase/UseCaseStudio"
import { ClassStudio } from "../uml/ClassStudio"
import { looksLikeClassDiagram } from "../uml/classSource"
import { HighlightedCode } from "./HighlightedCode"

const TOOL_LABEL: Record<string, MessageKey> = {
  codigo: "writeCode",
  diagrama: "composeTitle",
  bloques: "blocksTool",
}

/** Starter vacío o solo plantilla, sin trabajo real del alumno. */
function isBlankPseudocode(source: string | undefined): boolean {
  const text = (source ?? "").replace(/\s+/g, " ").trim()
  if (!text) return true
  return /^Algoritmo\s+\S+\s+FinAlgoritmo$/i.test(text)
}

export function SolutionCard({
  solution,
  title,
  kicker = "yourBuild",
  preferSource = false,
  keywords,
}: {
  solution: LabSolution
  title: string
  kicker?: MessageKey
  preferSource?: boolean
  keywords?: readonly string[]
}) {
  const t = useT()
  const locale = useLocale()
  const label = TOOL_LABEL[solution.tool] ? t(TOOL_LABEL[solution.tool]) : solution.tool
  const reserved = useMemo(
    () => keywordSet([...(keywords ?? []), ...allKeywordDisplays()]),
    [keywords],
  )
  const incoming = useMemo(
    () => ({ name: title, source: solution.source, semicolons: true, token: 1 }),
    [title, solution.source],
  )
  const blankSource = isBlankPseudocode(solution.source)
  const hasSource = Boolean(solution.source?.trim()) && !blankSource
  const hasLanguage = Boolean(solution.language?.source?.trim())
  const blockState = solution.blocks
  const hasBlocks = solution.tool === "bloques" && blockState != null && Object.keys(blockState as object).length > 0
  // Sin Probar: el borrador autoguardado se muestra como texto aunque la herramienta sea diagrama.
  const foreignCode = solution.tool === "codigo" && Boolean(solution.language?.language)
  const showCode =
    hasSource &&
    (preferSource ||
      solution.draft === true ||
      solution.tool === "codigo" ||
      (solution.tool === "bloques" && !hasBlocks))
  const showBlocks = hasBlocks && !(preferSource && hasSource)
  const showDiagram = solution.tool === "diagrama" && hasSource && !(preferSource && hasSource) && solution.draft !== true
  const showToolHeading = showCode || showBlocks || showDiagram
  if (!showToolHeading && !hasLanguage) {
    if (!solution.draft) return null
    return (
      <article className="answer-card">
        <p className="enunciado-kicker">{t(kicker)}</p>
        <p className="note">{t("noDraftCode")}</p>
      </article>
    )
  }
  return (
    <article className="answer-card">
      <p className="enunciado-kicker">{t(kicker)}</p>
      {showToolHeading ? <h2>{preferSource && hasSource ? t("pseudocode") : label}</h2> : null}
      {showToolHeading && solution.draft ? <p className="note">{t("buildDraftSaved")}</p> : null}
      {showBlocks && blockState ? (
        <div className="answer-stage">
          <BlockWorkspace
            readOnly
            onCount={() => undefined}
            onState={() => undefined}
            restore={{ key: 1, state: blockState }}
          />
        </div>
      ) : null}
      {showDiagram || (solution.diagram_source && solution.diagram_source.trim().startsWith("{")) ? (
        <div className="answer-stage">
          {(solution.diagram_source || solution.source).trim().startsWith("{") ? (
            looksLikeClassDiagram(solution.diagram_source || solution.source) ? (
              <ClassStudio source={solution.diagram_source || solution.source} readOnly />
            ) : (
              <UseCaseStudio source={solution.diagram_source || solution.source} readOnly />
            )
          ) : (
            <Composer
              embedded
              isolated
              preview
              active
              incoming={incoming}
              onBack={() => undefined}
              onOpenInEditor={() => undefined}
            />
          )}
        </div>
      ) : null}
      {showCode && !solution.diagram_source ? (
        <HighlightedCode
          source={foreignCode ? solution.source : spellText(locale, solution.source)}
          reserved={foreignCode ? undefined : reserved}
          language={foreignCode ? (solution.language?.language as ForeignLanguage) : undefined}
        />
      ) : null}
      {solution.language && hasLanguage && solution.language.source !== solution.source ? (
        <>
          <h2>{LANGUAGE_LABELS[solution.language.language as ForeignLanguage] ?? solution.language.language}</h2>
          {solution.language.draft ? (
            <p className="note">{t("languageDraftSaved")}</p>
          ) : (
            <p>{t("languageGrade", { percent: solution.language.percent })}</p>
          )}
          <HighlightedCode
            source={solution.language.source}
            language={solution.language.language as ForeignLanguage}
          />
        </>
      ) : null}
    </article>
  )
}
