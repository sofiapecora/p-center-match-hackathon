import type { Check, Rec, Zone } from "../types.ts";
import { clearRun, maxClearLength, outlineOf, polygonArea, rectFitsOutline, spots } from "../shape.ts";
import { hasBuildings, zoneFloor } from "../buildings.ts";

export function fits(need: readonly number[], L: number, W: number): boolean {
  const [a, b] = [...need].sort((x, y) => y - x) as [number, number];
  const [c, d] = [L, W].sort((x, y) => y - x) as [number, number];
  return a <= c && b <= d;
}
export function zoneArea(z: Zone): number | null {
  if (z.area_m2 != null) return z.area_m2;
  const o = outlineOf(z);
  if (o) return polygonArea(o);
  return z.L && z.W ? z.L * z.W : null;
}

/** Test one record gate against one zone. null = the gate does not apply here. */
export function testGate(r: Rec, z: Zone): Check | null {
  const g = r.gate;
  if (!g) return null;
  const wanted = g.applies_if?.setting;
  if (wanted && z.setting !== "unknown" && wanted !== z.setting) return null;
  const num = g.value as number;
  const hasRect = z.L != null && z.W != null;
  const outline = outlineOf(z);
  const shape = outline ? ` (${outline.length}-corner outline)` : "";
  // Planned buildings are not matched: the sports get the floor around them.
  const built = hasRect && hasBuildings(z) ? zoneFloor(z) : null;
  const less = built ? ` less ${built.buildings.length} building${built.buildings.length === 1 ? "" : "s"}` : "";
  const area = built && zoneArea(z) != null ? Math.max(0, zoneArea(z)! - built.blocked) : zoneArea(z);
  let res: Check["result"];
  let site: string;
  switch (g.site_field) {
    case "ceiling_height_m":
      res = g.op === "threshold_unknown" || z.ceiling == null ? "unknown" : z.ceiling >= num ? "pass" : "fail";
      site = z.ceiling == null ? "unknown" : String(z.ceiling);
      break;
    case "setting":
      res = z.setting === "unknown" ? "unknown" : z.setting === g.value ? "pass" : "fail";
      site = z.setting;
      break;
    case "clear_rectangle_m":
      // An outline is tested cell by cell: the free rectangle must lie wholly on its floor.
      if (built) {
        const [a, b] = g.value as number[];
        res = spots(built.mask, a!, b!, undefined, true).length || spots(built.mask, b!, a!, undefined, true).length ? "pass" : "fail";
      } else res = outline ? (rectFitsOutline(outline, g.value as number[]) ? "pass" : "fail")
        : !hasRect ? "unknown" : fits(g.value as number[], z.L!, z.W!) ? "pass" : "fail";
      site = outline ? `${z.L} × ${z.W} m box${shape}${less}` : hasRect ? `${z.L} × ${z.W} m${less}` : "unknown";
      break;
    case "usable_area_m2":
      res = area == null ? "unknown" : area >= num ? "pass" : "fail";
      site = area == null ? "unknown" : `${Math.round(area)} m²${built ? " free" : ""}`;
      break;
    case "max_clear_length_m":
      if (built) {
        const run = clearRun(built.mask);
        res = run >= num ? "pass" : "fail";
        site = `${run} m${less}`;
      } else if (outline) {
        const run = maxClearLength(outline);
        res = run >= num ? "pass" : "fail";
        site = `${run} m${shape}`;
      } else {
        res = !hasRect ? "unknown" : Math.max(z.L!, z.W!) >= num ? "pass" : "fail";
        site = hasRect ? `${Math.max(z.L!, z.W!)} m` : "unknown";
      }
      break;
    case "water_access":
      res = z.water === true ? "pass" : z.water === false ? "fail" : "unknown";
      site = String(z.water ?? "unknown");
      break;
    default:
      return null;
  }
  // A gate that depends on the setting cannot be passed or failed while the setting is unknown.
  if (wanted && z.setting === "unknown") res = "unknown";
  const need = g.op === "threshold_unknown" ? "not published"
    : g.op === "fits" ? `free ${(g.value as number[]).join(" × ")} m` : `${g.op} ${g.value}`;
  return { recordId: r.id, field: g.site_field, strength: g.strength, result: res, need, site };
}
