import { useEffect, useState, type FormEvent } from "react"

import {
  api,
  ApiError,
  type Account,
  type BillingPlan,
  type PendingConfirmation,
  type PlanFeature,
  type PromoOffer,
  type Role,
  type SignupPolicy,
} from "../api"
import { useT, translatedMessage } from "../i18n"
import { launchSearch } from "../runtime"
import { Logo } from "../shell/Logo"

type Mode = "entrar" | "crear" | "recuperar" | "nueva"

const PENDING_KEY = "traza-pending-confirmation"

function isPending(value: Account | PendingConfirmation): value is PendingConfirmation {
  return "pending_confirmation" in value && value.pending_confirmation
}

function readPending(): { email: string; message: string } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as { email?: string; message?: string }
    if (!data.email || !data.message) return null
    return { email: data.email, message: data.message }
  } catch {
    return null
  }
}

function readLaunch(): URLSearchParams {
  const raw = launchSearch()
  return new URLSearchParams(raw.startsWith("?") ? raw.slice(1) : raw)
}

function formatMoney(cents: number, currency: string): string {
  const amount = (cents / 100).toLocaleString("es-MX", {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })
  return `$${amount} ${currency}`
}

function formatPlanPrice(plan: BillingPlan, discountPct = 0): {
  main: string
  period: string
  original: string | null
  savings: string | null
} {
  if (plan.price_cents === 0) return { main: "$0", period: "Gratis", original: null, savings: null }
  const period =
    plan.period_days === 365 || plan.period_days === 360
      ? "/año"
      : plan.period_days === 30
        ? "/mes"
        : plan.period_days > 0
          ? `/${plan.period_days} días`
          : ""
  if (discountPct > 0 && discountPct < 100) {
    const finalCents = Math.round((plan.price_cents * (100 - discountPct)) / 100)
    const savingsCents = plan.price_cents - finalCents
    return {
      main: formatMoney(finalCents, plan.currency),
      period,
      original: formatMoney(plan.price_cents, plan.currency),
      savings: `Ahorras ${formatMoney(savingsCents, plan.currency)}`,
    }
  }
  return { main: formatMoney(plan.price_cents, plan.currency), period, original: null, savings: null }
}

function countdownParts(endsAt: string | null, nowMs: number): { d: string; h: string; m: string; s: string } | null {
  if (!endsAt) return null
  const diff = Math.max(0, Math.floor((new Date(endsAt).getTime() - nowMs) / 1000))
  if (diff <= 0) return null
  const d = Math.floor(diff / 86400)
  const h = Math.floor((diff % 86400) / 3600)
  const m = Math.floor((diff % 3600) / 60)
  const s = diff % 60
  const pad = (n: number) => String(n).padStart(2, "0")
  return { d: pad(d), h: pad(h), m: pad(m), s: pad(s) }
}

function planHighlights(plan: BillingPlan, catalog: PlanFeature[]): string[] {
  const items: string[] = []
  items.push(plan.max_projects == null ? "Proyectos ilimitados" : `Hasta ${plan.max_projects} proyectos`)
  items.push(plan.max_algorithms == null ? "Algoritmos ilimitados" : `Hasta ${plan.max_algorithms} algoritmos`)
  items.push(
    plan.max_executions_per_day == null
      ? "Ejecuciones ilimitadas al día"
      : `${plan.max_executions_per_day} ejecuciones al día`,
  )
  for (const feat of catalog) {
    if (!feat.audiences.includes(plan.audience)) continue
    if (plan.features[feat.key]) items.push(feat.label)
  }
  return items
}

