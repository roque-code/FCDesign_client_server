import { FormEvent, useEffect, useRef, useState, type ClipboardEvent } from "react"

import { ApiError, api, type LabChallengeDraft, type LabChallengeInput, type LabConcept } from "../api"
import { commitSource, presentSource } from "../dialect"
import { translatedMessage, useLocale, useT, type MessageKey } from "../i18n"
import { PromptText } from "./PromptText"
import { htmlToMarkdown } from "./promptMarkdown"
import { TOOL_GROUPS } from "./toolbox"
import { WeightFields } from "./WeightFields"
import { UseCaseStudio } from "../usecase/UseCaseStudio"
import { ClassStudio } from "../uml/ClassStudio"
import { FOREIGN_LANGUAGES, LANGUAGE_LABELS, type ForeignLanguage } from "../foreign/keywords"
import {
  defaultStages,
  defaultWeights,
  maskWeights,
  parseStages,
  parseWeights,
  weightTotal,
  withStageToggle,
  type LabStages,
  type LabWeights,
} from "./weights"

const ACTIVITIES: { id: string; label: MessageKey }[] = [
  { id: "classify", label: "classify" },
  { id: "order", label: "order" },
  { id: "build", label: "build" },
  { id: "predict", label: "predict" },
]

const BUILD_TOOLS: { id: string; label: MessageKey }[] = [
  { id: "codigo", label: "writeCode" },
  { id: "diagrama", label: "composeTitle" },
  { id: "bloques", label: "blocksTool" },
]

function shownOutput(value: string): string {
  return value.endsWith("\n") ? value.slice(0, -1) : value
}

