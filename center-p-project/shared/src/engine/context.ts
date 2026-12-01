import type { EngineData, EngineOptions, Pair, Rec, Variant, Zone } from "../types.ts";

export interface Ctx { data: EngineData; options: EngineOptions; byId: Map<string, Rec>; zones: Zone[]; codes: string[] }

/** Sports come from the layout rules; the config only orders them. */
export function sportOrder(data: Pick<EngineData, "variants" | "config">): string[] {
  const all = Object.keys(data.variants);
  const ordered = data.config.sport_order.filter((c) => all.includes(c));
  return [...ordered, ...all.filter((c) => !ordered.includes(c))];
}
export function variantOf(ctx: Pick<Ctx, "data" | "options">, code: string): Variant {
  const list = ctx.data.variants[code]!;
  return list.find((v) => v.key === ctx.options.format[code]) ?? list[0]!;
}
export function pairOf(data: EngineData, a: string, b: string): Pair {
  const found = data.pairs[`${a}-${b}`] ?? data.pairs[`${b}-${a}`];
  // A missing pair row is treated as the most cautious relation and flagged for checking.
  return found ?? { pair: [a, b], relation: "separate_rooms", conditional: true, note: "No pair rule recorded yet.", ids: [] };
}
export const sportName = (data: EngineData, c: string): string => data.sports[c]?.name ?? c;
