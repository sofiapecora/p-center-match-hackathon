import type Anthropic from "@anthropic-ai/sdk";
import { VERDICT_LABEL, getRecords, pairOf, sportName, variantOf, type EngineData, type EngineResult, type SiteCard, type TrimmedRecord } from "../../../shared/src/index.ts";

export const retrieve = (data: EngineData, engine: EngineResult, sports?: string[]) => getRecords({ data, result: engine, sports });

/** Static material first (cached), per-request material after it. */
export function systemBlocks(prompt: string, records: TrimmedRecord[]): Anthropic.TextBlockParam[] {
  return [
    { type: "text", text: prompt },
    { type: "text", text: `<records>\n${JSON.stringify(records)}\n</records>`, cache_control: { type: "ephemeral" } },
  ];
}

export function caseText(data: EngineData, site: SiteCard, engine: EngineResult, contactsFor?: string[]): string {
  const shortlisted = [...new Set(engine.candidates.flatMap((c) => c.sports))];
  const unconfirmed = site.zones.flatMap((z) => Object.entries(z.field_provenance ?? {}).filter(([, p]) => !p.confirmed).map(([f]) => `${z.name}: ${f}`));
  const pairs = shortlisted.flatMap((a, i) => shortlisted.slice(i + 1).map((b) => {
    const p = pairOf(data, a, b);
    return { sports: [a, b], relation: p.relation, to_verify: p.conditional, note: p.note, record_ids: p.ids };
  }));
  const payload = {
    site_card: {
      project: site.project,
      zones: engine.zones.map(({ field_provenance: _, ...z }) => z),
      unconfirmed_fields_treated_as_unknown: unconfirmed,
      shared_support: site.shared_support, missing: site.missing, notes: site.notes,
    },
    engine_results: Object.fromEntries(engine.sportOrder.map((code) => {
      const s = engine.perSport[code]!;
      const a = s.perZone[s.bestZoneId]!;
      return [code, {
        name: sportName(data, code), layout_variant: variantOf({ data, options: engine.options }, code).name,
        verdict: VERDICT_LABEL[s.verdict], best_zone: s.bestZoneId, checks: a.checks, notes: a.notes,
      }];
    })),
    ranked_candidates: engine.candidates.map((c) => ({ sports: c.sports, layout: c.description, conditional_pairings: c.conditionalPairs })),
    fitting_available: engine.fitting,
    sharing_rules_team_estimates: pairs,
    source_conflicts: data.conflicts.map((c) => ({ id: c.id, topic: c.topic, values: c.values, record_ids: c.related_record_ids })),
    contacts: Object.fromEntries((contactsFor ?? shortlisted).map((c) => [c, data.sports[c]!.federation])),
  };
  return `<case>\n${JSON.stringify(payload)}\n</case>`;
}