function lines(value: string): string[] {
  return value
    .split("\n")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

/** Entradas de un caso: conserva líneas en blanco (nombre/dirección rechazados). */
function inputLines(value: string): string[] {
  const normalized = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  if (normalized.trim() === "") return []
  const rows = normalized.split("\n").map((item) => item.trim())
  while (rows.length > 0 && rows[rows.length - 1] === "") rows.pop()
  return rows
}

function messageOf(error: unknown): string {
  return error instanceof ApiError ? translatedMessage(error.message) : translatedMessage("No se pudo guardar el reto.")
}

export function ChallengeForm({
  challengeId,
  concepts,
  onCancel,
  onSaved,
  subject = "fundamentos",
}: {
  challengeId: string | null
  concepts: LabConcept[]
  onCancel: () => void
  onSaved: (draft: LabChallengeDraft) => void
  subject?: "fundamentos" | "objetos"
}) {
  const t = useT()
  const locale = useLocale()
  const [title, setTitle] = useState("")
  const [prompt, setPrompt] = useState("")
  const [activity, setActivity] = useState("classify")
  const [concept, setConcept] = useState(concepts[0]?.key ?? "")
  const [difficulty, setDifficulty] = useState("1")
  const [points, setPoints] = useState("10")
  const [minutes, setMinutes] = useState("")
  const [categories, setCategories] = useState("entrada\nsalida")
  const [phrases, setPhrases] = useState<{ text: string; category: string }[]>([
    { text: "", category: "" },
    { text: "", category: "" },
  ])
  const [order, setOrder] = useState("")
  const [question, setQuestion] = useState("")
  const [accepted, setAccepted] = useState("")
  const [inputs, setInputs] = useState("")
  const [expected, setExpected] = useState("")
  const [cases, setCases] = useState<{ inputs: string; expected: string }[]>([{ inputs: "", expected: "" }])
  const [gradeCases, setGradeCases] = useState(true)
  const objetos = subject === "objetos"
  const [diagram, setDiagram] = useState<"usecase" | "class">("usecase")
  const [language, setLanguage] = useState<ForeignLanguage | "">("java")
  const [tools, setTools] = useState<string[]>(objetos ? ["diagrama"] : ["codigo", "diagrama", "bloques"])
  const [source, setSource] = useState("")
  const [sourceCaret, setSourceCaret] = useState<number | null>(null)
  const [limitBlocks, setLimitBlocks] = useState(false)
  const [blocks, setBlocks] = useState<string[]>([])
  const [hints, setHints] = useState<string[]>([""])
  const [weights, setWeights] = useState<LabWeights>(() => defaultWeights("classify"))
  const [stages, setStages] = useState<LabStages>(() => defaultStages("classify"))
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(challengeId !== null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const imageRef = useRef<HTMLInputElement>(null)
  const textRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!challengeId) return
    let cancelled = false
    void api.labChallenge(challengeId).then(
      (draft) => {
        if (cancelled) return
        setTitle(draft.title)
        setPrompt(draft.prompt)
        setActivity(draft.activity_type)
        setConcept(draft.concept)
        setDifficulty(String(draft.difficulty))
        setPoints(String(draft.points))
        setMinutes(draft.time_limit_seconds ? String(Math.round(draft.time_limit_seconds / 60)) : "")
        setCategories(draft.categories.join("\n"))
        setPhrases(
          draft.items.length > 0
            ? draft.items.map((item) => ({ text: item.text, category: item.category }))
            : [
                { text: "", category: "" },
                { text: "", category: "" },
              ],
        )
        setOrder(draft.activity_type === "order" ? draft.items.map((item) => item.text).join("\n") : "")
        setQuestion(draft.question)
        setAccepted(draft.accepted.join("\n"))
        setInputs(draft.inputs.join("\n"))
        setExpected(draft.expected_output)
        const loaded = draft.cases.length > 0 ? draft.cases : draft.expected_output ? [{ inputs: draft.inputs, expected_output: draft.expected_output }] : []
        setGradeCases(loaded.length > 0)
        setCases(
          loaded.length > 0
            ? loaded.map((item) => ({ inputs: item.inputs.join("\n"), expected: shownOutput(item.expected_output) }))
            : [{ inputs: "", expected: "" }],
        )
        setTools(
          draft.activity_type === "build" && draft.tools.length > 0
            ? draft.tools
            : objetos
              ? ["diagrama"]
              : ["bloques"],
        )
        setDiagram(draft.diagram === "class" ? "class" : "usecase")
        if (draft.language && (FOREIGN_LANGUAGES as readonly string[]).includes(draft.language)) {
          setLanguage(draft.language as ForeignLanguage)
        } else if (draft.tools.includes("codigo")) {
          setLanguage("")
        }
        setSource(draft.source)
        setLimitBlocks(draft.allowed_blocks.length > 0)
        setBlocks(draft.allowed_blocks)
        setHints(draft.hints.length > 0 ? draft.hints : [""])
        setWeights(parseWeights(draft.weights, draft.activity_type))
        setStages(parseStages(draft.stages, draft.activity_type))
        setLoading(false)
      },
      (caught: unknown) => {
        if (cancelled) return
        setError(messageOf(caught))
        setLoading(false)
      },
    )
    return () => {
      cancelled = true
    }
  }, [challengeId])

  async function save(event: FormEvent) {
    event.preventDefault()
    setError("")
    const seconds = minutes.trim() === "" ? null : Math.round(Number(minutes) * 60)
    if (seconds !== null && (!Number.isFinite(seconds) || seconds < 1)) {
      setError(t("badMinutes"))
      return
    }
    if (activity === "build" && tools.length === 0) {
      setError(t("needTool"))
      return
    }
    if (activity === "build" && objetos && tools.includes("codigo") && cases.some((item) => item.expected.trim() === "")) {
      setError(t("needCaseOutput"))
      return
    }
    if (activity === "build" && !objetos && gradeCases && cases.some((item) => item.expected.trim() === "")) {
      setError(t("needCaseOutput"))
      return
    }
    if (activity === "build" && !objetos && limitBlocks && blocks.length === 0) {
      setError(t("needBlock"))
      return
    }
    const askedStages =
      activity === "build" && objetos && tools.includes("codigo") ? { ...stages, lenguaje: false } : stages
    const rubric = maskWeights(
      activity,
      askedStages,
      activity === "build" ? weights : { ...weights, lenguaje: 0 },
    )
    if (weightTotal(rubric) !== 100) {
      setError(t("weightMust100"))
      return
    }
    const body: LabChallengeInput = {
      title: title.trim(),
      prompt: prompt.trim(),
      activity_type: activity,
      concept,
      difficulty: Number(difficulty),
      points: Number(points),
      time_limit_seconds: seconds,
      categories: lines(categories),
      items:
        activity === "order"
          ? lines(order)
          : phrases
              .map((item) => ({ text: item.text.trim(), category: item.category }))
              .filter((item) => item.text.length > 0),
      question: question.trim(),
      accepted: lines(accepted),
      inputs:
        activity === "build" && ((gradeCases && !objetos) || (objetos && tools.includes("codigo")))
          ? inputLines(cases[0]?.inputs ?? "")
          : inputLines(inputs),
      expected_output:
        activity === "build" && ((gradeCases && !objetos) || (objetos && tools.includes("codigo")))
          ? (cases[0]?.expected ?? "")
          : expected,
      cases:
        activity === "build" && ((gradeCases && !objetos) || (objetos && tools.includes("codigo")))
          ? cases.map((item) => ({ inputs: inputLines(item.inputs), expected_output: item.expected }))
          : [],
      tools: activity === "build" ? tools : [],
      diagram: activity === "build" && objetos && tools.includes("diagrama") ? diagram : undefined,
      language: activity === "build" && objetos && tools.includes("codigo") ? language : undefined,
      source: activity === "build" && objetos && !tools.includes("diagrama") ? "" : source,
      hints: hints.map((item) => item.trim()).filter((item) => item.length > 0),
      allowed_blocks: activity === "build" && limitBlocks ? blocks : [],
      weights: rubric,
      stages: askedStages,
    }
    setSaving(true)
    try {
      const saved = challengeId
        ? await api.updateLabChallenge(challengeId, body, subject)
        : await api.createLabChallenge(body, subject)
      onSaved(saved)
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setSaving(false)
    }
  }

  const categoryNames = lines(categories)

  function writePrompt(next: string, caret: number) {
    setPrompt(next)
    requestAnimationFrame(() => {
      const field = promptRef.current
      if (!field) return
      field.focus()
      field.setSelectionRange(caret, caret)
    })
  }

  function wrapPrompt(before: string, after = before) {
    const field = promptRef.current
    const current = field?.value ?? prompt
    const start = field?.selectionStart ?? current.length
    const end = field?.selectionEnd ?? current.length
    const selected = current.slice(start, end)
    const next = `${current.slice(0, start)}${before}${selected}${after}${current.slice(end)}`
    writePrompt(next, start + before.length + selected.length + after.length)
  }

  function insertPrompt(snippet: string) {
    const field = promptRef.current
    const current = field?.value ?? prompt
    const start = field?.selectionStart ?? current.length
    const end = field?.selectionEnd ?? current.length
    const next = `${current.slice(0, start)}${snippet}${current.slice(end)}`
    writePrompt(next, start + snippet.length)
  }

  function onPromptPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const html = event.clipboardData.getData("text/html")
    if (!html) return
    const markdown = htmlToMarkdown(html)
    if (!markdown) return
    event.preventDefault()
    insertPrompt(markdown)
  }

  async function readDataUrl(file: File): Promise<string> {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ""))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(file)
    })
  }

  async function onImage(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith("image/") || file.size > 1_200_000) {
      setError(t("promptImageLarge"))
      return
    }
    setError("")
    setUploading(true)
    try {
      const saved = await api.uploadChallengeFigure(await readDataUrl(file))
      insertPrompt(`\n![${t("promptImage")}](${saved.url})\n`)
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setUploading(false)
      if (imageRef.current) imageRef.current.value = ""
    }
  }

  async function onTextFile(file: File | undefined) {
    if (!file) return
    const text = await file.text()
    const field = promptRef.current
    const current = field?.value ?? prompt
    const next = current.trim() ? `${current.replace(/\s*$/, "")}\n\n${text.trim()}\n` : text
    writePrompt(next, next.length)
    if (textRef.current) textRef.current.value = ""
  }

  return (
    <form className="stage-form" onSubmit={(event) => void save(event)}>
      <h3>{challengeId ? t("editChallenge") : t("newChallenge")}</h3>
      {error ? <p className="error">{error}</p> : null}
      {loading ? <p>{t("loadingChallenge")}</p> : null}
      <label>
        {t("formTitle")}
        <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} required />
      </label>
      <div className="prompt-editor">
        <span>{t("formPrompt")}</span>
        <div className="prompt-tools">
          <button type="button" onClick={() => wrapPrompt("**")}>{t("promptBold")}</button>
          <button type="button" onClick={() => wrapPrompt("*")}>{t("promptItalic")}</button>
          <button type="button" onClick={() => insertPrompt("\n## ")}>{t("promptHeading")}</button>
          <button type="button" onClick={() => insertPrompt("\n- ")}>{t("promptList")}</button>
          <button type="button" onClick={() => wrapPrompt("`")}>{t("promptCode")}</button>
          <button type="button" onClick={() => imageRef.current?.click()} disabled={uploading}>{t("promptImage")}</button>
          <button type="button" onClick={() => textRef.current?.click()}>{t("promptFile")}</button>
        </div>
        <textarea
          ref={promptRef}
          className="prompt-field"
          aria-label={t("formPrompt")}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onPaste={onPromptPaste}
          rows={10}
          required
        />
        <input
          ref={imageRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          hidden
          onChange={(event) => void onImage(event.target.files?.[0])}
        />
        <input
          ref={textRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          hidden
          onChange={(event) => void onTextFile(event.target.files?.[0])}
        />
        <p className="note">{t("promptFormatNote")}</p>
        <div className="prompt-preview">
          <p className="enunciado-kicker">{t("promptPreview")}</p>
          {prompt.trim() ? <PromptText text={prompt} /> : <p className="note">{t("formPrompt")}</p>}
        </div>
      </div>
      <div className="challenge-pair">
        <label>
          {t("concept")}
          <select value={concept} onChange={(event) => setConcept(event.target.value)} required>
            {concepts.length === 0 ? <option value="">{t("noConcepts")}</option> : null}
            {concepts.map((item) => (
              <option key={item.key} value={item.key}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("kindWord")}
          <select
            value={activity}
            onChange={(event) => {
              const next = event.target.value
              setActivity(next)
              setWeights(defaultWeights(next))
              setStages(defaultStages(next))
            }}
          >
            {ACTIVITIES.map((item) => (
              <option key={item.id} value={item.id}>
                {t(item.label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("difficultyWord")}
          <select value={difficulty} onChange={(event) => setDifficulty(event.target.value)}>
            {[1, 2, 3, 4, 5].map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="challenge-pair">
        <label>
          {t("pointsWord")}
          <input
            type="number"
            min={1}
            max={500}
            value={points}
            onChange={(event) => setPoints(event.target.value)}
            required
          />
        </label>
        <label>
          {t("minutesOptional")}
          <input
            type="number"
            min={1}
            max={1440}
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            placeholder={t("noLimit")}
          />
        </label>
      </div>
      <WeightFields
        activity={activity}
        weights={weights}
        onChange={setWeights}
        stages={activity === "build" && objetos && tools.includes("codigo") ? { ...stages, lenguaje: false } : stages}
        onStagesChange={(nextStages, nextWeights) => {
          setStages(
            activity === "build" && objetos && tools.includes("codigo")
              ? { ...nextStages, lenguaje: false }
              : nextStages,
          )
          setWeights(nextWeights)
        }}
        stagesLocked={false}
      />
      {activity === "classify" ? (
        <>
          <label>
            {t("categoriesPerLine")}
            <textarea value={categories} onChange={(event) => setCategories(event.target.value)} rows={3} />
          </label>
          {phrases.map((item, index) => (
            <div key={index} className="challenge-item">
              <label>
                {t("phrase")}
                <input
                  value={item.text}
                  onChange={(event) =>
                    setPhrases((rows) =>
                      rows.map((row, rowIndex) => (rowIndex === index ? { ...row, text: event.target.value } : row)),
                    )
                  }
                />
              </label>
              <label>
                {t("categoryWord")}
                <select
                  value={item.category}
                  onChange={(event) =>
                    setPhrases((rows) =>
                      rows.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, category: event.target.value } : row,
                      ),
                    )
                  }
                >
                  <option value="">{t("choose")}</option>
                  {categoryNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="danger"
                onClick={() => setPhrases((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}
                disabled={phrases.length <= 2}
              >
                {t("removeMember")}
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setPhrases((rows) => [...rows, { text: "", category: categoryNames[0] ?? "" }])}
          >
            {t("addPhrase")}
          </button>
        </>
      ) : null}
      {activity === "order" ? (
        <label>
          {t("orderLines")}
          <textarea value={order} onChange={(event) => setOrder(event.target.value)} rows={5} />
        </label>
      ) : null}
      {activity === "build" || activity === "predict" ? (
        <>
          <label>
            {t("reasonQuestion")}
            <input value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={240} />
          </label>
          <label>
            {t("acceptedPerLine")}
            <textarea value={accepted} onChange={(event) => setAccepted(event.target.value)} rows={3} />
          </label>
        </>
      ) : null}
      {activity === "build" ? (
        <>
          {objetos ? (
            <div className="usecase-solution">
              <fieldset className="block-picker">
                <legend>{t("oopToolsLegend")}</legend>
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={tools.includes("diagrama")}
                    onChange={() =>
                      setTools((current) =>
                        current.includes("diagrama")
                          ? current.filter((item) => item !== "diagrama")
                          : [...current, "diagrama"],
                      )
                    }
                  />
                  {t("oopDiagramTool")}
                </label>
                <label className="check-line">
                  <input
                    type="checkbox"
                    checked={tools.includes("codigo")}
                    onChange={() => {
                      const next = tools.includes("codigo")
                        ? tools.filter((item) => item !== "codigo")
                        : [...tools, "codigo"]
                      setTools(next)
                      if (next.includes("codigo") && stages.lenguaje) {
                        const shifted = withStageToggle("build", stages, weights, "lenguaje", false)
                        setStages(shifted.stages)
                        setWeights(shifted.weights)
                      }
                    }}
                  />
                  {t("oopCodeTool")}
                </label>
              </fieldset>
              {tools.includes("diagrama") ? (
              <>
              <fieldset className="block-picker">
                <legend>{t("diagramChoice")}</legend>
                <label className="check-line">
                  <input
                    type="radio"
                    name="diagram-choice"
                    checked={diagram === "usecase"}
                    onChange={() => {
                      setDiagram("usecase")
                      setSource("")
                    }}
                  />
                  {t("usecaseDiagram")}
                </label>
                <label className="check-line">
                  <input
                    type="radio"
                    name="diagram-choice"
                    checked={diagram === "class"}
                    onChange={() => {
                      setDiagram("class")
                      setSource("")
                    }}
                  />
                  {t("classDiagram")}
                </label>
              </fieldset>
              <p>{diagram === "class" ? t("classSolution") : t("usecaseSolution")}</p>
              {diagram === "class" ? (
                <ClassStudio source={source} onSource={setSource} />
              ) : (
                <UseCaseStudio source={source} onSource={setSource} />
              )}
              </>
              ) : null}
              {tools.includes("codigo") ? (
                <>
                  <label>
                    {t("codeLanguage")}
                    <select
                      value={language}
                      onChange={(event) => setLanguage(event.target.value as ForeignLanguage | "")}
                    >
                      <option value="">{t("anyLanguage")}</option>
                      {FOREIGN_LANGUAGES.map((item) => (
                        <option key={item} value={item}>
                          {LANGUAGE_LABELS[item]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="note">{t("oopCasesNote")}</p>
                  {cases.map((item, index) => (
                    <div key={index} className="case-editor">
                      <div className="case-editor-head">
                        <p>{t("caseN", { number: index + 1 })}</p>
                        <button
                          type="button"
                          className="danger"
                          disabled={cases.length <= 1}
                          onClick={() => setCases((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}
                        >
                          {t("removeCase")}
                        </button>
                      </div>
                      <label>
                        {t("caseInputsNote")}
                        <textarea
                          value={item.inputs}
                          rows={8}
                          onChange={(event) =>
                            setCases((rows) =>
                              rows.map((row, rowIndex) =>
                                rowIndex === index ? { ...row, inputs: event.target.value } : row,
                              ),
                            )
                          }
                        />
                      </label>
                      <label>
                        {t("expectedAsWritten")}
                        <textarea
                          value={item.expected}
                          rows={8}
                          onChange={(event) =>
                            setCases((rows) =>
                              rows.map((row, rowIndex) =>
                                rowIndex === index ? { ...row, expected: event.target.value } : row,
                              ),
                            )
                          }
                        />
                      </label>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCases((rows) => [...rows, { inputs: "", expected: "" }])}
                    disabled={cases.length >= 6}
                  >
                    {t("addCase")}
                  </button>
                </>
              ) : null}
            </div>
          ) : (
          <>
          <fieldset className="block-picker">
            <legend>{t("toolsLegend")}</legend>
            {BUILD_TOOLS.map((tool) => (
              <label key={tool.id} className="check-line">
                <input
                  type="checkbox"
                  checked={tools.includes(tool.id)}
                  onChange={() =>
                    setTools((current) =>
                      current.includes(tool.id) ? current.filter((item) => item !== tool.id) : [...current, tool.id],
                    )
                  }
                />
                {t(tool.label)}
              </label>
            ))}
          </fieldset>
          <label className="check-line">
            <input
              type="checkbox"
              checked={gradeCases}
              onChange={(event) => setGradeCases(event.target.checked)}
            />
            {t("gradeWithCases")}
          </label>
          <p className="note">{t("gradeWithCasesNote")}</p>
          {gradeCases ? cases.map((item, index) => (
            <div key={index} className="case-editor">
              <div className="case-editor-head">
                <p>{t("caseN", { number: index + 1 })}</p>
                <button
                  type="button"
                  className="danger"
                  disabled={cases.length <= 1}
                  onClick={() => setCases((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}
                >
                  {t("removeCase")}
                </button>
              </div>
              <label>
                {t("caseInputsNote")}
                <textarea
                  value={item.inputs}
                  rows={8}
                  onChange={(event) =>
                    setCases((rows) =>
                      rows.map((row, rowIndex) => (rowIndex === index ? { ...row, inputs: event.target.value } : row)),
                    )
                  }
                />
              </label>
              <label>
                {t("expectedAsWritten")}
                <textarea
                  value={item.expected}
                  rows={8}
                  onChange={(event) =>
                    setCases((rows) =>
                      rows.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, expected: event.target.value } : row,
                      ),
                    )
                  }
                />
              </label>
            </div>
          )) : null}
          {gradeCases ? (
            <button
              type="button"
              onClick={() => setCases((rows) => [...rows, { inputs: "", expected: "" }])}
              disabled={cases.length >= 6}
            >
              {t("addCase")}
            </button>
          ) : null}
          <label className="check-line">
            <input
              type="checkbox"
              checked={limitBlocks}
              onChange={(event) => setLimitBlocks(event.target.checked)}
            />
            {t("limitFigures")}
          </label>
          {limitBlocks ? (
            <div className="block-picker">
              {TOOL_GROUPS.map((group) => (
                <section key={group.name}>
                  <h4>{t(group.nameKey)}</h4>
                  <div className="block-options">
                    {group.blocks.map((block) => (
                      <label key={block.id} className="check-line">
                        <input
                          type="checkbox"
                          checked={blocks.includes(block.id)}
                          onChange={() =>
                            setBlocks((current) =>
                              current.includes(block.id)
                                ? current.filter((item) => item !== block.id)
                                : [...current, block.id],
                            )
                          }
                        />
                        {t(block.labelKey)}
                      </label>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : null}
          </>
          )}
        </>
      ) : null}
      {activity === "predict" ? (
        <label>
          {t("predictSource")}
          <textarea
            className="challenge-source"
            value={presentSource(locale, source, sourceCaret)}
            onChange={(event) => {
              const caret = event.target.selectionStart
              setSourceCaret(caret)
              setSource(commitSource(locale, source, event.target.value, caret))
            }}
            onBlur={() => setSourceCaret(null)}
            rows={8}
            spellCheck={false}
            placeholder={presentSource(locale, "Algoritmo Laboratorio\nDefinir n Como Entero;\nn <- 4;\nEscribir n;\nFinAlgoritmo")}
          />
        </label>
      ) : null}
      <div className="hint-editor-list">
        <p>{t("hintsNote")}</p>
        {hints.map((item, index) => (
          <div key={index} className="hint-editor">
            <label>
              {t("hintN", { number: index + 1 })}
              <textarea
                value={item}
                rows={2}
                maxLength={500}
                onChange={(event) =>
                  setHints((rows) => rows.map((row, rowIndex) => (rowIndex === index ? event.target.value : row)))
                }
              />
            </label>
            <button
              type="button"
              className="danger"
              onClick={() => setHints((rows) => (rows.length === 1 ? [""] : rows.filter((_, rowIndex) => rowIndex !== index)))}
            >
              {t("removeMember")}
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setHints((rows) => [...rows, ""])} disabled={hints.length >= 5}>
          {t("addHint")}
        </button>
      </div>
      <div className="practice-actions">
        <button type="submit" className="primary" disabled={saving || loading}>
          {t("saveChallenge")}
        </button>
        <button type="button" onClick={onCancel} disabled={saving}>
          {t("cancel")}
        </button>
      </div>
    </form>
  )
}
