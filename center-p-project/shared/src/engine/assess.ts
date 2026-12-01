import { RANK, type Assessment, type Check, type Verdict, type Zone } from "../types.ts";
import { testGate } from "./gates.ts";
import { variantOf, type Ctx } from "./context.ts";

function gateVerdict(ctx: Ctx, checks: Check[], notes: string[]): Verdict {
  let verdict: Verdict = "WI";
  const groups = new Map<string, Check[]>();
  for (const t of checks) {
    const g = ctx.byId.get(t.recordId)!.gate!.alternative_group;
    if (g && t.field !== "ceiling_height_m") groups.set(g, [...(groups.get(g) ?? []), t]);
  }
  const grouped = new Set([...groups.values()].flat().map((t) => t.recordId));
  for (const t of checks) if (t.strength === "hard" && !grouped.has(t.recordId) && t.result === "fail") verdict = "NS";
  // Alternatives: a size group fails only if every hard member fails. (Same rule as the prototype.)
  for (const g of groups.values()) {
    const hard = g.filter((t) => t.strength === "hard");
    if (hard.length && hard.every((t) => t.result === "fail")) verdict = "NS";
  }
  if (verdict !== "NS") {
    if (checks.some((t) => t.strength !== "soft" && t.result === "unknown")) verdict = "MI";
    if (checks.some((t) => t.strength === "soft" && t.result === "fail")) {
      verdict = "MI";
      notes.push("Below a recommended value (preferred, not mandatory).");
    }
  }
  return verdict;
}

/** One sport variant against one indoor (or not yet classified) zone. */
export function assessVariant(ctx: Ctx, code: string, z: Zone): Assessment {
  const v = variantOf(ctx, code);
  const checks: Check[] = [];
  const notes: string[] = [];
  for (const id of v.checks) {
    const r = ctx.byId.get(id);
    const t = r && testGate(r, z);
    if (t) checks.push(t);
  }
  let verdict = gateVerdict(ctx, checks, notes);
  if (v.permanent) {
    if (ctx.options.permanentAllowed === "no") {
      verdict = "NS";
      notes.push("Needs a permanent installation, and the site does not allow one.");
    } else if (ctx.options.permanentAllowed === "unknown" && verdict === "WI") {
      verdict = "MI";
      notes.push("Needs a permanent installation: ask the property owner whether that is allowed.");
    }
  }
  const rule = v.floor_rule ? ctx.data.config.floor_rules[v.floor_rule] : undefined;
  if (rule && new RegExp(rule.surface_pattern, "i").test(z.surface ?? "")) {
    if (!rule.downgrade) notes.push(rule.note);
    else if (verdict !== "NS") { verdict = "MI"; notes.push(rule.note); }
  }
  return { verdict, checks, notes };
}

/**
 * Outdoor areas have no indoor footprint, so every gate of the sport is tested, one discipline
 * at a time, and the best discipline counts. Records for "all" disciplines apply to each one.
 */
export function assessOutdoor(ctx: Ctx, code: string, z: Zone): Assessment {
  const gates = ctx.data.records.filter((r) => r.sport === code && r.gate);
  const shared = gates.filter((r) => /^all\b/i.test(r.discipline));
  const disciplines = [...new Set(gates.filter((r) => !shared.includes(r)).map((r) => r.discipline))];
  const sets: [string, typeof gates][] = disciplines.length
    ? disciplines.map((d) => [d, [...shared, ...gates.filter((r) => r.discipline === d)]])
    : [["all", shared]];
  let best: Assessment | null = null;
  for (const [discipline, recs] of sets) {
    const checks = recs.map((r) => testGate(r, z)).filter((t): t is Check => !!t);
    const notes: string[] = [];
    let verdict = gateVerdict(ctx, checks, notes);
    const sized = checks.some((t) => ["clear_rectangle_m", "usable_area_m2", "max_clear_length_m"].includes(t.field));
    if (verdict === "WI" && !sized) {
      verdict = "MI";
      notes.push("No published outdoor size requirement can be tested here.");
    }
    if (discipline !== "all") notes.unshift(`Outdoor screening for: ${discipline}.`);
    if (!best || RANK[verdict] < RANK[best.verdict]) best = { verdict, checks, notes };
  }
  return best!;
}

export const assess = (ctx: Ctx, code: string, z: Zone): Assessment =>
  z.setting === "outdoor" ? assessOutdoor(ctx, code, z) : assessVariant(ctx, code, z);

export function bestZone(ctx: Ctx, code: string): { zoneId: string; assessment: Assessment } {
  let best: { zoneId: string; assessment: Assessment } | null = null;
  for (const z of ctx.zones) {
    const a = assess(ctx, code, z);
    if (!best || RANK[a.verdict] < RANK[best.assessment.verdict]) best = { zoneId: z.id, assessment: a };
  }
  return best!;
}
