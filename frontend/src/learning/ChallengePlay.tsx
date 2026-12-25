import {
  FormEvent,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"

import {
  ApiError,
  api,
  accessOf,
  bumpRunUsage,
  canExecuteToday,
  withRunUsage,
  type Account,
  type Diagnostic,
  type FocusEvent,
  type LabAttemptRecord,
  type LabCase,
  type LabRun,
  type LabSession,
  type Preferences,
} from "../api"
import { editorKeywords, spellText, starterSource } from "../dialect"
import { translatedMessage, useLocale, useT, type MessageKey } from "../i18n"
import { Composer, type DiagramRequest } from "../compose/Composer"
import { CodeEditor } from "../editor/CodeEditor"
import { FocusNotice, useFocusWatch } from "../focus/FocusWatch"
import { enterFullscreen, leaveFullscreen } from "../focus/watch"
import { skipUnloadGuard } from "../shell/ReloadGuard"
import { runLanguageCases } from "../foreign/cases"
import { ForeignEditor } from "../foreign/ForeignEditor"
import { FOREIGN_LANGUAGES, LANGUAGE_LABELS, LANGUAGE_STARTERS, type ForeignLanguage } from "../foreign/keywords"
import {
  inInstalledApp,
  localControlLab,
  localForeignCheck,
  localForeignClose,
  localForeignInput,
  localForeignOpen,
  localImport,
  localInputLab,
  localLabRun,
  localStartLab,
  localValidate,
  openLabEvents,
  type ForeignCheck,
  type ForeignDiagnostic,
} from "../runtime"
import { BlockWorkspace } from "./BlockWorkspace"
import { UseCaseStudio } from "../usecase/UseCaseStudio"
import { ClassStudio } from "../uml/ClassStudio"
import { PromptText } from "./PromptText"
import { SolutionCard } from "./SolutionCard"
import { formatClock, formatWhen, stagesFor, type StageName } from "./trace"

const AUTOSAVE_MS = 1200
const SYNTAX_ONLY = new Set<ForeignLanguage>(["python", "javascript", "typescript"])

const ACTIVITY: Record<string, MessageKey> = {
  classify: "classify",
  order: "order",
  build: "build",
  predict: "predict",
}

const TOOL_LABEL: Record<string, MessageKey> = {
  codigo: "writeCode",
  diagrama: "composeTitle",
  bloques: "blocksTool",
}

const STAGE: Record<StageName, MessageKey> = {
  comprender: "understand",
  razonar: "reason",
  construir: "build",
  comprobar: "check",
  lenguaje: "languageStage",
  explicar: "explain",
}

function AttemptHistory({ records }: { records: LabAttemptRecord[] }) {
  const t = useT()
  const locale = useLocale()
  if (records.length === 0) return null
  return (
    <section className="attempt-history">
      <h2>{t("attempts")}</h2>
      <ol className="attempt-list">
        {records.map((item) => (
          <li key={item.id}>
            <strong>{t("attemptN", { number: item.number })}</strong>
            <span>{item.status === "completed" ? t("attemptFinished") : t("attemptOpen")}</span>
            {item.score != null ? <span>{t("scorePoints", { count: item.score })}</span> : null}
            {item.elapsed_seconds != null ? <span>{formatClock(item.elapsed_seconds)}</span> : null}
            {item.finished_at ? <time dateTime={item.finished_at}>{formatWhen(item.finished_at, locale)}</time> : null}
          </li>
        ))}
      </ol>
    </section>
  )
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? translatedMessage(error.message) : fallback
}

function rankedCases(rows: LabCase[]): LabCase[] {
  return [...rows].sort((left, right) => Number(left.passed) - Number(right.passed))
}

function CaseResults({
  rows,
  passedLabel,
  failedLabel,
  expectedLabel,
  yoursLabel,
}: {
  rows: LabCase[]
  passedLabel: string
  failedLabel: string
  expectedLabel?: string
  yoursLabel?: string
}) {
  return (
    <ul className="case-list">
      {rankedCases(rows).map((item, index) => (
        <li key={`${item.name}-${index}`} className={item.passed ? "case-pass" : "case-fail"}>
          <strong>{item.passed ? passedLabel : failedLabel}</strong>
          <span> · {item.name}</span>
          {!item.passed && item.expected != null && item.expected !== "" ? (
            <>
              {expectedLabel ? <span className="case-output-label">{expectedLabel}</span> : null}
              <pre className="lab-output">{item.expected}</pre>
              {yoursLabel ? <span className="case-output-label">{yoursLabel}</span> : null}
            </>
          ) : null}
          <pre className="lab-output">{item.output || "—"}</pre>
        </li>
      ))}
    </ul>
  )
}

const NARROW_QUERY = "(max-width: 980px)"
const PANELS_KEY = "traza.challenge-panels"
const PSEUDO_FONT_KEY = "traza.challenge-pseudo-font"
const PSEUDO_FONT_STEPS = [0.72, 0.82, 0.92, 1] as const

type ChallengePanels = { guide: boolean; prompt: boolean; pseudo: boolean; cases: boolean }

function readPseudoFont(): number {
  try {
    const saved = Number(localStorage.getItem(PSEUDO_FONT_KEY))
    if (PSEUDO_FONT_STEPS.includes(saved as (typeof PSEUDO_FONT_STEPS)[number])) return saved
  } catch {
    /* ignore */
  }
  return 0.92
}

function readChallengePanels(): ChallengePanels {
  const open: ChallengePanels = { guide: true, prompt: true, pseudo: true, cases: true }
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PANELS_KEY) ?? localStorage.getItem("traza.build-panels") ?? "null")
    if (!saved || typeof saved !== "object") return open
    const value = saved as Record<string, unknown>
    return {
      guide: value.guide !== false && value.mentor !== false,
      prompt: value.prompt !== false && value.brief !== false,
      pseudo: value.pseudo !== false,
      cases: value.cases !== false,
    }
  } catch {
    return open
  }
}

function storeChallengePanels(panels: ChallengePanels) {
  try {
    localStorage.setItem(PANELS_KEY, JSON.stringify(panels))
  } catch {
    /* El navegador puede bloquear el almacenamiento; los paneles quedan como están en esta pantalla. */
  }
}

function clampIn(value: number, box: Element | null, fallback: number, min: number, reserve: number, axis: "width" | "height") {
  const size = box?.getBoundingClientRect()[axis] || fallback
  return Math.round(Math.min(Math.max(value, min), Math.max(min, size - reserve)))
}

