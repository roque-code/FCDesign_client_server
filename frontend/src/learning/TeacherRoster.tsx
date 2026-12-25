import { useEffect, useMemo, useState } from "react"

import {
  ApiError,
  api,
  type LabFocusReopen,
  type LabMemberProgress,
  type LabMemberWork,
  type LabRosterCommunity,
  type LabRosterRoute,
  type LabRosterStudent,
} from "../api"
import { allKeywordDisplays, spellText } from "../dialect"
import { FocusSummary } from "../focus/FocusWatch"
import { LANGUAGE_LABELS, type ForeignLanguage } from "../foreign/keywords"
import { translatedMessage, useLocale, useT, type MessageKey } from "../i18n"
import { saveDownload } from "../saveFile"
import { keywordSet } from "../words"
import { HighlightedCode } from "./HighlightedCode"
import { PromptText } from "./PromptText"
import { SolutionCard } from "./SolutionCard"
import { TeacherBoard } from "./TeacherBoard"
import { formatClock, formatWhen } from "./trace"

const STATE: Record<string, MessageKey> = {
  completed: "stateCompleted",
  available: "stateAvailable",
  locked: "stateLocked",
  scheduled: "stateScheduled",
  closed: "stateClosed",
}

const ACTIVITY: Record<string, MessageKey> = {
  classify: "classify",
  order: "order",
  build: "build",
  predict: "predict",
}

const STAGE: Record<string, MessageKey> = {
  comprender: "understand",
  razonar: "reason",
  construir: "build",
  comprobar: "check",
  lenguaje: "languageStage",
  explicar: "explain",
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? translatedMessage(error.message) : fallback
}

function percent(completed: number, total: number): number {
  if (total <= 0) return 0
  return Math.min(100, Math.round((completed / total) * 100))
}

function routesOf(routes: LabRosterRoute[], community: string): LabRosterRoute[] {
  return routes
    .map((route) => ({
      ...route,
      students: route.students
        .filter((student) => student.communities.includes(community))
        .map((student) => ({ ...student, communities: [community] })),
    }))
    .filter((route) => route.students.length > 0)
}

function TimeAdjustControls({
  title,
  secondsLeft,
  busy,
  onAdjust,
  compact = false,
}: {
  title: string
  secondsLeft: number | null
  busy: boolean
  onAdjust: (minutes: number) => void
  compact?: boolean
}) {
  const t = useT()
  return (
    <div className={compact ? "roster-time is-compact" : "roster-time"} role="group" aria-label={t("adjustTime")}>
      {secondsLeft != null ? <span className="roster-time-left">{t("adjustTimeLeft", { time: formatClock(secondsLeft) })}</span> : null}
      <button
        type="button"
        className="roster-time-btn"
        title={t("adjustTimeRemoveTitle", { count: 5, title })}
        onClick={() => onAdjust(-5)}
        disabled={busy}
      >
        {t("adjustTimeRemove", { count: 5 })}
      </button>
      <button
        type="button"
        className="roster-time-btn"
        title={t("adjustTimeAddTitle", { count: 5, title })}
        onClick={() => onAdjust(5)}
        disabled={busy}
      >
        {t("adjustTimeAdd", { count: 5 })}
      </button>
    </div>
  )
}

