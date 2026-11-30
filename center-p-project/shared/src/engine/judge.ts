import { worseOf, type EngineData, type JudgementCheck, type Rec, type SportResult, type Verdict, type Zone } from "../types.ts";

/** Mandatory records that are written as text, so code cannot test them. */
export function textRecordsToJudge(data: EngineData, sports: string[], zones: Zone[]): Rec[] {
  const settings = new Set<string>(zones.map((z) => z.setting));
  const applies = (r: Rec) => (r.setting !== "indoor" && r.setting !== "outdoor") || settings.has(r.setting) || settings.has("unknown");
  return data.records.filter((r) => sports.includes(r.sport) && r.importance === "mandatory" && r.use === "reason" && applies(r));
}

/**
 * Merge the model's judgement into the engine verdicts. This can only make a verdict worse:
 * "fail" on a mandatory record gives Not suitable, "unknown" gives More information needed.
 * "pass" and "not_applicable" change nothing, so a code failure can never be overridden.
 */
export function applyJudgements(data: EngineData, perSport: Record<string, SportResult>, judgements: JudgementCheck[]): void {
  const byId = new Map(data.records.map((r) => [r.id, r]));
  for (const j of judgements) {
    const r = byId.get(j.recordId);
    if (!r || r.importance !== "mandatory" || r.use !== "reason") continue;
    const sport = perSport[r.sport];
    if (!sport) continue;
    const cap: Verdict | null = j.status === "fail" ? "NS" : j.status === "unknown" ? "MI" : null;
    if (!cap) continue;
    const note = `${j.status === "fail" ? "Text requirement not met" : "Text requirement not confirmed"} [${r.id}]: ${j.reason}`;
    sport.verdict = worseOf(sport.verdict, cap);
    for (const a of Object.values(sport.perZone)) {
      a.verdict = worseOf(a.verdict, cap);
      a.notes.push(note);
    }
  }
}
