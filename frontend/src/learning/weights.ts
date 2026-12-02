export const WEIGHT_KEYS = ["comprension", "diseno", "correccion", "lenguaje", "explicacion", "autonomia"] as const

export type WeightKey = (typeof WEIGHT_KEYS)[number]

export type LabWeights = Record<WeightKey, number>

export const STAGE_KEYS = ["comprender", "razonar", "construir", "lenguaje", "explicar"] as const

export type StageKey = (typeof STAGE_KEYS)[number]

export type LabStages = Record<StageKey, boolean>

const STAGE_WEIGHTS: Record<StageKey, WeightKey[]> = {
  comprender: ["comprension"],
  razonar: ["diseno"],
  construir: ["correccion"],
  lenguaje: ["lenguaje"],
  explicar: ["explicacion"],
}

export function defaultWeights(activity: string): LabWeights {
  if (activity === "build") {
    return { comprension: 15, diseno: 20, correccion: 20, lenguaje: 20, explicacion: 15, autonomia: 10 }
  }
  return { comprension: 20, diseno: 25, correccion: 30, lenguaje: 0, explicacion: 15, autonomia: 10 }
}

export function defaultStages(activity: string): LabStages {
  return {
    comprender: true,
    razonar: true,
    construir: activity === "build" || activity === "predict",
    lenguaje: activity === "build",
    explicar: true,
  }
}

export function parseWeights(raw: unknown, activity: string): LabWeights {
  const fallback = defaultWeights(activity)
  if (!raw || typeof raw !== "object") return fallback
  const source = raw as Record<string, unknown>
  const next = { ...fallback }
  for (const key of WEIGHT_KEYS) {
    const value = source[key]
    if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100) {
      next[key] = value
    }
  }
  if (activity !== "build") next.lenguaje = 0
  return next
}

export function parseStages(raw: unknown, activity: string): LabStages {
  const fallback = defaultStages(activity)
  if (!raw || typeof raw !== "object") return fallback
  const source = raw as Record<string, unknown>
  const next = { ...fallback }
  for (const key of STAGE_KEYS) {
    const value = source[key]
    if (typeof value === "boolean") next[key] = value
  }
  if (activity !== "build") next.lenguaje = false
  if (activity !== "build" && activity !== "predict") next.construir = false
  return next
}

export function weightTotal(weights: LabWeights): number {
  return WEIGHT_KEYS.reduce((sum, key) => sum + weights[key], 0)
}

export function stageKeysFor(activity: string): StageKey[] {
  if (activity === "build") return [...STAGE_KEYS]
  if (activity === "predict") return STAGE_KEYS.filter((key) => key !== "lenguaje")
  return STAGE_KEYS.filter((key) => key !== "construir" && key !== "lenguaje")
}

export function weightKeyForStage(stage: StageKey): WeightKey {
  return STAGE_WEIGHTS[stage][0]
}

export function withStageToggle(
  activity: string,
  stages: LabStages,
  weights: LabWeights,
  stage: StageKey,
  asked: boolean,
): { stages: LabStages; weights: LabWeights } {
  const nextStages = { ...stages, [stage]: asked }
  if (activity !== "build") nextStages.lenguaje = false
  if (activity !== "build" && activity !== "predict") nextStages.construir = false
  const nextWeights = { ...weights }
  let freed = 0
  if (!asked) {
    for (const key of STAGE_WEIGHTS[stage]) {
      freed += nextWeights[key]
      nextWeights[key] = 0
    }
    if ((activity === "classify" || activity === "order") && stage === "razonar") {
      freed += nextWeights.correccion
      nextWeights.correccion = 0
    }
  }
  const masked = maskWeights(activity, nextStages, nextWeights)
  if (freed > 0) {
    const receivers = WEIGHT_KEYS.filter((key) => stageAskedForWeight(activity, nextStages, key))
    const target = receivers.includes("autonomia")
      ? "autonomia"
      : receivers[0]
    if (target) masked[target] = Math.min(100, masked[target] + freed)
  }
  return { stages: nextStages, weights: masked }
}

export function stageAskedForWeight(activity: string, stages: LabStages, key: WeightKey): boolean {
  if (key === "autonomia") return true
  if (key === "comprension") return stages.comprender
  if (key === "diseno") return stages.razonar
  if (key === "explicacion") return stages.explicar
  if (key === "lenguaje") return activity === "build" && stages.lenguaje
  if (key === "correccion") {
    if (activity === "build" || activity === "predict") return stages.construir
    return stages.razonar
  }
  return true
}

export function maskWeights(activity: string, stages: LabStages, weights: LabWeights): LabWeights {
  const next = { ...weights }
  for (const key of WEIGHT_KEYS) {
    if (!stageAskedForWeight(activity, stages, key)) next[key] = 0
  }
  if (activity !== "build") next.lenguaje = 0
  return next
}