function sideWidth(share: number, min: number, max: number) {
  return Math.round(Math.min(max, Math.max(min, window.innerWidth * share)))
}
export function ChallengePlay({
  challengeId,
  pathId,
  account,
  onAccount,
  onDone,
  onStanding,
  pasteBlocked = false,
  subject = "fundamentos",
}: {
  challengeId: string
  pathId?: string
  account: Account
  onAccount: (account: Account) => void
  onDone: () => void
  onStanding?: (standing: { points: number; rank: number }) => void
  pasteBlocked?: boolean
  subject?: "fundamentos" | "objetos"
}) {
  const t = useT()
  const locale = useLocale()
  const [session, setSession] = useState<LabSession | null>(null)
  const [error, setError] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState("")
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [order, setOrder] = useState<string[]>([])
  const [reflection, setReflection] = useState("")
  const [workspace, setWorkspace] = useState<object | null>(null)
  const [blockRestore, setBlockRestore] = useState<{ key: number; state: object } | null>(null)
  const [cases, setCases] = useState<LabCase[] | null>(null)
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([])
  const [langMarks, setLangMarks] = useState<ForeignDiagnostic[]>([])
  const [jump, setJump] = useState<{ line: number; token: number } | null>(null)
  const [errorLine, setErrorLine] = useState<number | null>(null)
  const [output, setOutput] = useState("")
  const [left, setLeft] = useState<number | null>(null)
  const [phonePane, setPhonePane] = useState<"problema" | "construccion" | "ayuda">("problema")
  const [mode, setMode] = useState<string | null>(null)
  const [code, setCode] = useState(() => starterSource(locale))
  const [diagramSource, setDiagramSource] = useState("")
  const [langId, setLangId] = useState<ForeignLanguage>("python")
  const [langSource, setLangSource] = useState(() => LANGUAGE_STARTERS.python)
  const [langDrafts, setLangDrafts] = useState<Partial<Record<ForeignLanguage, string>>>({})
  const [langCases, setLangCases] = useState<LabCase[] | null>(null)
  const [grade, setGrade] = useState<number | null>(null)
  const [langChecking, setLangChecking] = useState(false)
  const [langWaiting, setLangWaiting] = useState(false)
  const [langActive, setLangActive] = useState(false)
  const [langInput, setLangInput] = useState("")
  const foreignSession = useRef("")
  const [autoState, setAutoState] = useState<"idle" | "saving" | "saved" | "dirty">("idle")
  const [labRun, setLabRun] = useState<LabRun | null>(null)
  const [runInput, setRunInput] = useState("")
  const [playing, setPlaying] = useState(false)
  const [prefs, setPrefs] = useState<Pick<Preferences, "require_semicolons" | "index_base" | "theme">>({
    require_semicolons: true,
    index_base: 1,
    theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  })
  const [diagramIncoming, setDiagramIncoming] = useState<DiagramRequest | null>(null)
  const [guideWidth, setGuideWidth] = useState(() => sideWidth(0.22, 220, 320))
  const [panels, setPanels] = useState<ChallengePanels>(readChallengePanels)
  const [pseudoFont, setPseudoFont] = useState(readPseudoFont)
  const [promptWidth, setPromptWidth] = useState(() => sideWidth(0.28, 260, 400))
  const [guideSplit, setGuideSplit] = useState(280)
  const [resultsHeight, setResultsHeight] = useState(180)
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW_QUERY).matches)
  const frameRef = useRef<HTMLDivElement>(null)
  const leftRef = useRef<HTMLDivElement>(null)
  const rightRef = useRef<HTMLElement>(null)
  const centerRef = useRef<HTMLElement>(null)
  const [keywords, setKeywords] = useState<string[]>([])
  const [stdlib, setStdlib] = useState<string[]>([])
  const expiredOnce = useRef(false)
  const draftLoaded = useRef(false)
  const saveTimer = useRef<number | null>(null)
  const streamRef = useRef<EventSource | null>(null)
  const seenEvents = useRef(0)
  const codeRef = useRef(code)
  const diagramRef = useRef(diagramSource)
  const workspaceRef = useRef(workspace)
  const modeRef = useRef(mode)
  const langIdRef = useRef(langId)
  const langSourceRef = useRef(langSource)
  const sessionRef = useRef(session)
  const buildDirtyRef = useRef(false)
  const langDirtyRef = useRef(false)
  const flushSaveRef = useRef<(keepalive?: boolean, force?: boolean) => Promise<void>>(async () => undefined)
  codeRef.current = code
  diagramRef.current = diagramSource
  workspaceRef.current = workspace
  modeRef.current = mode
  langIdRef.current = langId
  langSourceRef.current = langSource
  sessionRef.current = session
  const attemptClock = session?.attempt.seconds_left ?? null
  const attemptStatus = session?.attempt.status ?? ""
  const attemptId = session?.attempt.id ?? ""
  const watched = attemptStatus === "open" && Boolean(session?.attempt.focus)
  // Evita contar el blur de javac/pantalla completa al ejecutar; debe activarse
  // en sincronía (antes del await), no solo con `busy` (el render llega tarde).
  const focusSuspend = useRef(false)
  const focusResumeTimer = useRef<number | null>(null)
  const { fullscreen } = useFocusWatch(watched, sendFocus, focusSuspend)

  function sendFocus(event: FocusEvent, reason?: string) {
    if (!attemptId || focusSuspend.current) return
    const id = attemptId
    void (async () => {
      // Guardar borrador ANTES de registrar la salida: si es la última, el intento se cierra
      // y ya no se puede autoguardar el código escrito.
      if (event === "leave") {
        await flushSaveRef.current(false, true)
      }
      try {
        const result = await api.focusAttempt(id, event, reason)
        if (result.attempt.status !== "open") {
          apply(result)
          return
        }
        setSession((current) =>
          current && current.attempt.id === id
            ? { ...current, attempt: { ...current.attempt, focus: result.attempt.focus } }
            : current,
        )
      } catch {
        // La vigilancia no debe tumbar el editor si falla la red.
      }
    })()
  }

  function suspendFocusWatch() {
    focusSuspend.current = true
    skipUnloadGuard(true)
    if (focusResumeTimer.current != null) {
      window.clearTimeout(focusResumeTimer.current)
      focusResumeTimer.current = null
    }
  }

  /** Mientras el reto pide datos (Leer) en pseudocódigo o lenguaje, no contar blur ni avisar salida. */
  function holdFocusWatchWhileRun() {
    suspendFocusWatch()
  }

  function resumeFocusWatch(afterMs = 900) {
    if (focusResumeTimer.current != null) window.clearTimeout(focusResumeTimer.current)
    const release = () => {
      if (!document.hasFocus() || document.visibilityState === "hidden") {
        focusResumeTimer.current = window.setTimeout(release, 300)
        return
      }
      focusSuspend.current = false
      skipUnloadGuard(false)
      focusResumeTimer.current = null
    }
    focusResumeTimer.current = window.setTimeout(release, afterMs)
  }

  useEffect(() => {
    if (attemptStatus && attemptStatus !== "open") leaveFullscreen()
  }, [attemptStatus])

  useEffect(
    () => () => {
      if (focusResumeTimer.current != null) window.clearTimeout(focusResumeTimer.current)
      skipUnloadGuard(false)
      leaveFullscreen()
    },
    [],
  )

  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY)
    const apply = () => setNarrow(query.matches)
    query.addEventListener("change", apply)
    return () => query.removeEventListener("change", apply)
  }, [])

  const guideWidthRef = useRef(guideWidth)
  const promptWidthRef = useRef(promptWidth)
  const panelsRef = useRef(panels)
  guideWidthRef.current = guideWidth
  promptWidthRef.current = promptWidth
  panelsRef.current = panels

  useEffect(() => {
    function fitSides() {
      const box = frameRef.current
      if (!box) return
      const width = box.getBoundingClientRect().width || window.innerWidth
      const reserveCenter = 280
      const splitter = 10
      const open = panelsRef.current
      const showLeft = narrow || open.guide
      const showRight = narrow || open.prompt || open.pseudo
      const guide = guideWidthRef.current
      const prompt = promptWidthRef.current
      if (showLeft) {
        const usedRight = showRight ? prompt + splitter : 0
        const maxGuide = Math.max(180, width - reserveCenter - usedRight - splitter)
        const next = Math.round(Math.min(Math.max(guide, 180), maxGuide))
        if (next !== guide) setGuideWidth(next)
      }
      if (showRight) {
        const usedLeft = showLeft ? guideWidthRef.current + splitter : 0
        const maxPrompt = Math.max(180, width - reserveCenter - usedLeft - splitter)
        const next = Math.round(Math.min(Math.max(promptWidthRef.current, 180), maxPrompt))
        if (next !== promptWidthRef.current) setPromptWidth(next)
      }
    }
    fitSides()
    window.addEventListener("resize", fitSides)
    return () => window.removeEventListener("resize", fitSides)
  }, [panels.guide, panels.prompt, panels.pseudo, narrow])

  useEffect(() => {
    storeChallengePanels(panels)
    const frame = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")))
    return () => cancelAnimationFrame(frame)
  }, [panels])

  useEffect(() => {
    try {
      localStorage.setItem(PSEUDO_FONT_KEY, String(pseudoFont))
    } catch {
      /* ignore */
    }
  }, [pseudoFont])

  useEffect(() => {
    let cancelled = false
    draftLoaded.current = false
    void api.startAttempt(challengeId, pathId).then(
      (result) => {
        if (cancelled) return
        if (result.attempt.status === "open" && result.attempt.focus) enterFullscreen()
        setSession(result)
        if (result.attempt.cases?.length) setCases(result.attempt.cases)
        const graded = result.attempt.language
        const draftLang = result.attempt.language_draft
        const saved =
          draftLang && (FOREIGN_LANGUAGES as readonly string[]).includes(draftLang.language)
            ? draftLang
            : graded
        if (saved && (FOREIGN_LANGUAGES as readonly string[]).includes(saved.language)) {
          const language = saved.language as ForeignLanguage
          setLangId(language)
          setLangSource(saved.source)
          setLangDrafts((current) => ({ ...current, [language]: saved.source }))
        }
        if (graded) {
          setGrade(graded.percent)
          if (graded.cases?.length) setLangCases(graded.cases)
        }
        const locked = result.challenge.task.language
        if (locked && (FOREIGN_LANGUAGES as readonly string[]).includes(locked)) {
          const language = locked as ForeignLanguage
          setLangId(language)
          setCode((current) => (current.trim() && !/^Algoritmo\b/i.test(current.trim()) ? current : LANGUAGE_STARTERS[language]))
        } else if (
          subject === "objetos" &&
          (result.challenge.task.tools ?? []).includes("codigo")
        ) {
          const fromDraft = result.attempt.draft?.language?.language
          const fromGraded = result.attempt.language?.language
          const picked = (
            fromDraft && (FOREIGN_LANGUAGES as readonly string[]).includes(fromDraft)
              ? fromDraft
              : fromGraded && (FOREIGN_LANGUAGES as readonly string[]).includes(fromGraded)
                ? fromGraded
                : "python"
          ) as ForeignLanguage
          setLangId(picked)
          setCode((current) => (current.trim() && !/^Algoritmo\b/i.test(current.trim()) ? current : LANGUAGE_STARTERS[picked]))
        }
        const items = result.challenge.task.items ?? []
        if (result.challenge.activity_type === "order") setOrder(items.map((item) => item.id))
        const draft = result.attempt.draft
        if (draft && !draftLoaded.current) {
          draftLoaded.current = true
          const draftSource = (draft.source ?? "").trim()
          const blankDraft =
            !draftSource || /^Algoritmo\s+\S+\s+FinAlgoritmo$/i.test(draftSource.replace(/\s+/g, " "))
          const hasBlocks = draft.blocks != null && Object.keys(draft.blocks as object).length > 0
          const tool =
            draft.tool === "codigo" && blankDraft && hasBlocks
              ? "bloques"
              : draft.tool === "diagrama" && blankDraft && hasBlocks
                ? "bloques"
                : draft.tool
          setMode(tool)
          if (draft.code_source?.trim()) setCode(draft.code_source)
          else if (tool === "codigo" && !blankDraft) setCode(draft.source)
          if (draft.diagram_source?.trim()) setDiagramSource(draft.diagram_source)
          if (tool === "diagrama" && !blankDraft) {
            setDiagramSource(draft.source)
            void api.preferences().then(
              (preference) => {
                if (cancelled) return
                setPrefs({
                  require_semicolons: preference.require_semicolons,
                  index_base: preference.index_base === 0 ? 0 : 1,
                  theme: preference.theme === "dark" ? "dark" : "light",
                })
                setDiagramIncoming({
                  name: result.challenge.title,
                  source: draft.source,
                  semicolons: preference.require_semicolons,
                  token: Date.now(),
                })
              },
              () => {
                if (cancelled) return
                setDiagramIncoming({
                  name: result.challenge.title,
                  source: draft.source,
                  semicolons: true,
                  token: Date.now(),
                })
              },
            )
          }
          if ((tool === "bloques" || hasBlocks) && draft.blocks) {
            setWorkspace(draft.blocks)
            setBlockRestore({ key: Date.now(), state: draft.blocks })
          }
          setAutoState("saved")
        }
      },
      (caught: unknown) => {
        if (!cancelled) setError(messageOf(caught, t("challengeContinueError")))
      },
    )
    return () => {
      cancelled = true
    }
  }, [challengeId, pathId, locale, subject])

  useEffect(() => {
    if (session?.challenge.activity_type !== "build") return
    let cancelled = false
    void api.keywords().then(
      (words) => {
        if (cancelled) return
        setKeywords(editorKeywords(locale, words.keywords))
        setStdlib(words.stdlib)
      },
      () => undefined,
    )
    void api.preferences().then(
      (result) => {
        if (cancelled) return
        setPrefs({
          require_semicolons: result.require_semicolons,
          index_base: result.index_base === 0 ? 0 : 1,
          theme: result.theme === "dark" ? "dark" : "light",
        })
      },
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [session?.challenge.activity_type, locale])

  useEffect(() => {
    expiredOnce.current = false
    if (attemptClock == null || attemptStatus !== "open") {
      setLeft(attemptClock)
      return
    }
    const endsAt = Date.now() + attemptClock * 1000
    const tick = () => setLeft(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)))
    tick()
    const handle = window.setInterval(tick, 250)
    return () => window.clearInterval(handle)
  }, [attemptId, attemptClock, attemptStatus])

  useEffect(() => {
    if (!session || left !== 0 || attemptStatus !== "open" || session.attempt.time_limit_seconds == null) return
    if (expiredOnce.current) return
    expiredOnce.current = true
    void run(() => api.expireAttempt(session.attempt.id))
  }, [left, attemptId, attemptStatus, session])

  function apply(result: LabSession) {
    const rows = result.cases ?? []
    const incomplete = result.passed === false || rows.some((item) => !item.passed)
    const settled =
      incomplete && result.attempt.next_stage === "explicar"
        ? { ...result, passed: false, attempt: { ...result.attempt, next_stage: "comprobar" } }
        : result
    const done = rows.filter((item) => item.passed).length
    setSession(settled)
    setError("")
    if (rows.length > 0) {
      setNote(incomplete ? t("casesNeedAll", { done, total: rows.length }) : t("casesAllMatch"))
    } else if (settled.passed === true && settled.attempt.next_stage === "comprobar") {
      setNote(t("partReadyNeedOther"))
    } else if (settled.passed === true) {
      setNote(t("programReady"))
    } else {
      setNote(settled.correct === false || settled.passed === false ? t("notYetMatch") : "")
    }
    if (settled.cases) setCases(settled.cases)
    if (settled.diagnostics) revealDiagnostics(settled.diagnostics)
    if (typeof settled.output === "string") setOutput(settled.output)
    if (typeof settled.percent === "number") {
      setGrade(settled.percent)
      if (settled.cases) setLangCases(settled.cases)
    }
    if (typeof settled.points === "number" && typeof settled.rank === "number") {
      onStanding?.({ points: settled.points, rank: settled.rank })
    }
  }

  async function run(action: () => Promise<LabSession>) {
    setBusy(true)
    setError("")
    try {
      apply(await action())
    } catch (caught) {
      setError(messageOf(caught, t("challengeContinueError")))
    } finally {
      setBusy(false)
    }
  }

  const buildTools = session?.challenge.task.tools?.length ? session.challenge.task.tools : ["bloques"]
  const openAttempt = session?.attempt.status === "open"
  const attemptFinished = session?.attempt.status === "completed"
  const attemptTimedOut =
    session?.attempt.status === "abandoned" ||
    (session?.attempt.time_limit_seconds != null && left === 0)

  function markDirty() {
    if (!openAttempt || attemptFinished || attemptTimedOut) return
    buildDirtyRef.current = true
    setAutoState("dirty")
  }

  function markLangDirty() {
    if (!openAttempt || attemptFinished || attemptTimedOut) return
    langDirtyRef.current = true
    setAutoState("dirty")
  }

  function flushSave(keepalive = false, force = false): Promise<void> {
    if (saveTimer.current != null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const current = sessionRef.current
    if (!current || current.attempt.status !== "open") return Promise.resolve()
    const saves: Promise<unknown>[] = []
    const blankPseudo = (text: string) => {
      const compact = text.replace(/\s+/g, " ").trim()
      return !compact || /^Algoritmo\s+\S+\s+FinAlgoritmo$/i.test(compact)
    }
    if (force || buildDirtyRef.current) {
      const available = current.challenge.task.tools?.length ? current.challenge.task.tools : ["bloques"]
      const tool = (modeRef.current && available.includes(modeRef.current) ? modeRef.current : available[0]) ?? "codigo"
      const source = tool === "diagrama" ? diagramRef.current : codeRef.current
      const oopCodeSave = tool === "codigo" && available.includes("codigo") && !available.includes("bloques")
      const body =
        tool === "bloques"
          ? { tool, workspace: workspaceRef.current ?? {} }
          : oopCodeSave
            ? { tool, source, workspace: workspaceRef.current ?? {}, language: langIdRef.current }
            : { tool, source, workspace: workspaceRef.current ?? {} }
      const canBuild =
        tool === "bloques" ? Boolean(workspaceRef.current) : source.trim() !== ""
      // En salida forzada no reenviar la plantilla vacía si el alumno no tocó construir.
      const skipBlank =
        force && !buildDirtyRef.current && tool !== "bloques" && blankPseudo(source)
      if (canBuild && !skipBlank) {
        buildDirtyRef.current = false
        saves.push(api.saveBuild(current.attempt.id, body, keepalive))
      }
    }
    if ((force || langDirtyRef.current) && langSourceRef.current.trim() !== "") {
      langDirtyRef.current = false
      saves.push(
        api.saveLanguageDraft(
          current.attempt.id,
          { language: langIdRef.current, source: langSourceRef.current },
          keepalive,
        ),
      )
    }
    if (saves.length === 0) return Promise.resolve()
    setAutoState("saving")
    return Promise.all(saves)
      .then(() => {
        setAutoState("saved")
      })
      .catch(() => {
        buildDirtyRef.current = true
        langDirtyRef.current = true
        setAutoState("dirty")
      })
  }
  flushSaveRef.current = flushSave

  useEffect(() => {
    if (autoState !== "dirty" || !session || session.attempt.status !== "open") return
    if (saveTimer.current != null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => flushSaveRef.current(), AUTOSAVE_MS)
    return () => {
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current)
    }
  }, [
    autoState,
    code,
    diagramSource,
    workspace,
    mode,
    langId,
    langSource,
    session?.attempt.id,
    session?.attempt.status,
  ])

  useEffect(() => {
    const onUnload = () => flushSaveRef.current(true)
    const onHidden = () => {
      if (document.visibilityState === "hidden") flushSaveRef.current(false)
    }
    window.addEventListener("pagehide", onUnload)
    window.addEventListener("beforeunload", onUnload)
    document.addEventListener("visibilitychange", onHidden)
    return () => {
      window.removeEventListener("pagehide", onUnload)
      window.removeEventListener("beforeunload", onUnload)
      document.removeEventListener("visibilitychange", onHidden)
      flushSaveRef.current(true)
      streamRef.current?.close()
      const foreign = foreignSession.current
      foreignSession.current = ""
      if (foreign) void localForeignClose(foreign)
    }
  }, [session?.attempt.id])

  if (!session) {
    return (
      <div className="lab-challenge">
        <div className="challenge-leave">
          <button type="button" onClick={onDone}>
            {t("backToRoute")}
          </button>
        </div>
        <p className="notice">{t("openingChallenge")}</p>
        <main className="lab-main">
          {error ? <p className="error">{error}</p> : null}
        </main>
      </div>
    )
  }

  const { challenge, attempt } = session
  const activity = challenge.activity_type
  const stages = stagesFor(activity, challenge.task.stages)
  const current = attempt.next_stage
  const explainRequired = challenge.task.stages?.explicar !== false
  const finished = attemptFinished
  const timedOut = attemptTimedOut
  const items = challenge.task.items ?? []
  const itemText = new Map(items.map((item) => [item.id, item.text]))
  const showCanvas = activity === "build" && (current === "construir" || current === "comprobar")
  const tools = buildTools
  const specCases = challenge.task.cases ?? []
  const buildMode = mode && tools.includes(mode) ? mode : (tools[0] ?? "bloques")
  const oopCode = subject === "objetos" && tools.includes("codigo")
  const languageLocked = Boolean(
    challenge.task.language && (FOREIGN_LANGUAGES as readonly string[]).includes(challenge.task.language),
  )
  const lockedLanguage = (
    languageLocked ? challenge.task.language : langId
  ) as ForeignLanguage

  function move(index: number, delta: number) {
    setOrder((currentOrder) => {
      const next = currentOrder.slice()
      const target = index + delta
      if (target < 0 || target >= next.length) return currentOrder
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  function submitReason(event: FormEvent) {
    event.preventDefault()
    if (activity === "classify") {
      void run(() => api.saveStage(attempt.id, "razonar", { choices }))
      return
    }
    if (activity === "order") {
      void run(() => api.saveStage(attempt.id, "razonar", { order }))
      return
    }
    void run(() => api.saveStage(attempt.id, "razonar", { text }))
  }

  function clearDiagnostics() {
    setDiagnostics([])
    setLangMarks([])
    setJump(null)
    setErrorLine(null)
  }

  function jumpTo(line: number) {
    if (line < 1) return
    setJump({ line, token: Date.now() })
    setErrorLine(line)
  }

  function revealDiagnostics(next: Diagnostic[], marks: ForeignDiagnostic[] = []) {
    setDiagnostics(next)
    setLangMarks(marks)
    const first = next.find((item) => item.line >= 1)
    if (first) jumpTo(first.line)
    else {
      setJump(null)
      setErrorLine(null)
    }
  }

  function languageProfile() {
    return {
      profile_key: "strict",
      require_semicolons: prefs.require_semicolons,
      index_base: prefs.index_base,
    }
  }

  async function canvasWorkspace(): Promise<object | null> {
    if (buildMode === "bloques") return workspace
    const source = buildMode === "codigo" ? code : diagramSource
    const imported = inInstalledApp()
      ? await localImport(source, languageProfile())
      : await api.importLab(source)
    revealDiagnostics(imported.diagnostics)
    return imported.workspace
  }

  async function validateCode() {
    flushSave()
    setBusy(true)
    setError("")
    setCases(null)
    setLabRun(null)
    try {
      if (oopCode && buildMode === "codigo") {
        const checked = await localForeignCheck(lockedLanguage, code)
        revealDiagnostics(
          checked.diagnostics.map((item, index) => ({
            severity: item.severity,
            code: `foreign-${index}`,
            message: item.message,
            line: item.line ?? 0,
            column: item.column ?? 0,
            suggestion: null,
          })),
          checked.diagnostics,
        )
        setNote(foreignReport(checked))
        if (checked.stdout || checked.stderr) setOutput(`${checked.stdout}${checked.stderr}`)
        return
      }
      if (buildMode === "bloques") {
        const canvas = await canvasWorkspace()
        if (!canvas) {
          setNote(t("notYetMatch"))
          return
        }
        clearDiagnostics()
        setNote(t("foreignCheckClean"))
        setOutput("")
        return
      }
      const source = buildMode === "codigo" ? code : diagramSource
      if (inInstalledApp()) {
        const checked = await localValidate(source, languageProfile())
        revealDiagnostics(checked.diagnostics)
        setNote(
          checked.diagnostics.some((item) => item.severity === "error")
            ? t("notYetMatch")
            : t("foreignCheckClean"),
        )
        setOutput("")
        return
      }
      // En web, Probar califica el texto; Validar solo confirma que compila vía import.
      // Si el lienzo no cabe, el límite de bloques no invalida el pseudocódigo.
      const imported = await api.importLab(source)
      const errors = imported.diagnostics.filter((item) => item.severity === "error")
      const onlyBlockCap =
        errors.length > 0 && errors.every((item) => /demasiados bloques/i.test(item.message))
      if (imported.workspace || onlyBlockCap) {
        revealDiagnostics(onlyBlockCap ? [] : imported.diagnostics)
        setNote(t("foreignCheckClean"))
      } else {
        revealDiagnostics(imported.diagnostics)
        setNote(t("notYetMatch"))
      }
      setOutput("")
    } catch (caught) {
      setError(messageOf(caught, t("challengeContinueError")))
    } finally {
      setBusy(false)
    }
  }

  async function stopRun() {
    if (!labRun?.id || busy) return
    setBusy(true)
    try {
      rememberRun(
        inInstalledApp()
          ? await localControlLab(labRun.id, "stop")
          : await api.controlLab(labRun.id, "stop"),
      )
      streamRef.current?.close()
      streamRef.current = null
    } catch (caught) {
      setError(messageOf(caught, t("labRunError")))
    } finally {
      setBusy(false)
      setPlaying(false)
      resumeFocusWatch()
    }
  }

  function rememberRun(result: LabRun) {
    seenEvents.current = result.event_cursor
    setLabRun(result)
    if (result.output) setOutput(result.output)
    if (result.diagnostics?.length) revealDiagnostics(result.diagnostics)
  }

  function openRunStream(id: string) {
    streamRef.current?.close()
    const sourceStream = openLabEvents(id)
    streamRef.current = sourceStream
    const apply = (event: Event) => {
      const message = event as MessageEvent
      const cursor = Number(message.lastEventId)
      if (!Number.isFinite(cursor) || cursor <= seenEvents.current) return
      const missed = cursor > seenEvents.current + 1
      seenEvents.current = cursor
      const data = JSON.parse(message.data) as {
        execution_id?: string
        status: string
        output?: string
        text?: string
        output_reset?: boolean
      }
      setLabRun((current) =>
        current && current.id === (data.execution_id ?? id)
          ? {
              ...current,
              status: data.status === "running" ? current.status : data.status,
              output:
                data.output_reset
                  ? data.output ?? data.text ?? ""
                  : `${current.output}${data.output ?? data.text ?? ""}`,
            }
          : current,
      )
      setOutput((current) =>
        data.output_reset ? data.output ?? data.text ?? "" : `${current}${data.output ?? data.text ?? ""}`,
      )
      if (missed) {
        void (inInstalledApp() ? localLabRun(id) : api.labRun(id)).then((result) => {
          seenEvents.current = Math.max(seenEvents.current, result.event_cursor ?? cursor)
          rememberRun(result)
        })
      }
      if (["completed", "error", "cancelled", "timeout"].includes(data.status)) {
        if (streamRef.current === sourceStream) streamRef.current = null
        sourceStream.close()
        resumeFocusWatch()
      } else if (data.status === "waiting_input") {
        holdFocusWatchWhileRun()
      }
    }
    for (const name of ["paused", "output", "input_requested", "finished", "error", "cancelled"]) {
      sourceStream.addEventListener(name, apply)
    }
  }

  async function executeCode() {
    if (oopCode && buildMode === "codigo") {
      await executeOopCode()
      return
    }
    if (busy || playing || !canExecuteToday(account)) return
    flushSave()
    suspendFocusWatch()
    if (watched) enterFullscreen()
    setBusy(true)
    setPlaying(true)
    setError("")
    setCases(null)
    setNote("")
    let keepHold = false
    try {
      const source = buildMode === "bloques" ? undefined : buildMode === "codigo" ? code : diagramSource
      const canvas = buildMode === "bloques" ? await canvasWorkspace() : {}
      if (buildMode === "bloques" && !canvas) {
        setNote(t("notYetMatch"))
        return
      }
      const result = inInstalledApp()
        ? await (async () => {
            const quota = await api.consumeExecution()
            onAccount(withRunUsage(account, quota.used))
            return localStartLab(canvas ?? {}, languageProfile(), source)
          })()
        : await api.startLab(canvas ?? {}, source)
      if (!inInstalledApp()) onAccount(bumpRunUsage(account))
      rememberRun(result)
      if (result.status === "paused" && result.id) {
        await openRunStream(result.id)
        rememberRun(
          inInstalledApp()
            ? await localControlLab(result.id, "continue")
            : await api.controlLab(result.id, "continue"),
        )
        keepHold = true
      } else if (result.id) {
        openRunStream(result.id)
        keepHold = ["running", "paused", "waiting_input", "starting"].includes(result.status)
      } else {
        keepHold = result.status === "waiting_input"
      }
    } catch (caught) {
      setError(messageOf(caught, t("labRunError")))
    } finally {
      setBusy(false)
      setPlaying(false)
      if (keepHold || streamRef.current) holdFocusWatchWhileRun()
      else resumeFocusWatch()
    }
  }

  async function sendRunInput(event?: { preventDefault(): void; stopPropagation(): void }) {
    event?.preventDefault()
    event?.stopPropagation()
    if (!labRun?.id || busy) return
    suspendFocusWatch()
    setBusy(true)
    try {
      const result = inInstalledApp()
        ? await localInputLab(labRun.id, runInput)
        : await api.inputLab(labRun.id, runInput)
      rememberRun(result)
      setRunInput("")
      if (["completed", "error", "cancelled", "timeout"].includes(result.status)) resumeFocusWatch()
      else holdFocusWatchWhileRun()
    } catch (caught) {
      setError(messageOf(caught, t("labRunError")))
      resumeFocusWatch()
    } finally {
      setBusy(false)
    }
  }

  async function prove() {
    flushSave()
    if (buildMode === "bloques") {
      await run(() => api.checkAttempt(attempt.id, workspace ?? {}, buildMode))
      return
    }
    const source = buildMode === "codigo" ? code : diagramSource
    if (oopCode && buildMode === "codigo") {
      const spec = challenge.task.cases ?? []
      await run(async () => {
        const extra: { language: string; outputs?: string[] } = { language: lockedLanguage }
        if (inInstalledApp()) extra.outputs = await runLanguageCases(lockedLanguage, source, spec)
        return api.checkAttempt(attempt.id, {}, "codigo", source, extra)
      })
      return
    }
    await run(() => api.checkAttempt(attempt.id, {}, buildMode, source))
  }

  async function executeOopCode() {
    if (busy || code.trim() === "" || !canExecuteToday(account)) return
    flushSave()
    suspendFocusWatch()
    setBusy(true)
    if (watched) enterFullscreen()
    closeForeignSession()
    setError("")
    setNote("")
    setOutput("")
    clearDiagnostics()
    setLangInput("")
    try {
      if (inInstalledApp()) {
        const quota = await api.consumeExecution()
        onAccount(withRunUsage(account, quota.used))
      }
      const payload = await localForeignOpen(lockedLanguage, code)
      if (!inInstalledApp()) onAccount(bumpRunUsage(account))
      foreignSession.current = payload.session || ""
      setLangWaiting(payload.status === "waiting")
      setLangActive(Boolean(payload.session) || payload.status === "waiting")
      setOutput(`${payload.stdout}${payload.stderr}` || payload.message || t("noOutput"))
      if (payload.status === "error" || payload.status === "missing") {
        setError(payload.message || t("foreignFailed"))
        setLangActive(false)
        foreignSession.current = ""
      } else if (payload.status !== "waiting") {
        foreignSession.current = ""
        setLangActive(false)
      }
    } catch (caught) {
      setError(messageOf(caught, t("foreignFailed")))
      setLangActive(false)
    } finally {
      setBusy(false)
      if (foreignSession.current) holdFocusWatchWhileRun()
      else resumeFocusWatch()
    }
  }

  function closeForeignSession() {
    const current = foreignSession.current
    foreignSession.current = ""
    setLangWaiting(false)
    setLangActive(false)
    if (current) void localForeignClose(current)
  }

  function foreignReport(checked: ForeignCheck): string {
    const found = checked.diagnostics
    if (checked.status === "ok" && found.length === 0) {
      return SYNTAX_ONLY.has(langId) ? t("foreignCheckSyntaxClean") : t("foreignCheckClean")
    }
    if (found.length === 0) return `${checked.stderr}${checked.stdout}` || checked.message
    return t("foreignCheckFound", { count: found.length })
  }

  async function validateLanguageCode() {
    if (busy || langSource.trim() === "") return
    flushSave()
    suspendFocusWatch()
    closeForeignSession()
    setBusy(true)
    setLangChecking(true)
    setError("")
    setNote("")
    setOutput("")
    clearDiagnostics()
    setLangCases(null)
    try {
      const checked = await localForeignCheck(langId, langSource)
      revealDiagnostics(
        checked.diagnostics.map((item, index) => ({
          severity: item.severity,
          code: `foreign-${index}`,
          message: item.message,
          line: item.line ?? 0,
          column: item.column ?? 0,
          suggestion: null,
        })),
        checked.diagnostics,
      )
      setNote(foreignReport(checked))
      if (checked.stdout || checked.stderr) setOutput(`${checked.stdout}${checked.stderr}`)
    } catch (caught) {
      setError(messageOf(caught, t("foreignCheckFailed")))
    } finally {
      setBusy(false)
      setLangChecking(false)
      resumeFocusWatch()
    }
  }

  async function executeLanguageCode() {
    if (busy || langSource.trim() === "" || !canExecuteToday(account)) return
    flushSave()
    // Suspender ANTES de pantalla completa / javac: si no, el blur cuenta como salida.
    suspendFocusWatch()
    setBusy(true)
    if (watched) enterFullscreen()
    closeForeignSession()
    setError("")
    setNote("")
    setOutput("")
    clearDiagnostics()
    setLangCases(null)
    setLangInput("")
    try {
      if (inInstalledApp()) {
        const quota = await api.consumeExecution()
        onAccount(withRunUsage(account, quota.used))
      }
      const payload = await localForeignOpen(langId, langSource)
      if (!inInstalledApp()) onAccount(bumpRunUsage(account))
      foreignSession.current = payload.session || ""
      setLangWaiting(payload.status === "waiting")
      setLangActive(Boolean(payload.session) || payload.status === "waiting")
      setOutput(`${payload.stdout}${payload.stderr}` || payload.message || t("noOutput"))
      if (payload.status === "error" || payload.status === "missing") {
        setError(payload.message || t("foreignFailed"))
        setLangActive(false)
        foreignSession.current = ""
      } else if (payload.status !== "waiting") {
        foreignSession.current = ""
        setLangActive(false)
      }
    } catch (caught) {
      setError(messageOf(caught, t("foreignFailed")))
      setLangActive(false)
    } finally {
      setBusy(false)
      // Si el programa sigue pidiendo datos, NO reanudar: el Enviar no debe contar salida.
      if (foreignSession.current) holdFocusWatchWhileRun()
      else resumeFocusWatch()
    }
  }

  async function sendLanguageInput(event?: { preventDefault(): void; stopPropagation(): void }) {
    event?.preventDefault()
    event?.stopPropagation()
    const current = foreignSession.current
    if (!current || busy) return
    suspendFocusWatch()
    const text = langInput
    setLangInput("")
    setBusy(true)
    setError("")
    try {
      const payload = await localForeignInput(current, text)
      setLangWaiting(payload.status === "waiting")
      // El runtime devuelve toda la salida de la sesión (acumulada), no un trozo nuevo.
      const chunk = `${payload.stdout}${payload.stderr}`
      setOutput(chunk || payload.message || t("noOutput"))
      if (payload.status !== "waiting") {
        foreignSession.current = ""
        setLangActive(false)
        if (payload.status === "error" || payload.status === "missing") {
          setError(payload.message || t("foreignFailed"))
        }
      }
    } catch (caught) {
      foreignSession.current = ""
      setLangWaiting(false)
      setLangActive(false)
      setError(messageOf(caught, t("foreignFailed")))
    } finally {
      setBusy(false)
      if (foreignSession.current) holdFocusWatchWhileRun()
      else resumeFocusWatch()
    }
  }

  async function proveLanguage() {
    const spec = challenge.task.cases ?? []
    suspendFocusWatch()
    closeForeignSession()
    setBusy(true)
    setError("")
    try {
      const body: { language: string; source: string; outputs?: string[] } = {
        language: langId,
        source: langSource,
      }
      if (inInstalledApp()) body.outputs = await runLanguageCases(langId, langSource, spec)
      apply(await api.submitLanguage(attempt.id, body))
    } catch (caught) {
      setError(messageOf(caught, t("challengeContinueError")))
    } finally {
      setBusy(false)
      resumeFocusWatch()
    }
  }

  const timer =
    attempt.status === "open" && left != null ? (
      <p className={left <= 30 ? "timer timer-low" : "timer"} aria-live="polite">
        <span>{t("timeWord")}</span>
        {formatClock(left)}
      </p>
    ) : null

  const promptBody = (
    <div className="enunciado-body">
      <p className="enunciado-kicker">
        {t("promptKicker")} · {ACTIVITY[activity] ? t(ACTIVITY[activity]) : activity} · {challenge.concept}
      </p>
      <h2>{challenge.title}</h2>
      <PromptText text={challenge.prompt} />
    </div>
  )

  const stageList = (
    <nav className="challenge-stages" aria-label={t("stages")}>
      <p className="enunciado-kicker">{t("stages")}</p>
      <ol>
        {stages.map((stage) => {
          const index = stages.indexOf(stage)
          const currentIndex = stages.indexOf(current as StageName)
          const atFinish = current === "explicar" && currentIndex < 0
          const state =
            finished || atFinish || index < currentIndex
              ? "done"
              : index === currentIndex
                ? "current"
                : "ahead"
          return (
            <li key={stage} className={`challenge-stage challenge-stage-${state}`}>
              <span>{t(STAGE[stage])}</span>
            </li>
          )
        })}
      </ol>
      {!finished && !timedOut && attempt.score != null ? (
        <p className="note">{t("currentScore", { score: attempt.score })}</p>
      ) : null}
    </nav>
  )

  function mentorPanel(style?: CSSProperties) {
    return (
      <aside className="mentor" style={style}>
        <p className="enunciado-kicker">{t("help")}</p>
        <h2>{t("mentor")}</h2>
        <p>
          {attempt.hints_left} {attempt.hints_left === 1 ? t("hintOne") : t("hintMany")}
        </p>
        {attempt.hints.length === 0 ? <p>{t("noHelpYet")}</p> : null}
        <ol className="hint-list">
          {attempt.hints.map((hint, index) => (
            <li key={`${hint.level}-${index}`} className={hint.solution ? "hint-solution" : undefined}>
              {hint.body}
            </li>
          ))}
        </ol>
        <button
          type="button"
          disabled={busy || finished || timedOut || attempt.hints_left === 0}
          onClick={() => void run(() => api.revealHint(attempt.id))}
        >
          {attempt.hints_left === 0
            ? t("noHints")
            : attempt.hints_left === 1 && attempt.solution_next
              ? t("seeSolution")
              : t("askHint")}
        </button>
      </aside>
    )
  }

  const diagnosticsList =
    diagnostics.length > 0 && !finished && !timedOut ? (
      <ul className="lab-diagnostics">
        {diagnostics.map((item, index) => (
          <li key={`${item.code}-${item.line}-${index}`} className={item.severity === "error" ? "error" : "warning"}>
            <button type="button" onClick={() => jumpTo(item.line)}>
              {item.severity === "warning" ? t("warning") : t("errorWord")}
              {item.code.startsWith("foreign-") ? "" : ` ${item.code}`}
              <small>
                {item.line >= 1
                  ? item.column >= 1
                    ? t("lineColumn", { line: item.line, column: item.column, message: item.message })
                    : `${t("foreignCheckLine", { line: item.line })}. ${item.message}`
                  : item.message}
              </small>
              {item.suggestion ? <small>{item.suggestion}</small> : null}
            </button>
          </li>
        ))}
      </ul>
    ) : null

  const phoneTabs = (
    <div className="lab-phone-tabs" role="tablist" aria-label={t("challengeSections")}>
      {(
        [
          ["problema", t("problemTab")],
          ["construccion", t("construction")],
          ["ayuda", t("help")],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={phonePane === id}
          onClick={() => setPhonePane(id)}
        >
          {label}
        </button>
      ))}
    </div>
  )

  const history = session.history ?? []
  const studentBuild = attempt.draft ?? attempt.solution ?? null
  const languageStage = current === "lenguaje" && !finished && !timedOut
  const languagePseudo = languageStage && studentBuild != null
  const showGuide = narrow || panels.guide
  const showPrompt = narrow || panels.prompt
  const showPseudo = languagePseudo && (narrow || panels.pseudo)
  const showPromptPanel = showPrompt || showPseudo
  const building = showCanvas && !finished && !timedOut
  const showCases =
    (building || languageStage) && !finished && !timedOut && (narrow || panels.cases)
  const leftOpen = showGuide || showCases
  const rightOpen = showPromptPanel
  const hasResults =
    Boolean(cases) ||
    Boolean(note) ||
    diagnostics.length > 0 ||
    Boolean(error) ||
    Boolean(labRun) ||
    Boolean(output) ||
    langWaiting
  const runLimit = accessOf(account).limits.max_executions_per_day
  const runsLeft = runLimit == null ? null : Math.max(0, runLimit - (account.usage.executions_today ?? 0))
  const canStop =
    (Boolean(labRun?.id) &&
      ["running", "paused", "waiting_input", "starting"].includes(labRun?.status ?? "")) ||
    langActive ||
    langWaiting
  const clampGuideWidth = (value: number) =>
    clampIn(value, frameRef.current, 1200, 200, 300 + (rightOpen ? promptWidth : 0), "width")
  const clampPromptWidth = (value: number) =>
    clampIn(value, frameRef.current, 1200, 220, 300 + (panels.guide ? guideWidth : 0), "width")
  const clampGuideSplit = (value: number) => clampIn(value, leftRef.current, 640, 120, 110, "height")
  const clampResults = (value: number) => clampIn(value, centerRef.current, 640, 72, 260, "height")
  const columns = [
    leftOpen ? `minmax(0, ${guideWidth}px) 10px` : "",
    "minmax(0, 1fr)",
    rightOpen ? `10px minmax(0, ${promptWidth}px)` : "",
  ]
    .filter(Boolean)
    .join(" ")
  const toggles: [keyof ChallengePanels, string][] = [
    ["guide", t("stages")],
    ["prompt", t("promptKicker")],
  ]
  if (languagePseudo) toggles.push(["pseudo", t("pseudocode")])
  if (building || languageStage) toggles.push(["cases", t("casesWord")])

  const casesPanel =
    showCases ? (
      <aside className="build-cases" aria-label={t("testCases")}>
        {building ? (
          <>
            <h3>{t("howToAdvance")}</h3>
            {specCases.length > 0 ? (
              <ul className="build-spec">
                <li>{t("proveAll")}</li>
                <li>{t("outputExact")}</li>
                <li>{t("explainGate")}</li>
                {stages.includes("lenguaje") ? <li>{t("languageAfterCheck")}</li> : null}
                <li>{t("stayCheck")}</li>
              </ul>
            ) : (
              <ul className="build-spec">
                <li>{t("proveProgram")}</li>
                {stages.includes("lenguaje") ? <li>{t("noCaseThenLanguage")}</li> : null}
                <li>{t("explainAfterOpen")}</li>
              </ul>
            )}
          </>
        ) : null}
        {specCases.length > 0 ? (
          <>
            <h3>{t("casesWord")}</h3>
            <ul className="case-list">
              {specCases.map((item) => (
                <li key={item.name}>
                  <strong>{item.name}</strong>
                  {item.inputs.length > 0 ? (
                    <pre className="lab-output case-inputs">{item.inputs.join("\n")}</pre>
                  ) : (
                    <span>{t("noInputs")}</span>
                  )}
                  <pre className="lab-output">{item.expected_output}</pre>
                </li>
              ))}
            </ul>
          </>
        ) : languageStage ? (
          <p className="note">{t("languageNoteOpen")}</p>
        ) : null}
      </aside>
    ) : null

  return (
    <div className="lab-challenge challenge-layout build-layout" data-phone={phonePane}>
      <div className="challenge-leave build-toolbar">
        <div className="panel-toggles" role="group" aria-label={t("buildPanels")}>
          {toggles.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={panels[id]}
              title={t(panels[id] ? "hidePanel" : "showPanel", { name: label })}
              onClick={() => setPanels((open) => ({ ...open, [id]: !open[id] }))}
            >
              {label}
            </button>
          ))}
        </div>
        {timer}
        <button type="button" onClick={onDone}>
          {t("backToRoute")}
        </button>
      </div>
      {watched && attempt.focus ? <FocusNotice report={attempt.focus} fullscreen={fullscreen} /> : null}
      {phoneTabs}
      <div className="build-board challenge-board" ref={frameRef} style={{ gridTemplateColumns: columns }}>
        {leftOpen ? (
          <div className="build-left challenge-left" ref={leftRef}>
            {showGuide ? stageList : null}
            {showGuide ? (
              <div
                className="challenge-guide-mentor"
                style={showCases || history.length > 0 ? { height: guideSplit, flex: "0 0 auto" } : undefined}
              >
                {mentorPanel()}
              </div>
            ) : null}
            {showGuide && (showCases || history.length > 0) ? (
              <PanelSplitter
                row
                label={t("adjustMentorSplit")}
                value={guideSplit}
                min={120}
                max={clampGuideSplit(10_000)}
                onChange={(next) => setGuideSplit(clampGuideSplit(next))}
              />
            ) : null}
            {casesPanel}
            {history.length > 0 ? (
              <div className="build-attempts">
                <AttemptHistory records={history} />
              </div>
            ) : null}
          </div>
        ) : null}
        {leftOpen ? (
          <PanelSplitter
            before
            label={t("adjustHelp")}
            value={guideWidth}
            min={200}
            max={clampGuideWidth(10_000)}
            onChange={(next) => setGuideWidth(clampGuideWidth(next))}
          />
        ) : null}
        <section className="build-center challenge-center" ref={centerRef}>
          {building || languageStage ? (
            <div className={`build-work${languageStage ? " language-work" : ""}`}>
              {languageStage ? (
                <>
                  <div className="build-work-head">
                    <h2>{t("languageStage")}</h2>
                    <label className="language-pick">
                      <span className="visually-hidden">{t("foreignTitle")}</span>
                      <select
                        value={langId}
                        onChange={(event) => {
                          const next = event.target.value as ForeignLanguage
                          langDirtyRef.current = true
                          flushSave()
                          setLangDrafts((current) => ({ ...current, [langId]: langSource }))
                          setLangId(next)
                          setLangSource(langDrafts[next] ?? LANGUAGE_STARTERS[next])
                          setLangCases(null)
                          setGrade(null)
                          clearDiagnostics()
                          markLangDirty()
                        }}
                      >
                        {FOREIGN_LANGUAGES.map((item) => (
                          <option key={item} value={item}>
                            {LANGUAGE_LABELS[item]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="language-field language-field-fill">
                    <ForeignEditor
                      language={langId}
                      source={langSource}
                      onChange={(next) => {
                        setLangSource(next)
                        setLangDrafts((current) => ({ ...current, [langId]: next }))
                        markLangDirty()
                      }}
                      pasteBlocked={pasteBlocked}
                      label={t("languagePaste")}
                      marks={langMarks}
                      jump={jump}
                    />
                  </div>
                  {pasteBlocked ? <p className="note">{t("pasteBlockedNote")}</p> : null}
                  <div className="build-actions">
                    <button
                      type="button"
                      disabled={busy || langSource.trim() === ""}
                      title={t("foreignCheckTitle")}
                      onClick={() => void validateLanguageCode()}
                    >
                      {busy && langChecking ? t("foreignChecking") : t("validate")}
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || langSource.trim() === "" || !canExecuteToday(account)}
                      title={!canExecuteToday(account) ? t("executionsGone") : undefined}
                      onClick={() => void executeLanguageCode()}
                    >
                      {busy && !langChecking && !langWaiting ? t("foreignRunning") : t("run")}
                    </button>
                    <button
                      type="button"
                      disabled={!langActive && !langWaiting}
                      title={t("stopTitle")}
                      onClick={() => {
                        closeForeignSession()
                        setBusy(false)
                        resumeFocusWatch()
                      }}
                    >
                      {t("stop")}
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || langSource.trim() === ""}
                      onClick={() => void proveLanguage()}
                    >
                      {t("prove")}
                    </button>
                    <span className="build-save-state" aria-live="polite">
                      {autoState === "saving"
                        ? t("saving")
                        : autoState === "saved"
                          ? t("saved")
                          : autoState === "dirty"
                            ? t("programUnsaved")
                            : null}
                    </span>
                  </div>
                  {note ? (
                    <p className={langCases?.some((item) => !item.passed) ? "error" : "note"}>{note}</p>
                  ) : null}
                  {output ? <pre className="lab-output">{output}</pre> : null}
                  {langWaiting ? (
                    <div className="lab-input">
                      <label>
                        {t("yourAnswer")}
                        <input
                          value={langInput}
                          onChange={(event) => setLangInput(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter") return
                            event.preventDefault()
                            event.stopPropagation()
                            void sendLanguageInput(event)
                          }}
                          autoComplete="off"
                          placeholder={t("emptyLineHint")}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        title={t("emptyLineHint")}
                        onClick={(event) => void sendLanguageInput(event)}
                      >
                        {t("send")}
                      </button>
                      <p className="note">{t("emptyLineHint")}</p>
                    </div>
                  ) : null}
                  {grade != null ? (
                    <p className={specCases.length === 0 || grade === 100 ? "note" : "error"}>
                      {specCases.length === 0
                        ? t("languageDelivered")
                        : grade === 100
                          ? t("languageGrade", { percent: grade })
                          : t("languageGradePartial", {
                              percent: grade,
                              done: langCases?.filter((item) => item.passed).length ?? 0,
                              total: langCases?.length ?? specCases.length,
                            })}
                    </p>
                  ) : null}
                  {langCases && langCases.length > 0 ? (
                    <CaseResults
                      rows={langCases}
                      passedLabel={t("passed")}
                      failedLabel={t("mismatch")}
                      expectedLabel={t("expectedOutput")}
                      yoursLabel={t("yourOutput")}
                    />
                  ) : null}
                  {diagnosticsList}
                  {error ? <p className="error">{error}</p> : null}
                </>
              ) : (
              <>
              <div className="build-work-head">
                <h2>{current === "construir" ? t("build") : t("check")}</h2>
                {tools.length > 1 ? (
                  <div className="practice-actions" role="tablist" aria-label={t("tools")}>
                    {tools.map((tool) => (
                      <button
                        key={tool}
                        type="button"
                        className={buildMode === tool ? "primary" : ""}
                        aria-pressed={buildMode === tool}
                        onClick={() => setMode(tool)}
                      >
                        {tool === "diagrama" && challenge.task.diagram === "class"
                          ? t("classDiagram")
                          : tool === "diagrama" && (subject === "objetos" || challenge.task.diagram === "usecase")
                            ? t("usecaseDiagram")
                            : TOOL_LABEL[tool]
                              ? t(TOOL_LABEL[tool])
                              : tool}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              {tools.includes("codigo") ? (
                <div className="stage-canvas is-build" hidden={buildMode !== "codigo"}>
                  {oopCode ? (
                    <>
                      {languageLocked ? (
                        <p className="note">{LANGUAGE_LABELS[lockedLanguage]}</p>
                      ) : (
                        <label className="language-pick">
                          <span className="visually-hidden">{t("foreignTitle")}</span>
                          <select
                            value={lockedLanguage}
                            onChange={(event) => {
                              const next = event.target.value as ForeignLanguage
                              flushSave()
                              setLangDrafts((current) => ({ ...current, [lockedLanguage]: code }))
                              setLangId(next)
                              setCode(langDrafts[next] ?? LANGUAGE_STARTERS[next])
                              setCases(null)
                              clearDiagnostics()
                              markDirty()
                            }}
                          >
                            {FOREIGN_LANGUAGES.map((item) => (
                              <option key={item} value={item}>
                                {LANGUAGE_LABELS[item]}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <ForeignEditor
                        language={lockedLanguage}
                        source={code}
                        onChange={(next) => {
                          setCode(next)
                          markDirty()
                        }}
                        pasteBlocked={pasteBlocked}
                        label={t("languagePaste")}
                        marks={langMarks}
                        jump={jump}
                      />
                    </>
                  ) : (
                    <CodeEditor
                      source={code}
                      keywords={keywords}
                      stdlib={stdlib}
                      indentSize={4}
                      theme={prefs.theme}
                      jump={jump}
                      breakpoints={[]}
                      currentLine={errorLine}
                      marks={diagnostics}
                      onToggleBreakpoint={() => undefined}
                      onChange={(next) => {
                        setCode(next)
                        markDirty()
                      }}
                      onCursor={() => undefined}
                      pasteBlocked={pasteBlocked}
                      semicolons={prefs.require_semicolons}
                    />
                  )}
                  {pasteBlocked ? <p className="note">{t("pasteBlockedNote")}</p> : null}
                </div>
              ) : null}
              {tools.includes("diagrama") ? (
                <div className="stage-canvas is-build" hidden={buildMode !== "diagrama"}>
                  {challenge.task.diagram === "class" ? (
                    <ClassStudio
                      source={diagramSource}
                      onSource={(next) => {
                        setDiagramSource(next)
                        markDirty()
                      }}
                    />
                  ) : subject === "objetos" || challenge.task.diagram === "usecase" ? (
                    <UseCaseStudio
                      source={diagramSource}
                      onSource={(next) => {
                        setDiagramSource(next)
                        markDirty()
                      }}
                    />
                  ) : (
                    <Composer
                      embedded
                      isolated
                      active={buildMode === "diagrama"}
                      incoming={diagramIncoming}
                      allowedBlocks={challenge.allowed_blocks}
                      pasteBlocked={pasteBlocked}
                      onBack={() => undefined}
                      onOpenInEditor={() => undefined}
                      onSource={(next) => {
                        setDiagramSource(next)
                        markDirty()
                      }}
                    />
                  )}
                  {pasteBlocked ? <p className="note">{t("pasteBlockedNote")}</p> : null}
                </div>
              ) : null}
              {tools.includes("bloques") ? (
                <div className="stage-canvas is-build" hidden={buildMode !== "bloques"}>
                  <BlockWorkspace
                    onCount={() => undefined}
                    onState={(next) => {
                      setWorkspace(next)
                      markDirty()
                    }}
                    allowed={challenge.allowed_blocks}
                    restore={blockRestore}
                  />
                </div>
              ) : null}
              <div className="build-actions">
                <button
                  type="button"
                  disabled={
                    busy ||
                    playing ||
                    (buildMode === "bloques" && !workspace) ||
                    (buildMode === "codigo" && code.trim() === "") ||
                    (buildMode === "diagrama" && diagramSource.trim() === "")
                  }
                  onClick={() => void validateCode()}
                >
                  {t("validate")}
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={
                    busy ||
                    playing ||
                    !canExecuteToday(account) ||
                    (buildMode === "bloques" && !workspace) ||
                    (buildMode === "codigo" && code.trim() === "") ||
                    (buildMode === "diagrama" && diagramSource.trim() === "")
                  }
                  onClick={() => void executeCode()}
                >
                  {t("run")}
                </button>
                <button
                  type="button"
                  disabled={!canStop || busy}
                  onClick={() => {
                    if (oopCode && (langActive || langWaiting)) {
                      closeForeignSession()
                      setBusy(false)
                      resumeFocusWatch()
                      return
                    }
                    void stopRun()
                  }}
                >
                  {t("stop")}
                </button>
                <button
                  type="button"
                  className="primary build-prove"
                  disabled={
                    busy ||
                    (buildMode === "bloques" && !workspace) ||
                    (buildMode === "codigo" && code.trim() === "") ||
                    (buildMode === "diagrama" && diagramSource.trim() === "")
                  }
                  onClick={() => void prove()}
                >
                  {t("prove")}
                </button>
                <span className="build-save-state" aria-live="polite">
                  {autoState === "saving"
                    ? t("saving")
                    : autoState === "saved"
                      ? t("saved")
                      : autoState === "dirty"
                        ? t("programUnsaved")
                        : null}
                </span>
                {runsLeft != null ? (
                  <span className="build-runs-left">
                    {runsLeft === 1 ? t("executionsLeftOne") : t("executionsLeft", { count: runsLeft })}
                  </span>
                ) : null}
              </div>
              {hasResults ? (
                <PanelSplitter
                  row
                  before={false}
                  label={t("adjustEditor")}
                  value={resultsHeight}
                  min={72}
                  max={clampResults(10_000)}
                  onChange={(next) => setResultsHeight(clampResults(next))}
                />
              ) : null}
              {hasResults ? (
                <div className="build-results" style={{ height: resultsHeight }}>
                  {note ? (
                    <p className={cases?.some((item) => !item.passed) ? "error" : "note"}>{note}</p>
                  ) : null}
                  {cases ? (
                    <CaseResults rows={cases} passedLabel={t("passed")} failedLabel={t("mismatch")} />
                  ) : null}
                  {oopCode && langWaiting ? (
                    <div className="lab-input">
                      <label>
                        {t("yourAnswer")}
                        <input
                          value={langInput}
                          onChange={(event) => setLangInput(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter") return
                            event.preventDefault()
                            event.stopPropagation()
                            void sendLanguageInput(event)
                          }}
                          autoComplete="off"
                          placeholder={t("emptyLineHint")}
                        />
                      </label>
                      <button type="button" disabled={busy} onClick={(event) => void sendLanguageInput(event)}>
                        {t("send")}
                      </button>
                    </div>
                  ) : null}
                  {labRun || output ? (
                    <div className="build-console">
                      <pre className="lab-output">{output || labRun?.output || t("noOutput")}</pre>
                      {labRun?.status === "waiting_input" && labRun.pending_input ? (
                        <div className="lab-input">
                          <label>
                            {t("readNamed", {
                              name: labRun.pending_input.name,
                              type: labRun.pending_input.type,
                            })}
                            <input
                              value={runInput}
                              onChange={(event) => setRunInput(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter") return
                                event.preventDefault()
                                event.stopPropagation()
                                void sendRunInput(event)
                              }}
                              autoComplete="off"
                            />
                          </label>
                          <button type="button" disabled={busy} onClick={() => void sendRunInput()}>
                            {t("send")}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {diagnosticsList}
                  {error ? <p className="error">{error}</p> : null}
                </div>
              ) : null}
              </>
              )}
            </div>
          ) : (
            <div className="stage-panel challenge-stage-panel">

            {timedOut ? (
              <div className="result-layout">
                <article className="result-card">
                  <p className="enunciado-kicker">{t(attempt.focus?.auto_submitted ? "resultWord" : "timeWord")}</p>
                  <h2>
                    {attempt.focus?.auto_submitted
                      ? t("focusAutoSubmitted", { count: attempt.focus.exits })
                      : t("timeUp")}
                  </h2>
                  {attempt.elapsed_seconds != null ? (
                    <p>{t("usedTime", { time: formatClock(attempt.elapsed_seconds) })}</p>
                  ) : null}
                  {attempt.finished_at ? <p>{formatWhen(attempt.finished_at, locale)}</p> : null}
                  {attempt.score != null ? <p className="result-score">{attempt.score}</p> : null}
                  {attempt.summary ? <p>{attempt.summary}</p> : null}
                  <p>{t("savedAgain")}</p>
                  <button type="button" className="primary" onClick={onDone}>
                    {t("backToRoute")}
                  </button>
                </article>
                {attempt.solution ? (
                  <SolutionCard
                    solution={attempt.solution}
                    title={challenge.title}
                    keywords={[...keywords, ...stdlib]}
                  />
                ) : null}
              </div>
            ) : null}
            {finished ? (
              <div className="result-layout">
                <article className="result-card">
                  <p className="enunciado-kicker">{t("resultWord")}</p>
                  <h2>{t("challengeDone")}</h2>
                  {attempt.score != null ? <p className="result-score">{attempt.score}</p> : null}
                  {session.points != null && session.rank != null ? (
                    <p>
                      {t("scoreLine", { points: session.challenge.points, total: session.points, rank: session.rank })}
                    </p>
                  ) : null}
                  {attempt.elapsed_seconds != null ? (
                    <p>{t("answeredIn", { time: formatClock(attempt.elapsed_seconds) })}</p>
                  ) : null}
                  {attempt.finished_at ? <p>{formatWhen(attempt.finished_at, locale)}</p> : null}
                  <p>{attempt.summary || t("alreadyClosed")}</p>
                  {attempt.prediction ? <p>{t("answerIs", { answer: attempt.prediction.answer })}</p> : null}
                  {attempt.reflection ? <blockquote>{attempt.reflection}</blockquote> : null}
                  <button type="button" className="primary" onClick={onDone}>
                    {t("backToRoute")}
                  </button>
                </article>
                {attempt.solution ? (
                  <SolutionCard
                    solution={attempt.solution}
                    title={challenge.title}
                    keywords={[...keywords, ...stdlib]}
                  />
                ) : null}
              </div>
            ) : null}
            {!finished && !timedOut && current === "comprender" ? (
              <>
                <h2>{t("understand")}</h2>
                <p>{t("understandNote")}</p>
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void run(() => api.saveStage(attempt.id, "comprender", { ack: true }))}
                >
                  {t("gotIt")}
                </button>
              </>
            ) : null}
            {!finished && !timedOut && current === "razonar" ? (
              <form className="stage-form" onSubmit={submitReason}>
                <h2>{t("reason")}</h2>
                {challenge.task.question ? <p>{challenge.task.question}</p> : null}
                {activity === "classify"
                  ? items.map((item) => (
                      <label key={item.id}>
                        {item.text}
                        <select
                          value={choices[item.id] ?? ""}
                          onChange={(event) =>
                            setChoices((currentChoices) => ({ ...currentChoices, [item.id]: event.target.value }))
                          }
                        >
                          <option value="">{t("choose")}</option>
                          {(challenge.task.categories ?? []).map((category) => (
                            <option key={category} value={category}>
                              {category}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))
                  : null}
                {activity === "order" ? (
                  <ol className="order-list">
                    {order.map((id, index) => (
                      <li key={id} className="order-row">
                        <span>{itemText.get(id) ?? id}</span>
                        <button type="button" onClick={() => move(index, -1)} disabled={index === 0}>
                          {t("moveUp")}
                        </button>
                        <button type="button" onClick={() => move(index, 1)} disabled={index === order.length - 1}>
                          {t("moveDown")}
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {activity === "build" || activity === "predict" ? (
                  <label>
                    {t("yourAnswer")}
                    <input value={text} onChange={(event) => setText(event.target.value)} autoComplete="off" />
                  </label>
                ) : null}
                {activity === "predict" && challenge.task.source ? (
                  <pre className="lab-code">{spellText(locale, challenge.task.source)}</pre>
                ) : null}
                {note ? <p>{note}</p> : null}
                <button
                  type="submit"
                  className="primary"
                  disabled={busy || (activity === "classify" && items.some((item) => !choices[item.id]))}
                >
                  {activity === "build" || activity === "predict" ? t("reply") : t("check")}
                </button>
              </form>
            ) : null}
            {!finished && !timedOut && activity === "predict" && current === "comprobar" ? (
              <>
                <h2>{t("check")}</h2>
                <p>{t("predicted", { answer: attempt.prediction?.answer ?? "" })}</p>
                {challenge.task.source ? <pre className="lab-code">{spellText(locale, challenge.task.source)}</pre> : null}
                <button type="button" className="primary" disabled={busy} onClick={() => void run(() => api.runAttempt(attempt.id))}>
                  {t("run")}
                </button>
              </>
            ) : null}
            {!finished && !timedOut && current === "explicar" ? (
              <form
                className="stage-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  void run(() => api.closeAttempt(attempt.id, reflection))
                }}
              >
                <h2>{explainRequired ? t("explain") : t("finish")}</h2>
                {output && !(cases && cases.length > 0) ? <pre className="lab-output">{output}</pre> : null}
                {cases && cases.length > 0 ? (
                  <>
                    <p className={cases.every((item) => item.passed) ? "note" : "error"}>
                      {cases.every((item) => item.passed)
                        ? t("casesAllMatch")
                        : t("casesNeedAll", {
                            done: cases.filter((item) => item.passed).length,
                            total: cases.length,
                          })}
                    </p>
                    <CaseResults rows={cases} passedLabel={t("passed")} failedLabel={t("mismatch")} />
                  </>
                ) : null}
                {explainRequired ? (
                  <label>
                    {t("whatHappened")}
                    <textarea value={reflection} onChange={(event) => setReflection(event.target.value)} rows={4} />
                  </label>
                ) : null}
                <button
                  type="submit"
                  className="primary"
                  disabled={busy || (explainRequired && reflection.trim().length < 12)}
                >
                  {t("finish")}
                </button>
              </form>
            ) : null}
            {diagnosticsList}
            {error ? <p className="error">{error}</p> : null}
            </div>
          )}
        </section>
        {rightOpen ? (
          <PanelSplitter
            label={t("adjustBrief")}
            value={promptWidth}
            min={220}
            max={clampPromptWidth(10_000)}
            onChange={(next) => setPromptWidth(clampPromptWidth(next))}
          />
        ) : null}
        {rightOpen ? (
          <aside className="build-right challenge-right enunciado" ref={rightRef}>
            {languageStage ? (
              <section className="enunciado build-brief challenge-prompt challenge-pseudo">
                {showPrompt ? promptBody : null}
                {showPseudo && studentBuild ? (
                  <div
                    className={`enunciado-body challenge-pseudo-source${showPrompt ? "" : " challenge-pseudo-alone"}`}
                    style={{ ["--pseudo-font" as string]: `${pseudoFont}rem` }}
                  >
                    <div className="challenge-pseudo-head">
                      <p className="enunciado-kicker">{t("pseudocode")}</p>
                      <div className="pseudo-font-controls" role="group" aria-label={t("pseudoFontSize")}>
                        <button
                          type="button"
                          disabled={pseudoFont <= PSEUDO_FONT_STEPS[0]}
                          title={t("pseudoFontSmaller")}
                          onClick={() =>
                            setPseudoFont((current) => {
                              const index = PSEUDO_FONT_STEPS.indexOf(
                                current as (typeof PSEUDO_FONT_STEPS)[number],
                              )
                              return PSEUDO_FONT_STEPS[Math.max(0, index - 1)] ?? current
                            })
                          }
                        >
                          A−
                        </button>
                        <button
                          type="button"
                          disabled={pseudoFont >= PSEUDO_FONT_STEPS[PSEUDO_FONT_STEPS.length - 1]}
                          title={t("pseudoFontLarger")}
                          onClick={() =>
                            setPseudoFont((current) => {
                              const index = PSEUDO_FONT_STEPS.indexOf(
                                current as (typeof PSEUDO_FONT_STEPS)[number],
                              )
                              return PSEUDO_FONT_STEPS[Math.min(PSEUDO_FONT_STEPS.length - 1, index + 1)] ?? current
                            })
                          }
                        >
                          A+
                        </button>
                      </div>
                    </div>
                    <p className="note">{t("languageTranscribeNote")}</p>
                    <SolutionCard
                      solution={studentBuild}
                      title={challenge.title}
                      preferSource
                      keywords={[...keywords, ...stdlib]}
                    />
                  </div>
                ) : null}
                {timer}
              </section>
            ) : (
              <section className="enunciado build-brief challenge-prompt">
                {promptBody}
                {timer}
              </section>
            )}
          </aside>
        ) : null}
      </div>
    </div>
  )
}


function PanelSplitter({
  label,
  row = false,
  before = row,
  value,
  min,
  max,
  onChange,
}: {
  label: string
  row?: boolean
  /** El panel que cambia de tamaño está antes del separador: arriba o a la izquierda. */
  before?: boolean
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  function drag(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault()
    const handle = event.currentTarget
    try {
      handle.setPointerCapture(event.pointerId)
    } catch {
      /* the pointer still moves while the button stays under it */
    }
    const page = document.body
    const cursor = page.style.cursor
    const select = page.style.userSelect
    page.style.cursor = row ? "row-resize" : "col-resize"
    page.style.userSelect = "none"
    const origin = row ? event.clientY : event.clientX
    const start = value
    const sign = before ? 1 : -1
    const move = (ev: PointerEvent) => {
      const point = row ? ev.clientY : ev.clientX
      onChange(start + sign * (point - origin))
    }
    const stop = () => {
      page.style.cursor = cursor
      page.style.userSelect = select
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("pointerup", stop)
      handle.removeEventListener("pointercancel", stop)
    }
    handle.addEventListener("pointermove", move)
    handle.addEventListener("pointerup", stop)
    handle.addEventListener("pointercancel", stop)
  }

  function nudge(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const step = event.shiftKey ? 48 : 16
    const forward = row ? event.key === "ArrowDown" : event.key === "ArrowRight"
    const back = row ? event.key === "ArrowUp" : event.key === "ArrowLeft"
    const grow = before ? forward : back
    const shrink = before ? back : forward
    if (!grow && !shrink) return
    event.preventDefault()
    onChange(value + (grow ? step : -step))
  }

  return (
    <button
      type="button"
      className={row ? "splitter splitter-row" : "splitter"}
      role="separator"
      aria-orientation={row ? "horizontal" : "vertical"}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onPointerDown={drag}
      onKeyDown={nudge}
    />
  )
}
