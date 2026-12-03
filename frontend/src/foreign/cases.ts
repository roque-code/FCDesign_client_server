import { api } from "../api"
import { installedLocal, localForeignRun } from "../runtime"

/** Corre cada caso en esta máquina y devuelve la salida que hay que comparar. */
export async function runLanguageCases(
  language: string,
  source: string,
  cases: { inputs: string[] }[],
): Promise<string[]> {
  if (cases.length === 0) return []
  if (installedLocal()) await api.consumeExecution()
  const outputs: string[] = []
  for (const item of cases) {
    const stdin = item.inputs.length > 0 ? `${item.inputs.join("\n")}\n` : ""
    const ran = await localForeignRun(language, source, stdin)
    const stdout = ran.stdout ?? ""
    const stderr = ran.stderr ?? ""
    const message = ran.message ?? ""
    if (ran.status === "ok") outputs.push(stdout)
    else if (stdout.trim()) outputs.push(stdout)
    else outputs.push(stderr || message || stdout)
  }
  return outputs
}
