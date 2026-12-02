import { RANK, type EngineData, type EngineOptions, type EngineResult, type JudgementCheck, type SiteCard, type SportResult, type Zone } from "../types.ts";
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

/**
 * The largest set of sports that can all be placed on the floor plan at once, across the halls and time slots.
 * Sports that are not suitable anywhere are left out. Among sets of the same size, the one with the better verdicts wins,
 * then the one earlier in the sport order. Falls back to every sport that is not ruled out when nothing can be fitted.
 */
export function maxFit(site: SiteCard, data: EngineData, options: EngineOptions, judgements?: JudgementCheck[]): string[] {
  const result = analyze(site, data, { ...options, enabledSports: [] }, judgements);
  const zones = result.zones;
  const ctx = makeContext(data, zones, options);
  const pool = result.sportOrder.filter((c) => result.perSport[c]!.verdict !== "NS");
  if (!packable(zones).length || !pool.length) return pool.length ? pool : result.sportOrder;
  const verdictIn = (c: string, zoneId: string) => result.perSport[c]!.perZone[zoneId]!.verdict;
  const score = (set: string[]) => set.reduce((n, c) => n + RANK[result.perSport[c]!.verdict], 0);
  // Every subset of the pool, as bit masks; tried from the largest size down, stopping at the first size where one fits.
  const masks = Array.from({ length: 2 ** pool.length - 1 }, (_, i) => i + 1);
  const size = (m: number) => pool.filter((_, i) => m & (1 << i)).length;
  for (let k = pool.length; k > 0; k--) {
    const fitting = masks.filter((m) => size(m) === k)
      .map((m) => pool.filter((_, i) => m & (1 << i)))
      .filter((set) => pack(ctx, set, verdictIn, { fill: false }).unplaced.length === 0);
    if (fitting.length) return fitting.sort((a, b) => score(a) - score(b))[0]!;
  }
  return [];
}

export { assess, bestZone } from "./assess.ts";
export { testGate, fits, zoneArea } from "./gates.ts";
export { packable, pack, capOf, divisible, DIVIDE_MIN_M2, PARTITION_M, BUFFER_M } from "./pack.ts";
export { MAX_UNITS, unitCap } from "./fill.ts";
export { describe, suggest } from "./suggest.ts";
export { textRecordsToJudge, applyJudgements } from "./judge.ts";
export { sportOrder, variantOf, pairOf, sportName } from "./context.ts";
