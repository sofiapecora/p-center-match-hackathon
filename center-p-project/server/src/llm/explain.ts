import { buildFallback, explainSchema, type EngineData, type EngineResult, type ExplainResult, type ExplainSource, type SiteCard, type StageTiming } from "../../../shared/src/index.ts";
import { config, log } from "../config.ts";
import { LlmError, callStructured } from "./client.ts";
import { EXPLAIN_SYSTEM } from "./prompts.ts";
import { caseText, retrieve, systemBlocks } from "./context.ts";
import { validateExplanation } from "./validate.ts";

export interface Explained { result: ExplainResult; source: ExplainSource; timings: StageTiming[]; violations: string[]; reason?: string }

export async function explain(
  data: EngineData, site: SiteCard, engine: EngineResult,
  hooks: { onDelta?: (text: string) => void; onProgress?: (message: string) => void; signal?: AbortSignal } = {},
): Promise<Explained> {
  const fallback = (timings: StageTiming[], violations: string[], reason: string): Explained =>
    ({ result: buildFallback(data, engine), source: "fallback", timings, violations, reason });
  if (!engine.candidates.length) return fallback([], [], "No sport or combination passes, so there is nothing to rank.");

  const { records } = retrieve(data, engine);
  const system = systemBlocks(EXPLAIN_SYSTEM, records);
  const base = caseText(data, site, engine);
  const timings: StageTiming[] = [];
  let violations: string[] = [];
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      hooks.onProgress?.(attempt ? `Draft failed ${violations.length} check(s). Writing it again.` : `Writing suggestions from ${records.length} records.`);
      const content = attempt
        ? `${base}\n\nYour previous draft broke these rules. Fix every one:\n- ${violations.slice(0, 20).join("\n- ")}`
        : base;
      const response = await callStructured({
        stage: attempt ? "explain-retry" : "explain", model: config.models.explain, effort: "low", timeoutMs: config.timeouts.explain,
        system, messages: [{ role: "user", content }], onText: hooks.onDelta, signal: hooks.signal,
      }, explainSchema);
      timings.push(...response.timings);
      hooks.onProgress?.("Checking record ids and numbers.");
      violations = validateExplanation(response.value, { data, engine, site, records });
      if (!violations.length) return { result: response.value, source: "llm", timings, violations };
      log.warn({ attempt, violations: violations.length }, "explanation failed validation");
    }
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    return fallback(timings, violations, error.message);
  }
  return fallback(timings, violations, "The model's text failed the citation and number checks twice.");
}