function StudentWork({
  work,
  points,
  rank,
  busy,
  onReopen,
  onAdjustTime,
}: {
  work: LabMemberWork
  points: number
  rank: number
  busy: boolean
  onReopen: () => void
  onAdjustTime: (minutes: number) => void
}) {
  const t = useT()
  const locale = useLocale()
  const { challenge, attempt } = work
  const finished = attempt?.status === "completed"
  const timedOut = attempt?.status === "abandoned"
  const canReopen = attempt?.can_reopen_focus === true
  const canAdjust = attempt?.can_adjust_time === true
  const secondsLeft = work.seconds_left ?? attempt?.seconds_left ?? null
  const readSource = challenge.activity_type === "predict" ? challenge.task.source ?? "" : ""
  const reserved = useMemo(() => keywordSet(allKeywordDisplays()), [])
  return (
    <div className="review-sheet">
      <article className="enunciado">
        <div className="enunciado-body">
          <p className="enunciado-kicker">
            {t("promptKicker")} · {ACTIVITY[challenge.activity_type] ? t(ACTIVITY[challenge.activity_type]) : challenge.activity_type} · {challenge.concept}
          </p>
          <h2>{challenge.title}</h2>
          <PromptText text={challenge.prompt} />
        </div>
      </article>
      {finished && attempt ? (
        <div className="result-layout">
          <article className="result-card">
            <p className="enunciado-kicker">{t("resultWord")}</p>
            <h2>{t("challengeDone")}</h2>
            {attempt.score != null ? <p className="result-score">{attempt.score}</p> : null}
            <p>
              {t("teacherScore", { points: challenge.points, total: points, rank })}
            </p>
            {attempt.elapsed_seconds != null ? <p>{t("answeredIn", { time: formatClock(attempt.elapsed_seconds) })}</p> : null}
            {attempt.finished_at ? <p>{formatWhen(attempt.finished_at, locale)}</p> : null}
            <FocusSummary report={attempt.focus} />
            <p>{attempt.summary || t("alreadyClosed")}</p>
            {attempt.prediction ? <p>{t("answerIs", { answer: attempt.prediction.answer })}</p> : null}
            {attempt.reflection ? <blockquote>{attempt.reflection}</blockquote> : null}
          </article>
          {attempt.solution ? <SolutionCard solution={attempt.solution} title={challenge.title} kicker="studentBuild" /> : null}
        </div>
      ) : null}
      {!finished && attempt ? (
        <div className="result-layout">
          <article className="result-card">
            <p className="enunciado-kicker">{timedOut && !attempt.focus?.auto_submitted ? t("timeWord") : t("resultWord")}</p>
            <h2>
              {attempt.focus?.auto_submitted
                ? t("focusAutoTitle")
                : timedOut
                  ? t("timeUp")
                  : t("attemptOpen")}
            </h2>
            <FocusSummary report={attempt.focus} />
            {attempt.score != null ? <p className="result-score">{attempt.score}</p> : null}
            {attempt.next_stage && attempt.next_stage !== "cerrado" && STAGE[attempt.next_stage] ? (
              <p>{t("reachedStage", { stage: t(STAGE[attempt.next_stage]) })}</p>
            ) : null}
            {attempt.summary ? <p>{attempt.summary}</p> : null}
            {timedOut && attempt.elapsed_seconds != null ? <p>{t("usedTime", { time: formatClock(attempt.elapsed_seconds) })}</p> : null}
            {timedOut && attempt.finished_at ? <p>{formatWhen(attempt.finished_at, locale)}</p> : null}
            {canReopen || canAdjust ? (
              <div className="roster-actions">
                {canReopen ? (
                  <button type="button" title={t("reopenFocusTitle")} onClick={onReopen} disabled={busy}>
                    {t("reopenFocus")}
                  </button>
                ) : null}
                {canAdjust ? (
                  <TimeAdjustControls
                    title={challenge.title}
                    secondsLeft={secondsLeft}
                    busy={busy}
                    onAdjust={onAdjustTime}
                  />
                ) : null}
              </div>
            ) : null}
          </article>
          {attempt.solution ? (
            <SolutionCard solution={attempt.solution} title={challenge.title} kicker="studentBuild" />
          ) : attempt.language || attempt.source ? null : timedOut ? (
            <article className="answer-card">
              <p className="enunciado-kicker">{t("studentBuild")}</p>
              <p className="note">{t("noDraftCode")}</p>
            </article>
          ) : null}
        </div>
      ) : null}
      {attempt && attempt.answer.length > 0 ? (
        <section className="review-block">
          <h2>{t("reply")}</h2>
          {challenge.task.question ? <p>{challenge.task.question}</p> : null}
          <ul className="review-answers">
            {attempt.answer.map((item) => (
              <li key={`${item.label}-${item.value}`}>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {readSource ? (
        <section className="review-block">
          <h2>{t("codeOfChallenge")}</h2>
          <HighlightedCode source={spellText(locale, readSource)} reserved={reserved} />
        </section>
      ) : null}
      {attempt?.language && !attempt.solution?.language ? (
        <section className="review-block">
          <h2>{LANGUAGE_LABELS[attempt.language.language as ForeignLanguage] ?? attempt.language.language}</h2>
          {attempt.language.draft ? (
            <p className="note">{t("languageDraftSaved")}</p>
          ) : (
            <p>{t("languageGrade", { percent: attempt.language.percent })}</p>
          )}
          <HighlightedCode
            source={attempt.language.source}
            language={attempt.language.language as ForeignLanguage}
          />
        </section>
      ) : null}
      {attempt && attempt.source.trim() !== "" && !attempt.solution ? (
        <section className="review-block">
          <h2>{t("studentCode")}</h2>
          <HighlightedCode source={spellText(locale, attempt.source)} reserved={reserved} />
        </section>
      ) : null}
      {attempt && attempt.cases.length > 0 ? (
        <section className="review-block">
          <h2>{t("casesWord")}</h2>
          <ul className="case-list">
            {attempt.cases.map((item) => (
              <li key={item.name}>
                {item.passed ? t("passed") : t("mismatch")} · {item.name}
                <pre className="lab-output">{item.output}</pre>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {attempt == null ? <p className="roster-empty">{t("noAttemptYet")}</p> : null}
      {attempt && !finished && !timedOut && attempt.answer.length === 0 && attempt.source === "" && !attempt.language && attempt.score == null ? (
        <p className="roster-empty">{t("noAnswerYet")}</p>
      ) : null}
    </div>
  )
}

function initialOf(name: string, locale: "es" | "en"): string {
  const letter = name.trim().charAt(0)
  return letter ? letter.toLocaleUpperCase(locale === "en" ? "en" : "es") : "?"
}

function progressFilename(name: string): string {
  const folded = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  const cleaned = folded.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)
  return `progreso-${cleaned || "ruta"}.csv`
}

export function TeacherRoster({ subject = "fundamentos" }: { subject?: "fundamentos" | "objetos" }) {
  const t = useT()
  const locale = useLocale()
  const [routes, setRoutes] = useState<LabRosterRoute[] | null>(null)
  const [communities, setCommunities] = useState<LabRosterCommunity[] | null>(null)
  const [communityId, setCommunityId] = useState<string | null>(null)
  const [opened, setOpened] = useState<{ routeId: string; detail: LabMemberProgress } | null>(null)
  const [review, setReview] = useState<LabMemberWork | null>(null)
  const [error, setError] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [expandedRoutes, setExpandedRoutes] = useState<Record<string, boolean>>({})

  async function refreshRoster() {
    const roster = await api.labRoster(subject)
    setRoutes(roster.routes)
    setCommunities(roster.communities)
  }

  useEffect(() => {
    let cancelled = false
    void api.labRoster(subject).then(
      (roster) => {
        if (cancelled) return
        setRoutes(roster.routes)
        setCommunities(roster.communities)
      },
      (caught: unknown) => {
        if (!cancelled) setError(messageOf(caught, t("rosterLoadError")))
      },
    )
    return () => {
      cancelled = true
    }
  }, [subject])

  async function downloadProgress(route: LabRosterRoute, community: string) {
    setBusy(true)
    setError("")
    setNote("")
    try {
      const csv = await api.labProgressCsv(route.id, locale, community)
      const body = csv.charCodeAt(0) === 0xfeff ? csv : `\ufeff${csv}`
      await saveDownload(progressFilename(route.name), new Blob([body], { type: "text/csv;charset=utf-8" }))
    } catch (caught) {
      setError(messageOf(caught, t("studentProgressError")))
    } finally {
      setBusy(false)
    }
  }

  async function openPerson(userId: number, routeId: string) {
    setBusy(true)
    setError("")
    setNote("")
    setReview(null)
    try {
      setOpened({ routeId, detail: await api.labMember(userId, subject) })
    } catch (caught) {
      setError(messageOf(caught, t("rosterLoadError")))
    } finally {
      setBusy(false)
    }
  }

  async function openWork(userId: number, challengeId: string) {
    setBusy(true)
    setError("")
    setNote("")
    try {
      setReview(await api.labMemberWork(userId, challengeId, opened?.routeId))
    } catch (caught) {
      setError(messageOf(caught, t("rosterLoadError")))
    } finally {
      setBusy(false)
    }
  }

  function reopenNote(result: LabMemberWork): string {
    if (result.seconds_left != null) {
      return t("reopenFocusDone", { time: formatClock(result.seconds_left) })
    }
    return t("reopenFocusDoneOpen")
  }

  async function reopenFocus(userId: number, challengeId: string, target?: LabFocusReopen) {
    setBusy(true)
    setError("")
    setNote("")
    try {
      const result = await api.labReopenFocus(userId, challengeId, opened?.routeId)
      await refreshRoster()
      if (opened) {
        setOpened({ routeId: opened.routeId, detail: await api.labMember(userId, subject) })
      }
      if (review?.challenge.id === challengeId) {
        setReview(result)
      }
      setNote(
        target
          ? `${target.challenge_title}: ${reopenNote(result)}`
          : reopenNote(result),
      )
    } catch (caught) {
      setError(messageOf(caught, t("reopenFocusError")))
    } finally {
      setBusy(false)
    }
  }

  async function reopenFromList(student: LabRosterStudent, routeId: string) {
    const target = student.focus_reopen
    if (!target) return
    setBusy(true)
    setError("")
    setNote("")
    try {
      const result = await api.labReopenFocus(student.id, target.challenge_id, routeId)
      await refreshRoster()
      setNote(`${student.display_name} · ${target.challenge_title}: ${reopenNote(result)}`)
    } catch (caught) {
      setError(messageOf(caught, t("reopenFocusError")))
    } finally {
      setBusy(false)
    }
  }

  function timeNote(result: LabMemberWork): string {
    if (result.seconds_left != null) {
      return t("adjustTimeDone", { time: formatClock(result.seconds_left) })
    }
    return t("adjustTimeDone", { time: formatClock(0) })
  }

  async function adjustTime(userId: number, challengeId: string, minutes: number, label?: string) {
    setBusy(true)
    setError("")
    setNote("")
    try {
      const result = await api.labAdjustTime(userId, challengeId, minutes, opened?.routeId)
      await refreshRoster()
      if (opened) {
        setOpened({ routeId: opened.routeId, detail: await api.labMember(userId, subject) })
      }
      if (review?.challenge.id === challengeId) {
        setReview(result)
      }
      setNote(label ? `${label}: ${timeNote(result)}` : timeNote(result))
    } catch (caught) {
      setError(messageOf(caught, t("adjustTimeError")))
    } finally {
      setBusy(false)
    }
  }

  async function adjustFromList(student: LabRosterStudent, routeId: string, minutes: number) {
    const target = student.time_adjust
    if (!target) return
    setBusy(true)
    setError("")
    setNote("")
    try {
      const result = await api.labAdjustTime(student.id, target.challenge_id, minutes, routeId)
      await refreshRoster()
      setNote(`${student.display_name} · ${target.challenge_title}: ${timeNote(result)}`)
    } catch (caught) {
      setError(messageOf(caught, t("adjustTimeError")))
    } finally {
      setBusy(false)
    }
  }

  const selected = communities?.find((item) => item.id === communityId) ?? null
  const visible = routes && selected ? routesOf(routes, selected.name) : null
  const orderedCommunities = communities
    ? [...communities].sort((left, right) => left.name.localeCompare(right.name, locale))
    : null

  if (opened) {
    const path = opened.detail.paths.find((item) => item.id === opened.routeId) ?? null
    const grade = path?.grade ?? (path ? percent(path.completed, path.total) : 0)
    const classmates = visible?.find((item) => item.id === opened.routeId)?.students ?? []
    const classmateIndex = classmates.findIndex((item) => item.id === opened.detail.person.id)
    const previousStudent = classmateIndex > 0 ? classmates[classmateIndex - 1] : null
    const nextStudent =
      classmateIndex >= 0 && classmateIndex < classmates.length - 1 ? classmates[classmateIndex + 1] : null
    return (
      <>
        <section className="enunciado path-intro roster-person-intro">
          <div>
            <p className="enunciado-kicker">{path?.name || t("route")}</p>
            <h2>{opened.detail.person.display_name}</h2>
            <p className="roster-meta">
              {t("placeLine", { points: opened.detail.person.points, rank: opened.detail.person.rank })}
              {opened.detail.person.communities.length > 0
                ? ` · ${opened.detail.person.communities.join(", ")}`
                : ""}
            </p>
          </div>
          {classmates.length > 1 ? (
            <div className="roster-student-nav" role="group" aria-label={t("students")}>
              <button
                type="button"
                disabled={busy || previousStudent == null}
                onClick={() => previousStudent && void openPerson(previousStudent.id, opened.routeId)}
              >
                {t("previousStudent")}
              </button>
              <button
                type="button"
                disabled={busy || nextStudent == null}
                onClick={() => nextStudent && void openPerson(nextStudent.id, opened.routeId)}
              >
                {t("nextStudent")}
              </button>
            </div>
          ) : (
            <div className="roster-student-nav" aria-hidden="true" />
          )}
          <div className="roster-heading-side">
            {path ? (
              <p className="path-count">
                <strong>{path.total === 0 ? "—" : `${grade}%`}</strong>
                <span>
                  {path.total === 0
                    ? t("noChallengesWord")
                    : `${t("gradeAverage", { grade })} · ${t("progressCount", { done: path.completed, total: path.total })}`}
                </span>
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => {
                if (review) setReview(null)
                else setOpened(null)
              }}
            >
              {review ? t("backToProgress") : t("backToRoutes")}
            </button>
          </div>
        </section>
        <main className="lab-main">
          {error ? <p className="error">{error}</p> : null}
          {note ? <p className="note">{note}</p> : null}
          {review ? (
            <StudentWork
              work={review}
              points={opened.detail.person.points}
              rank={opened.detail.person.rank}
              busy={busy}
              onReopen={() => void reopenFocus(opened.detail.person.id, review.challenge.id)}
              onAdjustTime={(minutes) => void adjustTime(opened.detail.person.id, review.challenge.id, minutes)}
            />
          ) : null}
          {!review && path == null ? <p className="roster-empty">{t("noSuchPath")}</p> : null}
          {!review && path && path.total > 0 ? (
            <div className="roster-banner">
              <div
                className="roster-meter"
                role="meter"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={grade}
                aria-label={t("progressLabel", { name: path.name })}
              >
                <span style={{ width: `${grade}%` }} />
              </div>
            </div>
          ) : null}
          {opened.detail.mastery.length > 0 && !review ? (
            <ul className="roster-mastery">
              {opened.detail.mastery.map((item) => (
                <li key={item.concept}>
                  {item.concept}
                  <span>{t("levelWord", { level: item.level })}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {path && !review ? (
            <div className="route-groups">
              {[
                {
                  key: "open",
                  title: t("openChallenges"),
                  note: t("openChallengesNote"),
                  items: path.challenges.filter((item) => item.opens_at != null || item.closes_at != null),
                },
                {
                  key: "linked",
                  title: t("linkedChallenges"),
                  note: t("linkedChallengesNote"),
                  items: path.challenges.filter((item) => item.opens_at == null && item.closes_at == null),
                },
              ].map((group) =>
                group.items.length === 0 ? null : (
                  <section key={group.key} className="route-group">
                    <header>
                      <h3>{group.title}</h3>
                      <p>{group.note}</p>
                    </header>
                    <ol className="path-list">
                      {group.items.map((item) => (
                        <li key={item.entry_id ?? `${item.id}-${item.position}`} className={`path-item path-${item.state}`}>
                          <span className="path-index">{item.position}</span>
                          <div className="path-copy">
                            <strong>{item.title}</strong>
                            <p>
                              <span>{item.concept}</span>
                              <span>{t("pointsCount", { count: item.points })}</span>
                              {item.opens_at ? <span>{t("fromDate", { when: formatWhen(item.opens_at, locale) })}</span> : null}
                              {item.closes_at ? <span>{t("untilDate", { when: formatWhen(item.closes_at, locale) })}</span> : null}
                              {item.withdrawn ? <span className="roster-state roster-state-locked">{t("withdrawn")}</span> : null}
                              {item.score != null ? (
                                <span>
                                  {item.state === "completed"
                                    ? t("scoreNote", { score: item.score })
                                    : t("currentScore", { score: item.score })}
                                </span>
                              ) : null}
                            </p>
                          </div>
                          <div className="roster-actions">
                            <span className={`roster-state roster-state-${item.state}`}>{STATE[item.state] ? t(STATE[item.state]) : item.state}</span>
                            {item.can_reopen_focus ? (
                              <button
                                type="button"
                                title={t("reopenFocusTitle")}
                                onClick={() => void reopenFocus(opened.detail.person.id, item.id)}
                                disabled={busy}
                              >
                                {t("reopenFocus")}
                              </button>
                            ) : null}
                            {item.can_adjust_time ? (
                              <TimeAdjustControls
                                title={item.title}
                                secondsLeft={item.seconds_left ?? null}
                                busy={busy}
                                compact
                                onAdjust={(minutes) =>
                                  void adjustTime(opened.detail.person.id, item.id, minutes, item.title)
                                }
                              />
                            ) : null}
                            <button type="button" onClick={() => void openWork(opened.detail.person.id, item.id)} disabled={busy}>
                              {t("seeWord")}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </section>
                ),
              )}
            </div>
          ) : null}
        </main>
      </>
    )
  }

  if (!selected) {
    return (
      <>
        <section className="enunciado path-intro">
          <div>
            <p className="enunciado-kicker">{t("progress")}</p>
            <h2>{t("pickCommunityShort")}</h2>
            <p className="roster-meta">{t("chooseCommunityNote")}</p>
          </div>
          {orderedCommunities ? (
            <p className="path-count">
              <strong>{orderedCommunities.length}</strong>
              <span>{orderedCommunities.length === 1 ? t("communityWord") : t("communities")}</span>
            </p>
          ) : null}
        </section>
        <main className="lab-main roster-routes">
          {error ? <p className="error">{error}</p> : null}
          {orderedCommunities && orderedCommunities.length > 0 ? (
            <div className="community-picker">
              {orderedCommunities.map((community) => (
                <button
                  key={community.id}
                  type="button"
                  onClick={() => {
                    setCommunityId(community.id)
                    setExpandedRoutes({})
                  }}
                >
                  <strong>{community.name}</strong>
                  <span>
                    {t(community.student_count === 1 ? "countStudent" : "countStudents", {
                      count: community.student_count,
                    })}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {orderedCommunities && orderedCommunities.length === 0 ? (
            <p className="roster-empty">{t("communityEmpty")}</p>
          ) : null}
        </main>
      </>
    )
  }

  return (
    <>
      <section className="enunciado path-intro">
        <div>
          <p className="enunciado-kicker">{t("progress")} · {selected.name}</p>
          <h2>{t("assignedPaths")}</h2>
        </div>
        <div className="roster-heading-side">
          <button
            type="button"
            onClick={() => {
              setCommunityId(null)
              setExpandedRoutes({})
            }}
          >
            {t("backToCommunities")}
          </button>
          {visible ? (
            <p className="path-count">
              <strong>{visible.length}</strong>
              <span>{visible.length === 1 ? t("routeOne") : t("routeMany")}</span>
            </p>
          ) : null}
        </div>
      </section>
      <main className="lab-main roster-routes">
        {error ? <p className="error">{error}</p> : null}
        {note ? <p className="note">{note}</p> : null}
        {visible && visible.length > 0 ? (
          <TeacherBoard routes={visible} busy={busy} onOpen={(userId, routeId) => void openPerson(userId, routeId)} />
        ) : null}
        {visible && visible.length === 0 ? (
          <p className="roster-empty">
            {selected.student_count === 0 ? t("communityHasNoStudents") : t("noStudentsOnPath")}
          </p>
        ) : null}
        {visible?.map((route) => {
          const completed = route.students.reduce((sum, student) => sum + student.completed, 0)
          const total = route.students.reduce((sum, student) => sum + student.total, 0)
          const done = percent(completed, total)
          const expanded = expandedRoutes[route.id] === true
          const studentsId = `roster-students-${route.id}`
          return (
            <section key={route.id} className={expanded ? "roster-route" : "roster-route is-collapsed"}>
              <header>
                <button
                  type="button"
                  className="roster-route-toggle"
                  aria-expanded={expanded}
                  aria-controls={studentsId}
                  title={expanded ? t("hidePanel", { name: route.name }) : t("showPanel", { name: route.name })}
                  onClick={() =>
                    setExpandedRoutes((current) => ({ ...current, [route.id]: !current[route.id] }))
                  }
                >
                  <span className="roster-route-copy">
                    <h2>{route.name}</h2>
                    {route.description ? <p>{route.description}</p> : null}
                    <span className="roster-route-progress">
                      <span
                        className="roster-meter"
                        role="meter"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={done}
                        aria-label={t("progressLabel", { name: route.name })}
                      >
                        <span style={{ width: `${done}%` }} />
                      </span>
                      <span className="roster-meta">
                        {total === 0 ? t("emptyPath") : t("completedOf", { done: completed, total })}
                      </span>
                    </span>
                  </span>
                  <span className="roster-route-chevron" aria-hidden="true">
                    {expanded ? "▾" : "▸"}
                  </span>
                </button>
                <div className="roster-download">
                  <button
                    type="button"
                    title={t("studentProgressNote")}
                    onClick={() => void downloadProgress(route, selected.name)}
                    disabled={busy}
                  >
                    {t("studentProgress")}
                  </button>
                  <p className="path-count">
                    <strong>{route.students.length}</strong>
                    <span>
                      {t(route.students.length === 1 ? "countStudent" : "countStudents", {
                        count: route.students.length,
                      })}
                    </span>
                  </p>
                </div>
              </header>
              {expanded ? (
                <ul id={studentsId} className="roster-list">
                  {route.students.map((student) => {
                    const studentDone = percent(student.completed, student.total)
                    const reopen = student.focus_reopen
                    const timed = student.time_adjust
                    const sideActions = Boolean(reopen || timed)
                    return (
                      <li key={student.id} className={sideActions ? "roster-row" : undefined}>
                        <button
                          type="button"
                          className="roster-open"
                          onClick={() => void openPerson(student.id, route.id)}
                          disabled={busy}
                        >
                          <span className="roster-avatar" aria-hidden="true">
                            {initialOf(student.display_name, locale)}
                          </span>
                          <span className="roster-person">
                            <strong>{student.display_name}</strong>
                            {student.communities.length > 0 ? (
                              <span className="roster-tags">
                                {student.communities.map((community) => (
                                  <span key={community} className="roster-chip">
                                    {community}
                                  </span>
                                ))}
                              </span>
                            ) : null}
                            <span className="roster-meter" aria-hidden="true">
                              <span style={{ width: `${studentDone}%` }} />
                            </span>
                            <span className="roster-meta">
                              {student.total === 0
                                ? t("noChallengesShort")
                                : t("progressCount", { done: student.completed, total: student.total })}
                              {student.last_activity ? ` · ${formatWhen(student.last_activity, locale)}` : ""}
                            </span>
                          </span>
                          <span className="roster-score">
                            <strong>{student.points}</strong>
                            <span>{t("placeRank", { rank: student.rank })}</span>
                          </span>
                        </button>
                        {sideActions ? (
                          <div className="roster-side">
                            {timed ? (
                              <TimeAdjustControls
                                title={timed.challenge_title}
                                secondsLeft={timed.seconds_left}
                                busy={busy}
                                compact
                                onAdjust={(minutes) => void adjustFromList(student, route.id, minutes)}
                              />
                            ) : null}
                            {reopen ? (
                              <button
                                type="button"
                                className="roster-reopen"
                                title={t("reopenFocusFor", { title: reopen.challenge_title })}
                                onClick={() => void reopenFromList(student, route.id)}
                                disabled={busy}
                              >
                                {t("reopenFocus")}
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </section>
          )
        })}
      </main>
    </>
  )
}
