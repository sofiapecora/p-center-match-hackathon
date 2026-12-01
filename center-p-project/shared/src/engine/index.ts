import type { EngineData, EngineOptions, EngineResult, JudgementCheck, SiteCard, SportResult, Zone } from "../types.ts";
import { assess, bestZone } from "./assess.ts";
import { packable, pack } from "./pack.ts";
import { suggest } from "./suggest.ts";
import { applyJudgements } from "./judge.ts";
import { sportOrder, variantOf, type Ctx } from "./context.ts";

const UNKNOWN_WHEN_UNCONFIRMED: Partial<Record<keyof Zone, unknown>> = {
  L: null, W: null, outline: null, ceiling: null, area_m2: null, setting: "unknown", water: null, surface: undefined, obstacles: undefined, stands: undefined, stand_sides: 0,
};

/** Unconfirmed extracted values never drive a verdict: they are treated as unknown. */
export function confirmedZone(z: Zone): Zone {
  const out: Record<string, unknown> = { ...z };
  for (const [field, prov] of Object.entries(z.field_provenance ?? {})) {
    if (!prov.confirmed && field in UNKNOWN_WHEN_UNCONFIRMED) out[field] = UNKNOWN_WHEN_UNCONFIRMED[field as keyof Zone];
  }
  return out as unknown as Zone;
}

export function defaultOptions(data: EngineData, permanentAllowed: EngineOptions["permanentAllowed"] = "unknown"): EngineOptions {
  return { permanentAllowed, format: {}, enabledSports: sportOrder(data), slotCount: data.config.slot_names.length };
}

export function makeContext(data: EngineData, zones: Zone[], options: EngineOptions): Ctx {
  return { data, options, zones, byId: new Map(data.records.map((r) => [r.id, r])), codes: sportOrder(data) };
}

export function analyze(site: SiteCard, data: EngineData, options: EngineOptions = defaultOptions(data, site.project.permanent_installations_allowed), judgements?: JudgementCheck[]): EngineResult {
  const zones = site.zones.map(confirmedZone);
  const ctx = makeContext(data, zones, options);
  const perSport: Record<string, SportResult> = {};
  for (const code of ctx.codes) {
    const best = bestZone(ctx, code);
    perSport[code] = {
      verdict: best.assessment.verdict, bestZoneId: best.zoneId, variantKey: variantOf(ctx, code).key,
      perZone: Object.fromEntries(zones.map((z) => [z.id, assess(ctx, code, z)])),
    };
  }
  if (judgements) applyJudgements(data, perSport, judgements);
  const enabled = ctx.codes.filter((c) => options.enabledSports.includes(c));
  return {
    zones, options, sportOrder: ctx.codes, perSport,
    plan: pack(ctx, enabled, (c, zoneId) => perSport[c]!.perZone[zoneId]!.verdict),
    candidates: suggest(ctx, perSport),
    fitting: packable(zones).length > 0,
    judgements,
  };
}

export { assess, bestZone } from "./assess.ts";
export { testGate, fits, zoneArea } from "./gates.ts";
export { packable, pack } from "./pack.ts";
export { describe, suggest } from "./suggest.ts";
export { textRecordsToJudge, applyJudgements } from "./judge.ts";
export { sportOrder, variantOf, pairOf, sportName } from "./context.ts";