export function AuthScreen({
  onSuccess,
  notice = "",
  locked = false,
}: {
  onSuccess: (account: Account) => void
  notice?: string
  locked?: boolean
}) {
  const t = useT()
  const launch = readLaunch()
  const resetUid = launch.get("restablecer")
  const resetToken = launch.get("token")
  const storedPending = readPending()
  const [mode, setMode] = useState<Mode>(resetUid && resetToken ? "nueva" : "entrar")
  const [email, setEmail] = useState(storedPending?.email ?? "")
  const [password, setPassword] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [role, setRole] = useState<Role>("student")
  const [signup, setSignup] = useState<SignupPolicy | null>(null)
  const [plans, setPlans] = useState<BillingPlan[]>([])
  const [catalog, setCatalog] = useState<PlanFeature[]>([])
  const [promo, setPromo] = useState<PromoOffer | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [selectedPlanId, setSelectedPlanId] = useState("")
  const [message, setMessage] = useState(storedPending?.message || notice)
  const [error, setError] = useState("")
  const [pendingEmail, setPendingEmail] = useState(storedPending?.email ?? "")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (notice) setMessage(notice)
  }, [notice])

  useEffect(() => {
    let cancel = false
    void api.signup().then(
      (policy) => {
        if (!cancel) setSignup(policy)
      },
      () => {
        if (!cancel) setSignup({ student: true, teacher: true })
      },
    )
    void api.publicPlans().then(
      (data) => {
        if (cancel) return
        setPlans(data.plans)
        setCatalog(data.catalog)
        setPromo(data.promo)
      },
      () => undefined,
    )
    return () => {
      cancel = true
    }
  }, [])

  const openRoles = (["student", "teacher"] as const).filter((item) => signup?.[item])
  const activeRole: Role = openRoles.length === 1 ? openRoles[0] : role
  const rolePlans = plans.filter((item) => item.audience === activeRole)
  const selectedPlan = rolePlans.find((item) => item.id === selectedPlanId) ?? rolePlans.find((item) => item.is_default) ?? rolePlans[0] ?? null
  const promoLive = Boolean(
    promo?.active_now && (!promo.ends_at || new Date(promo.ends_at).getTime() > nowMs),
  )
  const timer = promoLive ? countdownParts(promo?.ends_at ?? null, nowMs) : null

  useEffect(() => {
    if (!promo?.active_now || !promo.ends_at) return
    const id = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [promo?.active_now, promo?.ends_at])

  useEffect(() => {
    if (rolePlans.length === 0) return
    if (rolePlans.some((item) => item.id === selectedPlanId)) return
    const initial = rolePlans.find((item) => item.is_default) ?? rolePlans[0]
    if (initial) setSelectedPlanId(initial.id)
  }, [activeRole, plans, selectedPlanId])

  useEffect(() => {
    if (!signup) return
    const open = (["student", "teacher"] as const).filter((item) => signup[item])
    if (open.length === 0 && mode === "crear") setMode("entrar")
    if (open.length === 1 && role !== open[0]) setRole(open[0])
  }, [signup, mode, role])

  async function resend() {
    setError("")
    try {
      const result = await api.resendConfirmation(pendingEmail || email)
      setMessage(result.message)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t("resendError"))
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError("")
    setMessage("")
    setPendingEmail("")
    try {
      if (mode === "nueva") {
        if (!resetUid || !resetToken) return
        await api.confirmReset(resetUid, resetToken, password)
        window.history.replaceState({}, "", window.location.pathname)
        setPassword("")
        setMode("entrar")
        setMessage(t("passwordUpdated"))
        return
      }
      if (mode === "entrar") {
        const account = await api.login({ email, password })
        sessionStorage.removeItem(PENDING_KEY)
        onSuccess(account)
      } else if (mode === "crear") {
        const chosen = openRoles.length === 1 ? openRoles[0] : role
        if (!openRoles.includes(chosen)) {
          setError(t(chosen === "teacher" ? "signupTeacherClosed" : "signupStudentClosed"))
          return
        }
        const created = await api.register({ email, password, display_name: displayName, role: chosen })
        if (isPending(created)) {
          sessionStorage.setItem(PENDING_KEY, JSON.stringify({ email, message: created.message }))
          setPendingEmail(email)
          setMessage(created.message)
          return
        }
        sessionStorage.removeItem(PENDING_KEY)
        onSuccess(created)
      } else if (mode === "recuperar") {
        const result = await api.reset(email)
        setMessage(result.message)
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "email_unconfirmed") {
        const text = translatedMessage(caught.message)
        sessionStorage.setItem(PENDING_KEY, JSON.stringify({ email, message: text }))
        setPendingEmail(email)
        setMessage(text)
        return
      }
      const detail = caught instanceof Error ? caught.message : ""
      setError(caught instanceof ApiError ? translatedMessage(caught.message) : detail || t("requestError"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth">
      <section className={`card${mode === "crear" && rolePlans.length > 0 ? " card-plans" : ""}`}>
        <h1><Logo /></h1>
        {locked ? (
          message ? <p className="note" role="status">{message}</p> : null
        ) : pendingEmail ? (
        <>
        <p className="note" role="status">{message}</p>
        <p className="note">{pendingEmail}</p>
        <button type="button" onClick={() => void resend()}>
          {t("resend")}
        </button>
        <button className="primary" type="button" onClick={() => { setPendingEmail(""); setMode("entrar") }}>
          {t("signIn")}
        </button>
        </>
        ) : (
        <>
        <p className="note">{t("authNote")}</p>
        <div className="tabs" role="tablist">
          <button type="button" aria-selected={mode === "entrar"} onClick={() => setMode("entrar")}>
            {t("signIn")}
          </button>
          {openRoles.length > 0 && (
            <button type="button" aria-selected={mode === "crear"} onClick={() => setMode("crear")}>
              {t("createAccount")}
            </button>
          )}
          <button type="button" aria-selected={mode === "recuperar"} onClick={() => setMode("recuperar")}>
            {t("recover")}
          </button>
        </div>
        <form onSubmit={submit}>
          {mode === "crear" && (
            <>
              <label>
                {t("visibleName")}
                <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
              </label>
              {openRoles.length === 1 && (
                <p className="note">{t(openRoles[0] === "teacher" ? "signupTeacherOnly" : "signupStudentOnly")}</p>
              )}
              {openRoles.length > 1 && (
                <label>
                  {t("profile")}
                  <select aria-label={t("profile")} value={role} onChange={(event) => setRole(event.target.value as Role)}>
                    {openRoles.map((item) => (
                      <option key={item} value={item}>{t(item)}</option>
                    ))}
                  </select>
                </label>
              )}
              {rolePlans.length > 0 && (
                <div className="auth-plans" role="radiogroup" aria-label="Planes disponibles">
                  {promoLive && (promo?.title || promo?.description || timer) ? (
                    <div className="auth-promo">
                      {timer ? (
                        <div className="auth-promo-timer" aria-label="Tiempo restante de la oferta">
                          <span>El precio especial termina en:</span>
                          <span className="timer-chip"><strong>{timer.d}</strong> días</span>
                          <span className="timer-chip"><strong>{timer.h}</strong> horas</span>
                          <span className="timer-chip"><strong>{timer.m}</strong> min</span>
                          <span className="timer-chip"><strong>{timer.s}</strong> seg</span>
                        </div>
                      ) : null}
                      {promo?.title ? <strong className="auth-promo-title">{promo.title}</strong> : null}
                      {promo?.description ? <p className="auth-promo-desc">{promo.description}</p> : null}
                    </div>
                  ) : null}
                  <p className="auth-plans-title">
                    {activeRole === "teacher" ? "Elige tu plan de docente" : "Elige tu plan de estudiante"}
                  </p>
                  <div className="auth-plans-grid">
                    {rolePlans.map((plan) => {
                      const chosen = selectedPlan?.id === plan.id
                      const recommended = plan.is_recommended
                      const discountPct = promoLive ? (promo?.discounts[plan.id] ?? 0) : 0
                      const price = formatPlanPrice(plan, discountPct)
                      const highlights = planHighlights(plan, catalog)
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          role="radio"
                          aria-checked={chosen}
                          className={`plan-card${chosen ? " is-selected" : ""}${recommended ? " is-featured" : ""}`}
                          onClick={() => setSelectedPlanId(plan.id)}
                        >
                          {recommended ? <span className="plan-badge">Recomendado</span> : null}
                          <strong className="plan-name">{plan.name}</strong>
                          <span className="plan-sub">
                            {plan.audience === "teacher" ? "Para 1 docente" : "Para 1 estudiante"}
                          </span>
                          <div className="plan-price">
                            <strong>{price.main}</strong>
                            <span>{price.period}</span>
                          </div>
                          {price.original && price.savings ? (
                            <div className="plan-discount">
                              <s>{price.original}</s>
                              <strong>{price.savings}</strong>
                            </div>
                          ) : null}
                          <ul className="plan-features">
                            {highlights.slice(0, 6).map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                            {highlights.length > 6 ? (
                              <li className="plan-more">+{highlights.length - 6} funciones más</li>
                            ) : null}
                          </ul>
                          <span className="plan-cta">{chosen ? "Seleccionado" : `Elegir ${plan.name}`}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}
          {mode !== "nueva" && (
          <label>
            {t("email")}
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          )}
          {mode !== "recuperar" && (
            <label>
              {t("password")}
              <input
                type="password"
                autoComplete={mode === "crear" ? "new-password" : "current-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
          )}
          {error && <p className="error">{error}</p>}
          {message && <p className="note">{message}</p>}
          {pendingEmail && (
            <button type="button" onClick={() => void resend()}>
              {t("resend")}
            </button>
          )}
          <button className="primary" type="submit" disabled={busy}>
            {busy ? "…" : mode === "entrar" ? t("signIn") : mode === "crear" ? t("createAccount") : mode === "nueva" ? t("password") : t("sendInstructions")}
          </button>
        </form>
        </>
        )}
      </section>
    </main>
  )
}
