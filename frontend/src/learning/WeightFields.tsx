import { useT, type MessageKey } from "../i18n"
import {
  WEIGHT_KEYS,
  stageAskedForWeight,
  stageKeysFor,
  weightTotal,
  withStageToggle,
  type LabStages,
  type LabWeights,
  type StageKey,
  type WeightKey,
} from "./weights"

const LABELS: Record<WeightKey, MessageKey> = {
  comprension: "weightUnderstand",
  diseno: "weightReason",
  correccion: "weightCorrect",
  lenguaje: "weightLanguage",
  explicacion: "weightExplain",
  autonomia: "weightAutonomy",
}

const STAGE_LABELS: Record<StageKey, MessageKey> = {
  comprender: "weightUnderstand",
  razonar: "weightReason",
  construir: "weightCorrect",
  lenguaje: "weightLanguage",
  explicar: "weightExplain",
}

export function WeightFields({
  activity,
  weights,
  onChange,
  stages,
  onStagesChange,
  stagesLocked = false,
  note,
}: {
  activity: string
  weights: LabWeights
  onChange: (weights: LabWeights) => void
  stages?: LabStages
  onStagesChange?: (stages: LabStages, weights: LabWeights) => void
  stagesLocked?: boolean
  note?: string
}) {
  const t = useT()
  const total = weightTotal(weights)
  const keys = WEIGHT_KEYS.filter((key) => key !== "lenguaje" || activity === "build")
  const editableStages = stages != null && onStagesChange != null && !stagesLocked
  const stageList = stages ? stageKeysFor(activity) : []

  function setValue(key: WeightKey, raw: string) {
    if (stages && !stageAskedForWeight(activity, stages, key)) return
    const value = raw === "" ? 0 : Number(raw)
    if (!Number.isFinite(value)) return
    onChange({ ...weights, [key]: Math.max(0, Math.min(100, Math.round(value))) })
  }

  function toggleStage(stage: StageKey, asked: boolean) {
    if (!stages || !onStagesChange) return
    const next = withStageToggle(activity, stages, weights, stage, asked)
    onStagesChange(next.stages, next.weights)
  }

  return (
    <fieldset className="weight-fields">
      <legend>{t("weightRubric")}</legend>
      <p>{note ?? t("weightNote")}</p>
      {stages ? (
        <div className="stage-ask-grid">
          {stageList.map((stage) => (
            <label key={stage} className="stage-ask">
              <input
                type="checkbox"
                checked={stages[stage]}
                disabled={stagesLocked || !editableStages}
                onChange={(event) => toggleStage(stage, event.target.checked)}
              />
              <span>
                {t("stageAsked")} · {t(STAGE_LABELS[stage])}
              </span>
            </label>
          ))}
        </div>
      ) : null}
      <div className="weight-grid">
        {keys.map((key) => {
          const asked = !stages || stageAskedForWeight(activity, stages, key)
          return (
            <label key={key} className={asked ? undefined : "weight-off"}>
              {t(LABELS[key])}
              <input
                type="number"
                min={0}
                max={100}
                value={weights[key]}
                disabled={!asked}
                onChange={(event) => setValue(key, event.target.value)}
              />
            </label>
          )
        })}
      </div>
      <p className={total === 100 ? "note" : "error"}>{t("weightTotal", { total })}</p>
    </fieldset>
  )
}
