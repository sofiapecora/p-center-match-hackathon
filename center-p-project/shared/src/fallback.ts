/** An explanation built from records and engine output only. No language model involved. */
import { pairOf, sportName, variantOf } from "./engine/context.ts";
import type { CitedText, EngineData, EngineResult, ExplainResult, Rec, SiteQuestion, Suggestion } from "./types.ts";

/** Is a number pair a size (30 × 15 m) rather than a range (7 to 10 m)? Decided from the record's own wording. */
const SIZE = /l x w|piste|field|table playing surface|dimensions|clear area|clear_area|building|rect/i;
const RANGE_KEY = /^(width|length|min|max|range)/i;
export function formatValue(value: unknown, context = "", key = ""): string {
  if (value == null) return "not published";
  if (Array.isArray(value)) {
    if (!value.every((v) => typeof v === "number")) return value.map((v) => formatValue(v, context)).join("; ");
    if (value.length !== 2) return value.join(", ");
    const isRange = /^(width|length|range)/i.test(key) || (!SIZE.test(context) && !(RANGE_KEY.test(key) && SIZE.test(context)) && (value[0] as number) < (value[1] as number));
    return value.join(isRange ? " to " : " × ");
  }
  if (typeof value === "object") return Object.entries(value as object).map(([k, v]) => `${k.replace(/_/g, " ")}: ${formatValue(v, context, k)}`).join(", ");
  return String(value);
}
export const recordValue = (r: Rec) => formatValue(r.value, `${r.label} ${r.criterion}`);
const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
export const recordSentence = (r: Rec) => sentence(`${r.label} (${r.discipline}): ${recordValue(r)}`);
const FIELD_NAME: Record<string, string> = {
  ceiling_height_m: "clear ceiling height", setting: "indoor or outdoor setting", clear_rectangle_m: "free length and width",
  usable_area_m2: "usable area", max_clear_length_m: "longest clear line", water_access: "water access",
};

export function buildFallback(data: EngineData, result: EngineResult): ExplainResult {
  const byId = new Map(data.records.map((r) => [r.id, r]));
  const questions = new Map<string, SiteQuestion>();
  const ask = (code: string) => {
    const f = data.sports[code]!.federation;
    return `${f.contact_person}, ${f.name} (${f.email})`;
  };
  const addQuestion = (question: string, why: string, code: string) => {
    const q = questions.get(question) ?? { question, why_it_matters: why, could_change: [] };
    if (!q.could_change.includes(sportName(data, code))) q.could_change.push(sportName(data, code));
    questions.set(question, q);
  };

  const shortlist = result.candidates.slice(0, 3);
  const suggestions: Suggestion[] = shortlist.map((c, index) => {
    const why: CitedText[] = [];
    const gaps: CitedText[] = [];
    const verify: Suggestion["verify"] = [];
    for (const code of c.sports) {
      const sr = result.perSport[code]!;
      const variant = variantOf({ data, options: result.options }, code);
      const a = sr.perZone[sr.bestZoneId]!;
      const zone = result.zones.find((z) => z.id === sr.bestZoneId)!;
      const passed = a.checks.filter((t) => t.result === "pass");
      for (const t of passed) why.push({ text: `${sportName(data, code)}: ${zone.name} meets this check. ${recordSentence(byId.get(t.recordId)!)}`, record_ids: [t.recordId] });
      if (!passed.length) why.push({ text: `${sportName(data, code)}: no check fails in ${zone.name}, but none could be confirmed yet.`, record_ids: [] });
      for (const t of a.checks.filter((x) => x.result !== "pass")) {
        const r = byId.get(t.recordId)!;
        const lead = t.result === "unknown" ? "Cannot be checked yet" : t.strength === "soft" ? "Below a recommended value" : "Not met";
        gaps.push({ text: `${lead}. ${recordSentence(r)}`, record_ids: [r.id] });
        if (t.result === "unknown") {
          const published = t.need !== "not published";
          addQuestion(
            published ? `What is the ${FIELD_NAME[t.field] ?? t.field} of ${zone.name}?` : `What ${FIELD_NAME[t.field] ?? t.field} does ${sportName(data, code).toLowerCase()} need? It is not published.`,
            published ? "A requirement cannot be tested without it." : "The data has no threshold, so the verdict stays open.", code);
        }
      }
      for (const note of a.notes) {
        const ids = [...note.matchAll(/\b([A-Z]{2}-[A-Za-z0-9-]+-\d{3})\b/g)].map((m) => m[1]!).filter((id) => byId.has(id));
        gaps.push({ text: `${sportName(data, code)}: ${note.replace(/\s*[([][A-Z]{2}-[A-Za-z0-9-]+-\d{3}[)\]]/g, "")}`, record_ids: ids });
      }
      if (variant.permanent && result.options.permanentAllowed === "unknown")
        addQuestion("Does the property owner allow permanent installations?", "Fixed installations are not possible without permission.", code);
      for (const item of variant.verify) {
        const first = byId.get(item.ids[0]!);
        verify.push({ text: first ? sentence(`Check ${first.label.toLowerCase()} (${first.discipline}): ${recordValue(first)}`) : sentence(item.text), record_ids: first ? [first.id] : [], ask: ask(code) });
      }
      for (const conflict of data.conflicts) {
        const ids = conflict.related_record_ids.filter((id) => variant.checks.includes(id));
        if (ids.length) gaps.push({ text: `The sources disagree: ${conflict.topic}. See conflict ${conflict.id}.`, record_ids: ids.slice(0, 3) });
      }
    }
    for (let i = 0; i < c.sports.length; i++)
      for (let j = i + 1; j < c.sports.length; j++) {
        const p = pairOf(data, c.sports[i]!, c.sports[j]!);
        const label = `${sportName(data, c.sports[i]!)} with ${sportName(data, c.sports[j]!).toLowerCase()}`;
        if (p.conditional) gaps.push({ text: `Sharing to verify, team estimate: ${label}. ${p.note}`, record_ids: [] });
        else why.push({ text: `Team estimate on sharing ${label}: ${p.note}`, record_ids: [] });
      }
    const dedupe = <T extends CitedText>(list: T[]) => [...new Map(list.map((x) => [x.text, x])).values()];
    return {
      rank: index + 1, sports: c.sports, headline: c.sports.map((s) => sportName(data, s)).join(" + "),
      why_fits: dedupe(why), conflicts_and_missing: dedupe(gaps), verify: dedupe(verify),
      schedule_note: c.description, confidence: c.worst === "WI" && !c.conditionalPairs ? "medium" : "low",
    };
  });
  return { suggestions, site_questions: [...questions.values()] };
}
