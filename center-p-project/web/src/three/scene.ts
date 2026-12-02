/* Turns an EngineResult into what the renderer draws. No second fitting happens here. */
import { VERDICT_LABEL, outlineOf, variantOf, type EngineData, type EngineResult, type Verdict } from "@cpm/shared";

export interface CeilingNeed { value: number | null; strength: string; recordId: string }
export interface SceneBox { x: number; y: number; l: number; w: number }
export interface SceneZone {
  id: string; name: string; L: number; W: number; roof: number; ceilingKnown: boolean; open: boolean; standSides: number; stands: string; outline?: [number, number][];
  /** Planned buildings on the area, and the sections of a divided space in the shown time slot (metres, hall coordinates). */
  buildings: SceneBox[]; sections: SceneBox[];
}
export interface SceneItem {
  key: string; code: string; zoneIndex: number; x: number; y: number; l: number; w: number; a: number; b: number;
  rotated: boolean; variantKey: string; ghost: boolean; verdict: Verdict; name: string; variantName: string;
  derived: boolean; note: string; needs: CeilingNeed[];
  /** Which unit of this sport in this hall (0 = first), and how many units there are. */
  unit: number; units: number;
}
export interface Scene { zones: SceneZone[]; items: SceneItem[] }
/** Drawn height of a room whose ceiling is unknown. The label says it is unknown. */
const UNKNOWN_ROOF = 6;

export function buildScene(data: EngineData, result: EngineResult, slot: number): Scene {
  const zones: SceneZone[] = [];
  const items: SceneItem[] = [];
  result.plan.halls.forEach((hall, zoneIndex) => {
    const z = result.zones.find((x) => x.id === hall.zoneId)!;
    zones.push({ id: z.id, name: z.name, L: z.L!, W: z.W!, roof: z.ceiling ?? UNKNOWN_ROOF, ceilingKnown: z.ceiling != null, open: z.kind === "outdoor_area" || z.setting === "outdoor", standSides: z.stand_sides, stands: z.stands ?? "", outline: outlineOf(z) ?? undefined,
      buildings: (hall.buildings ?? []).map(({ x, y, l, w }) => ({ x, y, l, w })), sections: (hall.sections?.[slot] ?? []).map(({ x, y, l, w }) => ({ x, y, l, w })) });
    const pieces = [...hall.fixed.map((p) => ({ ...p, fixed: true })), ...(hall.slots[slot] ?? []).map((p) => ({ ...p, fixed: false }))];
    const seen = new Map<string, number>();
    const total = (c: string) => pieces.filter((q) => q.c === c).length;
    for (const p of pieces) {
      const unit = seen.get(p.c) ?? 0;
      seen.set(p.c, unit + 1);
      const v = variantOf({ data, options: result.options }, p.c);
      const [a, b] = v.rect_m;
      const assessment = result.perSport[p.c]!.perZone[hall.zoneId]!;
      const open = assessment.checks.find((t) => t.result !== "pass");
      const note = assessment.notes[0]
        ?? (open ? (open.result === "unknown" ? `${open.recordId}: need not published, or site value unknown` : `${open.recordId}: needs ${open.need}, site has ${open.site}`) : "Every requirement tested by code passes at these values.");
      const needs = v.checks.flatMap((id) => {
        const gate = data.records.find((r) => r.id === id)?.gate;
        return gate?.site_field === "ceiling_height_m" ? [{ value: typeof gate.value === "number" ? gate.value : null, strength: gate.strength, recordId: id }] : [];
      });
      items.push({
        key: `${hall.zoneId}:${p.c}:${unit}`, code: p.c, unit, units: total(p.c), zoneIndex, x: p.x, y: p.y, l: p.l, w: p.w, a, b,
        rotated: a !== b && !(p.l === a && p.w === b), variantKey: v.key, ghost: p.fixed && result.options.permanentAllowed === "unknown",
        verdict: assessment.verdict, name: data.sports[p.c]?.name ?? p.c, variantName: v.name, derived: v.derived, note, needs,
      });
    }
  });
  return { zones, items };
}
export { VERDICT_LABEL };
