import { pairOf, variantOf } from "./engine/context.ts";
import type { EngineData, EngineResult, Rec } from "./types.ts";

export interface TrimmedRecord {
  id: string; sport: string; discipline: string; format: string; criterion: string; label: string; value: unknown;
  importance: Rec["importance"]; evidence: Rec["evidence"]; conditions: string | null; setting: string | null;
  gate?: Rec["gate"]; source_url: string | null; related_record_ids?: string[];
}

export function trimRecord(r: Rec): TrimmedRecord {
  return {
    id: r.id, sport: r.sport, discipline: r.discipline, format: r.format, criterion: r.criterion, label: r.label, value: r.value,
    importance: r.importance, evidence: r.evidence, conditions: r.conditions, setting: r.setting,
    ...(r.gate ? { gate: r.gate } : {}), source_url: r.source_url,
    ...(r.related_record_ids?.length ? { related_record_ids: r.related_record_ids } : {}),
  };
}
export const approxTokens = (value: unknown): number => Math.ceil(JSON.stringify(value).length / 4);

/**
 * Only what a request needs. Candidate sports get their records; sports that are Not suitable
 * contribute just the record that failed. "context" records are never sent.
 */
export function getRecords(args: { data: EngineData; result: EngineResult; sports?: string[]; maxTokens?: number }): { records: TrimmedRecord[]; approxTokens: number } {
  const { data, result, maxTokens = 15000 } = args;
  const wanted = args.sports ?? [...new Set(result.candidates.flatMap((c) => c.sports))];
  const isOut = (code: string) => result.perSport[code]!.verdict === "NS";
  const full = data.records.filter((r) => wanted.includes(r.sport) && !isOut(r.sport) && r.use !== "context");

  const failing: Rec[] = [];
  for (const code of result.sportOrder.filter(isOut)) {
    const checks = Object.values(result.perSport[code]!.perZone).flatMap((a) => a.checks);
    const failed = checks.find((c) => c.result === "fail" && c.strength === "hard")?.recordId
      ?? result.judgements?.find((j) => j.status === "fail" && j.recordId.startsWith(`${code}-`))?.recordId;
    const rec = data.records.find((r) => r.id === failed);
    if (rec) failing.push(rec);
  }

  // Records the layout rules point at (checks, footprint basis, "verify", sharing rules) must be citable.
  const referenced = new Set<string>(Object.values(data.config.floor_rules).flatMap((f) => f.record_ids));
  for (const code of wanted) {
    const v = variantOf({ data, options: result.options }, code);
    for (const id of [...v.checks, ...v.basis, ...v.verify.flatMap((x) => x.ids)]) referenced.add(id);
    for (const other of wanted) if (other !== code) for (const id of pairOf(data, code, other).ids) referenced.add(id);
  }
  // Over budget: drop the least decisive records first. Referenced, gate and mandatory records always stay.
  const priority = (r: Rec) => (referenced.has(r.id) || r.gate || r.importance === "mandatory" ? 0 : r.importance === "preferred" ? 1 : 2);
  const ordered = [...full].sort((a, b) => priority(a) - priority(b));
  const kept: TrimmedRecord[] = failing.map(trimRecord);
  let tokens = approxTokens(kept);
  for (const r of ordered) {
    const t = trimRecord(r);
    const cost = approxTokens(t);
    if (priority(r) > 0 && tokens + cost > maxTokens) continue;
    kept.push(t);
    tokens += cost;
  }
  const order = result.sportOrder;
  kept.sort((a, b) => order.indexOf(a.sport) - order.indexOf(b.sport) || a.criterion.localeCompare(b.criterion) || a.id.localeCompare(b.id));
  return { records: kept, approxTokens: approxTokens(kept) };
}
