import { judgementSchema, textRecordsToJudge, trimRecord, variantOf, type EngineData, type EngineResult, type JudgementCheck, type StageTiming } from "../../../shared/src/index.ts";
import { config } from "../config.ts";
import { callStructured } from "./client.ts";
import { JUDGE_SYSTEM } from "./prompts.ts";
import { systemBlocks } from "./context.ts";

export async function judgeTextRecords(data: EngineData, engine: EngineResult, shared: string[], signal?: AbortSignal): Promise<{ judgements: JudgementCheck[]; timings: StageTiming[] }> {
  const sports = [...new Set(engine.candidates.flatMap((c) => c.sports))];
  const records = textRecordsToJudge(data, sports, engine.zones);
  if (!records.length) return { judgements: [], timings: [] };
  const variants = Object.fromEntries(sports.map((c) => [c, variantOf({ data, options: engine.options }, c).name]));
  const card = { zones: engine.zones.map(({ field_provenance: _, ...z }) => z), shared_support: shared, permanent_installations_allowed: engine.options.permanentAllowed };
  const { value, timings } = await callStructured({
    stage: "judge", model: config.models.explain, effort: "low", timeoutMs: config.timeouts.explain, signal,
    system: systemBlocks(JUDGE_SYSTEM, records.map(trimRecord)),
    messages: [{ role: "user", content: JSON.stringify({ site_card: card, layout_variant_per_sport: variants }) }],
  }, judgementSchema);

  const answered = new Map(value.checks.map((c) => [c.recordId, c]));
  // Only records that were asked about count, and an unanswered mandatory record stays unknown.
  const judgements = records.map((r) => answered.get(r.id) ?? { recordId: r.id, status: "unknown" as const, reason: "The check returned no answer for this record.", siteField: "none" });
  return { judgements, timings };
}
