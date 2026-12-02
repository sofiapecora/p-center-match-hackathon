import { RANK, type Candidate, type Plan, type SportResult, type Verdict } from "../types.ts";
import { pack } from "./pack.ts";
import { pairOf, sportName, type Ctx } from "./context.ts";

export function describe(ctx: Ctx, sports: string[], plan: Plan): string {
  const name = (c: string) => sportName(ctx.data, c);
  if (!plan.halls.length) return `${sports.map(name).join(" + ")}: screened against requirements only. No floor fitting for this kind of site.`;
  // Several units of one sport read "2 × Archery"; a single unit keeps the plain name.
  const grouped = (pieces: { c: string }[]) => [...new Set(pieces.map((p) => p.c))].map((c) => {
    const n = pieces.filter((p) => p.c === c).length;
    return n > 1 ? `${n} × ${name(c)}` : name(c);
  });
  const parts: string[] = [];
  for (const h of plan.halls) {
    const zone = ctx.zones.find((z) => z.id === h.zoneId)!;
    const fixed = grouped(h.fixed);
    // Evenings with the same layout (a divided outdoor area holds everything every evening) are told once.
    const moving = h.slots.filter((s, i) => h.slots.findIndex((t) => t === s) === i).flatMap((s) => grouped(s));
    const outdoor = zone.kind === "outdoor_area" || zone.setting === "outdoor";
    const divided = !!h.sections?.some((s) => s.length);
    const built = h.buildings?.length ?? 0;
    if (built) parts.push(`${zone.name}: ${built === 1 ? "the planned building is" : `${built} planned buildings are`} kept clear of the sports`);
    if (divided) parts.push(`${zone.name} is divided into sections (${outdoor ? "buffer strips" : "partition walls"}) for sports that may not share a floor`);
    if (fixed.length) parts.push(`${zone.name}: ${fixed.join(" + ")}${fixed.length > 1 ? (divided ? " in their own sections" : " side by side") : ""}, fixed installation`);
    if (moving.length) parts.push(`${zone.name}: ${moving.join(", ")}${moving.length > 1 ? (divided ? " on different evenings or in their own sections" : " on different evenings") : ""}`);
  }
  return `${parts.join(". ")}. Shared entrance, toilets and café.`;
}

function combos(codes: string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < codes.length; i++) {
    out.push([codes[i]!]);
    for (let j = i + 1; j < codes.length; j++) {
      out.push([codes[i]!, codes[j]!]);
      for (let k = j + 1; k < codes.length; k++) out.push([codes[i]!, codes[j]!, codes[k]!]);
    }
  }
  return out;
}

/** Singles, pairs and triples that place completely, ranked; at least one combination in the first three. */
export function suggest(ctx: Ctx, perSport: Record<string, SportResult>, limit = 5): Candidate[] {
  const verdictIn = (c: string, zoneId: string): Verdict => perSport[c]!.perZone[zoneId]!.verdict;
  const all: Candidate[] = [];
  for (const sports of combos(ctx.codes)) {
    const verdicts = sports.map((c) => perSport[c]!.verdict);
    if (verdicts.includes("NS")) continue;
    const plan = pack(ctx, sports, verdictIn);
    if (plan.unplaced.length) continue;
    let conditional = 0;
    for (let i = 0; i < sports.length; i++)
      for (let j = i + 1; j < sports.length; j++) if (pairOf(ctx.data, sports[i]!, sports[j]!).conditional) conditional++;
    const score = verdicts.reduce((s, v) => s + (v === "WI" ? 3 : 1), 0) + (sports.length > 1 ? 2 : 0) - conditional;
    const worst = verdicts.reduce((a, b) => (RANK[a] > RANK[b] ? a : b));
    all.push({ sports, verdicts, worst, score, conditionalPairs: conditional, plan, description: describe(ctx, sports, plan) });
  }
  const open = (r: Candidate) => r.verdicts.filter((v) => v !== "WI").length;
  all.sort((a, b) => b.score - a.score || open(a) - open(b) || a.sports.length - b.sports.length);
  const pick: Candidate[] = [];
  for (const r of all) {
    if (pick.length >= limit) break;
    if (!pick.some((p) => r.sports.every((c) => p.sports.includes(c)))) pick.push(r);
  }
  if (!pick.slice(0, 3).some((p) => p.sports.length > 1)) {
    const combo = all.find((r) => r.sports.length > 1);
    if (combo) pick.splice(Math.min(2, pick.length), pick.length > 2 ? 1 : 0, combo);
  }
  return pick;
}
